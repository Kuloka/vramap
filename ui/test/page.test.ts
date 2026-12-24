import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Demo, KINDS, MODELS, SCENES, TROUBLES, WIRES, type KindId, type ModelId } from "../src/demo.ts";
import { TEXT } from "../src/text.ts";

const root = new URL("../../", import.meta.url), read = (f: string) => readFileSync(new URL(f, root), "utf8");
const jsonKeys = (struct: string, file: string) => [...new RegExp(`type ${struct} struct \\{([\\s\\S]*?)\\n\\}`).exec(read(file))![1].matchAll(/`json:"(\w+)(,omitempty)?"`/g)].map(m => m[1] + (m[2] ? "?" : "")).sort();
const shape = (o: object, optional: string[]) => Object.keys(o).map(k => optional.includes(k) ? k + "?" : k).sort();

test("the simulation has the same shape as the Go program", () => {
  const state = jsonKeys("State", "state.go"), must = state.filter(k => !k.endsWith("?")), maybe = state.filter(k => k.endsWith("?")).map(k => k.slice(0, -1));
  for (const scene of SCENES) for (const n of [1, 3, 8]) {
    const d = new Demo(); d.scene = scene; d.n = n;
    const s = d.step();
    assert.deepEqual(shape(s, maybe).filter(k => !k.endsWith("?")), must);
    assert.deepEqual(shape(s.host, []), jsonKeys("Host", "state.go"));
    assert.equal(s.gpus.length, n);
    for (const g of s.gpus) assert.deepEqual(shape(g, []), jsonKeys("GPU", "state.go"));
    if (s.model) { assert.deepEqual(shape(s.model, []), jsonKeys("Model", "llamalog.go")); for (const p of s.model.devices) assert.deepEqual(shape(p, []), jsonKeys("Placement", "llamalog.go")); }
  }
});
const run = (d: Demo, n = 60) => { let s = d.step(); while (n--) s = d.step(); return s; };
test("playground: every trouble and every source gives the readings of the Go program", () => {
  for (const trouble of TROUBLES) for (const wire of WIRES) {
    const d = new Demo(); d.edit({ wire, two: true }); d.card(1, { trouble });
    const s = run(d), g = s.gpus[1], keys = jsonKeys("GPU", "state.go");
    for (const m of [s, ...s.beside ?? []]) for (const g of m.gpus) assert.deepEqual(shape(g, []), keys);
    assert.equal(s.error, { cut: "ssh-failed", driver: "nvidia-smi-failed", missing: "no-nvidia-smi" }[wire as string]);
    assert.equal(!!s.machine, wire === "ssh" || wire === "cut"); assert.equal(!!s.seen, wire === "cut");
    if (wire === "missing") { assert.equal(s.gpus.length, 0); continue; }
    if (wire === "driver") { assert.ok(s.gpus.every(g => g.lost)); continue; }
    assert.equal(g.lost, trouble === "lost"); assert.equal(s.model === null, trouble === "lost");
    if (trouble === "hot") assert.ok(g.throttle && g.fan === 0 && g.temp! >= 88);
    if (trouble === "narrow") assert.equal(g.width, 1);
    if (trouble === "full") assert.ok(g.memUsed! / g.memTotal! > .97);
    if (trouble === "silent") assert.ok(g.temp === null && g.fan === null);
    if (trouble === "none") assert.ok(!g.throttle && g.temp! < 80);
  }
});
test("playground: layers are neither lost nor counted twice, and fit into the cards", () => {
  for (const model of Object.keys(MODELS) as ModelId[]) for (const kind of Object.keys(KINDS) as KindId[]) for (const all of [true, false]) for (const n of [1, 3, 8]) {
    const d = new Demo(); d.n = n; d.edit({ model, all, cards: d.lab.cards.map(c => ({ ...c, kind })) });
    const s = d.step(), m = s.model!, what = [model, kind, all, n].join(" ");
    let next = m.layersTotal - m.layersOnGpu;
    assert.ok(Math.abs(m.devices.reduce((a, p) => a + p.weights + p.kv, 0) - MODELS[model].weights - MODELS[model].kv) < 1, what + ": a part of the model is nowhere"); assert.equal(m.devices.some(p => p.gpu < 0), next > 0, what);
    for (const p of m.devices.filter(p => p.gpu >= 0)) { const [a, b] = p.layers.split("-").map(Number); assert.equal(a, next, what); next = b + 1; }
    if (m.layersOnGpu) assert.equal(next, m.layersTotal, what);
    for (const g of s.gpus) assert.ok(g.memUsed! <= g.memTotal!, what);
  }
});
test("playground: a link brings the same server back, a broken one does no harm", () => {
  const a = new Demo(), b = new Demo();
  a.edit({ cards: [{ id: 0, kind: "p40", trouble: "lost" }, { id: 4, kind: "5090", trouble: "none" }], model: "", all: false, load: 35, room: 41, wire: "cut", two: true });
  assert.ok(b.read(a.code)); assert.equal(b.code, a.code);
  for (const bad of ["", "start", "models", "cards=", "cards=toString,1-2"]) assert.equal(new Demo().read(bad), false, bad);
  assert.ok(b.read("cards=3090-boom,__proto__," + "4090,".repeat(20) + "&model=constructor&load=1e9&room=-5&from=x")); assert.ok(b.n <= 8 && b.lab.load === 90 && b.lab.room === 22 && b.lab.wire === "here" && b.lab.model === "70b"); b.step();
});
test("all languages say everything, without long dashes", () => {
  const keys = Object.keys(TEXT.en).sort();
  for (const [lang, t] of Object.entries(TEXT)) {
    assert.deepEqual(Object.keys(t).sort(), keys, lang);
    for (const [k, v] of Object.entries(t)) if (typeof v === "string") { assert.ok(v.trim(), lang + "." + k); assert.doesNotMatch(v, /[\u2013\u2014]/, lang + "." + k); }
  }
  for (const [k, v] of Object.entries(TEXT.en)) if (typeof v === "string") for (const hole of v.match(/\{\w\}/g) ?? []) for (const t of Object.values(TEXT)) assert.ok(String(t[k as keyof typeof t]).includes(hole), k);
});
test("nothing in the page points to another site", () => {
  for (const f of ["web/index.html", "web/index.css"]) assert.doesNotMatch(read(f).replaceAll("http://www.w3.org/2000/svg", ""), /https?:\/\//, f);
});
