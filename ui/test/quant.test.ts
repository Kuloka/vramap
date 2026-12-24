import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decode, TYPES } from "../src/quant.ts";

// quant.json was made by the ggml library itself, see data/make-quant.py.
const data: Record<string, { packed: string; weights: string }> = JSON.parse(readFileSync(new URL("./data/quant.json", import.meta.url), "utf8"));
for (const type in data) test(`${TYPES[+type]!.name} gives exactly the numbers of ggml`, () => {
  const got = decode(+type, new Uint8Array(Buffer.from(data[type].packed, "base64"))), want = Buffer.from(data[type].weights, "base64");
  assert.equal(got.length, want.length / 4);
  got.forEach((v, i) => assert.equal(v, want.readFloatLE(i * 4), "weight " + i));
});
test("every type with a reader is checked, except plain F32", () => {
  for (const [id, t] of Object.entries(TYPES)) if (t!.read && id !== "0") assert.ok(data[id], t!.name + " has no reference");
});
