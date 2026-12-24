import type { CSSProperties, ReactNode } from "react";
import { board } from "./board";
import { useDrag, usePull } from "./drag";
import { Icon, type Kind } from "./Pictures";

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
  const node = board.node(id), drag = useDrag(node, () => onSelect(id));
  return (
    <div ref={node.cardRef} className={"card" + (tone && " " + tone) + (selected ? " sel" : "")} style={{ "--c": color } as CSSProperties}
      tabIndex={0} role="button" aria-label={label} title={title}
      data-id={id} {...drag}
      onPointerEnter={e => { node.mouse = e.pointerType === "mouse"; }}
      onMouseMove={e => { if (!node.mouse) return; const r = node.card!.getBoundingClientRect(); board.lean(node, Math.max(-1, Math.min(1, (e.clientX - r.x) / r.width * 2 - 1)), Math.max(-1, Math.min(1, (e.clientY - r.y) / r.height * 2 - 1))); }}
      onMouseLeave={() => board.lean(node, 0, 0)}>
      {(kind === "gpu" || kind === "model") && <canvas ref={node.picRef} data-c={color} aria-hidden="true" />}
      <svg viewBox="0 0 264 140" aria-hidden="true">{children}</svg>
      <div className="body">
        <div className="head"><Icon kind={kind} name={model} /><div className="name">{name}</div></div>
        <div className="big"><Digits text={big} /></div>
        <div className="sub">{sub}</div>
      </div>
      {mem !== undefined && <div className="mem"><i style={{ width: mem + "%" }} /></div>}
    </div>
  );
}

/** A number whose digits roll to the next value. The text itself stays in the page, the rolling one is drawn over it. */
function Digits({ text }: { text: string }) {
  const all = [...text];
  // Counted from the end: 99 becomes 100 without the last digits changing places.
  return all.map((c, i) => c >= "0" && c <= "9" ? <span key={all.length - i} className="digit" style={{ "--d": -Number(c) + "em" } as CSSProperties}>{c}</span> : c);
}

/** A line from a motherboard to a card. board.ts writes its shape, the light and the place of the label. */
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

/** The part of a line that the pointer takes. It lies over all the lines, so none of them is out of reach. */
export function Grip({ id, title, onSelect, onLoose }: { id: string; title: string; onSelect: (id: string) => void; onLoose: (id: string, x: number, y: number) => void }) {
  const node = board.node(id), pull = usePull(node, () => onSelect(id), (x, y) => onLoose(id, x, y));
  return <path ref={node.hitRef} className="hit" data-line={id} {...pull}><title>{title}</title></path>;
}
