// A simulated server with the same data shape as /api/events. The playground (Lab.tsx) builds and breaks it.
import { plan } from "./plan.ts";
import type { GPU, Model, State } from "./types";

export const SCENES = ["ok", "hot", "lost", "narrow", "idle"] as const;
export type Scene = (typeof SCENES)[number];

interface Kind { name: string; mem: number; tdp: number; lanes: number; gen: number; /** No fan of its own, so no fan sensor. */ passive?: boolean }
export const KINDS = {
  "3060": { name: "NVIDIA GeForce RTX 3060", mem: 12288, tdp: 170, lanes: 8, gen: 4 },
  "3090": { name: "NVIDIA GeForce RTX 3090", mem: 24576, tdp: 350, lanes: 16, gen: 4 },
  "4060ti": { name: "NVIDIA GeForce RTX 4060 Ti", mem: 16380, tdp: 165, lanes: 8, gen: 4 },
  "4070tis": { name: "NVIDIA GeForce RTX 4070 Ti SUPER", mem: 16384, tdp: 285, lanes: 16, gen: 4 },
  "4090": { name: "NVIDIA GeForce RTX 4090", mem: 24564, tdp: 450, lanes: 16, gen: 4 },
  "5090": { name: "NVIDIA GeForce RTX 5090", mem: 32607, tdp: 575, lanes: 16, gen: 5 },
  p40: { name: "Tesla P40", mem: 24576, tdp: 250, lanes: 16, gen: 3, passive: true },
  h100: { name: "NVIDIA H100 PCIe", mem: 81559, tdp: 350, lanes: 16, gen: 5, passive: true },
} satisfies Record<string, Kind>;
export type KindId = keyof typeof KINDS;
const USUAL: KindId[] = ["3090", "3090", "3060", "4070tis"];

/** About the size of a 4-bit file and of its cache for 8192 tokens, MiB. */
export const MODELS = {
  "8b": { name: "Llama 3.1 8B Instruct", layers: 32, weights: 4690, kv: 1024 },
  "32b": { name: "Qwen3 32B", layers: 64, weights: 18850, kv: 2048 },
  "70b": { name: "Llama 3.3 70B Instruct", layers: 80, weights: 40550, kv: 2560 },
  "120b": { name: "gpt-oss 120B", layers: 36, weights: 60000, kv: 576 },
};
export type ModelId = keyof typeof MODELS;

export const TROUBLES = ["none", "hot", "narrow", "full", "silent", "lost"] as const;
export type Trouble = (typeof TROUBLES)[number];
/** How the board gets the readings: from this computer, over SSH, or not at all. */
export const WIRES = ["here", "ssh", "cut", "driver", "missing", "stopped"] as const;
export type Wire = (typeof WIRES)[number];

export interface Slot { id: number; kind: KindId; trouble: Trouble }
export interface Lab { cards: readonly Slot[]; model: ModelId | ""; /** Over all the cards, not the fewest. */ all: boolean; /** percent */ load: number; /** °C */ room: number; wire: Wire; two: boolean }

export const MOST = 8, ROOM = [10, 50] as const;
const AWAY = "ai@192.168.1.50", SECOND = "ai@192.168.1.51";
const usual = (): Lab => ({ cards: [0, 1, 2].map(id => ({ id, kind: USUAL[id], trouble: "none" })), model: "70b", all: true, load: 90, room: 22, wire: "here", two: false });
const among = <T extends string>(list: readonly T[], v: string | null | undefined): v is T => list.includes(v as T);
const within = (v: string | null, low: number, high: number, def: number) => v !== null && /^\d{1,3}$/.test(v) ? Math.max(low, Math.min(high, +v)) : def;

interface Sim { temp: number; fan: number; util: number }

export class Demo {
  lab: Lab = usual();
  private now: Scene | "" = "ok";
  private t = 0;
  private sim = new Map<string, Sim>();
  private last: State | null = null;
  private placed: { key: string; model: Model | null; outside: number } = { key: "", model: null, outside: 0 };

  /** The ready scene, "" after the user has changed something. */
  get scene() { return this.now; }
  set scene(s: Scene | "") {
    if (!s) return;
    const { cards, model } = this.lab, target = Math.min(1, cards.length - 1); // the card that gets the trouble
    const trouble: Trouble = s === "hot" || s === "lost" || s === "narrow" ? s : "none";
    this.lab = { ...this.lab, wire: "here", model: s === "idle" ? "" : model || "70b", cards: cards.map((c, i) => ({ ...c, trouble: i === target ? trouble : "none" })) };
    this.now = s;
  }
  get n() { return this.lab.cards.length; }
  set n(v: number) {
    const cards = this.lab.cards.slice(0, Math.max(1, Math.min(MOST, v)));
    while (cards.length < Math.min(MOST, v)) {
      let id = 0; while (cards.some(c => c.id === id)) id++;
      this.sim.delete("sim" + id);
      cards.push({ id, kind: USUAL[cards.length % 4], trouble: "none" });
    }
    this.lab = { ...this.lab, cards };
    this.scene = this.now;
  }

