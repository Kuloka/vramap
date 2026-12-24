package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRulesOfCards(t *testing.T) {
	cards := []cardFree{{name: "CUDA0", free: 7900}, {name: "CUDA1", free: 7900}, {name: "CUDA2", free: 7900}}
	for _, x := range []struct {
		name  string
		need  int
		opts  engineOptions
		rules map[string]int
		names string
		keep  []int
	}{
		{"fewest", 6000, engineOptions{}, nil, "CUDA0", []int{1024}},
		{"all", 6000, engineOptions{All: true}, nil, "CUDA0 CUDA1 CUDA2", []int{1024, 1024, 1024}},
		{"a game on the first card", 9000, engineOptions{}, map[string]int{"CUDA0": 4096}, "CUDA1 CUDA2", []int{1024, 1024}},
		{"it is still needed", 15000, engineOptions{}, map[string]int{"CUDA0": 4096}, "CUDA0 CUDA1 CUDA2", []int{4096, 1024, 1024}},
		{"forbidden card", 30000, engineOptions{}, map[string]int{"CUDA1": -1}, "CUDA0 CUDA2", []int{512, 512}},
		{"own reserve", 6000, engineOptions{Spare: 2048}, nil, "CUDA0 CUDA1", []int{2048, 2048}},
		{"all forbidden", 6000, engineOptions{}, map[string]int{"CUDA0": -1, "CUDA1": -1, "CUDA2": -1}, "", nil},
	} {
		s, _ := layout(x.need, cards, &job{opts: x.opts, rules: x.rules})
		if strings.Join(s.names, " ") != x.names || len(s.keep) != len(x.keep) {
			t.Error(x.name, s)
			continue
		}
		for i := range s.keep {
			if s.keep[i] != x.keep[i] {
				t.Error(x.name, s)
			}
		}
	}
	j := job{longest: 4096}.with(engineOptions{Context: 9000, Cards: map[string]int{"GPU-b": -1, "gone": 512}}, []GPU{{ID: "GPU-a"}, {ID: "GPU-b", Index: 1}})
	if len(j.rules) != 1 || j.rules["CUDA1"] != -1 || j.opts.Context != 4096 {
		t.Errorf("%+v", j)
	}
}

// On Windows the engine takes the memory of a game for free.
func TestMemoryOfOtherPrograms(t *testing.T) {
	mib := func(v float64) *float64 { return &v }
	gpus := []GPU{{MemTotal: mib(24564), MemUsed: mib(12564)}, {Index: 1, MemTotal: mib(24564), MemUsed: mib(500)}}
	c := honest([]cardFree{{name: "CUDA0", free: 23036}, {name: "CUDA1", free: 23036}, {name: "CUDA2", free: 3000}}, gpus)
	if c[0].free != 12000 || c[0].hide != 11036 || c[1].hide != 0 || c[2].free != 3000 {
		t.Errorf("%+v", c)
	}
	if s, ok := choose(15000, c[:1], 1024, &job{}); ok || s.keep[0] != 1024+11036 {
		t.Error("the model would push out the game:", s, ok)
	}
	if s, _ := choose(15000, c, 1024, &job{}); strings.Join(s.names, " ") != "CUDA1" {
		t.Error(s)
	}
	if s, _ := choose(8000, c[:1], 1024, &job{rules: map[string]int{"CUDA0": 2048}}); s.keep[0] != 2048+11036 {
		t.Error("the rule of the card is not kept:", s)
	}
	s := startModel(t, "1")
	waitEngine(t, s.engine, "ready")
	j, _ := s.engine.job()
	s.engine.gpus = func() []GPU { return []GPU{{MemTotal: mib(8000), MemUsed: mib(7500)}} }
	s.engine.start(j)
	waitEngine(t, s.engine, "ready")
	if a := args(t, s); !strings.Contains(a, "--device CUDA1,CUDA2,CUDA3,CUDA4,CUDA5,CUDA6,CUDA7") {
		t.Error("a card full of something else was taken:", a)
	}
}

func args(t *testing.T, s *server) string {
	t.Helper()
	c := s.engine.server()
	r, _ := http.NewRequest("GET", c.url+"/args", nil)
	r.Header.Set("Authorization", "Bearer "+c.key)
	a, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Body.Close()
	b, _ := io.ReadAll(a.Body)
	return string(b)
}

