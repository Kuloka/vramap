package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// The test program stands in for llama-server when this variable is set.
func TestMain(m *testing.M) {
	if os.Getenv("FAKE_LLAMA") == "" {
		os.Exit(m.Run())
	}
	arg := func(k string) string {
		for i, a := range os.Args[:len(os.Args)-1] {
			if a == k {
				return os.Args[i+1]
			}
		}
		return ""
	}
	if os.Args[1] == "--help" {
		fmt.Println("-fitt, --fit-target MiB\n--spec-type none,ngram-simple")
		return
	}
	devices := strings.Split(arg("--device"), ",")
	if devices[0] == "" {
		devices = strings.Split("CUDA0,CUDA1,CUDA2,CUDA3,CUDA4,CUDA5,CUDA6,CUDA7", ",")
	}
	list := func() {
		for i, d := range devices {
			fmt.Printf("0.01.0 I llama_prepare_model_devices: using device %s (NVIDIA GeForce RTX 3070) (0000:0%d:00.0) - 7000 MiB free\n", d, i)
		}
	}
	list()
	fmt.Println("0.01.0 I common_params_fit_impl: projected to use 36000 MiB of device memory vs. 56000 MiB of free device memory")
	if arg("--device") == "" {
		time.Sleep(300 * time.Millisecond) // time to be stopped after the measurement
	}
	need, _ := strconv.Atoi(os.Getenv("FAKE_LLAMA"))
	if spare, _ := strconv.Atoi(strings.Split(arg("--fit-target"), ",")[0]); spare < need {
		fmt.Println("0.01.0 E ggml_backend_cuda_buffer_type_alloc_buffer: allocating 900.00 MiB on device 3: cudaMalloc failed: out of memory")
		os.Exit(1)
	}
	fmt.Println("0.01.0 D load_tensors: layer  15 assigned to device CUDA0, is_swa = 0\n" + strings.Repeat("0.01.0 D x: long measuring\n", 700000)) // more than maxLog
	list()
	for i := 0; i < 16; i++ {
		fmt.Printf("0.01.0 D load_tensors: layer  %d assigned to device %s, is_swa = 0\n", i, devices[min(i/2, len(devices)-1)])
	}
	fmt.Println("0.01.0 I load_tensors: offloaded 16/16 layers to GPU")
	calls := 0
	_ = http.ListenAndServe("127.0.0.1:"+arg("--port"), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			fmt.Fprint(w, `{"status":"ok"}`)
		} else if r.Header.Get("Authorization") != "Bearer "+os.Getenv("LLAMA_API_KEY") {
			w.WriteHeader(http.StatusUnauthorized)
		} else if r.URL.Path == "/completion" && os.Getenv("FAKE_COLD") != "" && strings.HasPrefix(arg("--fit-target"), "1024") {
			fmt.Println("0.02.0 E ggml_cuda: CUDA error: out of memory")
			os.Exit(1)
		} else if r.URL.Path == "/v1/chat/completions" {
			w.Header().Set("Access-Control-Allow-Origin", "*")
			b, _ := io.ReadAll(r.Body)
			speed := 100 + len(devices) // more cards are a little faster here, inside the spread
			if arg("--cache-type-k") != "" {
				speed = 90
			} else if arg("--spec-type") != "" && strings.Contains(string(b), "Rename") {
				speed = 300
			}
			calls++
			fmt.Fprintf(w, `{"choices":[{"message":{"content":"hi"}}],"timings":{"prompt_ms":20,"predicted_n":50,"predicted_per_second":%d}}`, speed+calls%5*4)
		} else if r.URL.Path == "/args" {
			fmt.Fprint(w, strings.Join(os.Args[1:], " "))
		} else if r.URL.Path == "/die" {
			fmt.Println("0.02.0 E ggml_cuda: CUDA error: out of memory")
			os.Exit(1)
		} else {
			fmt.Fprintf(w, `{"data":[{"id":%q}]}`, arg("--alias"))
		}
	}))
}

