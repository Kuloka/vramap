package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// engine starts one llama-server for one model file. The server itself measures the free memory of every
// card together with its working buffers and spreads the layers (--fit). From its measurement choose takes the
// fewest cards that hold the whole model: the system memory costs the most speed, every extra card a little.
// If a card still refuses, the next try leaves more memory free.
type engine struct {
	mu     sync.Mutex
	look   sync.Mutex
	given  string // -llama-server
	ollama []string
	bin    string
	env    []string
	found  bool // the search is over
	now    engineState
	url    string
	key    string
	place  *Model
	halt   context.CancelFunc
	done   chan struct{}
}

type engineState struct {
	Available bool   `json:"available"`
	State     string `json:"state"` // "off", "starting", "ready", "failed"
	Name      string `json:"name,omitempty"`
	Context   int    `json:"context,omitempty"`
	Spare     int    `json:"spare,omitempty"` // MiB kept free on every card
	Again     bool   `json:"again,omitempty"` // a card refused before
	// "memory": more than the cards and the system memory have together, "oom": every try was refused,
	// "stopped-oom": ran out later, otherwise the last words of the server.
	Problem string `json:"problem,omitempty"`
}

var (
	spares  = []int{256, 512, 1024, 2048, 3072}
	reFree  = regexp.MustCompile(`using device (CUDA\d+) .* - (\d+) MiB free`)
	reNeed  = regexp.MustCompile(`projected to use (\d+) MiB of device memory`)
	reOOM   = regexp.MustCompile(`(?i)out of memory|(failed|unable) to allocate|ErrorOutOfDeviceMemory|failed to fit params|bad_alloc`)
	reWrong = regexp.MustCompile(`(?i)error|failed|unknown|invalid`)
	reStamp = regexp.MustCompile(`^[\d.]+ [A-Z] `)
)

// find looks for a llama-server that can measure: the given one, the one in PATH, then the one inside Ollama.
func (e *engine) find() bool {
	e.look.Lock()
	defer e.look.Unlock()
	if e.found {
		return e.bin != ""
	}
	e.found = true
	type candidate struct {
		bin string
		env []string
	}
	var list []candidate
	if e.given != "" {
		list = append(list, candidate{bin: e.given})
	} else {
		if p, err := exec.LookPath("llama-server"); err == nil {
			list = append(list, candidate{bin: p})
		}
		for _, dir := range e.ollama {
			p := filepath.Join(dir, exeName("llama-server"))
			if _, err := os.Stat(p); err != nil {
				continue
			}
			// Ollama keeps the code for the cards in folders of its own, the newest one first.
			for _, v := range []string{"cuda_v13", "cuda_v12"} {
				if lib := filepath.Join(dir, v, cudaLib); fileExists(lib) {
					list = append(list, candidate{p, []string{"GGML_BACKEND_PATH=" + lib, libraryPath + "=" + filepath.Join(dir, v) + string(os.PathListSeparator) + dir + string(os.PathListSeparator) + os.Getenv(libraryPath)}})
				}
			}
		}
	}
	for _, c := range list {
		if strings.Contains(e.say(c.bin, c.env, "--help"), "--fit-target") && (e.given != "" || strings.Contains(e.say(c.bin, c.env, "--list-devices"), "CUDA0")) {
			e.bin, e.env = c.bin, c.env
			return true
		}
	}
	return false
}

func fileExists(p string) bool { st, err := os.Stat(p); return err == nil && st.Mode().IsRegular() }

func (e *engine) say(bin string, env []string, arg string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, bin, arg)
	c.Env = append(os.Environ(), env...)
	hideWindow(c)
	b, _ := c.CombinedOutput()
	return string(b)
}

func (e *engine) state() engineState {
	ok := e.find()
	e.mu.Lock()
	defer e.mu.Unlock()
	s := e.now
	s.Available = ok
	if s.State == "" {
		s.State = "off"
	}
	return s
}

