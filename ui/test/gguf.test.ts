import assert from "node:assert/strict";
import { test } from "node:test";
import { BadFile, canPreview, crop, open, openAll, overview, type Source } from "../src/gguf.ts";
import { command, facts, plan, BUFFERS } from "../src/plan.ts";
import type { GPU } from "../src/types.ts";
import { makeGguf, str, u32, u64 } from "./make-gguf.mjs";

const source = (b: Uint8Array): Source => ({ name: "t", size: b.length, async read(at, len, step = 0, count = 1) {
  const out = new Uint8Array(len * count);
  for (let i = 0; i < count; i++) { assert.ok(at + i * step + len <= b.length, "read past the end"); out.set(b.subarray(at + i * step, at + i * step + len), i * len); }
  return out;
} });
const card = (index: number, memTotal: number, memUsed = 0, lost = false) => ({ index, memTotal, memUsed, lost, id: "g" + index, name: "x" }) as GPU;

test("reads the header, facts and weights", async () => {
  const m = await open(source(makeGguf())), f = facts(m), t = m.tensors.find(t => t.name === "blk.2.attn_q.weight")!;
  assert.equal(m.tensors.length, 13);
  assert.deepEqual([f.arch, f.title, f.layers, f.maxContext, f.parts], ["llama", "Tiny Test", 4, 4096, 1]);
  assert.equal(f.cache[0] * 1048576, 2 * (32 + 32) * 2);
  const o = await overview(m, t), c = await crop(m, t, 1e9, 1e9);
  assert.equal(o.read, 8192);
  assert.ok(o.min < 0 && o.max > 0 && o.std > 0 && o.bins.reduce((a, b) => a + b) <= o.read);
  assert.deepEqual([c.row, c.col, c.rows, c.cols], [0, 208, 32, 48]);
  const norm = await overview(m, m.tensors.find(t => t.name === "blk.0.attn_norm.weight")!);
  assert.deepEqual([norm.min, norm.max, norm.mean, norm.std, norm.rows], [1, 1, 1, 0, 1]);
  assert.equal(canPreview(m.tensors.find(t => t.name === "blk.0.odd.weight")!), false);
});

test("refuses broken files instead of hanging or guessing", async () => {
  const good = makeGguf();
  for (const n of [0, 3, 10, 100, 1000, good.length - 40]) await assert.rejects(open(source(good.subarray(0, n))), BadFile, "cut at " + n);
  await assert.rejects(open(source(Buffer.from("hello, this is not a model at all"))), BadFile);
  const head = (...rest: Uint8Array[]) => source(Buffer.concat([Buffer.from("GGUF"), u32(3), ...rest, Buffer.alloc(64)]));
  await assert.rejects(open(head(u64(2 ** 50), u64(0))), BadFile);
  await assert.rejects(open(head(u64(0), u64(1), u64(2 ** 52))), BadFile);
  await assert.rejects(open(head(u64(0), u64(1), str("k"), u32(9), u32(8), u64(2 ** 52))), BadFile);
  await assert.rejects(open(head(u64(0), u64(1), str("k"), u32(77))), BadFile);
  // Random damage: either it still reads or it is refused, never anything else.
  for (let i = 0; i < 300; i++) {
    const b = Buffer.from(good); b[(i * 7919) % 1500] ^= 1 << i % 8;
    await open(source(b)).then(facts, e => assert.ok(e instanceof BadFile, String(e)));
  }
});

test("shares layers between cards", async () => {
  const f = { ...facts(await open(source(makeGguf()))), layers: 10, layer: Array(10).fill(1000), cache: Array(10).fill(.1), output: 500, input: 300 };
  const both = plan(f, [card(0, 9000 + 1024 + BUFFERS), card(1, 9000 + 1024 + BUFFERS)], { context: 1000 });
  assert.deepEqual([both.onGpu, both.total, both.cpu], [11, 11, 300]);
  assert.equal(both.shares[0].layers + both.shares[1].layers, 11);
  assert.ok(Math.abs(both.shares[0].layers - both.shares[1].layers) <= 1, "equal cards get equal parts");
  for (const s of both.shares) assert.ok(s.need <= s.free);
  const part = plan(f, [card(0, 4000 + 512 + BUFFERS)], { context: 1000 });
  assert.deepEqual([part.onGpu, part.total], [4, 11]); // the output and three layers of 1100
  assert.equal(Math.round(part.cpu), 7 * 1100 + 300);
  assert.equal(plan(f, [], { context: 1000 }).onGpu, 0);
  assert.equal(plan(f, [card(0, 99999, 0, true)], { context: 1000 }).shares.length, 0);
  assert.equal(plan(f, [card(0, 500)], { context: 1000 }).onGpu, 0);
  assert.equal(command("/m/a.gguf", { context: 1000 }, 1024), "llama-server -m /m/a.gguf -c 1000 -np 1 --fit on --fit-target 1024 -v");
  assert.match(command("/my models/a.gguf", { context: 1000 }, 1024), /-m "\/my models\/a.gguf"/);
  // 40 GB of layers and their cache over eight cards of 8 GB.
  const big = { ...f, layers: 62, layer: Array(62).fill(650), cache: Array(62).fill(.004) }, eight = plan(big, Array.from({ length: 8 }, (_, i) => card(i, 8192, 200)), { context: 8192 });
  assert.deepEqual([eight.onGpu, eight.total], [63, 63]); assert.equal(eight.shares.filter(s => s.layers > 0).length, 7); assert.ok(eight.shares.every(s => s.need <= s.free)); assert.equal(eight.spare, 1024);
  // The rules of the user: a game on one card, a forbidden one, the compressed cache.
  const cards = Array.from({ length: 8 }, (_, i) => card(i, 8192, 200)), at = (o: object) => plan({ ...big }, cards, { context: 49152, ...o });
  const game = at({ cards: { [cards[0].id]: 4096 } }); assert.ok(game.onGpu < game.total); assert.ok(game.shares[0].need <= 8192 - 200 - 4096);
  const packed = at({ small: true, cards: { [cards[0].id]: -1 } }); assert.equal(packed.onGpu, packed.total); assert.equal(packed.shares[0].layers, 0);
  assert.equal(plan(big, cards, { context: 8192, all: true }).shares.filter(s => s.layers > 0).length, 8); assert.equal(plan(big, cards, { context: 8192, spare: 256 }).spare, 256);
  assert.match(command("/a", { context: 1, small: true, draft: true }, 512), /-ctk q8_0 -ctv q8_0 --spec-type ngram-simple -v$/);
  // Small cards: a smaller reserve keeps the model out of the system memory.
  const small = plan(big, Array.from({ length: 8 }, (_, i) => card(i, 6500, 200)), { context: 8192 }); assert.equal(small.onGpu, small.total); assert.ok(small.spare < 1024);
});

test("a model cut into files is one model", async () => {
  const cut = (n: number) => makeGguf({ layers: n, extra: [["split.count", 4, u32(2)]] }), a = source(cut(2)), b = source(cut(3)), m = await openAll("big", [a, b]);
  assert.equal(m.tensors.length, 7 + 10); assert.equal(m.source.size, a.size + b.size); assert.equal(facts(m).parts, 1); assert.equal(facts(await open(a)).parts, 2);
  const last = m.tensors.at(-3)!, alone = await open(b), o = await overview(m, last), same = await overview(alone, alone.tensors.at(-3)!);
  assert.deepEqual([o.min, o.max, o.read], [same.min, same.max, same.read]);
});
