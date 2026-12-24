import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { board } from "./board";
import { calm, leave } from "./Dialog";
import { Glyph } from "./Glyph";
import { storage } from "./storage";
import type { Text } from "./text";

const ARROWS: Record<string, [number, number] | undefined> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
const GAP = 20, TOP = 76, isPhone = () => innerWidth <= 700;
/** x is null while the window stands at its own place on the right, where the board makes room for it. */
interface Place { x: number | null; y: number; w: number; h: number }

/** A window that floats over the working board and is dragged by its title. Its place goes straight into the style, React knows nothing about it. */
export function Float({ title, name, tools, L, onClose, children }: { title: string; name: string; /** Buttons in the title. */ tools?: ReactNode; L: Text; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), at = useRef<Place>({ x: null, y: TOP, w: 440, h: 0 }), grip = useRef<{ dx: number; dy: number; x: number; y: number; go: boolean } | null>(null);

  const put = (glide = false) => {
    const d = box.current!, p = at.current;
    if (isPhone()) { d.style.cssText = ""; return board.setRoom(name, 0); }
    const w = Math.max(320, Math.min(p.w, innerWidth - GAP * 2)), h = Math.max(300, Math.min(p.h || 720, innerHeight - TOP - 84));
    const x = p.x === null ? innerWidth - w - GAP : Math.max(80 - w, Math.min(p.x, innerWidth - 80)), y = p.x === null ? TOP : Math.max(0, Math.min(p.y, innerHeight - 48));
    const old = d.getBoundingClientRect();
    Object.assign(d.style, { width: w + "px", height: h + "px", left: x + "px", top: y + "px" });
    if (glide && !calm()) d.animate([{ translate: `${old.x - x}px ${old.y - y}px` }, { translate: "0 0" }], { duration: 320, easing: "cubic-bezier(.2,.9,.25,1)" });
    board.setRoom(name, p.x === null && innerWidth > 1100 ? w + GAP - 16 : 0);
  };
  const save = () => storage.set(name + "At", JSON.stringify(at.current));

  useLayoutEffect(() => {
    try { const p = JSON.parse(storage.get(name + "At") ?? "") as Place; if ([p.y, p.w, p.h, p.x ?? 0].every(Number.isFinite)) at.current = p; } catch { /* nothing saved */ }
    put();
    const resized = () => put();
    addEventListener("resize", resized);
    return () => { removeEventListener("resize", resized); board.setRoom(name, 0); };
  }, []);
  useEffect(() => { const from = document.activeElement; box.current!.querySelector("h2")!.focus({ preventScroll: true }); return () => { if (from instanceof HTMLElement) from.focus(); }; }, []);

  const down = (e: PointerEvent) => {
    if (e.button || isPhone() || (e.target as Element).closest("button")) return;
    const r = box.current!.getBoundingClientRect();
    grip.current = { dx: e.clientX - r.x, dy: e.clientY - r.y, x: e.clientX, y: e.clientY, go: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || (!g.go && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4)) return;
    g.go = true; box.current!.dataset.lift = "";
    at.current = { ...at.current, x: e.clientX - g.dx, y: Math.max(0, e.clientY - g.dy) };
    put();
  };
  const up = () => {
    const g = grip.current; grip.current = null; delete box.current!.dataset.lift;
    if (!g?.go) return;
    // Let go at the right edge, it returns to its own place.
    const d = box.current!, p = at.current, x = p.x!;
    if (x + d.offsetWidth > innerWidth + 24) p.x = null;
    // Otherwise it comes back as a whole, so the corner stays within reach.
    else { p.x = Math.max(0, Math.min(x, innerWidth - d.offsetWidth)); p.y = Math.min(p.y, innerHeight - d.offsetHeight); }
    if (p.x !== x || p.y + d.offsetHeight >= innerHeight) put(true);
    save();
  };
  const dock = () => { if (!isPhone()) { at.current = { x: null, y: TOP, w: 440, h: 0 }; put(true); save(); } };
  const key = (e: KeyboardEvent) => {
    const d = ARROWS[e.key], b = box.current!; // offsetLeft, because the window may still be gliding
    if (e.key === "Home") { e.preventDefault(); dock(); }
    else if (d && !isPhone()) { e.preventDefault(); at.current = { ...at.current, x: b.offsetLeft + d[0], y: b.offsetTop + d[1] }; put(true); save(); }
  };
  // The corner is pulled by the browser itself, the new size is read when the pointer is released.
  const sized = () => { const d = box.current!; if (!isPhone() && !grip.current && (d.offsetWidth !== parseInt(d.style.width) || at.current.w !== d.offsetWidth || at.current.h !== d.offsetHeight)) { at.current = { x: at.current.x === null && Math.abs(d.offsetWidth - at.current.w) < 2 ? null : d.offsetLeft, y: d.offsetTop, w: d.offsetWidth, h: d.offsetHeight }; put(); save(); } };
  const shut = () => leave(box.current!, onClose);

  return (
    <div className="float" ref={box} role="dialog" aria-label={title} onPointerUp={sized} onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); shut(); } }}>
      <div className="title grip" title={L.moveHint} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={dock}>
        <h2 tabIndex={0} onKeyDown={key}>{title}</h2>{tools}<button aria-label={L.close} onClick={shut}><Glyph name="close" /></button>
      </div>
      {children}
    </div>
  );
}
