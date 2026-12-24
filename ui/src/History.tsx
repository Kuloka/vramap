import { useEffect, useMemo, useState, useSyncExternalStore, type PointerEvent } from "react";
import { box } from "./box";
import { Dialog } from "./Dialog";
import { isDemo } from "./feed";
import { Glyph } from "./Glyph";
import { colorAt, fmt, gb, has, short, type Whole } from "./gpu";
import { setup } from "./setup";
import { talk } from "./talk";
import type { Lang, Text } from "./text";
import type { Reading } from "./types";
import { why, type CardSample, type CardInfo, type Finding, type Sample, type Trouble } from "./why";

const KINDS = ["temp", "util", "mem", "power"] as const;
type Kind = (typeof KINDS)[number];
const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

/** What a trouble was, in one line. */
export function named(e: Trouble, L: Text) {
  const what = e.kind === "failed" ? L.engineWrong[e.what as keyof Text["engineWrong"]] ?? `${L.engineWrong.other} ${e.what ?? ""}` : "";
  return fill(L.trouble[e.kind], { n: e.card ? short((e.name ?? "").replace(/^GPU (\d+) (NVIDIA )?(GeForce )?/, "GPU $1 ")) : e.name ?? "", w: what }) + (e.model && e.kind !== "failed" ? `. ${L.modelWas}: ${e.model}` : "");
}

/** The last minutes, the troubles, and why the model is slow. */
export function History({ state, lang, L, onClose, onModels, onRules, onCard }: { state: Whole | null; lang: Lang; L: Text; onClose: () => void; onModels: () => void; onRules: () => void; onCard: (id: string) => void }) {
  const b = useSyncExternalStore(box.subscribe, box.snapshot);
  useEffect(() => { const stop = box.watch(); return () => { stop(); void box.pick(null); }; }, []);
  useEffect(() => box.looked(), [b.events]);
  const tape = b.event ?? b;
  return (
    <Dialog title={L.history} L={L} onClose={onClose}>
      <div className="scroll">
        {b.problem ? <section><p className="plain">{b.problem === "private" ? L.historyPrivate : b.problem === "down" ? L.offline : L.historyNone}</p></section> : <>
          {!b.event && <Slow state={state} samples={b.samples} asking={b.asking} lang={lang} L={L} onModels={onModels} onRules={onRules} onCard={onCard} />}
          <section id="tape">
            <h3>{b.event ? named(b.event.event, L) : L.lastMinutes}</h3>
            {b.event && <div className="row"><button className="main" onClick={() => void box.pick(null)}><Glyph name="again" />{L.backToNow}</button></div>}
            {tape.samples.length < 2 || !tape.cards.length ? <p>{L.historyNone}</p> : <Tape key={b.event?.event.id ?? 0} samples={tape.samples} cards={tape.cards} event={b.event?.event ?? null} marks={b.event ? [b.event.event] : b.events} lang={lang} L={L} />}
          </section>
          <section id="troubles">
            <h3>{L.troubles}</h3>
            {b.events.length ? <ul className="known">{[...b.events].reverse().map(e => (
              <li key={e.id}><button aria-pressed={b.event?.event.id === e.id} onClick={() => void box.pick(e)}><span><Glyph name="warn" />{named(e, L)}</span><small>{stamp(lang, e.id)}</small></button>
                <button aria-label={`${L.remove}: ${named(e, L)}`} title={L.remove} onClick={() => void box.drop(e)}><Glyph name="close" /></button></li>))}</ul> : <p>{L.noTroubles}</p>}
            <p>{L.historyNote}</p>
          </section>
        </>}
      </div>
    </Dialog>
  );
}

const clock = (lang: Lang, t: number) => new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(t);
const stamp = (lang: Lang, t: number) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(t);

