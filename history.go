package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"sync"
	"time"
)

// recorder keeps the last minutes of readings, so that after a trouble one can see what was before it.
// They are in memory and in a file of this run. A trouble gets a file of its own, the newest ones are kept.
// No questions or answers are written down, only how long they took. A nil recorder records nothing.
type recorder struct {
	mu      sync.Mutex
	dir     string // "" is memory only
	path    string
	samples []sample
	cards   []cardInfo
	wait    []byte // lines that are not in the file yet
	wrote   time.Time
	size    int
	events  []event
	open    []event // the minute after them is not over yet
	last    map[string]int64
	bad     map[string]bool
	engine  string
	since   time.Time // recording without a gap from here on
	swept   time.Time
	busy    int
	answers []answer
}

// sample is one second of the whole board.
type sample struct {
	T       int64        `json:"t"`
	CPU     *float64     `json:"cpu"`
	RAM     *float64     `json:"ram"` // MiB
	Cards   []cardSample `json:"cards"`
	Model   string       `json:"model,omitempty"`
	Engine  string       `json:"engine,omitempty"`  // state of the model started here, "tune" while it is measured
	Busy    int          `json:"busy,omitempty"`    // answers that go through vramap
	Answers []answer     `json:"answers,omitempty"` // finished in this second
}

type cardSample struct {
	ID    string   `json:"id"`
	Temp  *float64 `json:"temp"`
	Fan   *float64 `json:"fan"`
	Util  *float64 `json:"util"`
	Mem   *float64 `json:"mem"`
	Power *float64 `json:"power"`
	Clock *float64 `json:"clock"`
	Gen   *float64 `json:"gen"`
	Width *float64 `json:"width"`
	Hot   bool     `json:"hot,omitempty"` // slowed down by heat
	Lost  bool     `json:"lost,omitempty"`
}

// cardInfo is what does not change from second to second.
type cardInfo struct {
	ID       string   `json:"id"`
	Index    int      `json:"index"`
	Name     string   `json:"name"`
	Machine  string   `json:"machine,omitempty"`
	MemTotal *float64 `json:"memTotal"`
	ClockMax *float64 `json:"clockMax"`
	WidthMax *float64 `json:"widthMax"`
}

// answer is the speed of one answer, without a word of it.
type answer struct {
	First  float64 `json:"first"`            // milliseconds until the first word
	Speed  float64 `json:"speed"`            // tokens a second
	Tokens int     `json:"tokens"`           // of the answer
	Read   int     `json:"read,omitempty"`   // tokens of the question that had to be read
	Other  bool    `json:"other,omitempty"`  // asked by another program
	Asleep bool    `json:"asleep,omitempty"` // the model had to be loaded first
}

// event is a trouble. Kind is "lost", "hot", "failed", "gone" (no connection to a machine) or
// "cut" (vramap did not stop in the usual way: no power, a crash, or closed by force).
type event struct {
	ID    int64  `json:"id"` // its time in milliseconds
	Kind  string `json:"kind"`
	Card  string `json:"card,omitempty"`
	Name  string `json:"name,omitempty"` // the card, the machine or the model
	What  string `json:"what,omitempty"` // the reason from the engine
	Model string `json:"model,omitempty"`
}

type record struct {
	Event   *event     `json:"event,omitempty"`
	Cards   []cardInfo `json:"cards"`
	Samples []sample   `json:"samples"`
}

const (
	keepSamples  = 15 * 60 * 1000 // milliseconds in memory and in the file
	beforeEvent  = 5 * 60 * 1000
	afterEvent   = 60 * 1000
	keepEvents   = 20
	quietBetween = 10 * 60 * 1000 // the same trouble of the same card counts once
	hotFrom      = 88             // isHot in gpu.ts
)

func openRecorder(dir string) *recorder {
	r := &recorder{dir: dir, last: map[string]int64{}, bad: map[string]bool{}}
	if dir == "" || os.MkdirAll(dir, 0o700) != nil {
		r.dir = ""
		return r
	}
	r.path = filepath.Join(dir, fmt.Sprintf("run-%d-%d.jsonl", time.Now().UnixMilli(), os.Getpid()))
	files, _ := filepath.Glob(filepath.Join(dir, "event-*.json"))
	for _, f := range files {
		if x, err := readRecord(f); err == nil {
			r.events = append(r.events, *x.Event)
		}
	}
	slices.SortFunc(r.events, func(a, b event) int { return int(a.ID - b.ID) })
	return r
}

