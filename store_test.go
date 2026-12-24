package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func tempStore(t *testing.T) *store {
	t.Helper()
	for _, v := range []string{"APPDATA", "XDG_CONFIG_HOME", "HOME"} {
		t.Setenv(v, os.Getenv("VRAMAP_TEST_DIR"))
	}
	return openStore()
}

func TestStore(t *testing.T) {
	t.Setenv("VRAMAP_TEST_DIR", t.TempDir())
	s := tempStore(t)
	s.choose("u@typo")
	if s = tempStore(t); s.current() != "" || len(s.data.Computers) != 0 {
		t.Fatal("a machine that never answered is remembered")
	}
	s.choose("u@h")
	s.saw(State{Machine: "u@h", Error: "ssh-failed"})
	s.saw(State{Machine: "u@h", Seen: 5})
	s.saw(State{Machine: "u@other", GPUs: parseGPUs(twoCards)})
	if len(s.data.Computers) != 0 {
		t.Fatalf("%+v", s.data)
	}
	s.saw(State{Machine: "u@h", GPUs: parseGPUs(twoCards), Host: Host{CPU: "EPYC"}})
	if s = tempStore(t); s.current() != "u@h" {
		t.Fatalf("%+v", s.data)
	}
	// The machine is switched off now: its cards are shown, and as old ones.
	r, err := newRemote("no-such-ssh", "u@h", s.choose("u@h"))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if st := r.Read(); len(st.GPUs) != 2 || st.Host.CPU != "EPYC" || time.Since(time.UnixMilli(st.Seen)) > time.Minute || st.Seen == 0 {
		t.Fatalf("%+v", st)
	}
	s.choose("")
	if s = tempStore(t); s.current() != "" || len(s.data.Computers) != 1 {
		t.Fatalf("%+v", s.data)
	}
	s.forget("u@h")
	if s = tempStore(t); len(s.data.Computers) != 0 {
		t.Fatalf("%+v", s.data)
	}
	if err := os.WriteFile(s.path, []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if s = tempStore(t); s.current() != "" {
		t.Fatal("broken file")
	}
	if _, err := os.Stat(s.path + ".bad"); err != nil {
		t.Error("a broken file is thrown away")
	}
}

func TestSettings(t *testing.T) {
	t.Setenv("VRAMAP_TEST_DIR", t.TempDir())
	s := &server{subs: map[chan []byte]bool{}, loopback: true, src: newLocal("none"), ssh: "none", store: tempStore(t)}
	defer func() { s.src.Close() }()
	if w := ask(s, "POST", "/api/settings", `{"lang":"ru","../x":"1"}`, true); w.Code != http.StatusNoContent {
		t.Fatal(w.Code)
	}
	if w := ask(s, "POST", "/api/settings", "no", true); w.Code != http.StatusBadRequest {
		t.Error(w.Code)
	}
	s.store = tempStore(t)
	if w := ask(s, "GET", "/api/settings", "", true); w.Body.String() != `{"lang":"ru"}` {
		t.Error(w.Body.String())
	}
	s.store.choose("u@h")
	s.store.saw(State{Machine: "u@h", GPUs: parseGPUs(twoCards)})
	if w := ask(s, "POST", "/api/machine", "u@h", true); w.Code != http.StatusNoContent {
		t.Fatal(w.Code)
	}
	if w := ask(s, "GET", "/api/machine", "", true); !strings.Contains(w.Body.String(), `"address":"u@h"`) {
		t.Error(w.Body.String())
	}
	if w := ask(s, "DELETE", "/api/machine", "u@h", true); w.Code != http.StatusNoContent || s.src.Read().Machine != "" {
		t.Error("the forgotten machine is still on the board")
	}
	if _, l := s.store.list(); len(l) != 0 {
		t.Error(l)
	}
	if filepath.Base(s.store.path) != "settings.json" {
		t.Error(s.store.path)
	}
}

func TestBeside(t *testing.T) {
	t.Setenv("VRAMAP_TEST_DIR", t.TempDir())
	s := &server{subs: map[chan []byte]bool{}, loopback: true, src: newLocal("none"), ssh: "none", store: tempStore(t)}
	if w := ask(s, "POST", "/api/beside", "-oProxyCommand=x", true); w.Code != http.StatusBadRequest {
		t.Error(w.Code)
	}
	for range 2 {
		if w := ask(s, "POST", "/api/beside", "u@h", true); w.Code != http.StatusNoContent || len(s.beside) != 1 {
			t.Fatal(w.Code, len(s.beside))
		}
	}
	r := s.beside[0]
	r.Close()
	r.mu.Lock()
	r.st, r.seen = State{Machine: "u@h", GPUs: parseGPUs(twoCards)}, time.Now()
	r.mu.Unlock()
	l := s.readBeside(s.beside, "")
	if len(l) != 1 || len(l[0].GPUs) != 2 || !strings.HasPrefix(l[0].GPUs[0].ID, "u@h|") || strings.Contains(r.Read().GPUs[0].ID, "|") {
		t.Fatalf("%+v", l)
	}
	if l = s.readBeside(s.beside, "u@h"); len(l) != 0 {
		t.Error("the current machine is on the board twice")
	}
	if m := tempStore(t); len(m.beside()) != 1 || len(m.data.Computers) != 1 || m.current() != "" {
		t.Fatalf("%+v", m.data)
	}
	if w := ask(s, "DELETE", "/api/beside", "u@h", true); w.Code != http.StatusNoContent || len(s.beside) != 0 || len(tempStore(t).beside()) != 0 {
		t.Error("still beside")
	}
}