function Slow({ state, samples, asking, lang, L, onModels, onRules, onCard }: { state: Whole | null; samples: Sample[]; asking: boolean; lang: Lang; L: Text; onModels: () => void; onRules: () => void; onCard: (id: string) => void }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), [no, setNo] = useState("");
  useEffect(() => { void talk.find(); }, []);
  const w = useMemo(() => state && why(state, samples), [state, samples]), model = t.models?.find(m => m.loaded);
  if (!state?.model || !w) return <section id="why"><h3>{L.why}</h3><p>{state?.asleep ? L.asleepIdle : L.whyNoModel}</p></section>;
  const local = !isDemo && !state.machine, ours = state.model.source !== "ollama";
  const text = (f: Finding) => fill(f.key === "ram" && !f.v.layers ? L.slow.ramAll : f.key === "hot" && !f.v.clock ? L.slow.hotOnly : L.slow[f.key], { ...f.v, i: f.index ?? "", gb: gb(lang, f.v.mib ?? 0), used: gb(lang, f.v.used ?? 0), total: f.key === "full" ? fmt(lang, f.v.total / 1024) : f.v.total ?? "", clock: fmt(lang, f.v.clock ?? 0), max: f.key === "hot" ? fmt(lang, f.v.max) : f.v.max ?? "", sec: fmt(lang, f.v.sec ?? 0, 1), read: fmt(lang, f.v.read ?? 0) });
  const fix = (f: Finding) => {
    switch (f.key) {
      case "ram": case "full": return <button onClick={onModels}><Glyph name="layers" />{L.fixSettings}</button>;
      case "narrow": return local && ours && state.gpus.filter(g => !g.at).length > 1 && <button onClick={() => { setup.card(f.card!, -1); onModels(); }}><Glyph name="rules" />{L.fixWithout}</button>;
      case "hot": return <button onClick={() => onCard(f.card!)}><Glyph name="temp" />{L.details}</button>;
      case "others": case "slept": return local && <button onClick={onRules}><Glyph name="rules" />{L.rules}</button>;
      default: return null;
    }
  };
  return (
    <section id="why">
      <h3>{L.why}</h3>
      {w.speed !== null && <p className="plain">{state.model.name}: {fmt(lang, w.speed)} {L.tps}. {L.whyFrom.replace("{n}", String(w.answers))}</p>}
      {w.findings.length > 0 && <ol className="causes">{w.findings.map(f => <li key={f.key + (f.card ?? "")}><Glyph name="warn" /><div><p className="plain">{text(f)}</p>{fix(f)}</div></li>)}</ol>}
      {!w.findings.length && <p className="plain verdict"><Glyph name={w.work > 1 ? "ok" : "load"} /><span>{w.work > 1 ? L.whyFine : L.whyAsk}</span></p>}
      {w.findings.length > 0 && w.work < 2 && <p>{L.whyMore}</p>}
      {local && <div className="row"><button className="main" disabled={!model || asking || !!t.working || t.busy} onClick={() => { setNo(""); void box.ask(model!.server, model!.name, L.whyQuestion).then(setNo); }}><Glyph name="play" />{L.whyCheck}</button>
        <span role="status">{asking && <span className="work"><span className="bars" aria-hidden="true"><i /><i /><i /></span>{L.tuneMeasure}</span>}</span></div>}
      {no && <p className="bad">{no === "down" ? L.offline : no}</p>}
    </section>
  );
}

