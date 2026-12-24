package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestAddress(t *testing.T) {
	for _, a := range []string{"user@192.168.1.50", "server", "ai@box.local:2222", "my_user@10.0.0.1"} {
		if !reAddress.MatchString(a) {
			t.Errorf("%q was refused", a)
		}
	}
	for _, a := range []string{"", "-oProxyCommand=calc", "user@-oProxyCommand=calc", "-l@host", "a b", "host;ls", "user@host:22:1", "$(ls)", "host\n-v", "user@host:abc"} {
		if _, err := newRemote("no-such-ssh", a, nil); err == nil {
			t.Errorf("%q was accepted", a)
		}
	}
}

func TestRemoteText(t *testing.T) {
	r := &remote{address: "u@h", nv: NewNvidia(""), cpu: "CPU"}
	frame := func(cards, code string, idle int) string {
		return "@begin\r\n" + cards + code + fmt.Sprintf("\ncpu  100 0 0 %d 0 0 0 0 0 0\nMemTotal: 2048000 kB\nMemAvailable: 1024000 kB\n@temp 51000\n@end\n", idle)
	}
	r.parse(strings.NewReader("Welcome!\n@cpu AMD EPYC\n" + frame(twoCards, "@code 0", 100) + strings.Replace(frame(twoCards, "@code 0", 150), "cpu  100", "cpu  150", 1)))
	st := r.Read()
	if len(st.GPUs) != 2 || st.Error != "" || st.Machine != "u@h" || st.Host.CPU != "AMD EPYC" || *st.Host.CPUTemp != 51 || *st.Host.RAMUsed != 1000 || *st.Host.CPUUtil != 50 {
		t.Fatalf("%+v", st)
	}
	r.parse(strings.NewReader(frame("", "@none", 200)))
	if st = r.Read(); st.Error != "no-nvidia-smi" || !st.GPUs[0].Lost {
		t.Fatalf("%+v", st)
	}
	r.parse(strings.NewReader(frame("Failed to initialize NVML\n", "@code 9", 300)))
	if st = r.Read(); st.Error != "nvidia-smi-failed" {
		t.Fatalf("%+v", st)
	}
	r.seen = time.Now().Add(-time.Minute)
	if st = r.Read(); st.Error == "" {
		t.Error("old data is shown as new")
	}
}