  edit(change: Partial<Lab>) { this.lab = { ...this.lab, ...change }; this.now = ""; }
  card(id: number, change: Partial<Slot>) { this.edit({ cards: this.lab.cards.map(c => c.id === id ? { ...c, ...change } : c) }); }
  remove(id: number) { if (this.n > 1) this.edit({ cards: this.lab.cards.filter(c => c.id !== id) }); }
  reset() { this.lab = usual(); this.now = "ok"; this.sim.clear(); this.last = null; }

  /** The whole server as a part of an address, so it can be sent to somebody. */
  get code() {
    const l = this.lab;
    return `cards=${l.cards.map(c => c.kind + (c.trouble === "none" ? "" : "-" + c.trouble)).join(",")}&model=${l.model || "none"}&split=${l.all ? "all" : "few"}&load=${l.load}&room=${l.room}&from=${l.wire}${l.two ? "&two" : ""}`;
  }
  /** Anything unknown in the address becomes the usual value. Returns false when there is no server in it. */
  read(code: string) {
    const q = new URLSearchParams(code), said = q.get("cards");
    if (!said) return false;
    const def = usual(), cards: Slot[] = [], model = q.get("model"), wire = q.get("from");
    for (const c of said.split(",").slice(0, MOST)) {
      const [kind, trouble] = c.split("-");
      if (among(Object.keys(KINDS) as KindId[], kind)) cards.push({ id: cards.length, kind, trouble: among(TROUBLES, trouble) ? trouble : "none" });
    }
    if (!cards.length) return false;
    this.reset();
    this.edit({ cards, model: model === "none" ? "" : among(Object.keys(MODELS) as ModelId[], model) ? model : def.model, all: q.get("split") !== "few",
      load: within(q.get("load"), 0, 100, def.load), room: within(q.get("room"), ...ROOM, def.room), wire: among(WIRES, wire) ? wire : "here", two: q.has("two") });
    return true;
  }

  private wob(i: number, s: number) { return Math.sin(this.t / s + i * 2.1) * .6 + Math.sin(this.t / (s * .37) + i) * .4; }

  /** Where the layers go, counted the same way as in the Models window. The model stops when a card falls off. */
  private place(gpus: GPU[]) {
    const { model, all, cards } = this.lab, key = JSON.stringify([model, all, cards.map(c => [c.kind, c.trouble === "lost"])]);
    if (key === this.placed.key) return this.placed;
    if (!model || cards.some(c => c.trouble === "lost")) return this.placed = { key, model: null, outside: 0 };
    const m = MODELS[model], n = m.layers;
    const p = plan({ arch: "", title: "", params: 0, layers: n, maxContext: 0, parts: 1, output: 0, input: 0, layer: Array<number>(n).fill(m.weights / n), cache: Array<number>(n).fill(m.kv / n / 8192) },
      gpus.map(g => ({ ...g, memUsed: g.memTotal! * .02 })), { context: 8192, all });
    let from = p.total - p.onGpu; // the first layers stay outside when there is no room
    const left = Math.min(from, n);
    const devices = p.shares.flatMap(s => {
      const count = Math.min(from + s.layers, n) - from, first = from;
      from += s.layers;
      return count > 0 ? [{ device: "CUDA" + s.gpu.index, gpuName: s.gpu.name, gpu: s.gpu.index, layers: `${first}-${first + count - 1}`, weights: m.weights / n * count, kv: m.kv / n * count }] : [];
    });
    // The log names this part too, see llamalog.go.
    if (left) devices.push({ device: "CPU", gpuName: "", gpu: -1, layers: `0-${left - 1}`, weights: m.weights / n * left, kv: m.kv / n * left });
    return this.placed = { key, model: { source: "log", name: m.name, layersOnGpu: Math.max(0, p.onGpu - 1), layersTotal: n, devices }, outside: p.cpu };
  }

