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
    for (let i = 300; i >= 0; i--) { const s = { ...this.demo.step(), time: Date.now() - i * 1000 }; this.early.push(s); if (i < 61) this.accept(s); }
  }

  // Both are passed to useSyncExternalStore, so they are bound.
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.now;

  /** Starts the updates and returns a function that stops them. */
  start() {
    if (isDemo) {
      const timer = setInterval(() => this.accept(this.demo.step()), 1000);
      return () => clearInterval(timer);
    }
    const es = new EventSource("api/events");
    es.onmessage = e => this.accept(JSON.parse(e.data) as State);
    es.onerror = () => this.offline();
    return () => es.close();
  }

  setScene(scene: Scene) { this.demo.scene = scene; this.accept(this.demo.step()); }
  addCards(d: number) { this.demo.n += d; this.accept(this.demo.step()); }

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
