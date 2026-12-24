package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// store is what vramap remembers between runs, one readable file on this computer: the machines it has
// shown, with the last reading of each, and the settings of the page. No passwords or keys, ssh has its own.
// A nil store remembers nothing.
type store struct {
	mu    sync.Mutex
	path  string
	want  string // the machine on the board now, it may never have answered yet
	wrote time.Time
	data  struct {
		Current   string            `json:"current"` // opened at the next start, "" is this computer
		Computers []computer        `json:"computers"`
		Beside    []string          `json:"beside"` // shown on the same board next to the current one
		Page      map[string]string `json:"page"`
		Setup     setup             `json:"setup"` // profiles and rules, see setup.go
	}
}

type computer struct {
	Address string `json:"address"`
	Seen    int64  `json:"seen"` // milliseconds, time of the last reading
	Last    State  `json:"last"`
}

func openStore() *store {
	s := &store{}
	if dir, err := os.UserConfigDir(); err == nil {
		s.path = filepath.Join(dir, "vramap", "settings.json")
	}
	b, err := os.ReadFile(s.path)
	if err == nil && json.Unmarshal(b, &s.data) != nil {
		_ = os.Rename(s.path, s.path+".bad") // broken by hand or by a full disk: kept for the user, not overwritten
		s.data.Current, s.data.Computers, s.data.Beside, s.data.Page, s.data.Setup = "", nil, nil, nil, setup{}
	}
	s.data.Computers = slices.DeleteFunc(s.data.Computers, func(c computer) bool { return !reAddress.MatchString(c.Address) })
	s.data.Beside = slices.DeleteFunc(s.data.Beside, func(a string) bool { return !reAddress.MatchString(a) })
	if s.find(s.data.Current) < 0 {
		s.data.Current = ""
	}
	if !s.data.Setup.valid() {
		s.data.Setup = setup{}
	}
	if s.data.Page == nil {
		s.data.Page = map[string]string{}
	}
	return s
}

// save is called with the lock held. The file is replaced at once, so a power cut cannot leave half of it.
func (s *store) save() {
	s.wrote = time.Now()
	b, err := json.MarshalIndent(s.data, "", " ")
	if err != nil || s.path == "" || os.MkdirAll(filepath.Dir(s.path), 0o700) != nil {
		return
	}
	if os.WriteFile(s.path+".new", b, 0o600) == nil {
		_ = os.Rename(s.path+".new", s.path)
	}
}

func (s *store) find(address string) int {
	return slices.IndexFunc(s.data.Computers, func(c computer) bool { return c.Address == address })
}

func (s *store) current() string {
	if s == nil {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data.Current
}

// choose is called when another machine goes on the board. It returns the last reading of it, if there is one.
func (s *store) choose(address string) *computer {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.want = address
	i := s.find(address)
	if (address == "" || i >= 0) && s.data.Current != address {
		s.data.Current = address
		s.save()
	}
	if i < 0 {
		return nil
	}
	c := s.data.Computers[i]
	return &c
}

// saw keeps a live reading. A machine is remembered only after it has answered, so mistyped addresses are not.
func (s *store) saw(st State) {
	if s == nil || st.Machine == "" || st.Seen != 0 || st.Error == "connecting" || st.Error == "ssh-failed" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.want != st.Machine && !slices.Contains(s.data.Beside, st.Machine) { // the board was switched a moment ago
		return
	}
	st.Model = nil
	c := computer{st.Machine, time.Now().UnixMilli(), st}
	i := s.find(st.Machine)
	if i < 0 {
		s.data.Computers = append(s.data.Computers, c)
		if s.want == st.Machine {
			s.data.Current = st.Machine
		}
	} else {
		s.data.Computers[i] = c
	}
	if i < 0 || time.Since(s.wrote) > time.Minute {
		s.save()
	}
}

func (s *store) forget(address string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := s.find(address); i >= 0 {
		s.data.Computers = slices.Delete(s.data.Computers, i, i+1)
	}
	s.data.Beside = slices.DeleteFunc(s.data.Beside, func(a string) bool { return a == address })
	if s.data.Current == address {
		s.data.Current = ""
	}
	if s.want == address {
		s.want = ""
	}
	s.save()
}

// setBeside adds a machine to the board or takes it off, and returns its last reading.
func (s *store) setBeside(address string, on bool) *computer {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Beside = slices.DeleteFunc(s.data.Beside, func(a string) bool { return a == address })
	if on {
		s.data.Beside = append(s.data.Beside, address)
	}
	s.save()
	if i := s.find(address); i >= 0 {
		c := s.data.Computers[i]
		return &c
	}
	return nil
}

func (s *store) beside() []string {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.data.Beside)
}

