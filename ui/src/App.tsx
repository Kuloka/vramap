import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { board } from "./board";
import { BoardView } from "./BoardView";
import { Connect } from "./Connect";
import { SCENES } from "./demo";
import { feed, isDemo } from "./feed";
import { Glyph, Logo } from "./Glyph";
import { problems } from "./gpu";
import { Models } from "./Models";
import { Panel } from "./Panel";
import { storage } from "./storage";
import { LANGS, TEXT, type Lang } from "./text";

function firstLang(): Lang {
  const saved = storage.get("lang");
  return (LANGS.find(l => l.id === saved) ?? LANGS.find(l => (navigator.language || "").startsWith(l.id)))?.id ?? "en";
}

export function App() {
  const { state, online, history } = useSyncExternalStore(feed.subscribe, feed.snapshot);
  const [lang, setLang] = useState(firstLang), L = TEXT[lang];
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<"logOk" | "logBad" | "logDemo" | null>(null);
  const [dialog, setDialog] = useState<"models" | "connect" | null>(location.hash === "#models" ? "models" : null), [gguf, setGguf] = useState<File | null>(null);
  const file = useRef<HTMLInputElement>(null), noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => feed.start(), []);
  useEffect(() => { document.documentElement.lang = LANGS.find(l => l.id === lang)!.code; }, [lang]);

  const select = useCallback((id: string) => setSelected(now => now === id ? null : id), []);
  const pickLang = (l: Lang) => { storage.set("lang", l); setLang(l); };

  const say = useCallback((t: typeof note) => {
    setNote(t); clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 6000);
  }, []);
  const send = useCallback(async (f?: File) => {
    if (!f) return;
    if (/\.gguf$/i.test(f.name)) { setGguf(f); return setDialog("models"); }
    if (isDemo) return say("logDemo");
    try {
      const r = await fetch("api/log", { method: "POST", headers: { "X-Gpuboard": "1" }, body: f });
      say(r.ok ? "logOk" : "logBad");
    } catch { feed.offline(); }
  }, [say]);

  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => { e.preventDefault(); void send(e.dataTransfer?.files[0]); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) setSelected(null); };
    addEventListener("dragover", over); addEventListener("drop", drop); addEventListener("keydown", key);
    return () => { removeEventListener("dragover", over); removeEventListener("drop", drop); removeEventListener("keydown", key); };
  }, [send]);

  let status: string, bad = false;
  if (!online) [status, bad] = [L.offline, true];
  else if (!state) status = L.waiting;
  else if (note) status = L[note];
  else if (state.error === "connecting") status = L.connecting;
  else if (state.error === "ssh-failed") [status, bad] = [`${L.sshFailed}: ${state.detail ?? ""}`, true];
  else if (!state.gpus.length) [status, bad] = [state.error === "nvidia-smi-failed" ? L.smiBad : L.noSmi, true];
  else { const all = problems(state, L); [status, bad] = [all[0] || L.allOk, all.length > 0]; }

  const open = state && selected && (["cpu", "ram", "model"].includes(selected) || state.gpus.some(g => g.id === selected)) ? selected : null;

  return (
    <>
      <BoardView state={state} online={online} lang={lang} L={L} selected={selected} onSelect={select} />
      <header>
        <h1><Logo />gpuboard</h1>
        <div className={bad ? "state bad" : "state"}>
          <Glyph name={bad ? "warn" : state ? "ok" : "load"} />
          <p id="status" aria-live="polite" aria-atomic="true">{(isDemo ? L.sim : state?.machine ? state.machine + ": " : "") + status}</p>
        </div>
      </header>
      <div className="bar top">
        <button className="word" id="modelsBtn" aria-label={L.models} title={L.models} onClick={() => setDialog("models")}><Glyph name="layers" /><span>{L.models}</span></button>
        <button className="word" id="connectBtn" aria-label={L.connect} title={L.connect} onClick={() => setDialog("connect")}><Glyph name="link" /><span>{L.connect}</span></button>
        {!isDemo && <button className="word" id="logBtn" aria-label={L.log} title={L.log} onClick={() => file.current!.click()}><Glyph name="log" /><span>{L.log}</span></button>}
        <span id="langs" role="group" aria-label={L.language}>
          <Glyph name="globe" />
          {LANGS.map(l => <button key={l.id} lang={l.code} aria-pressed={l.id === lang} onClick={() => pickLang(l.id)}>{l.name}</button>)}
        </span>
        <input type="file" id="logFile" ref={file} accept=".log,.txt,text/plain" hidden onChange={e => { void send(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {isDemo && (
        <div className="bar left" id="demo">
          <span id="scenes" role="group">
            {SCENES.map(s => <button key={s} aria-pressed={feed.demo.scene === s} aria-label={L[s]} title={L[s]} onClick={() => feed.setScene(s)}><Glyph name={s} /><span>{L[s]}</span></button>)}
          </span>
          <span className="grp">
            <button id="less" aria-label="-1" onClick={() => feed.addCards(-1)}><Glyph name="minus" /></button>
            <output id="count">{L.cards(feed.demo.n)}</output>
            <button id="more" aria-label="+1" onClick={() => feed.addCards(1)}><Glyph name="plus" /></button>
          </span>
        </div>
      )}
      <div className="bar right">
        <button id="out" aria-label="-" onClick={() => board.zoom(.8)}><Glyph name="minus" /></button>
        <button id="fit" onClick={() => board.reset()}><Glyph name="fit" />{L.fit}</button>
        <button id="in" aria-label="+" onClick={() => board.zoom(1.25)}><Glyph name="plus" /></button>
      </div>
      {dialog === "models" && <Models state={state} lang={lang} L={L} file={gguf} onFile={setGguf} onClose={() => setDialog(null)} />}
      {dialog === "connect" && <Connect state={state} L={L} onClose={() => setDialog(null)} />}
      {state && open && <Panel key={open + lang} id={open} state={state} history={history} lang={lang} L={L} onClose={() => setSelected(null)} />}
    </>
  );
}
