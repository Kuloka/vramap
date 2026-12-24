// Where the numbers come from: /api/events of the real program, or the simulation.
import { Demo, type Scene } from "./demo";
import type { Reading, State } from "./types";

declare global { interface Window { VRAMAP_DEMO?: boolean } }

export const isDemo = !!window.VRAMAP_DEMO || new URLSearchParams(location.search).has("demo");

export interface Known { file: string; computers: { address: string; seen: number; cpu: string; gpus: string[] }[] }

export interface Snapshot {
  state: State | null;
  online: boolean;
  /** Temperatures of the last two minutes, by card id. */
  history: ReadonlyMap<string, readonly Reading[]>;
}

class Feed {
  readonly demo = new Demo();
  /** The minutes of the simulation before the page was opened. */
  readonly early: State[] = [];
  private now: Snapshot = { state: null, online: true, history: new Map() };
  private listeners = new Set<() => void>();

  constructor() {
    if (!isDemo) return;
    this.demo.read(location.hash.slice(1));
    for (let i = 300; i >= 0; i--) { const s = { ...this.demo.step(), time: Date.now() - i * 1000 }; this.early.push(s); if (i < 61) this.accept(s); }
    if (this.demo.lab.wire === "stopped") this.offline();
    if (location.hash === "#tour") { this.demo.scene = "idle"; for (let i = 0; i < 12; i++) this.accept(this.demo.step()); }
  }

  /** The landing page shows the board playing by itself: a model arrives, a card drops out and comes back. The first touch ends it. */
  private tour() {
    if (location.hash !== "#tour") return () => { };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, play = [["ok", 9000], ["lost", 5500], ["ok", 8500], ["hot", 8000], ["ok", 6000], ["idle", 4500]] as const;
    let i = 0, timer: ReturnType<typeof setTimeout>;
    const next = () => { const [scene, ms] = play[i++ % play.length]; this.demo.scene = scene; this.tick(); if (!still) timer = setTimeout(next, ms); };
    const end = () => { clearTimeout(timer); removeEventListener("pointerdown", end, true); removeEventListener("keydown", end, true); };
    timer = setTimeout(next, still ? 0 : 1800);
    addEventListener("pointerdown", end, true); addEventListener("keydown", end, true);
    return end;
  }

  /** One second of the simulation. */
  private tick = () => { const s = this.demo.step(); if (this.demo.lab.wire === "stopped") this.offline(); else this.accept(s); };

  // Both are passed to useSyncExternalStore, so they are bound.
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.now;

  /** Starts the updates and returns a function that stops them. */
  start() {
    if (isDemo) {
      const timer = setInterval(this.tick, 1000), end = this.tour();
      // A link to another server can be pasted into the same tab.
      const linked = () => { if (location.hash.slice(1) !== this.demo.code && this.demo.read(location.hash.slice(1))) this.tick(); };
      addEventListener("hashchange", linked);
      return () => { clearInterval(timer); end(); removeEventListener("hashchange", linked); };
    }
    const es = new EventSource("api/events");
    es.onmessage = e => this.accept(JSON.parse(e.data) as State);
    es.onerror = () => this.offline();
    return () => es.close();
  }

  /** Changes the simulated server. The address of the page follows, so it can be copied at any time. */
  lab(change: (d: Demo) => void) {
    change(this.demo);
    try { history.replaceState(null, "", "#" + this.demo.code); } catch { /* the page is shown inside another one that forbids it */ }
    this.tick();
  }
  setScene(scene: Scene) { this.lab(d => { d.scene = scene; }); }
  addCards(n: number) { this.lab(d => { d.n += n; }); }

  /** Shows another machine over SSH, or this one for "". Returns "", or the HTTP status: 400 is a bad address. */
  async setMachine(address: string) {
    try {
      const r = await fetch("api/machine", { method: "POST", headers: { "X-Vramap": "1" }, body: address });
      return r.ok ? "" : String(r.status);
    } catch { this.offline(); return ""; }
  }

  /** The machines this computer remembers, see store.go. */
  async machines(): Promise<Known> {
    try { const r = await fetch("api/machine", { headers: { "X-Vramap": "1" } }); if (r.ok) return await r.json() as Known; } catch { /* the header says that vramap has stopped */ }
    return { file: "", computers: [] };
  }
  /** Puts a machine beside the main one, or takes it off the board. */
  async beside(address: string, on: boolean) {
    if (isDemo) { this.lab(d => d.edit({ two: on })); return true; }
    try { return (await fetch("api/beside", { method: on ? "POST" : "DELETE", headers: { "X-Vramap": "1" }, body: address })).ok; } catch { this.offline(); return false; }
  }
  async forget(address: string) { try { await fetch("api/machine", { method: "DELETE", headers: { "X-Vramap": "1" }, body: address }); } catch { this.offline(); } }

  offline() { this.set({ ...this.now, online: false }); }

  private accept(s: State) {
    const state = { ...s, gpus: s.gpus ?? [] }, history = new Map(s.machine === (this.now.state?.machine ?? s.machine) ? this.now.history : []);
    for (const m of [state, ...s.beside ?? []]) if (!m.seen) for (const g of m.gpus ?? []) history.set(g.id, [...(history.get(g.id) ?? []), g.temp].slice(-120));
    this.set({ state, online: true, history });
  }
  private set(s: Snapshot) { this.now = s; for (const f of this.listeners) f(); }
}

export const feed = new Feed();
