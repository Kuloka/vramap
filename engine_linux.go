package main

import (
	"os/exec"
	"syscall"
)

const cudaLib, libraryPath = "libggml-cuda.so", "LD_LIBRARY_PATH"

func exeName(n string) string { return n }

func ollamaLibs() []string { return []string{"/usr/local/lib/ollama", "/usr/lib/ollama"} }

// The model ends together with vramap, also when vramap is killed.
func tieToUs(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGKILL} }
func tied(*exec.Cmd)      {}
