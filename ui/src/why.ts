// Why the model answers slowly, from the readings of the last minutes. Every finding stands on a number that was
// read, and says it. What cannot be read is not guessed.
import type { Whole } from "./gpu.ts";
import type { Reading } from "./types.ts";

/** The same as in history.go. */
export interface CardSample { id: string; temp: Reading; fan: Reading; util: Reading; mem: Reading; power: Reading; clock: Reading; gen: Reading; width: Reading; hot?: boolean; lost?: boolean }
export interface Answer { first: number; speed: number; tokens: number; read?: number; other?: boolean; asleep?: boolean }
export interface Sample { t: number; cpu: Reading; ram: Reading; cards: CardSample[]; model?: string; engine?: string; busy?: number; answers?: Answer[] }
export interface CardInfo { id: string; index: number; name: string; machine?: string; memTotal: Reading; clockMax: Reading; widthMax: Reading }
export interface Trouble { id: number; kind: "lost" | "hot" | "failed" | "gone" | "cut"; card?: string; name?: string; what?: string; model?: string }

export type Key = "ram" | "hot" | "full" | "others" | "narrow" | "slept" | "first";
export interface Finding { key: Key; /** ID and number of the card. */ card?: string; index?: number; v: Record<string, number> }
export interface Why {
  findings: Finding[];
  /** Tokens a second, the middle one of the last answers, null without any. */
  speed: number | null; answers: number;
  /** Seconds with the model at work. Heat, lanes and other programs show only then. */
  work: number;
}

const RECENT = 5 * 60_000, NARROW = 4;
export const middle = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
const known = (l: Reading[]) => l.filter((v): v is number => typeof v === "number");

export function why(s: Whole, all: Sample[]): Why {
  const m = s.model, out: Finding[] = [], end = all.at(-1)?.t ?? 0;
  if (!m) return { findings: [], speed: null, answers: 0, work: 0 };
  // Only since the last start: other settings gave other numbers.
  const since = all.findLastIndex(x => x.engine === "starting" || x.engine === "tune" || !!x.model && x.model !== m.name), recent = all.slice(since + 1).filter(x => end - x.t <= RECENT && x.model === m.name);
  const own = s.gpus.filter(g => !g.at && !g.lost), placed = own.filter(g => m.devices.some(d => d.gpu === g.index)), cards = placed.length ? placed : own;
  const of = (x: Sample, id: string) => x.cards.find(c => c.id === id), load = (x: Sample) => Math.max(0, ...cards.map(g => of(x, g.id)?.util ?? 0));
  // Questions to a model started here all go through vramap. Those to another server do not, there the load tells.
  const ours = recent.some(x => x.engine === "ready"), work = recent.filter(x => x.busy ? load(x) >= 10 : !ours && load(x) >= 30);
  const answers = recent.flatMap(x => x.answers ?? []);

  const cpu = m.devices.filter(d => d.gpu < 0 && d.device.startsWith("CPU")).reduce((a, d) => a + d.weights + d.kv, 0), total = m.devices.reduce((a, d) => a + d.weights + d.kv, 0);
  const left = m.layersTotal ? m.layersTotal - m.layersOnGpu : 0, outside = m.layersTotal ? left > 0 : cpu > Math.max(512, total * .05);
  if (outside) out.push({ key: "ram", v: { mib: cpu, layers: left, total: m.layersTotal } });

  // Heat of the last minute of work, or heat that is there right now.
  for (const g of cards) {
    const seen = work.slice(-60).map(x => of(x, g.id)).filter(c => !!c), hot = seen.filter(c => c.hot);
    if (seen.length > 1 && (hot.length >= seen.length * .2 || seen.slice(-2).every(c => c.hot))) out.push({ key: "hot", card: g.id, index: g.index, v: { share: Math.round(hot.length / seen.length * 100), clock: middle(known(hot.map(c => c.clock))) ?? 0, max: g.clockMax ?? 0, temp: Math.max(...known(hot.map(c => c.temp)), 0) } });
  }
  for (const g of cards) if (g.memUsed && g.memTotal && g.memUsed / g.memTotal > .97) out.push({ key: "full", card: g.id, index: g.index, v: { used: g.memUsed, total: g.memTotal } });
  if (ours) for (const g of cards) {
    const quiet = recent.filter((x, i) => x.engine === "ready" && !x.busy && !recent[i - 1]?.busy && !x.answers).map(x => of(x, g.id)?.util ?? null), v = known(quiet), util = middle(v);
    if (v.length >= 5 && util !== null && util >= 20) out.push({ key: "others", card: g.id, index: g.index, v: { util: Math.round(util) } });
  }
  // On one card the lanes slow down only the loading: the answer does not leave the card.
  if (cards.length > 1 && placed.length !== 1 || outside) for (const g of cards) {
    const width = Math.max(0, ...known(work.map(x => of(x, g.id)?.width ?? null)));
    if (width && g.widthMax && width * NARROW <= g.widthMax) out.push({ key: "narrow", card: g.id, index: g.index, v: { width, max: g.widthMax } });
  }
  const slept = answers.filter(a => a.asleep).length, first = middle(answers.map(a => a.first));
  if (slept) out.push({ key: "slept", v: { n: slept } });
  if (first !== null && first > 1500) out.push({ key: "first", v: { sec: first / 1000, read: middle(answers.map(a => a.read ?? 0)) ?? 0 } });
  return { findings: out, speed: middle(answers.map(a => a.speed)), answers: answers.length, work: work.length };
}
