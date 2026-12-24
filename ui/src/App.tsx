import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { board } from "./board";
import { BoardView } from "./BoardView";
import { SCENES } from "./demo";
import { feed, isDemo } from "./feed";
import { problems } from "./gpu";
import { Panel } from "./Panel";
import { storage } from "./storage";
import { TEXT, type Lang } from "./text";

function firstLang(): Lang {
  const saved = storage.get("lang");
  if (saved === "en" || saved === "ru") return saved;
  return (navigator.language || "").startsWith("ru") ? "ru" : "en";
}

export function App() {
  const { state, online, history } = useSyncExternalStore(feed.subscribe, feed.snapshot);
  const [lang, setLang] = useState(firstLang), L = TEXT[lang];
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<"logOk" | "logBad" | "logDemo" | null>(null);
  const file = useRef<HTMLInputElement>(null), noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => feed.start(), []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const select = useCallback((id: string) => setSelected(now => now === id ? null : id), []);
  const switchLang = () => { const next = lang === "ru" ? "en" : "ru"; storage.set("lang", next); setLang(next); };

  const say = useCallback((t: typeof note) => {
    setNote(t); clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 6000);
  }, []);
  const send = useCallback(async (f?: File) => {
    if (!f) return;
    if (isDemo) return say("logDemo");
    try {
      const r = await fetch("api/log", { method: "POST", headers: { "X-Gpuboard": "1" }, body: f });
      say(r.ok ? "logOk" : "logBad");
    } catch { feed.offline(); }
  }, [say]);

  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => { e.preventDefault(); void send(e.dataTransfer?.files[0]); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(null); };
    addEventListener("dragover", over); addEventListener("drop", drop); addEventListener("keydown", key);
    return () => { removeEventListener("dragover", over); removeEventListener("drop", drop); removeEventListener("keydown", key); };
  }, [send]);

  let status: string, bad = false;
  if (!online) [status, bad] = [L.offline, true];
  else if (!state) status = L.waiting;
  else if (note) status = L[note];
  else if (!state.gpus.length) [status, bad] = [state.error === "nvidia-smi-failed" ? L.smiBad : L.noSmi, true];
  else { const all = problems(state, L); [status, bad] = [all[0] || L.allOk, all.length > 0]; }

  const open = state && selected && (["cpu", "ram", "model"].includes(selected) || state.gpus.some(g => g.id === selected)) ? selected : null;

  return (
    <>
      <BoardView state={state} online={online} lang={lang} L={L} selected={selected} onSelect={select} />
      <header><h1>gpuboard</h1><p id="status" className={bad ? "bad" : ""} aria-live="polite" aria-atomic="true">{(isDemo ? L.sim : "") + status}</p></header>
      <div className="bar top">
        {!isDemo && <button id="logBtn" onClick={() => file.current!.click()}>{L.log}</button>}
        <button id="lang" onClick={switchLang}>{L.other}</button>
        <input type="file" id="logFile" ref={file} accept=".log,.txt,text/plain" hidden onChange={e => { void send(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      {isDemo && (
        <div className="bar left" id="demo">
          <span id="scenes" role="group">
            {SCENES.map(s => <button key={s} aria-pressed={feed.demo.scene === s} onClick={() => feed.setScene(s)}>{L[s]}</button>)}
          </span>
          <span className="grp">
            <button id="less" aria-label="-1" onClick={() => feed.addCards(-1)}>−</button>
            <output id="count">{L.cards(feed.demo.n)}</output>
            <button id="more" aria-label="+1" onClick={() => feed.addCards(1)}>+</button>
          </span>
        </div>
      )}
      <div className="bar right">
        <button id="out" aria-label="-" onClick={() => board.zoom(.8)}>−</button>
        <button id="fit" onClick={() => board.reset()}>{L.fit}</button>
        <button id="in" aria-label="+" onClick={() => board.zoom(1.25)}>+</button>
      </div>
      {state && open && <Panel key={open + lang} id={open} state={state} history={history} lang={lang} L={L} onClose={() => setSelected(null)} />}
    </>
  );
}
