import { useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { board } from "./board";
import { isDemo, type Snapshot } from "./feed";
import { Glyph, type GlyphName } from "./Glyph";
import { colorOf, cpuName, fmt, gb, has, isHot, placeOf, problems, ramText, short, when, type Whole } from "./gpu";
import { Work } from "./Chat";
import type { Target } from "./menus";
import { talk } from "./talk";
import type { Lang, Text } from "./text";
import type { Reading } from "./types";

interface Props { onMenu: (x: number, y: number, target: Target) => void; onModels: () => void; onHistory: () => void; onLog: () => void; onApi: () => void; id: string; state: Whole; history: Snapshot["history"]; lang: Lang; L: Text; onClose: () => void }

/** The details of one card. The parent gives it a key, so the side is chosen once per opening and stays. */
export function Panel({ id, state, history, lang, L, onClose, onMenu, onModels, onHistory, onLog, onApi }: Props) {
  const box = useRef<HTMLElement>(null), ai = useSyncExternalStore(talk.subscribe, talk.snapshot);
  useLayoutEffect(() => { box.current!.classList.toggle("west", board.onRight(id)); board.setRoom("panel", innerWidth > 1240 && !box.current!.classList.contains("west") ? 320 : 0); }, [id]);
  useLayoutEffect(() => () => board.setRoom("panel", 0), []);

  const rows: [GlyphName, string, string][] = [], notes: string[] = [];
  const add = (icon: GlyphName, k: string, v: string | false) => { if (v) rows.push([icon, k, v]); };
  const g = state.gpus.find(g => g.id === id), main = state.mains.find(m => m.id === (g?.home ?? id)) ?? state.mains[0], { model: m } = state, { host: h, old } = main;
  const linked = useSyncExternalStore(board.subscribe, () => g ? board.hostOf(g) : ""), away = !!g && linked !== g.home;
  const unit = (v: Reading, u: string) => has(v) ? v + u : L.noSensor;
  let title: string, chart: readonly Reading[] = [];

  if (g) {
    const d = placeOf(state, g);
    title = `GPU ${g.index}, ${short(g.name)}`;
    if (g.lost) add("pcie", L.pcie, L.noConn);
    else {
      add("temp", L.temp, unit(g.temp, " °C")); add("load", L.util, unit(g.util, "%"));
      add("hot", L.fan, g.fan === 0 ? L.stopped : unit(g.fan, "%"));
      add("power", L.power, has(g.power) && `${Math.round(g.power)}${has(g.powerLimit) ? ` ${L.of} ${Math.round(g.powerLimit)}` : ""} ${L.W}`);
      add("clock", L.clock, has(g.clock) && fmt(lang, g.clock) + " " + L.MHz);
      add("mem", L.mem, has(g.memUsed) && has(g.memTotal) && `${gb(lang, g.memUsed)} ${L.of} ${fmt(lang, g.memTotal / 1024)} ${L.GB}`);
      add("pcie", L.pcie, has(g.width) && `${has(g.gen) ? g.gen + ".0 " : ""}x${g.width}${has(g.widthMax) && g.width < g.widthMax ? ` ${L.of} x${g.widthMax}` : ""}`);
      if (d) { add("layers", L.lay, d.layers.replaceAll("-", "–")); add("weights", m?.source === "ollama" ? L.used : L.weights, gb(lang, d.weights) + " " + L.GB); add("kv", L.kv, d.kv > 0 && gb(lang, d.kv) + " " + L.GB); }
      chart = history.get(id) ?? [];
            notes.push(L.lineNote);
      if (!has(g.fan)) notes.push(L.fanNote);
      if (away) notes.unshift(L.byHandNote.replace("{m}", g.at || state.machine || L.thisPc));
    }
  } else if (id === main.id) {
    title = cpuName(h.cpu);
    if (state.mains.length > 1) add("link", L.machine, main.at || L.thisPc);
    add("temp", L.temp, has(h.cpuTemp) ? Math.round(h.cpuTemp) + " °C" : L.noSensor); add("load", L.util, has(h.cpuUtil) && Math.round(h.cpuUtil) + "%");
    if (id !== "cpu") add("mem", L.ram, ramText({ ...state, host: h }, L, lang));
  } else if (id === "ram") {
    title = L.ram; add("mem", L.ram, ramText(state, L, lang));
  } else {
    title = m?.name || L.model;
    if (m?.layersTotal) add("layers", L.onGpu, `${m.layersOnGpu} ${L.of} ${m.layersTotal}`);
    for (const d of m?.devices ?? []) add(d.gpu < 0 ? "mem" : "gpu", d.gpu < 0 ? d.device : "GPU " + d.gpu, `${gb(lang, d.weights)} ${L.GB}`);
    if (!m) notes.push(L.logHelp);
    if (m?.source === "ollama") notes.push(L.ollamaNote);
  }

  const { ramUsed, ramTotal } = h, share = g ? has(g.memUsed) && has(g.memTotal) ? g.memUsed / g.memTotal : null : (id === "ram" || id.startsWith("cpu ")) && has(ramUsed) && has(ramTotal) ? ramUsed / ramTotal : null;
  const seen = chart.filter(has), low = Math.min(...seen), high = Math.max(...seen), pad = Math.max(2, (10 - (high - low)) / 2);
  const y = (v: number) => (4 + 92 * (high + pad - v) / (high - low + pad * 2)).toFixed(1);
  const close = () => { onClose(); board.node(id).card?.focus(); };
  return (
    <aside id="panel" ref={box} style={{ "--c": g && (isHot(g) && !old ? "var(--hot)" : colorOf(state, g)) } as CSSProperties}>
      <button id="close" aria-label={L.close} onClick={close}><Glyph name="close" /></button>
      <h2>{title}</h2>
      {old > 0 && <p className="plain">{L.wasAt.replace("{t}", when(lang, old))}</p>}
      {g && !old && problems(state, L).filter(p => p.id === id).map(p => <p key={p.text} className={p.hot ? "trouble hot" : "trouble"}><Glyph name="warn" />{p.text}</p>)}
      <dl>{rows.flatMap(([icon, k, v]) => [<dt key={k}><Glyph name={icon} />{k}</dt>, <dd key={k + "="}>{v}</dd>,
        icon === "mem" && share !== null && <div key="meter" className="meter"><i style={{ width: `${share * 100}%` }} /></div>])}</dl>
      <div className="notes">
        {seen.length > 1 && (
          <figure>
            <figcaption><span>{L.tempLast}</span><span>{low === high ? low : `${low}–${high}`} °C</span></figcaption>
            <svg viewBox="0 0 119 100" preserveAspectRatio="none" aria-hidden="true">
              <polyline points={chart.map((v, i) => has(v) ? `${120 - chart.length + i},${y(v)}` : "").join(" ")} />
            </svg>
          </figure>
        )}
        {notes.map(t => <p key={t}>{t}</p>)}
        {id === "model" && !isDemo && !state.machine && <Work L={L} />}
        {(g || (id === "model" && m)) && <div className="row"><button onClick={onHistory}><Glyph name="history" />{g ? L.history : L.why}</button></div>}
        {id === "model" && <div className="row">{!isDemo && !state.machine && ai.models?.some(m => m.server === "ollama") && <button className="main" aria-haspopup="menu" disabled={!!ai.working} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.x, r.bottom + 4, { on: "pick" }); }}><Glyph name="swap" />{ai.models.some(m => m.loaded) ? L.swap : L.load2}</button>}<button className="main" onClick={onModels}><Glyph name="layers" />{L.lookInside}</button>{!isDemo && !state.machine && <button className="main" id="panelApi" onClick={onApi}><Glyph name="link" />{L.api}</button>}{!m && !isDemo && <button onClick={onLog}><Glyph name="log" />{L.log}</button>}</div>}
      </div>
    </aside>
  );
}
