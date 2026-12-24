import { useSyncExternalStore, type ReactNode } from "react";
import { board } from "./board";
import { ModelButton } from "./Chat";
import { useDrag } from "./drag";
import { extras, type Extra } from "./extras";
import { fmt } from "./gpu";
import { Glyph } from "./Glyph";
import type { Target } from "./menus";
import { talk, idOf } from "./talk";
import type { Lang, Text } from "./text";

function Shell({ id, title, L, children }: { id: string; title: string; L: Text; children: ReactNode }) {
  const node = board.node(id), drag = useDrag(node);
  return (
    <div ref={node.cardRef} className="card extra" data-id={id} role="group" aria-label={title}>
      <div className="bar2" tabIndex={0} aria-label={title} {...drag} onKeyDown={e => { if (e.key === "Delete") extras.remove(id); else drag.onKeyDown(e); }}>
        <b>{title}</b><button aria-label={L.remove} title={L.remove} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onClick={() => extras.remove(id)}><Glyph name="close" /></button>
      </div>
      {/* Inside, the pointer works with the fields and buttons, not with the board. */}
      <div className="in" onPointerDown={e => { if (!e.button) e.stopPropagation(); }}>{children}</div>
    </div>
  );
}

export function ExtraCard({ extra, lang, L, onMenu }: { extra: Extra; lang: Lang; L: Text; onMenu: (x: number, y: number, target: Target) => void }) {
  if (extra.kind === "board") return (
    <Shell id={extra.id} title={L.mainboard} L={L}>
      <input type="text" value={extra.text} maxLength={60} placeholder={L.boardName} aria-label={L.boardName} onChange={e => extras.write(extra.id, e.target.value)} />
      <p>{L.boardNote}</p>
    </Shell>
  );
  return extra.kind === "note"
    ? <Shell id={extra.id} title={L.note} L={L}><textarea value={extra.text} placeholder={L.noteHint} aria-label={L.note} onChange={e => extras.write(extra.id, e.target.value)} /></Shell>
    : <Remote id={extra.id} lang={lang} L={L} onMenu={onMenu} />;
}

function Remote({ id, lang, L, onMenu }: { id: string; lang: Lang; L: Text; onMenu: (x: number, y: number, target: Target) => void }) {
  const t = useSyncExternalStore(talk.subscribe, talk.snapshot), model = t.models?.find(m => idOf(m) === t.chosen);
  const last = t.messages.findLast(m => m.speed && (m.tokens ?? 0) >= 20);
  const what = t.working ? t.doing === "load" ? L.loading : L.unloading : t.busy ? L.answering : t.queued !== null || t.resting ? L.resting : model?.server === "vramap" && !model.loaded ? L.asleep : model?.loaded ? last ? `${L.ready}, ${fmt(lang, last.speed!)} ${L.perSecond}` : L.ready : model ? L.notLoaded : L.chatNone;
  return (
    <Shell id={id} title={L.remote} L={L}>
      <ModelButton L={L} onMenu={onMenu} /><div className="sub" aria-live="polite">{what}</div>
      <div className="keys">
        <button className="main" disabled={!t.busy && t.queued === null} onClick={() => { talk.cancel(); talk.stop(); }}><Glyph name="stop" />{L.stop}</button>
        <button className="main" disabled={!model || t.busy || !!t.working || t.queued !== null} onClick={() => void talk.send(L.chatAsk)}><Glyph name="play" />{L.check1}</button>
        <button className="main" disabled={!model || (model.server !== "ollama" && model.server !== "vramap") || !!t.working} onClick={() => { if (model!.loaded) talk.stop(); void talk.put(model!, model!.loaded ? "unload" : "load"); }}><Glyph name={model?.loaded ? "eject" : "mem"} />{model?.loaded ? L.unload : L.load1}</button>
        <button className="main" aria-haspopup="menu" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.x, r.bottom + 4, { on: "cooldown" }); }}><Glyph name="temp" />{t.limit ? t.limit + " °C" : L.cooldown}</button>
      </div>
    </Shell>
  );
}
