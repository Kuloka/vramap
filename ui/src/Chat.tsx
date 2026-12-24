import { useEffect, useRef, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { Float } from "./Float";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, has, short } from "./gpu";
import { BACK, idOf, talk, type ChatModel, type Message } from "./talk";
import type { Lang, Text } from "./text";
import type { State } from "./types";

export function Chat({ state, lang, L, onClose, onMenu }: { state: State | null; lang: Lang; L: Text; onClose: () => void; onMenu: (x: number, y: number) => void }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), { models, messages, busy, draft } = t;
  const input = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), answer = useRef<HTMLParagraphElement>(null), thought = useRef<HTMLParagraphElement>(null), wait = useRef<HTMLParagraphElement>(null);
  const known = !!models?.length;

  useEffect(() => { void talk.find(); }, []);
  useEffect(() => { if (known) input.current?.focus(); }, [known]);
  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [messages.length, busy, t.queued]);
  // The text goes straight into the page: React would redraw everything for every word.
  useEffect(() => {
    if (!busy) return;
    let shown = 0, frame = 0;
    const show = () => {
      frame = 0;
      const a = talk.live, l = log.current;
      if (!a || !l || !answer.current) return;
      const low = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
      // Everything that came since the last frame fades in together.
      if (a.content.length > shown) { const s = document.createElement("span"); s.textContent = a.content.slice(shown); shown = a.content.length; answer.current.append(s); }
      thought.current!.textContent = a.content ? "" : a.thought ?? "";
      wait.current!.hidden = !!(a.content || a.thought);
      if (low) l.scrollTop = l.scrollHeight;
    };
    talk.onWord = () => { frame ||= requestAnimationFrame(show); };
    show();
    return () => { talk.onWord = null; cancelAnimationFrame(frame); };
  }, [busy]);

  const send = () => { if (draft.trim() && !busy) { void talk.send(draft); talk.setDraft(""); input.current?.focus(); } };
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  const where = (m: ChatModel) => m.server === "ollama" ? "Ollama" : m.server;
  const wrong = (e: string) => e === "down" ? L.chatDown : e === "empty" ? L.chatEmpty : e === "later" ? L.unloadLater : e;
  const facts = (m: Message) => [m.stopped && L.chatStopped, m.speed && (m.tokens ?? 0) >= 20 && `${fmt(lang, m.speed, m.speed < 10 ? 1 : 0)} ${L.perSecond}`, m.first !== undefined && `${L.firstWord} ${fmt(lang, m.first, m.first < 1 ? 2 : 1)} ${L.sec}`, m.tokens && `${L.tokens}: ${fmt(lang, m.tokens)}`, m.model].filter(Boolean).join(", ");
  return (
    <Float name="chat" title={L.chatTitle} L={L} onClose={onClose}>
      <div className="chat">
        {models && !models.length ? (
          <section className="empty"><Glyph name="chat" /><h3>{t.refused ? L.chatPrivate : L.chatNone}</h3>{!t.refused && <><p>{L.chatHow}</p><button className="main" onClick={() => void talk.find()}>{L.again}</button></>}</section>
        ) : <>
          <div className="with">
            <select aria-label={L.model} value={t.chosen} disabled={busy || !models} onChange={e => talk.choose(e.target.value)}>
              {!models && <option>{L.reading}</option>}
              {models?.map(m => <option key={idOf(m)} value={idOf(m)}>{[m.name, m.bytes && `${fmt(lang, m.bytes / 2 ** 30, 1)} ${L.GB}`, where(m), m.loaded && L.loaded].filter(Boolean).join(", ")}</option>)}
            </select>
            <button id="chatMenu" aria-label={L.menu} title={L.menu} aria-haspopup="menu" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.x, r.bottom + 4); }}><Glyph name="more" /></button>
          </div>
          {t.system !== null && <div className="rule"><textarea rows={2} value={t.system} placeholder={L.systemHint} aria-label={L.system} onChange={e => talk.setSystem(e.target.value)} /><button aria-label={L.remove} title={L.remove} onClick={() => talk.setSystem(null)}><Glyph name="close" /></button></div>}
          <div className="talk" ref={log} tabIndex={0} role="log" aria-label={L.chatTitle}>
            {!messages.length && <div className="hello"><p>{L.chatHello}</p><p>{L.menuHint}</p>{state?.machine && <p>{L.chatHere}</p>}<button className="main" disabled={!models} onClick={() => void talk.send(L.chatAsk)}>{L.chatQuick}</button></div>}
            {messages.map((m, i) => (
              <div key={i} className={m.role} data-i={i} tabIndex={0}>
                {m.thought && <details><summary>{L.thoughts}</summary><p>{m.thought}</p></details>}
                {m.content && <p>{m.content}</p>}
                {m.error && <p className="bad">{wrong(m.error)}</p>}
                {m.hot !== undefined && <p className="bad">{L.stoppedHot.replace("{t}", String(m.hot))}</p>}
                {m.role === "assistant" && <small>{facts(m)}</small>}
              </div>
            ))}
            {busy && <div className="assistant live"><p className="thinks" ref={thought} /><p className="answer" ref={answer} /><p className="thinks wait" ref={wait}><span className="bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>{L.chatWait}</p></div>}
            {t.queued !== null && <><div className="user queued"><p>{t.queued}</p></div><div className="rest"><p>{L.waitCool.replace("{t}", String(talk.temp() ?? "")).replace("{b}", String(t.limit - BACK))}</p>
              <button className="main" onClick={() => void talk.send(t.queued!, true)}>{L.sendNow}</button><button onClick={() => { talk.setDraft(talk.cancel()); input.current?.focus(); }}>{L.cancel}</button></div></>}
            {(t.working || t.problem) && <p className={t.working ? "thinks" : "bad"}>{t.working ? `${L.working}: ${t.working}` : wrong(t.problem)}</p>}
          </div>
          {state && !state.machine && state.gpus.length > 0 && (
            <ul className="cards">{state.gpus.map(g => <li key={g.id} style={{ "--c": colorOf(state, g) } as CSSProperties}><i><b style={{ width: `${has(g.util) ? g.util : 0}%` }} /></i>
              GPU {g.index} {short(g.name)}: {g.lost ? L.noConn : [has(g.util) && `${Math.round(g.util)}%`, has(g.memUsed) && has(g.memTotal) && `${gb(lang, g.memUsed)} ${L.of} ${fmt(lang, g.memTotal / 1024)} ${L.GB}`, has(g.temp) && `${g.temp} °C`].filter(Boolean).join(", ")}</li>)}
              {t.limit > 0 && <li>{L.coolOn.replace("{t}", String(t.limit)).replace("{b}", String(t.limit - BACK))}</li>}</ul>
          )}
          <div className="say">
            <textarea ref={input} rows={2} value={draft} placeholder={L.chatType} aria-label={L.chatType} onChange={e => talk.setDraft(e.target.value)} onKeyDown={key} />
            {busy ? <button className="main" onClick={() => talk.stop()}><Glyph name="stop" />{L.stop}</button> : <button className="main" disabled={!draft.trim() || !t.chosen || t.queued !== null} onClick={send}>{L.send}</button>}
          </div>
        </>}
      </div>
    </Float>
  );
}
