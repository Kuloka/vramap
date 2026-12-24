import { useEffect, useRef, useState, type ReactNode } from "react";
import { Glyph } from "./Glyph";
import type { Text } from "./text";

/** A window over the board. The browser keeps the focus inside, and closes it on Escape or a click outside. The focus goes back to the button that opened it. */
export function Dialog({ title, small, L, onClose, children }: { title: string; small?: boolean; L: Text; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = box.current!, from = document.activeElement; d.showModal(); d.querySelector("h2")!.focus(); return () => { d.close(); if (from instanceof HTMLElement) from.focus(); }; }, []);
  return (
    <dialog ref={box} className={small ? "small" : ""} aria-label={title} onPointerDown={e => { if (e.target === box.current) onClose(); }} onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); } }}>
      <div className="title"><h2 tabIndex={-1}>{title}</h2><button aria-label={L.close} onClick={onClose}><Glyph name="close" /></button></div>
      {children}
    </dialog>
  );
}

/** A command with a copy button. */
export function Command({ text, L }: { text: string; L: Text }) {
  const [done, setDone] = useState(false);
  useEffect(() => setDone(false), [text]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setDone(true); } catch { /* the text can still be selected */ } };
  return <code><span>{text}</span><button onClick={copy}><Glyph name={done ? "ok" : "copy"} />{done ? L.copied : L.copy}</button></code>;
}
