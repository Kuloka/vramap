package main

import (
	"strconv"
	"strings"
)

// procReader turns Linux /proc text into a Host. It serves this machine and the ones behind SSH.
type procReader struct{ idle, total float64 }

func (p *procReader) read(name, stat, meminfo, temp string) Host {
	h := Host{CPU: name}
	if f := strings.Fields(stat); len(f) > 5 && f[0] == "cpu" {
		var total, idle float64
		for i, s := range f[1:] {
			if i >= 8 { // guest time is already inside user time
				break
			}
			v, _ := strconv.ParseFloat(s, 64)
			total += v
			if i == 3 || i == 4 {
				idle += v
			}
		}
		if p.total > 0 && total > p.total {
			u := 100 * (1 - (idle-p.idle)/(total-p.total))
			h.CPUUtil = &u
		}
		p.total, p.idle = total, idle
	}
	kv := map[string]float64{}
	for _, l := range strings.Split(meminfo, "\n") {
		if f := strings.Fields(l); len(f) >= 2 {
			kv[f[0]], _ = strconv.ParseFloat(f[1], 64)
		}
	}
	if t := kv["MemTotal:"] / 1024; t > 0 {
		u := t - kv["MemAvailable:"]/1024
		h.RAMTotal, h.RAMUsed = &t, &u
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(temp), 64); err == nil {
		v /= 1000
		h.CPUTemp = &v
	}
	return h
}
