// The conversation with a model and the switches of the AI. It lives apart from the chat window,
// so an answer goes on when the window is closed, and the board can stop it.
import { board } from "./board";
import { feed, isDemo } from "./feed";
import { has } from "./gpu";
import type { Options } from "./setup";
import { storage } from "./storage";

export interface ChatModel { server: string; name: string; bytes?: number; loaded?: boolean }
/** engineState in engine.go. */
export interface Engine { available: boolean; state: "off" | "starting" | "ready" | "failed" | "asleep"; name?: string; context?: number; spare?: number; again?: boolean; problem?: string; /** Asleep because of "idle" or a program. */ why?: string; drafts?: boolean; options?: Options }
export interface Message { role: "user" | "assistant"; content: string; thought?: string; model?: string; first?: number; speed?: number; tokens?: number; stopped?: boolean; /** Stopped by the cooldown at this temperature. */ hot?: number; /** "down", "empty" or the words of the server. */ error?: string }
interface Chunk { choices?: { delta?: { content?: string | null; reasoning?: string; reasoning_content?: string } }[]; usage?: { completion_tokens?: number } | null; timings?: { predicted_per_second?: number }; error?: { message?: string } | string }

export interface TalkState {
  models: ChatModel[] | null;
  refused: boolean;
  chosen: string;
  messages: Message[];
  busy: boolean;
  /** What is typed and not sent yet. */
  draft: string;
  /** An instruction that goes before the conversation, null when there is none. */
  system: string | null;
  /** Cooldown temperature, 0 is off. */
  limit: number;
  /** The cards got to the limit and have not cooled down yet. */
  resting: boolean;
  /** A message that waits for the cards to cool down. */
  queued: string | null;
  /** The model that is being loaded or unloaded. */
  working: string;
  doing: "load" | "unload";
  /** What went wrong with loading: "down", "later" or the words of the server. */
  problem: string;
  /** The model started by vramap itself, null until it is asked. */
  engine: Engine | null;
}

const HEAD = { "X-Vramap": "1" };
export const LIMITS = [60, 65, 70, 75, 80, 85];
/** The work goes on when the hottest card is this much below the limit. */
export const BACK = 8;
export const idOf = (m: ChatModel) => m.server + " " + m.name;

class Talk {
  private now: TalkState = { models: null, refused: false, chosen: "", messages: [], busy: false, draft: "", system: null, limit: LIMITS.find(l => String(l) === storage.get("cooldown")) ?? 0, resting: false, queued: null, working: "", doing: "load", problem: "", engine: null };
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private heat = 0;
  /** The answer that is being written. The window shows it frame by frame, without React. */
  live: Message | null = null;
  onWord: (() => void) | null = null;

  constructor() { if (!isDemo) feed.subscribe(() => { this.cool(); const s = feed.snapshot().state; if (s?.asked && !s.machine) board.word(); }); }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.now;
  private set(s: Partial<TalkState>) { this.now = { ...this.now, ...s }; for (const f of this.listeners) f(); }

  async find() {
    if (isDemo) return;
    let models: ChatModel[] = [], refused = false;
    try { const r = await fetch("api/chat", { headers: HEAD }); refused = r.status === 403; if (r.ok) models = await r.json() as ChatModel[]; } catch { /* the header says that vramap has stopped */ }
    const last = storage.get("chat"), was = this.now.chosen;
    this.set({ models, refused, chosen: idOf(models.find(m => idOf(m) === was) ?? models.find(m => m.loaded) ?? models.find(m => idOf(m) === last) ?? models[0] ?? { server: "", name: "" }).trim() });
  }
  choose(chosen: string) { storage.set("chat", chosen); this.set({ chosen }); }
  setDraft(draft: string) { this.set({ draft }); }
  setSystem(system: string | null) { this.set({ system }); }
  setLimit(limit: number) { storage.set("cooldown", String(limit)); this.set({ limit, resting: false }); this.cool(); }