function Tape({ samples, cards, event, marks, lang, L }: { samples: Sample[]; cards: CardInfo[]; event: Trouble | null; marks: Trouble[]; lang: Lang; L: Text }) {
  const [kind, setKind] = useState<Kind>("temp"), [at, setAt] = useState<number | null>(event?.id ?? null);
  const t0 = samples[0].t, t1 = samples.at(-1)!.t, wide = Math.max(1000, t1 - t0), X = (t: number) => (t - t0) / wide * 1000;
  const value = (c: CardSample | undefined, i: CardInfo) => !c ? null : kind === "mem" ? has(c.mem) && has(i.memTotal) ? c.mem / i.memTotal * 100 : null : c[kind];
  const lines = useMemo(() => cards.map(i => samples.map(s => value(s.cards.find(c => c.id === i.id), i))), [samples, cards, kind]);
  const flat = lines.flat().filter(has), part = kind === "util" || kind === "mem", top = part ? 100 : Math.max(kind === "temp" ? 60 : 100, ...flat) * 1.05, low = part || kind === "power" ? 0 : Math.min(30, ...flat);
  const Y = (v: number) => 200 - (v - low) / (top - low) * 196;
  const path = (l: (number | null)[]) => l.map((v, i) => has(v) ? `${i && has(l[i - 1]) && samples[i].t - samples[i - 1].t < 5000 ? "L" : "M"}${X(samples[i].t).toFixed(1)} ${Y(v).toFixed(1)}` : "").join("");
  // Where the model was answering: a thin strip under the lines.
  const busy = samples.map((s, i) => s.busy && i ? `M${X(samples[i - 1].t).toFixed(1)} 199H${X(s.t).toFixed(1)}` : "").join("");
  const now = at === null ? samples.length - 1 : samples.reduce((a, s, i) => Math.abs(s.t - at) < Math.abs(samples[a].t - at) ? i : a, 0), s = samples[now];
  const point = (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); setAt(t0 + (e.clientX - r.left) / r.width * wide); };
  const unit = (v: Reading, u: string, d = 0) => has(v) ? fmt(lang, v, d) + u : "·";
  return (
    <>
      <div className="row kinds" role="group" aria-label={L.show}>{KINDS.map(k => <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}><Glyph name={k === "util" ? "load" : k} />{{ temp: L.temp, util: L.util, mem: L.mem, power: L.power }[k]}</button>)}</div>
      <figure className="tape">
        <span className="top">{fmt(lang, top)}{{ temp: " °C", util: "%", mem: "%", power: " " + L.W }[kind]}</span>
        <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true" onPointerDown={point} onPointerMove={point} onPointerLeave={() => setAt(event?.id ?? null)}>
          <path className="floor" d="M0 199.500H1000" /><path className="busy" d={busy} />
          {marks.filter(m => m.id >= t0 && m.id <= t1 + 1000).map(m => <path key={m.id} className={m.kind === "hot" ? "mark hot" : "mark"} d={`M${X(m.id)} 0V200`} />)}
          {cards.map((c, i) => <path key={c.id} d={path(lines[i])} style={{ stroke: colorAt(i) }} />)}
          <path className="cursor" d={`M${X(s.t)} 0V200`} />
        </svg>
        <input type="range" aria-label={L.moment} min={0} max={samples.length - 1} value={now} aria-valuetext={stamp(lang, s.t)} onChange={e => setAt(samples[+e.target.value].t)} />
        <figcaption><span>{clock(lang, t0)}</span><b>{stamp(lang, s.t)}</b><span>{clock(lang, t1)}</span></figcaption>
      </figure>
      <div className="tune"><table><thead><tr><th>{L.card}</th><th>{L.temp}</th><th>{L.util}</th><th>{L.fan}</th><th>{L.mem}</th><th>{L.power}</th><th>{L.clock}</th><th>{L.pcie}</th></tr></thead><tbody>
        {cards.map((i, n) => { const c = s.cards.find(c => c.id === i.id); return (
          <tr key={i.id}><td><i className="dot" style={{ background: colorAt(n) }} />{i.machine && i.machine + " "}GPU {i.index} {short(i.name)}</td>
            {!c || c.lost ? <td colSpan={7}>{L.noConn}</td> : <><td>{unit(c.temp, " °C")}</td><td>{unit(c.util, "%")}</td><td>{unit(c.fan, "%")}</td><td>{has(c.mem) ? `${gb(lang, c.mem)} ${L.GB}` : "·"}</td><td>{unit(c.power, " " + L.W)}</td><td>{unit(c.clock, " " + L.MHz)}</td><td>{has(c.width) ? "x" + c.width : "·"}</td></>}</tr>); })}
      </tbody></table></div>
      <p>{[s.model && `${L.model}: ${s.model}`, s.busy ? L.wasAnswering : "", has(s.cpu) && `CPU ${fmt(lang, s.cpu)}%`, has(s.ram) && `${L.ram} ${gb(lang, s.ram)} ${L.GB}`].filter(Boolean).join(", ")}</p>
    </>
  );
}
