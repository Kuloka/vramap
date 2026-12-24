// Where a model would fit. This is arithmetic from the file and the free memory, not a measurement,
// and the page says so.
import type { Meta, Model } from "./gguf.ts";
import type { Options } from "./setup.ts";
import type { GPU } from "./types.ts";

const MIB = 1 << 20;
/** What the engine keeps free on every card, MiB: the largest one with which the whole model stays on the cards, see engine.go. */
const SPARES = [1024, 512, 256], TIGHT = 512;
/** About as much as the working buffers take on a card, MiB. */
export const BUFFERS = 320;
/** The size of the 8-bit cache next to the usual one: q8_0 keeps 32 numbers in 34 bytes. */
export const SMALL = 34 / 64;

export interface Facts {
  arch: string; title: string; params: number; layers: number; maxContext: number;
  /** Files of a split model, 1 for a normal one. */
  parts: number;
  /** MiB per layer, and of what goes along with the output. */
  layer: number[]; output: number; input: number;
  /** MiB of cache per layer for one token of context. */
  cache: number[];
}

export function facts(m: Model): Facts {
  const get = (k: string): Meta | undefined => m.meta.get(k), arch = String(get("general.architecture") ?? "");
  const num = (k: string, def = 0) => { const v = get(arch + "." + k); return typeof v === "number" ? v : def; };
  const layers = num("block_count"), layer = Array<number>(layers).fill(0);
  let output = 0, input = 0, params = 0, tied = true;
  for (const t of m.tensors) {
    const size = (t.bytes || 0) / MIB, blk = /^blk\.(\d+)\./.exec(t.name);
    params += t.elements;
    if (blk && +blk[1] < layers) layer[+blk[1]] += size;
    else if (t.name.startsWith("output")) { output += size; if (t.name === "output.weight") tied = false; }
    else input += size;
  }
  if (tied) output += (m.tensors.find(t => t.name === "token_embd.weight")?.bytes || 0) / MIB; // the same table is used as the output
  const width = num("embedding_length"), perLayer = (k: string, i: number, def: number) => { const v = get(arch + "." + k); return typeof v === "number" ? v : Array.isArray(v) ? v[i] ?? def : def; };
  const cache = layer.map((_, i) => {
    const heads = perLayer("attention.head_count", i, 0), kv = perLayer("attention.head_count_kv", i, heads);
    if (!heads) return 0;
    return kv * (num("attention.key_length", width / heads) + num("attention.value_length", width / heads)) * 2 / MIB; // 16-bit cache
  });
  return { arch, title: String(get("general.name") ?? m.source.name), params, layers, maxContext: num("context_length"), parts: Number(get("split.count") ?? 1) || 1, layer, output, input, cache };
}

export interface Share { gpu: GPU; free: number; need: number; layers: number }
export interface Plan { shares: Share[]; onGpu: number; total: number; cpu: number; /** MiB left free on every card. */ spare: number }

/** The fewest cards that hold the whole model, or as many layers as possible on all of them. */
export function plan(f: Facts, gpus: GPU[], o: Options): Plan {
  const rule = (g: GPU) => o.cards?.[g.id] ?? 0, room = (g: GPU, spare: number) => g.memTotal! - g.memUsed! - Math.max(spare, rule(g)), by = gpus.filter(g => rule(g) >= 0 && !g.lost && g.memTotal !== null && g.memUsed !== null);
  for (const spare of o.spare ? [o.spare] : SPARES) {
    by.sort((a, b) => room(b, spare) - room(a, spare));
    for (let n = o.all ? Math.max(1, by.length) : 1; n <= by.length; n++) {
      const p = spread(f, gpus, o, spare, new Set(by.slice(0, n)));
      if (p.onGpu === p.total) return p;
    }
  }
  return spread(f, gpus, o, o.spare || TIGHT, new Set(by));
}

/** Layers in order and evenly filled, the way llama.cpp splits a model. */
function spread(f: Facts, gpus: GPU[], o: Options, spare: number, use: Set<GPU>): Plan {
  const cards = gpus.filter(g => !g.lost && g.memTotal !== null && g.memUsed !== null).map(g => ({ gpu: g, free: use.has(g) ? Math.max(0, g.memTotal! - g.memUsed! - Math.max(spare, o.cards?.[g.id] ?? 0) - BUFFERS) : 0 }));
  // The output counts as one more layer, like in -ngl.
  const items = [...f.layer.map((w, i) => w + f.cache[i] * o.context * (o.small ? SMALL : 1)), f.output], total = items.length;
  const place = (n: number, fill: number) => {
    const shares: Share[] = cards.map(c => ({ ...c, need: 0, layers: 0 }));
    let c = 0;
    for (const size of items.slice(total - n)) {
      while (c < shares.length && shares[c].need + size > shares[c].free * fill) c++;
      if (c === shares.length) return null;
      shares[c].need += size; shares[c].layers++;
    }
    return shares;
  };
  let n = total, best: Share[] | null = null;
  for (; n > 0 && !best; n--) best = place(n, 1);
  if (best) n++;
  let lo = 0, hi = 1;
  for (let i = 0; best && i < 24; i++) { const mid = (lo + hi) / 2, s = place(n, mid); if (s) { best = s; hi = mid; } else lo = mid; }
  const cpu = items.slice(0, total - n).reduce((a, b) => a + b, 0) + f.input;
  return { shares: best ?? cards.map(c => ({ ...c, need: 0, layers: 0 })), onGpu: n, total, cpu, spare };
}

/** llama-server measures the cards itself and spreads the layers over them. Numbers of our own would switch that off. */
export function command(path: string, o: Options, spare: number) {
  const file = /^[\w./:\\-]+$/.test(path) ? path : `"${path}"`;
  return `llama-server -m ${file} -c ${o.context} -np 1 --fit on --fit-target ${spare}${o.small ? " -ctk q8_0 -ctv q8_0" : ""}${o.draft ? " --spec-type ngram-simple" : ""} -v`;
}