// server is the running model for the chat, nil if there is none.
func (e *engine) server() *chatServer {
	if e == nil {
		return nil
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.now.State != "ready" {
		return nil
	}
	return &chatServer{name: "vramap", url: e.url, key: e.key}
}

func (e *engine) model() *Model {
	if e == nil {
		return nil
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.place
}

// stop ends the server and waits until its memory is free.
func (e *engine) stop() {
	if e == nil {
		return
	}
	e.mu.Lock()
	halt, done := e.halt, e.done
	e.mu.Unlock()
	if halt != nil {
		halt()
		<-done
	}
	e.mu.Lock()
	e.now, e.place, e.halt = engineState{}, nil, nil
	e.mu.Unlock()
}

// cardFree is a card as the engine names it and its free memory, MiB.
type cardFree struct {
	name string
	free int
}

// usualSpare is left free on every card when there is enough memory, tightSpare when a part goes to the system memory anyway.
const usualSpare, tightSpare = 1024, 512

// choose takes the fewest cards that hold need MiB with at least spare left on each, the ones with the most free
// memory first. ok is false if all of them together are too small.
func choose(need int, cards []cardFree, spare int) (names []string, ok bool) {
	by := append([]cardFree(nil), cards...)
	sort.SliceStable(by, func(i, j int) bool { return by[i].free > by[j].free })
	take, room := map[string]bool{}, 0
	for _, c := range by {
		if c.free <= spare {
			break
		}
		take[c.name] = true
		room += c.free - spare
		if room*20 >= need*21 { // layers do not fill a card to the last byte
			ok = true
			break
		}
	}
	for _, c := range cards {
		if take[c.name] || !ok {
			names = append(names, c.name)
		}
	}
	return names, ok
}

// layout is the largest reserve with which the whole model still stays on the cards.
func layout(need int, cards []cardFree) (names []string, spare int) {
	for _, spare := range []int{usualSpare, 512, 256} {
		if names, ok := choose(need, cards, spare); ok {
			return names, spare
		}
	}
	names, _ = choose(need, cards, tightSpare)
	return names, tightSpare
}

func (e *engine) start(path, name string, tokens int) {
	e.stop()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	e.mu.Lock()
	e.now, e.halt, e.done = engineState{State: "starting", Name: name, Context: tokens, Spare: usualSpare}, cancel, done
	e.mu.Unlock()
	go func() {
		defer close(done)
		defer cancel()
		spare, need := usualSpare, 0
		var names []string
		var cards []cardFree
		for {
			e.mu.Lock()
			e.now.Spare = spare
			e.mu.Unlock()
			better := false
			ready, oom, last := e.run(ctx, path, name, tokens, spare, names, func(n int, c []cardFree) bool {
				if need > 0 {
					return false // only the first start measures all cards
				}
				need, cards = n, c
				var s int
				names, s = layout(n, c)
				better = s != spare || len(names) != len(c)
				spare = s
				return better
			})
			if ctx.Err() != nil {
				return
			}
			if better {
				continue
			}
			if !ready && oom {
				i := sort.SearchInts(spares, spare+1)
				if i == len(spares) {
					break
				}
				spare = spares[i]
				if need > 0 {
					names, _ = choose(need, cards, spare)
				}
				e.mu.Lock()
				e.now.Again = true
				e.mu.Unlock()
				continue
			}
			if oom {
				last = "stopped-oom"
			}
			e.fail(last)
			return
		}
		e.fail("oom")
	}()
}

func (e *engine) fail(why string) {
	if why == "" {
		why = "llama-server stopped"
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	e.now.State, e.now.Problem, e.place = "failed", why, nil
}

// run starts the server once on the named cards, or on all, and returns when it has ended.
// measured is told what the model needs before it is loaded, and ends this start by returning true.
func (e *engine) run(all context.Context, path, name string, tokens, spare int, names []string, measured func(need int, cards []cardFree) bool) (ready, oom bool, last string) {
	ctx, cancel := context.WithCancel(all)
	defer cancel()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return false, false, err.Error()
	}
	addr := ln.Addr().String()
	_, port, _ := net.SplitHostPort(addr)
	ln.Close()
	secret := make([]byte, 16)
	_, _ = rand.Read(secret)
	key := hex.EncodeToString(secret) // llama-server lets every web page in, the key keeps them out

	args := []string{"-m", path, "-c", strconv.Itoa(tokens), "-np", "1", "--fit", "on", "--fit-target", strconv.Itoa(spare),
		"--host", "127.0.0.1", "--port", port, "--alias", name, "--offline", "-lv", "5"}
	if len(names) > 0 {
		args = append(args, "--device", strings.Join(names, ","))
	}
	c := exec.CommandContext(ctx, e.bin, args...)
	// The cards are numbered like in nvidia-smi.
	c.Env = append(append(os.Environ(), e.env...), "LLAMA_API_KEY="+key, "CUDA_DEVICE_ORDER=PCI_BUS_ID")
	tieToUs(c)
	out, w := io.Pipe()
	c.Stdout, c.Stderr = w, w
	if err := c.Start(); err != nil {
		return false, false, err.Error()
	}
	tied(c)
	var mu sync.Mutex
	var text strings.Builder
	var cards []cardFree
	listing, asked := false, false
	read := make(chan struct{})
	go func() {
		defer close(read)
		sc := bufio.NewReaderSize(out, 64<<10)
		for {
			b, err := sc.ReadSlice('\n') // a line longer than the buffer comes in pieces
			line := strings.TrimSpace(string(b))
			mu.Lock()
			if !ready {
				var f, n []string
				if strings.Contains(line, " MiB") { // the log is long, most lines need no closer look
					f, n = reFree.FindStringSubmatch(line), reNeed.FindStringSubmatch(line)
				}
				if f != nil {
					if !listing { // while measuring it goes through the load many times, only the last one is real
						text.Reset()
						cards = nil
					}
					free, _ := strconv.Atoi(f[2])
					cards = append(cards, cardFree{f[1], free})
				}
				listing = f != nil
				if n != nil && !asked && len(cards) > 0 {
					asked = true
					if need, _ := strconv.Atoi(n[1]); need > 0 && measured(need, cards) {
						cancel()
					}
				}
			}
			if !ready && text.Len() < maxLog {
				text.WriteString(line + "\n")
			}
			// After the start the log holds the conversation, so only errors are looked at.
			if s := reStamp.FindString(line); !strings.HasSuffix(s, " D ") && (!ready || strings.HasSuffix(s, " E ") || s == "") {
				oom = oom || reOOM.MatchString(line)
				if reWrong.MatchString(line) && len(line) < 400 {
					last = reStamp.ReplaceAllString(line, "")
				}
			}
			mu.Unlock()
			if err != nil && err != bufio.ErrBufferFull {
				return
			}
		}
	}()
	ended := make(chan struct{})
	go func() {
		for {
			select {
			case <-ended:
				return
			case <-time.After(300 * time.Millisecond):
			}
			var h struct{ Status string }
			q, cancel := context.WithTimeout(ctx, 2*time.Second)
			ok := getJSON(q, "http://"+addr+"/health", "", &h)
			cancel()
			if !ok || h.Status != "ok" {
				continue
			}
			if warm(ctx, "http://"+addr, key) != nil {
				select {
				case <-ended:
					return // it did not survive its first work, the next try leaves more memory free
				case <-ctx.Done():
					return
				case <-time.After(3 * time.Second): // alive, only slow
				}
			}
			mu.Lock()
			ready, oom, last = true, false, ""
			m := ParseLlamaLog(text.String())
			text.Reset()
			mu.Unlock()
			if m != nil {
				m.Name = name
			}
			e.mu.Lock()
			if ctx.Err() == nil {
				e.now.State, e.place, e.url, e.key = "ready", m, "http://"+addr, key
			}
			e.mu.Unlock()
			return
		}
	}()
	_ = c.Wait()
	close(ended)
	w.Close()
	<-read
	mu.Lock()
	defer mu.Unlock()
	return ready, oom, last
}

// warm lets the model answer short questions of several lengths before the user does. The first answer after
// a start takes seconds, and a full batch shows whether the working memory is really there.
func warm(ctx context.Context, url, key string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for _, n := range []int{512, 4, 12, 24, 40} {
		tokens := make([]int, n)
		for i := range tokens {
			tokens[i] = 1 + i%8
		}
		body, _ := json.Marshal(map[string]any{"prompt": tokens, "n_predict": 3, "cache_prompt": false})
		r, err := http.NewRequestWithContext(ctx, http.MethodPost, url+"/completion", bytes.NewReader(body))
		if err != nil {
			return err
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+key)
		a, err := http.DefaultClient.Do(r)
		if err != nil {
			return err
		}
		_, err = io.Copy(io.Discard, a.Body)
		a.Body.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// enough compares the size of the model with all free memory of this computer, cards and system together.
// More than that would only fill the memory and freeze the machine.
func enough(size int64, st State) bool {
	if st.Host.RAMTotal == nil || st.Host.RAMUsed == nil {
		return true // no sensor, no refusal
	}
	free := *st.Host.RAMTotal - *st.Host.RAMUsed - 2048
	for _, g := range st.GPUs {
		if !g.Lost && g.MemTotal != nil && g.MemUsed != nil {
			free += max(0, *g.MemTotal-*g.MemUsed-tightSpare)
		}
	}
	return float64(size)/(1<<20) <= free
}

// engines answers what runs (GET), starts a model from the list (POST) and stops it (DELETE).
func (s *server) engines(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodDelete:
		s.engine.stop()
	case http.MethodPost:
		var q struct {
			ID      string `json:"id"`
			Context int    `json:"context"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&q) != nil || q.Context < 256 || q.Context > 1<<24 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		s.models.mu.Lock()
		m, ok := s.models.whole[q.ID]
		s.models.mu.Unlock()
		if !ok {
			http.Error(w, "no such model", http.StatusNotFound)
			return
		}
		if !s.engine.find() {
			http.Error(w, "no llama-server", http.StatusNotFound)
			return
		}
		s.engine.stop() // its memory counts as free
		if !enough(m.Size, newLocal(s.smi).Read()) {
			http.Error(w, "memory", http.StatusUnprocessableEntity)
			return
		}
		s.engine.start(m.Path, m.Name, q.Context)
	default:
		http.Error(w, "use GET, POST or DELETE", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(s.engine.state())
}
