import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { board } from "./board";
import { BoardView } from "./BoardView";
import { Chat } from "./Chat";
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
  const [chat, setChat] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState<"models" | "connect" | null>(location.hash === "#models" ? "models" : null), [gguf, setGguf] = useState<File | null>(null);
  const moved = useSyncExternalStore(board.subscribe, board.isMoved);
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
      const r = await fetch("api/log", { method: "POST", headers: { "X-Vramap": "1" }, body: f });
      say(r.ok ? "logOk" : "logBad");
    } catch { feed.offline(); }
  }, [say]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // There is no reliable "drag ended" event for files, so the hint goes away when "over" stops coming.
    const over = (e: DragEvent) => { e.preventDefault(); if (!e.dataTransfer?.types.includes("Files")) return; setDragging(true); clearTimeout(timer); timer = setTimeout(() => setDragging(false), 300); };
    const drop = (e: DragEvent) => { e.preventDefault(); clearTimeout(timer); setDragging(false); void send(e.dataTransfer?.files[0]); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) setSelected(null); };
    addEventListener("dragover", over); addEventListener("drop", drop); addEventListener("keydown", key);
    return () => { clearTimeout(timer); removeEventListener("dragover", over); removeEventListener("drop", drop); removeEventListener("keydown", key); };
  }, [send]);

  // The problem in the header leads to its card, or to the help about connecting cards.
  let status: string, bad = false, hot = false, go: (() => void) | null = null, more = 0;
  if (!online) [status, bad] = [L.offline, true];
  else if (!state) status = L.waiting;
  else if (note) status = L[note];
  else if (state.error === "connecting") status = L.connecting;
  else if (state.error === "ssh-failed") [status, bad, go] = [L.sshFailed, true, () => setDialog("connect")];
  else if (!state.gpus.length) [status, bad, go] = [state.error === "nvidia-smi-failed" ? L.smiBad : state.error ? L.noSmi : L.none, true, () => setDialog("connect")];
  else { const all = problems(state, L); if (all[0]) { const p = all[0]; [status, bad, hot, go, more] = [p.text, true, p.hot, () => setSelected(p.id), all.length - 1]; } else status = L.allOk; }
  useEffect(() => { document.title = bad ? status + ", vramap" : "vramap"; }, [bad, status]);

  const open = state && selected && (["cpu", "ram", "model"].includes(selected) || state.gpus.some(g => g.id === selected)) ? selected : null;

  return (
    <div className={isDemo ? "" : "live"}>
      <BoardView state={state} online={online} lang={lang} L={L} selected={selected} onSelect={select} />
      <header>
        <h1><Logo />vramap</h1>
        <div className={"state" + (bad ? " bad" : "") + (hot ? " hot" : "")}>
          <Glyph name={bad ? "warn" : state ? "ok" : "load"} />
          <p id="status" aria-live="polite" aria-atomic="true">
            {isDemo ? L.sim : state?.machine ? state.machine + ": " : ""}
            {go ? <button onClick={go}>{status}{more > 0 && ` (+${more})`}</button> : status}
          </p>
        </div>
      </header>
      <div className="bar top">
        <button className="word" id="modelsBtn" aria-label={L.models} title={L.models} onClick={() => setDialog("models")}><Glyph name="layers" /><span>{L.models}</span></button>
        {!isDemo && <button className="word" id="chatBtn" aria-pressed={chat} aria-label={L.chatTitle} title={L.chatTitle} onClick={() => setChat(!chat)}><Glyph name="chat" /><span>{L.chat}</span></button>}
        <button className="word" id="connectBtn" aria-label={L.connect} title={L.connect} onClick={() => setDialog("connect")}><Glyph name="link" /><span>{L.connect}</span></button>
        {!isDemo && <button className="word" id="logBtn" aria-label={L.log} title={L.log} onClick={() => file.current!.click()}><Glyph name="log" /><span>{L.log}</span><span className="brief">{L.logShort}</span></button>}
        <span id="langs" role="group" aria-label={L.language}>
          <Glyph name="globe" />
          {LANGS.map(l => <button key={l.id} lang={l.code} aria-label={l.name} title={l.name} aria-pressed={l.id === lang} onClick={() => pickLang(l.id)}>{l.short}</button>)}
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
        {moved && <button id="tidy" onClick={() => board.tidy()}><Glyph name="tidy" />{L.tidy}</button>}
        <button id="fit" onClick={() => board.showAll()}><Glyph name="fit" />{L.fit}</button>
        <button id="in" aria-label="+" onClick={() => board.zoom(1.25)}><Glyph name="plus" /></button>
      </div>
      {dialog === "models" && <Models state={state} lang={lang} L={L} file={gguf} onFile={setGguf} onClose={() => setDialog(null)} />}
      {chat && <Chat state={state} lang={lang} L={L} onClose={() => setChat(false)} />}
      {dialog === "connect" && <Connect state={state} L={L} onClose={() => setDialog(null)} />}
      {state && open && <Panel key={open + lang} id={open} state={state} history={history} lang={lang} L={L} onClose={() => setSelected(null)}
        onModels={() => setDialog("models")} onLog={() => file.current!.click()} />}
      {dragging && <div id="drop"><p>{L.dropHere}</p></div>}
    </div>
  );
}
