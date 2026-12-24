// Records the pictures for the README into docs/media. Needs Chrome or Edge, Python with Pillow and, for the chat,
// Ollama with a small model: node tools/gifs.mjs path/to/vramap [llama3.2:1b] [board social lines start chat]
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chrome, sleep } from "../ui/test/browser.mjs";

const [exe, model = "llama3.2:1b", ...only] = process.argv.slice(2), here = path.dirname(fileURLToPath(import.meta.url)), out = path.join(here, "../docs/media");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vramap-gif-")), port = 17900 + process.pid % 90, base = `http://127.0.0.1:${port}/`;
const program = spawn(exe, ["-no-open", "-addr", `127.0.0.1:${port}`], { stdio: "ignore", env: { ...process.env, APPDATA: tmp, XDG_CONFIG_HOME: tmp } });
for (let i = 0; i < 100; i++) try { await fetch(base + "api/hello"); break; } catch { await sleep(50); }
const c = await chrome();
// A screenshot has no pointer, so the page draws one.
const POINTER = `addEventListener("DOMContentLoaded",()=>{const e=document.createElement("div");e.id="pointer";e.innerHTML='<svg width="22" height="28" viewBox="0 0 16 20"><path d="M1 1v15l4-4 3 7 3-1.300-3-6.700h6z" fill="#fff" stroke="#111" stroke-width="1.200"/></svg>';e.style.cssText="position:fixed;z-index:99;left:-40px;top:0;pointer-events:none";const put=()=>{const d=[...document.querySelectorAll("dialog[open]")].at(-1)??document.body;if(e.parentNode!==d)d.append(e)};put();addEventListener("pointermove",v=>{put();e.style.left=v.clientX+"px";e.style.top=v.clientY+"px"},true)})`;

