import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { Float } from "./Float";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, has, short } from "./gpu";
import { Md } from "./Md";
import type { Target } from "./menus";
import { BACK, idOf, talk, type Message } from "./talk";
import type { Lang, Text } from "./text";
import type { State } from "./types";

type OpenMenu = (x: number, y: number, target: Target) => void;
const under = (e: MouseEvent, open: OpenMenu, target: Target) => { const r = e.currentTarget.getBoundingClientRect(); open(r.x, r.bottom + 4, target); };

/** The name of the chosen model. Opens the list that replaces it. */
export function ModelButton({ L, onMenu }: { L: Text; onMenu: OpenMenu }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), m = t.models?.find(m => idOf(m) === t.chosen);
  return (
    <button className="pick" title={L.swap} aria-label={`${L.swap}: ${m?.name ?? ""}`} aria-haspopup="menu" disabled={!t.models?.length || !!t.working} onClick={e => under(e, onMenu, { on: "pick" })}>
      {t.working ? <span className="bars" aria-hidden="true"><i /><i /><i /></span> : <i className={m?.loaded ? "led on" : "led"} title={m?.loaded ? L.ready : L.notLoaded} />}
      <span>{t.working || m?.name || L.model}</span><Glyph name="down" />
    </button>
  );
}

export function Chat({ state, lang, L, onClose, onMenu }: { state: State | null; lang: Lang; L: Text; onClose: () => void; onMenu: OpenMenu }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), { models, messages, busy, draft } = t;
  const input = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null);
  const known = !!models?.length, cards = state && !state.machine ? state.gpus : [];

  useEffect(() => { void talk.find(); }, []);
  useEffect(() => { if (known) input.current?.focus(); }, [known]);
  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [messages.length, busy, t.queued, t.working, t.problem]);

  const send = () => { if (draft.trim() && !busy && !t.working) { void talk.send(draft); talk.setDraft(""); input.current?.focus(); } };
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  const tools = <><ModelButton L={L} onMenu={onMenu} /><button id="chatMenu" aria-label={L.menu} title={L.menu} aria-haspopup="menu" onClick={e => under(e, onMenu, { on: "chat" })}><Glyph name="more" /></button></>;
  return (
    <Float name="chat" title={L.chat} tools={tools} L={L} onClose={onClose}>
      <div className="chat">
        {models && !models.length ? (
          <section className="empty"><Glyph name="chat" /><h3>{t.refused ? L.chatPrivate : L.chatNone}</h3>{!t.refused && <><p>{L.chatHow}</p><button className="main" onClick={() => void talk.find()}>{L.again}</button></>}</section>
        ) : <>
          {t.system !== null && <div className="rule"><textarea rows={1} value={t.system} placeholder={L.systemHint} aria-label={L.system} onChange={e => talk.setSystem(e.target.value)} /><button aria-label={L.remove} title={L.remove} onClick={() => talk.setSystem(null)}><Glyph name="close" /></button></div>}
          <div className="talk" ref={log} tabIndex={0} role="log" aria-label={L.chatTitle}>
            {!messages.length && !busy && t.queued === null && (
              <div className="hello"><h3>{L.helloTitle}</h3><p>{L.chatHello}</p>{state?.machine && <p>{L.chatHere}</p>}
                {[L.chatAsk, L.ask2, L.ask3].map(q => <button key={q} disabled={!models || !!t.working} onClick={() => void talk.send(q)}><span>{q}</span><Glyph name="next" /></button>)}
              </div>
            )}
            {messages.map((m, i) => <Said key={i} m={m} i={i} named={m.model !== messages.slice(0, i).findLast(x => x.model)?.model} lang={lang} L={L} />)}
            {busy && <Live box={log} L={L} />}
            {t.queued !== null && <><div className="user queued"><p>{t.queued}</p></div><div className="rest"><p>{L.waitCool.replace("{t}", String(talk.temp() ?? "")).replace("{b}", String(t.limit - BACK))}</p>
              <button className="main" onClick={() => void talk.send(t.queued!, true)}>{L.sendNow}</button><button onClick={() => { talk.setDraft(talk.cancel()); input.current?.focus(); }}>{L.cancel}</button></div></>}
            <Work L={L} />
          </div>
          <div className="say">
            <textarea ref={input} rows={1} value={draft} placeholder={L.chatType} aria-label={L.chatType} onChange={e => talk.setDraft(e.target.value)} onKeyDown={key} />
            <div className="tools">
              <button className={t.limit ? "cool set" : "cool"} title={t.limit ? L.coolOn.replace("{t}", String(t.limit)).replace("{b}", String(t.limit - BACK)) : L.cooldown} aria-label={L.cooldown} aria-haspopup="menu" onClick={e => under(e, onMenu, { on: "cooldown" })}><Glyph name="temp" />{t.limit > 0 && t.limit + " °C"}</button>
              <div className="cards">{cards.map(g => <span key={g.id} style={{ "--c": colorOf(state!, g) } as CSSProperties} title={`GPU ${g.index} ${short(g.name)}` + (has(g.memUsed) && has(g.memTotal) ? `, ${gb(lang, g.memUsed)} ${L.of} ${fmt(lang, g.memTotal / 1024)} ${L.GB}` : "")}>
                <i><b style={{ width: `${has(g.util) ? g.util : 0}%` }} /></i>{g.lost ? L.noConn : [cards.length > 1 ? `GPU ${g.index}` : short(g.name), has(g.util) && `${Math.round(g.util)}%`, has(g.temp) && `${g.temp}°`].filter(Boolean).join(" ")}</span>)}</div>
              {busy ? <button className="go stop" aria-label={L.stop} title={L.stop} onClick={() => talk.stop()}><Glyph name="stop" /></button>
                : <button className="go" aria-label={L.send} title={L.send} disabled={!draft.trim() || !t.chosen || t.queued !== null || !!t.working} onClick={send}><Glyph name="up" /></button>}
            </div>
          </div>
        </>}
      </div>
    </Float>
  );
}

