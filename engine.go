package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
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
	drafts bool // this llama-server can guess ahead

	gpus func() []GPU // the cards as the driver sees them, nil in tests

	waking  sync.Mutex
	last    *job      // what runs, or ran before it was put to sleep
	blocked string    // why it may not wake up: a program from the rules, or "tune"
	active  int       // answers that are being written
	used    time.Time // end of the last answer, or the start
}

// engineOptions is what the user may decide about a start. Zero values leave the choice to vramap.
type engineOptions struct {
	Context int            `json:"context"`
	Cards   map[string]int `json:"cards,omitempty"` // MiB to leave free on a card, by its ID; -1 keeps the model off it
	Spare   int            `json:"spare,omitempty"` // MiB to leave free on every card
	All     bool           `json:"all,omitempty"`   // every card instead of the fewest
	Small   bool           `json:"small,omitempty"` // the cache of the conversation in 8 bits instead of 16
	Draft   bool           `json:"draft,omitempty"` // guesses the next words from the text that is already there
}

func (o engineOptions) valid() bool {
	if o.Context < 256 || o.Context > 1<<24 || o.Spare < 0 || o.Spare > 1<<20 || o.Spare > 0 && o.Spare < 128 || len(o.Cards) > 64 {
		return false
	}
	for id, v := range o.Cards {
		if v < -1 || v > 1<<20 || len(id) > 100 {
			return false
		}
	}
	return true
}

// job is one model with its options. rules are the options of the cards under the names the engine gives them.
type job struct {
	path, name string
	size       int64
	longest    int // the longest context of the model, 0 if it is not known
	opts       engineOptions
	rules      map[string]int
}

// with is the same model with other options.
func (j job) with(o engineOptions, gpus []GPU) *job {
	j.opts, j.rules = o, map[string]int{}
	if j.longest > 0 {
		j.opts.Context = min(o.Context, j.longest)
	}
	for _, g := range gpus {
		if v, ok := o.Cards[g.ID]; ok && v != 0 {
			j.rules["CUDA"+strconv.Itoa(g.Index)] = v
		}
	}
	return &j
}

