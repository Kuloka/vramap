package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// tuner starts one model with several options and measures its answers on the cards of this computer.
// Every measurement is repeated, and an option wins only if it is faster than the spread between the repeats.
type tuner struct {
	mu   sync.Mutex
	now  tuneState
	halt context.CancelFunc
	done chan struct{}
}

type tuneState struct {
	State string    `json:"state"` // "off", "running", "done", "failed", "stopped"
	Name  string    `json:"name"`
	Rows  []tuneRow `json:"rows"`
	Best  int       `json:"best"`           // place in Rows, -1 while it is not known
	Left  int       `json:"left,omitempty"` // options still to try
}

type tuneRow struct {
	Key     string        `json:"key"` // "auto", "all", "wide", "small", "draft"
	Options engineOptions `json:"options"`
	State   string        `json:"state"`   // "starting", "measuring", "done" or the problem
	First   float64       `json:"first"`   // milliseconds until the first word
	Talk    float64       `json:"talk"`    // tokens a second, the middle one of the repeats
	Low     float64       `json:"low"`     // the slowest repeat
	High    float64       `json:"high"`    // the fastest repeat
	Code    float64       `json:"code"`    // the same for changing a piece of code
	Cards   int           `json:"cards"`   // cards with layers
	Outside float64       `json:"outside"` // MiB in the system memory
}

func (t *tuner) state() tuneState {
	t.mu.Lock()
	defer t.mu.Unlock()
	s := t.now
	if s.State == "" {
		s.State, s.Best = "off", -1
	}
	s.Rows = append([]tuneRow{}, s.Rows...)
	return s
}

func (t *tuner) set(f func(s *tuneState)) { t.mu.Lock(); f(&t.now); t.mu.Unlock() }

// stop ends the measurement and waits for it.
func (t *tuner) stop() {
	if t == nil {
		return
	}
	t.mu.Lock()
	halt, done := t.halt, t.done
	t.mu.Unlock()
	if halt != nil {
		halt()
		<-done
	}
}

func (t *tuner) run(e *engine, base *job, gpus []GPU) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	t.mu.Lock()
	t.now, t.halt, t.done = tuneState{State: "running", Name: base.name, Best: -1, Left: 1}, cancel, done
	t.mu.Unlock()
	e.block("tune") // questions of others would spoil the numbers
	go func() {
		defer close(done)
		defer cancel()
		defer e.unblock("tune")
		auto := base.opts
		auto.All, auto.Draft = false, false // the reserve, the cache and the rules of the cards are the choice of the user
		queue := []tuneRow{{Key: "auto", Options: auto}}
		for i := 0; i < len(queue); i++ {
			row := queue[i]
			row.State = "starting"
			t.set(func(s *tuneState) { s.Rows = append(s.Rows, row); s.Left = len(queue) - i })
			save := func() { t.set(func(s *tuneState) { s.Rows[i] = row }) }
			e.start(base.with(row.Options, gpus))
			row.State = e.settle(ctx)
			if ctx.Err() == nil && row.State == "ready" {
				row.State = "measuring"
				used := row.see(e.model())
				save()
				row.State = row.measure(ctx, e.server())
				if i == 0 {
					queue = append(queue, others(auto, gpus, used, e.drafts)...)
				}
			}
			if ctx.Err() != nil {
				e.stop()
				t.set(func(s *tuneState) { s.State, s.Left = "stopped", 0 })
				return
			}
			save()
			if i == 0 && row.State != "done" { // the others need the first one to be compared with
				e.stop()
				t.set(func(s *tuneState) { s.State, s.Left = "failed", 0 })
				return
			}
		}
		at := best(t.state().Rows)
		last := base.with(t.state().Rows[at].Options, gpus)
		t.set(func(s *tuneState) { s.State, s.Best, s.Left = "done", at, 0 })
		e.start(last) // the winner stays in memory
	}()
}

// others are the options worth a try after the first run. used are the cards that got layers in it.
func others(auto engineOptions, gpus []GPU, used map[int]bool, drafts bool) (list []tuneRow) {
	free, wide := 0, 0.0
	for _, g := range gpus {
		if auto.Cards[g.ID] >= 0 && !g.Lost {
			free++
			if g.Width != nil {
				wide = max(wide, *g.Width)
			}
		}
	}
	if len(used) > 0 && len(used) < free {
		o := auto
		o.All = true
		list = append(list, tuneRow{Key: "all", Options: o})
	}
	// A card on a narrow riser can hold back the rest, so one try goes without such cards.
	o, left := auto, 0
	o.Cards = map[string]int{}
	narrow := false
	for _, g := range gpus {
		if v := auto.Cards[g.ID]; v != 0 {
			o.Cards[g.ID] = v
		}
		switch {
		case auto.Cards[g.ID] < 0 || g.Lost:
		case g.Width != nil && *g.Width*4 <= wide:
			o.Cards[g.ID] = -1
			narrow = narrow || used[g.Index]
		default:
			left++
		}
	}
	if narrow && left > 0 {
		list = append(list, tuneRow{Key: "wide", Options: o})
	}
	if !auto.Small {
		o := auto
		o.Small = true
		list = append(list, tuneRow{Key: "small", Options: o})
	}
	if drafts {
		o := auto
		o.Draft = true
		list = append(list, tuneRow{Key: "draft", Options: o})
	}
	return list
}

