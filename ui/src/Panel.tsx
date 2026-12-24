import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { board } from "./board";
import type { Snapshot } from "./feed";
import { colorOf, cpuName, fmt, gb, has, placeOf, ramText, short } from "./gpu";
import type { Lang, Text } from "./text";
import type { Reading, State } from "./types";

interface Props { id: string; state: State; history: Snapshot["history"]; lang: Lang; L: Text; onClose: () => void }

/** The details of one card. The parent gives it a key, so the side is chosen once per opening and stays. */
export function Panel({ id, state, history, lang, L, onClose }: Props) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { box.current!.classList.toggle("west", board.onRight(id)); }, [id]);

  const rows: [string, string][] = [], notes: string[] = [];
  const add = (k: string, v: string | false) => { if (v) rows.push([k, v]); };
  const { host: h, model: m } = state, g = state.gpus.find(g => g.id === id);
  const unit = (v: Reading, u: string) => has(v) ? v + u : L.noSensor;
  let title: string, chart: readonly Reading[] = [];

  if (g) {
    const d = placeOf(state, g);
    title = `GPU ${g.index}, ${short(g.name)}`;
    if (g.lost) add(L.pcie, L.noConn);
    else {
      add(L.temp, unit(g.temp, " °C")); add(L.util, unit(g.util, "%"));
      add(L.fan, g.fan === 0 ? L.stopped : unit(g.fan, "%"));
      add(L.power, has(g.power) && `${Math.round(g.power)}${has(g.powerLimit) ? ` ${L.of} ${Math.round(g.powerLimit)}` : ""} ${L.W}`);
      add(L.clock, has(g.clock) && fmt(lang, g.clock) + " MHz");
      add(L.mem, has(g.memUsed) && has(g.memTotal) && `${gb(lang, g.memUsed)} ${L.of} ${fmt(lang, g.memTotal / 1024)} ${L.GB}`);
      add(L.pcie, has(g.width) && `x${g.width}${has(g.widthMax) && g.width < g.widthMax ? ` ${L.of} x${g.widthMax}` : ""}${has(g.gen) ? `, ${L.gen} ${g.gen}` : ""}`);
      if (d) { add(L.lay, d.layers.replaceAll("-", "–")); add(L.weights, gb(lang, d.weights) + " " + L.GB); add(L.kv, d.kv > 0 && gb(lang, d.kv) + " " + L.GB); }
      chart = history.get(id) ?? [];
      notes.push(L.lineNote);
      if (!has(g.fan)) notes.push(L.fanNote);
    }
  } else if (id === "cpu") {
    title = cpuName(h.cpu);
    add(L.temp, has(h.cpuTemp) ? Math.round(h.cpuTemp) + " °C" : L.noSensor); add(L.util, has(h.cpuUtil) && Math.round(h.cpuUtil) + "%");
  } else if (id === "ram") {
    title = L.ram; add(L.ram, ramText(state, L, lang));
  } else {
    title = m?.name || L.model;
    if (m?.layersTotal) add(L.onGpu, `${m.layersOnGpu} ${L.of} ${m.layersTotal}`);
    for (const d of m?.devices ?? []) add(d.gpu < 0 ? d.device : "GPU " + d.gpu, `${gb(lang, d.weights)} ${L.GB}`);
    if (!m) notes.push(L.logHelp);
  }

  const close = () => { onClose(); board.node(id).card?.focus(); };
  return (
    <aside id="panel" ref={box} style={{ "--c": g && colorOf(state, g) } as CSSProperties}>
      <button id="close" aria-label={L.close} onClick={close}>×</button>
      <h2>{title}</h2>
      <dl>{rows.flatMap(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={k + "="}>{v}</dd>])}</dl>
      <div className="notes">
        {chart.length > 1 && (
          <svg viewBox="0 0 119 100" preserveAspectRatio="none" role="img" aria-label={L.tempLast}>
            <polyline points={chart.map((v, i) => has(v) ? `${120 - chart.length + i},${98 - Math.min(100, v) * .96}` : "").join(" ")} />
          </svg>
        )}
        {notes.map(t => <p key={t}>{t}</p>)}
      </div>
    </aside>
  );
}
