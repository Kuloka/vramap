package main

import (
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// The same files go into the .deb, see tools/deb.py.
//
//go:embed tools/vramap.desktop
var desktopEntry string

//go:embed tools/vramap.svg
var icon []byte

func installPaths() (exe, entry, image string, err error) {
	home, err := os.UserHomeDir()
	data := os.Getenv("XDG_DATA_HOME")
	if !filepath.IsAbs(data) {
		data = filepath.Join(home, ".local", "share")
	}
	return filepath.Join(home, ".local", "bin", "vramap"), filepath.Join(data, "applications", "vramap.desktop"),
		filepath.Join(data, "icons", "hicolor", "scalable", "apps", "vramap.svg"), err
}

// install puts the program into the applications menu of this user, without root.
func install() error {
	exe, entry, image, err := installPaths()
	if err != nil {
		return err
	}
	if err = copySelf(exe); err != nil {
		return err
	}
	// Quoting rules of the Exec key: inside quotes these four need a backslash, and the file format doubles it.
	quoted := strings.NewReplacer(`\`, `\\\\`, `"`, `\\"`, "`", "\\\\`", `$`, `\\$`, `%`, `%%`).Replace(exe)
	for p, b := range map[string][]byte{entry: []byte(strings.Replace(desktopEntry, "Exec=vramap", `Exec="`+quoted+`"`, 1)), image: icon} {
		if err = os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		if err = os.WriteFile(p, b, 0o644); err != nil {
			return err
		}
	}
	fmt.Println("vramap is in the applications menu now, the program is", exe)
	return nil
}

func uninstall() error {
	exe, entry, image, err := installPaths()
	if err != nil {
		return err
	}
	for _, p := range []string{entry, image, exe} {
		if err = os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	fmt.Println("vramap is removed, the settings stay")
	return nil
}

func isInstalled() bool   { return false }
func startInstalled()     {}
func complain(text error) { fmt.Fprintln(os.Stderr, text) }