  private gpu(id: string, index: number, kind: KindId, trouble: Trouble, load: number, used: number): GPU {
    const k: Kind = KINDS[kind], base = { id, index, name: k.name, memTotal: k.mem, genMax: k.gen, widthMax: k.lanes };
    let s = this.sim.get(id);
    if (!s) this.sim.set(id, s = { temp: 38, fan: 0, util: 0 });
    // The same fields nvidia.go keeps for a card that stopped answering.
    if (trouble === "lost") return { ...base, temp: null, fan: null, util: null, memUsed: null, power: null, powerLimit: null, clock: null, clockMax: null, gen: null, width: null, throttle: false, lost: true };
    const hot = trouble === "hot", silent = trouble === "silent";
    s.util += (Math.max(0, load + (load ? this.wob(index, 7) * 7 : 0)) - s.util) * .5;
    const want = Math.min(97, Math.max(hot ? 91 : 0, this.lab.room + 12 + s.util * .32 + index % 4 * 2));
    s.temp += (want - s.temp) * .22;
    s.fan += ((hot || s.temp < 45 ? 0 : Math.min(100, (s.temp - 30) * 1.75)) - s.fan) * .4;
    const slow = hot && s.temp > 82 || s.temp >= 88;
    return { ...base, temp: silent ? null : Math.round(s.temp), fan: silent || k.passive ? null : s.fan < 4 ? 0 : Math.round(s.fan), util: Math.min(100, Math.round(s.util)),
      memUsed: trouble === "full" ? k.mem * .985 : k.mem * .02 + used, power: 18 + k.tdp * s.util / 100 * .9, powerLimit: k.tdp,
      clock: hot || slow ? 780 : load ? 1860 + Math.round(this.wob(index, 5) * 30) : 210, clockMax: 2100,
      gen: load ? k.gen : 1, width: trouble === "narrow" ? 1 : k.lanes, throttle: slow, lost: false };
  }

  private live(): State {
    this.t++;
    const { cards, load, wire, two } = this.lab, any = (t: Trouble) => cards.some(c => c.trouble === t);
    const { model, outside } = this.place(cards.map((c, index) => ({ index, name: KINDS[c.kind].name, memTotal: KINDS[c.kind].mem, lost: false }) as GPU));
    // One slow card holds up all the others, and so do layers outside the cards.
    const pace = load * (outside ? .35 : any("hot") ? .61 : any("narrow") ? .69 : 1);
    const gpus = cards.map((c, i) => {
      const d = model?.devices.find(d => d.gpu === i);
      return this.gpu("sim" + c.id, i, c.kind, c.trouble, d ? c.trouble === "hot" ? pace * .84 : pace : 0, d ? d.weights + d.kv + 320 : 0);
    });
    const busy = !!model && load > 0, time = Date.now(), version = "demo";
    const s: State = { time, version, machine: wire === "ssh" || wire === "cut" ? AWAY : "", gpus, model,
      host: { cpu: "AMD EPYC 7302P", cpuUtil: busy ? (outside ? 74 : 14) + this.wob(1, 6) * 5 : 2, cpuTemp: (busy ? outside ? 63 : 52 : 39) + this.wob(3, 9) * 2, ramUsed: Math.min(64200, 18400 + outside), ramTotal: 65536 } };
    if (two) s.beside = [{ time, version, machine: SECOND, model: null, gpus: (["4090", "4060ti"] as const).map((k, i) => this.gpu(`${SECOND}|sim${i}`, i, k, "none", 40, KINDS[k].mem * .5)),
      host: { cpu: "AMD Ryzen 9 7950X", cpuUtil: 8 + this.wob(2, 6) * 3, cpuTemp: 48 + this.wob(4, 9) * 2, ramUsed: 21000, ramTotal: 65536 } }];
    return s;
  }

  /** The next reading. For "stopped" feed.ts also says that the program is gone. */
  step(): State {
    const { wire } = this.lab;
    if (wire === "cut" || wire === "stopped") { // the last numbers stay, as they do in source.go
      while (!this.last) { for (let i = 0; i < 40; i++) this.live(); this.last = this.live(); }
      const old = this.last;
      return wire === "stopped" ? old : { ...old, time: Date.now(), machine: AWAY, seen: old.time, error: "ssh-failed", detail: `ssh: connect to host ${AWAY.split("@")[1]} port 22: Connection timed out` };
    }
    const s = this.live();
    this.last = s;
    if (wire === "missing") return { ...s, gpus: [], model: null, error: "no-nvidia-smi" };
    if (wire === "driver") return { ...s, model: null, error: "nvidia-smi-failed", gpus: this.lab.cards.map((c, i) => this.gpu("sim" + c.id, i, c.kind, "lost", 0, 0)) };
    return s;
  }
}
