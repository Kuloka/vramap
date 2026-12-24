package main

import (
	"io"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const maxLog = 16 << 20

// Model says where the loaded model is: from a llama.cpp start log or from a running Ollama.
type Model struct {
	Source      string      `json:"source"` // "log" or "ollama"; Ollama reports weights and cache as one number
	Name        string      `json:"name"`
	LayersOnGPU int         `json:"layersOnGpu"`
	LayersTotal int         `json:"layersTotal"`
	Devices     []Placement `json:"devices"`
}

type Placement struct {
	Device  string  `json:"device"`  // CUDA0
	GPUName string  `json:"gpuName"` // as printed in the log, may be empty
	GPU     int     `json:"gpu"`     // matched card index, -1 if not matched
	Layers  string  `json:"layers"`  // "0-39", empty if the log does not list layers
	Weights float64 `json:"weights"` // MiB
	KV      float64 `json:"kv"`      // MiB
}

var (
	reName    = regexp.MustCompile(`general\.name\s*(?:str\s*)?=\s*(.+)$`)
	reDevice  = regexp.MustCompile(`using device (CUDA\d+) \((.+?)\)(?: \([0-9a-fA-F:.]+\))? -`)
	reLayer   = regexp.MustCompile(`layer\s+(\d+) assigned to device (\w+)`)
	reWeights = regexp.MustCompile(`\s(CUDA\d+|CPU\w*) model buffer size =\s*([\d.]+) MiB`)
	reKV      = regexp.MustCompile(`\s(CUDA\d+|CPU) KV buffer size =\s*([\d.]+) MiB`)
	reOff     = regexp.MustCompile(`offloaded (\d+)/(\d+) layers to GPU`)
)

func ParseLlamaLog(text string) *Model {
	m := &Model{Source: "log"}
	dev := map[string]*Placement{}
	layers := map[string][]int{}
	get := func(name string) *Placement {
		if strings.HasPrefix(name, "CPU") {
			name = "CPU"
		}
		if dev[name] == nil {
			dev[name] = &Placement{Device: name, GPU: -1}
		}
		return dev[name]
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimRight(line, "\r ")
		if x := reDevice.FindStringSubmatch(line); x != nil {
			// The first device line after a finished load means the model was loaded again.
			if m.LayersTotal > 0 {
				m = &Model{Source: "log"}
				dev = map[string]*Placement{}
				layers = map[string][]int{}
			}
			get(x[1]).GPUName = x[2]
		} else if x := reName.FindStringSubmatch(line); x != nil {
			m.Name = strings.TrimSpace(x[1])
		} else if x := reLayer.FindStringSubmatch(line); x != nil {
			i, _ := strconv.Atoi(x[1])
			layers[get(x[2]).Device] = append(layers[get(x[2]).Device], i)
		} else if x := reWeights.FindStringSubmatch(line); x != nil {
			v, _ := strconv.ParseFloat(x[2], 64)
			get(x[1]).Weights += v
		} else if x := reKV.FindStringSubmatch(line); x != nil {
			v, _ := strconv.ParseFloat(x[2], 64)
			get(x[1]).KV += v
		} else if x := reOff.FindStringSubmatch(line); x != nil {
			m.LayersOnGPU, _ = strconv.Atoi(x[1])
			m.LayersTotal, _ = strconv.Atoi(x[2])
		}
	}
	for name, p := range dev {
		p.Layers = ranges(layers[name])
		if p.Weights > 0 || p.KV > 0 || p.Layers != "" {
			m.Devices = append(m.Devices, *p)
		}
	}
	if len(m.Devices) == 0 {
		return nil
	}
	sort.Slice(m.Devices, func(i, j int) bool { return devOrder(m.Devices[i].Device) < devOrder(m.Devices[j].Device) })
	return m
}

func devOrder(d string) int {
	if n, err := strconv.Atoi(strings.TrimPrefix(d, "CUDA")); err == nil {
		return n
	}
	return 1 << 20
}

func ranges(v []int) string {
	if len(v) == 0 {
		return ""
	}
	sort.Ints(v)
	var out []string
	for i := 0; i < len(v); {
		j := i
		for j+1 < len(v) && v[j+1] <= v[j]+1 {
			j++
		}
		s := strconv.Itoa(v[i])
		if v[j] != v[i] {
			s += "-" + strconv.Itoa(v[j])
		}
		out = append(out, s)
		i = j + 1
	}
	return strings.Join(out, ", ")
}

// Match ties CUDA devices to cards. CUDA may number cards differently from nvidia-smi
// (fastest first), so the name decides and the order only breaks ties between equal cards.
func (m *Model) Match(gpus []GPU) *Model {
	if m == nil {
		return nil
	}
	c := *m
	c.Devices = append([]Placement{}, m.Devices...)
	used := map[int]bool{}
	for i := range c.Devices {
		p := &c.Devices[i]
		p.GPU = -1
		if p.GPUName == "" {
			continue
		}
		for _, g := range gpus {
			if !used[g.Index] && strings.EqualFold(g.Name, p.GPUName) {
				p.GPU = g.Index
				used[g.Index] = true
				break
			}
		}
	}
	for i := range c.Devices {
		p := &c.Devices[i]
		if p.GPU >= 0 || p.GPUName != "" || !strings.HasPrefix(p.Device, "CUDA") {
			continue
		}
		n := devOrder(p.Device)
		for _, g := range gpus {
			if g.Index == n && !used[n] {
				p.GPU = n
				used[n] = true
			}
		}
	}
	return &c
}

// LogFile re-reads the log only when the file has changed.
type LogFile struct {
	path  string
	mod   time.Time
	size  int64
	model *Model
}

func (l *LogFile) Read() *Model {
	if l.path == "" {
		return nil
	}
	st, err := os.Stat(l.path)
	if err != nil {
		return l.model
	}
	if st.ModTime().Equal(l.mod) && st.Size() == l.size {
		return l.model
	}
	f, err := os.Open(l.path)
	if err != nil {
		return l.model
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxLog))
	if err != nil {
		return l.model
	}
	l.mod, l.size, l.model = st.ModTime(), st.Size(), ParseLlamaLog(string(b))
	return l.model
}