// Runs the real script in a real shell, with a pretend ssh and an old driver that does not know the new fields.
func TestRemoteScript(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("needs Linux")
	}
	dir := t.TempDir()
	put := func(name, text string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+text), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	put("ssh", "exec sh -s\n")
	put("nvidia-smi", "case \"$*\" in *clocks_event*) echo 'Field \"x\" is not a valid field to query.'; exit 2;; esac\ncat <<X\n"+twoCards+"X\n")
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	r, err := newRemote(filepath.Join(dir, "ssh"), "u@h", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	for i := 0; i < 50; i++ {
		if st := r.Read(); st.Error == "" {
			if len(st.GPUs) != 2 || st.Host.RAMTotal == nil {
				t.Fatalf("%+v", st)
			}
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("no data: %+v", r.Read())
}

func TestRemoteFailure(t *testing.T) {
	r, err := newRemote("no-such-ssh-program", "u@h", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	for i := 0; i < 50 && r.Read().Error != "ssh-failed"; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if st := r.Read(); st.Error != "ssh-failed" || st.Detail == "" {
		t.Fatalf("%+v", st)
	}
}

func TestOllama(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"models":[{"name":"llama3.2:1b","size":2147483648,"size_vram":1073741824}]}`)
	}))
	defer ts.Close()
	cards := parseGPUs(twoCards)
	m := (&Ollama{url: ts.URL}).Read(cards[:1])
	if m == nil || m.Source != "ollama" || m.Devices[0].GPU != 0 || m.Devices[0].Weights != 1024 || m.Devices[1].Device != "CPU" || m.Devices[1].Weights != 1024 {
		t.Fatalf("%+v", m)
	}
	// With two cards nobody knows the split, so no card may be named.
	if m = (&Ollama{url: ts.URL}).Read(cards); m.Devices[0].GPU != -1 {
		t.Fatalf("%+v", m)
	}
	if m = (&Ollama{url: "http://127.0.0.1:1"}).Read(cards); m != nil {
		t.Fatalf("%+v", m)
	}
}

func modelServer(t *testing.T) (*server, []byte) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	dir := t.TempDir()
	data := make([]byte, 1000)
	for i := range data {
		data[i] = byte(i)
	}
	put := func(name string, b []byte) {
		p := filepath.Join(dir, filepath.FromSlash(name))
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put("own/a.gguf", data)
	put("own/notes.txt", data)
	put("ollama/blobs/sha256-abcd", data[:500])
	put("ollama/manifests/registry.ollama.ai/library/tiny/1b", []byte(`{"layers":[{"mediaType":"application/vnd.ollama.image.model","digest":"sha256:abcd"}]}`))
	put("ollama/manifests/registry.ollama.ai/library/evil/1b", []byte(`{"layers":[{"mediaType":"application/vnd.ollama.image.model","digest":"sha256:../../own/notes.txt"}]}`))
	return &server{subs: map[chan []byte]bool{}, loopback: true, src: newLocal("none"), ssh: "none",
		models: &library{ollama: filepath.Join(dir, "ollama"), extra: []string{filepath.Join(dir, "own")}}}, data
}

func ask(s *server, method, path, body string, header bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Host = "127.0.0.1:7070"
	if header {
		r.Header.Set("X-Vramap", "1")
	}
	w := httptest.NewRecorder()
	s.handler().ServeHTTP(w, r)
	return w
}

func TestModels(t *testing.T) {
	s, data := modelServer(t)
	var list []ModelFile
	if err := json.Unmarshal(ask(s, "GET", "/api/models", "", true).Body.Bytes(), &list); err != nil || len(list) != 2 {
		t.Fatalf("%v %+v", err, list)
	}
	if list[0].Name != "a" || list[1].Name != "tiny:1b" || list[1].From != "ollama" {
		t.Fatalf("%+v", list)
	}
	id := list[0].ID
	w := ask(s, "GET", "/api/weights?id="+id+"&at=10&len=4&step=100&count=3", "", true)
	want := string(data[10:14]) + string(data[110:114]) + string(data[210:214])
	if w.Code != 200 || w.Body.String() != want {
		t.Fatalf("%d %q", w.Code, w.Body.String())
	}
	for _, q := range []string{"at=-1&len=4", "at=0&len=0", "at=990&len=11", "at=0&len=9000000", "at=0&len=8&step=500&count=3",
		"at=0&len=8&step=9223372036854775807&count=4096", "at=9223372036854775807&len=8", "at=x&len=8", "at=0&len=8&count=5000", "at=0&len=8&count=-1"} {
		if w := ask(s, "GET", "/api/weights?id="+id+"&"+q, "", true); w.Code != http.StatusRequestedRangeNotSatisfiable {
			t.Errorf("%s: %d", q, w.Code)
		}
	}
	if w := ask(s, "GET", "/api/weights?id=../a.gguf&len=4", "", true); w.Code != 404 {
		t.Errorf("a path instead of an ID: %d", w.Code)
	}
}

func TestChat(t *testing.T) {
	var got string
	mux := http.NewServeMux()
	mux.HandleFunc("/api/tags", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"models":[{"name":"big","size":9000},{"name":"small","size":100},{"name":"busy","size":5000},{"name":"vectors","size":1,"details":{"family":"nomic-bert"}}]}`)
	})
	mux.HandleFunc("/api/ps", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"models":[{"name":"busy"}]}`) })
	mux.HandleFunc("/v1/models", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"data":[{"id":"own"}]}`) })
	mux.HandleFunc("/v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = string(b)
		switch {
		case strings.Contains(got, `"model":"gone"`):
			w.WriteHeader(404)
			fmt.Fprint(w, `{"error":{"message":"model not found"}}`)
		case strings.Contains(got, `"model":"away"`):
			http.Redirect(w, r, "http://example.invalid/", http.StatusTemporaryRedirect)
		default:
			fmt.Fprint(w, "data: hello\n\n")
		}
	})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	s, _ := modelServer(t)
	s.chats = []chatServer{{"ollama", ts.URL}, {"llama", ts.URL}, {"off", "http://127.0.0.1:1"}}
	var list []chatModel
	if err := json.Unmarshal(ask(s, "GET", "/api/chat", "", true).Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	names := ""
	for _, m := range list {
		names += m.Server + "/" + m.Name + " "
	}
	if names != "ollama/busy llama/own ollama/small ollama/big " || !list[0].Loaded {
		t.Fatal(names)
	}
	say := func(server, model string) *httptest.ResponseRecorder {
		return ask(s, "POST", "/api/chat", `{"server":"`+server+`","model":"`+model+`","messages":[{"role":"user","content":"hi"}]}`, true)
	}
	if w := say("llama", "own"); w.Code != 200 || w.Body.String() != "data: hello\n\n" || !strings.Contains(got, `"stream":true`) || !strings.Contains(got, `"content":"hi"`) {
		t.Fatalf("%d %q %s", w.Code, w.Body.String(), got)
	}
	if w := say("llama", "gone"); w.Code != 422 || strings.TrimSpace(w.Body.String()) != "model not found" {
		t.Errorf("%d %q", w.Code, w.Body.String())
	}
	for _, x := range []struct {
		server, model string
		code          int
	}{{"off", "own", 502}, {ts.URL, "own", 400}, {"llama", "away", 422}} {
		if w := say(x.server, x.model); w.Code != x.code {
			t.Errorf("%v: %d", x, w.Code)
		}
	}
	if w := ask(s, "POST", "/api/chat", `{"server":"llama"}`, true); w.Code != 400 {
		t.Error(w.Code)
	}
}

