# vramap

A live dark board that shows a home AI server: CPU, memory, model and GPUs as movable cards, joined by lines. One Go program reads the hardware and serves the page. Open source, MIT, by Kuloka.

## Commands

- `go test ./...` and `go vet ./...` before every commit, also `GOOS=windows go vet ./...`
- `go run . -demo` opens the simulation, no GPU needed
- `cd ui && npm ci && npm run build` checks the types and builds the page into `web/`. Do it after every change in `ui/` and commit `web/` too, `go build` embeds it
- `cd ui && npm test` checks weights, model files and texts, `npm run e2e` drives the whole program in Chrome
- `cd ui && npm run dev` serves the page with reload, `/api` goes to vramap on port 7070
- `./build.sh 0.2.0` builds the page, all systems into `dist/` and the demo page into `docs/demo/index.html`

## Files

- `main.go` server, `/api/events` (SSE, one state a second), `/api/log` (log upload)
- `nvidia.go` reads `nvidia-smi`; a card that stops answering stays in the list with `lost: true`
- `llamalog.go` finds in a llama.cpp log which layers are on which card
- `host_linux.go`, `host_windows.go` CPU and memory
- `source.go` where readings come from: this machine or a Linux one over the user's own ssh
- `ollama.go` what Ollama has loaded, `models.go` finds .gguf files and returns their bytes by ID
- `engine.go` starts one model file with llama-server. The engine measures the memory and places the layers itself (`--fit`), never give it our own layer numbers; `layout` only picks the fewest cards and the reserve from its measurement, `warm` answers short questions before "ready". To test several cards on one: `GGML_CUDA_DEVICES=8`
- `engineOptions` in `engine.go` is all the user may decide about a start: rules of cards by GPU ID, reserve, 8-bit cache, guessing ahead. `sleep` takes the model out but remembers it, `wake` brings it back, `block` forbids that while a program from the rules or the search works
- `history.go` the black box: the last 15 minutes in memory and in `history/run-*.jsonl`, a file for each trouble, the speed of answers without their words. A run file without an end line means a crash. `ui/src/box.ts` reads it, `why.ts` finds the reason (only from readings, with numbers, tested in `why.test.ts`), `History.tsx` is the window
- `honest` in `engine.go`: on Windows the engine does not see the memory of other programs, the driver does. Every decision about free memory uses the number of the driver
- `access.go` the address `/v1` for other programs: only loopback, only with the key from the file `api-key`, never in the settings file. It is the one path without the `X-Vramap` check, the key stands in for it
- `door.go` a second address with nothing but `/v1`, open while there is a key. A tunnel to somebody's server may lead only here, never to the port of the board
- `ui/src/Api.tsx` the window that connects the model to a site or a program, `examples.ts` the texts to copy; `examples.test.ts` starts them as they are
- `setup.go` profiles and rules, and the watcher that follows them every two seconds. `tune.go` measures several options; another one wins only beyond the spread of the repeats
- `ui/src/setup.ts` all of this on the page, `Rules.tsx` its window, the rest is in `Fit` and `Launch` in `Models.tsx`
- `chat.go` test chat: lists models of Ollama and llama-server on this computer, streams one answer; the page names a server, never an address
- `ui/src/talk.ts` the conversation, model loading and cooldown, works without the chat window; `menus.ts` what the right button offers where, `Menu.tsx` draws it
- `ui/src/Md.tsx` draws the answer: paragraphs, lists, code; links stay plain text
- `ui/src/extras.ts`, `Extra.tsx` notes and the control panel on the board, `drag.ts` moves cards
- `beside` in the state: more machines on one board. `whole()` in `gpu.ts` joins them for the board, everything about the model, chat and fit uses only the main machine
- A line moved by the user (`links` in `board.ts`) is a drawing and is marked so, the readings keep their real machine
- `store.go` the settings file: remembered machines with their last reading, and what the page saves through `ui/src/storage.ts`. Never put secrets there
- `app/` the desktop app, Electron: `main.js` starts the Go program with `-child` and shows its page, `test.mjs` starts the built app and looks inside, `electron-builder.yml` makes the Windows installer and the .deb
- `tools/icon.py` makes all icons: the exe (`.syso`) and `app/build/`
- `state.go` the data contract between the program and the page; `null` means "no sensor"
- `ui/` page sources, React + TypeScript + Vite. `web/` is the build, never edit it by hand
- `ui/src/types.ts` the same contract as `state.go` (`Model` is in `llamalog.go`), change both together
- `ui/src/demo.ts` simulation with the same data shape as `/api/events`
- `ui/src/feed.ts` readings from `/api/events` or the simulation, `ui/src/text.ts` all languages
- `ui/src/gguf.ts` reads model files, `quant.ts` unpacks weights, `plan.ts` calculates what fits
- `ui/src/Models.tsx`, `Weights.tsx`, `Chat.tsx`, `Connect.tsx`, `Dialog.tsx` the windows over the board, `Float.tsx` a movable window beside the working board
- `ui/src/board.ts` everything that moves: card places, lines, pan, zoom, fans, light
- On a phone held upright `board.ts` uses its own layout (`tall`) and saves card places apart from the wide one
- `ui/src/solid.ts` the solid drawings on canvas: the model as a globe of weights cut between the cards, and a graphics card as two fans of the same dots, colored as its layers arrive. Called from the loop in `board.ts` (`solids`), a card at rest is not drawn again. The size of a slice is a reading, single dots and the shape of the card are not
- `ui/src/BoardView.tsx`, `Card.tsx`, `Pictures.tsx`, `Panel.tsx`, `App.tsx` what React draws
- `ui/src/Start.tsx` the first screen and three setup steps, shown once (`welcome` in the settings), the logo brings it back
- `#tour` in the address of the simulation: the board plays by itself until it is touched, the landing page shows it so
- `tools/gifs.mjs`, `tools/gif.py` record the pictures of the README into `docs/media`
- `ui/src/Backdrop.tsx` the motherboard behind the cards, `ui/src/Glyph.tsx` our own icons
- `docs/index.html` the landing page, written by hand; `tools/demo.py` packs `web/` into `docs/demo/index.html`

