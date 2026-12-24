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
		cmd := exec.Command(b, "--app="+url, "--user-data-dir="+profileDir(b, filepath.Join(dir, "vramap", "window")),
			"--window-size=1400,900", "--class=vramap", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-background-networking")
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

// copySelf puts this program at dst. A running program can be renamed but not overwritten, so an old copy steps aside.
func copySelf(dst string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if a, err := os.Stat(exe); err == nil {
		if b, err := os.Stat(dst); err == nil && os.SameFile(a, b) {
			return nil
		}
	}
	b, err := os.ReadFile(exe)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	if err = os.WriteFile(dst+".new", b, 0o755); err != nil {
		return err
	}
	_ = os.Remove(dst + ".old")
	_ = os.Rename(dst, dst+".old")
	if err = os.Rename(dst+".new", dst); err != nil {
		_ = os.Rename(dst+".old", dst)
		return err
	}
	_ = os.Remove(dst + ".old")
	return nil
}

// isRunning tells whether vramap already listens there.
func isRunning(addr string) bool {
	c := http.Client{Timeout: time.Second, Transport: &http.Transport{Proxy: nil}}
	r, err := c.Get("http://" + addr + "/api/hello")
	if err != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64))
	return strings.HasPrefix(string(b), "vramap ")
}