func TestSetModel(t *testing.T) {
	got := ""
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = r.URL.Path + string(b)
		if strings.Contains(got, "gone") {
			w.WriteHeader(404)
			fmt.Fprint(w, `{"error":"model 'gone' not found"}`)
		}
	}))
	defer ts.Close()
	s, _ := modelServer(t)
	s.chats = []chatServer{{"ollama", ts.URL}}
	for _, x := range []struct {
		body string
		code int
		got  string
	}{
		{`{"model":"a","action":"load"}`, 204, `/api/generate{"model":"a","stream":false}`},
		{`{"model":"a","action":"unload"}`, 204, `/api/generate{"keep_alive":0,"model":"a","stream":false}`},
		{`{"model":"gone","action":"load"}`, 422, `/api/generate{"model":"gone","stream":false}`},
		{`{"model":"a","action":"delete"}`, 400, ""}, {`{"action":"load"}`, 400, ""},
	} {
		got = ""
		if w := ask(s, "POST", "/api/model", x.body, true); w.Code != x.code || got != x.got {
			t.Errorf("%s: %d %s", x.body, w.Code, got)
		}
	}
	ts.Close()
	if w := ask(s, "POST", "/api/model", `{"model":"a","action":"load"}`, true); w.Code != 502 {
		t.Error(w.Code)
	}
}

func TestPrivate(t *testing.T) {
	s, _ := modelServer(t)
	for _, p := range []string{"/api/models", "/api/weights", "/api/machine", "/api/chat", "/api/model", "/api/settings", "/api/beside"} {
		if w := ask(s, "POST", p, "", false); w.Code != http.StatusForbidden {
			t.Errorf("%s without the header: %d", p, w.Code)
		}
		s.loopback = false
		if w := ask(s, "POST", p, "", true); w.Code != http.StatusForbidden {
			t.Errorf("%s from the network: %d", p, w.Code)
		}
		s.loopback = true
	}
}

func TestSetMachine(t *testing.T) {
	s, _ := modelServer(t)
	if w := ask(s, "PUT", "/api/machine", "", true); w.Code != http.StatusMethodNotAllowed {
		t.Error(w.Code)
	}
	if w := ask(s, "POST", "/api/machine", "-oProxyCommand=x", true); w.Code != http.StatusBadRequest {
		t.Error(w.Code)
	}
	if w := ask(s, "POST", "/api/machine", "u@h:22", true); w.Code != http.StatusNoContent || s.src.Read().Machine != "u@h:22" {
		t.Error(w.Code)
	}
	if w := ask(s, "POST", "/api/machine", "", true); w.Code != http.StatusNoContent || s.src.Read().Machine != "" {
		t.Error(w.Code)
	}
}

func TestIsRunning(t *testing.T) {
	s, _ := modelServer(t)
	ts := httptest.NewServer(s.handler())
	defer ts.Close()
	if !isRunning(strings.TrimPrefix(ts.URL, "http://")) || isRunning("127.0.0.1:1") {
		t.Error("wrong answer")
	}
	other := httptest.NewServer(http.NotFoundHandler())
	defer other.Close()
	if isRunning(strings.TrimPrefix(other.URL, "http://")) {
		t.Error("another program was taken for vramap")
	}
}