## Rules

- Go standard library only, no cgo. The program without the app stays one file to download and run.
- The app has only `electron` and `electron-builder`, both for building. The window may show only our own page, no Node inside it.
- The page uses only `react` and `react-dom`. No graph, icon or UI libraries. Ask before adding any package.
- React renders once per reading. Fans, light, dragging and zoom write to refs in `board.ts` from one `requestAnimationFrame` loop, never through `setState`. Do not give React the attributes `board.ts` writes.
- No outside requests from the program or the page. Fonts are bundled. No telemetry.
- Listen on 127.0.0.1 by default. Keep the Host check and the `X-Vramap` header check. Model files, the chat and SSH work only on loopback, see `private` in `main.go`.
- A new weight format needs a reference from ggml in `ui/test/data/make-quant.py`.
- Never show a guess as a reading. No sensor means "no sensor". Readings without a connection carry `seen` and are drawn gray with their time.
- Text goes into all three languages, `en`, `zh` (simplified Chinese) and `ru`. Chinese uses system fonts, Golos has no Chinese glyphs.
- Do not claim support for hardware nobody has tested; say so in the README.

## Look

- Near-black background with a barely visible motherboard drawing: large shapes and traces only, no small parts, it must never pull the eye from the cards.
- Icons are our own line drawings in `Glyph.tsx`, next to text on buttons, in the status and in the panel.
- Dark gray cards, thin curved lines with the label on the line.
- One color per GPU, the same on its line, fans, memory bar and layers. Red means overheating, amber means a warning. Nothing else is red or amber.
- Fan speed on screen follows the reported fan speed. A stopped fan stands still.
- A card of hardware shows only name, load and temperature. The rest opens on click.
- No gradients, glow, neon, shadows, glass, dot grid, emoji, purple on black, or stock icon sets. Corners at most 3px. No long dashes in text.
- Motion is short, eases out and means something: a word from the model lights its line and layers, layers fly along the lines when the model comes or leaves (`model` in `board.ts`), the line of a lost card tears (`tear`), a card under the pointer shows its layers (`look`) and leans to the mouse (`lean`), a word goes through the cards in the order of their layers (`speak`, `sparkle`), hot air rises from an overheated card. All CSS animations live in one block in `style.css`, under `prefers-reduced-motion:no-preference`.
- Respect `prefers-reduced-motion`. Everything works from the keyboard. Aim for 60 fps with 8 GPUs.