func readRecord(path string) (*record, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	x := &record{}
	if err := json.Unmarshal(b, x); err != nil || x.Event == nil {
		return nil, fmt.Errorf("not a record")
	}
	return x, nil
}

func (r *recorder) file(id int64) string {
	return filepath.Join(r.dir, fmt.Sprintf("event-%d.json", id))
}

// add writes down one second. problem is why the model started here has failed.
func (r *recorder) add(st State, engine, problem string) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	n := len(r.samples)
	if n > 0 && st.Time-r.samples[n-1].T < 700 && st.Time >= r.samples[n-1].T {
		return
	}
	if n == 0 || st.Time-r.samples[n-1].T > 10_000 || st.Time < r.samples[n-1].T {
		r.since = time.Now()
	}
	p := sample{T: st.Time, CPU: st.Host.CPUUtil, RAM: st.Host.RAMUsed, Cards: []cardSample{}, Engine: engine, Busy: r.busy, Answers: r.answers}
	r.answers = nil
	if st.Model != nil {
		p.Model = st.Model.Name
	}
	var info []cardInfo
	var now []event
	for i, m := range append([]State{st}, st.Beside...) {
		name := m.Machine
		_, met := r.bad["gone "+name] // a machine that was off from the start is no trouble
		if m.Error != "connecting" && r.turn("gone "+name, m.Error == "ssh-failed" && m.Seen > 0) && met {
			now = append(now, event{Kind: "gone", Name: name})
		}
		if m.Seen > 0 {
			continue // old readings are not written down as new ones
		}
		at := name
		if i == 0 {
			at = ""
		}
		for _, g := range m.GPUs {
			info = append(info, cardInfo{g.ID, g.Index, g.Name, at, g.MemTotal, g.ClockMax, g.WidthMax})
			p.Cards = append(p.Cards, cardSample{g.ID, g.Temp, g.Fan, g.Util, g.MemUsed, g.Power, g.Clock, g.Gen, g.Width, g.Throttle, g.Lost})
			full := fmt.Sprintf("GPU %d %s", g.Index, g.Name)
			if r.turn("lost "+g.ID, g.Lost) {
				now = append(now, event{Kind: "lost", Card: g.ID, Name: full})
			}
			if r.turn("hot "+g.ID, !g.Lost && (g.Throttle || g.Temp != nil && *g.Temp >= hotFrom)) {
				now = append(now, event{Kind: "hot", Card: g.ID, Name: full})
			}
		}
	}
	if engine == "failed" && r.engine != "failed" && r.engine != "" && problem != "no-cards" {
		now = append(now, event{Kind: "failed", What: problem})
	}
	r.engine = engine
	if len(info) > 0 && !slices.EqualFunc(info, r.cards, func(a, b cardInfo) bool { return a.ID == b.ID }) {
		r.cards = info
		r.line(map[string]any{"info": info})
	}
	r.samples = append(r.samples, p)
	r.line(p)
	if i := slices.IndexFunc(r.samples, func(x sample) bool { return p.T-x.T <= keepSamples }); i > 60 {
		r.samples = append([]sample{}, r.samples[i:]...)
	}
	for _, e := range now {
		key := e.Kind + " " + e.Card + e.Name + e.What
		if t, ok := r.last[key]; ok && p.T-t < quietBetween {
			continue
		}
		r.last[key] = p.T
		if e.ID = p.T; e.Model == "" {
			e.Model = r.model()
		}
		for slices.ContainsFunc(r.events, func(x event) bool { return x.ID == e.ID }) {
			e.ID++
		}
		r.open = append(r.open, e)
		r.keep(e, r.samples, r.cards) // at once: the computer may not live another minute
	}
	r.open = slices.DeleteFunc(r.open, func(e event) bool {
		if p.T-e.ID < afterEvent {
			return false
		}
		if slices.ContainsFunc(r.events, func(x event) bool { return x.ID == e.ID }) { // not deleted by the user
			r.keep(e, r.samples, r.cards)
		}
		return true
	})
	if len(now) > 0 || time.Since(r.wrote) > 5*time.Second {
		r.flush()
	}
	if time.Since(r.since) > 30*time.Second && time.Since(r.swept) > time.Minute {
		r.sweep()
	}
}