func TestOptionsReachTheEngine(t *testing.T) {
	s := startModel(t, "1")
	waitEngine(t, s.engine, "ready")
	j, _ := s.engine.job()
	n := *j
	n.opts, n.rules = engineOptions{Context: 2048, Small: true, Draft: true}, map[string]int{"CUDA0": -1, "CUDA3": 3000}
	s.engine.start(&n)
	st := waitEngine(t, s.engine, "ready")
	if a := args(t, s); !strings.Contains(a, "--device CUDA1,CUDA2,CUDA3,CUDA4,CUDA5,CUDA6,CUDA7") || !strings.Contains(a, "--fit-target 1024,1024,3000,1024") && !strings.Contains(a, "--fit-target 512,512,3000,512") ||
		!strings.Contains(a, "--cache-type-k q8_0 --cache-type-v q8_0") || !strings.Contains(a, "--spec-type ngram-simple") || !strings.Contains(a, "-c 2048") {
		t.Error(a)
	}
	if !st.Drafts || st.Options == nil || !st.Options.Small {
		t.Errorf("%+v", st)
	}
	n.rules = map[string]int{}
	for i := '0'; i < '8'; i++ {
		n.rules["CUDA"+string(i)] = -1
	}
	s.engine.start(&n)
	if st := waitEngine(t, s.engine, "failed"); st.Problem != "no-cards" {
		t.Errorf("%+v", st)
	}
}

// outsideAsk is a request of another program: no header of our page, a key instead.
func outsideAsk(s *server, method, path, key, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = "127.0.0.1:7070"
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
	}
	w := httptest.NewRecorder()
	s.handler().ServeHTTP(w, r)
	return w
}

func TestOtherPrograms(t *testing.T) {
	s := startModel(t, "1")
	dir := t.TempDir()
	s.access = openAccess(dir)
	waitEngine(t, s.engine, "ready")
	if w := outsideAsk(s, "GET", "/v1/models", "", ""); w.Code != http.StatusForbidden {
		t.Error("open before the user has asked for a key:", w.Code)
	}
	var v struct{ Key, URL string }
	if w := ask(s, "POST", "/api/access", "", true); json.Unmarshal(w.Body.Bytes(), &v) != nil || len(v.Key) < 40 || v.URL != "http://127.0.0.1:7070/v1" {
		t.Fatal(w.Code, w.Body)
	}
	if w := ask(s, "GET", "/api/access", "", false); w.Code != http.StatusForbidden {
		t.Error("the key is shown without the header")
	}
	if again := openAccess(dir); again.get() != v.Key {
		t.Error("the key is lost after a restart")
	}
	for _, bad := range []string{"", "x", v.Key + "x"} {
		if w := outsideAsk(s, "POST", "/v1/chat/completions", bad, "{}"); w.Code != http.StatusUnauthorized {
			t.Error("wrong key:", bad, w.Code)
		}
	}
	if w := outsideAsk(s, "GET", "/v1/models", v.Key, ""); !strings.Contains(w.Body.String(), `"id":"a"`) {
		t.Error(w.Body)
	}
	hi := func() *httptest.ResponseRecorder {
		return outsideAsk(s, "POST", "/v1/chat/completions", v.Key, `{"messages":[]}`)
	}
	if w := hi(); w.Code != 200 || !strings.Contains(w.Body.String(), `"content":"hi"`) || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error(w.Code, w.Body, w.Header())
	}
	// An idle model leaves the memory and comes back with the next question.
	s.engine.sleep("idle")
	if st := s.engine.state(); st.State != "asleep" || st.Why != "idle" || s.engine.model() != nil {
		t.Errorf("%+v", st)
	}
	if w := ask(s, "GET", "/api/chat", "", true); !strings.Contains(w.Body.String(), `"server":"vramap","name":"a"`) {
		t.Error("a sleeping model is not in the chat:", w.Body)
	}
	if w := hi(); w.Code != 200 || s.engine.state().State != "ready" {
		t.Error("did not wake up:", w.Code, w.Body)
	}
	if w := ask(s, "POST", "/api/engine", `{"context":1024,"small":true}`, true); w.Code != 200 {
		t.Error("other options for the same model:", w.Code, w.Body)
	}
	if st := waitEngine(t, s.engine, "ready"); st.Context != 1024 || st.Name != "a" {
		t.Errorf("%+v", st)
	}
	s.engine.sleep("game.exe")
	if a := s.engine.asleep(); a == nil || a.Name != "a" || a.Why != "game.exe" {
		t.Error(a)
	}
	s.engine.block("game.exe")
	if w := hi(); w.Code != http.StatusServiceUnavailable {
		t.Error("woke up during the game:", w.Code)
	}
	s.engine.unblock("other.exe")
	if _, err := s.engine.wake(context.Background()); err != errPaused {
		t.Error(err)
	}
	ask(s, "DELETE", "/api/access", "", true)
	if _, err := os.Stat(filepath.Join(dir, "api-key")); !os.IsNotExist(err) || hi().Code != http.StatusForbidden {
		t.Error("still open")
	}
}

