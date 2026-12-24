package main

import (
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// showWindow opens the page in a window of its own, without tabs and an address bar, with the Edge or
// Chrome that is already on the computer. It returns true after the window is closed, and false if
// there is no such browser.
func showWindow(url string) bool {
	dir, err := os.UserCacheDir()
	if err != nil {
		return false
	}
	for _, b := range browsers() {
		// A profile of its own, so that this process lives exactly as long as the window.
		cmd := exec.Command(b, "--app="+url, "--user-data-dir="+filepath.Join(dir, "gpuboard", "window"),
			"--window-size=1400,900", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-background-networking")
		start := time.Now()
		if cmd.Start() != nil {
			continue
		}
		err := cmd.Wait()
		if err == nil || time.Since(start) > 5*time.Second {
			return true
		}
	}
	return false
}

// isRunning tells whether gpuboard already listens there.
func isRunning(addr string) bool {
	c := http.Client{Timeout: time.Second, Transport: &http.Transport{Proxy: nil}}
	r, err := c.Get("http://" + addr + "/api/hello")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64))
	return strings.HasPrefix(string(b), "gpuboard ")
}
