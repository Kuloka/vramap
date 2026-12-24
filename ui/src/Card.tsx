import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { board } from "./board";
import { Icon, type Kind } from "./Pictures";

const ARROWS: Record<string, [number, number] | undefined> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };

interface Props {
  id: string;
  kind: Kind;
  name: string;
  /** Full card name, decides how many fans the small icon has. */
  model?: string;
  sub: string;
  title?: string;
  big?: string;
  label: string;
  tone?: string;
  color?: string;
  /** Memory in use, percent. */
  mem?: number;
  selected: boolean;
  onSelect: (id: string) => void;
  children: ReactNode;
}

/** A movable card. Its place is not a prop: board.ts writes left and top. */
export function Card({ id, kind, name, model, sub, title, big = "", label, tone = "", color, mem, selected, onSelect, children }: Props) {
  const node = board.node(id);
  const done = useRef(false); // the pointer already did what the click would do
  const from = useRef<{ x: number; y: number; nx: number; ny: number; go: boolean } | null>(null);

  const keyDown = (e: KeyboardEvent) => {
    const d = ARROWS[e.key];
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(id); }
    else if (d) { e.preventDefault(); board.move(node, node.x + d[0], node.y + d[1]); board.keep(node); }
  };
  const down = (e: PointerEvent) => {
    if (e.button) return;
    e.stopPropagation(); // the board under the card must not pan
    from.current = { x: e.clientX, y: e.clientY, nx: node.x, ny: node.y, go: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const f = from.current;
    if (!f) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (!f.go && Math.hypot(dx, dy) < 5) return;
    f.go = true; node.card!.dataset.lift = "";
    board.move(node, f.nx + dx / board.scale, f.ny + dy / board.scale);
  };
  const up = () => {
    const f = from.current;
    from.current = null; delete node.card!.dataset.lift;
    done.current = !!f;
    if (f?.go) board.keep(node); else if (f) onSelect(id);
  };

  return (
    <div ref={node.cardRef} className={"card" + (tone && " " + tone) + (selected ? " sel" : "")} style={{ "--c": color } as CSSProperties}
      tabIndex={0} role="button" aria-label={label} title={title}
      onClick={() => { if (!done.current) onSelect(id); done.current = false; }}
      onKeyDown={keyDown} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { from.current = null; delete node.card!.dataset.lift; }}>
      <svg viewBox="0 0 264 140" aria-hidden="true">{children}</svg>
      <div className="body">
        <div className="head"><Icon kind={kind} name={model} /><div className="name">{name}</div></div>
        <div className="big">{big}</div>
        <div className="sub">{sub}</div>
      </div>
      {mem !== undefined && <div className="mem"><i style={{ width: mem + "%" }} /></div>}
    </div>
  );
}

/** A line from the processor to a card. board.ts writes its shape, the light and the place of the label. */
export function Line({ id, tone, color, text = "" }: { id: string; tone?: string; color?: string; text?: string }) {
  const node = board.node(id);
  return (
    <g className={tone} style={{ "--c": color } as CSSProperties}>
      <path ref={node.pathRef} />
      <path ref={node.runRef} className="run" pathLength={100} strokeDasharray={id === "model" ? "4 21" : "5 95"} />
      <text ref={node.labelRef}>{text}</text>
    </g>
  );
}
