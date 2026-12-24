// Where the numbers come from: /api/events of the real program, or the simulation.
import { Demo, type Scene } from "./demo";
import type { Reading, State } from "./types";

declare global { interface Window { GPUBOARD_DEMO?: boolean } }

export const isDemo = !!window.GPUBOARD_DEMO || new URLSearchParams(location.search).has("demo");

export interface Snapshot {
  state: State | null;
  online: boolean;
  /** Temperatures of the last two minutes, by card id. */
  history: ReadonlyMap<string, readonly Reading[]>;
}

class Feed {
  readonly demo = new Demo();
  private now: Snapshot = { state: null, online: true, history: new Map() };
  private listeners = new Set<() => void>();

  constructor() {
    if (!isDemo) return;
    for (let i = 0; i < 61; i++) this.accept(this.demo.step());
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

  /** Shows another machine over SSH, or this one for "". Returns what went wrong, or "". */
  async setMachine(address: string) {
    try {
      const r = await fetch("api/machine", { method: "POST", headers: { "X-Gpuboard": "1" }, body: address });
      return r.ok ? "" : (await r.text()).trim() || String(r.status);
    } catch { this.offline(); return ""; }
  }

  offline() { this.set({ ...this.now, online: false }); }

  private accept(s: State) {
    const state = { ...s, gpus: s.gpus ?? [] }, history = new Map(this.now.history);
    for (const g of state.gpus) history.set(g.id, [...(history.get(g.id) ?? []), g.temp].slice(-120));
    this.set({ state, online: true, history });
  }
  private set(s: Snapshot) { this.now = s; for (const f of this.listeners) f(); }
}

export const feed = new Feed();
