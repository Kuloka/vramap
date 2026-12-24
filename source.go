package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

// source is a machine the board shows. Read must not block for long.
type source interface {
	Read() State
	Close()
}

type local struct {
	nv   *Nvidia
	host *hostReader
}

func newLocal(smi string) *local { return &local{NewNvidia(smi), newHostReader()} }

func (l *local) Close() {}
func (l *local) Read() State {
	st := State{Host: l.host.Read()}
	st.GPUs, st.Error = l.nv.Read()
	return st
}

// The address goes into a command line, so it cannot start with a dash or hold anything unusual.
var reAddress = regexp.MustCompile(`^((?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]*)(?::(\d{1,5}))?$`)

var errBadAddress = errors.New("the address must look like user@host or user@host:22")

// remote reads a Linux machine over the user's own ssh. Nothing is installed there: the script
// goes through standard input and stops together with the connection.
type remote struct {
	address string
	cancel  context.CancelFunc
	mu      sync.Mutex
	st      State
	seen    time.Time
	nv      *Nvidia
	proc    procReader
	cpu     string
}

const remoteScript = `LC_ALL=C; export LC_ALL
echo "@cpu $(sed -n 's/^model name[^:]*: *//p' /proc/cpuinfo 2>/dev/null | head -n 1)"
temp=
for d in /sys/class/hwmon/hwmon*; do
  case "$(cat "$d/name" 2>/dev/null)" in k10temp|coretemp|zenpower|cpu_thermal) temp=$d/temp1_input;; esac
done
ask() { nvidia-smi --query-gpu="$1" --format=csv,noheader,nounits 2>&1 </dev/null; }
for heat in HEAT; do
  fields=BASE$heat
  case "$(ask "$fields")" in *"not a valid field"*) ;; *) break;; esac
done
while :; do
  echo @begin
  if command -v nvidia-smi >/dev/null 2>&1; then ask "$fields"; echo "@code $?"; else echo @none; fi
  head -n 1 /proc/stat
  grep -E '^Mem(Total|Available):' /proc/meminfo
  [ -n "$temp" ] && echo "@temp $(cat "$temp" 2>/dev/null)"
  echo @end || exit
  sleep 1
done
`

func script() string {
	var heat []string
	for _, h := range heatFields {
		s := ""
		for _, f := range h {
			s += "," + f
		}
		heat = append(heat, "'"+s+"'")
	}
	return strings.NewReplacer("HEAT", strings.Join(heat, " "), "BASE", strings.Join(baseFields, ",")).Replace(remoteScript)
}

// newRemote starts with the last reading of the machine, if it was seen before.
func newRemote(ssh, address string, last *computer) (*remote, error) {
	m := reAddress.FindStringSubmatch(address)
	if m == nil {
		return nil, errBadAddress
	}
	ctx, cancel := context.WithCancel(context.Background())
	r := &remote{address: address, cancel: cancel, nv: NewNvidia(""), cpu: "CPU"}
	r.st = State{Machine: address, Error: "connecting", GPUs: []GPU{}, Host: Host{CPU: "CPU"}}
	if last != nil && last.Last.GPUs != nil {
		r.st.GPUs, r.st.Host, r.seen = last.Last.GPUs, last.Last.Host, time.UnixMilli(last.Seen)
	}
	// BatchMode: ssh must never wait for a password nobody can type.
	args := []string{"-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=2"}
	if m[2] != "" {
		args = append(args, "-p", m[2])
	}
	args = append(args, m[1], "sh -s")
	go func() {
		for ctx.Err() == nil {
			r.fail(r.run(ctx, ssh, args))
			select {
			case <-ctx.Done():
			case <-time.After(5 * time.Second):
			}
		}
	}()
	return r, nil
}

func (r *remote) Close() { r.cancel() }

func (r *remote) Read() State {
	r.mu.Lock()
	defer r.mu.Unlock()
	st := r.st
	if st.Error == "" && time.Since(r.seen) > 12*time.Second {
		st.Error, st.Detail = "ssh-failed", "no data for 12 seconds"
	}
	// Without a connection these are old numbers, and the page must say so.
	if (st.Error == "ssh-failed" || st.Error == "connecting") && !r.seen.IsZero() {
		st.Seen = r.seen.UnixMilli()
	}
	return st
}

func (r *remote) fail(detail string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.st.Error, r.st.Detail = "ssh-failed", detail
}

// run reads until the connection ends and returns the reason.
func (r *remote) run(ctx context.Context, ssh string, args []string) string {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	cmd := exec.CommandContext(ctx, ssh, args...)
	hideWindow(cmd)
	var errs bytes.Buffer
	cmd.Stdin, cmd.Stderr = strings.NewReader(script()), &limited{w: &errs, left: 8192}
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		return "ssh was not started: " + err.Error()
	}
	r.parse(out)
	stop()
	_ = cmd.Wait()
	lines := strings.Split(strings.TrimSpace(errs.String()), "\n")
	if s := strings.TrimSpace(lines[len(lines)-1]); s != "" {
		return s
	}
	return "the connection was closed"
}

func (r *remote) parse(out io.Reader) {
	var smi, mem strings.Builder
	var stat, temp, code string
	sc := bufio.NewScanner(out)
	for sc.Scan() {
		l := strings.TrimRight(sc.Text(), "\r")
		key, val, _ := strings.Cut(l, " ")
		switch {
		case key == "@cpu" && val != "":
			r.cpu = strings.TrimSpace(val)
		case key == "@begin":
			smi.Reset()
			mem.Reset()
			stat, temp, code = "", "", ""
		case key == "@code":
			code = val
		case key == "@none":
			code = "none"
		case key == "@temp":
			temp = val
		case key == "cpu":
			stat = l
		case strings.HasPrefix(key, "Mem"):
			mem.WriteString(l + "\n")
		case key == "@end":
			live := parseGPUs(smi.String())
			st := State{Machine: r.address, Host: r.proc.read(r.cpu, stat, mem.String(), temp), GPUs: r.nv.merge(live)}
			if code == "none" {
				st.Error = "no-nvidia-smi"
			} else if code != "0" && len(live) == 0 {
				st.Error = "nvidia-smi-failed"
			}
			r.mu.Lock()
			r.st, r.seen = st, time.Now()
			r.mu.Unlock()
		default:
			smi.WriteString(l + "\n")
		}
	}
}

// limited keeps the first bytes and drops the rest, so a talkative ssh cannot fill the memory.
type limited struct {
	w    io.Writer
	left int
}

func (l *limited) Write(p []byte) (int, error) {
	n := min(len(p), l.left)
	l.left -= n
	_, err := l.w.Write(p[:n])
	return len(p), err
}
