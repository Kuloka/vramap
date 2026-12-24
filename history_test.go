package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func second(t int64, temp float64, change func(*State)) State {
	util, total := 90.0, 24576.0
	st := State{Time: t, GPUs: []GPU{{ID: "a", Name: "RTX 3090", Temp: &temp, Util: &util, MemTotal: &total}, {ID: "b", Index: 1, Name: "RTX 3090", Temp: &temp, MemTotal: &total}}, Model: &Model{Name: "big"}}
	if change != nil {
		change(&st)
	}
	return st
}

func TestRecorderKeepsWhatWasBefore(t *testing.T) {
	dir := t.TempDir()
	r := openRecorder(dir)
	now := int64(1_800_000_000_000)
	for i := int64(0); i < 1200; i++ { // 20 minutes, then a card is lost and takes the model with it
		r.add(second(now+i*1000, 60, nil), "ready", "")
	}
	if n := len(r.samples); n < 899 || n > 962 {
		t.Error("not the last 15 minutes:", n)
	}
	now += 1200 * 1000
	lost := func(st *State) { st.GPUs[1].Lost, st.GPUs[1].Temp, st.Model = true, nil, nil }
	r.add(second(now, 60, lost), "ready", "")
	if x, err := readRecord(r.file(now)); err != nil || len(x.Samples) != 301 || x.Event.Kind != "lost" || x.Event.Card != "b" || x.Event.Model != "big" || x.Event.Name != "GPU 1 RTX 3090" || len(x.Cards) != 2 {
		t.Fatalf("not written at once: %v %+v", err, x)
	}
	for i := int64(1); i <= 90; i++ {
		r.add(second(now+i*1000, 60, lost), "ready", "")
	}
	if x, _ := readRecord(r.file(now)); len(x.Samples) != 361 {
		t.Error("no minute after it:", len(x.Samples))
	}
	if len(r.events) != 1 || r.latest().ID != now {
		t.Error("one trouble counts many times:", r.events)
	}
	// The same trouble soon after, another one, and a stopped model.
	r.add(second(now+100_000, 60, nil), "ready", "")
	r.add(second(now+101_000, 90, lost), "failed", "stopped-oom")
	if len(r.events) != 3 || r.events[1].Kind != "hot" || r.events[2].Kind != "failed" || r.events[2].What != "stopped-oom" || r.events[1].ID == r.events[2].ID {
		t.Errorf("%+v", r.events)
	}
	r.add(second(now+102_000, 60, nil), "ready", "")
	r.add(second(now+103_000, 60, nil), "failed", "no-cards")
	if len(r.events) != 3 {
		t.Error("a choice of the user is a trouble")
	}
	if again := openRecorder(dir); len(again.events) != 3 || again.events[0].Kind != "lost" {
		t.Errorf("forgotten after a restart: %+v", again.events)
	}
	for i := int64(0); i < 30; i++ {
		r.keep(event{ID: now + 1e9 + i, Kind: "hot"}, nil, nil)
	}
	if files, _ := filepath.Glob(filepath.Join(dir, "event-*")); len(files) != keepEvents || len(r.events) != keepEvents {
		t.Error("too many records:", len(files))
	}
}

func TestRecorderAfterACrash(t *testing.T) {
	dir := t.TempDir()
	old, now := time.Now().Add(-time.Hour), time.Now().UnixMilli()-3_600_000
	run := func(name string, end bool) {
		r := openRecorder(dir)
		r.path = filepath.Join(dir, "run-"+name+".jsonl")
		for i := int64(0); i < 40; i++ {
			r.add(second(now+i*1000, 60, nil), "ready", "")
		}
		if end {
			r.stop()
			_ = os.Chtimes(r.path, old, old)
			return
		}
		r.wait = append(r.wait, []byte(`{"t":17999`)...) // cut in the middle of a line
		r.flush()
		_ = os.Chtimes(r.path, old, old)
	}
	run("1", true)
	run("2", false)
	r := openRecorder(dir)
	if err := os.WriteFile(filepath.Join(dir, "run-3.jsonl"), []byte(`{"t":1,"cards":[]}`), 0o600); err != nil { // another vramap works now
		t.Fatal(err)
	}
	r.sweep()
	if len(r.events) != 1 || r.events[0].Kind != "cut" || r.events[0].Model != "big" || r.events[0].ID != now+39_000 {
		t.Fatalf("%+v", r.events)
	}
	if x, err := readRecord(r.file(now + 39_000)); err != nil || len(x.Samples) != 40 || len(x.Cards) != 2 {
		t.Error(err)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "run-*")); len(left) != 1 || !strings.HasSuffix(left[0], "run-3.jsonl") {
		t.Error(left)
	}
}

