// gpuboard shows an AI server as a live board in the browser.
package main

import (
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"sync"
	"time"
)

var version = "dev"

//go:embed web
var webFS embed.FS

type server struct {
	mu       sync.Mutex
	last     []byte
	subs     map[chan []byte]bool
	uploaded *Model
	loopback bool
}

func (s *server) publish(b []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.last = b
	for c := range s.subs {
		select {
		case c <- b:
		default: // a slow browser skips a frame
		}
	}
}

func (s *server) collect(every time.Duration, smi string, lf *LogFile) {
	nv, host := NewNvidia(smi), newHostReader()
	for {
		start := time.Now()
		st := State{Time: start.UnixMilli(), Version: version, Host: host.Read()}
		st.GPUs, st.Error = nv.Read()
		s.mu.Lock()
		m := s.uploaded
		s.mu.Unlock()
		if m == nil {
			m = lf.Read()
		}
		st.Model = m.Match(st.GPUs)
		b, _ := json.Marshal(st)
		s.publish(b)
		if d := every - time.Since(start); d > 0 {
			time.Sleep(d)
		}
	}
}

func (s *server) events(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming not supported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	c := make(chan []byte, 2)
	s.mu.Lock()
	s.subs[c] = true
	if s.last != nil {
		c <- s.last
	}
	s.mu.Unlock()
	defer func() { s.mu.Lock(); delete(s.subs, c); s.mu.Unlock() }()
	for {
		select {
		case <-r.Context().Done():
			return
		case b := <-c:
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
				return
			}
			fl.Flush()
		}
	}
}

func (s *server) uploadLog(w http.ResponseWriter, r *http.Request) {
	// A custom header cannot be sent by another site without a CORS check, which this server never passes.
	if r.Method != http.MethodPost || r.Header.Get("X-Gpuboard") != "1" {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxLog))
	if err != nil {
		http.Error(w, "log is too large", http.StatusRequestEntityTooLarge)
		return
	}
	m := ParseLlamaLog(string(b))
	if m == nil {
		http.Error(w, "no model placement in this log", http.StatusUnprocessableEntity)
		return
	}
	s.mu.Lock()
	s.uploaded = m
	s.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// guard stops other web pages from reaching a local server through a DNS trick.
func (s *server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.loopback {
			h, _, err := net.SplitHostPort(r.Host)
			if err != nil {
				h = r.Host
			}
			if h != "localhost" && h != "127.0.0.1" && h != "::1" && h != "[::1]" {
				http.Error(w, "forbidden host", http.StatusForbidden)
				return
			}
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

func (s *server) handler() http.Handler {
	web, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(web)))
	mux.HandleFunc("/api/events", s.events)
	mux.HandleFunc("/api/log", s.uploadLog)
	return s.guard(mux)
}

func main() {
	addr := flag.String("addr", "127.0.0.1:7070", "address to listen on")
	demo := flag.Bool("demo", false, "open the simulated server instead of this machine")
	logPath := flag.String("log", "", "llama.cpp log file, to show where the model layers are")
	smi := flag.String("nvidia-smi", "nvidia-smi", "path to nvidia-smi")
	every := flag.Duration("interval", time.Second, "how often to read the cards")
	noOpen := flag.Bool("no-open", false, "do not open the browser")
	ver := flag.Bool("version", false, "print the version")
	flag.Parse()
	if *ver {
		fmt.Println("gpuboard", version)
		return
	}
	if *every < 250*time.Millisecond {
		*every = 250 * time.Millisecond
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatalf("cannot listen on %s: %v (try -addr 127.0.0.1:7071)", *addr, err)
	}
	ta := ln.Addr().(*net.TCPAddr)
	s := &server{subs: map[chan []byte]bool{}, loopback: ta.IP.IsLoopback()}
	host := ta.IP.String()
	if ta.IP.IsUnspecified() {
		host = "127.0.0.1"
	}
	url := "http://" + net.JoinHostPort(host, fmt.Sprint(ta.Port)) + "/"
	if *demo {
		url += "?demo"
	}
	fmt.Println("gpuboard:", url)
	if !s.loopback {
		fmt.Println("warning: anyone on this network can open the board, there is no password")
	}
	go s.collect(*every, *smi, &LogFile{path: *logPath})
	if !*noOpen {
		openBrowser(url)
	}
	log.Fatal(http.Serve(ln, s.handler()))
}
