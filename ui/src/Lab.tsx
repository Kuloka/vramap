import { useState } from "react";
import { KINDS, MODELS, MOST, ROOM, TROUBLES, WIRES, type KindId, type ModelId, type Trouble, type Wire } from "./demo";
import { feed } from "./feed";
import { Float } from "./Float";
import { Glyph } from "./Glyph";
import { colorOf, fmt, problems, short, type Whole } from "./gpu";
import type { Lang, Text } from "./text";

/** The playground: any server out of parts, with any trouble. Works only in the simulation. */
export function Lab({ state, status, bad, lang, L, onSelect, onClose }: { state: Whole | null; /** What the header says. */ status: string; bad: boolean; lang: Lang; L: Text; onSelect: (id: string) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(""), { lab } = feed.demo, m = state?.model, said = state ? problems(state, L) : [];
  const share = async () => { try { await navigator.clipboard.writeText(location.href); setCopied(feed.demo.code); } catch { /* the address bar has the same link */ } };
  const fresh = copied === feed.demo.code;
  return (
    <Float title={L.lab} name="lab" L={L} onClose={onClose}>
      <div className="lab">
        <section>
          <h3>{L.labCards}</h3>
          <ul>{lab.cards.map((c, i) => (
            <li key={c.id}>
              <i style={{ background: state?.gpus[i] ? colorOf(state, state.gpus[i]) : undefined }} /><span>{i}</span>
              <select className="kind" aria-label={`GPU ${i}: ${L.labKind}`} value={c.kind} onChange={e => feed.lab(d => d.card(c.id, { kind: e.target.value as KindId }))}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{short(v.name)}, {fmt(lang, v.mem / 1024)} {L.GB}</option>)}</select>
              <select className="trouble" aria-label={`GPU ${i}: ${L.labTrouble}`} value={c.trouble} onChange={e => feed.lab(d => d.card(c.id, { trouble: e.target.value as Trouble }))}>
                {TROUBLES.map(t => <option key={t} value={t}>{L.labTroubles[t]}</option>)}</select>
              <button aria-label={`${L.remove}: GPU ${i}`} title={L.remove} disabled={lab.cards.length === 1} onClick={() => feed.lab(d => d.remove(c.id))}><Glyph name="close" /></button>
            </li>))}</ul>
          <button className="main" id="labAdd" disabled={lab.cards.length === MOST} onClick={() => feed.addCards(1)}><Glyph name="plus" />{L.labAdd}</button>
        </section>
        <section>
          <h3>{L.model}</h3>
          <div className="pair">
            <select id="labModel" aria-label={L.model} value={lab.model} onChange={e => feed.lab(d => d.edit({ model: e.target.value as ModelId | "" }))}>
              <option value="">{L.labNoModel}</option>{Object.entries(MODELS).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select>
            <select id="labSplit" aria-label={L.cardsUse} value={lab.all ? "all" : ""} disabled={!lab.model} onChange={e => feed.lab(d => d.edit({ all: !!e.target.value }))}><option value="all">{L.labAll}</option><option value="">{L.labFew}</option></select>
          </div>
          {lab.model && <p id="labFit">{m ? `${L.onGpu}: ${m.layersOnGpu} ${L.of} ${m.layersTotal}.${m.layersOnGpu < m.layersTotal ? " " + L.labOutside : ""}` : L.labStopped}</p>}
        </section>
        <section className="slide">
          <label htmlFor="labLoad">{L.util}</label><input type="range" id="labLoad" min={0} max={100} step={5} value={lab.load} onChange={e => feed.lab(d => d.edit({ load: +e.target.value }))} /><span>{lab.load}%</span>
          <label htmlFor="labRoom">{L.labRoom}</label><input type="range" id="labRoom" min={ROOM[0]} max={ROOM[1]} value={lab.room} onChange={e => feed.lab(d => d.edit({ room: +e.target.value }))} /><span>{lab.room} °C</span>
        </section>
        <section>
          <h3>{L.labWire}</h3>
          <select id="labWire" aria-label={L.labWire} value={lab.wire} onChange={e => feed.lab(d => d.edit({ wire: e.target.value as Wire }))}>{WIRES.map(w => <option key={w} value={w}>{L.labWires[w]}</option>)}</select>
          <label className="tick"><input type="checkbox" id="labTwo" checked={lab.two} onChange={e => feed.lab(d => d.edit({ two: e.target.checked }))} />{L.labTwo}</label>
        </section>
        <section id="labSays">
          <h3>{L.labSays}</h3>
          {said.length && status === said[0].text ? <ul>{said.map(p => <li key={p.id + p.text}><button className={p.hot ? "says hot" : "says"} onClick={() => onSelect(p.id)}><Glyph name="warn" /><span>{p.text}</span></button></li>)}</ul>
            : <p className={bad ? "bad" : "plain"}>{status}</p>}
        </section>
        <section>
          <div className="row">
            <button className="main" id="labShare" onClick={share}><Glyph name={fresh ? "ok" : "copy"} />{fresh ? L.copied : L.labShare}</button>
            <button id="labReset" onClick={() => feed.lab(d => d.reset())}><Glyph name="again" />{L.labReset}</button>
          </div>
          <p>{L.labNote}</p>
        </section>
      </div>
    </Float>
  );
}
