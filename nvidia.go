package main

import (
	"context"
	"encoding/csv"
	"errors"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"time"
)

var baseFields = []string{
	"uuid", "index", "name", "temperature.gpu", "fan.speed", "utilization.gpu",
	"memory.used", "memory.total", "power.draw", "power.limit",
	"clocks.gr", "clocks.max.gr",
	"pcie.link.gen.current", "pcie.link.gen.max",
	"pcie.link.width.current", "pcie.link.width.max",
}

// The heat fields were renamed in newer drivers, so each set is tried in turn.
var heatFields = [][]string{
	{"clocks_event_reasons.sw_thermal_slowdown", "clocks_event_reasons.hw_thermal_slowdown"},
	{"clocks_throttle_reasons.sw_thermal_slowdown", "clocks_throttle_reasons.hw_thermal_slowdown"},
	{},
}

type Nvidia struct {
	path    string
	heatSet int
	known   map[string]GPU
}

func NewNvidia(path string) *Nvidia { return &Nvidia{path: path, known: map[string]GPU{}} }

func (n *Nvidia) run(fields []string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, n.path,
		"--query-gpu="+strings.Join(fields, ","), "--format=csv,noheader,nounits")
	hideWindow(cmd)
	out, err := cmd.Output()
	return string(out), err
}

// Read returns every card seen since start. A card that stops answering stays in the list with Lost set.
func (n *Nvidia) Read() ([]GPU, string) {
	if _, err := exec.LookPath(n.path); err != nil {
		return n.merge(nil), "no-nvidia-smi"
	}
	var live []GPU
	var err error
	for ; ; n.heatSet++ {
		var out string
		out, err = n.run(append(append([]string{}, baseFields...), heatFields[n.heatSet]...))
		live = parseGPUs(out)
		// An unknown field makes nvidia-smi refuse the whole query and list no cards.
		var ee *exec.ExitError
		if len(live) == 0 && errors.As(err, &ee) && strings.Contains(strings.ToLower(out), "not a valid field") &&
			n.heatSet < len(heatFields)-1 {
			continue
		}
		break
	}
	msg := ""
	if err != nil && len(live) == 0 {
		msg = "nvidia-smi-failed"
	}
	return n.merge(live), msg
}

func (n *Nvidia) merge(live []GPU) []GPU {
	seen := map[string]bool{}
	for _, g := range live {
		n.known[g.ID] = g
		seen[g.ID] = true
	}
	all := make([]GPU, 0, len(n.known))
	for id, g := range n.known {
		if !seen[id] {
			g = GPU{ID: g.ID, Index: g.Index, Name: g.Name, MemTotal: g.MemTotal,
				WidthMax: g.WidthMax, GenMax: g.GenMax, Lost: true}
		}
		all = append(all, g)
	}
	sort.Slice(all, func(i, j int) bool {
		if all[i].Index != all[j].Index {
			return all[i].Index < all[j].Index
		}
		return all[i].ID < all[j].ID
	})
	return all
}

// parseGPUs skips lines that are not card data, such as "Unable to determine the device handle".
func parseGPUs(out string) []GPU {
	var gpus []GPU
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "GPU-") {
			continue
		}
		r := csv.NewReader(strings.NewReader(line))
		r.TrimLeadingSpace = true
		r.LazyQuotes = true
		f, err := r.Read()
		if err != nil || len(f) < len(baseFields) {
			continue
		}
		idx, err := strconv.Atoi(strings.TrimSpace(f[1]))
		if err != nil {
			continue
		}
		g := GPU{ID: f[0], Index: idx, Name: strings.TrimSpace(f[2]),
			Temp: num(f[3]), Fan: num(f[4]), Util: num(f[5]),
			MemUsed: num(f[6]), MemTotal: num(f[7]), Power: num(f[8]), PowerLimit: num(f[9]),
			Clock: num(f[10]), ClockMax: num(f[11]), Gen: num(f[12]), GenMax: num(f[13]),
			Width: num(f[14]), WidthMax: num(f[15])}
		for _, v := range f[len(baseFields):] {
			if strings.TrimSpace(v) == "Active" {
				g.Throttle = true
			}
		}
		gpus = append(gpus, g)
	}
	return gpus
}

func num(s string) *float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil { // [N/A], [Not Supported], [GPU is lost]
		return nil
	}
	return &v
}
