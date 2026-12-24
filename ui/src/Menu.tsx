import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Glyph, type GlyphName } from "./Glyph";
import type { Text } from "./text";

export interface Item { label: string; icon?: GlyphName; note?: string; checked?: boolean; off?: boolean; /** Opens in place of the menu. */ sub?: Item[]; run?: () => void }
/** null is a line between groups. */
export type Items = (Item | null)[];

/** The menu of the right mouse button. The browser itself opens it for Shift+F10, the menu key and a long touch. */
export function Menu({ x, y, items, L, onClose }: { x: number; y: number; items: Items; L: Text; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), [inside, setInside] = useState<string | null>(null);
  const deep = items.find(i => i?.sub && i.label === inside), list: Items = deep?.sub ?? items;
  const buttons = () => [...box.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];

  useLayoutEffect(() => {
    const d = box.current!;
    d.style.left = Math.max(8, Math.min(x, innerWidth - d.offsetWidth - 8)) + "px"; d.style.top = Math.max(8, Math.min(y, innerHeight - d.offsetHeight - 8)) + "px";
  });
  useEffect(() => { buttons()[0]?.focus(); }, [inside]);
  useEffect(() => {
    const from = document.activeElement, away = (e: Event) => { if (!(e.target instanceof Element) || !box.current?.contains(e.target)) onClose(); };
    addEventListener("pointerdown", away, true); addEventListener("wheel", away, { capture: true, passive: true }); addEventListener("resize", onClose);
    return () => {
      removeEventListener("pointerdown", away, true); removeEventListener("wheel", away, true); removeEventListener("resize", onClose);
      // Back to where the user was, unless the command has moved the focus itself.
      if (from instanceof HTMLElement && (document.activeElement === document.body || box.current?.contains(document.activeElement))) from.focus();
    };
  }, []);

  const key = (e: KeyboardEvent) => {
    const all = buttons(), at = all.indexOf(document.activeElement as HTMLButtonElement), go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(at + 1); else if (e.key === "ArrowUp") go(at - 1); else if (e.key === "Home") go(0); else if (e.key === "End") go(-1);
    else if (e.key === "ArrowRight" && all[at]?.ariaHasPopup) all[at].click();
    else if (e.key === "ArrowLeft" && deep) setInside(null);
    else if (e.key === "Escape") deep ? setInside(null) : onClose();
    else if (e.key === "Tab") onClose();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  return (
    <div id="menu" ref={box} role="menu" key={inside} onKeyDown={key} onContextMenu={e => e.preventDefault()}>
      {deep && <><button role="menuitem" className="up" onClick={() => setInside(null)}><Glyph name="back" /><span>{deep.label}</span></button><hr /></>}
      {list.map((i, k) => i === null ? <hr key={k} /> : (
        <button key={k} role={i.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={i.checked} aria-haspopup={i.sub ? "menu" : undefined} disabled={i.off || i.sub?.length === 0}
          onClick={() => { if (i.sub) setInside(i.label); else { onClose(); i.run?.(); } }}>
          {i.checked !== undefined ? i.checked ? <Glyph name="ok" /> : <i className="gap" /> : i.icon ? <Glyph name={i.icon} /> : <i className="gap" />}
          <span>{i.label}</span>{i.note && <small>{i.note}</small>}{i.sub && <Glyph name="next" />}
        </button>
      ))}
      {deep && !list.length && <p>{L.nothing}</p>}
    </div>
  );
}
