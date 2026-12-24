package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// chatServer is a program on this computer that answers in the OpenAI format: Ollama, or llama-server on its port.
type chatServer struct{ name, url, key string }

type chatModel struct {
	Server string  `json:"server"`
	Name   string  `json:"name"`
	Bytes  float64 `json:"bytes,omitempty"`
	Loaded bool    `json:"loaded,omitempty"`
}

// No proxy and no redirects: the messages must not leave the computer. No time limit either, a large model loads for minutes.
var chatHTTP = &http.Client{
	Transport:     &http.Transport{Proxy: nil},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func getJSON(ctx context.Context, url, key string, to any) bool {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return false
	}
	if key != "" {
		r.Header.Set("Authorization", "Bearer "+key)
	}
	a, err := chatHTTP.Do(r)
	if err != nil {
		return false
	}
	defer a.Body.Close()
	return a.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(a.Body, 4<<20)).Decode(to) == nil
}

func (c chatServer) models(ctx context.Context) []chatModel {
	list := []chatModel{}
	if c.name == "ollama" {
		var all struct {
			Models []struct {
				Name    string
				Size    float64
				Details struct{ Family string }
			}
		}
		var ps struct{ Models []loaded }
		if !getJSON(ctx, c.url+"/api/tags", "", &all) {
			return list
		}
		getJSON(ctx, c.url+"/api/ps", "", &ps)
		for _, m := range all.Models {
			if strings.Contains(m.Details.Family, "bert") { // makes search vectors, cannot talk
				continue
			}
			cm := chatModel{Server: c.name, Name: m.Name, Bytes: m.Size}
			for _, l := range ps.Models {
				cm.Loaded = cm.Loaded || l.Name == m.Name
			}
			list = append(list, cm)
		}
		return list
	}
	var all struct{ Data []struct{ ID string } }
	getJSON(ctx, c.url+"/v1/models", c.key, &all)
	for _, m := range all.Data {
		list = append(list, chatModel{Server: c.name, Name: m.ID, Loaded: c.key != ""})
	}
	return list
}

// servers are the ones that can answer now. The model started here goes first.
func (s *server) servers() []chatServer {
	if e := s.engine.server(); e != nil {
		return append([]chatServer{*e}, s.chats...)
	}
	return s.chats
}

// chat lists the models that can answer (GET), or passes a conversation to one of them and streams the answer back (POST).
func (s *server) chat(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		chats := s.servers()
		found := make([][]chatModel, len(chats))
		var wg sync.WaitGroup
		for i, c := range chats {
			wg.Add(1)
			go func() { defer wg.Done(); found[i] = c.models(ctx) }()
		}
		wg.Wait()
		list := []chatModel{}
		if j, state := s.engine.job(); state == "asleep" { // the first question wakes it
			list = append(list, chatModel{Server: "vramap", Name: j.name, Bytes: float64(j.size)})
		}
		for _, f := range found {
			list = append(list, f...)
		}
		// Loaded models first, then small ones: they answer sooner.
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Loaded != list[j].Loaded {
				return list[i].Loaded
			}
			return list[i].Bytes < list[j].Bytes
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(list)
	case http.MethodPost:
		s.talk(w, r)
	default:
		http.Error(w, "use GET or POST", http.StatusMethodNotAllowed)
	}
}

func (s *server) talk(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Server   string `json:"server"`
		Model    string `json:"model"`
		Messages []struct {
			Role    string `json:"role"`
			Content string `json:"content"`
		} `json:"messages"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&q); err != nil || len(q.Messages) == 0 {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// The page names a server from the list, never an address.
	url, key, slept := "", "", false
	if q.Server == "vramap" {
		slept = s.engine.asleep() != nil
		c, err := s.engine.wake(r.Context())
		if err != nil {
			http.Error(w, err.Error(), http.StatusServiceUnavailable)
			return
		}
		defer s.engine.busy()()
		url, key = c.url, c.key
	}
	for _, c := range s.chats {
		if c.name == q.Server {
			url, key = c.url, c.key
		}
	}
	if url == "" {
		http.Error(w, "unknown server", http.StatusBadRequest)
		return
	}
	body, _ := json.Marshal(map[string]any{"model": q.Model, "messages": q.Messages, "stream": true, "stream_options": map[string]bool{"include_usage": true}})
	// The context ends when the page stops the answer, and the model stops with it.
	up, err := http.NewRequestWithContext(r.Context(), http.MethodPost, url+"/v1/chat/completions", strings.NewReader(string(body)))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	up.Header.Set("Content-Type", "application/json")
	if key != "" {
		up.Header.Set("Authorization", "Bearer "+key)
	}
	m := s.history.meter(false, slept)
	defer m.end()
	a, err := chatHTTP.Do(up)
	if err != nil {
		http.Error(w, "no answer from the model server", http.StatusBadGateway)
		return
	}
	defer a.Body.Close()
	if a.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(a.Body, 4096))
		var e struct{ Error struct{ Message string } }
		text := strings.TrimSpace(string(b))
		if json.Unmarshal(b, &e) == nil && e.Error.Message != "" {
			text = e.Error.Message
		}
		http.Error(w, text, http.StatusUnprocessableEntity)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	fl, _ := w.(http.Flusher)
	buf := make([]byte, 16<<10)
	for {
		n, err := a.Body.Read(buf)
		if n > 0 {
			_, _ = m.Write(buf[:n])
			if _, e := w.Write(buf[:n]); e != nil {
				return
			}
			if fl != nil {
				fl.Flush()
			}
		}
		if err != nil {
			return
		}
	}
}

// setModel loads a model into memory or takes it out. Only Ollama can do it: llama-server keeps one model until it is stopped.
// An answer that is already running is not cut off, Ollama takes the model out after it.
func (s *server) setModel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "use POST", http.StatusMethodNotAllowed)
		return
	}
	var q struct{ Model, Action string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&q); err != nil || q.Model == "" || (q.Action != "load" && q.Action != "unload") {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	url := ""
	for _, c := range s.chats {
		if c.name == "ollama" {
			url = c.url
		}
	}
	// A request without a prompt only changes how long the model stays.
	ask := map[string]any{"model": q.Model, "stream": false}
	if q.Action == "unload" {
		ask["keep_alive"] = 0
	}
	body, _ := json.Marshal(ask)
	up, err := http.NewRequestWithContext(r.Context(), http.MethodPost, url+"/api/generate", strings.NewReader(string(body)))
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	a, err := chatHTTP.Do(up)
	if err != nil {
		http.Error(w, "no answer from the model server", http.StatusBadGateway)
		return
	}
	defer a.Body.Close()
	if a.StatusCode != http.StatusOK {
		var e struct{ Error string }
		_ = json.NewDecoder(io.LimitReader(a.Body, 4096)).Decode(&e)
		http.Error(w, e.Error, http.StatusUnprocessableEntity)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
