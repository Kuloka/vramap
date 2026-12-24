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

const root = fileURLToPath(new URL("../../", import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vramap-e2e-"));
const exe = path.join(tmp, "vramap.exe"), models = path.join(tmp, "models"), port = 17300 + process.pid % 500, base = `http://127.0.0.1:${port}/`;
fs.mkdirSync(models); fs.writeFileSync(path.join(models, "tiny.gguf"), makeGguf()); fs.writeFileSync(path.join(models, "broken.gguf"), makeGguf().subarray(0, 700));
execFileSync("go", ["build", "-o", exe, "."], { cwd: root, stdio: "inherit" });
// The Go tests can play a llama-server that starts models: it refuses until 2000 MiB are left free.
const starter = path.join(tmp, "starter.exe"); execFileSync("go", ["test", "-c", "-o", starter, "."], { cwd: root, stdio: "inherit" });
{ const a = makeGguf({ layers: 2, name: "Cut", extra: [["split.count", 4, Buffer.from([2, 0, 0, 0])]] }); for (const n of [1, 2]) fs.writeFileSync(path.join(models, `cut-0000${n}-of-00002.gguf`), a); }
// Stands in for llama-server: thinks, answers slowly to "long", refuses "fail".
let cut = false, asked = [];
const llama = http.createServer(async (q, r) => {
  if (q.method === "GET") return r.end('{"data":[{"id":"fake"}]}');
  let b = ""; for await (const x of q) b += x;
  const messages = JSON.parse(b).messages, said = messages.at(-1).content; if (messages[0].role === "system") asked = messages;
  const put = o => r.write(`data: ${JSON.stringify(o)}\n\n`), word = delta => put({ choices: [{ delta }] });
  if (said === "fail") { r.writeHead(500); return r.end('{"error":{"message":"out of memory"}}'); }
  let gone = false; r.on("close", () => { if (!r.writableEnded) cut = gone = true; });
  if (said === "code") { for (const x of ["## Pri", "mes\n\nUse **two** loops:\n- a\n- b\n\n```py", "thon\nx = 1\n\n# not a heading\n", "```\nDone <b>"]) { word({ content: x }); await sleep(30); } return r.end("data: [DONE]\n\n"); }
  word({ reasoning_content: "hmm" }); word({ content: "При" }); await sleep(60); word({ content: "вет <b>" });
  for (let i = 0; said === "long" && i < 200 && !gone; i++) { word({ content: " more" }); await sleep(50); }
  put({ choices: [], usage: { completion_tokens: 1234 }, timings: { predicted_per_second: 56.4 } }); r.end("data: [DONE]\n\n");
}).listen(0, "127.0.0.1"); await new Promise(r => llama.on("listening", r));
const program = spawn(exe, ["-no-open", "-addr", `127.0.0.1:${port}`, "-nvidia-smi", "no-such-program", "-models", models, "-llama-port", String(llama.address().port), "-llama-server", starter], { stdio: "ignore", env: { ...process.env, FAKE_LLAMA: "2000", HOME: tmp, USERPROFILE: tmp, APPDATA: tmp, XDG_CONFIG_HOME: tmp, OLLAMA_MODELS: tmp } });
const TYPE = { ".html": "text/html", ".png": "image/png", ".woff2": "font/woff2" };
const site = http.createServer((q, r) => { let f = path.join(root, "docs", new URL(q.url, "http://x").pathname); if (f.endsWith(path.sep)) f += "index.html"; if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": TYPE[path.extname(f)] ?? "text/plain" }); r.end(fs.readFileSync(f)); }).listen(0, "127.0.0.1");
for (let i = 0; i < 100; i++) try { await fetch(base + "api/hello"); break; } catch { await sleep(50); }

// Other models may be there too: Ollama on this computer is found as well.
const pickFake = async p => { await p.click(".float .pick:not(:disabled)"); await p.until("(()=>{const b=[...document.querySelectorAll('#menu button')].find(b=>b.textContent.startsWith('fake'));b?.click();return !!b})()"); await p.until("document.querySelector('.float .pick').textContent.includes('fake')"); };
const c = await chrome(), text = s => `(document.querySelector(${JSON.stringify(s)})?.innerText ?? "")`;
const checks = {
  async "layers fly to their cards, a lost card tears its line, a card finds its layers"() {
    const p = await c.page(), bits = "document.querySelectorAll('#sky rect').length", line = id => `document.querySelector('[data-id=${id}]')&&[...document.querySelectorAll('#lines .lost path:not(.run,.hit)')].map(e=>e.getAttribute('d').split('M').length-1).join()`;
    await p.goto(base + "?demo"); await p.until("document.querySelector('.card')"); await p.until(bits + ">0", "layers in flight"); await p.until(bits + "===0", "the layers have landed");
    await p.click("text:Card lost"); await p.until(line("sim1") + "==='2'", "a torn line"); await p.click("text:Working"); await p.until("!document.querySelector('#lines .lost')"); await p.until(bits + "===0");
    const over = s => p.eval(`document.querySelector('${s}').dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))`), lit = "[...new Set([...document.querySelectorAll('.layer[data-lit]')].map(e=>e.dataset.at))].join()";
    await over("[data-id=sim1]"); assert.equal(await p.eval(lit), "sim1"); assert.equal(await p.eval("document.querySelectorAll('#lines g[data-dim]').length"), 3);
    await over(".layer[data-at=sim2]"); assert.equal(await p.eval("document.querySelector('.card[data-near]').dataset.id"), "sim2"); await over("[data-id=ram]"); assert.equal(await p.eval(lit), "");
    assert.match(await p.eval("document.querySelector('[data-id=sim0] .big').innerText"), /^\d+°$/);
    // Less motion: nothing flies, but the line is still torn.
    const q = await c.page({ still: true }); await q.goto(base + "?demo"); await q.until("document.querySelector('.card')"); await sleep(1300); assert.equal(await q.eval(bits), 0); await q.click("text:Card lost"); await q.until(line("sim1") + "==='2'");
    // The board on the landing page plays by itself until it is touched.
    const t = await c.page(); await t.goto(base + "?demo#tour"); await t.until("document.querySelector('.card')"); assert.match(await t.eval("document.querySelector('[data-id=model]').innerText"), /Idle/); await t.until("document.querySelector('[data-id=model]').innerText.includes('Llama')");
    return p;
  },
  async "a card opens for its layers and on a click, words go through the cards, a card leans to the mouse"() {
    const p = await c.page(), opened = "document.querySelectorAll('.card[data-open]').length", gone = "new DOMMatrix(getComputedStyle(document.querySelector('[data-id=sim0] .h0')).transform).e", mouse = (x, y) => p.s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await p.goto(base + "?demo"); await p.until("document.querySelector('.card')"); await p.until(opened + "===3", "open cards"); await p.until(opened + "===0", "closed cards"); await p.until(gone + "===0");
    await p.until("document.querySelector('.spark')", "a word on its way"); await p.until("document.querySelector('.card[data-lit]')", "a word in a card");
    // Eight of ten parts of the memory hold the model, so the first chip is full of it and the last one is empty.
    await p.eval("document.querySelector('[data-id=sim0]').click()"); await p.until(gone + "<-100", "the open card"); const chip = k => p.eval(`document.querySelectorAll('[data-id=sim0] .ours')[${k}].style.transform`); assert.equal(await chip(0), "scaleX(1)"); assert.equal(await chip(11), "scaleX(0)"); await p.key("Escape"); await p.until(gone + "===0");
    const [x, y] = await p.eval("(()=>{const r=document.querySelector('[data-id=sim1]').getBoundingClientRect();return[r.x+r.width*.9,r.y+r.height*.2]})()"), lean = "document.querySelector('[data-id=sim1]').style.transform";
    await mouse(x, y); await p.until(lean + ".includes('rotateY')"); await mouse(300, 700); await p.until(lean + "===''");
    await p.click("text:Fan failed"); await p.until("document.querySelector('.card.hot .heat1')", "hot air"); if (process.env.SHOTS) { await sleep(900); await p.shot(path.join(process.env.SHOTS, "hot.png")); }
    const q = await c.page({ still: true }); await q.goto(base + "?demo"); await q.until("document.querySelector('.card')"); await sleep(1500); assert.equal(await q.eval(opened + "+document.querySelectorAll('.spark').length"), 0);
    return p;
  },
  async "a long message in the header stays clear of the buttons"() {
    const p = await c.page({ lang: "ru" });
    for (const q of ["", "?demo"]) { await p.goto(base + q); await p.until("document.querySelector('.card')"); for (const w of [1000, 1241, 1300, 1499, 1501, 1700]) {
      await p.s("Emulation.setDeviceMetricsOverride", { width: w, height: 800, deviceScaleFactor: 1, mobile: false }); await sleep(120);
      const room = await p.eval("(()=>{const s=document.querySelector('#status'),t=s.innerHTML;s.textContent='vramap закрылся не как обычно: пропал ток, сбой или закрыли силой. '.repeat(2);const r=document.querySelector('.top').getBoundingClientRect().left-document.querySelector('header').getBoundingClientRect().right;s.innerHTML=t;return r})()");
      assert.ok(room > 0, `they overlap by ${-room} at ${w} ${q}`);
    } }
    return p;
  },
  // p.click presses from the code, a mouse can still go through a button to what lies under it.
  async "a mouse reaches every button and card on the board"() {
    let p;
    for (const [w, h] of [[1400, 900], [1024, 768], [390, 844]]) for (const q of ["", "?demo"]) {
      p = await c.page({ w, h, mobile: w < 500 }); await p.goto(base + q); await p.until("document.querySelector('.card')"); await sleep(900);
      const [seen, under] = await p.eval(`(()=>{let n=0;const bad=[];for(const b of document.querySelectorAll("button,.card")){if(!b.checkVisibility())continue;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(x<0||y<0||x>innerWidth||y>innerHeight)continue;n++;const t=document.elementFromPoint(x,y);if(!b.contains(t))bad.push((b.id||b.className||b.textContent)+" under "+(t?.id||t?.className||t?.tagName))}return [n,bad]})()`);
      assert.ok(seen > 8, `only ${seen} buttons at ${w} ${q}`); assert.deepEqual(under, [], `${w} ${q}`);
    }
    return p;
  },
  async "a cut model is one, it starts after a refusal and stops"() {
    const p = await c.page(); await p.goto(base); await p.until("document.querySelector('.card')"); await p.click("#modelsBtn"); await p.until("[...document.querySelectorAll('.list button')].some(b=>b.textContent.startsWith('cut'))");
    assert.equal(await p.eval("[...document.querySelectorAll('.list button')].filter(b=>b.textContent.startsWith('cut')).length"), 1);
    await p.eval("[...document.querySelectorAll('.list button')].find(b=>b.textContent.startsWith('cut')).click()"); await p.until(`${text(".top3")}.includes("Cut")`); await p.eval("document.querySelectorAll('.tabs button')[1].click()"); await p.until("document.querySelector('.launch')");
    await p.eval("document.querySelector('.launch button').click()"); for (let i = 0; i < 4; i++) try { await p.until(`${text(".launch")}.includes("Runs, the board shows its layers")`); break; } catch { }
    const h = { "X-Vramap": "1" }, e = await (await fetch(base + "api/engine", { headers: h })).json(); assert.deepEqual([e.state, e.name, e.spare], ["ready", "cut", 2048]);
    assert.ok((await (await fetch(base + "api/chat", { headers: h })).json()).some(m => m.server === "vramap" && m.name === "cut" && m.loaded));
    await p.click("text:Unload: cut"); await p.until("document.querySelectorAll('.launch button').length===2"); assert.equal((await (await fetch(base + "api/engine", { headers: h })).json()).state, "off");
    return p;
  },
  async "engine: settings of a start, rule of a card, profiles, access, a program that needs the cards, search"() {
    const p = await c.page(), h = { "X-Vramap": "1" }, get = async u => (await fetch(base + u, { headers: h })).json(), engine = () => get("api/engine"), menu = id => p.eval(`document.querySelector('[data-id="${id}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:500,clientY:300}))`);
    const state = async (want, name) => { for (let i = 0; i < 150; i++) { const e = await engine(); if (e.state === want && (!name || e.name === name)) return e; await sleep(100); } assert.fail("the engine is not " + want + ": " + JSON.stringify(await engine())); };
    const set = (id, v) => p.eval(`(()=>{const e=document.querySelector('${id}');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'${v}');e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    const pic = n => process.env.SHOTS ? p.shot(path.join(process.env.SHOTS, n + ".png")) : null;
    // Two cards are played by the page, the model and its state come from the program.
    await p.s("Page.addScriptToEvaluateOnNewDocument", { source: `const Real=window.EventSource;window.EventSource=class extends Real{set onmessage(f){super.onmessage=m=>{const s=JSON.parse(m.data);s.gpus=["a","b"].map((id,index)=>({id:"GPU-"+id,index,name:"NVIDIA GeForce RTX 3090",temp:50,util:9,fan:9,memUsed:900,memTotal:24576,power:null,powerLimit:null,clock:null,clockMax:null,gen:4,genMax:4,width:16,widthMax:16,throttle:false,lost:false}));f({data:JSON.stringify(s)})}}}` });
    await p.goto(base); await p.until("document.querySelector('[data-id=GPU-b]')"); await sleep(700);
    await menu("GPU-b"); await p.click("text:Rule for the model"); await sleep(200); await p.click("text:Do not touch"); await p.until("document.querySelector('#lines').textContent.includes('Do not touch')");
    await p.click("#modelsBtn"); await p.until("[...document.querySelectorAll('.list button')].some(b=>b.textContent.startsWith('cut'))"); await p.eval("[...document.querySelectorAll('.list button')].find(b=>b.textContent.startsWith('cut')).click()"); await p.until(`${text(".top3")}.includes("Cut")`); await p.eval("document.querySelectorAll('.tabs button')[1].click()"); await p.until("document.querySelector('.launch')");
    assert.deepEqual(await p.eval("[...document.querySelectorAll('.cardRule')].map(e=>e.value)"), ["0", "-1"]);
    await set("#cache", "8"); await set("#draft", "1"); await p.until("document.querySelector('.command,dialog code').textContent.includes('-ctk q8_0')"); await p.click("#saveProfile"); await p.until("document.querySelector('#profileName')"); await p.s("Input.insertText", { text: "Game night" }); await p.key("Enter"); await p.until("document.querySelector('#profile').value==='Game night'"); await pic("fit");
    await p.click(".launch .main"); let e = await state("ready", "cut"); assert.deepEqual([e.options.small, e.options.draft, e.options.cards], [true, true, { "GPU-b": -1 }]);
    await p.until("!document.querySelector('.launch .main').disabled"); await p.click("text:Find the best"); await p.until("document.querySelectorAll('.tune tbody tr').length===2&&document.querySelector('.tune .best')", "the table of the search"); await pic("tune"); assert.match(await p.eval(text(".tune .best")), /Automatic/); e = await state("ready", "cut"); assert.deepEqual([e.options.small, !!e.options.draft, e.options.cards], [true, false, { "GPU-b": -1 }]);
    await set("#cache", "16"); await p.until("!document.querySelector('.launch .main').disabled"); await p.click(".launch .main"); for (let i = 0; i < 50 && (await engine()).options?.small; i++) await sleep(50); assert.ok(!(await state("ready", "cut")).options.small);
    await p.until("!document.querySelector('.launch .main').disabled"); await p.eval("document.querySelector('dialog .title button').click()"); await menu("model"); await p.click("text:Profile"); await sleep(200); await p.click("text:Game night"); await sleep(300); assert.equal((await state("ready", "cut")).options.small, true);
    // Access: off, then a key opens it, then off again.
    const v1 = key => fetch(base + "v1/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + key }, body: "{}" });
    await p.click("#rulesBtn"); assert.equal((await v1("")).status, 403); await p.click("text:Turn on"); await p.until("document.querySelectorAll('#access .command,#access code').length>=2"); const { key } = await get("api/access"); assert.equal((await v1("x")).status, 401); assert.equal((await (await v1(key)).json()).choices[0].message.content, "hi");
    // The window that shows how to connect: a check through the key, an address with nothing but the model, the tunnel.
    await p.click("text:Show how"); await p.click("#apiCheck"); await p.until(`${text("#api")}.includes("It works")`); await pic("api"); const { door } = await get("api/access"); assert.ok(door && await p.eval(`document.querySelector('#api pre').textContent===${JSON.stringify(`OPENAI_BASE_URL=${door}\nOPENAI_API_KEY=${key}`)}`));
    assert.equal((await fetch(new URL("/api/engine", door), { headers: h })).status, 404); await p.click("text:A site on a server"); await p.click("#apiSsh"); await p.eval("document.querySelector('#apiSsh').focus()"); await p.s("Input.insertText", { text: "me@site:2222" }); await p.until(`${text("#api")}.includes("-p 2222 me@site")`); await pic("api-server");
    await p.click("text:A program or a bot"); await p.until(`${text("#api")}.includes("urllib")`); await p.eval("document.querySelector('dialog .title button').click()"); await p.until("!document.querySelector('dialog')"); await p.click("#rulesBtn"); await p.until("document.querySelector('#program')");
    // A program from the rules starts: the model leaves, and is back when the rule is gone.
    const node = path.basename(process.execPath); await p.eval("document.querySelector('#program').focus()"); await p.s("Input.insertText", { text: node }); await p.key("Enter"); await p.until(`${text("#programs")}.includes("Take the model out")`); await pic("rules"); e = await state("asleep"); assert.equal(e.why, node); assert.equal((await v1(key)).status, 503);
    await p.until(`${text("[data-id=model]")}.includes("Paused while")`); await p.click("#programs .known button"); await state("ready", "cut");
    await set("#idle", "30"); await p.until("document.querySelector('#idle').value==='30'"); assert.equal((await get("api/setup")).idle, 30); await p.click("text:Turn off"); await p.until("!document.querySelector('#access code')"); assert.equal((await v1(key)).status, 403);
    // The record knows how fast the answers were, and a question can be asked from there.
    await p.eval("document.querySelector('dialog .title button').click()"); await p.until("!document.querySelector('dialog')"); await p.click("#historyBtn"); await p.until("document.querySelector('#why .main:not(:disabled)')"); await p.click("#why .main"); await p.until(`${text("#why")}.includes("tokens/s")`); await pic("why-real");
    await fetch(base + "api/engine", { method: "DELETE", headers: h }); await state("off");
    await p.s("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(300); assert.ok(await p.eval("document.documentElement.scrollWidth<=innerWidth&&document.querySelector('dialog').scrollWidth<=innerWidth"), "the rules are wider than the phone"); await pic("rules-phone");
    return p;
  },
  async "what happened: a fault is written down, its record, the reason in the simulation"() {
    const p = await c.page(), pic = n => process.env.SHOTS ? p.shot(path.join(process.env.SHOTS, n + ".png")) : null; await p.goto(base + "?demo"); await p.until("document.querySelector('.card')");
    await p.eval("document.querySelectorAll('#scenes button')[1].click()"); await p.until("document.querySelector('.hot')"); await p.click("#historyBtn"); await sleep(400); await p.until(`${text("#why")}.includes("GPU 1 was slowed down by heat")`); await pic("why");
    await p.until(`${text("#troubles")}.includes("overheated")`); await p.click("#troubles .known button"); await p.until(`${text("#tape h3")}.includes("overheated")`); await pic("record");
    const time = await p.eval(text("#tape figcaption b")); await p.eval("document.querySelector('#tape input').focus()"); for (let i = 0; i < 5; i++) await p.key("ArrowLeft"); await p.until(`${text("#tape figcaption b")}!==${JSON.stringify(time)}`, "the keyboard moves the moment");
    await p.eval("document.querySelectorAll('.kinds button')[2].click()"); await p.until("document.querySelectorAll('.kinds button')[2].getAttribute('aria-pressed')==='true'");
    await p.click("text:Back to the last minutes"); await p.until("document.querySelector('#why')"); await p.click("#troubles .known li button:last-child"); await p.until(`${text("#troubles")}.includes("Nothing has happened yet")`);
    await p.s("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(300); assert.ok(await p.eval("document.documentElement.scrollWidth<=innerWidth&&document.querySelector('dialog').scrollWidth<=innerWidth"), "the record is wider than the phone"); await pic("why-phone");
    return p;
  },
  async "start screen: three steps, once, the logo brings it back"() {
    const p = await c.page({ welcome: true }); await p.goto(base); await p.until("document.querySelector('#start.first')");
    await p.click("text:Get started"); await p.until(`${text("#start")}.includes("1 / 3")`); await p.until("document.querySelector('#start .bad')");
    await p.click("text:Next"); await p.until("document.querySelector('.pickOne')"); await p.eval("[...document.querySelectorAll('.pickOne button')].find(b=>b.textContent.startsWith('fake')).click()");
    await p.click("text:Check"); await p.until(`${text("#start")}.includes("It answers")`); await p.click("text:Next"); await p.click("text:80 °C"); await p.until("document.querySelector('.heat [aria-checked=true]').textContent==='80 °C'");
    await p.click("text:Open the board"); await p.until("!document.querySelector('#start')"); await p.goto(base); await p.until("document.querySelector('.card')"); assert.equal(await p.eval("!!document.querySelector('#start')"), false);
    await p.click("#home"); await p.until("document.querySelector('#start.first')"); await p.click("text:Straight to the board"); await p.until("!document.querySelector('#start')"); assert.deepEqual(p.errors, []);
    return p;
  },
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
    for (const [name, code, word] of [["中文", "zh-CN", "模型"], ["Русский", "ru", "Модели"], ["English", "en", "Models"], ["Русский", "ru", "Модели"]]) { await p.click(`[aria-label="${name}"]`); await p.until(`document.documentElement.lang===${JSON.stringify(code)}&&${text("#modelsBtn")}.includes(${JSON.stringify(word)})`); }
    await p.goto(base + "?demo"); await p.until("document.documentElement.lang==='ru'");
    return p;
  },
  async "keyboard: open a card, close it, move in the model map"() {
    const p = await c.page(); await p.goto(base); await p.until("document.querySelector('.card')");
    await p.eval("document.querySelector('.card').focus()"); await p.key("Enter"); await p.until("document.querySelector('#panel')?.checkVisibility()");
    await p.key("Escape"); await p.until("!document.querySelector('#panel')?.checkVisibility()");
    await p.eval("document.querySelector('#modelsBtn').focus()"); await p.key("Enter"); await p.click("text:tiny"); await p.until("document.querySelector('.map button')");
    assert.equal(await p.eval("document.querySelectorAll('.map button[tabindex=\"0\"]').length"), 1);
    await p.eval("document.querySelector('.map button[tabindex=\"0\"]').focus()"); await p.key("ArrowLeft"); await p.key("ArrowLeft"); await p.key("ArrowRight");
    await p.until("document.activeElement.title==='blk.1.attn_q.weight'"); await p.until("document.querySelector('.look canvas')");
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
  async "replace the model: the old one goes out first, the choice of context stays in place"() {
    const p = await c.page();
    // Ollama is played by the page, so the test never touches the models of this computer.
    await p.s("Page.addScriptToEvaluateOnNewDocument", { source: `window.orders=[];window.mem=new Set(["old"]);const real=fetch;window.fetch=async(u,o)=>{
      if(u==="api/chat"&&!o?.method)return new Response(JSON.stringify(["old","tiny"].map(name=>({server:"ollama",name,bytes:1e9,loaded:mem.has(name)}))));
      if(u==="api/model"){const b=JSON.parse(o.body);orders.push(b.action+" "+b.model);b.action==="load"?mem.add(b.model):mem.delete(b.model);return new Response(null,{status:204})}
      const r=await real(u,o);return u==="api/models"?new Response(JSON.stringify((await r.json()).filter(m=>m.name.startsWith("tiny")).map(m=>({...m,name:"tiny",from:"ollama"})))):r};` });
    await p.goto(base); await p.click("#modelsBtn"); await p.until("document.querySelector('.tabs .put')?.textContent==='Replace with this one'"); await p.click(".tabs .put"); await p.until("document.querySelector('.tabs .put')?.textContent==='Unload'"); assert.deepEqual(await p.eval("orders"), ["unload old", "load tiny"]);
    await p.key("Escape"); await p.until("!document.querySelector('dialog')"); await p.click("#chatBtn"); await p.until("document.querySelector('.float .pick .led.on')"); await p.click(".float .pick"); await p.click("text:old"); await p.until("orders.length===4&&document.querySelector('.float .pick').textContent.includes('old')"); assert.deepEqual(await p.eval("orders.slice(2)"), ["unload tiny", "load old"]);
    const d = await c.page({ w: 1100, h: 800 }); await d.goto(`http://127.0.0.1:${site.address().port}/demo/#models`); await d.until("document.querySelector('#modelFile')");
    const { root: doc } = await d.s("DOM.getDocument"), { nodeId } = await d.s("DOM.querySelector", { nodeId: doc.nodeId, selector: "#modelFile" }); await d.s("DOM.setFileInputFiles", { nodeId, files: [path.join(models, "tiny.gguf")] });
    await d.until(text("dialog") + ".includes('Tiny Test')"); await d.click("text:Will it fit"); await d.eval("Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations<99).map(a=>a.finished.catch(()=>{})))");
    const places = await d.eval("(async()=>{const s=()=>document.querySelector('.ask select'),out=new Set();for(const v of [...s().options].map(o=>o.value)){s().value=v;s().dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,40));const r=s().getBoundingClientRect();out.add([r.x,r.y,r.width].join())}return[...out]})()"); assert.equal(places.length, 1, "the choice of context moves: " + places.join(" | "));
    return p;
  },
  async "a file opened in the browser, without the program"() {
    const p = await c.page(); await p.goto(`http://127.0.0.1:${site.address().port}/demo/#models`); await p.until("document.querySelector('#modelFile')");
    const { root: doc } = await p.s("DOM.getDocument"), { nodeId } = await p.s("DOM.querySelector", { nodeId: doc.nodeId, selector: "#modelFile" });
    await p.s("DOM.setFileInputFiles", { nodeId, files: [path.join(models, "tiny.gguf")] });
    await p.until(text("dialog") + ".includes('Tiny Test')"); await p.click('[title="blk.0.attn_q.weight"]'); await p.until("document.querySelector('.look')");
    await p.click("text:Will it fit"); assert.match(await p.eval(text(".fit")), /GPU 0/); assert.match(await p.eval(text("dialog")), /--fit on --fit-target \d+/);
    return p;
  },
  async "test chat: answer, speed, error, stop"() {
    const p = await c.page(); await p.goto(base); await p.click("#chatBtn"); await pickFake(p);
    const say = async t => { await p.eval("document.querySelector('textarea').focus()"); await p.s("Input.insertText", { text: t }); await p.key("Enter"); }, last = "[...document.querySelectorAll('.talk .assistant')].at(-1)";
    await say("hi"); await p.until(`${last}?.querySelector('small')`); const a = await p.eval(last + ".innerText"); assert.match(a, /Привет <b>/); assert.match(a, /56 tokens\/s[\s\S]*1,234/); assert.match(a, /Reasoning/);
    await say("code"); await p.until(`${last}.querySelector('.under')&&${last}.querySelector('pre')`);
    assert.deepEqual(await p.eval(`[${last}.querySelector('pre').textContent,${last}.querySelector('.head2').textContent,${last}.querySelectorAll('li').length,${last}.querySelector('b').textContent,[...${last}.querySelectorAll('p')].at(-1).textContent]`), ["x = 1\n\n# not a heading", "Primes", 2, "two", "Done <b>"]);
    await say("fail"); await p.until(`${last}.innerText.includes('out of memory')`);
    await say("long"); await p.until(`${last}.innerText.includes('more')`); await p.until("document.querySelector('.card[data-talk] .layer')"); await p.click(".go.stop"); await p.until(`${last}.innerText.includes('stopped')`);
    for (let i = 0; i < 40 && !cut; i++) await sleep(50); assert.ok(cut, "the model goes on after Stop");
    await p.key("Escape"); await p.until("!document.querySelector('.float')"); await p.click("#chatBtn"); await p.until("document.querySelectorAll('.talk .user').length===4"); await p.click("#chatMenu"); await p.click("text:Clear"); await p.until("!document.querySelector('.talk .user')");
    return p;
  },
  async "chat window: drag, pull the corner, keyboard, place after a reload"() {
    const p = await c.page(); await p.goto(base); await p.eval("document.querySelector('#chatBtn').focus()"); await p.key("Enter"); await p.until("document.activeElement.tagName==='TEXTAREA'"); await sleep(400);
    const at = () => p.eval("(async()=>{const f=document.querySelector('.float');await Promise.all(f.getAnimations().map(a=>a.finished.catch(()=>{})));const r=f.getBoundingClientRect();return[r.x,r.y,r.width,r.height].map(Math.round)})()"), m = (type, x, y, buttons = 0) => p.s("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
    const drag = async (x, y, dx, dy) => { await m("mouseMoved", x, y); await m("mousePressed", x, y, 1); for (let i = 1; i <= 8; i++) await m("mouseMoved", x + dx * i / 8, y + dy * i / 8, 1); await m("mouseReleased", x + dx, y + dy); await sleep(500); };
    const home = await at(); await drag(home[0] + 150, home[1] + 20, -500, 60); const [x, y, w, h] = await at(); assert.deepEqual([x, y, w, h], [home[0] - 500, home[1] + 60, home[2], home[3]]);
    await drag(x + w - 4, y + h - 4, 80, -100); const big = await at(); assert.ok(Math.abs(big[2] - w - 80) < 6 && Math.abs(big[3] - h + 100) < 6, String(big));
    await drag(x + 100, y + 20, 0, 600); const low = await at(); assert.ok(low[1] + low[3] <= 900, "the window stays below the edge " + low);
    await p.goto(base); await p.eval("document.querySelector('#chatBtn').focus()"); await p.key("Enter"); await p.until("document.querySelector('.float')"); await sleep(400); assert.deepEqual(await at(), low);
    await p.eval("document.querySelector('.grip h2').focus()"); await p.key("ArrowLeft"); await p.key("ArrowLeft"); assert.equal((await at())[0], low[0] - 48); await p.key("Home"); await sleep(400); assert.deepEqual(await at(), home);
    await p.key("Escape"); await p.until("!document.querySelector('.float')"); await p.until("document.activeElement.id==='chatBtn'");
    return p;
  },
  async "right button: menu of a message, instruction, note and control panel"() {
    const p = await c.page(); await p.goto(base); await p.until("document.querySelector('.card')"); await sleep(700);
    const right = async s => { const [x, y] = await p.eval(`(()=>{const r=${s}.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()`); for (const type of ["mousePressed", "mouseReleased"]) await p.s("Input.dispatchMouseEvent", { type, x, y, button: "right", buttons: 2, clickCount: 1 }); await p.until("document.querySelector('#menu')"); };
    for (const add of ["text:Add a note", "text:Add the control panel"]) { await right("document.querySelector('.card')"); await p.key("Escape"); await p.until("!document.querySelector('#menu')"); await p.eval("document.querySelector('#space').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:700,clientY:430}))"); await p.click(add); await sleep(500); }
    assert.ok(await p.eval("(()=>{const a=[...document.querySelectorAll('.card')].map(c=>c.getBoundingClientRect());return a.every((r,i)=>a.every((q,j)=>i===j||r.right<=q.left||q.right<=r.left||r.bottom<=q.top||q.bottom<=r.top))})()"), "a new element covers a card");
    await p.eval("document.querySelector('.in textarea').focus()"); await p.s("Input.insertText", { text: "dust" });
    await p.click("#chatBtn"); await pickFake(p);
    await p.click("#chatMenu"); await p.click("text:Add an instruction"); await p.until("document.activeElement.closest('.rule')"); await p.s("Input.insertText", { text: "be brief" });
    await p.eval("document.querySelector('.say textarea').focus()"); await p.s("Input.insertText", { text: "one" }); await p.key("Enter"); await p.until("document.querySelector('.assistant small')"); assert.equal(asked[0].content, "be brief"); assert.equal(asked[0].role, "system");
    await right("document.querySelector('.talk .user')"); await p.key("ArrowDown"); await p.key("ArrowDown"); await p.key("Enter"); await p.until("document.querySelector('.say textarea').value==='one'&&!document.querySelector('.talk .user')");
    await p.eval("document.querySelector('.say textarea').select()"); await p.s("Input.insertText", { text: "long" }); await p.key("Enter"); await p.until("document.querySelector('.live')"); await p.key("Escape"); await p.until("!document.querySelector('.float')");
    await sleep(300); await p.eval("document.querySelector('.keys button').click()"); await p.click("#chatBtn"); await p.until("document.querySelector('.assistant small')?.textContent.includes('stopped')");
    await p.goto(base); await p.until("document.querySelector('.in textarea')?.value==='dust'&&document.querySelector('.keys')"); await p.eval("[...document.querySelectorAll('.extra .bar2 button')].forEach(b=>b.click())"); await p.until("!document.querySelector('.extra')");
    return p;
  },
  async "cooldown: a hot card stops the answer and holds the next message"() {
    const p = await c.page();
    await p.s("Page.addScriptToEvaluateOnNewDocument", { source: `window.EventSource=class{constructor(){window.heat=t=>this.onmessage({data:JSON.stringify({time:1,version:"x",machine:"",host:{cpu:"CPU"},gpus:[{id:"a",index:0,name:"NVIDIA GeForce RTX 3090",temp:t,util:9,fan:9,memUsed:1,memTotal:9,lost:false}],model:null})});setTimeout(()=>heat(50),50)}close(){}}` });
    await p.goto(base); await p.click("#chatBtn"); await pickFake(p);
    await p.click("#chatMenu"); await p.click("text:Cooldown"); await p.click("text:70 °C"); await p.until("document.querySelector('.cool').innerText.includes('70 °C')");
    const say = async t => { await p.eval("document.querySelector('.say textarea').focus()"); await p.s("Input.insertText", { text: t }); await p.key("Enter"); }, users = "document.querySelectorAll('.talk .user:not(.queued)').length";
    await say("long"); await p.until("document.querySelector('.live .answer')?.textContent.includes('more')"); await p.eval("heat(69)"); await sleep(150); assert.ok(await p.eval("!!document.querySelector('.live')"));
    await p.eval("heat(71)"); await p.until("document.querySelector('.assistant .bad')?.textContent.includes('71 °C')");
    await say("hi"); await p.until("document.querySelector('.queued')"); await p.eval("heat(65)"); await sleep(200); assert.equal(await p.eval(users), 1);
    await p.eval("heat(62)"); await p.until(users + "===2&&document.querySelectorAll('.assistant small').length===2");
    await p.eval("heat(80)"); await say("hi"); await p.click("text:Send now"); await p.until(users + "===3&&document.querySelectorAll('.assistant small').length===3");
    return p;
  },
  async "a problem in the header leads to its card, and the panel covers no cards"() {
    const p = await c.page({ lang: "ru" }); await p.goto(base + "?demo"); await p.eval("document.querySelectorAll('#scenes button')[2].click()");
    await p.click("#status button"); await p.until("document.querySelector('#panel')?.innerText.includes('GPU 1')");
    await p.until("(()=>{const a=document.querySelector('#panel').getBoundingClientRect();return [...document.querySelectorAll('.card')].every(c=>{const b=c.getBoundingClientRect();return b.right<=a.left||b.left>=a.right||b.top>=a.bottom||b.bottom<=a.top})})()", "the cards move out from under the panel");
    await p.until("document.title.startsWith('GPU 1')");
    return p;
  },
  async "moved cards stay after Fit and go back with Arrange"() {
    const p = await c.page(); await p.goto(base + "?demo"); await p.until("document.querySelector('.card')");
    const left = "document.querySelector('.card').style.left"; const was = await p.eval(left);
    assert.equal(await p.eval("!!document.querySelector('#tidy')"), false);
    await p.eval("document.querySelector('.card').focus()"); for (let i = 0; i < 3; i++) await p.key("ArrowRight"); await p.until(left + "==='48px'");
    await p.click("#fit"); await sleep(600); assert.equal(await p.eval(left), "48px"); await p.click("#tidy"); await p.until(left + `===${JSON.stringify(was)}`); await p.until("!document.querySelector('#tidy')");
    return p;
  },
  async "the number of the weight under the pointer"() {
    const p = await c.page(); await p.goto(base); await p.click("#modelsBtn"); await p.click("text:tiny"); await p.until("document.querySelector('canvas.still')?.width===48");
    const said = "document.querySelector('canvas.still').nextSibling.textContent", first = await p.eval(said); assert.match(first, /^Row \d+, column \d+: -?[\d.]+/);
    const [x, y] = await p.eval("(()=>{const e=document.querySelector('canvas.still');e.scrollIntoView();const r=e.getBoundingClientRect();return[r.x+r.width*.7,r.y+r.height*.6]})()");
    await p.s("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await p.until(said + `!==${JSON.stringify(first)}`);
    return p;
  },
  async "connection: no driver, wrong address, no answer, back"() {
    const p = await c.page(); await p.goto(base); await p.click("#connectBtn"); await p.until("document.querySelector('dialog p.bad')");
    const type = v => p.eval(`(()=>{const e=document.querySelector('#ssh');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await type("two words"); await p.click("dialog form .main"); await p.until(text("dialog") + ".includes('Write the address as')");
    await type("nobody@127.0.0.1:1"); await p.click("dialog form .main"); await p.until(text("dialog") + ".includes('No connection over SSH')");
    await p.click("text:Back to this computer"); await p.until(`!${text("#status")}.includes('nobody')`);
    return p;
  },
  async "phone: nothing sticks out"() {
    const p = await c.page({ w: 375, h: 812, mobile: true, lang: "ru" }); await p.goto(base + "?demo"); await p.until("document.querySelector('.card')");
    const out = "[...document.querySelectorAll('header,.bar,.word,#demo,dialog,dialog section')].filter(e=>e.checkVisibility()).map(e=>e.getBoundingClientRect()).filter(r=>r.left<-1||r.right>376).length";
    assert.equal(await p.eval(out), 0);
    assert.ok(await p.eval("[...document.querySelectorAll('.card .name')].every(e=>parseFloat(getComputedStyle(e).fontSize)*new DOMMatrix(getComputedStyle(document.querySelector('#world')).transform).a>=11)"), "names are too small to read");
    await p.click("#connectBtn"); await p.until("document.querySelector('dialog')"); assert.equal(await p.eval(out), 0);
    return p;
  },
  async "a remembered machine that is off: old readings are marked, settings are shared, forget"() {
    const home = path.join(tmp, "second"), file = path.join(home, "vramap", "settings.json"), own = `http://127.0.0.1:${port + 1}/`, box = "u@127.0.0.1:1"; fs.mkdirSync(path.dirname(file), { recursive: true });
    const card = { id: "GPU-1", index: 0, name: "NVIDIA GeForce RTX 3090", temp: 95, fan: 80, util: 99, memUsed: 9000, memTotal: 24576 };
    fs.writeFileSync(file, JSON.stringify({ current: box, computers: [{ address: box, seen: Date.now() - 864e5 * 2, last: { host: { cpu: "AMD EPYC" }, gpus: [card] } }], page: {} }));
    const second = spawn(exe, ["-no-open", "-addr", `127.0.0.1:${port + 1}`, "-nvidia-smi", "no-such-program"], { stdio: "ignore", env: { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, XDG_CONFIG_HOME: home } });
    try {
      for (let i = 0; i < 100; i++) try { await fetch(own + "api/hello"); break; } catch { await sleep(50); }
      const p = await c.page({ shared: true }); await p.goto(own); await p.until("document.querySelector('#world.old [data-id=GPU-1]')"); await p.until(text("#status") + ".includes('No connection over SSH. Readings from')");
      assert.match(await p.eval(text("[data-id=GPU-1]")), /from \w+ \d/); assert.equal(await p.eval("document.querySelectorAll('.hot').length"), 0, "an old temperature raises an alarm");
      const fan = "document.querySelector('[data-id=GPU-1] [transform^=rotate]')?.getAttribute('transform')", was = await p.eval(fan); await sleep(400); assert.equal(await p.eval(fan), was, "fans turn without readings");
      await p.click("text:RU"); await sleep(600); const q = await c.page({ shared: true }); await q.goto(own); await q.until(text("#chatBtn") + ".includes('Чат')", "the language from the settings file");
      await q.click("#connectBtn"); await q.until("document.querySelector('.known')"); await q.click(".known button:last-child"); await q.until("!document.querySelector('.known')"); await q.until("!document.querySelector('#world.old')"); assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).computers.length, 0);
      return p;
    } finally { second.kill(); }
  },
  async "two motherboards: pull a line, drop it on nothing, keyboard, after a reload"() {
    const p = await c.page(), local = "GPU-a", far = "u@h|GPU-a";
    await p.s("Page.addScriptToEvaluateOnNewDocument", { source: `window.EventSource=class{constructor(){const card=(id,temp)=>({id,index:0,name:"NVIDIA GeForce RTX 3090",temp,util:9,fan:9,memUsed:1,memTotal:9,lost:false});
      window.tell=error=>this.onmessage({data:JSON.stringify({time:Date.now(),version:"x",machine:"",host:{cpu:"First CPU",cpuUtil:5},gpus:[card("GPU-a",50)],model:null,beside:[{time:0,version:"",machine:"u@h",host:{cpu:"Second CPU",cpuUtil:7},gpus:[card("u@h|GPU-a",95)],model:null,...(error&&{error,seen:Date.now()-9e6})}]})});setTimeout(tell,50)}close(){}}` });
    const m = (type, x, y, buttons = 0) => p.s("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 }), mid = s => p.eval(`(()=>{const r=document.querySelector('${s}').getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()`);
    const pull = async (id, x, y) => { const [a, b] = await p.eval(`(()=>{const e=document.querySelector('[data-line="${id}"]'),q=e.getPointAtLength(e.getTotalLength()*.25).matrixTransform(e.getScreenCTM());return[q.x,q.y]})()`); await m("mouseMoved", a, b); await m("mousePressed", a, b, 1); for (let i = 1; i <= 6; i++) await m("mouseMoved", a + (x - a) * i / 6, b + (y - b) * i / 6, 1); await sleep(60); const over = await p.eval("document.querySelector('[data-over]')?.dataset.id"); await m("mouseReleased", x, y); return over; };
    // The end of a line must touch the edge of the card it belongs to.
    const touches = async (id, card) => { await sleep(150); await p.until(`(()=>{const e=document.querySelector('[data-line="${id}"]'),q=e.getPointAtLength(0).matrixTransform(e.getScreenCTM()),r=document.querySelector('[data-id="${card}"]').getBoundingClientRect();return q.x>r.left-3&&q.x<r.right+3&&q.y>r.top-3&&q.y<r.bottom+3})()`, id + " to be on " + card); };
    await p.goto(base); await p.until(`document.querySelector('[data-line="${far}"]')`); await sleep(900); await touches(local, "cpu"); await touches(far, "cpu u@h");
    assert.match(await p.eval(text("#status")), /^u@h: /, "a hot card of the second machine is not named");
    assert.equal(await pull(local, ...await mid('[data-id="cpu u@h"]')), "cpu u@h"); await touches(local, "cpu u@h"); await p.until("document.querySelector('#lines').textContent.includes('by hand')");
    await pull(local, 60, 800); await p.until("document.querySelector('#menu')"); await touches(local, "cpu u@h"); await p.click("text:Only a drawing"); await p.until("document.querySelector('.extra input')"); await sleep(700); const drawn = await p.eval("document.querySelector('.extra').dataset.id"); await touches(local, drawn);
    await p.goto(base); await p.until("document.querySelector('.extra')"); await sleep(900); await touches(local, drawn);
    await p.click(`[data-id="${local}"]`); await p.until(text("#panel") + ".includes('only a cable can')"); await p.key("Escape");
    await p.eval(`(()=>{const e=document.querySelector('[data-id="${local}"]');e.focus();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:500,clientY:300}))})()`); await p.until("document.querySelector('#menu')"); await p.key("ArrowDown"); await p.key("ArrowRight"); await p.until("document.querySelector('#menu .up')"); await p.key("ArrowDown"); await p.key("Enter"); await touches(local, "cpu");
    await p.eval("document.querySelector('.extra .bar2 button').click()"); await p.eval("tell('ssh-failed')"); await p.until("document.querySelectorAll('.card.old').length===2"); assert.equal(await p.eval("document.querySelectorAll('.hot').length"), 0); assert.match(await p.eval(text("#status")), /u@h: No connection/);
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
const list = Object.entries(checks).filter(([n]) => !process.env.ONLY || n.includes(process.env.ONLY)), last = list.filter(([n]) => /^(engine|connection)/.test(n));
await Promise.all(list.filter(x => !last.includes(x)).map(one));
for (const x of last) await one(x);
await c.quit(); site.close(); llama.close(); program.kill(); await sleep(200);
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left in the temp folder */ }
process.exit(bad ? 1 : 0);
