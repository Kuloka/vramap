// The endless motherboard under the cards. It is a drawing, not a reading: no text, no numbers, nothing moves.
// One tile repeats in all directions; board.ts moves and scales the pattern together with the cards.
import { memo } from "react";
import { board } from "./board";

type P = [x: number, y: number];
const T = 1600;

/** The same polyline moved sideways by d, corners included. */
function shift(p: P[], d: number): P[] {
  const dir = p.slice(1).map((b, i): P => { const x = b[0] - p[i][0], y = b[1] - p[i][1], l = Math.hypot(x, y); return [x / l, y / l]; });
  return p.map(([x, y], i) => {
    const a = dir[Math.max(0, i - 1)], b = dir[Math.min(dir.length - 1, i)];
    const nx = -a[1] - b[1], ny = a[0] + b[0], k = 2 * d / (nx * nx + ny * ny);
    return [x + nx * k, y + ny * k];
  });
}
const bundle = (points: P[], count: number, pitch = 9) => Array.from({ length: count }, (_, i) =>
  "M" + shift(points, (i - (count - 1) / 2) * pitch).map(q => q.map(v => +v.toFixed(1)).join(" ")).join("L")).join("");
const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h${-w}z`;

// Bundles leave the tile on the right at the height where they enter on the left, so the seam cannot be seen.
const traces = [
  bundle([[0, 180], [280, 180], [420, 320], [900, 320], [1040, 180], [T, 180]], 8),
  bundle([[0, 780], [220, 780], [390, 610], [760, 610], [930, 780], [T, 780]], 7),
  bundle([[0, 1240], [660, 1240], [820, 1400], [1220, 1400], [1380, 1240], [T, 1240]], 8),
  bundle([[1180, 720], [1180, 420], [1290, 310], [1290, 240]], 6),
  bundle([[655, 270], [655, 170], [725, 100], [725, 40]], 5),
  bundle([[300, 1180], [300, 1010], [410, 900], [410, 840]], 6),
  bundle([[980, 1340], [980, 1170], [880, 1070], [880, 900]], 5),
].join("");
const parts = [
  ...Array.from({ length: 6 }, (_, i) => rect(1250 + i * 50, 340, 24, 340)),
  ...Array.from({ length: 3 }, (_, i) => rect(100, 420 + i * 70, 210, 24)),
  rect(500, 700, 170, 170), rect(1140, 960, 190, 190), rect(120, 1360, 130, 130), rect(480, 1430, 110, 110), rect(120, 960, 100, 100),
].join("");

export const Backdrop = memo(function Backdrop() {
  return (
    <svg id="mobo" ref={board.backdropRef} aria-hidden="true">
      <pattern id="tile" ref={board.tileRef} width={T} height={T} patternUnits="userSpaceOnUse">
        <path className="traces" d={traces} />
        <path className="parts" d={parts} />
      </pattern>
      <rect width="100%" height="100%" fill="url(#tile)" />
    </svg>
  );
});
