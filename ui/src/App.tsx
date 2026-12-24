import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { Api } from "./Api";
import { board } from "./board";
import { BoardView } from "./BoardView";
import { Chat } from "./Chat";
import { Connect } from "./Connect";
import { SCENES } from "./demo";
import { feed, isDemo, type Known } from "./feed";
import { Glyph, Logo } from "./Glyph";
import { oldSince, problems, when, whole } from "./gpu";
import { box } from "./box";
import { History, named } from "./History";
import { Lab } from "./Lab";
import { Menu } from "./Menu";
import { itemsFor, type Target } from "./menus";
import { Models } from "./Models";
import { Panel } from "./Panel";
import { Rules } from "./Rules";
import { setup } from "./setup";
import { Start } from "./Start";
import { storage } from "./storage";
import { talk } from "./talk";
import { LANGS, TEXT, type Lang } from "./text";

function firstLang(): Lang {
  const saved = storage.get("lang");
  return (LANGS.find(l => l.id === saved) ?? LANGS.find(l => (navigator.language || "").startsWith(l.id)))?.id ?? "en";
}

/** In the desktop app a new window goes to the usual browser, see app/main.js. */
const inApp = navigator.userAgent.includes("Electron/");

const looked = () => storage.get("looked");

export function App() {
  const { state, online, history } = useSyncExternalStore(feed.subscribe, feed.snapshot);
  const full = useMemo(() => state && whole(state, online), [state, online]), [known, setKnown] = useState<Known["computers"]>([]);
  const [lang, setLang] = useState(firstLang), L = TEXT[lang];
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState<"logOk" | "logBad" | "logDemo" | null>(null);
  const [chat, setChat] = useState(false), [lab, setLab] = useState(isDemo && /^#(lab$|cards=)/.test(location.hash));
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), [menu, setMenu] = useState<{ x: number; y: number; target: Target } | null>(null);
  // The start screen comes once, the logo brings it back. In the simulation it is asked for by the address.
  const [start, setStart] = useState<number | null>(() => location.hash === "#start" || (!isDemo && !storage.get("welcome")) ? 0 : null);
  const begun = () => { if (!isDemo) storage.set("welcome", "1"); setStart(null); };
  const [dragging, setDragging] = useState(false);
  const [dialog, setDialog] = useState<"models" | "connect" | "rules" | "history" | "api" | null>(location.hash === "#models" ? "models" : null), [gguf, setGguf] = useState<File | null>(null);
  useSyncExternalStore(box.subscribe, looked);
  const moved = useSyncExternalStore(board.subscribe, board.isMoved);
  const file = useRef<HTMLInputElement>(null), noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => { const stop = feed.start(); void talk.find(); void setup.load(); return stop; }, []);
  // In the simulation the model talks for six seconds, then waits for three.
  useEffect(() => {
    if (!isDemo) return;
    const timer = setInterval(() => { const s = feed.snapshot(); if (s.online && s.state?.model && !s.state.seen && feed.demo.lab.load && Date.now() % 9000 < 6000) board.word(); }, 200);
    return () => clearInterval(timer);
  }, []);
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
  const old = oldSince(state, online), was = old ? ". " + L.wasFrom.replace("{t}", when(lang, old)) : "";
  if (!online) [status, bad] = [L.offline + was, true];
  else if (!state) status = L.waiting;
  else if (note) status = L[note];
  else if (state.error === "connecting") status = L.connecting + was;
  else if (state.error === "ssh-failed") [status, bad, go] = [L.sshFailed + was, true, () => setDialog("connect")];
  else if (!full!.gpus.length) [status, bad, go] = [state.error === "nvidia-smi-failed" ? L.smiBad : state.error ? L.noSmi : L.none, true, () => setDialog("connect")];
  else { const all = problems(full!, L); if (all[0]) { const p = all[0]; [status, bad, hot, go, more] = [p.text, true, p.hot, () => setSelected(p.id), all.length - 1]; } else { const e = box.fresh(state.event); if (e) [status, bad, go] = [`${when(lang, e.id)}: ${named(e, L)}`, true, () => setDialog("history")]; else status = L.allOk; } }
  useEffect(() => { document.title = bad ? status + ", vramap" : "vramap"; }, [bad, status]);

  const open = full && selected && (["ram", "model"].includes(selected) || [...full.mains, ...full.gpus].some(g => g.id === selected)) ? selected : null;

  const openMenu = (x: number, y: number, target: Target) => { void talk.find(); if (!isDemo) void feed.machines().then(k => setKnown(k.computers)); setMenu({ x, y, target }); };
  const rightClick = (e: MouseEvent) => {
    const at = e.target as Element, card = at.closest<HTMLElement>(".card"), said = at.closest<HTMLElement>("[data-i]");
    // Fields and selected text keep the menu of the browser with its Copy and Paste.
    if (start !== null || at.closest("textarea,input,select,dialog,#menu") || (at.closest(".talk") && getSelection()?.toString())) return;
    const target: Target | null = card ? { on: card.classList.contains("extra") ? "extra" : "card", id: card.dataset.id! } : said ? { on: "message", i: Number(said.dataset.i) } : at.closest(".float") ? { on: "chat" } : at.closest("#space") ? { on: "board" } : null;
    if (target) { e.preventDefault(); openMenu(e.clientX, e.clientY, target); }
  };
  const does = menu && { x: menu.x, y: menu.y, details: setSelected, chat: () => setChat(true), models: () => setDialog("models"), history: () => setDialog("history"), log: () => file.current!.click(), connect: () => setDialog("connect"), api: () => setDialog("api"), known: known.map(k => k.address), whole: full };

  return (
    <div className={[isDemo ? "" : "live", start === null ? "" : start ? "start" : "start zero"].join(" ")} onContextMenu={rightClick}>
      <BoardView state={full} lang={lang} L={L} selected={selected} onSelect={select} onMenu={openMenu} />
      <header>
        <h1><button id="home" title={L.startPage} aria-label={`vramap, ${L.startPage}`} onClick={() => { setSelected(null); setChat(false); setStart(0); }}><Logo />vramap</button></h1>
        <div className={"state" + (bad ? " bad" : "") + (hot ? " hot" : "")}>
          <Glyph name={bad ? "warn" : state ? "ok" : "load"} />
          <p id="status" aria-live="polite" aria-atomic="true">
            {isDemo ? L.sim : state?.machine ? state.machine + ": " : ""}
            {go ? <button onClick={go}>{status}{more > 0 && ` (+${more})`}</button> : status}
          </p>
          <button id="historyBtn" aria-label={L.history} title={L.history} onClick={() => setDialog("history")}><Glyph name="history" /></button>
        </div>
      </header>
      <div className="bar top">
        <button className="word" id="modelsBtn" aria-label={L.models} title={L.models} onClick={() => setDialog("models")}><Glyph name="layers" /><span>{L.models}</span></button>
        {!isDemo && <button className="word" id="chatBtn" aria-pressed={chat} aria-label={L.chatTitle} title={L.chatTitle} onClick={() => setChat(!chat)}><Glyph name="chat" /><span>{L.chat}</span></button>}
        <button className="word" id="connectBtn" aria-label={L.connect} title={L.connect} onClick={() => setDialog("connect")}><Glyph name="link" /><span>{L.connect}</span></button>
        {isDemo && <button className="word" id="labBtn" aria-pressed={lab} aria-label={L.lab} title={L.lab} onClick={() => setLab(!lab)}><Glyph name="rules" /><span>{L.lab}</span></button>}
        {!isDemo && <button className="word" id="logBtn" aria-label={L.log} title={L.log} onClick={() => file.current!.click()}><Glyph name="log" /><span>{L.log}</span><span className="brief">{L.logShort}</span></button>}
        {!isDemo && <button className="word" id="rulesBtn" aria-label={L.rules} title={L.rules} onClick={() => setDialog("rules")}><Glyph name="rules" /><span>{L.rules}</span></button>}
        {inApp && <button className="word" id="browserBtn" aria-label={L.inBrowser} title={L.inBrowser} onClick={() => window.open(location.href)}><Glyph name="out" /><span>{L.inBrowser}</span></button>}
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
      {start !== null && <Start step={start} state={full} lang={lang} L={L} onStep={setStart} onLang={pickLang} onConnect={() => setDialog("connect")} onDone={begun} />}
      {dialog === "models" && <Models state={state} lang={lang} L={L} file={gguf} onFile={setGguf} onClose={() => setDialog(null)} />}
      {chat && <Chat state={state} lang={lang} L={L} onClose={() => setChat(false)} onMenu={openMenu} />}
      {lab && start === null && <Lab state={full} status={status} bad={bad} lang={lang} L={L} onSelect={setSelected} onClose={() => setLab(false)} />}
      {menu && <Menu key={menu.x + " " + menu.y} x={menu.x} y={menu.y} items={itemsFor(menu.target, t, lang, L, does!)} L={L} onClose={() => setMenu(null)} />}
      {dialog === "rules" && <Rules lang={lang} L={L} onApi={() => setDialog("api")} onClose={() => setDialog(null)} />}
      {dialog === "history" && <History state={full} lang={lang} L={L} onClose={() => setDialog(null)} onModels={() => setDialog("models")} onRules={() => setDialog("rules")} onCard={id => { setDialog(null); setSelected(id); }} />}
      {dialog === "api" && <Api lang={lang} L={L} onModels={() => setDialog("models")} onClose={() => setDialog(null)} />}
      {dialog === "connect" && <Connect state={state} lang={lang} L={L} onApi={() => setDialog("api")} onClose={() => setDialog(null)} />}
      {full && open && <Panel key={open + lang} id={open} state={full} history={history} lang={lang} L={L} onClose={() => setSelected(null)}
        onMenu={openMenu} onModels={() => setDialog("models")} onApi={() => setDialog("api")} onHistory={() => setDialog("history")} onLog={() => file.current!.click()} />}
      {dragging && <div id="drop"><p>{L.dropHere}</p></div>}
    </div>
  );
}