func (s *store) flush() {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.data.Computers) > 0 {
		s.save()
	}
}

type known struct {
	Address string   `json:"address"`
	Seen    int64    `json:"seen"`
	CPU     string   `json:"cpu"`
	GPUs    []string `json:"gpus"`
}

func (s *store) list() (string, []known) {
	out := []known{}
	if s == nil {
		return "", out
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.data.Computers {
		k := known{c.Address, c.Seen, c.Last.Host.CPU, []string{}}
		for _, g := range c.Last.GPUs {
			k.GPUs = append(k.GPUs, g.Name)
		}
		out = append(out, k)
	}
	return s.path, out
}

const maxBeside = 7

var errTooMany = errors.New("too many machines on one board")

// putBeside starts reading one more machine for the same board.
func (s *server) putBeside(address string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if slices.ContainsFunc(s.beside, func(r *remote) bool { return r.address == address }) {
		return nil
	}
	if !reAddress.MatchString(address) {
		return errBadAddress
	}
	if len(s.beside) >= maxBeside {
		return errTooMany
	}
	r, err := newRemote(s.ssh, address, s.store.setBeside(address, true))
	if err == nil {
		s.beside = append(slices.Clone(s.beside), r) // collect may be going through the old list
	}
	return err
}

func (s *server) takeOff(address string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.store.setBeside(address, false)
	s.beside = slices.DeleteFunc(slices.Clone(s.beside), func(r *remote) bool {
		if r.address == address {
			r.Close()
		}
		return r.address == address
	})
}

// readBeside reads the other machines of the board. The same card can be in two lists, so the IDs get the address.
func (s *server) readBeside(l []*remote, current string) (out []State) {
	for _, r := range l {
		if r.address == current {
			continue
		}
		st := r.Read()
		s.store.saw(st)
		st.GPUs = slices.Clone(st.GPUs)
		for i := range st.GPUs {
			st.GPUs[i].ID = r.address + "|" + st.GPUs[i].ID
		}
		out = append(out, st)
	}
	return out
}

// besides is POST with an address to put a machine beside the current one, DELETE to take it off.
func (s *server) besides(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	address := strings.TrimSpace(string(b))
	switch r.Method {
	case http.MethodPost:
		if err := s.putBeside(address); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	case http.MethodDelete:
		s.takeOff(address)
	default:
		http.Error(w, "use POST or DELETE", http.StatusMethodNotAllowed)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

var reSetting = regexp.MustCompile(`^[A-Za-z]{1,20}$`)

// settings gives the page what it saved before, and saves the values that changed.
func (s *server) settings(w http.ResponseWriter, r *http.Request) {
	m := s.store
	if m == nil {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodGet:
		m.mu.Lock()
		b, _ := json.Marshal(m.data.Page)
		m.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(b)
	case http.MethodPost:
		var in map[string]string
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<18)).Decode(&in) != nil {
			http.Error(w, "bad settings", http.StatusBadRequest)
			return
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		for k, v := range in {
			if reSetting.MatchString(k) && (len(m.data.Page) < 50 || m.data.Page[k] != "") {
				m.data.Page[k] = v
			}
		}
		m.save()
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "use GET or POST", http.StatusMethodNotAllowed)
	}
}

// machine lists the remembered machines, switches the board to one over SSH (back with an empty address), or forgets one.
func (s *server) machine(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		path, l := s.store.list()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"file": path, "computers": l})
		return
	}
	b, _ := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	address := strings.TrimSpace(string(b))
	switch r.Method {
	case http.MethodPost:
	case http.MethodDelete:
		s.takeOff(address)
		s.store.forget(address)
		s.mu.Lock()
		on, shown := s.src.(*remote)
		s.mu.Unlock()
		if !shown || on.address != address {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		address = ""
	default:
		http.Error(w, "use GET, POST or DELETE", http.StatusMethodNotAllowed)
		return
	}
	src, err := s.open(address)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.mu.Lock()
	old := s.src
	s.src, s.uploaded = src, nil
	s.mu.Unlock()
	old.Close()
	w.WriteHeader(http.StatusNoContent)
}