// model is the last one that was in memory: when a card is lost, the model is gone with it.
func (r *recorder) model() string {
	for i := len(r.samples) - 1; i >= max(0, len(r.samples)-30); i-- {
		if m := r.samples[i].Model; m != "" {
			return m
		}
	}
	return ""
}

// turn is true in the moment when something becomes bad.
func (r *recorder) turn(key string, bad bool) bool {
	was := r.bad[key]
	r.bad[key] = bad
	return bad && !was
}

// keep writes the file of an event and forgets the oldest ones.
func (r *recorder) keep(e event, all []sample, cards []cardInfo) {
	if !slices.ContainsFunc(r.events, func(x event) bool { return x.ID == e.ID }) {
		r.events = append(r.events, e)
		slices.SortFunc(r.events, func(a, b event) int { return int(a.ID - b.ID) })
	}
	if r.dir == "" {
		return
	}
	x := record{Event: &e, Cards: cards, Samples: []sample{}}
	for _, p := range all {
		if p.T >= e.ID-beforeEvent && p.T <= e.ID+afterEvent {
			x.Samples = append(x.Samples, p)
		}
	}
	if b, err := json.Marshal(x); err == nil && os.WriteFile(r.file(e.ID)+".new", b, 0o600) == nil {
		_ = os.Rename(r.file(e.ID)+".new", r.file(e.ID))
	}
	for len(r.events) > keepEvents {
		_ = os.Remove(r.file(r.events[0].ID))
		r.events = r.events[1:]
	}
}

func (r *recorder) line(v any) {
	if r.dir == "" {
		return
	}
	b, _ := json.Marshal(v)
	r.wait = append(append(r.wait, b...), '\n')
}

// flush writes the waiting lines. The file starts anew when it holds much more than the last minutes.
func (r *recorder) flush() {
	r.wrote = time.Now()
	if r.dir == "" || len(r.wait) == 0 {
		return
	}
	if r.size > 1<<16 && r.size > 2*r.bytes() {
		r.wait = nil
		r.line(map[string]any{"info": r.cards})
		for _, p := range r.samples {
			r.line(p)
		}
		if os.WriteFile(r.path+".new", r.wait, 0o600) == nil && os.Rename(r.path+".new", r.path) == nil {
			r.size, r.wait = len(r.wait), nil
			return
		}
	}
	f, err := os.OpenFile(r.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		r.wait = nil // a full disk must not fill the memory too
		return
	}
	defer f.Close()
	n, _ := f.Write(r.wait)
	_ = f.Sync()
	r.size += n
	r.wait = nil
}

// bytes is about the size of the samples in memory.
func (r *recorder) bytes() int {
	b, _ := json.Marshal(r.samples[len(r.samples)-1])
	return (len(b) + 1) * len(r.samples)
}

// stop marks the end of the file: this run ended in the usual way.
func (r *recorder) stop() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.line(map[string]bool{"end": true})
	r.flush()
	r.dir = ""
}

// sweep looks at the files of earlier runs. One without an end tells about a crash or a power cut.
// Another vramap may be running now, its file is fresh.
func (r *recorder) sweep() {
	r.swept = time.Now()
	files, _ := filepath.Glob(filepath.Join(r.dir, "run-*.jsonl"))
	for _, f := range files {
		st, err := os.Stat(f)
		if r.dir == "" || f == r.path || err != nil || time.Since(st.ModTime()) < 20*time.Second {
			continue
		}
		cards, all, ended := readRun(f)
		if n := len(all); n > 0 && !ended {
			e := event{ID: all[n-1].T, Kind: "cut"}
			for i := n - 1; i >= max(0, n-30) && e.Model == ""; i-- {
				e.Model = all[i].Model
			}
			r.keep(e, all, cards)
		}
		_ = os.Remove(f)
	}
}

func readRun(path string) (cards []cardInfo, all []sample, ended bool) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 1<<20)
	for sc.Scan() {
		var l struct {
			Info []cardInfo `json:"info"`
			End  bool       `json:"end"`
			sample
		}
		if json.Unmarshal(sc.Bytes(), &l) != nil {
			continue // the last line may be cut in the middle
		}
		switch {
		case l.End:
			ended = true
		case l.Info != nil:
			cards = l.Info
		case l.T > 0:
			all = append(all, l.sample)
		}
	}
	return
}

func (r *recorder) latest() *event {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.events) == 0 {
		return nil
	}
	e := r.events[len(r.events)-1]
	return &e
}

