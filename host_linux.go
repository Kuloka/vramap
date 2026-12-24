package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func hideWindow(*exec.Cmd) {}

func openBrowser(url string) {
	if err := exec.Command("xdg-open", url).Start(); err != nil {
		fmt.Fprintln(os.Stderr, "open", url, "in a browser:", err)
	}
}

type hostReader struct {
	name     string
	tempPath string
	proc     procReader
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
	stat, _ := os.ReadFile("/proc/stat")
	mem, _ := os.ReadFile("/proc/meminfo")
	temp := ""
	if h.tempPath != "" {
		b, _ := os.ReadFile(h.tempPath)
		temp = string(b)
	}
	return h.proc.read(h.name, strings.SplitN(string(stat), "\n", 2)[0], string(mem), temp)
}
