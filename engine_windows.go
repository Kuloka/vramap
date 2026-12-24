package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"unsafe"
)

const cudaLib, libraryPath = "ggml-cuda.dll", "PATH"

func exeName(n string) string { return n + ".exe" }

func ollamaLibs() []string {
	return []string{filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Ollama", "lib", "ollama"), filepath.Join(os.Getenv("ProgramFiles"), "Ollama", "lib", "ollama")}
}

// A job object ends the model together with vramap, also when vramap is killed.
var jobObject = sync.OnceValue(func() uintptr {
	h, _, _ := kernel32.NewProc("CreateJobObjectW").Call(0, 0)
	var info [144]byte                             // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64 bits
	*(*uint32)(unsafe.Pointer(&info[16])) = 0x2000 // KILL_ON_JOB_CLOSE
	_, _, _ = kernel32.NewProc("SetInformationJobObject").Call(h, 9, uintptr(unsafe.Pointer(&info)), uintptr(len(info)))
	return h
})

func tieToUs(c *exec.Cmd) { hideWindow(c) }

func tied(c *exec.Cmd) {
	p, err := syscall.OpenProcess(0x0101, false, uint32(c.Process.Pid)) // SET_QUOTA and TERMINATE
	if err != nil {
		return
	}
	defer syscall.CloseHandle(p)
	_, _, _ = kernel32.NewProc("AssignProcessToJobObject").Call(jobObject(), uintptr(p))
}