// best is the first row unless another one is faster beyond the spread. Guessing ahead helps with code,
// so it also wins if it is much faster there and not slower in a conversation.
func best(rows []tuneRow) int {
	at := 0
	for i, r := range rows {
		b := rows[at]
		if i == 0 || r.State != "done" {
			continue
		}
		if r.Low > b.High || r.Key == "draft" && r.Talk >= b.Low && r.Code > b.Code*1.25 {
			at = i
		}
	}
	return at
}

func (r *tuneRow) see(m *Model) map[int]bool {
	used := map[int]bool{}
	if m == nil {
		return used
	}
	for _, d := range m.Devices {
		if n, ok := strings.CutPrefix(d.Device, "CUDA"); ok {
			k := 0
			for _, c := range n {
				k = k*10 + int(c-'0')
			}
			used[k] = true
			r.Cards++
		} else {
			r.Outside += d.Weights + d.KV
		}
	}
	return used
}

const (
	tuneTalk = "Explain in about 200 words how a graphics card draws a picture."
	tuneCode = "Rename the variable total to sum in this code and return all of it, nothing else.\n\n"
)

// tuneText is a plain piece of code, long enough to have something to repeat.
var tuneText = func() string {
	var b strings.Builder
	for _, k := range []string{"load", "fan", "power", "memory", "clock", "heat"} {
		b.WriteString("func " + k + "Average(cards []Card) float64 {\n\ttotal, count := 0.0, 0\n\tfor _, card := range cards {\n\t\tif card.Lost || card." + k + " == nil {\n\t\t\tcontinue\n\t\t}\n\t\ttotal += *card." + k + "\n\t\tcount++\n\t}\n\tif count == 0 {\n\t\treturn 0\n\t}\n\treturn total / float64(count)\n}\n\n")
	}
	return b.String()
}()

type timing struct {
	Prompt float64 `json:"prompt_ms"`
	Speed  float64 `json:"predicted_per_second"`
}

func (r *tuneRow) measure(ctx context.Context, c *chatServer) string {
	if c == nil {
		return "llama-server stopped"
	}
	ask := func(text string, tokens int) (timing, bool) {
		body, _ := json.Marshal(map[string]any{"messages": []map[string]string{{"role": "user", "content": text}}, "max_tokens": tokens, "temperature": 0, "cache_prompt": false})
		q, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url+"/v1/chat/completions", bytes.NewReader(body))
		if err != nil {
			return timing{}, false
		}
		q.Header.Set("Content-Type", "application/json")
		q.Header.Set("Authorization", "Bearer "+c.key)
		a, err := chatHTTP.Do(q)
		if err != nil {
			return timing{}, false
		}
		defer a.Body.Close()
		var v struct{ Timings timing }
		return v.Timings, a.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(a.Body, 4<<20)).Decode(&v) == nil && v.Timings.Speed > 0
	}
	times := func(n int, text string, tokens int) (speed, first []float64) {
		for i := 0; i < n; i++ {
			v, ok := ask(text, tokens)
			if !ok {
				return nil, nil
			}
			speed, first = append(speed, v.Speed), append(first, v.Prompt+1000/v.Speed)
		}
		sort.Float64s(speed)
		sort.Float64s(first)
		return speed, first
	}
	speed, first := times(5, tuneTalk, 160)
	code, _ := times(3, tuneCode+tuneText, 400)
	if speed == nil || code == nil {
		return "llama-server stopped"
	}
	r.First, r.Low, r.Talk, r.High, r.Code = first[2], speed[0], speed[2], speed[4], code[1]
	return "done"
}

// settle waits until the start is over and returns "ready" or the problem.
func (e *engine) settle(ctx context.Context) string {
	for {
		e.mu.Lock()
		s := e.now
		e.mu.Unlock()
		switch s.State {
		case "ready":
			return "ready"
		case "failed":
			return s.Problem
		case "starting":
		default:
			return "llama-server stopped"
		}
		select {
		case <-ctx.Done():
			return "stopped"
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// tunes shows the measurements (GET), starts them for one model (POST) and stops them (DELETE).
func (s *server) tunes(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodDelete:
		s.tune.stop()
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
		s.tune.run(s.engine, j, newLocal(s.smi).Read().GPUs)
	default:
		http.Error(w, "use GET, POST or DELETE", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(s.tune.state())
}
