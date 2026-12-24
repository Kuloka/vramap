package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// access lets other programs on this computer talk to the model that vramap has started, at a fixed address
// in the OpenAI format: an editor, a bot, another chat. It is off until the user asks for a key.
// The key has a file of its own, only its owner may read it. A nil access is always off.
type access struct {
	mu     sync.Mutex
	path   string
	key    string
	active int
}

func openAccess(dir string) *access {
	a := &access{path: filepath.Join(dir, "api-key")}
	if b, err := os.ReadFile(a.path); err == nil {
		a.key = strings.TrimSpace(string(b))
	}
	return a
}

func (a *access) get() string {
	if a == nil {
		return ""
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.key
}

// set makes a new key, or turns the access off.
func (a *access) set(on bool) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if !on {
		a.key = ""
		if err := os.Remove(a.path); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return err
	}
	key := "vramap-" + hex.EncodeToString(b)
	if err := os.MkdirAll(filepath.Dir(a.path), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(a.path, []byte(key+"\n"), 0o600); err != nil {
		return err
	}
	a.key = key
	return nil
}

func (a *access) count(n int) { a.mu.Lock(); a.active += n; a.mu.Unlock() }

// asked is the number of answers that other programs are getting now.
func (a *access) asked() int {
	if a == nil {
		return 0
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.active
}

// accesses shows the address and the key to our page (GET), makes a new key (POST) or turns it off (DELETE).
func (s *server) accesses(w http.ResponseWriter, r *http.Request) {
	if s.access == nil {
		http.NotFound(w, r)
		return
	}
	var err error
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		err = s.access.set(true)
	case http.MethodDelete:
		err = s.access.set(false)
	default:
		http.Error(w, "use GET, POST or DELETE", http.StatusMethodNotAllowed)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.door.set(s.access.get() != "", s.behindDoor())
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"key": s.access.get(), "url": "http://" + r.Host + "/v1", "door": s.door.url()})
}

func apiError(w http.ResponseWriter, code int, text string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{"message": text, "type": "vramap", "code": code}})
}

// outside answers other programs. A request wakes a sleeping model, and waits while the cards cool down.
func (s *server) outside(w http.ResponseWriter, r *http.Request) {
	key := s.access.get()
	given := r.Header.Get("x-api-key")
	if h, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
		given = h
	}
	if !s.loopback || key == "" {
		apiError(w, http.StatusForbidden, "access for other programs is off, turn it on in the settings of vramap")
		return
	}
	if subtle.ConstantTimeCompare([]byte(given), []byte(key)) != 1 {
		apiError(w, http.StatusUnauthorized, "wrong key, copy it from the settings of vramap")
		return
	}
	if r.Method == http.MethodGet && r.URL.Path == "/v1/models" {
		data := []map[string]any{}
		if j, state := s.engine.job(); j != nil && (state == "ready" || state == "asleep") {
			data = append(data, map[string]any{"id": j.name, "object": "model", "owned_by": "vramap"})
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "data": data})
		return
	}
	if !s.rest.wait(r.Context()) {
		return
	}
	slept := s.engine.asleep() != nil
	c, err := s.engine.wake(r.Context())
	if err != nil {
		if r.Context().Err() == nil {
			w.Header().Set("Retry-After", strconv.Itoa(30))
			apiError(w, http.StatusServiceUnavailable, err.Error())
		}
		return
	}
	defer s.engine.busy()()
	s.access.count(1)
	defer s.access.count(-1)
	m := s.history.meter(true, slept)
	defer m.end()
	to, _ := url.Parse(c.url)
	(&httputil.ReverseProxy{
		Transport:     chatHTTP.Transport,
		FlushInterval: -1, // word by word
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(to)
			for _, h := range []string{"X-Api-Key", "Cookie", "Origin", "Referer"} {
				p.Out.Header.Del(h)
			}
			p.Out.Header.Set("Authorization", "Bearer "+c.key)
		},
		ModifyResponse: func(a *http.Response) error { // llama-server lets every web page in, vramap does not
			for h := range a.Header {
				if strings.HasPrefix(h, "Access-Control-") {
					a.Header.Del(h)
				}
			}
			if a.StatusCode == http.StatusOK {
				a.Body = m.tap(a.Body)
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			apiError(w, http.StatusBadGateway, "the model has stopped")
		},
	}).ServeHTTP(w, r)
}

// rest is the pause of other programs while the cards are hot. The limit is the cooldown the user has chosen for the chat.
type rest struct {
	mu  sync.Mutex
	hot bool
}

const coolBy = 8 // BACK in talk.ts

func (c *rest) see(gpus []GPU, limit float64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	top := 0.0
	for _, g := range gpus {
		if g.Temp != nil && !g.Lost {
			top = max(top, *g.Temp)
		}
	}
	c.hot = limit > 0 && top > 0 && (top >= limit || c.hot && top > limit-coolBy)
}

// wait returns false if the program has hung up before the cards were cool.
func (c *rest) wait(ctx context.Context) bool {
	for {
		c.mu.Lock()
		hot := c.hot
		c.mu.Unlock()
		if !hot {
			return ctx.Err() == nil
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(500 * time.Millisecond):
		}
	}
}