func TestDoor(t *testing.T) {
	s := startModel(t, "1")
	s.access = openAccess(t.TempDir())
	waitEngine(t, s.engine, "ready")
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s.door = &door{port: ln.Addr().(*net.TCPAddr).Port}
	var v struct{ Key, Door string }
	turn := func(method string) {
		v.Key, v.Door = "", ""
		if w := ask(s, method, "/api/access", "", true); json.Unmarshal(w.Body.Bytes(), &v) != nil {
			t.Fatal(w.Code, w.Body)
		}
	}
	if turn("POST"); v.Key == "" || v.Door != "" {
		t.Error("the port is taken, and the page gets an address that leads to another program:", v)
	}
	ln.Close()
	turn("GET")
	t.Cleanup(func() { s.door.set(false, nil) })
	at := "http://" + s.door.address()
	if v.Door != at+"/v1" {
		t.Fatal(v)
	}
	try := func(method, path, key, host string) int {
		r, _ := http.NewRequest(method, at+path, strings.NewReader(`{"messages":[]}`))
		r.Header.Set("X-Vramap", "1")
		r.Header.Set("Authorization", "Bearer "+key)
		if host != "" {
			r.Host = host
		}
		a, err := http.DefaultClient.Do(r)
		if err != nil {
			return 0
		}
		a.Body.Close()
		return a.StatusCode
	}
	if c := try("POST", "/v1/chat/completions", v.Key, ""); c != 200 {
		t.Error("no answer:", c)
	}
	if c := try("POST", "/v1/chat/completions", "x", ""); c != 401 {
		t.Error("wrong key:", c)
	}
	if c := try("GET", "/v1/models", v.Key, "evil.example"); c != 403 {
		t.Error("another host:", c)
	}
	for _, p := range []string{"/", "/api/access", "/api/engine", "/api/models", "/api/machine", "/api/events", "/v1/../api/access"} {
		if c := try("GET", p, v.Key, ""); c != 404 {
			t.Error("behind the door is more than the model:", p, c)
		}
	}
	key := v.Key
	turn("DELETE")
	if c := try("GET", "/v1/models", key, ""); v.Door != "" || c != 0 {
		t.Error("still open:", v, c)
	}
}

func TestRestWhileHot(t *testing.T) {
	hot := func(v float64) []GPU { return []GPU{{Temp: &v}} }
	c := &rest{}
	for _, x := range []struct {
		temp, limit float64
		want        bool
	}{{70, 0, false}, {79, 80, false}, {80, 80, true}, {75, 80, true}, {72, 80, false}, {75, 80, false}} {
		if c.see(hot(x.temp), x.limit); c.hot != x.want {
			t.Error(x)
		}
	}
	c.see(hot(90), 80)
	go func() { time.Sleep(100 * time.Millisecond); c.see(hot(60), 80) }()
	if !c.wait(context.Background()) {
		t.Error("did not wait for the cards")
	}
}