func TestRecorderFileStaysSmall(t *testing.T) {
	r := openRecorder(t.TempDir())
	for i := int64(0); i < 4000; i++ {
		r.add(second(1_800_000_000_000+i*1000, 60, nil), "", "")
		if i%50 == 0 {
			r.flush()
		}
	}
	r.flush()
	st, err := os.Stat(r.path)
	if err != nil || st.Size() > int64(3*r.bytes()) {
		t.Error("the file grows:", st.Size(), r.bytes())
	}
	if cards, all, _ := readRun(r.path); len(cards) != 2 || len(all) < 900 || all[len(all)-1].T != 1_800_000_000_000+3999*1000 {
		t.Error("the file is not complete:", len(all))
	}
}

func TestMachineGone(t *testing.T) {
	r := openRecorder("")
	off := func(st *State) { st.Machine, st.Error, st.Seen = "u@h", "ssh-failed", 5 }
	on := func(st *State) { st.Machine = "u@h" }
	for i, c := range []func(*State){off, off, on, off, off} {
		r.add(second(int64(1+i)*1000, 60, c), "", "")
	}
	if len(r.events) != 1 || r.events[0].Kind != "gone" || r.events[0].Name != "u@h" || r.events[0].ID != 4000 {
		t.Errorf("%+v", r.events)
	}
	if len(r.samples[4].Cards) != 0 {
		t.Error("old readings were written down as new")
	}
}

func TestAnswersAreMeasured(t *testing.T) {
	s := startModel(t, "1")
	s.access, s.history = openAccess(t.TempDir()), openRecorder(t.TempDir())
	waitEngine(t, s.engine, "ready")
	if err := s.access.set(true); err != nil {
		t.Fatal(err)
	}
	ask(s, "POST", "/api/chat", `{"server":"vramap","model":"a","messages":[{"role":"user","content":"secret words"}]}`, true)
	outsideAsk(s, "POST", "/v1/chat/completions", s.access.get(), `{}`)
	s.history.add(second(1000, 60, nil), "ready", "")
	a := s.history.samples[0].Answers
	if len(a) != 2 || a[0].Other || !a[1].Other || a[0].First != 20 || a[0].Speed < 100 || a[0].Tokens != 50 || s.history.busy != 0 {
		t.Errorf("%+v", a)
	}
	var v struct {
		Cards   []cardInfo
		Samples []sample
		Events  []event
	}
	w := ask(s, "GET", "/api/history", "", true)
	if json.Unmarshal(w.Body.Bytes(), &v) != nil || len(v.Samples) != 1 || len(v.Cards) != 2 || strings.Contains(w.Body.String(), "secret") {
		t.Error(w.Body)
	}
	s.history.add(second(2000, 95, nil), "ready", "")
	if w := ask(s, "GET", "/api/history?after=1000", "", true); json.Unmarshal(w.Body.Bytes(), &v) != nil || len(v.Samples) != 1 || v.Samples[0].T != 2000 || len(v.Events) != 2 {
		t.Error(w.Body)
	}
	one := fmt.Sprintf("/api/history?event=%d", v.Events[0].ID)
	if w := ask(s, "GET", one, "", true); w.Code != 200 || !strings.Contains(w.Body.String(), `"kind":"hot"`) {
		t.Error(w.Code, w.Body)
	}
	if w := ask(s, "GET", one, "", false); w.Code != 403 {
		t.Error("open without the header")
	}
	ask(s, "DELETE", one, "", true)
	if w := ask(s, "GET", one, "", true); w.Code != 404 || len(s.history.events) != 1 {
		t.Error("not deleted")
	}
	// Without numbers from the server the time is our own. Words in the answer that look like numbers do not count.
	m := s.history.meter(false, false)
	_, _ = m.Write([]byte(`data: {"choices":[{"delta":{"content":"\"predicted_per_second\":9999"}}]}`))
	time.Sleep(100 * time.Millisecond)
	_, _ = m.Write([]byte(`data: {"usage":{"prompt_tokens":7,"completion_tokens":20}}`))
	m.end()
	if a := s.history.answers; len(a) != 1 || a[0].Tokens != 20 || a[0].Speed < 50 || a[0].Speed > 210 || a[0].Read != 7 {
		t.Errorf("%+v", a)
	}
}
