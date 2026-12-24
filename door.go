package main

import (
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// door is a second address for other programs, open only while there is a key. Behind it is nothing but /v1.
// A tunnel to the server of a website leads here, so that server never reaches the board, the model files or SSH.
// A nil door stays shut.
type door struct {
	mu   sync.Mutex
	port int
	srv  *http.Server
}

const doorStep = 10 // 7070 and 7080. The number must not change between starts, tunnels and settings name it.

// set opens or shuts the door. When the port is taken it stays shut, and the page shows the usual address.
func (d *door) set(open bool, h http.Handler) {
	if d == nil {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if !open && d.srv != nil {
		_ = d.srv.Close()
		d.srv = nil
	}
	if !open || d.srv != nil {
		return
	}
	ln, err := net.Listen("tcp", d.address())
	if err != nil {
		return
	}
	d.srv = &http.Server{Handler: h, ReadHeaderTimeout: 10 * time.Second}
	go func(srv *http.Server) { _ = srv.Serve(ln) }(d.srv)
}

func (d *door) address() string { return net.JoinHostPort("127.0.0.1", strconv.Itoa(d.port)) }

// url is empty while the door is shut.
func (d *door) url() string {
	if d == nil {
		return ""
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.srv == nil {
		return ""
	}
	return "http://" + d.address() + "/v1"
}

func (s *server) behindDoor() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/", s.outside)
	return s.guard(mux)
}