type engineState struct {
	Available bool   `json:"available"`
	State     string `json:"state"` // "off", "starting", "ready", "failed", "asleep"
	Name      string `json:"name,omitempty"`
	Context   int    `json:"context,omitempty"`
	Spare     int    `json:"spare,omitempty"` // MiB kept free on every card
	Again     bool   `json:"again,omitempty"` // a card refused before
	// "memory": more than the cards and the system memory have together, "oom": every try was refused,
	// "stopped-oom": ran out later, otherwise the last words of the server.
	// "no-cards": the user has forbidden all of them.
	Problem string         `json:"problem,omitempty"`
	Why     string         `json:"why,omitempty"`     // asleep because of: "idle", or the name of a program
	Drafts  bool           `json:"drafts,omitempty"`  // Draft can be used
	Options *engineOptions `json:"options,omitempty"` // it was started with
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
		help := e.say(c.bin, c.env, "--help")
		if strings.Contains(help, "--fit-target") && (e.given != "" || strings.Contains(e.say(c.bin, c.env, "--list-devices"), "CUDA0")) {
			e.bin, e.env, e.drafts = c.bin, c.env, strings.Contains(help, "ngram-simple")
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
	s.Available, s.Drafts = ok, e.drafts
	if e.last != nil && s.State != "" {
		s.Options = &e.last.opts
	}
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
	e.waking.Lock()
	defer e.waking.Unlock()
	e.quit()
	e.mu.Lock()
	e.last = nil
	e.mu.Unlock()
}

func (e *engine) quit() {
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

// sleep takes the model out of memory but remembers it. The next question wakes it up.
// An idle model is left alone if somebody has asked it in the meantime.
func (e *engine) sleep(why string) {
	e.waking.Lock()
	defer e.waking.Unlock()
	e.mu.Lock()
	now, last := e.now, e.last
	busy := why == "idle" && (e.active > 0 || now.State != "ready")
	e.mu.Unlock()
	if last == nil || busy {
		return
	}
	e.quit()
	e.mu.Lock()
	e.now = engineState{State: "asleep", Name: last.name, Context: last.opts.Context, Why: why}
	e.mu.Unlock()
}

// block forbids to wake the model, an empty reason allows it again.
func (e *engine) block(why string) { e.mu.Lock(); e.blocked = why; e.mu.Unlock() }

// unblock takes back this reason, not the one of somebody else.
func (e *engine) unblock(why string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.blocked == why {
		e.blocked = ""
	}
}

var (
	errNoModel = errors.New("no model is running, start one in vramap")
	errPaused  = errors.New("the model is paused by a rule in vramap")
	errTuning  = errors.New("vramap is measuring the model, ask again later")
)

// wake returns the running model. If it is asleep or still loading, it waits for it.
func (e *engine) wake(ctx context.Context) (*chatServer, error) {
	if e == nil {
		return nil, errNoModel
	}
	for {
		e.waking.Lock()
		e.mu.Lock()
		state, blocked, last := e.now, e.blocked, e.last
		if blocked == "" && state.State == "ready" {
			e.used = time.Now() // so that it does not fall asleep before the question arrives
		}
		e.mu.Unlock()
		if blocked == "" && state.State == "asleep" && last != nil {
			e.begin(last)
			state.State = "starting"
		}
		e.waking.Unlock()
		switch {
		case blocked == "tune":
			return nil, errTuning
		case blocked != "":
			return nil, errPaused
		case state.State == "ready":
			return e.server(), nil
		case state.State != "starting":
			return nil, errNoModel
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
}

// busy counts an answer until the returned function is called.
func (e *engine) busy() func() {
	if e == nil {
		return func() {}
	}
	e.mu.Lock()
	e.active++
	e.mu.Unlock()
	return func() { e.mu.Lock(); e.active--; e.used = time.Now(); e.mu.Unlock() }
}

// idle says how long nobody has asked the running model.
func (e *engine) idle() time.Duration {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.now.State != "ready" || e.active > 0 || e.blocked != "" {
		return 0
	}
	return time.Since(e.used)
}

func (e *engine) asleep() *Asleep {
	if e == nil {
		return nil
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.now.State != "asleep" {
		return nil
	}
	return &Asleep{e.now.Name, e.now.Why}
}

func (e *engine) job() (*job, string) {
	if e == nil {
		return nil, ""
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.last, e.now.State
}

// cardFree is a card as the engine names it and its free memory, MiB.
type cardFree struct {
	name string
	free int
	hide int // taken by other programs, but free in the eyes of the engine
}

// honest corrects the free memory by the driver. On Windows the engine does not see what other programs have taken,
// a game for example, and would put a part of the model into the slow system memory without a word.
func honest(cards []cardFree, gpus []GPU) []cardFree {
	for i, c := range cards {
		for _, g := range gpus {
			if c.name == "CUDA"+strconv.Itoa(g.Index) && !g.Lost && g.MemTotal != nil && g.MemUsed != nil {
				if real := max(0, int(*g.MemTotal-*g.MemUsed)); c.free-real > 128 {
					cards[i].free, cards[i].hide = real, c.free-real
				}
			}
		}
	}
	return cards
}

// settled reads the cards when the memory of the model before is free again.
func (e *engine) settled(ctx context.Context) []GPU {
	if e.gpus == nil {
		return nil
	}
	used := func(l []GPU) (n float64) {
		for _, g := range l {
			if g.MemUsed != nil {
				n += *g.MemUsed
			}
		}
		return n
	}
	now := e.gpus()
	for i := 0; i < 10 && ctx.Err() == nil; i++ {
		time.Sleep(100 * time.Millisecond)
		before := used(now)
		if now = e.gpus(); used(now) > before-64 {
			break
		}
	}
	return now
}

// usualSpare is left free on every card when there is enough memory, tightSpare when a part goes to the system memory anyway.
const usualSpare, tightSpare = 1024, 512

// split is the cards for a model and how much stays free on each, MiB.
type split struct {
	names []string
	keep  []int
}

// choose takes the fewest cards that hold need MiB with at least spare left on each, the ones with the most room
// first, or every card if the user wants so. ok is false if all of them together are too small.
func choose(need int, cards []cardFree, spare int, j *job) (s split, ok bool) {
	keep := func(c cardFree) int { return max(spare, j.rules[c.name]) }
	var by []cardFree
	for _, c := range cards {
		if j.rules[c.name] >= 0 {
			by = append(by, c)
		}
	}
	sort.SliceStable(by, func(a, b int) bool { return by[a].free-keep(by[a]) > by[b].free-keep(by[b]) })
	take, room := map[string]bool{}, 0
	for _, c := range by {
		if c.free <= keep(c) || ok && !j.opts.All {
			break
		}
		take[c.name] = true
		room += c.free - keep(c)
		ok = room*20 >= need*21 // layers do not fill a card to the last byte
	}
	for _, c := range cards {
		if take[c.name] || !ok && j.rules[c.name] >= 0 {
			s.names, s.keep = append(s.names, c.name), append(s.keep, keep(c)+c.hide)
		}
	}
	return s, ok
}

// layout is the largest reserve with which the whole model still stays on the cards.
func layout(need int, cards []cardFree, j *job) (split, int) {
	if n := j.opts.Spare; n > 0 {
		s, _ := choose(need, cards, n, j)
		return s, n
	}
	for _, spare := range []int{usualSpare, 512, 256} {
		if s, ok := choose(need, cards, spare, j); ok {
			return s, spare
		}
	}
	s, _ := choose(need, cards, tightSpare, j)
	return s, tightSpare
}

// start puts this model in place of the one that runs.
func (e *engine) start(j *job) {
	e.waking.Lock()
	defer e.waking.Unlock()
	e.begin(j)
}

func (e *engine) begin(j *job) {
	e.quit()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	first := usualSpare
	if j.opts.Spare > 0 {
		first = j.opts.Spare
	}
	e.mu.Lock()
	e.now, e.halt, e.done, e.last = engineState{State: "starting", Name: j.name, Context: j.opts.Context, Spare: first}, cancel, done, j
	e.mu.Unlock()
	go func() {
		defer close(done)
		defer cancel()
		spare, need := first, 0
		var on split
		var cards []cardFree
		gpus := e.settled(ctx)
		for {
			e.mu.Lock()
			e.now.Spare = spare
			e.mu.Unlock()
			better := false
			ready, oom, last := e.run(ctx, j, spare, on, func(n int, c []cardFree) bool {
				if need > 0 {
					return false // only the first start measures all cards
				}
				need, cards = n, honest(c, gpus)
				var s int
				on, s = layout(n, c, j)
				better = s != spare || len(on.names) != len(c)
				// With one card and enough room it takes the whole model in any case.
				if one := len(c) == 1 && len(on.keep) == 1; !one || n*21 > (c[0].free+c[0].hide-on.keep[0])*20 {
					for _, k := range on.keep {
						better = better || k != spare
					}
				}
				spare = s
				return better
			})
			if ctx.Err() != nil {
				return
			}
			if need > 0 && len(on.names) == 0 {
				e.fail("no-cards")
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
					on, _ = choose(need, cards, spare, j)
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
func (e *engine) run(all context.Context, j *job, spare int, on split, measured func(need int, cards []cardFree) bool) (ready, oom bool, last string) {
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

	target := strconv.Itoa(spare)
	if len(on.keep) > 0 {
		each := make([]string, len(on.keep))
		for i, k := range on.keep {
			each[i] = strconv.Itoa(k)
		}
		target = strings.Join(each, ",")
	}
	args := []string{"-m", j.path, "-c", strconv.Itoa(j.opts.Context), "-np", "1", "--fit", "on", "--fit-target", target,
		"--host", "127.0.0.1", "--port", port, "--alias", j.name, "--offline", "-lv", "5"}
	if len(on.names) > 0 {
		args = append(args, "--device", strings.Join(on.names, ","))
	}
	if j.opts.Small {
		args = append(args, "--cache-type-k", "q8_0", "--cache-type-v", "q8_0")
	}
	if j.opts.Draft && e.drafts {
		args = append(args, "--spec-type", "ngram-simple")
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
					cards = append(cards, cardFree{name: f[1], free: free})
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
				m.Name = j.name
			}
			e.mu.Lock()
			if ctx.Err() == nil {
				e.now.State, e.place, e.url, e.key, e.used = "ready", m, "http://"+addr, key, time.Now()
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

var errMemory, errNoServer, errNoFile = errors.New("memory"), errors.New("no llama-server"), errors.New("no such model")

// prepare makes a job of a model from the list, and refuses what this computer cannot hold.
// Without an ID it is the model that runs or sleeps now, with other options.
func (s *server) prepare(id string, o engineOptions, longest int) (*job, error) {
	if id == "" {
		j, _ := s.engine.job()
		if j == nil {
			return nil, errNoModel
		}
		return j.with(o, newLocal(s.smi).Read().GPUs), nil
	}
	s.models.mu.Lock()
	m, ok := s.models.whole[id]
	s.models.mu.Unlock()
	if !ok {
		return nil, errNoFile
	}
	if !s.engine.find() {
		return nil, errNoServer
	}
	s.engine.stop() // its memory counts as free
	st := newLocal(s.smi).Read()
	if !enough(m.Size, st) {
		return nil, errMemory
	}
	return job{path: m.Path, name: m.Name, size: m.Size, longest: longest}.with(o, st.GPUs), nil
}

func refuse(w http.ResponseWriter, err error) {
	code := http.StatusNotFound
	if err == errMemory {
		code = http.StatusUnprocessableEntity
	}
	http.Error(w, err.Error(), code)
}

// engines answers what runs (GET), starts a model from the list (POST), wakes the one that is asleep (PUT) and stops it (DELETE).
func (s *server) engines(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodDelete:
		s.tune.stop()
		s.engine.stop()
	case http.MethodPut:
		ctx, cancel := context.WithCancel(r.Context())
		cancel() // starts it and does not wait
		if _, err := s.engine.wake(ctx); err == errPaused || err == errTuning || err == errNoModel {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
	case http.MethodPost:
		var q struct {
			ID      string `json:"id"`
			Longest int    `json:"longest"`
			engineOptions
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&q) != nil || !q.valid() || q.Longest < 0 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		s.tune.stop()
		j, err := s.prepare(q.ID, q.engineOptions, q.Longest)
		if err != nil {
			refuse(w, err)
			return
		}
		s.engine.block("") // the word of the user goes before the rules
		s.engine.start(j)
	default:
		http.Error(w, "use GET, POST, PUT or DELETE", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(s.engine.state())
}
