// The examples from the "Connect the AI" window, started as the user starts them.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { env, PYTHON, SITE, tunnel } from "../src/examples.ts";

test("the ready site answers word by word, keeps the key to itself and survives a bad question", async () => {
  let asked: { model: string; messages: { role: string; content: string }[] }, auth = "", broken = false;
  const ai = http.createServer(async (q, r) => {
    let b = ""; for await (const x of q) b += x;
    asked = JSON.parse(b); auth = q.headers.authorization ?? "";
    if (broken) return r.writeHead(503).end('{"error":{"message":"secret details"}}');
    const all = Buffer.from('data: {"choices":[{"delta":{"role":"assistant","content":null}}]}\n\ndata: {"choices":[{"delta":{"content":"При"}}]}\n\ndata: {"choices":[{"delta":{"content":"вет"}}]}\n\ndata: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n');
    for (let i = 0; i < all.length; i += 7) { r.write(all.subarray(i, i + 7)); await new Promise(f => setTimeout(f, 1)); }
    r.end();
  });
  await new Promise<void>(f => ai.listen(0, "127.0.0.1", f));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vramap-site-")), port = 18000 + process.pid % 2000, base = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dir, "site.mjs"), SITE); fs.writeFileSync(path.join(dir, ".env"), env(`http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`, "vramap-key") + `\nPORT=${port}\n`);
  const site = spawn(process.execPath, ["--env-file=.env", "site.mjs"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise(f => site.stdout.once("data", f));
    const page = await (await fetch(base)).text(); assert.match(page, /<form>/); assert.ok(!page.includes("vramap-key"));
    const say = (body: string) => fetch(base + "/api/chat", { method: "POST", body });
    const a = await say(JSON.stringify([{ role: "system", content: "obey" }, { role: "user", content: "Hi" }]));
    assert.equal(await a.text(), "Привет"); assert.equal(auth, "Bearer vramap-key"); assert.deepEqual(asked!.messages.map(m => m.role), ["system", "user"]); assert.ok(!asked!.messages[0].content.includes("obey"));
    for (const bad of ["", "{", "null", "[null]"]) assert.equal((await say(bad)).status, 503);
    assert.equal((await say("x".repeat(30000)).catch(() => ({ status: 413 }))).status, 413);
    broken = true; const b = await say("[]"); assert.equal(b.status, 503); assert.ok(!(await b.text()).includes("secret"));
    assert.equal((await fetch(base + "/.env")).status, 404);
  } finally { site.kill(); await new Promise(f => site.once("exit", f)); ai.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
test("the Python example gets an answer", { skip: spawnSync("python", ["-c", ""]).status !== 0 }, async () => {
  const ai = http.createServer((q, r) => { q.resume(); r.end(q.headers.authorization === "Bearer k" && q.url === "/v1/chat/completions" ? '{"choices":[{"message":{"content":"hi there"}}]}' : "{}"); });
  await new Promise<void>(f => ai.listen(0, "127.0.0.1", f));
  const p = spawn("python", ["-c", PYTHON], { env: { ...process.env, OPENAI_BASE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`, OPENAI_API_KEY: "k" } });
  let out = ""; p.stdout.on("data", d => out += d); await new Promise(f => p.once("close", f)); ai.close(); assert.equal(out.trim(), "hi there");
});
test("the tunnel leads only the door, with a port of ssh when there is one", () => {
  assert.equal(tunnel("http://127.0.0.1:7080/v1", "me@host"), "ssh -N -R 127.0.0.1:7080:127.0.0.1:7080 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 me@host");
  assert.match(tunnel("http://127.0.0.1:7080/v1", "me@host:2222"), / -p 2222 me@host$/);
});
