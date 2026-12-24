// The black box: the last minutes of readings and the troubles that were written down, see history.go.
// The simulation records itself in the page.
import { feed, isDemo } from "./feed";
import { isHot } from "./gpu";
import { storage } from "./storage";
import type { State } from "./types";
import type { CardInfo, Sample, Trouble } from "./why";

export interface Tape { cards: CardInfo[]; samples: Sample[] }
export interface BoxState extends Tape { events: Trouble[]; /** The record of one trouble, null shows the last minutes. */ event: (Tape & { event: Trouble }) | null; /** A test question is being answered. */ asking: boolean; problem: string }

const HEAD = { "X-Vramap": "1" }, KEEP = 15 * 60_000;

function sampleOf(s: State): Sample {
  return { t: s.time, cpu: s.host.cpuUtil, ram: s.host.ramUsed, model: s.model?.name, engine: "ready", busy: s.model ? 1 : 0,
    cards: s.gpus.map(g => ({ id: g.id, temp: g.temp, fan: g.fan, util: g.util, mem: g.memUsed, power: g.power, clock: g.clock, gen: g.gen, width: g.width, hot: g.throttle, lost: g.lost })) };
}
const infoOf = (s: State): CardInfo[] => s.gpus.map(g => ({ id: g.id, index: g.index, name: g.name, memTotal: g.memTotal, clockMax: g.clockMax, widthMax: g.widthMax }));

class Box {
  private now: BoxState = { cards: [], samples: [], events: [], event: null, asking: false, problem: "" };
  private listeners = new Set<() => void>();
  private tapes = new Map<number, Tape>();
  private bad = new Set<string>();
  constructor() {
    if (!isDemo) return;
    this.now.samples = feed.early.map(sampleOf); this.now.cards = infoOf(feed.early.at(-1)!);
    feed.subscribe(() => this.play());
  }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.now;
  private set(s: Partial<BoxState>) { this.now = { ...this.now, ...s }; for (const f of this.listeners) f(); }

  /** One second of the simulation. */
  private play() {
    const s = feed.snapshot().state;
    if (!s || s.seen || s.time === this.now.samples.at(-1)?.t) return;
    const samples = [...this.now.samples, sampleOf(s)].slice(-900), cards = infoOf(s), events = [...this.now.events];
    for (const g of s.gpus) for (const [kind, on] of [["lost", g.lost], ["hot", isHot(g)]] as const) {
      const key = kind + g.id;
      if (on && !this.bad.has(key)) { const id = s.time + events.length; events.push({ id, kind, card: g.id, name: `GPU ${g.index} ${g.name}`, model: this.now.samples.at(-1)?.model }); this.tapes.set(id, { cards, samples }); }
      if (on) this.bad.add(key); else this.bad.delete(key);
    }
    this.set({ samples, cards, events: events.slice(-20) });
  }

  private loading = false;
  async load() {
    if (isDemo || this.loading) return;
    this.loading = true;
    try {
      const r = await fetch("api/history?after=" + (this.now.samples.at(-1)?.t ?? 0), { headers: HEAD });
      if (r.ok) {
        const d = await r.json() as Tape & { events: Trouble[] }, all = [...this.now.samples, ...d.samples], end = all.at(-1)?.t ?? 0;
        this.set({ cards: d.cards, events: d.events, samples: all.filter(x => end - x.t <= KEEP), problem: "" });
      } else this.set({ problem: r.status === 403 ? "private" : "none" });
    } catch { this.set({ problem: "down" }); }
    this.loading = false;
  }
  /** Follows the readings while the window is open. */
  watch() { void this.load(); const i = setInterval(() => void this.load(), 1000); return () => clearInterval(i); }

  async pick(e: Trouble | null) {
    if (!e) return this.set({ event: null });
    if (isDemo) return this.set({ event: { event: e, ...this.tapes.get(e.id)! } });
    try { const r = await fetch("api/history?event=" + e.id, { headers: HEAD }); if (r.ok) this.set({ event: await r.json() as BoxState["event"] }); else void this.load(); } catch { this.set({ problem: "down" }); }
  }
  async drop(e: Trouble) {
    if (!isDemo) try { await fetch("api/history?event=" + e.id, { method: "DELETE", headers: HEAD }); } catch { return this.set({ problem: "down" }); }
    this.set({ events: this.now.events.filter(x => x.id !== e.id), event: this.now.event?.event.id === e.id ? null : this.now.event });
  }

  /** Asks the model a question of a few seconds, only to see the cards at work. The answer is thrown away. */
  async ask(server: string, model: string, text: string) {
    if (this.now.asking) return "";
    this.set({ asking: true });
    let no = "";
    try {
      const r = await fetch("api/chat", { method: "POST", headers: HEAD, body: JSON.stringify({ server, model, messages: [{ role: "user", content: text }] }) });
      if (r.ok) await r.text(); else no = (await r.text()).trim();
      await new Promise(f => setTimeout(f, 1500)); // the last second has to be written down too
      await this.load();
    } catch { no = "down"; }
    this.set({ asking: false });
    return no;
  }

  /** The last trouble the user has not looked at. A closed vramap counts only if a model was in memory. */
  fresh(e: Trouble | undefined) { return !isDemo && e && e.id > Number(storage.get("looked") ?? 0) && (e.kind !== "cut" || !!e.model) ? e : null; }
  looked() { const id = Math.max(0, ...this.now.events.map(e => e.id)); if (!isDemo && id > Number(storage.get("looked") ?? 0)) { storage.set("looked", String(id)); this.set({}); } }
}
export const box = new Box();
