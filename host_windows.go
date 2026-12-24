package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

func hideWindow(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }

func profileDir(_, dir string) string { return dir }

func openBrowser(url string) {
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

// browsers are the ones that can open a page as a window. Edge comes with Windows.
func browsers() (found []string) {
	for _, p := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`, `BraveSoftware\Brave-Browser\Application\brave.exe`} {
		for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
			f := filepath.Join(os.Getenv(v), p)
			if _, err := os.Stat(f); err == nil && filepath.IsAbs(f) {
				found = append(found, f)
				break
			}
		}
	}
	return found
}

var (
	kernel32       = syscall.NewLazyDLL("kernel32.dll")
	getSystemTimes = kernel32.NewProc("GetSystemTimes")
	globalMemory   = kernel32.NewProc("GlobalMemoryStatusEx")
)

type memoryStatus struct {
	Length, Load                                               uint32
	TotalPhys, AvailPhys, TotalPage, AvailPage, TotalV, AvailV uint64
	AvailExt                                                   uint64
}

type hostReader struct {
	name        string
	idle, total uint64
}

func newHostReader() *hostReader { return &hostReader{name: cpuName()} }

func cpuName() string {
	var k syscall.Handle
	p, _ := syscall.UTF16PtrFromString(`HARDWARE\DESCRIPTION\System\CentralProcessor\0`)
	if syscall.RegOpenKeyEx(syscall.HKEY_LOCAL_MACHINE, p, 0, syscall.KEY_READ, &k) != nil {
		return "CPU"
	}
	defer syscall.RegCloseKey(k)
	var buf [256]uint16
	n := uint32(len(buf) * 2)
	v, _ := syscall.UTF16PtrFromString("ProcessorNameString")
	if syscall.RegQueryValueEx(k, v, nil, nil, (*byte)(unsafe.Pointer(&buf[0])), &n) != nil {
		return "CPU"
	}
	return strings.TrimSpace(syscall.UTF16ToString(buf[:]))
}

func ticks(f syscall.Filetime) uint64 { return uint64(f.HighDateTime)<<32 | uint64(f.LowDateTime) }

// Read leaves CPUTemp empty: Windows has no common way to read it without a driver.
func (h *hostReader) Read() Host {
	r := Host{CPU: h.name}
	var idle, kern, user syscall.Filetime
	ok, _, _ := getSystemTimes.Call(uintptr(unsafe.Pointer(&idle)), uintptr(unsafe.Pointer(&kern)), uintptr(unsafe.Pointer(&user)))
	if ok != 0 {
		i, t := ticks(idle), ticks(kern)+ticks(user) // kernel time includes idle time
		if h.total > 0 && t > h.total {
			u := 100 * (1 - float64(i-h.idle)/float64(t-h.total))
			r.CPUUtil = &u
		}
		h.idle, h.total = i, t
	}
	var m memoryStatus
	m.Length = uint32(unsafe.Sizeof(m))
	if ok, _, _ := globalMemory.Call(uintptr(unsafe.Pointer(&m))); ok != 0 {
		t := float64(m.TotalPhys) / (1 << 20)
		u := float64(m.TotalPhys-m.AvailPhys) / (1 << 20)
		r.RAMTotal, r.RAMUsed = &t, &u
	}
	return r
}
