import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { isDemo } from "./feed";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, short } from "./gpu";
import { canPreview, fileSource, open, type Model, type Source, type Tensor } from "./gguf";
import { command, facts, plan } from "./plan";
import { TYPES } from "./quant";
import { Work } from "./Chat";
import { talk } from "./talk";
import type { Lang, Text } from "./text";
import type { State } from "./types";
import { Weights } from "./Weights";

/** One entry of /api/models, see ModelFile in models.go. */
interface Found { id: string; name: string; path: string; from: string; size: number }

const serverSource = (m: Found): Source => ({
  name: m.name, size: m.size, path: m.path,
  async read(at, len, step = 0, count = 1) {
    const r = await fetch(`api/weights?id=${m.id}&at=${at}&len=${len}&step=${step}&count=${count}`, { headers: { "X-Vramap": "1" } });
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
  const loaded = (m: Found) => m.from === "ollama" && state?.model?.source === "ollama" && state.model.name.split(" + ").includes(m.name);

  useEffect(() => {
    if (isDemo) return setFound([]);
    let off = false;
    fetch("api/models", { headers: { "X-Vramap": "1" } }).then(async r => { if (off) return; if (r.ok) setFound(await r.json()); else { setDenied(true); setFound([]); } }, () => { if (!off) setFound([]); });
    return () => { off = true; };
  }, []);
  // Something useful at once: the model that is loaded now, or else the first one.
  useEffect(() => {
    if (source || file || !found?.length) return;
    const m = found.find(m => loaded(m)) ?? found[0];
    setSource({ key: m.id, source: serverSource(m) });
  }, [found]);
  useEffect(() => { if (file) setSource({ key: "file", source: fileSource(file) }); }, [file]);
  useEffect(() => {
    setModel(null); setError("");
    if (!source) return;
    let off = false;
    open(source.source).then(m => { if (!off) setModel(m); }, e => { if (!off) setError(String(e.message ?? e)); });
    return () => { off = true; };
  }, [source]);

  return (
    <Dialog title={L.models} small={isDemo && !file} L={L} onClose={onClose}>
      <div className={isDemo && !file ? "split alone" : "split"}>
        <div className="list">
          {(!isDemo || file) && <button className="main file" onClick={() => input.current!.click()}><Glyph name="open" />{L.openFile}</button>}
          <input ref={input} id="modelFile" type="file" accept=".gguf" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
          {file && <button aria-pressed={source?.key === "file"} onClick={() => setSource({ key: "file", source: fileSource(file) })}>{file.name}<small>{fmt(lang, file.size / GIB, 1)} {L.GB}</small></button>}
          {found?.map(m => <button key={m.id} title={m.path} aria-pressed={source?.key === m.id} onClick={() => setSource({ key: m.id, source: serverSource(m) })}>{m.name}<small>{fmt(lang, m.size / GIB, 1)} {L.GB}{m.from === "ollama" ? ", Ollama" : ""}{loaded(m) ? ", " + L.loaded : ""}</small></button>)}
          {!isDemo && (found === null ? <p>{L.reading}</p> : denied ? <p>{L.privateOnly}</p> : !found.length && <p>{L.noModels}</p>)}
        </div>
        <div className="scroll">
          {!source && (isDemo || found?.length === 0) && <section className="empty"><Glyph name="layers" /><h3>{L.dropModel}</h3><p>{L.whatSeen}</p><button className="main" onClick={() => input.current!.click()}><Glyph name="open" />{L.openFile}</button></section>}
          {error && <section><p className="bad">{L.badFile}: {error}</p></section>}
          {source && !model && !error && <section><p>{L.reading}</p></section>}
          {model && <ModelView key={source?.key + model.source.name} model={model} ollama={found?.find(m => m.id === source?.key && m.from === "ollama")?.name} state={state} lang={lang} L={L} />}
        </div>
      </div>
    </Dialog>
  );
}

function ModelView({ model, ollama, state, lang, L }: { model: Model; /** Its name in Ollama, if it is there. */ ollama?: string; state: State | null; lang: Lang; L: Text }) {
  // One tensor is open from the start, so the weights are seen without a guess where to press.
  const [tensor, setTensor] = useState<Tensor | null>(() => { const all = model.tensors.filter(t => /attn_q\.weight$/.test(t.name)); return all[all.length >> 1] ?? model.tensors.find(canPreview) ?? null; });
  const [tab, setTab] = useState<"fit" | "weights">("weights");
  const f = useMemo(() => facts(model), [model]);
  const types = useMemo(() => [...new Set(model.tensors.map(t => t.type))].sort((a, b) => bits(b) - bits(a)), [model]);
  return (
    <>
      <section className="top3">
        <h3>{f.title}</h3>
        <dl className="facts">
          {([[L.params, new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(f.params)], [L.size, `${fmt(lang, model.source.size / GIB, 1)} ${L.GB}`], [L.lay, fmt(lang, f.layers)], [L.context, fmt(lang, f.maxContext)],
            [L.arch, f.arch], [L.types, types.map(t => TYPES[t]?.name ?? t).join(", ")]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <div className="tabs" role="group" aria-label={f.title}>
          <button aria-pressed={tab === "weights"} onClick={() => setTab("weights")}><Glyph name="weights" />{L.tabWeights}</button>
          <button aria-pressed={tab === "fit"} onClick={() => setTab("fit")}><Glyph name="gpu" />{L.tabFit}</button>
          {ollama && <Replace name={ollama} L={L} />}
        </div>
        {ollama && <Work L={L} />}
      </section>
      {tab === "fit" ? <Fit f={f} model={model} ollama={!!ollama} state={state} lang={lang} L={L} /> : (
        <>
          <section>
            <p>{L.mapHelp}</p>
            <LayerMap model={model} selected={tensor} onSelect={setTensor} />
            <div className="legend">{types.map(t => <span key={t}><i style={{ background: shade(t) }} />{TYPES[t]?.name ?? t}</span>)}</div>
          </section>
          {tensor && <section><Weights key={tensor.name} model={model} tensor={tensor} lang={lang} L={L} /></section>}
        </>
      )}
    </>
  );
}

/** Loads this model in place of the one in memory, or takes it out when it is there already. */
function Replace({ name, L }: { name: string; L: Text }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), m = t.models?.find(m => m.server === "ollama" && m.name === name);
  if (!m) return null;
  const others = t.models!.some(x => x.loaded && x !== m);
  return m.loaded && !others
    ? <button className="main put" disabled={!!t.working} onClick={() => { talk.stop(); void talk.put(m, "unload"); }}><Glyph name="eject" />{L.unload}</button>
    : <button className="main put" disabled={!!t.working} onClick={() => void talk.swap(m)}><Glyph name="swap" />{others ? L.swapThis : L.load2}</button>;
}

function Fit({ f, model, ollama, state, lang, L }: { f: ReturnType<typeof facts>; model: Model; ollama: boolean; state: State | null; lang: Lang; L: Text }) {
  const [context, setContext] = useState(Math.min(8192, f.maxContext || 8192)), [without, setWithout] = useState(true);
  if (f.parts > 1) return <section><p>{L.fitSplit}</p></section>;
  if (!f.layers || !state) return null;
  // What Ollama holds now makes room for this model. The card is known only when there is one, see ollama.go.
  const held = !isDemo && state.model?.source === "ollama" ? state.model.devices.filter(d => d.gpu >= 0) : [];
  const gpus = held.length && without ? state.gpus.map(g => ({ ...g, memUsed: g.memUsed === null ? null : Math.max(0, g.memUsed - held.filter(d => d.gpu === g.index).reduce((a, d) => a + d.weights + d.kv, 0)) })) : state.gpus;
  const p = plan(f, gpus, context), sizes = [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144].filter(n => n < f.maxContext).concat(f.maxContext || []);
  return (
    <section>
      {/* The choices stay in their places, only the text under them changes its length. */}
      <div className="ask">
        <label>{L.context}<select aria-label={L.context} value={context} onChange={e => setContext(+e.target.value)}>{[...new Set([...sizes, context])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{fmt(lang, n)}</option>)}</select></label>
        {held.length > 0 && <label className="tick"><input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} /><span>{L.without} {state.model!.name}</span></label>}
      </div>
      <p className="plain verdict"><Glyph name={p.onGpu === p.total ? "ok" : "warn"} /><span>{p.onGpu === p.total ? L.fitAll : p.onGpu ? `${L.fitPart}. ${L.onGpu}: ${p.onGpu} ${L.of} ${p.total}` : L.fitNone}</span></p>
      <div className="fit">
        {p.shares.map(s => [
          <span key={s.gpu.id}>GPU {s.gpu.index} {short(s.gpu.name)}</span>,
          <div key={s.gpu.id + "m"} className="meter"><i style={{ width: `${s.gpu.memUsed! / s.gpu.memTotal! * 100}%`, background: "#55585d" }} /><i style={{ width: `${s.need / s.gpu.memTotal! * 100}%`, background: colorOf(state, s.gpu) }} /></div>,
          <span key={s.gpu.id + "n"} className="num">{L.busy} {gb(lang, s.gpu.memUsed!)}, {L.model2} {gb(lang, s.need)} {L.of} {fmt(lang, s.gpu.memTotal! / 1024)} {L.GB}</span>,
        ])}
        <span>{L.onCpu}</span><div /><span className="num">{gb(lang, p.cpu)} {L.GB}</span>
      </div>
      <p>{isDemo && L.fitDemo + " "}{L.fitNote}{ollama && " " + L.ollamaCtx}</p>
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
  // On a narrow screen the chosen layer may be out of sight.
  useEffect(() => { const b = box.current!, c = b.querySelector<HTMLElement>("[aria-pressed=true]"); if (c) b.scrollLeft = Math.max(0, c.offsetLeft - b.offsetLeft - b.clientWidth * .6); }, []);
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
