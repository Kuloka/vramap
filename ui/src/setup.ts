// What the user has decided about starting models: options for the next start, profiles, rules, access for
// other programs and the search for the best options. engine.go, setup.go, access.go and tune.go do the work.
import { isDemo } from "./feed";
import { storage } from "./storage";

/** engineOptions in engine.go. Left out means that vramap decides. */
export interface Options { context: number; /** MiB to leave free on a card, by its ID. -1 keeps the model off it. */ cards?: Record<string, number>; spare?: number; all?: boolean; small?: boolean; draft?: boolean }
export interface Profile { name: string; options: Options }
export interface Rules { profiles: Profile[]; /** Minutes, 0 is never. */ idle: number; programs: { program: string; profile: string }[] }
export interface TuneRow { key: "auto" | "all" | "wide" | "small" | "draft"; options: Options; state: string; first: number; talk: number; low: number; high: number; code: number; cards: number; outside: number }
export interface Tune { state: "off" | "running" | "done" | "failed" | "stopped"; name: string; rows: TuneRow[]; best: number; left?: number }
export interface SetupState { options: Options; rules: Rules; access: { key: string; url: string; /** Leads only to /v1, "" while it is shut, see door.go. */ door?: string } | null; tune: Tune | null; /** Why the last change was not saved. */ problem: string }

const HEAD = { "X-Vramap": "1" };
export const KEEP = [1024, 2048, 4096, 8192, 16384], IDLE = [0, 5, 15, 30, 60, 120], SPARES = [256, 512, 1024, 2048, 4096];

function saved(): Options {
  try { const o = JSON.parse(storage.get("start") ?? "") as Options; if (o && typeof o.context === "number") return o; } catch { /* nothing saved */ }
  return { context: 8192 };
}
/** The same choice, whatever the order of the fields and the empty ones. */
export const sameOptions = (a: Options, b: Options) => {
  const key = (o: Options) => JSON.stringify([o.context, Object.entries(o.cards ?? {}).filter(([, v]) => v).sort(), o.spare || 0, !!o.all, !!o.small, !!o.draft]);
  return key(a) === key(b);
};

class Setup {
  private now: SetupState = { options: saved(), rules: { profiles: [], idle: 0, programs: [] }, access: null, tune: null, problem: "" };
  private listeners = new Set<() => void>();
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.now;
  private set(s: Partial<SetupState>) { this.now = { ...this.now, ...s }; for (const f of this.listeners) f(); }

  options(o: Partial<Options>) { const options = { ...this.now.options, ...o }; storage.set("start", JSON.stringify(options)); this.set({ options }); }
  /** Another set in place of all the options. */
  take(o: Options) { storage.set("start", JSON.stringify(o)); this.set({ options: o }); }
  card(id: string, keep: number) { const { [id]: _, ...cards } = this.now.options.cards ?? {}; this.options({ cards: keep ? { ...cards, [id]: keep } : cards }); }

  private async call(what: string, method = "GET", body?: unknown) {
    if (isDemo) return null;
    try {
      const r = await fetch("api/" + what, { method, headers: HEAD, body: body === undefined ? undefined : JSON.stringify(body) });
      if (r.ok) return await r.json() as unknown;
      this.set({ problem: (await r.text()).trim() });
    } catch { this.set({ problem: "down" }); }
    return null;
  }
  async load() {
    const [rules, access] = await Promise.all([this.call("setup"), this.call("access")]);
    this.set({ ...(rules ? { rules: rules as Rules } : {}), ...(access ? { access: access as SetupState["access"] } : {}), ...(rules ? { problem: "" } : {}) });
  }
  async save(r: Partial<Rules>) { const rules = await this.call("setup", "POST", { ...this.now.rules, ...r }); if (rules) this.set({ rules: rules as Rules, problem: "" }); }
  keep(name: string) { const p = { name, options: this.now.options }, l = this.now.rules.profiles; return this.save({ profiles: l.some(x => x.name === name) ? l.map(x => x.name === name ? p : x) : [...l, p] }); }
  /** Rules with this profile go too, otherwise they would do something else than before. */
  drop(name: string) { const { profiles, programs } = this.now.rules; return this.save({ profiles: profiles.filter(p => p.name !== name), programs: programs.filter(p => p.profile !== name) }); }
  async open(on: boolean) { const access = await this.call("access", on ? "POST" : "DELETE"); if (access) this.set({ access: access as SetupState["access"], problem: "" }); }

  private polling = false;
  async askTune() { const tune = await this.call("tune"); if (tune) this.set({ tune: tune as Tune }); if (this.now.tune?.state === "running") void this.follow(); }
  private async follow() {
    if (this.polling) return;
    this.polling = true;
    while (this.now.tune?.state === "running") { await new Promise(r => setTimeout(r, 700)); const tune = await this.call("tune"); if (!tune) break; this.set({ tune: tune as Tune }); }
    this.polling = false;
    const t = this.now.tune;
    if (t?.state === "done" && t.rows[t.best]) this.take(t.rows[t.best].options);
  }
  async search(id: string, longest: number, o: Options) {
    this.set({ problem: "" });
    const tune = await this.call("tune", "POST", { ...o, id, longest });
    if (tune) { this.set({ tune: tune as Tune }); void this.follow(); }
  }
  async stopTune() { const tune = await this.call("tune", "DELETE"); if (tune) this.set({ tune: tune as Tune }); }
}
export const setup = new Setup();
