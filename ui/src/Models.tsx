import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type FormEvent } from "react";
import { Command, Dialog } from "./Dialog";
import { isDemo } from "./feed";
import { Glyph } from "./Glyph";
import { colorOf, fmt, gb, short } from "./gpu";
import { canPreview, fileSource, openAll, type Model, type Source, type Tensor } from "./gguf";
import { command, facts, plan } from "./plan";
import { TYPES } from "./quant";
import { Work } from "./Chat";
import { KEEP, sameOptions, setup, SPARES, type Options } from "./setup";
import { talk } from "./talk";
import type { Lang, Text } from "./text";
import type { State } from "./types";
import { Weights } from "./Weights";

/** One entry of /api/models, see ModelFile in models.go. */
interface Found { id: string; name: string; path: string; from: string; size: number; /** A model cut into files. */ parts?: { id: string; size: number }[] }

const piece = (m: Found, id: string, size: number): Source => ({
  name: m.name, size, path: m.path,
  async read(at, len, step = 0, count = 1) {
    const r = await fetch(`api/weights?id=${id}&at=${at}&len=${len}&step=${step}&count=${count}`, { headers: { "X-Vramap": "1" } });
    if (!r.ok) throw new Error((await r.text()).trim());
    return new Uint8Array(await r.arrayBuffer());
  },
});

const pieces = (m: Found) => m.parts?.map(p => piece(m, p.id, p.size)) ?? [piece(m, m.id, m.size)];

const GIB = 1 << 30;
interface Props { state: State | null; lang: Lang; L: Text; file: File | null; onFile: (f: File) => void; onClose: () => void }

export function Models({ state, lang, L, file, onFile, onClose }: Props) {
  const [found, setFound] = useState<Found[] | null>(null), [denied, setDenied] = useState(false);
  const [source, setSource] = useState<{ key: string; source: Source[]; name: string } | null>(null), [model, setModel] = useState<Model | null>(null), [error, setError] = useState("");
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
    setSource({ key: m.id, source: pieces(m), name: m.name });
  }, [found]);
  useEffect(() => { if (file) setSource({ key: "file", source: [fileSource(file)], name: file.name }); }, [file]);
  useEffect(() => {
    setModel(null); setError("");
    if (!source) return;
    let off = false;
    openAll(source.name, source.source).then(m => { if (!off) setModel(m); }, e => { if (!off) setError(String(e.message ?? e)); });
    return () => { off = true; };
  }, [source]);

  return (
    <Dialog title={L.models} small={isDemo && !file} L={L} onClose={onClose}>
      <div className={isDemo && !file ? "split alone" : "split"}>
        <div className="list">
          {(!isDemo || file) && <button className="main file" onClick={() => input.current!.click()}><Glyph name="open" />{L.openFile}</button>}
          <input ref={input} id="modelFile" type="file" accept=".gguf" hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
          {file && <button aria-pressed={source?.key === "file"} onClick={() => setSource({ key: "file", source: [fileSource(file)], name: file.name })}>{file.name}<small>{fmt(lang, file.size / GIB, 1)} {L.GB}</small></button>}
          {found?.map(m => <button key={m.id} title={m.path} aria-pressed={source?.key === m.id} onClick={() => setSource({ key: m.id, source: pieces(m), name: m.name })}>{m.name}<small>{fmt(lang, m.size / GIB, 1)} {L.GB}{m.from === "ollama" ? ", Ollama" : ""}{loaded(m) ? ", " + L.loaded : ""}</small></button>)}
          {!isDemo && (found === null ? <p>{L.reading}</p> : denied ? <p>{L.privateOnly}</p> : !found.length && <p>{L.noModels}</p>)}
        </div>
        <div className="scroll">
          {!source && (isDemo || found?.length === 0) && <section className="empty"><Glyph name="layers" /><h3>{L.dropModel}</h3><p>{L.whatSeen}</p><button className="main" onClick={() => input.current!.click()}><Glyph name="open" />{L.openFile}</button></section>}
          {error && <section><p className="bad">{L.badFile}: {error}</p></section>}
          {source && !model && !error && <section><p>{L.reading}</p></section>}
          {model && <ModelView key={source?.key + model.source.name} model={model} id={source?.key === "file" ? undefined : source?.key} name={source?.name ?? ""} ollama={found?.find(m => m.id === source?.key && m.from === "ollama")?.name} state={state} lang={lang} L={L} />}
        </div>
      </div>
    </Dialog>
  );
}

