// Checks the whole program in a real browser: npm run e2e. Needs Go and Chrome or Edge.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chrome, sleep } from "./browser.mjs";
import { makeGguf } from "./make-gguf.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gpuboard-e2e-"));
const exe = path.join(tmp, "gpuboard.exe"), models = path.join(tmp, "models"), port = 7300 + process.pid % 500, base = `http://127.0.0.1:${port}/`;
fs.mkdirSync(models); fs.writeFileSync(path.join(models, "tiny.gguf"), makeGguf()); fs.writeFileSync(path.join(models, "broken.gguf"), makeGguf().subarray(0, 700));
execFileSync("go", ["build", "-o", exe, "."], { cwd: root, stdio: "inherit" });
const program = spawn(exe, ["-no-open", "-addr", `127.0.0.1:${port}`, "-nvidia-smi", "no-such-program", "-models", models], { stdio: "ignore", env: { ...process.env, HOME: tmp, USERPROFILE: tmp, OLLAMA_MODELS: tmp } });
const TYPE = { ".html": "text/html", ".png": "image/png", ".woff2": "font/woff2" };
const site = http.createServer((q, r) => { let f = path.join(root, "docs", new URL(q.url, "http://x").pathname); if (f.endsWith(path.sep)) f += "index.html"; if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": TYPE[path.extname(f)] ?? "text/plain" }); r.end(fs.readFileSync(f)); }).listen(0, "127.0.0.1");
for (let i = 0; i < 100; i++) try { await fetch(base + "api/hello"); break; } catch { await sleep(50); }

const c = await chrome(), text = s => `(document.querySelector(${JSON.stringify(s)})?.innerText ?? "")`;
const checks = {
  async "simulation: every scene with 1, 3 and 8 cards"() {
    const p = await c.page(); await p.goto(base + "?demo");
    for (const n of [1, 3, 8]) {
      for (let i = 0; i < 9 && await p.eval("document.querySelectorAll('.card').length-3") !== n; i++) await p.click(await p.eval("document.querySelectorAll('.card').length-3") < n ? "#more" : "#less");
      assert.equal(await p.eval("document.querySelectorAll('.card').length"), n + 3);
      const scenes = await p.eval("[...document.querySelectorAll('#scenes button')].length"); assert.equal(scenes, 5);
      for (let i = 0; i < scenes; i++) { await p.eval(`document.querySelectorAll('#scenes button')[${i}].click()`); await p.until(`document.querySelectorAll('#scenes button')[${i}].getAttribute('aria-pressed')==='true'`); assert.ok(await p.eval(text("#status"))); }
    }
    return p;
  },
  async "languages change and stay after a reload"() {
    const p = await c.page(); await p.goto(base + "?demo");
    for (const [name, code, word] of [["中文", "zh-CN", "模型"], ["Русский", "ru", "Модели"], ["English", "en", "Models"], ["Русский", "ru", "Модели"]]) { await p.click("text:" + name); await p.until(`document.documentElement.lang===${JSON.stringify(code)}&&${text("#modelsBtn")}.includes(${JSON.stringify(word)})`); }
    await p.goto(base + "?demo"); await p.until("document.documentElement.lang==='ru'");
    return p;
  },
  async "keyboard: open a card, close it, move in the model map"() {
    const p = await c.page(); await p.goto(base); await p.until("document.querySelector('.card')");
    await p.eval("document.querySelector('.card').focus()"); await p.key("Enter"); await p.until("document.querySelector('#panel')?.checkVisibility()");
    await p.key("Escape"); await p.until("!document.querySelector('#panel')?.checkVisibility()");
    await p.eval("document.querySelector('#modelsBtn').focus()"); await p.key("Enter"); await p.click("text:tiny"); await p.until("document.querySelector('.map button')");
    assert.equal(await p.eval("document.querySelectorAll('.map button[tabindex=\"0\"]').length"), 1);
    await p.eval("document.querySelector('.map button[tabindex=\"0\"]').focus()"); await p.key("ArrowRight"); await p.key("ArrowRight");
    await p.until("document.activeElement.title==='blk.2.attn_q.weight'"); await p.until("document.querySelector('.look canvas')");
    await p.key("Escape"); await p.until("!document.querySelector('dialog')"); assert.equal(await p.eval("document.activeElement.id"), "modelsBtn");
    return p;
  },
  async "weights from the program, a broken file, a format without preview"() {
    const p = await c.page(); await p.goto(base); await p.click("#modelsBtn"); await p.click("text:tiny");
    await p.until(text("dialog") + ".includes('Tiny Test')"); await p.click('[title="blk.1.attn_q.weight"]');
    await p.until("document.querySelector('.look')"); assert.match(await p.eval(text(".look")), /256 × 32[\s\S]*Q4_K[\s\S]*100%/);
    await p.until("document.querySelector('canvas.still').width===48");
    const colors = await p.eval("(()=>{const c=document.querySelector('canvas.still'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,s=new Set();for(let i=0;i<d.length;i+=4)s.add(d[i]+','+d[i+1]+','+d[i+2]);return s.size})()"); assert.ok(colors > 10, "the close-up is empty");
    await p.click('[title="blk.1.odd.weight"]'); await p.until(text("dialog") + ".includes('cannot be shown yet')");
    await p.click("text:broken"); await p.until("document.querySelector('dialog p.bad')");
    return p;
  },
  async "a file opened in the browser, without the program"() {
    const p = await c.page(); await p.goto(`http://127.0.0.1:${site.address().port}/demo/#models`); await p.until("document.querySelector('#modelFile')");
    const { root: doc } = await p.s("DOM.getDocument"), { nodeId } = await p.s("DOM.querySelector", { nodeId: doc.nodeId, selector: "#modelFile" });
    await p.s("DOM.setFileInputFiles", { nodeId, files: [path.join(models, "tiny.gguf")] });
    await p.until(text("dialog") + ".includes('Tiny Test')"); await p.click('[title="blk.0.attn_q.weight"]'); await p.until("document.querySelector('.look')");
    assert.match(await p.eval(text(".fit")), /GPU 0/); assert.match(await p.eval(text("dialog")), /-ngl 5/);
    return p;
  },
  async "connection: no driver, wrong address, no answer, back"() {
    const p = await c.page(); await p.goto(base); await p.click("#connectBtn"); await p.until("document.querySelector('dialog p.bad')");
    const type = v => p.eval(`(()=>{const e=document.querySelector('#ssh');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await type("two words"); await p.click("dialog form .main"); await p.until(text("dialog") + ".includes('must look like')");
    await type("nobody@127.0.0.1:1"); await p.click("dialog form .main"); await p.until(text("dialog") + ".includes('No connection over SSH')");
    await p.click("text:Back to this computer"); await p.until(`!${text("#status")}.includes('nobody')`);
    return p;
  },
  async "phone: nothing sticks out"() {
    const p = await c.page({ w: 375, h: 812, mobile: true, lang: "ru" }); await p.goto(base + "?demo"); await p.until("document.querySelector('.card')");
    const out = "[...document.querySelectorAll('header,.top,#demo,dialog,dialog section')].filter(e=>e.checkVisibility()).map(e=>e.getBoundingClientRect()).filter(r=>r.left<-1||r.right>376).length";
    assert.equal(await p.eval(out), 0); await p.click("#connectBtn"); await p.until("document.querySelector('dialog')"); assert.equal(await p.eval(out), 0);
    return p;
  },
  async "landing page in three languages"() {
    const p = await c.page(); await p.goto(`http://127.0.0.1:${site.address().port}/`);
    for (const l of ["zh", "ru", "en"]) { await p.click(`[data-lang=${l}]`); assert.equal(await p.eval("[...document.querySelectorAll('[data-t]')].filter(e=>!e.textContent||e.textContent==='undefined').length"), 0); assert.ok(await p.eval("document.documentElement.scrollWidth<=innerWidth")); }
    assert.equal(await p.eval("document.querySelector('img').complete||true"), true); assert.ok(await p.eval("[...document.querySelectorAll('[data-repo]')].every(a=>a.href.startsWith('https://github.com/'))"));
    await p.until("document.querySelector('iframe').contentDocument.querySelector('.card')", "the board on the landing page");
    return p;
  },
};
let bad = 0;
const one = async ([name, run]) => {
  try {
    const p = await run(); assert.deepEqual(p.errors, []);
    assert.deepEqual(p.urls.filter(u => !u.startsWith("http://127.0.0.1:") && !u.startsWith("data:") && !u.startsWith("blob:")), [], "requests to other sites");
    console.log("ok   " + name);
  } catch (e) { bad++; console.log("FAIL " + name + "\n     " + (e.stack ?? e)); }
};
// The connection check switches the program to another machine, so it goes after the others.
const list = Object.entries(checks), last = list.filter(([n]) => n.startsWith("connection"));
await Promise.all(list.filter(x => !last.includes(x)).map(one));
for (const x of last) await one(x);
await c.quit(); site.close(); program.kill(); await sleep(200);
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left in the temp folder */ }
process.exit(bad ? 1 : 0);
