import assert from "node:assert/strict";
import test from "node:test";
import { why, type CardSample, type Sample } from "../src/why.ts";
import type { Whole } from "../src/gpu.ts";

const gpu = (index: number, o = {}) => ({ id: "g" + index, index, name: "RTX 3090", temp: 60, fan: 50, util: 90, memUsed: 9000, memTotal: 24576, power: 200, powerLimit: 350, clock: 1900, clockMax: 2100, gen: 4, genMax: 4, width: 16, widthMax: 16, throttle: false, lost: false, at: "", home: "cpu", old: 0, ...o });
const state = (gpus: object[], o = {}) => ({ gpus, model: { source: "log", name: "m", layersOnGpu: 40, layersTotal: 40, devices: [...gpus.map((_, i) => ({ device: "CUDA" + i, gpuName: "", gpu: i, layers: "", weights: 8000, kv: 100 })), { device: "CPU", gpuName: "", gpu: -1, layers: "", weights: 167, kv: 0 }], ...o } }) as unknown as Whole;
const card = (i: number, o = {}): CardSample => ({ id: "g" + i, temp: 60, fan: 50, util: 90, mem: 9000, power: 200, clock: 1900, gen: 4, width: 16, ...o });
const tape = (n: number, make: (i: number) => Partial<Sample>): Sample[] => Array.from({ length: n }, (_, i) => ({ t: 1e6 + i * 1000, cpu: 5, ram: 9000, model: "m", engine: "ready", busy: 1, cards: [card(0), card(1)], ...make(i) }));
const keys = (s: Whole, l: Sample[]) => why(s, l).findings.map(f => f.key + (f.index ?? ""));

test("finds what slows the model down, with its numbers", () => {
  const two = state([gpu(0), gpu(1)]);
  assert.deepEqual(keys(two, tape(20, () => ({}))), []);
  assert.equal(why(two, tape(20, () => ({}))).work, 20);
  // The table of words always stays with the processor, that is not a layer in the system memory.
  const left = state([gpu(0)], { layersOnGpu: 35, devices: [{ device: "CPU", gpu: -1, weights: 3000, kv: 72 }] });
  assert.deepEqual(why(left, []).findings, [{ key: "ram", v: { mib: 3072, layers: 5, total: 40 } }]);
  const ollama = (cpu: number) => state([gpu(0)], { layersOnGpu: 0, layersTotal: 0, source: "ollama", devices: [{ device: "VRAM", gpu: 0, weights: 9000, kv: 0 }, { device: "CPU", gpu: -1, weights: cpu, kv: 0 }] });
  assert.deepEqual(keys(ollama(300), []), []); assert.deepEqual(keys(ollama(4000), []), ["ram"]);
  const hot = why(two, tape(20, i => ({ cards: [card(0), card(1, i % 2 ? { hot: true, clock: 800, temp: 91 } : {})] }))).findings;
  assert.deepEqual(hot, [{ key: "hot", card: "g1", index: 1, v: { share: 50, clock: 800, max: 2100, temp: 91 } }]);
  assert.deepEqual(keys(two, tape(20, i => ({ cards: [card(0, i === 3 ? { hot: true } : {}), card(1)] }))), [], "one second of heat is no reason");
  assert.deepEqual(keys(two, tape(300, i => ({ cards: [card(0, i > 297 ? { hot: true } : {}), card(1)] }))), ["hot0"], "heat that has just begun is lost in the minutes before");
  assert.deepEqual(keys(state([gpu(0, { memUsed: 24300 }), gpu(1)]), []), ["full0"]);
});

test("a narrow slot matters only between cards and under load", () => {
  const thin = (busy: number) => tape(20, () => ({ busy, cards: [card(0), card(1, { width: 1 })] })), two = state([gpu(0), gpu(1)]);
  assert.deepEqual(keys(two, thin(1)), ["narrow1"]);
  assert.deepEqual(keys(two, thin(0)).filter(k => k.startsWith("narrow")), [], "a card at rest gives up lanes to save power");
  assert.deepEqual(keys(state([gpu(0)]), tape(20, () => ({ cards: [card(0, { width: 1 })] }))), []);
});

test("other programs are seen only while our model is silent", () => {
  const two = state([gpu(0), gpu(1)]), game = (o: Partial<Sample>) => tape(20, () => ({ busy: 0, cards: [card(0, { util: 38 }), card(1, { util: 0 })], ...o }));
  assert.deepEqual(why(two, game({})).findings, [{ key: "others", card: "g0", index: 0, v: { util: 38 } }]);
  assert.deepEqual(keys(two, game({ engine: "tune" })), [], "our own measurement is not another program");
  assert.deepEqual(keys(two, game({ engine: "" })), [], "somebody else may be asking a model we have not started");
  assert.deepEqual(keys(two, game({ model: "older" })), []);
  assert.equal(why(two, tape(9, () => ({ busy: 0, engine: "" }))).work, 9, "load tells about a server we do not see");
});

test("speeds of answers, a sleeping model, a long question", () => {
  const w = why(state([gpu(0)]), tape(20, i => i > 16 ? { answers: [{ first: 4000 + i, speed: i, tokens: 9, read: 9000, asleep: i === 17 }] } : {}));
  assert.deepEqual([w.speed, w.answers, w.findings.map(f => f.key)], [18, 3, ["slept", "first"]]);
  assert.deepEqual(w.findings[1].v, { sec: 4.018, read: 9000 });
  const again = tape(20, i => i === 10 ? { engine: "starting", busy: 0 } : i === 9 || i === 15 ? { answers: [{ first: 9, speed: i === 9 ? 270 : 90, tokens: 99 }] } : {});
  assert.deepEqual([why(state([gpu(0)]), again).speed, why(state([gpu(0)]), again).answers], [90, 1], "speed with the settings from before");
  assert.deepEqual(why({ ...state([gpu(0)]), model: null } as Whole, []), { findings: [], speed: null, answers: 0, work: 0 });
});