// meter measures one answer while it passes through vramap.
type meter struct {
	r            *recorder
	start, first time.Time
	tail         []byte
	other, slept bool
}

func (r *recorder) meter(other, slept bool) *meter {
	if r != nil {
		r.mu.Lock()
		r.busy++
		r.mu.Unlock()
	}
	return &meter{r: r, start: time.Now(), other: other, slept: slept}
}

func (m *meter) Write(p []byte) (int, error) {
	if m.first.IsZero() {
		m.first = time.Now()
	}
	m.tail = append(m.tail, p...)
	if n := len(m.tail); n > 16<<10 {
		m.tail = append([]byte{}, m.tail[n-4<<10:]...)
	}
	return len(p), nil
}

var (
	reSpeed   = regexp.MustCompile(`"predicted_per_second":\s*([\d.]+)`)
	reMade    = regexp.MustCompile(`"(?:predicted_n|completion_tokens)":\s*(\d+)`)
	reReadMs  = regexp.MustCompile(`"prompt_ms":\s*([\d.]+)`)
	reReadN   = regexp.MustCompile(`"prompt_n":\s*(\d+)`)
	reReadAll = regexp.MustCompile(`"prompt_tokens":\s*(\d+)`)
)

// end counts the answer, if the server said how many tokens it had. The numbers of the server go before our own.
func (m *meter) end() {
	if m.r == nil {
		return
	}
	num := func(re *regexp.Regexp) float64 {
		all := re.FindAllSubmatch(m.tail, -1) // the last one: the text of the answer comes before
		if len(all) == 0 {
			return 0
		}
		v, _ := strconv.ParseFloat(string(all[len(all)-1][1]), 64)
		return v
	}
	a := answer{Tokens: int(num(reMade)), Speed: num(reSpeed), First: num(reReadMs), Read: int(num(reReadN)), Other: m.other, Asleep: m.slept}
	if a.Speed == 0 && !m.first.IsZero() {
		if s := time.Since(m.first).Seconds(); s > .05 {
			a.Speed = float64(a.Tokens) / s
		}
		a.First, a.Read = float64(m.first.Sub(m.start).Milliseconds()), int(num(reReadAll))
	}
	m.r.mu.Lock()
	defer m.r.mu.Unlock()
	m.r.busy--
	if a.Tokens > 1 && a.Speed > 0 {
		m.r.answers = append(m.r.answers, a)
	}
}

// tap lets a body pass through the meter.
func (m *meter) tap(b io.ReadCloser) io.ReadCloser {
	return struct {
		io.Reader
		io.Closer
	}{io.TeeReader(b, m), b}
}

// histories gives the page the last minutes (GET, after=time for the new ones only), the record of one event
// (GET event=id) or deletes it (DELETE event=id).
func (s *server) histories(w http.ResponseWriter, r *http.Request) {
	h := s.history
	if h == nil {
		http.NotFound(w, r)
		return
	}
	id, _ := strconv.ParseInt(r.URL.Query().Get("event"), 10, 64)
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	h.mu.Lock()
	defer h.mu.Unlock()
	known := slices.IndexFunc(h.events, func(e event) bool { return e.ID == id })
	if id != 0 && known < 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	switch {
	case r.Method == http.MethodGet && id != 0:
		b, err := os.ReadFile(h.file(id))
		if err != nil {
			http.Error(w, "the record is gone", http.StatusNotFound)
			return
		}
		_, _ = io.Copy(w, bytes.NewReader(b))
	case r.Method == http.MethodGet:
		i, _ := slices.BinarySearchFunc(h.samples, after+1, func(x sample, t int64) int { return int(x.T - t) })
		_ = json.NewEncoder(w).Encode(map[string]any{"cards": append([]cardInfo{}, h.cards...), "samples": append([]sample{}, h.samples[i:]...), "events": append([]event{}, h.events...)})
	case r.Method == http.MethodDelete && id != 0:
		_ = os.Remove(h.file(id))
		h.events = slices.Delete(h.events, known, known+1)
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "use GET or DELETE", http.StatusMethodNotAllowed)
	}
}

// phase is the state of the model started here, for the recorder.
func (e *engine) phase() (state, problem string) {
	if e == nil {
		return "", ""
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.blocked == "tune" {
		return "tune", ""
	}
	return e.now.State, e.now.Problem
}
