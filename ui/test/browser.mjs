// Drives an installed Chrome, Chromium or Edge without any packages. Set CHROME to use another one.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function chrome() {
  const exe = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(f => f && fs.existsSync(f));
  if (!exe) throw new Error("no Chrome found, set CHROME to its path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vramap-test-"));
  const p = spawn(exe, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + dir, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-extensions", ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore" });
  const gone = new Promise(r => p.on("exit", r));
  let port;
  for (let i = 0; i < 150 && !port?.[1]; i++) { await sleep(100); try { port = fs.readFileSync(path.join(dir, "DevToolsActivePort"), "utf8").split("\n"); } catch { /* not yet */ } }
  if (!port) throw new Error("the browser did not start");
  const ws = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let id = 0; const wait = new Map(), subs = [];
  ws.onmessage = m => { const d = JSON.parse(m.data), w = wait.get(d.id); if (!w) return subs.forEach(f => f(d)); wait.delete(d.id); d.error ? w[1](new Error(d.error.message)) : w[0](d.result); };
  const send = (method, params = {}, sessionId) => new Promise((ok, bad) => { wait.set(++id, [ok, bad]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return {
    async page({ lang = "en", w = 1400, h = 900, mobile = false, shared = false, welcome = false, still = false } = {}) {
      const { browserContextId } = await send("Target.createBrowserContext"), { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }), s = (m, q) => send(m, q, sessionId);
      const t = { errors: [], urls: [], s };
      subs.push(d => {
        if (d.sessionId !== sessionId) return;
        if (d.method === "Runtime.exceptionThrown") t.errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
        if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") t.errors.push(d.params.args.map(a => a.value).join(" "));
        if (d.method === "Network.requestWillBeSent") t.urls.push(d.params.request.url);
        if (d.method === "Page.loadEventFired") t.loaded?.();
      });
      for (const m of ["Page.enable", "Runtime.enable", "Network.enable", "DOM.enable"]) await s(m);
      await s("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
      if (still) await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await s("Page.addScriptToEvaluateOnNewDocument", { source: `if(!localStorage.getItem("lang"))localStorage.setItem("lang","${lang}");if(${!welcome})localStorage.setItem("welcome","1")` });
      // The checks run side by side, so they do not share the settings of the program.
      if (!shared) await s("Network.setBlockedURLs", { urls: ["*/api/settings"] });
      t.goto = async url => { const l = new Promise(r => t.loaded = r); await s("Page.navigate", { url }); await l; };
      t.eval = async x => { const r = await s("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
      t.until = async (x, what = x) => { for (let i = 0; i < 100; i++) { if (await t.eval(`!!(${x})`)) return; await sleep(80); } throw new Error("waited in vain for: " + what); };
      t.click = sel => t.until(`(()=>{const e=${sel.startsWith("text:") ? `[...document.querySelectorAll("button")].filter(b=>b.checkVisibility()).find(b=>b.textContent.includes(${JSON.stringify(sel.slice(5))}))` : `document.querySelector(${JSON.stringify(sel)})`};if(!e)return false;e.click();return true})()`, sel);
      t.key = async key => { await s("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, ...(key === "Enter" ? { text: "\r" } : {}), windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key] }); await s("Input.dispatchKeyEvent", { type: "keyUp", key, code: key }); };
      t.shot = async (file, clip) => fs.writeFileSync(file, Buffer.from((await s("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: clip.scale ?? 1 } } : {}) })).data, "base64"));
      return t;
    },
    async quit() { send("Browser.close").catch(() => { }); await Promise.race([gone, sleep(3000)]); p.kill(); ws.close(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left in the temp folder */ } },
  };
}
