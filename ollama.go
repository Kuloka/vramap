package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// Ollama asks the Ollama on this computer what is loaded right now.
type Ollama struct {
	url  string
	next time.Time
	last []loaded
}

type loaded struct {
	Name     string  `json:"name"`
	Size     float64 `json:"size"`
	SizeVRAM float64 `json:"size_vram"`
}

// No proxy: the question must not leave the computer.
var ollamaHTTP = &http.Client{Timeout: 700 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}

func (o *Ollama) Read(gpus []GPU) *Model {
	if now := time.Now(); now.After(o.next) {
		o.next = now.Add(3 * time.Second)
		o.last = nil
		if r, err := ollamaHTTP.Get(o.url + "/api/ps"); err == nil {
			var ps struct{ Models []loaded }
			if r.StatusCode == http.StatusOK {
				_ = json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20)).Decode(&ps)
			}
			r.Body.Close()
			o.last = ps.Models
		}
	}
	return ollamaModel(o.last, gpus)
}

// ollamaModel names a card only when there is exactly one: Ollama does not say how it split a model.
func ollamaModel(list []loaded, gpus []GPU) *Model {
	if len(list) == 0 {
		return nil
	}
	m := &Model{Source: "ollama"}
	var names []string
	var vram, all float64
	for _, l := range list {
		names = append(names, l.Name)
		vram += l.SizeVRAM / (1 << 20)
		all += l.Size / (1 << 20)
	}
	m.Name = strings.Join(names, " + ")
	if vram > 0 {
		p := Placement{Device: "VRAM", GPU: -1, Weights: vram}
		if len(gpus) == 1 {
			p.GPU = gpus[0].Index
		}
		m.Devices = append(m.Devices, p)
	}
	if rest := all - vram; rest >= 1 || vram == 0 {
		m.Devices = append(m.Devices, Placement{Device: "CPU", GPU: -1, Weights: rest})
	}
	return m
}
