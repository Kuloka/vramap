import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { isDemo } from "./feed";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, short } from "./gpu";
import { fileSource, open, type Model, type Source, type Tensor } from "./gguf";
import { command, facts, plan } from "./plan";
import { TYPES } from "./quant";
import type { Lang, Text } from "./text";
import type { State } from "./types";
import { Weights } from "./Weights";

/** One entry of /api/models, see ModelFile in models.go. */
interface Found { id: string; name: string; path: string; from: string; size: number }

const serverSource = (m: Found): Source => ({
  name: m.name, size: m.size, path: m.path,
  async read(at, len, step = 0, count = 1) {
    const r = await fetch(`api/weights?id=${m.id}&at=${at}&len=${len}&step=${step}&count=${count}`, { headers: { "X-Gpuboard": "1" } });
    if (!r.ok) throw new Error((await r.text()).trim());
    return new Uint8Array(await r.arrayBuffer());
  },
});

const GIB = 1 << 30;
interface Props { state: State | null; lang: Lang; L: Text; file: File | null; onFile: (f: File) => void; onClose: () => void }

export function Models({ state, lang, L, file, onFile, onClose }: Props) {
  const [found, setFound] = useState<Found[] | null>(null), [denied, setDenied] = useState(false);
  const [source, setSource] = useState<{ key: string; source: Source } | null>(null), [model, setModel] = useState<Model | null>(null), [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isDemo) return setFound([]);
    let off = false;
    fetch("api/models", { headers: { "X-Gpuboard": "1" } }).then(async r => { if (off) return; if (r.ok) setFound(await r.json()); else { setDenied(true); setFound([]); } }, () => { if (!off) setFound([]); });
    return () => { off = true; };
  }, []);
  useEffect(() => { if (file) setSource({ key: "file", source: fileSource(file) }); }, [file]);
  useEffect(() => {
    setModel(null); setError("");
    if (!source) return;
    let off = false;
    open(source.source).then(m => { if (!off) setModel(m); }, e => { if (!off) setError(String(e.message ?? e)); });
    return () => { off = true; };
  }, [source]);

  return (
    <Dialog title={L.models} L={L} onClose={onClose}>
      <div className="split">
        <div className="list">
          <button className="main file" onClick={() => input.current!.click()}><Glyph name="open" />{L.openFile}</button>
          <input ref={input} id="modelFile" type="file" accept=".gguf" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
          {file && <button aria-pressed={source?.key === "file"} onClick={() => setSource({ key: "file", source: fileSource(file) })}>{file.name}<small>{fmt(lang, file.size / GIB, 1)} {L.GB}</small></button>}
          {found?.map(m => <button key={m.id} title={m.path} aria-pressed={source?.key === m.id} onClick={() => setSource({ key: m.id, source: serverSource(m) })}>{m.name}<small>{fmt(lang, m.size / GIB, 1)} {L.GB}{m.from === "ollama" ? ", Ollama" : ""}</small></button>)}
          {!isDemo && (found === null ? <p>{L.reading}</p> : denied ? <p>{L.privateOnly}</p> : !found.length && <p>{L.noModels}</p>)}
        </div>
        <div className="scroll">
          {!source && <section><p>{L.pickModel}</p></section>}
          {error && <section><p className="bad">{L.badFile}: {error}</p></section>}
          {source && !model && !error && <section><p>{L.reading}</p></section>}
          {model && <ModelView key={source?.key + model.source.name} model={model} state={state} lang={lang} L={L} />}
        </div>
      </div>
    </Dialog>
  );
}