async function record(name, open, act) {
  if (only.length && !only.includes(name)) return;
  const p = await c.page({ w: 1200, h: 720, welcome: name === "start" }), dir = path.join(tmp, name), times = []; fs.mkdirSync(dir);
  await p.s("Page.addScriptToEvaluateOnNewDocument", { source: POINTER });
  let x = 600, y = 420, on = false;
  const mouse = (type, buttons = 0) => p.s("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  const h = {
    p, wait: sleep,
    async to(at, held = 0, ms = 550) {
      const [a, b] = Array.isArray(at) ? at : await p.eval(`(()=>{const e=${at.startsWith("text:") ? `[...document.querySelectorAll("button")].filter(b=>b.checkVisibility()).find(b=>b.textContent.includes(${JSON.stringify(at.slice(5))}))` : `document.querySelector(${JSON.stringify(at)})`},r=e.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()`);
      const X = x, Y = y, from = performance.now();
      for (let k = 0; k < 1;) { k = Math.min(1, (performance.now() - from) / ms); const q = k * k * (3 - 2 * k); x = X + (a - X) * q; y = Y + (b - Y) * q; await mouse("mouseMoved", held); await sleep(12); }
    },
    async press(at) { await h.to(at); await sleep(120); await mouse("mousePressed", 1); await mouse("mouseReleased"); await sleep(150); },
    async drag(at, to) { await h.to(at); await sleep(150); await mouse("mousePressed", 1); await h.to(to, 1, 900); await sleep(200); await mouse("mouseReleased"); },
    async type(t) { for (const l of t) { await p.s("Input.insertText", { text: l }); await sleep(28); } },
  };
  await open(h); on = true;
  const from = performance.now(), camera = (async () => {
    while (on) { const t = performance.now(); const { data } = await p.s("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1200, height: 720, scale: .75 } }); fs.writeFileSync(path.join(dir, String(times.length).padStart(4, "0") + ".png"), Buffer.from(data, "base64")); times.push(t - from); await sleep(Math.max(0, 66 - (performance.now() - t))); }
  })();
  try { await act(h); } finally { on = false; await camera; }
  times.push(performance.now() - from); fs.writeFileSync(path.join(dir, "times.json"), JSON.stringify(times)); fs.mkdirSync(out, { recursive: true });
  console.log(execFileSync(process.platform === "win32" ? "python" : "python3", [path.join(here, "gif.py"), dir, path.join(out, name + ".gif")], { encoding: "utf8" }).trim());
}

const TWO = `window.EventSource=class{constructor(){let n=0;const card=(id,name,temp,util,used)=>({id,index:0,name,temp,util:util+n%3,fan:44,memUsed:used,memTotal:24576,power:240,powerLimit:350,clock:1860,clockMax:2100,gen:4,genMax:4,width:16,widthMax:16,throttle:false,lost:false});
  const tell=()=>{n++;this.onmessage({data:JSON.stringify({time:Date.now(),version:"x",machine:"",host:{cpu:"AMD Ryzen 9 7950X",cpuUtil:18+n%4,ramUsed:21000,ramTotal:65536},gpus:[card("a","NVIDIA GeForce RTX 4090",61,72,17000)],model:null,beside:[{time:0,version:"",machine:"ai@second",host:{cpu:"AMD EPYC 7302P",cpuUtil:9+n%3},gpus:[card("ai@second|b","NVIDIA GeForce RTX 3090",66,88,19000)],model:null}]})})};setTimeout(tell,30);this.t=setInterval(tell,1000)}close(){clearInterval(this.t)}}`;
const ready = async h => { await h.p.until("document.querySelector('.card')"); await sleep(1600); };
const onLine = (h, id) => h.p.eval(`(()=>{const e=document.querySelector('[data-line="${id}"]'),q=e.getPointAtLength(e.getTotalLength()*.3).matrixTransform(e.getScreenCTM());return[q.x,q.y]})()`);

try {
  await record("board", async h => { await h.p.goto(base + "?demo#tour"); await h.p.until("document.querySelector('.card')"); await sleep(700); }, async h => {
    await h.wait(5600); await h.to('[data-id="sim0"]'); await h.wait(900); await h.to('[data-id="sim2"]'); await h.wait(900); await h.press("text:Card lost"); await h.wait(2600); await h.press("text:Working"); await h.wait(3600);
  });
  // The picture that a link to the project shows, 1280 by 640. GitHub takes it by hand: Settings, Social preview.
  if (!only.length || only.includes("social")) {
    const p = await c.page({ w: 1280, h: 640 }); await p.goto(base + "?demo#tour"); await p.until("document.querySelector('.card')");
    await p.eval(`document.head.insertAdjacentHTML("beforeend","<style>header,.bar{display:none!important}#space{left:262px!important;width:1280px;scale:.95;transform-origin:0 0;top:14px!important;height:640px;bottom:auto!important}#mobo{display:none}#name{position:fixed;left:60px;top:206px;width:360px}#name b{display:block;font-size:72px;font-weight:700;letter-spacing:-.03em;line-height:1;margin-bottom:22px}#name span{font-size:28px;line-height:1.3;color:var(--mute)}</style>");document.body.insertAdjacentHTML("beforeend",'<div id="name"><b>vramap</b><span>A live map<br>of your AI server</span></div>')`);
    await p.until("document.querySelectorAll('#sky rect').length>0"); await sleep(1500); await p.shot(path.join(out, "social.png")); console.log("social.png");
  }
  await record("lines", async h => { await h.p.s("Page.addScriptToEvaluateOnNewDocument", { source: TWO }); await h.p.goto(base); await ready(h); }, async h => {
    await h.wait(700); await h.drag(await onLine(h, "a"), '[data-id="cpu ai@second"]'); await h.wait(1500); await h.drag(await onLine(h, "a"), '[data-id="cpu"]'); await h.wait(1300);
  });
  await record("start", async h => { await h.p.goto(base); await h.p.until("document.querySelector('.map1')"); await h.p.eval(`document.head.insertAdjacentHTML("beforeend","<style>.pickOne [aria-checked=false]{display:none}</style>")`); await sleep(300); }, async h => {
    await h.wait(2600); await h.press("text:Get started"); await h.wait(1900); await h.press("text:Next"); await h.p.until("document.querySelector('.pickOne')"); await h.wait(500); await h.p.eval(`[...document.querySelectorAll(".pickOne button")].find(b=>b.textContent.includes(${JSON.stringify(model)})).click()`); await h.wait(400); await h.press("text:Check"); for (let i = 0; i < 5; i++) try { await h.p.until("document.querySelector('.say1').innerText.includes('It answers')"); break; } catch { } await h.wait(1300); await h.press("text:Next"); await h.wait(500); await h.press("text:80 °C"); await h.wait(600); await h.press("text:Open the board"); await h.wait(1900);
  });
  await record("chat", async h => { await h.p.goto(base); await ready(h); await h.p.click("#chatBtn"); await h.p.until("document.querySelector('.float .pick:not(:disabled)')"); await h.p.click(".float .pick"); await h.p.click("text:" + model); for (let i = 0; i < 5; i++) try { await h.p.until("!document.querySelector('.pick .bars')"); break; } catch { } await sleep(3600); }, async h => {
    await h.press(".say textarea"); await h.type("Write a Python function that finds prime numbers"); await h.wait(250); await h.press(".go"); await h.p.until("document.querySelector('.assistant .under')"); await h.wait(1700);
  });
} finally { await c.quit(); program.kill(); await sleep(300); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
process.exit();