function ModelView({ model, id, name, ollama, state, lang, L }: { model: Model; /** Of the file on this computer. */ id?: string; name: string; /** Its name in Ollama, if it is there. */ ollama?: string; state: State | null; lang: Lang; L: Text }) {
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
      {tab === "fit" ? <Fit f={f} model={model} id={id} name={name} ollama={!!ollama} state={state} lang={lang} L={L} /> : (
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

/** Starts the model with llama-server. It measures the cards itself, so it does not run out of their memory. */
function Launch({ id, name, longest, options, full, lang, L }: { id: string; name: string; longest: number; options: Options; /** It needs more than all the memory of this computer. */ full: boolean; lang: Lang; L: Text }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), { tune, problem } = useSyncExternalStore(setup.subscribe, setup.snapshot), e = t.engine, mine = e?.name === name;
  useEffect(() => { void talk.askEngine(); void setup.askTune(); const i = setInterval(() => void talk.askEngine(), 2000); return () => clearInterval(i); }, []);
  if (!e) return null;
  if (!e.available) return <p>{L.noEngine}</p>;
  const tuning = tune?.state === "running", changed = mine && e.state === "ready" && e.options && !sameOptions(e.options, options);
  const wrong = (p: string) => L.engineWrong[p as keyof Text["engineWrong"]] ?? `${L.engineWrong.other} ${p}`;
  const busy = <span className="bars" aria-hidden="true"><i /><i /><i /></span>;
  return (
    <>
      <div className="row launch">
        <button className="main" disabled={full || !!t.working || tuning} onClick={() => void talk.launch(id, name, longest, options)}><Glyph name="play" />{mine && e.state === "ready" ? L.restart : L.launch}</button>
        {tuning ? <button onClick={() => void setup.stopTune()}><Glyph name="stop" />{L.tuneStop}</button> : <button disabled={full || !!t.working} onClick={() => void setup.search(id, longest, options)}><Glyph name="search" />{L.tune}</button>}
        {!tuning && (e.state === "ready" || e.state === "starting" || e.state === "asleep") && <button onClick={() => void talk.halt()}><Glyph name="eject" />{L.unload}: {e.name}</button>}
        <span role="status">{tuning ? "" : mine && e.state === "starting" ? <span className="work">{busy}{e.again ? L.launchAgain : L.launching}</span> : changed ? L.changed : mine && e.state === "ready" ? L.launched : mine && e.state === "asleep" ? e.why === "idle" ? L.asleepIdle : L.asleepFor.replace("{p}", e.why ?? "") : ""}</span>
      </div>
      {mine && e.state === "failed" && !tuning && <p className="bad">{wrong(e.problem ?? "")}</p>}
      {problem && <p className="bad">{problem === "down" ? L.engineWrong.down : wrong(problem)}</p>}
      {tune && tune.state !== "off" && tune.name === name && <>
        <h3>{L.tuneTitle}</h3>
        <div className="tune"><table><thead><tr><th>{L.tuneWhat}</th><th>{L.tuneFirst}</th><th>{L.tuneTalk}</th><th>{L.tuneCode}</th><th>{L.tuneCards}</th><th>{L.onCpu}</th><th /></tr></thead><tbody>
          {tune.rows.map((r, i) => (
            <tr key={r.key} className={i === tune.best ? "best" : ""}><td>{L.tuneKeys[r.key]}{i === tune.best && <Glyph name="ok" />}</td>
              {r.state === "done" ? <><td>{fmt(lang, r.first / 1000, 2)} {L.sec}</td><td>{fmt(lang, r.talk)} <small>{fmt(lang, r.low)} … {fmt(lang, r.high)}</small></td><td>{fmt(lang, r.code)}</td><td>{r.cards}</td><td>{gb(lang, r.outside)} {L.GB}</td>
                <td><button disabled={tuning || sameOptions(r.options, options)} onClick={() => setup.take(r.options)}>{L.tuneTake}</button></td></>
                : <td colSpan={6}>{r.state === "starting" || r.state === "measuring" ? tuning ? <span className="work">{busy}{r.state === "starting" ? L.launching : L.tuneMeasure}</span> : "" : wrong(r.state)}</td>}
            </tr>))}
        </tbody></table></div>
        <p role="status">{tuning ? L.tuneWait.replace("{n}", String(tune.left ?? 1)) : tune.state === "done" ? tune.best ? L.tuneBest : L.tuneSame : tune.state === "stopped" ? L.tuneStopped : L.tuneFailed}</p>
      </>}
      <p>{L.launchNote}</p>
    </>
  );
}

function Fit({ f, model, id, name, ollama, state, lang, L }: { f: ReturnType<typeof facts>; model: Model; id?: string; name: string; ollama: boolean; state: State | null; lang: Lang; L: Text }) {
  const { engine } = useSyncExternalStore(talk.subscribe, talk.snapshot), { options: chosen, rules } = useSyncExternalStore(setup.subscribe, setup.snapshot);
  const [without, setWithout] = useState(true), [naming, setNaming] = useState<string | null>(null);
  useEffect(() => { void setup.load(); }, []);
  if (f.parts > 1) return <section><p>{L.fitSplit}</p></section>;
  if (!f.layers || !state) return null;
  const options = { ...chosen, context: Math.min(chosen.context, f.maxContext || chosen.context) }, { context } = options, mine = !state.machine;
  // What is loaded now makes room for this model. For Ollama the card is known only when there is one, see ollama.go.
  const held = !isDemo && state.model && (state.model.source === "ollama" || engine?.state === "ready" && engine.name === state.model.name) ? state.model.devices.filter(d => d.gpu >= 0) : [];
  const gpus = held.length && without ? state.gpus.map(g => ({ ...g, memUsed: g.memUsed === null ? null : Math.max(0, g.memUsed - held.filter(d => d.gpu === g.index).reduce((a, d) => a + d.weights + d.kv, 0)) })) : state.gpus;
  const p = plan(f, gpus, options), sizes = [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144].filter(n => n < f.maxContext).concat(f.maxContext || []);
  const ram = state.host.ramTotal !== null && state.host.ramUsed !== null ? state.host.ramTotal - state.host.ramUsed - 2048 : Infinity;
  // A start takes the loaded model out first. While its memory is not counted as free here, only vramap can refuse.
  const counted = held.length > 0 && without, loaded = !!state.model && state.model.source === "ollama" || engine?.state === "ready", full = p.cpu > ram && (counted || !loaded);
  const profile = rules.profiles.find(x => sameOptions(x.options, chosen))?.name ?? "", used = p.shares.filter(s => s.layers > 0).length;
  const G = (m: number) => `${fmt(lang, m / 1024, m % 1024 ? m % 512 ? 2 : 1 : 0)} ${L.GB}`;
  const keepName = (e: FormEvent) => { e.preventDefault(); const n = naming?.trim(); if (n) { void setup.keep(n); setNaming(null); } };
  return (
    <section>
      {!isDemo && mine && <div className="row profiles">
        <label>{L.profile}<select id="profile" value={profile} onChange={e => { const x = rules.profiles.find(x => x.name === e.target.value); setup.take(x?.options ?? { context: 8192 }); }}>
          <option value="">{sameOptions(chosen, { context: 8192 }) ? L.auto : profile ? L.auto : L.unsaved}</option>{rules.profiles.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}</select></label>
        {naming === null ? <>
          <button id="saveProfile" onClick={() => setNaming(profile)}><Glyph name="plus" />{L.saveProfile}</button>
          {profile ? <button onClick={() => void setup.drop(profile)}><Glyph name="close" />{L.dropProfile}</button> : !sameOptions(chosen, { context: 8192 }) && <button onClick={() => setup.take({ context: 8192 })}><Glyph name="again" />{L.auto}</button>}
        </> : <form className="row" onSubmit={keepName}><input type="text" id="profileName" autoFocus value={naming} maxLength={40} placeholder={L.profileName} aria-label={L.profileName} onChange={e => setNaming(e.target.value)} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setNaming(null); } }} /><button className="main" type="submit" disabled={!naming.trim()}>{L.save}</button><button type="button" onClick={() => setNaming(null)}>{L.cancel}</button></form>}
      </div>}
      {/* The choices stay in their places, only the text under them changes its length. */}
      <div className="ask knobs">
        <label>{L.context}<select id="context" value={context} onChange={e => setup.options({ context: +e.target.value })}>{[...new Set([...sizes, context])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{fmt(lang, n)}</option>)}</select></label>
        <label title={L.smallNote}>{L.cache}<select id="cache" value={options.small ? "8" : "16"} onChange={e => setup.options({ small: e.target.value === "8" })}><option value="16">{L.cache16}</option><option value="8">{L.cache8}</option></select></label>
        <label>{L.reserve}<select id="reserve" value={options.spare ?? 0} onChange={e => setup.options({ spare: +e.target.value })}><option value={0}>{L.itself}</option>{SPARES.map(m => <option key={m} value={m}>{G(m)}</option>)}</select></label>
        {state.gpus.length > 1 && <label>{L.cardsUse}<select id="cardsUse" value={options.all ? "all" : "few"} onChange={e => setup.options({ all: e.target.value === "all" })}><option value="few">{L.cardsFew}</option><option value="all">{L.cardsAll}</option></select></label>}
        {(isDemo || engine?.drafts) && <label title={L.draftNote}>{L.draft}<select id="draft" value={options.draft ? "1" : ""} onChange={e => setup.options({ draft: !!e.target.value })}><option value="">{L.off}</option><option value="1">{L.on}</option></select></label>}
      </div>
      {held.length > 0 && <div className="ask"><label className="tick"><input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} /><span>{L.without} {state.model!.name}</span></label></div>}
      <p className="plain verdict"><Glyph name={p.onGpu === p.total ? "ok" : "warn"} /><span>{full ? L.fitFull : p.onGpu === p.total ? state.gpus.length > 1 ? `${L.fitAll}, ${L.cards(used)}` : L.fitAll : p.onGpu ? `${L.fitPart}. ${L.onGpu}: ${p.onGpu} ${L.of} ${p.total}` : L.fitNone}</span></p>
      <div className={mine ? "fit ruled" : "fit"}>
        {p.shares.map(s => [
          <span key={s.gpu.id}>GPU {s.gpu.index} {short(s.gpu.name)}</span>,
          <div key={s.gpu.id + "m"} className="meter"><i style={{ width: `${s.gpu.memUsed! / s.gpu.memTotal! * 100}%`, background: "#55585d" }} /><i style={{ width: `${s.need / s.gpu.memTotal! * 100}%`, background: colorOf(state, s.gpu) }} /></div>,
          <span key={s.gpu.id + "n"} className="num">{L.busy} {gb(lang, s.gpu.memUsed!)}, {L.model2} {gb(lang, s.need)} {L.of} {fmt(lang, s.gpu.memTotal! / 1024)} {L.GB}</span>,
          mine && <select key={s.gpu.id + "r"} className="cardRule" aria-label={`${L.ruleFor}: GPU ${s.gpu.index}`} value={options.cards?.[s.gpu.id] ?? 0} onChange={e => setup.card(s.gpu.id, +e.target.value)}>
            <option value={0}>{L.ruleAny}</option>{KEEP.filter(k => k < s.gpu.memTotal! * .8 || k === options.cards?.[s.gpu.id]).map(k => <option key={k} value={k}>{L.ruleKeep.replace("{n}", fmt(lang, k / 1024))}</option>)}<option value={-1}>{L.ruleOff}</option></select>,
        ])}
        <span>{L.onCpu}</span><div /><span className="num">{gb(lang, p.cpu)} {L.GB}</span>{mine && <div />}
      </div>
      <p>{isDemo && L.fitDemo + " "}{L.fitNote}{ollama && " " + L.ollamaCtx}</p>
      {options.small && <p>{L.smallNote}</p>}{options.draft && <p>{L.draftNote}</p>}
      {id && !isDemo && mine && <Launch id={id} name={name} longest={f.maxContext} options={options} full={full} lang={lang} L={L} />}
      <h3>{L.command}</h3>
      <Command text={command(model.source.path ?? model.source.name + ".gguf", options, p.spare)} L={L} />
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
