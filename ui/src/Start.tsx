import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { board } from "./board";
import { Work } from "./Chat";
import { Command } from "./Dialog";
import { Glyph, Logo, PATHS } from "./Glyph";
import { colorOf, cpuName, fmt, has, ramText, short, type Whole } from "./gpu";
import { Icon } from "./Pictures";
import { idOf, LIMITS, talk } from "./talk";
import { LANGS, type Lang, type Text } from "./text";

const PANEL = 480, LAST = 3;

/** The first screen: what this is, then three short steps beside the board, which is already alive. */
export function Start({ step, state, lang, L, onStep, onLang, onConnect, onDone }: { step: number; state: Whole | null; lang: Lang; L: Text; onStep: (n: number) => void; onLang: (l: Lang) => void; onConnect: () => void; onDone: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [step]);
  useLayoutEffect(() => { const make = () => board.setRoom("west", step && innerWidth > 900 ? PANEL : 0); make(); addEventListener("resize", make); return () => removeEventListener("resize", make); }, [step]);
  useLayoutEffect(() => () => board.setRoom("west", 0), []);
  return (
    <section id="start" className={step ? "steps" : "first"} aria-label="vramap">
      <div className="over">
        <span className="brand"><Logo />vramap <small>beta</small></span>
        <span role="group" aria-label={L.language}>{LANGS.map(l => <button key={l.id} lang={l.code} aria-label={l.name} aria-pressed={l.id === lang} onClick={() => onLang(l.id)}>{l.short}</button>)}</span>
      </div>
      <div className="say1" key={step}>
        {step > 0 && <p className="count">{step} / {LAST}</p>}
        <h2 ref={title} tabIndex={-1}>{[L.start0, L.start1, L.start2, L.start3][step]}</h2>
        <p className="lead">{[L.lead0, L.lead1, L.lead2, L.lead3][step]}</p>
        {step === 1 && <Machine state={state} lang={lang} L={L} onConnect={onConnect} />}
        {step === 2 && <Model lang={lang} L={L} />}
        {step === 3 && <Heat L={L} />}
        <div className="go2">
          <button className="big1" onClick={() => step === LAST ? onDone() : onStep(step + 1)}>{step === 0 ? L.begin : step === LAST ? L.openBoard : L.further}</button>
          {step > 0 && <button onClick={() => onStep(step - 1)}>{L.before}</button>}
          {step < LAST && <button onClick={onDone}>{L.skip}</button>}
        </div>
      </div>
      {step === 0 && <Map />}
    </section>
  );
}

/** One model, three cards: what the program draws, in its simplest form. */
function Map() {
  const ends = [["#4f9fe6", 70], ["#3dbb9a", 250], ["#d97fae", 430]] as const;
  return (
    <svg className="map1" viewBox="0 0 600 520" aria-hidden="true">
      {ends.map(([c, y], i) => { const d = `M90 260C300 260 290 ${y + 20} 500 ${y + 20}`; return <g key={c} style={{ "--c": c, "--i": i } as CSSProperties}><path className="wire" pathLength={100} d={d} /><path className="spark" pathLength={100} d={d} /><path className="end" d={`M500 ${y - 20}h80v80h-80z`} /><path className="end sign" transform={`translate(516 ${y - 4}) scale(3)`} d={PATHS.gpu} /></g>; })}
      <path className="from" d="M10 220h80v80h-80z" /><path className="sign dark" transform="translate(26 236) scale(3)" d={PATHS.layers} />
    </svg>
  );
}

function Machine({ state, lang, L, onConnect }: { state: Whole | null; lang: Lang; L: Text; onConnect: () => void }) {
  const wait = !state || state.error === "connecting";
  return (
    <>
      {wait ? <p className="work"><span className="bars" aria-hidden="true"><i /><i /><i /></span>{state ? L.connecting : L.waiting}</p> : (
        <ul className="found">
          <li><Icon kind="cpu" /><b>{cpuName(state.host.cpu)}</b><span>{state.machine || L.thisPc}</span></li>
          <li><Glyph name="mem" /><b>{L.ram}</b><span>{ramText(state, L, lang)}</span></li>
          {state.gpus.map(g => <li key={g.id} style={{ "--c": colorOf(state, g) } as CSSProperties}><Glyph name="gpu" /><b>{short(g.name)}</b><span>{g.lost ? L.noConn : has(g.memTotal) ? `${fmt(lang, g.memTotal / 1024)} ${L.GB}` : ""}</span></li>)}
        </ul>
      )}
      {!wait && !state.gpus.length && <><p className="bad">{state.error === "ssh-failed" ? L.sshFailed : state.error === "nvidia-smi-failed" ? L.smiBad : state.error ? L.noSmi : L.none}</p><p>{L.check}</p><Command text="nvidia-smi -L" L={L} /></>}
      <button className="main" onClick={onConnect}><Glyph name="link" />{L.otherPc}</button>
    </>
  );
}

function Model({ lang, L }: { lang: Lang; L: Text }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), last = t.messages.at(-1);
  useEffect(() => { void talk.find(); }, []);
  if (!t.models) return <p className="work">{L.reading}</p>;
  if (!t.models.length) return <><p>{t.refused ? L.chatPrivate : L.chatHow}</p>{!t.refused && <button className="main" onClick={() => void talk.find()}><Glyph name="again" />{L.again}</button>}</>;
  return (
    <>
      <div className="pickOne" role="radiogroup" aria-label={L.model}>
        {t.models.map(m => <button key={idOf(m)} role="radio" aria-checked={idOf(m) === t.chosen} disabled={t.busy || !!t.working} onClick={() => talk.choose(idOf(m))}><i className={m.loaded ? "led on" : "led"} /><b>{m.name}</b><span>{[m.bytes && `${fmt(lang, m.bytes / 2 ** 30, 1)} ${L.GB}`, m.loaded && L.loaded].filter(Boolean).join(", ")}</span></button>)}
      </div>
      <div className="row">
        <button className="main" disabled={t.busy || !t.chosen || !!t.working || t.queued !== null} onClick={() => void talk.send(L.chatAsk)}><Glyph name="play" />{L.check1}</button>
        <span aria-live="polite">{t.busy ? L.chatWait : last?.role === "assistant" ? last.error ? <span className="bad">{L.chatDown}</span> : last.speed ? `${L.itAnswers}, ${fmt(lang, last.speed)} ${L.perSecond}` : L.itAnswers : ""}</span>
      </div>
      <Work L={L} />
    </>
  );
}

function Heat({ L }: { L: Text }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot);
  return <div className="heat" role="radiogroup" aria-label={L.cooldown}>{[0, ...LIMITS].map(l => <button key={l} role="radio" aria-checked={t.limit === l} onClick={() => talk.setLimit(l)}>{l ? `${l} °C` : L.off}</button>)}</div>;
}
