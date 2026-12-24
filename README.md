<div align="center">

<img src="tools/vramap.svg" width="64" alt="">

# vramap

**A live map of your AI server**

[Website](https://kuloka.github.io/vramap/) · [Try it in the browser](https://kuloka.github.io/vramap/demo/) · [Download](#get-started) · [Русский](README.ru.md)

<img src="docs/media/board.gif" width="900" alt="The board: the layers of a model fly to their cards, a card drops out and its line tears, then it comes back">

</div>

Every part of the machine is a card you can move, and the lines say which layers of the model each graphics card holds. When a card overheats, falls off the bus or sits on a bad riser, you see it at once.

Everything stays on your computer: no account, no telemetry, no outside requests.

> **This is a beta.** It has been used on one real computer with one RTX 4090. Several cards were tested only with sample data, see [Tested](#tested). If you have such a server, please [say what works and what breaks](https://github.com/Kuloka/vramap/issues).

## Get started

| System | File | How |
| --- | --- | --- |
| Windows | [vramap-setup-windows-amd64.exe](https://github.com/Kuloka/vramap/releases/latest/download/vramap-setup-windows-amd64.exe) | Run it. No administrator rights needed |
| Debian, Ubuntu, Mint | [vramap-linux-amd64.deb](https://github.com/Kuloka/vramap/releases/latest/download/vramap-linux-amd64.deb), [vramap-linux-arm64.deb](https://github.com/Kuloka/vramap/releases/latest/download/vramap-linux-arm64.deb) | `sudo apt install ./vramap-linux-amd64.deb` |
| Without the app | [vramap-windows-amd64.exe](https://github.com/Kuloka/vramap/releases/latest/download/vramap-windows-amd64.exe), [vramap-linux-amd64](https://github.com/Kuloka/vramap/releases/latest/download/vramap-linux-amd64), [vramap-linux-arm64](https://github.com/Kuloka/vramap/releases/latest/download/vramap-linux-arm64) | One small file for the terminal, the board opens in your browser |

You need an NVIDIA card with its driver. The files are not signed, so Windows may show a warning.

The first start takes three short steps: what was found, whether the model answers, and when the chat should let the card cool down. You can skip them, and the logo on the board brings them back.

<img src="docs/media/start.gif" width="900" alt="The first start: found hardware, checking a model, choosing a temperature">

### Without a graphics card

Open the [playground](https://kuloka.github.io/vramap/demo/#lab). Put a server together from any cards, choose a model and break something: a fan, a riser, the driver, the SSH connection. The board shows it the same way as on a real machine. The link in the address bar keeps the whole server, so you can send it with an issue. It is a simulation, it does not replace a test on real hardware.

### From the terminal

The board opens at http://127.0.0.1:7070.

    vramap                      this machine
    vramap -demo                the playground: a simulated server, no GPU needed
    vramap -log server.log      also show where the model layers are

To get the layers, start llama.cpp with `-v` and save its output:

    llama-server -m model.gguf -ngl 99 -v 2> server.log

You can also open the log with the button or drop it on the page.

The app is a window of its own, made with Electron, around the same program. While it is open, the In the browser button or the address http://127.0.0.1:7070 shows the board in any browser too. Closing the window stops both. If another program has taken port 7070, the app finds a free one, and the button knows it.

A model loaded in Ollama on this computer appears by itself. Ollama does not say how it split a model, so with several cards only the total is shown.

## Look inside a model

The Models button lists the GGUF files of Ollama, LM Studio, Hugging Face and llama.cpp. `-models folder` adds yours, and any `.gguf` file can be dropped on the page.

- A map of all tensors, and for each one its weights, spread and format. Large tensors are sampled, the page says how much was read.
- How the layers would fit into the free memory of your cards. This is a calculation, not a measurement.
- Start on the cards: see below.
- IQ1, IQ2, IQ3 and TQ weights cannot be shown yet. A model cut into files (`-00001-of-00003.gguf`) is shown as one when all its files are in the same folder.

The same works on the demo page: the file is read by the browser and is not uploaded.

## A big model on several cards

A 40 GB model does not fit on one 8 GB card, but it does fit on eight of them. In Models, Will it fit, press Start on the cards:

- The engine, `llama-server`, measures the model together with its working buffers. vramap then takes the fewest cards that hold all of it, because every extra card adds a little delay.
- What other programs hold on the cards is counted by the driver. On Windows the engine alone does not see it.
- 1 GB stays free on each card. If the model would not fit that way, down to 0.25 GB, because even 1 GB of the model in the system memory costs far more speed than an extra card.
- What does not fit goes to the system memory. That is slower, but it does not run out of memory. If the model needs more than the cards and the system have together, it is not started at all.
- If a card still refuses, vramap tries again with more memory left free, up to 3 GB, and then says so.
- The board shows which layers each card really got, and the chat talks to the model. It stops together with vramap.

vramap uses the `llama-server` from your PATH, the one inside Ollama, or `-llama-server path`. It must be from December 2025 or newer. The first start on a computer can take half a minute longer, the driver prepares its code then. Another program that takes memory later can still slow things down or stop the model, vramap says so when it happens.

## Start it your way

All of this is in Models, Will it fit, and nothing has to be touched for a normal start.

- **A rule for every card:** may take all, leave 1 to 16 GB, do not touch. Also with the right mouse button on a card, its line then shows the rule.
- **Settings of the start:** context, the reserve on every card, as few cards as possible or all of them, and the memory of the conversation in 16 or 8 bits. 8 bits take about half the space, answers can become slightly worse and slower.
- **Guess ahead:** the model takes guesses from the text that is already there. It needs no second model. It helps when text repeats, such as changing code, but can slow down a conversation.
- **Profiles:** save a set under a name and switch to it here or with the right button on the model card.
- **Find the best settings:** vramap starts the model with several sets, asks each the same eight questions and shows the first word, the speed and the spread. Another set wins only if it is faster beyond the spread. With a large model it takes minutes. Close games before that, they spoil the numbers.

## Rules

The Rules button. Everything here is off until you turn it on, and works without an open page.

- **Access for other programs:** a code editor, a bot or another chat on this computer gets one address, `http://127.0.0.1:7070/v1`, and a key, in the OpenAI format. It leads to the model started by vramap, whichever it is. Programs on other computers cannot use it, except through the tunnel below.
- **Idle model:** after the chosen time without a question it leaves the memory. The next question loads it again, that takes as long as a start.
- **Pause when hot:** new questions wait until the cards are 8 °C cooler, from other programs too.
- **While a program runs:** when a game or another program from your list starts, the model frees the cards or switches to a profile. When it closes, the model comes back.

The rules cover the model that vramap has started, not the ones in Ollama.

## Connect the AI to your site

Start a model in Models, then open Connect, "Show how". Turn the access on, press Check, and copy what you need:

- **A site or a program on this computer:** two lines for `.env`. The OpenAI libraries for JavaScript and Python read them by themselves, so a site that already works with OpenAI needs no other change.
- **A site on a server:** one `ssh` command leads the model there. It uses a separate address, `http://127.0.0.1:7080/v1`, with nothing behind it but the model. The board, the model files and SSH cannot be reached through it. The site has the AI while this computer is on.
- **No site yet:** a ready one with a chat, in one file without packages.

Keep the key on the server of the site and never put it into the page. The model answers one question at a time. Before opening the site to everyone, add a sign-in or a limit of questions. After vramap itself is started again, start the model again too.

## What happened, and why it is slow

The button with a clock next to the status, or the right mouse button on a card.

- **Last minutes.** vramap keeps 15 minutes of temperature, load, memory, power, clock and lanes of every card, and shows when the model was answering. Move along the graph to see all the numbers of that second.
- **Troubles.** When a card stops answering or overheats, the model stops, or a machine is lost over the network, vramap saves 5 minutes before that and one after. The last 20 records stay, also after a restart. If vramap itself was cut off by a crash or a power cut, the next start saves what was before it. Up to 5 seconds can be missing then.
- **Why is it slow.** It names what the readings show: layers in the system memory, a card slowed down by heat, a narrow slot between two cards, another program on the card, full memory, a model that had to be loaded first, a long question. Every reason comes with its numbers. Check with a question makes the model work for a few seconds, because heat and lanes cannot be seen at rest.

The records are in the folder `history` next to the settings file. There are no questions or answers in them, only how long the answers took. What other programs ask Ollama directly, vramap does not see, it only sees the load.

## Test chat

<img src="docs/media/chat.gif" width="900" alt="The model writes code in the chat while the board shows the card at work">

The Chat button sends a message to a model on this computer and shows the answer, its speed and the cards at work. It finds Ollama and `llama-server` on port 8080 by itself, `-llama-port` sets another port. Drag the window by its title, pull its corner, double-click the title to put it back. The messages go nowhere else. A model that is not loaded yet is loaded first, as with any other message to Ollama.

## Control panel

The right mouse button opens a menu on the board, on a card, in the chat and on a message. On a phone hold the card, or use the button with dots in the chat.

- Stop an answer, ask again, edit a question, give the model an instruction.
- Replace the model: vramap takes the loaded Ollama model out of memory and loads the chosen one. The same button is on the model card, in the chat and in the Models window.
- Load an Ollama model into memory or take it out. If another program is getting an answer, Ollama takes the model out after it. `llama-server` cannot do this.
- Cooldown: when a card reaches the chosen temperature, the answer in vramap stops and the next message waits until the card is 8 °C cooler. Programs that use the address from Rules wait too, others do not.
- Put notes and a panel with these buttons on the board. They stay in this browser.

## A server without a screen

The Connect button, or this command, shows another Linux machine over your own SSH:

    vramap -ssh user@server

You need a login with a key. Nothing is installed there: a short shell script goes through the connection and reads `nvidia-smi` and `/proc`. Or run vramap on the server and use a tunnel:

    ssh -L 7070:127.0.0.1:7070 user@server

`-addr 0.0.0.0:7070` opens the board to the whole network. There is no password, so do this only on a network you trust. Model files, the chat and the SSH connection are switched off then.

## Two motherboards in one frame

<img src="docs/media/lines.gif" width="900" alt="The line of a graphics card is pulled to another motherboard and back">

Two motherboards are two computers, so each one reports its own cards. Connect the second one over SSH, then press Beside next to its address: both stand on one board, up to eight.

- Pull the line of a graphics card with the mouse and drop it on another motherboard. From the keyboard: Shift+F10 on the card, Connect the line to.
- Dropped on an empty place, it offers to add a motherboard, also one that is only a drawing, for a computer without a connection.
- A moved line is your own drawing and is marked "by hand". A program cannot switch a card to another motherboard, only a cable can.
- The model, the chat and the cooldown belong to the computer where vramap runs.

## What it remembers, and what works offline

- One file on the computer where vramap runs: `%APPDATA%\vramap\settings.json` on Windows, `~/.config/vramap/settings.json` on Linux. It holds the machines that have answered over SSH, the last reading of each, card places, notes and settings. No passwords, keys or chat messages. The key for other programs, if you turn it on, is in the file `api-key` next to it.
- The next start opens the machine that was on the board last. Every machine has its own card places and notes.
- The internet is never needed. For another machine the local network is enough.
- A machine that is switched off stays on the board in gray with the time of its last reading. vramap tries again every few seconds and connects by itself.
- If the computer with vramap is off, the models on other machines keep working, nothing there depends on it. The board, the chat and the cooldown stop with it.

## Using the board

- Click a card for all its readings. When something is wrong, the message in the corner leads to the card.
- Drag cards and the background, zoom with the wheel. Fit shows everything, Arrange puts moved cards back.
- From the keyboard: Tab goes through the cards, Enter opens one, arrows move it, Esc closes.
- On a phone the board turns into a column. Open it through the SSH tunnel or `-addr`, see above.

## What the board shows, and what it does not

- Numbers come from `nvidia-smi`, once a second.
- Light on the lines follows card load. It is not measured PCIe traffic.
- A card with no fan sensor, such as most laptop cards, turns its fans with its load.
- Every GPU is drawn with two fans, whatever it really has.
- CPU temperature is shown on Linux only.
- AMD, Intel and vLLM are not supported yet.

## Tested

- On a real computer with Windows 11 and one RTX 4090, with models from Ollama, and in WSL.
- The test chat was used with Ollama and with a model started by vramap.
- The rules of cards, the 8-bit memory, the access, the rule for a program and the search for the best settings were used with the real engine and a small model on the RTX 4090, the rules of cards on eight virtual ones. The search was also run with a 17 GB model (qwen3-coder 30B) on one card: 225 tokens/s in a conversation with the automatic settings, 204 with the 8-bit memory, 192 with guessing ahead. Guessing ahead made changing repetitive code faster, 293 instead of 216.
- The record was tried on the RTX 4090 with a small model: speed of answers, a model that was ended by force, vramap ended by force, layers in the system memory, another program on the card. Heat, a lost card and narrow slots were tried only with sample data, a real power cut was not tried.
- The numbers of every weight format are compared with the ggml library.
- The SSH part was run against a real Linux through a stand-in for `ssh`, not yet over a real network.
- The Windows app was installed, updated while running, started and removed on Windows 11. Every release is installed and started on Windows and Ubuntu by GitHub before it is published, but there is no graphics card on those machines.
- Several cards, card loss and overheating were tested only with sample data. A 17 GB model was started over eight virtual cards of 3 GB, made by the engine from one RTX 4090, not over eight real ones. The ARM build was never started.

If you have a server with several cards, please open an issue and say what works and what breaks.

## Build

Go 1.22 or newer, no dependencies. The built page is in the repository, so Node is not needed:

    go build .

The page is React and TypeScript in `ui/`. To change it you need Node 22.18 or newer:

    cd ui
    npm ci
    npm run dev          live page, takes data from a running vramap, or add ?demo to the address
    npm run build        checks the types and builds into web/

    npm test             weights, model files, texts
    npm run e2e          the whole program in Chrome or Edge

    ./build.sh 0.1.0     the app, the page, all systems and the demo in docs/ for GitHub Pages (needs Node and Python)

## License

MIT. The Golos Text font in `web/` is under the SIL Open Font License, see `web/FONT-LICENSE.txt`. React is under MIT, see `web/REACT-LICENSE.txt`. The app contains Electron and Chromium, their licenses are in its folder.
