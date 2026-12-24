import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { board } from "./board";
import { Float } from "./Float";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, has, short } from "./gpu";
import { storage } from "./storage";
import type { Lang, Text } from "./text";
import type { State } from "./types";

interface ChatModel { server: string; name: string; bytes?: number; loaded?: boolean }
interface Message { role: "user" | "assistant"; content: string; thought?: string; model?: string; first?: number; speed?: number; tokens?: number; stopped?: boolean; error?: string }
interface Chunk { choices?: { delta?: { content?: string | null; reasoning?: string; reasoning_content?: string } }[]; usage?: { completion_tokens?: number } | null; timings?: { predicted_per_second?: number }; error?: { message?: string } | string }

const HEAD = { "X-Vramap": "1" }, idOf = (m: ChatModel) => m.server + " " + m.name;
/** The conversation lives until the page is closed, so the window can be shut to look at the board. */
let kept: Message[] = [];

export function Chat({ state, lang, L, onClose }: { state: State | null; lang: Lang; L: Text; onClose: () => void }) {
  const [models, setModels] = useState<ChatModel[] | null>(null), [refused, setRefused] = useState(false), [chosen, setChosen] = useState("");
  const [messages, setMessages] = useState(kept), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), answer = useRef<HTMLParagraphElement>(null), thought = useRef<HTMLParagraphElement>(null), wait = useRef<HTMLParagraphElement>(null);
  const stop = useRef<AbortController>(null);
  const keep = (m: Message[]) => { kept = m; setMessages(m); };

  const find = async () => {
    setModels(null);
    let list: ChatModel[] = [];
    try { const r = await fetch("api/chat", { headers: HEAD }); setRefused(r.status === 403); if (r.ok) list = await r.json() as ChatModel[]; } catch { /* the header says that vramap has stopped */ }
    const last = storage.get("chat");
    setModels(list); setChosen(idOf(list.find(m => m.loaded) ?? list.find(m => idOf(m) === last) ?? list[0] ?? { server: "", name: "" }));
  };
  useEffect(() => { void find(); return () => stop.current?.abort(); }, []);
  useEffect(() => { if (models?.length) input.current?.focus(); }, [models]);
  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [messages, busy]);

  const send = async (said: string) => {
    const model = models?.find(m => idOf(m) === chosen);
    if (!said.trim() || !model || stop.current) return;
    storage.set("chat", chosen);
    const before: Message[] = [...kept, { role: "user", content: said.trim() }], a: Message = { role: "assistant", content: "", model: model.name };
    keep(before); setText(""); setBusy(true);
    const abort = stop.current = new AbortController(), start = performance.now();
    let first = 0, end = 0, buffer = "", shown = 0, frame = 0;
    // The text goes straight into the page: React would redraw everything for every word.
    const show = () => {
      frame = 0;
      if (!answer.current || !log.current) return;
      const l = log.current, low = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
      // Everything that came since the last frame fades in together.
      if (a.content.length > shown) { const s = document.createElement("span"); s.textContent = a.content.slice(shown); shown = a.content.length; answer.current.append(s); }
      thought.current!.textContent = a.content ? "" : a.thought ?? "";
      wait.current!.hidden = !!(a.content || a.thought);
      if (low) l.scrollTop = l.scrollHeight;
    };
    const take = (line: string) => {
      if (!line.startsWith("data:") || line.includes("[DONE]")) return;
      const c = JSON.parse(line.slice(5)) as Chunk;
      if (c.error) throw new Error(typeof c.error === "string" ? c.error : c.error.message);
      const d = c.choices?.[0]?.delta, think = d?.reasoning_content ?? d?.reasoning ?? "";
      if (d?.content || think) { end = performance.now(); first ||= end; a.content += d?.content ?? ""; a.thought = (a.thought ?? "") + think; frame ||= requestAnimationFrame(show); if (!state?.machine) board.word(); }
      if (c.timings?.predicted_per_second) a.speed = c.timings.predicted_per_second;
      if (c.usage?.completion_tokens) a.tokens = c.usage.completion_tokens;
    };
    try {
      const r = await fetch("api/chat", { method: "POST", headers: HEAD, signal: abort.signal, body: JSON.stringify({ server: model.server, model: model.name, messages: before.filter(m => m.content).map(({ role, content }) => ({ role, content })) }) });
      if (!r.ok) throw new Error(r.status === 502 ? L.chatDown : (await r.text()).trim());
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        const lines = (buffer += value ?? "").split("\n"); buffer = done ? "" : lines.pop()!;
        lines.forEach(take);
        if (done) break;
      }
      if (!first) a.error = L.chatEmpty;
    } catch (e) {
      if (abort.signal.aborted) a.stopped = true; else a.error = e instanceof TypeError ? L.chatDown : (e as Error).message;
    }
    if (first) a.first = (first - start) / 1000;
    // llama.cpp reports its own speed. For others it is measured here: the first token is ready when the clock starts, so it is not counted.
    if (!a.speed && a.tokens && a.tokens > 1 && end > first) a.speed = (a.tokens - 1) / (end - first) * 1000;
    cancelAnimationFrame(frame); stop.current = null;
    keep([...before, a]); setBusy(false); input.current?.focus();
  };
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } };

  const where = (m: ChatModel) => m.server === "ollama" ? "Ollama" : m.server;
  const facts = (m: Message) => [m.stopped && L.chatStopped, m.speed && (m.tokens ?? 0) >= 20 && `${fmt(lang, m.speed, m.speed < 10 ? 1 : 0)} ${L.perSecond}`, m.first !== undefined && `${L.firstWord} ${fmt(lang, m.first, m.first < 1 ? 2 : 1)} ${L.sec}`, m.tokens && `${L.tokens}: ${fmt(lang, m.tokens)}`, m.model].filter(Boolean).join(", ");
  return (
    <Float name="chat" title={L.chatTitle} L={L} onClose={onClose}>
      <div className="chat">
        {models && !models.length ? (
          <section className="empty"><Glyph name="chat" /><h3>{refused ? L.chatPrivate : L.chatNone}</h3>{!refused && <><p>{L.chatHow}</p><button className="main" onClick={() => void find()}>{L.again}</button></>}</section>
        ) : <>
          <div className="with">
            <select aria-label={L.model} value={chosen} disabled={busy || !models} onChange={e => setChosen(e.target.value)}>
              {!models && <option>{L.reading}</option>}
              {models?.map(m => <option key={idOf(m)} value={idOf(m)}>{[m.name, m.bytes && `${fmt(lang, m.bytes / 2 ** 30, 1)} ${L.GB}`, where(m), m.loaded && L.loaded].filter(Boolean).join(", ")}</option>)}
            </select>
            {messages.length > 0 && <button disabled={busy} onClick={() => { keep([]); input.current?.focus(); }}>{L.clear}</button>}
          </div>
          <div className="talk" ref={log} tabIndex={0} role="log" aria-label={L.chatTitle}>
            {!messages.length && <div className="hello"><p>{L.chatHello}</p>{state?.machine && <p>{L.chatHere}</p>}<button className="main" disabled={!models} onClick={() => void send(L.chatAsk)}>{L.chatQuick}</button></div>}
            {messages.map((m, i) => (
              <div key={i} className={m.role}>
                {m.thought && <details><summary>{L.thoughts}</summary><p>{m.thought}</p></details>}
                {m.content && <p>{m.content}</p>}
                {m.error && <p className="bad">{m.error}</p>}
                {m.role === "assistant" && <small>{facts(m)}</small>}
              </div>
            ))}
            {busy && <div className="assistant live"><p className="thinks" ref={thought} /><p className="answer" ref={answer} /><p className="thinks wait" ref={wait}><span className="bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>{L.chatWait}</p></div>}
          </div>
          {state && !state.machine && state.gpus.length > 0 && (
            <ul className="cards">{state.gpus.map(g => <li key={g.id} style={{ "--c": colorOf(state, g) } as CSSProperties}><i><b style={{ width: `${has(g.util) ? g.util : 0}%` }} /></i>
              GPU {g.index} {short(g.name)}: {g.lost ? L.noConn : [has(g.util) && `${Math.round(g.util)}%`, has(g.memUsed) && has(g.memTotal) && `${gb(lang, g.memUsed)} ${L.of} ${fmt(lang, g.memTotal / 1024)} ${L.GB}`, has(g.temp) && `${g.temp} °C`].filter(Boolean).join(", ")}</li>)}</ul>
          )}
          <div className="say">
            <textarea ref={input} rows={2} value={text} placeholder={L.chatType} aria-label={L.chatType} onChange={e => setText(e.target.value)} onKeyDown={key} />
            {busy ? <button className="main" onClick={() => stop.current?.abort()}>{L.stop}</button> : <button className="main" disabled={!text.trim() || !chosen.trim()} onClick={() => void send(text)}>{L.send}</button>}
          </div>
        </>}
      </div>
    </Float>
  );
}