  /** The hottest card of this computer, null without sensors. */
  temp() { const s = feed.snapshot().state, t = s && !s.machine ? s.gpus.map(g => g.temp).filter(has) : []; return t.length ? Math.max(...t) : null; }
  private cool() {
    const { limit, resting, queued, busy } = this.now, t = this.temp();
    if (!limit || t === null) { if (resting) this.set({ resting: false }); }
    else if (t >= limit) { if (!resting) this.set({ resting: true }); if (busy && !this.heat) { this.heat = t; this.abort?.abort(); } }
    else if (resting && t <= limit - BACK) this.set({ resting: false });
    if (queued !== null && !this.now.resting && !busy) { this.set({ queued: null }); void this.send(queued); }
  }
  cancel() { const q = this.now.queued; this.set({ queued: null }); return q ?? ""; }

  stop() { this.abort?.abort(); }
  clear() { if (!this.now.busy) this.set({ messages: [], queued: null }); }
  remove(i: number) { if (!this.now.busy) this.set({ messages: this.now.messages.filter((_, k) => k !== i) }); }
  /** Goes back to the question at this place or before it, and returns it. */
  back(i: number) {
    let k = i;
    while (k > 0 && this.now.messages[k].role !== "user") k--;
    const said = this.now.messages[k]?.content ?? "";
    this.set({ messages: this.now.messages.slice(0, k) });
    return said;
  }

  private async callEngine(method = "GET", body?: string) {
    try {
      const r = await fetch("api/engine", { method, headers: HEAD, body });
      if (r.ok) this.set({ engine: await r.json() as Engine });
      return r.ok ? "" : (await r.text()).trim();
    } catch { return "down"; }
  }
  async askEngine() { if (!isDemo) await this.callEngine(); }
  /** Starts a model file over all cards. Models in Ollama make room first. */
  /** id is empty for the model that runs or sleeps now. */
  async launch(id: string, name: string, longest: number, o: Options) {
    if (this.now.working) return;
    this.stop(); this.set({ problem: "", working: name, doing: "load" });
    await this.find();
    for (const old of this.now.models?.filter(x => x.loaded && x.server === "ollama") ?? []) await this.order(old, "unload");
    this.set({ working: name, doing: "load" });
    const no = await this.callEngine("POST", JSON.stringify({ ...o, id, longest }));
    if (no) this.set({ engine: { available: true, state: "failed", name, problem: no } });
    await this.settled();
    if (this.now.engine?.state === "ready") this.set({ chosen: "vramap " + name });
    await this.find();
    this.set({ working: "" });
  }
  private async settled() { while (this.now.engine?.state === "starting") { await new Promise(r => setTimeout(r, 500)); if (await this.callEngine()) break; } }
  /** Stops the model started by vramap, also in the middle of the start. */
  async halt() { this.stop(); await this.callEngine("DELETE"); await this.find(); }