function ModelView({ model, state, lang, L }: { model: Model; state: State | null; lang: Lang; L: Text }) {
  const [tensor, setTensor] = useState<Tensor | null>(null);
  const f = useMemo(() => facts(model), [model]);
  const types = useMemo(() => [...new Set(model.tensors.map(t => t.type))].sort((a, b) => bits(b) - bits(a)), [model]);
  return (
    <>
      <section>
        <h3>{f.title}</h3>
        <dl className="facts">
          {([[L.arch, f.arch], [L.params, f.params >= 1e9 ? fmt(lang, f.params / 1e9, 1) + " B" : fmt(lang, f.params / 1e6, 0) + " M"], [L.lay, fmt(lang, f.layers)], [L.context, fmt(lang, f.maxContext)],
            [L.size, `${fmt(lang, model.source.size / GIB, 1)} ${L.GB}`], [L.types, types.map(t => TYPES[t]?.name ?? t).join(", ")]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
      </section>
      <Fit f={f} model={model} state={state} lang={lang} L={L} />
      <section>
        <h3>{L.weightsTitle}</h3>
        <p>{L.mapHelp}</p>
        <LayerMap model={model} selected={tensor} onSelect={setTensor} />
        <div className="legend">{types.map(t => <span key={t}><i style={{ background: shade(t) }} />{TYPES[t]?.name ?? t}</span>)}</div>
      </section>
      <section>{tensor ? <Weights key={tensor.name} model={model} tensor={tensor} lang={lang} L={L} /> : <p>{L.pickTensor}</p>}</section>
    </>
  );
}

function Fit({ f, model, state, lang, L }: { f: ReturnType<typeof facts>; model: Model; state: State | null; lang: Lang; L: Text }) {
  const [context, setContext] = useState(Math.min(8192, f.maxContext || 8192));
  if (f.parts > 1) return <section><h3>{L.fitTitle}</h3><p>{L.fitSplit}</p></section>;
  if (!f.layers || !state) return null;
  const p = plan(f, state.gpus, context), sizes = [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144].filter(n => n < f.maxContext).concat(f.maxContext || []);
  return (
    <section>
      <h3>{L.fitTitle}</h3>
      <div className="row">
        <span className="plain">{p.onGpu === p.total ? L.fitAll : p.onGpu ? L.fitPart : L.fitNone}. {L.lay}: {p.onGpu} {L.of} {p.total}</span>
        <select aria-label={L.context} value={context} onChange={e => setContext(+e.target.value)}>{[...new Set([...sizes, context])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{L.context} {fmt(lang, n)}</option>)}</select>
      </div>
      <div className="fit">
        {p.shares.map(s => [
          <span key={s.gpu.id}>GPU {s.gpu.index} {short(s.gpu.name)}</span>,
          <div key={s.gpu.id + "m"} className="meter"><i style={{ width: `${s.free ? Math.min(100, s.need / s.free * 100) : 0}%`, background: colorOf(state, s.gpu) }} /></div>,
          <span key={s.gpu.id + "n"} className="num">{gb(lang, s.need)} {L.of} {gb(lang, s.free)} {L.GB}, {L.layers} {s.layers}</span>,
        ])}
        <span>{L.onCpu}</span><div /><span className="num">{gb(lang, p.cpu)} {L.GB}</span>
      </div>
      <p>{isDemo && L.fitDemo + " "}{L.fitNote}</p>
      <h3>{L.command}</h3>
      <Command text={command(p, model.source.path ?? model.source.name + ".gguf", context)} L={L} />
    </section>
  );
}

const bits = (type: number) => { const t = TYPES[type]; return t ? t.bytes * 8 / t.block : 0; };
const shade = (type: number) => { const v = Math.round(62 + Math.min(1, Math.log2(Math.max(1, bits(type))) / 5) ** 1.6 * 150); return `rgb(${v},${v + 3},${v + 7})`; };

/** Every tensor of the model: layers across, kinds of tensors down. */
const LayerMap = memo(function LayerMap({ model, selected, onSelect }: { model: Model; selected: Tensor | null; onSelect: (t: Tensor) => void }) {
  const { kinds, width, others } = useMemo(() => {
    const kinds = new Map<string, Map<number, Tensor>>(), others: Tensor[] = [];
    let width = 0;
    for (const t of model.tensors) {
      const m = /^(.*?)blk\.(\d+)\.(.+)$/.exec(t.name);
      if (!m || +m[2] > 999) { others.push(t); continue; }
      const kind = m[1] + m[3].replace(/\.weight$/, "");
      if (!kinds.has(kind)) kinds.set(kind, new Map());
      kinds.get(kind)!.set(+m[2], t); width = Math.max(width, +m[2] + 1);
    }
    return { kinds: [...kinds], width, others };
  }, [model]);
  const first = kinds[0]?.[1].values().next().value, focusable = selected && kinds.some(([, r]) => [...r.values()].includes(selected)) ? selected : first;
  const box = useRef<HTMLDivElement>(null);
  // One stop for Tab, arrows move inside.
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key], at = (e.target as HTMLElement).dataset.at?.split(",").map(Number);
    if (!d || !at) return;
    e.preventDefault();
    for (let [r, c] = [at[0] + d[0], at[1] + d[1]]; r >= 0 && c >= 0 && r < kinds.length && c < width; r += d[0], c += d[1]) {
      const t = kinds[r][1].get(c);
      if (t) { onSelect(t); box.current!.querySelector<HTMLElement>(`[data-at="${r},${c}"]`)!.focus(); return; }
    }
  };
  return (
    <>
      <div className="map" ref={box} onKeyDown={key}>
        {kinds.map(([kind, row], r) => (
          <div key={kind}>
            <label title={kind}>{kind}</label>
            {Array.from({ length: width }, (_, c) => {
              const t = row.get(c);
              return t ? <button key={c} data-at={`${r},${c}`} tabIndex={t === focusable ? 0 : -1} title={t.name} aria-label={`${t.name}, ${TYPES[t.type]?.name ?? t.type}`} aria-pressed={t === selected} style={{ background: shade(t.type) }} onClick={() => onSelect(t)} /> : <i key={c} />;
            })}
          </div>
        ))}
      </div>
      <div className="others">{others.slice(0, 60).map(t => <button key={t.name} aria-pressed={t === selected} onClick={() => onSelect(t)}>{t.name}</button>)}</div>
    </>
  );
});