const wrong = (e: string, L: Text) => e === "down" ? L.chatDown : e === "empty" ? L.chatEmpty : e === "later" ? L.unloadLater : /paused by a rule/.test(e) ? L.paused : /is measuring the model/.test(e) ? L.tuningNow : /^no model is running/.test(e) ? L.notRunning : L.engineWrong[e as keyof Text["engineWrong"]] ?? e;

/** What happens with loading, and what went wrong. */
export function Work({ L }: { L: Text }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot);
  if (t.working) return <p className="work" role="status"><span className="bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>{t.doing === "load" ? L.loading : L.unloading} {t.working}</p>;
  return t.problem ? <p className="work bad" role="status">{wrong(t.problem, L)}</p> : null;
}

function Said({ m, i, named, lang, L }: { m: Message; i: number; named: boolean; lang: Lang; L: Text }) {
  const [done, setDone] = useState(false);
  if (m.role === "user") return <div className="user" data-i={i} tabIndex={0}><p>{m.content}</p></div>;
  const facts = [named && m.model, m.stopped && L.chatStopped, m.speed && (m.tokens ?? 0) >= 20 && `${fmt(lang, m.speed, m.speed < 10 ? 1 : 0)} ${L.perSecond}`, m.first !== undefined && `${L.firstWord} ${fmt(lang, m.first, m.first < 1 ? 2 : 1)} ${L.sec}`, m.tokens && `${L.tokens}: ${fmt(lang, m.tokens)}`].filter(Boolean);
  const copy = async () => { try { await navigator.clipboard.writeText(m.content); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* the text can still be selected */ } };
  return (
    <div className="assistant" data-i={i} tabIndex={0}>
      {m.thought && <details><summary>{L.thoughts}</summary><p>{m.thought}</p></details>}
      <Md text={m.content} L={L} />
      {m.error && <p className="bad">{wrong(m.error, L)}</p>}
      {m.hot !== undefined && <p className="bad">{L.stoppedHot.replace("{t}", String(m.hot))}</p>}
      <div className="under">
        <small>{facts.map((f, k) => <span key={k}>{f}</span>)}</small>
        {m.content && <button aria-label={L.copy} title={L.copy} onClick={copy}><Glyph name={done ? "ok" : "copy"} /></button>}
        <button aria-label={L.askAgain} title={L.askAgain} onClick={() => { if (!talk.snapshot().busy) void talk.send(talk.back(i)); }}><Glyph name="again" /></button>
      </div>
    </div>
  );
}

/** The answer that is being written. Only this part is drawn again, about twelve times a second. */
function Live({ box, L }: { box: RefObject<HTMLDivElement | null>; L: Text }) {
  const [, again] = useState(0), low = useRef(true);
  useEffect(() => {
    let timer = 0;
    talk.onWord = () => { timer ||= window.setTimeout(() => { timer = 0; const l = box.current; low.current = !l || l.scrollHeight - l.scrollTop - l.clientHeight < 60; again(n => n + 1); }, 80); };
    return () => { talk.onWord = null; clearTimeout(timer); };
  }, []);
  useEffect(() => { const l = box.current; if (l && low.current) l.scrollTop = l.scrollHeight; });
  const a = talk.live;
  return (
    <div className="assistant live">
      {a?.content ? <div className="answer"><Md text={a.content} L={L} /></div> : a?.thought ? <p className="thinks">{a.thought}</p>
        : <p className="work"><span className="bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>{L.chatWait}</p>}
    </div>
  );
}
