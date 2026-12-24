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

// Chromium from a snap, the usual one on Ubuntu, may not write to hidden folders. This one is its own.
func profileDir(browser, dir string) string {
	real, _ := filepath.EvalSymlinks(browser)
	_, err := os.Stat("/snap/bin/chromium")
	if home, e := os.UserHomeDir(); e == nil && (strings.HasPrefix(browser, "/snap/") || filepath.Base(real) == "snap" || err == nil && filepath.Base(browser) == "chromium-browser") {
		return filepath.Join(home, "snap", "chromium", "common", "vramap")
	}
	return dir
}

func browsers() (found []string) {
	for _, n := range []string{"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"} {
		if p, err := exec.LookPath(n); err == nil {
			found = append(found, p)
		}
	}
	return found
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
