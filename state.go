package main

// State is one snapshot of the machine, sent to the browser as JSON.
// Pointers are used where a sensor may be missing: null means "no reading".
type State struct {
	Time    int64   `json:"time"`
	Version string  `json:"version"`
	Machine string  `json:"machine"`          // "" is this computer, otherwise the SSH address
	Error   string  `json:"error,omitempty"`  // "", "no-nvidia-smi", "nvidia-smi-failed", "connecting", "ssh-failed"
	Detail  string  `json:"detail,omitempty"` // what ssh said
	Seen    int64   `json:"seen,omitempty"`   // the readings are old, from this time; left out when they are live
	Host    Host    `json:"host"`
	GPUs    []GPU   `json:"gpus"`
	Model   *Model  `json:"model"`
	Asked   int     `json:"asked,omitempty"`  // answers that other programs are getting now, see access.go
	Asleep  *Asleep `json:"asleep,omitempty"` // a model that vramap has taken out of memory and can bring back
	Event   *event  `json:"event,omitempty"`  // the last trouble that was written down, see history.go
	Beside  []State `json:"beside,omitempty"` // more machines on the same board, card IDs start with their address
}

// Asleep is a paused model. Why is "idle" or the name of the program it makes room for.
type Asleep struct {
	Name string `json:"name"`
	Why  string `json:"why"`
}

type Host struct {
	CPU      string   `json:"cpu"`
	CPUUtil  *float64 `json:"cpuUtil"`
	CPUTemp  *float64 `json:"cpuTemp"`
	RAMUsed  *float64 `json:"ramUsed"`  // MiB
	RAMTotal *float64 `json:"ramTotal"` // MiB
}

type GPU struct {
	ID         string   `json:"id"`
	Index      int      `json:"index"`
	Name       string   `json:"name"`
	Temp       *float64 `json:"temp"`
	Fan        *float64 `json:"fan"` // percent
	Util       *float64 `json:"util"`
	MemUsed    *float64 `json:"memUsed"`  // MiB
	MemTotal   *float64 `json:"memTotal"` // MiB
	Power      *float64 `json:"power"`
	PowerLimit *float64 `json:"powerLimit"`
	Clock      *float64 `json:"clock"`
	ClockMax   *float64 `json:"clockMax"`
	Gen        *float64 `json:"gen"`
	GenMax     *float64 `json:"genMax"`
	Width      *float64 `json:"width"`
	WidthMax   *float64 `json:"widthMax"`
	Throttle   bool     `json:"throttle"` // slowed down by heat
	Lost       bool     `json:"lost"`     // was here, does not answer now
}