func TestSetup(t *testing.T) {
	t.Setenv("APPDATA", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", os.Getenv("APPDATA"))
	s, _ := modelServer(t)
	s.store = openStore()
	good := `{"profiles":[{"name":"Game","options":{"context":4096,"small":true}}],"idle":15,"programs":[{"program":"Game.exe","profile":"Game"},{"program":"x","profile":""}]}`
	if w := ask(s, "POST", "/api/setup", good, true); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	for _, bad := range []string{`{"idle":-1}`, `{"programs":[{"program":"a","profile":"gone"}]}`, `{"programs":[{"program":"C:\\a.exe"}]}`,
		`{"profiles":[{"name":"a","options":{"context":1}}]}`, `{"profiles":[{"name":"","options":{"context":4096}}]}`, `x`} {
		if w := ask(s, "POST", "/api/setup", bad, true); w.Code != 400 {
			t.Error("accepted:", bad)
		}
	}
	if u := openStore().setup(); len(u.Profiles) != 1 || !u.Profiles[0].Options.Small || u.Idle != 15 || len(u.Programs) != 2 {
		t.Errorf("%+v", u)
	}
}

func TestProgramRules(t *testing.T) {
	s := startModel(t, "1")
	s.store = &store{}
	s.store.data.Setup = setup{Profiles: []profile{{"Small", engineOptions{Context: 512}}},
		Programs: []programRule{{"Game.exe", ""}, {"editor", "Small"}}}
	var now []string
	w := &watcher{s: s, running: func() []string { return now }}
	waitEngine(t, s.engine, "ready")
	first, _ := s.engine.job()
	now = []string{"game.exe"}
	w.step()
	if st := s.engine.state(); st.State != "asleep" || st.Why != "Game.exe" {
		t.Errorf("the game got no memory: %+v", st)
	}
	now = nil
	w.step()
	if st := waitEngine(t, s.engine, "ready"); st.Context != 4096 {
		t.Errorf("%+v", st)
	}
	now = []string{"editor"}
	w.step()
	if st := waitEngine(t, s.engine, "ready"); st.Context != 512 {
		t.Errorf("no profile: %+v", st)
	}
	now = nil
	w.step()
	waitEngine(t, s.engine, "ready")
	if j, _ := s.engine.job(); j != first {
		t.Error("the options from before did not come back")
	}
	// The user has stopped the model during the game: it stays stopped.
	now = []string{"game.exe"}
	w.step()
	s.engine.stop()
	now = nil
	w.step()
	if st := s.engine.state(); st.State != "off" {
		t.Errorf("%+v", st)
	}
	s.store.data.Setup = setup{Idle: 1}
	s.engine.start(first)
	waitEngine(t, s.engine, "ready")
	w.step()
	if s.engine.state().State != "ready" {
		t.Error("asleep too early")
	}
	s.engine.used = time.Now().Add(-2 * time.Minute)
	w.step()
	if st := s.engine.state(); st.State != "asleep" || st.Why != "idle" {
		t.Errorf("%+v", st)
	}
	if len(programs()) < 3 {
		t.Error("cannot see programs")
	}
}

func TestTune(t *testing.T) {
	s := startModel(t, "1")
	waitEngine(t, s.engine, "ready")
	j, _ := s.engine.job()
	s.tune.run(s.engine, j, nil)
	if _, err := s.engine.wake(context.Background()); err != errTuning {
		t.Error("questions of others spoil the numbers:", err)
	}
	for i := 0; i < 400 && s.tune.state().State == "running"; i++ {
		time.Sleep(50 * time.Millisecond)
	}
	r := s.tune.state()
	if r.State != "done" || len(r.Rows) != 3 || r.Rows[0].Cards != 7 || r.Rows[1].Key != "small" || r.Rows[r.Best].Key != "draft" || r.Rows[0].First < 20 {
		t.Fatalf("%+v", r)
	}
	waitEngine(t, s.engine, "ready")
	if j, _ := s.engine.job(); !j.opts.Draft {
		t.Error("the winner does not run")
	}
	small := *j
	small.opts.Small, small.opts.Draft = true, false
	s.tune.run(s.engine, &small, nil)
	for i := 0; i < 2000 && s.tune.state().State == "running"; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	if j, _ := s.engine.job(); s.tune.state().Best != 0 || j.opts.Draft {
		t.Error("done, but the last one tried still runs instead of the winner")
	}
	s.tune.run(s.engine, j, nil)
	s.tune.stop()
	if r := s.tune.state(); r.State != "stopped" || s.engine.state().State != "off" {
		t.Errorf("%+v", r)
	}
	row := func(k string, low, talk, high, code float64) tuneRow {
		return tuneRow{Key: k, State: "done", Low: low, Talk: talk, High: high, Code: code}
	}
	auto := row("auto", 90, 100, 110, 100)
	for want, rows := range [][]tuneRow{{auto, row("all", 95, 108, 120, 100)}, {auto, row("all", 111, 115, 120, 100)}, {auto, row("small", 80, 90, 95, 500), row("draft", 85, 95, 99, 200)}} {
		if best(rows) != want {
			t.Error(want, best(rows))
		}
	}
	wide, thin := 16.0, 1.0
	l := others(engineOptions{Context: 1}, []GPU{{ID: "a", Width: &wide}, {ID: "b", Index: 1, Width: &thin}, {ID: "c", Index: 2, Width: &wide}}, map[int]bool{0: true, 1: true}, false)
	if len(l) != 3 || l[0].Key != "all" || l[1].Key != "wide" || l[1].Options.Cards["b"] != -1 {
		t.Errorf("%+v", l)
	}
}
