# gpuboard

A live dark board that shows a home AI server: CPU, memory, model and GPUs as movable cards, joined by lines. One Go program reads the hardware and serves the page. Open source, MIT, by Kuloka.

## Commands

- `go test ./...` and `go vet ./...` before every commit, also `GOOS=windows go vet ./...`
- `go run . -demo` opens the simulation, no GPU needed
- `./build.sh 0.2.0` builds all systems into `dist/` and the demo page into `docs/index.html`

## Files

- `main.go` server, `/api/events` (SSE, one state a second), `/api/log` (log upload)
- `nvidia.go` reads `nvidia-smi`; a card that stops answering stays in the list with `lost: true`
- `llamalog.go` finds in a llama.cpp log which layers are on which card
- `host_linux.go`, `host_windows.go` CPU and memory
- `state.go` the data contract between the program and the page; `null` means "no sensor"
- `web/demo.js` simulation with the same data shape as `/api/events`

## Rules

- Go standard library only, no cgo. One file to download and run.
- No outside requests from the program or the page. Fonts are bundled. No telemetry.
- Listen on 127.0.0.1 by default. Keep the Host check and the `X-Gpuboard` header check.
- Never show a guess as a reading. No sensor means "no sensor".
- Text goes into both languages, `en` and `ru`.
- Do not claim support for hardware nobody has tested; say so in the README.

## Look

- Near-black background, dark gray cards, thin curved lines with the label on the line.
- One color per GPU, the same on its line, fans, memory bar and layers. Red means overheating, amber means a warning. Nothing else is red or amber.
- Fan speed on screen follows the reported fan speed. A stopped fan stands still.
- A card shows only name, load and temperature. The rest opens on click.
- No gradients, glow, neon, shadows, glass, dot grid, emoji, purple on black, or stock icon sets. Corners at most 3px. No long dashes in text.
- Respect `prefers-reduced-motion`. Everything works from the keyboard. Aim for 60 fps with 8 GPUs.
