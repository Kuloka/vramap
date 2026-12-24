package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

const uninstallKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\vramap`

func installedExe() string {
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "vramap", "vramap.exe")
}

func shortcut() string {
	return filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "vramap.lnk")
}

func isInstalled() bool {
	exe, err := os.Executable()
	return err == nil && strings.EqualFold(exe, installedExe())
}

func startInstalled() { _ = exec.Command(installedExe(), "-app").Start() }

// install puts the program into the Start menu and the list of installed apps, for this user, without administrator rights.
func install() error {
	exe, lnk := installedExe(), shortcut()
	if !filepath.IsAbs(exe) || !filepath.IsAbs(lnk) {
		return errors.New("LOCALAPPDATA and APPDATA are not set")
	}
	if err := copySelf(exe); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(lnk), 0o755); err != nil {
		return err
	}
	// The paths go through the environment, so nothing in them is read as a command.
	c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command",
		"$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:VRAMAP_LNK);$s.TargetPath=$env:VRAMAP_EXE;$s.Arguments='-app';$s.WorkingDirectory=Split-Path $env:VRAMAP_EXE;$s.Save()")
	c.Env = append(os.Environ(), "VRAMAP_LNK="+lnk, "VRAMAP_EXE="+exe)
	hideWindow(c)
	if out, err := c.CombinedOutput(); err != nil {
		return fmt.Errorf("shortcut: %v %s", err, strings.TrimSpace(string(out)))
	}
	for _, v := range [][3]string{{"DisplayName", "REG_SZ", "vramap"}, {"DisplayVersion", "REG_SZ", version}, {"Publisher", "REG_SZ", "Kuloka"}, {"DisplayIcon", "REG_SZ", exe},
		{"InstallLocation", "REG_SZ", filepath.Dir(exe)}, {"NoModify", "REG_DWORD", "1"}, {"NoRepair", "REG_DWORD", "1"}, {"UninstallString", "REG_SZ", `"` + exe + `" -uninstall`}} {
		c := exec.Command("reg", "add", uninstallKey, "/v", v[0], "/t", v[1], "/d", v[2], "/f")
		hideWindow(c)
		if out, err := c.CombinedOutput(); err != nil {
			return fmt.Errorf("registry: %v %s", err, strings.TrimSpace(string(out)))
		}
	}
	return nil
}

// uninstall removes the program. The settings stay, see store.go.
func uninstall() error {
	if isRunning("127.0.0.1:7070") {
		return errors.New(say("Close vramap first, then remove it.", "先关闭 vramap，再卸载。", "Сначала закрой vramap, потом удаляй."))
	}
	if err := os.Remove(shortcut()); err != nil && !os.IsNotExist(err) {
		return err
	}
	c := exec.Command("reg", "delete", uninstallKey, "/f")
	hideWindow(c)
	_ = c.Run()
	if dir, err := os.UserCacheDir(); err == nil {
		_ = os.RemoveAll(filepath.Join(dir, "vramap", "window")) // the browser profile of our window
		_ = os.Remove(filepath.Join(dir, "vramap"))
	}
	// A running program cannot delete its own file, so cmd does it two seconds later.
	exe := installedExe()
	c = exec.Command("cmd")
	c.Dir = os.TempDir()
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CmdLine: fmt.Sprintf(`cmd /c ping -n 3 127.0.0.1 >nul & del /q "%s" "%s.old" 2>nul & rmdir "%s"`, exe, exe, filepath.Dir(exe))}
	return c.Start()
}

func say(en, zh, ru string) string {
	id, _, _ := kernel32.NewProc("GetUserDefaultUILanguage").Call()
	switch id & 0x3ff {
	case 0x04:
		return zh
	case 0x19:
		return ru
	}
	return en
}

// complain shows the error in a window, because the app has no console.
func complain(err error) {
	fmt.Fprintln(os.Stderr, err)
	if mode == "" {
		return
	}
	text, _ := syscall.UTF16PtrFromString(err.Error())
	title, _ := syscall.UTF16PtrFromString("vramap")
	_, _, _ = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), 0x30)
}
