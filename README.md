# gpuboard

Your AI server as a live dark board in the browser. [Русский](README.ru.md)

Every part is a card you can move, joined by lines that say which model layers each GPU holds. GPUs show their temperature, load, memory and spinning fans. If a card overheats, falls off the bus or sits on a bad riser, you see it on the board.

Everything stays on your machine: no account, no telemetry, no outside requests.

## Run

Download the file for your system and start it. The board opens at http://127.0.0.1:7070. You need an NVIDIA card with its driver.

    gpuboard                      this machine
    gpuboard -demo                a simulated server, no GPU needed
    gpuboard -log server.log      also show where the model layers are

To get the layers, start llama.cpp with `-v` and save its output:

    llama-server -m model.gguf -ngl 99 -v 2> server.log

You can also open the log with the button or drop it on the page.

## A server without a screen

Keep gpuboard local and use an SSH tunnel:

    ssh -L 7070:127.0.0.1:7070 user@server

`-addr 0.0.0.0:7070` opens the board to the whole network. There is no password, so do this only on a network you trust.

## What the board shows, and what it does not

- Numbers come from `nvidia-smi`, once a second.
- Light on the lines follows card load. It is not measured PCIe traffic.
- A card with no fan sensor, such as most laptop cards, turns its fans with its load.
- Every GPU is drawn with two fans, whatever it really has.
- CPU temperature is shown on Linux only.
- AMD, Intel and vLLM are not supported yet.

## Tested

Parsers and card loss are tested with recorded-style sample output, and the page in Chrome. It has not been tried on a real multi-GPU server yet. If you have one, please open an issue and say what works and what breaks.

## Build

Go 1.22 or newer, no dependencies. The built page is in the repository, so Node is not needed:

    go build .

The page is React and TypeScript in `ui/`. To change it you need Node 22.12 or newer:

    cd ui
    npm ci
    npm run dev          live page, takes data from a running gpuboard, or add ?demo to the address
    npm run build        checks the types and builds into web/

    ./build.sh 0.1.0     the page, all systems and docs/index.html for GitHub Pages (needs Node and Python)

## License

MIT. The Golos Text font in `web/` is under the SIL Open Font License, see `web/FONT-LICENSE.txt`. React is under MIT, see `web/REACT-LICENSE.txt`.
