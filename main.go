// vramap shows an AI server as a live board in the browser.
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
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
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
	src      source
	beside   []*remote
	smi      string
	ssh      string // path of the ssh program
	models   *library
	store    *store
	chats    []chatServer
	engine   *engine
	tune     *tuner
	access   *access
	door     *door
	rest     rest
	history  *recorder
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

func (s *server) collect(every time.Duration, lf *LogFile, ol *Ollama) {
	for {
		start := time.Now()
		s.mu.Lock()
		m, src, beside := s.uploaded, s.src, s.beside
		s.mu.Unlock()
		st := src.Read()
		st.Time, st.Version = start.UnixMilli(), version
		if e := s.engine.model(); e != nil && st.Machine == "" {
			m = e
		}
		if m == nil {
			m = lf.Read()
		}
		if m != nil {
			st.Model = m.Match(st.GPUs)
		} else if st.Machine == "" {
			st.Model = ol.Read(st.GPUs)
		}
		if st.Machine == "" {
			s.rest.see(st.GPUs, s.store.cooldown())
		} else {
			s.rest.see(nil, 0)
		}
		st.Asked = s.access.asked()
		if st.Machine == "" {
			st.Asleep = s.engine.asleep()
		}
		s.store.saw(st)
		st.Beside = s.readBeside(beside, st.Machine)
		phase, problem := s.engine.phase()
		s.history.add(st, phase, problem)
		st.Event = s.history.latest()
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
	if r.Method != http.MethodPost || r.Header.Get("X-Vramap") != "1" {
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
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
		next.ServeHTTP(w, r)
	})
}

// private is for what only the owner may do: open model files and connect to machines.
// It works on this computer only, and only for our own page, see uploadLog about the header.
func (s *server) private(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.loopback || r.Header.Get("X-Vramap") != "1" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		next(w, r)
	}
}

func (s *server) open(address string) (source, error) {
	if address != "" && !reAddress.MatchString(address) {
		return nil, errBadAddress
	}
	last := s.store.choose(address)
	if address == "" {
		return newLocal(s.smi), nil
	}
	return newRemote(s.ssh, address, last)
}

func (s *server) handler() http.Handler {
	web, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(web)))
	mux.HandleFunc("/api/events", s.events)
	mux.HandleFunc("/api/log", s.uploadLog)
	mux.HandleFunc("/api/hello", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "vramap ", version) })
	mux.HandleFunc("/api/machine", s.private(s.machine))
	mux.HandleFunc("/api/beside", s.private(s.besides))
	mux.HandleFunc("/api/settings", s.private(s.settings))
	mux.HandleFunc("/api/chat", s.private(s.chat))
	mux.HandleFunc("/api/model", s.private(s.setModel))
	mux.HandleFunc("/api/engine", s.private(s.engines))
	mux.HandleFunc("/api/tune", s.private(s.tunes))
	mux.HandleFunc("/api/setup", s.private(s.setups))
	mux.HandleFunc("/api/history", s.private(s.histories))
	mux.HandleFunc("/api/access", s.private(s.accesses))
	mux.HandleFunc("/v1/", s.outside)
	mux.HandleFunc("/api/models", s.private(s.listModels))
	mux.HandleFunc("/api/weights", s.private(s.readWeights))
	return s.guard(mux)
}

func main() {
	addr := flag.String("addr", "127.0.0.1:7070", "address to listen on")
	demo := flag.Bool("demo", false, "open the simulated server instead of this machine")
	logPath := flag.String("log", "", "llama.cpp log file, to show where the model layers are")
	smi := flag.String("nvidia-smi", "nvidia-smi", "path to nvidia-smi")
	every := flag.Duration("interval", time.Second, "how often to read the cards")
	noOpen := flag.Bool("no-open", false, "do not open the browser")
	sshTo := flag.String("ssh", "", "show another Linux machine, user@host or user@host:port, with your SSH key")
	child := flag.Bool("child", false, "started by the desktop app: do not open the browser, stop when the input closes")
	llama := flag.Int("llama-port", 8080, "port of llama-server on this computer, for the test chat")
	llamaExe := flag.String("llama-server", "", "path to llama-server, to start models with; found by itself in PATH and in Ollama")
	lib := &library{ollama: ollamaDir()}
	flag.Func("models", "one more folder with .gguf models, can be repeated", func(d string) error {
		if st, err := os.Stat(d); err != nil || !st.IsDir() {
			return fmt.Errorf("no such folder")
		}
		lib.extra = append(lib.extra, d)
		return nil
	})
	ver := flag.Bool("version", false, "print the version")
	flag.Parse()
	if *ver {
		fmt.Println("vramap", version)
		return
	}
	if *every < 250*time.Millisecond {
		*every = 250 * time.Millisecond
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil && *child { // the usual address is taken, the window finds any other one
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		log.Fatalf("cannot listen on %s: %v (try -addr 127.0.0.1:7071)", *addr, err)
	}
	ta := ln.Addr().(*net.TCPAddr)
	s := &server{subs: map[chan []byte]bool{}, loopback: ta.IP.IsLoopback(), smi: *smi, ssh: "ssh", models: lib, store: openStore(),
		chats:  []chatServer{{name: "ollama", url: "http://127.0.0.1:11434"}, {name: fmt.Sprintf("127.0.0.1:%d", *llama), url: fmt.Sprintf("http://127.0.0.1:%d", *llama)}},
		engine: &engine{given: *llamaExe, ollama: ollamaLibs()}, tune: &tuner{}}
	s.engine.gpus = func() []GPU { return newLocal(s.smi).Read().GPUs }
	if *demo {
		s.store = nil
	} else if s.store.path != "" {
		s.access = openAccess(filepath.Dir(s.store.path))
		s.history = openRecorder(filepath.Join(filepath.Dir(s.store.path), "history"))
		if s.loopback {
			s.door = &door{port: ta.Port + doorStep}
			s.door.set(s.access.get() != "", s.behindDoor())
		}
	}
	if *sshTo == "" { // the machine that was on the board last time
		*sshTo = s.store.current()
	}
	if s.src, err = s.open(*sshTo); err != nil {
		log.Fatal(err)
	}
	for _, a := range s.store.beside() {
		_ = s.putBeside(a)
	}
	host := ta.IP.String()
	if ta.IP.IsUnspecified() {
		host = "127.0.0.1"
	}
	url := "http://" + net.JoinHostPort(host, fmt.Sprint(ta.Port)) + "/"
	if *demo {
		url += "?demo"
	}
	fmt.Println("vramap:", url)
	if !s.loopback {
		fmt.Println("warning: anyone on this network can open the board, there is no password")
	}
	if s.store != nil {
		go s.watch()
	}
	go s.collect(*every, &LogFile{path: *logPath}, &Ollama{url: "http://127.0.0.1:11434"})
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-stop
		s.history.stop()
		s.tune.stop()
		s.engine.stop()
		s.store.flush()
		os.Exit(0)
	}()
	if *child {
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			s.history.stop()
			s.tune.stop()
			s.engine.stop()
			s.store.flush()
			os.Exit(0)
		}()
	}
	if !*noOpen && !*child {
		openBrowser(url)
	}
	log.Fatal(http.Serve(ln, s.handler()))
}
