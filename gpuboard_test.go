package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const twoCards = `GPU-aaa, 0, NVIDIA GeForce RTX 3090, 61, 45, 97, 21900, 24576, 312.40, 350.00, 1860, 2100, 4, 4, 16, 16, Not Active, Not Active
GPU-bbb, 1, NVIDIA GeForce RTX 3060, 88, [N/A], 40, 10400, 12288, [N/A], 170.00, 900, 2130, 3, 4, 4, 16, Active, Not Active
`

func TestParseGPUs(t *testing.T) {
	g := parseGPUs(twoCards)
	if len(g) != 2 {
		t.Fatalf("got %d cards", len(g))
	}
	if g[0].Name != "NVIDIA GeForce RTX 3090" || *g[0].Temp != 61 || g[0].Throttle {
		t.Errorf("card 0: %+v", g[0])
	}
	if g[1].Fan != nil || g[1].Power != nil || !g[1].Throttle || *g[1].Width != 4 {
		t.Errorf("card 1: %+v", g[1])
	}
}

func TestLostCardStays(t *testing.T) {
	n := NewNvidia("x")
	n.merge(parseGPUs(twoCards))
	broken := "Unable to determine the device handle for GPU0000:02:00.0: GPU is lost.\n" + strings.SplitN(twoCards, "\n", 2)[0]
	g := n.merge(parseGPUs(broken))
	if len(g) != 2 || g[0].Lost || !g[1].Lost || g[1].Temp != nil {
		t.Fatalf("%+v", g)
	}
	if g = n.merge(parseGPUs(twoCards)); g[1].Lost {
		t.Error("card came back but is still marked lost")
	}
}

const llama = `load_backend: loaded CUDA backend
llama_model_load_from_file_impl: using device CUDA0 (NVIDIA GeForce RTX 3090) - 23304 MiB free
llama_model_load_from_file_impl: using device CUDA1 (NVIDIA GeForce RTX 3060) - 11800 MiB free
llama_model_loader: - kv   2:                               general.name str              = Test 70B
load_tensors: layer   0 assigned to device CPU, is_swa = 0
load_tensors: layer   1 assigned to device CUDA0, is_swa = 0
load_tensors: layer   2 assigned to device CUDA0, is_swa = 0
load_tensors: layer   3 assigned to device CUDA1, is_swa = 0
load_tensors: offloaded 3/4 layers to GPU
load_tensors:   CPU_Mapped model buffer size =   500.00 MiB
load_tensors:        CUDA0 model buffer size = 20000.50 MiB
load_tensors:        CUDA1 model buffer size =  9000.00 MiB
llama_kv_cache_unified:      CUDA0 KV buffer size =  1200.00 MiB
`

func TestLlamaLog(t *testing.T) {
	m := ParseLlamaLog(llama)
	if m == nil || m.Name != "Test 70B" || m.LayersOnGPU != 3 || m.LayersTotal != 4 || len(m.Devices) != 3 {
		t.Fatalf("%+v", m)
	}
	d := m.Devices[0]
	if d.Device != "CUDA0" || d.Layers != "1-2" || d.Weights != 20000.5 || d.KV != 1200 {
		t.Errorf("%+v", d)
	}
	if m.Devices[2].Device != "CPU" || m.Devices[2].Weights != 500 {
		t.Errorf("%+v", m.Devices[2])
	}
	if ParseLlamaLog("hello") != nil {
		t.Error("a log without a model must give nil")
	}
	// Two loads in one file: only the last one counts.
	if m = ParseLlamaLog(llama + llama); m.Devices[0].Weights != 20000.5 {
		t.Errorf("weights were added up: %v", m.Devices[0].Weights)
	}
}

func TestMatchByName(t *testing.T) {
	// nvidia-smi order is the reverse of CUDA order here.
	m := ParseLlamaLog(llama).Match([]GPU{{Index: 0, Name: "NVIDIA GeForce RTX 3060"}, {Index: 1, Name: "NVIDIA GeForce RTX 3090"}})
	if m.Devices[0].GPU != 1 || m.Devices[1].GPU != 0 || m.Devices[2].GPU != -1 {
		t.Fatalf("%+v", m.Devices)
	}
}

func TestGuards(t *testing.T) {
	s := &server{subs: map[chan []byte]bool{}, loopback: true}
	try := func(method, path, host string, hdr bool, body string) int {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Host = host
		if hdr {
			r.Header.Set("X-Gpuboard", "1")
		}
		w := httptest.NewRecorder()
		s.handler().ServeHTTP(w, r)
		return w.Code
	}
	for _, c := range []struct {
		m, p, h string
		hdr     bool
		body    string
		want    int
	}{
		{"GET", "/", "127.0.0.1:7070", false, "", http.StatusOK},
		{"GET", "/", "evil.example:7070", false, "", http.StatusForbidden},
		{"POST", "/api/log", "localhost:7070", false, llama, http.StatusForbidden},
		{"POST", "/api/log", "localhost:7070", true, llama, http.StatusNoContent},
		{"POST", "/api/log", "localhost:7070", true, "x", http.StatusUnprocessableEntity},
	} {
		if got := try(c.m, c.p, c.h, c.hdr, c.body); got != c.want {
			t.Errorf("%s %s host=%s: got %d want %d", c.m, c.p, c.h, got, c.want)
		}
	}
}
