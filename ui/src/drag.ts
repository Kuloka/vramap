import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { board, type BoardNode } from "./board";

const ARROWS: Record<string, [number, number] | undefined> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };

/** Moves something on the board with the pointer or the arrow keys. A press without a move calls tap. */
export function useDrag(node: BoardNode, tap?: () => void) {
  const done = useRef(false); // the pointer already did what the click would do
  const from = useRef<{ x: number; y: number; nx: number; ny: number; go: boolean } | null>(null);
  const drop = () => { const f = from.current; from.current = null; if (node.card) delete node.card.dataset.lift; return f; };
  return {
    onClick: () => { if (!done.current) tap?.(); done.current = false; },
    onKeyDown: (e: KeyboardEvent) => {
      const d = ARROWS[e.key];
      if (tap && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tap(); }
      else if (d) { e.preventDefault(); board.move(node, node.x + d[0], node.y + d[1]); board.keep(node); }
    },
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      e.stopPropagation(); // the board under the card must not pan
      from.current = { x: e.clientX, y: e.clientY, nx: node.x, ny: node.y, go: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const f = from.current;
      if (!f) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      if (!f.go && Math.hypot(dx, dy) < 5) return;
      f.go = true; node.card!.dataset.lift = "";
      board.move(node, f.nx + dx / board.scale, f.ny + dy / board.scale);
    },
    onPointerUp: () => { const f = drop(); done.current = !!f; if (f?.go) board.keep(node); else if (f) tap?.(); },
    onPointerCancel: () => { drop(); },
  };
}

/** Takes a line off its motherboard. Dropped on another one it stays there, dropped on nothing it calls loose. */
export function usePull(node: BoardNode, tap: () => void, loose: (x: number, y: number) => void) {
  const from = useRef<{ x: number; y: number; go: boolean } | null>(null);
  const end = () => { const f = from.current; from.current = null; if (node.hit) delete node.hit.dataset.held; return f; };
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      e.stopPropagation();
      from.current = { x: e.clientX, y: e.clientY, go: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const f = from.current;
      if (!f || (!f.go && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 5)) return;
      f.go = true; node.hit!.dataset.held = "";
      board.hold(node, e.clientX, e.clientY);
    },
    onPointerUp: (e: PointerEvent) => { const f = end(); if (f?.go) { if (!board.drop()) loose(e.clientX, e.clientY); } else if (f) tap(); },
    onPointerCancel: () => { if (end()?.go) board.drop(true); },
  };
}
