// Starts the built app like a user does and looks inside: node test.mjs path/to/vramap [shot.png]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [exe, shot] = process.argv.slice(2), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vramap-app-")), port = 19200 + process.pid % 500, sleep = ms => new Promise(r => setTimeout(r, ms));
// The variable is what Windows gives to everything started from an installer. The first beta died from it.
const env = { ...process.env, APPDATA: tmp, XDG_CONFIG_HOME: tmp, __COMPAT_LAYER: "DetectorsAppHealth Installer" }, args = [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, "window")}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])];
const app = spawn(exe, args, { stdio: "inherit", env }); let code = 1;
try {
  let page; for (let i = 0; i < 150 && !page; i++) { await sleep(200); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page" && t.url.startsWith("http://127.0.0.1")); } catch { /* not ready */ } }
  assert.ok(page, "the window with the page did not open");
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let n = 0; const wait = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); wait.get(d.id)?.(d.result); };
  const s = (method, params = {}) => new Promise(r => { wait.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); }), js = async x => (await s("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true })).result.value;
  const until = async (x, what) => { for (let i = 0; i < 100; i++) { if (await js(x)) return; await sleep(100); } throw new Error("waited in vain for " + what); };
  await until("!!document.querySelector('#start')", "the start screen"); await sleep(8000); // longer than the first beta lived
  const base = page.url; assert.equal((await fetch(base + "api/hello")).status, 200, "the program behind the window has stopped");
  assert.equal(await js("typeof require + typeof process"), "undefinedundefined"); assert.equal(await js("location.href"), base);
  if (shot) fs.writeFileSync(shot, Buffer.from((await s("Page.captureScreenshot")).data, "base64"));
  await js("[...document.querySelectorAll('#start button')].find(b=>b.textContent==='Straight to the board'||b.textContent==='Сразу к доске'||b.textContent==='直接进入面板').click()"); await until("!!document.querySelector('.card') && !document.querySelector('#start')", "the board"); assert.ok(await js("!!document.querySelector('#browserBtn')"), "no button to open the browser");
  const second = spawn(exe, args.slice(1), { env, stdio: "ignore" }); await new Promise((r, bad) => { second.on("exit", r); setTimeout(() => bad(new Error("a second copy stays open")), 10000); });
  await sleep(700); await js("setTimeout(()=>window.close(),50)"); await Promise.race([new Promise(r => app.on("exit", r)), sleep(8000)]); assert.notEqual(app.exitCode, null, "the app stays after its window is closed");
  await sleep(1200); await assert.rejects(fetch(base + "api/hello"), "the program stays after the app"); console.log("ok   the app: window, page, second start, end", base); code = 0;
} catch (e) { console.log("FAIL " + (e.stack ?? e)); app.kill(); }
await sleep(500); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left in the temp folder */ }
process.exit(code);