  private async order(m: ChatModel, doing: "load" | "unload") {
    this.set({ working: m.name, doing });
    if (m.server === "vramap") {
      const no = await this.callEngine(doing === "load" ? "PUT" : "DELETE"); // one that is asleep wakes up
      await this.settled(); await this.find();
      return no || (doing === "load" && this.now.engine?.state === "failed" ? this.now.engine.problem ?? "" : "");
    }
    try {
      const r = await fetch("api/model", { method: "POST", headers: HEAD, body: JSON.stringify({ model: m.name, action: doing }) });
      if (!r.ok) return r.status === 502 ? "down" : (await r.text()).trim();
    } catch { return "down"; }
    await this.find();
    if (doing === "unload") for (let i = 0; this.now.models?.some(x => idOf(x) === idOf(m) && x.loaded); i++) {
      if (i === 4) return "later";
      await new Promise(r => setTimeout(r, 400)); await this.find();
    }
    return "";
  }
  /** Loads a model or takes it out of memory. */
  async put(m: ChatModel, doing: "load" | "unload") {
    if (this.now.working) return;
    this.set({ problem: "" });
    const problem = await this.order(m, doing);
    this.set({ working: "", problem });
  }
  /** Puts a model in place of the ones that are loaded: takes them out first, so there is room for the new one. */
  async swap(m: ChatModel) {
    if (this.now.working) return;
    this.stop(); this.choose(idOf(m)); this.set({ problem: "" });
    if (m.server === "vramap" && !m.loaded) return this.put(m, "load");
    if (m.server !== "ollama") return;
    if (this.now.models?.some(x => x.server === "vramap")) await this.halt();
    this.choose(idOf(m));
    let problem = "";
    for (const old of this.now.models?.filter(x => x.loaded && x.server === "ollama" && x.name !== m.name) ?? []) problem ||= await this.order(old, "unload");
    if (!problem || problem === "later") problem = await this.order(m, "load") || problem;
    this.set({ working: "", problem });
  }

  /** force sends at once, whatever the cooldown says. */
  async send(said: string, force = false) {
    const model = this.now.models?.find(m => idOf(m) === this.now.chosen);
    said = said.trim();
    if (!said || !model || this.now.busy || this.now.working) return;
    if (this.now.resting && !force) return this.set({ queued: said });
    storage.set("chat", this.now.chosen);
    const before: Message[] = [...this.now.messages, { role: "user", content: said }], a: Message = this.live = { role: "assistant", content: "", model: model.name };
    const abort = this.abort = new AbortController(), start = performance.now();
    this.heat = force ? -1 : 0; // forced: the cooldown does not stop this answer
    this.set({ messages: before, queued: null, busy: true });
    let first = 0, end = 0, buffer = "";
    const take = (line: string) => {
      if (!line.startsWith("data:") || line.includes("[DONE]")) return;
      const c = JSON.parse(line.slice(5)) as Chunk;
      if (c.error) throw new Error(typeof c.error === "string" ? c.error : c.error.message);
      const d = c.choices?.[0]?.delta, think = d?.reasoning_content ?? d?.reasoning ?? "";
      if (d?.content || think) { end = performance.now(); first ||= end; a.content += d?.content ?? ""; a.thought = (a.thought ?? "") + think; this.onWord?.(); if (!feed.snapshot().state?.machine) board.word(); }
      if (c.timings?.predicted_per_second) a.speed = c.timings.predicted_per_second;
      if (c.usage?.completion_tokens) a.tokens = c.usage.completion_tokens;
    };
    try {
      const system = this.now.system?.trim(), talk = before.filter(m => m.content).map(({ role, content }) => ({ role: role as string, content }));
      if (system) talk.unshift({ role: "system", content: system });
      const r = await fetch("api/chat", { method: "POST", headers: HEAD, signal: abort.signal, body: JSON.stringify({ server: model.server, model: model.name, messages: talk }) });
      if (!r.ok) throw new Error(r.status === 502 ? "down" : (await r.text()).trim());
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        const lines = (buffer += value ?? "").split("\n"); buffer = done ? "" : lines.pop()!;
        lines.forEach(take);
        if (done) break;
      }
      if (!first) a.error = "empty";
    } catch (e) {
      if (abort.signal.aborted) { if (this.heat > 0) a.hot = this.heat; else a.stopped = true; } else a.error = e instanceof TypeError ? "down" : (e as Error).message;
    }
    if (first) a.first = (first - start) / 1000;
    // llama.cpp reports its own speed. For others it is measured here: the first token is ready when the clock starts, so it is not counted.
    if (!a.speed && a.tokens && a.tokens > 1 && end > first) a.speed = (a.tokens - 1) / (end - first) * 1000;
    this.abort = null; this.live = null;
    this.set({ messages: [...before, a], busy: false });
    void this.find();
  }
}

export const talk = new Talk();
