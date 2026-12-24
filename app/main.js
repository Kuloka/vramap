// The desktop app: one window around the Go program, which reads the hardware and serves the page.
const { app, BrowserWindow, Menu, dialog, nativeTheme, screen, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const windows = process.platform === "win32", exe = windows ? "vramap.exe" : "vramap";
const program = app.isPackaged ? path.join(process.resourcesPath, "server", exe) : path.join(__dirname, "server", `${windows ? "win" : "linux"}-${process.arch}`, exe);
let win, server, url, leaving = false;

// The folder "vramap" itself belongs to the settings of the Go program.
if (!app.commandLine.hasSwitch("user-data-dir")) app.setPath("userData", path.join(app.getPath("appData"), "vramap", "window"));
app.setAppUserModelId("io.github.kuloka.vramap");
nativeTheme.themeSource = "dark";
Menu.setApplicationMenu(null);

function fail(text) {
  if (leaving) return;
  leaving = true;
  dialog.showErrorBox("vramap", text);
  app.quit();
}

/** Starts the Go program and waits for its address. It stops by itself when this process is gone, because its input closes. */
function start() {
  return new Promise((done, bad) => {
    let out = "", err = "";
    server = spawn(program, ["-child", ...process.argv.slice(app.isPackaged ? 1 : 2).filter(a => a === "-demo")], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    server.stdin.on("error", () => { });
    server.stdout.on("data", d => { out += d; const m = /^vramap: (http:\S+)/m.exec(out); if (m) { out = ""; done(m[1]); } });
    server.stderr.on("data", d => { err = (err + d).slice(-2000); });
    server.on("error", bad);
    server.on("exit", code => { bad(new Error(err || `exit ${code}`)); if (url) fail(err || `vramap stopped, code ${code}`); });
  });
}

const place = () => path.join(app.getPath("userData"), "place.json");
function lastPlace() {
  try {
    const p = JSON.parse(fs.readFileSync(place(), "utf8")), a = screen.getDisplayMatching(p).workArea;
    if (p.width >= 400 && p.height >= 400 && p.x < a.x + a.width - 100 && p.x + p.width > a.x + 100 && p.y >= a.y - 10 && p.y < a.y + a.height - 100) return p;
  } catch { /* the first start */ }
  return { width: 1400, height: 900 };
}

function edit(params) {
  if (!params.isEditable && !params.selectionText) return;
  const L = { ru: ["Вырезать", "Копировать", "Вставить", "Выделить всё"], zh: ["剪切", "复制", "粘贴", "全选"] }[app.getLocale().slice(0, 2)] ?? ["Cut", "Copy", "Paste", "Select all"], can = params.editFlags;
  Menu.buildFromTemplate([
    ...(params.isEditable ? [{ label: L[0], role: "cut", enabled: can.canCut }] : []), { label: L[1], role: "copy", enabled: can.canCopy },
    ...(params.isEditable ? [{ label: L[2], role: "paste", enabled: can.canPaste }] : []), { label: L[3], role: "selectAll" },
  ]).popup({ window: win });
}

function open() {
  const { max, ...where } = lastPlace();
  win = new BrowserWindow({ ...where, minWidth: 400, minHeight: 400, show: false, backgroundColor: "#111213", title: "vramap", icon: windows ? undefined : path.join(__dirname, "build", "icon.png"), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false } });
  const page = win.webContents, ours = to => { try { return new URL(to).origin === new URL(url).origin; } catch { return false; } };
  // The page may only show itself. The button "In the browser" opens the same address in the usual browser.
  page.setWindowOpenHandler(({ url: to }) => { if (ours(to)) void shell.openExternal(to); return { action: "deny" }; });
  page.on("will-navigate", (e, to) => { if (!ours(to)) e.preventDefault(); });
  page.session.setPermissionRequestHandler((_, what, answer) => answer(what === "clipboard-sanitized-write"));
  page.on("context-menu", (_, params) => edit(params));
  page.on("render-process-gone", () => { if (!leaving) win.reload(); });
  win.once("ready-to-show", () => { if (max) win.maximize(); win.show(); });
  win.on("close", () => { try { fs.writeFileSync(place(), JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() })); } catch { /* the next start uses the usual size */ } });
  void win.loadURL(url).catch(e => fail(e.message));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => { leaving = true; server?.stdin.end(); });
  app.whenReady().then(start).then(u => { url = u; open(); }).catch(e => fail(e.message));
}
