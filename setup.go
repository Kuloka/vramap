package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// setup is what vramap does by itself: named options for a start, and rules that work without the page.
type setup struct {
	Profiles []profile     `json:"profiles"`
	Idle     int           `json:"idle"` // minutes without a question, then the model leaves the memory; 0 is never
	Programs []programRule `json:"programs"`
}

type profile struct {
	Name    string        `json:"name"`
	Options engineOptions `json:"options"`
}

// programRule: while the program runs, the model works with this profile, or leaves the memory if there is none.
type programRule struct {
	Program string `json:"program"`
	Profile string `json:"profile"`
}

var reProgram = regexp.MustCompile(`^[^\\/:*?"<>|\x00-\x1f]{1,80}$`)

func (u setup) valid() bool {
	if len(u.Profiles) > 30 || len(u.Programs) > 20 || u.Idle < 0 || u.Idle > 1440 {
		return false
	}
	names := map[string]bool{"": true}
	for _, p := range u.Profiles {
		if names[p.Name] || len(p.Name) > 120 || !p.Options.valid() {
			return false
		}
		names[p.Name] = true
	}
	for _, r := range u.Programs {
		if !reProgram.MatchString(r.Program) || !names[r.Profile] {
			return false
		}
	}
	return true
}

func (s *store) setup() setup {
	u := setup{}
	if s != nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		u = s.data.Setup
	}
	if u.Profiles == nil {
		u.Profiles = []profile{}
	}
	if u.Programs == nil {
		u.Programs = []programRule{}
	}
	return u
}

// cooldown is the temperature chosen in the chat, 0 is off.
func (s *store) cooldown() float64 {
	if s == nil {
		return 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	v, _ := strconv.ParseFloat(s.data.Page["cooldown"], 64)
	return v
}

// setups gives the page the profiles and rules (GET) and saves all of them (POST).
func (s *server) setups(w http.ResponseWriter, r *http.Request) {
	if s.store == nil {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		var u setup
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<18)).Decode(&u) != nil || !u.valid() {
			http.Error(w, "bad settings", http.StatusBadRequest)
			return
		}
		s.store.mu.Lock()
		s.store.data.Setup = u
		s.store.save()
		s.store.mu.Unlock()
	default:
		http.Error(w, "use GET or POST", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(s.store.setup())
}

// watcher follows the rules. While a program from them runs, it remembers what to bring back.
type watcher struct {
	s       *server
	running func() []string // names of the programs that run now, in small letters
	on      string          // the program whose rule works now
	before  *job            // was in memory when it came
	during  *job            // put there by the rule, nil if the rule has emptied the memory
}

func (s *server) watch() {
	w := &watcher{s: s, running: programs}
	for {
		time.Sleep(2 * time.Second)
		w.step()
	}
}

func (w *watcher) step() {
	u, e := w.s.store.setup(), w.s.engine
	if u.Idle > 0 && e.idle() >= time.Duration(u.Idle)*time.Minute {
		e.sleep("idle")
	}
	if len(u.Programs) == 0 && w.on == "" {
		return
	}
	var rule *programRule
	names := w.running()
	for i, r := range u.Programs {
		if slices.Contains(names, strings.ToLower(r.Program)) {
			rule = &u.Programs[i]
			break
		}
	}
	switch {
	case rule != nil && w.on == "":
		w.come(u, *rule)
	case w.on != "" && (rule == nil || rule.Program != w.on):
		w.gone()
		if rule != nil {
			w.come(u, *rule)
		}
	}
}

func (w *watcher) come(u setup, r programRule) {
	e := w.s.engine
	w.s.tune.stop() // its measurements would be wrong anyway
	w.on, w.before, w.during = r.Program, nil, nil
	last, state := e.job()
	i := slices.IndexFunc(u.Profiles, func(p profile) bool { return r.Profile != "" && p.Name == r.Profile })
	if i < 0 {
		e.block(r.Program)
	}
	if last == nil || state != "ready" && state != "starting" {
		return
	}
	w.before = last
	if i < 0 {
		e.sleep(r.Program)
		return
	}
	w.during = last.with(u.Profiles[i].Options, newLocal(w.s.smi).Read().GPUs)
	e.start(w.during)
}

// gone brings the model back, unless the user has started or stopped something in the meantime.
func (w *watcher) gone() {
	e := w.s.engine
	e.unblock(w.on)
	last, state := e.job()
	if w.before != nil && (w.during != nil && last == w.during || w.during == nil && last == w.before && state == "asleep") {
		e.start(w.before)
	}
	w.on, w.before, w.during = "", nil, nil
}