func waitEngine(t *testing.T, e *engine, want string) engineState {
	t.Helper()
	for i := 0; i < 200; i++ {
		if s := e.state(); s.State == want {
			return s
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("not %s: %+v", want, e.state())
	return engineState{}
}

func startModel(t *testing.T, need string) *server {
	t.Setenv("FAKE_LLAMA", need)
	s, _ := modelServer(t)
	exe, _ := os.Executable()
	s.engine, s.tune = &engine{given: exe}, &tuner{}
	t.Cleanup(s.engine.stop)
	for _, m := range s.models.scan() {
		if m.Name == "a" {
			if w := ask(s, "POST", "/api/engine", `{"id":"`+m.ID+`","context":4096}`, true); w.Code != http.StatusOK {
				t.Fatal(w.Code, w.Body)
			}
		}
	}
	return s
}

func TestEngineLeavesMoreMemoryAfterRefusal(t *testing.T) {
	s := startModel(t, "2000")
	if st := waitEngine(t, s.engine, "ready"); st.Spare != 2048 || !st.Again || st.Name != "a" {
		t.Errorf("%+v", st)
	}
	m := s.engine.model()
	if m == nil || len(m.Devices) != 8 || m.Devices[7].Layers != "14-15" || m.Devices[0].GPUName != "NVIDIA GeForce RTX 3070" || m.LayersOnGPU != 16 {
		t.Errorf("layers: %+v", m)
	}
	if w := ask(s, "GET", "/api/chat", "", true); !strings.Contains(w.Body.String(), `{"server":"vramap","name":"a","loaded":true}`) {
		t.Error("not in the chat:", w.Body)
	}
	c := s.engine.server()
	r, _ := http.NewRequest("GET", c.url+"/die", nil)
	if a, err := http.DefaultClient.Do(r); err != nil || a.StatusCode != http.StatusUnauthorized {
		t.Error("the model answers without the key")
	}
	r.Header.Set("Authorization", "Bearer "+c.key)
	_, _ = http.DefaultClient.Do(r)
	if st := waitEngine(t, s.engine, "failed"); st.Problem != "stopped-oom" || s.engine.server() != nil || s.engine.model() != nil {
		t.Errorf("%+v", st)
	}
	s.engine.stop()
	waitEngine(t, s.engine, "off")
}

func TestEngineTakesFewestCards(t *testing.T) {
	s := startModel(t, "1")
	if st := waitEngine(t, s.engine, "ready"); st.Spare != 1024 || st.Again {
		t.Errorf("%+v", st)
	}
	if m := s.engine.model(); m == nil || len(m.Devices) != 7 || m.Devices[6].Layers != "12-15" {
		t.Errorf("layers: %+v", m)
	}
	same := func(n, free int) (c []cardFree) {
		for i := 0; i < n; i++ {
			c = append(c, cardFree{name: fmt.Sprint("CUDA", i), free: free})
		}
		return c
	}
	for _, x := range []struct {
		need  int
		cards []cardFree
		names string
		spare int
	}{
		{42000, same(8, 7900), "CUDA0 CUDA1 CUDA2 CUDA3 CUDA4 CUDA5 CUDA6", 1024}, // 40 GB and its cache on eight cards of 8 GB
		{19439, same(8, 2879), "CUDA0 CUDA1 CUDA2 CUDA3 CUDA4 CUDA5 CUDA6 CUDA7", 256},
		{90000, same(3, 7900), "CUDA0 CUDA1 CUDA2", 512},
		{18000, []cardFree{{name: "CUDA0", free: 7000}, {name: "CUDA1", free: 23000}, {name: "CUDA2", free: 7000}}, "CUDA1", 1024},
		{9000, []cardFree{{name: "CUDA0", free: 7000}, {name: "CUDA1", free: 100}, {name: "CUDA2", free: 7000}}, "CUDA0 CUDA2", 1024},
	} {
		if names, spare := layout(x.need, x.cards, &job{}); strings.Join(names.names, " ") != x.names || spare != x.spare {
			t.Error(x.need, names, spare)
		}
	}
}

func TestEngineFirstWorkIsChecked(t *testing.T) {
	t.Setenv("FAKE_COLD", "1")
	s := startModel(t, "1")
	if st := waitEngine(t, s.engine, "ready"); st.Spare != 2048 || !st.Again {
		t.Errorf("%+v", st)
	}
}

func TestEngineGivesUp(t *testing.T) {
	s := startModel(t, "99999")
	if st := waitEngine(t, s.engine, "failed"); st.Problem != "oom" {
		t.Errorf("%+v", st)
	}
}

func TestEngineRefuses(t *testing.T) {
	s, _ := modelServer(t)
	s.engine = &engine{}
	for body, want := range map[string]int{`{"id":"nope","context":4096}`: 404, `{"id":"x","context":1}`: 400, `x`: 400} {
		if w := ask(s, "POST", "/api/engine", body, true); w.Code != want {
			t.Error(body, w.Code)
		}
	}
	if w := ask(s, "GET", "/api/engine", "", false); w.Code != http.StatusForbidden {
		t.Error("works without the header")
	}
	gb := func(v float64) *float64 { v *= 1024; return &v }
	st := State{Host: Host{RAMTotal: gb(16), RAMUsed: gb(8)}}
	for i := 0; i < 8; i++ {
		st.GPUs = append(st.GPUs, GPU{MemTotal: gb(8), MemUsed: gb(.2)})
	}
	if !enough(40<<30, st) || enough(70<<30, st) || !enough(70<<30, State{}) {
		t.Error("wrong sum of memory")
	}
}

func TestSplitModelIsOne(t *testing.T) {
	dir := t.TempDir()
	for _, n := range []string{"big-00001-of-00003", "big-00002-of-00003", "big-00003-of-00003", "cut-00001-of-00002"} {
		if err := os.WriteFile(filepath.Join(dir, n+".gguf"), make([]byte, 100), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	list := join((func() map[string]ModelFile { l := &library{extra: []string{dir}}; l.scan(); return l.byID })())
	if len(list) != 2 {
		t.Fatalf("%+v", list)
	}
	for _, m := range list {
		if m.Name == "big" && (m.Size != 300 || len(m.Parts) != 3 || !strings.HasSuffix(m.Path, "00001-of-00003.gguf")) || m.Name != "big" && len(m.Parts) != 0 {
			t.Errorf("%+v", m)
		}
	}
}
