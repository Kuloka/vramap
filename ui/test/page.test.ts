import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Demo, SCENES } from "../src/demo.ts";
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
