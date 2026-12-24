package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

func hideWindow(*exec.Cmd) {}

func openBrowser(url string) { _ = exec.Command("xdg-open", url).Start() }

type hostReader struct {
	name        string
	idle, total float64
	tempPath    string
}

func newHostReader() *hostReader {
	h := &hostReader{name: "CPU"}
	b, _ := os.ReadFile("/proc/cpuinfo")
	for _, l := range strings.Split(string(b), "\n") {
		if strings.HasPrefix(l, "model name") {
			if _, v, ok := strings.Cut(l, ":"); ok {
				h.name = strings.TrimSpace(v)
			}
			break
		}
	}
	dirs, _ := filepath.Glob("/sys/class/hwmon/hwmon*")
	for _, d := range dirs {
		n, _ := os.ReadFile(d + "/name")
		switch strings.TrimSpace(string(n)) {
		case "k10temp", "coretemp", "zenpower", "cpu_thermal":
			h.tempPath = d + "/temp1_input"
		}
	}
	return h
}

func (h *hostReader) Read() Host {
	r := Host{CPU: h.name}
	if b, err := os.ReadFile("/proc/stat"); err == nil {
		f := strings.Fields(strings.SplitN(string(b), "\n", 2)[0])
		var total, idle float64
		for i, s := range f[1:] {
			if i >= 8 { // guest time is already inside user time
				break
			}
			v, _ := strconv.ParseFloat(s, 64)
			total += v
			if i == 3 || i == 4 {
				idle += v
			}
		}
		if h.total > 0 && total > h.total {
			u := 100 * (1 - (idle-h.idle)/(total-h.total))
			r.CPUUtil = &u
		}
		h.total, h.idle = total, idle
	}
	if b, err := os.ReadFile("/proc/meminfo"); err == nil {
		kv := map[string]float64{}
		for _, l := range strings.Split(string(b), "\n") {
			if f := strings.Fields(l); len(f) >= 2 {
				kv[f[0]], _ = strconv.ParseFloat(f[1], 64)
			}
		}
		if t := kv["MemTotal:"] / 1024; t > 0 {
			u := t - kv["MemAvailable:"]/1024
			r.RAMTotal, r.RAMUsed = &t, &u
		}
	}
	if h.tempPath != "" {
		if b, err := os.ReadFile(h.tempPath); err == nil {
			if v, err := strconv.ParseFloat(strings.TrimSpace(string(b)), 64); err == nil {
				v /= 1000
				r.CPUTemp = &v
			}
		}
	}
	return r
}
