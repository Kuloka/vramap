// The motherboard under the cards. It is a drawing, not a reading: no text, no numbers, nothing moves.
// Everything is computed once and joined into a few paths, so it costs almost nothing to draw.
import { memo } from "react";

type P = [x: number, y: number];
type Box = [x: number, y: number, w: number, h: number];

// (0, 0) is the middle of the processor card before anyone moves it.
const BW = 1900, BH = 1350, CX = 132, CY = 104;

const rect = ([x, y, w, h]: Box) => `M${x} ${y}h${w}v${h}h${-w}z`;
/** The same polyline moved sideways by d, corners included. */
function shift(p: P[], d: number): P[] {
  const dir = p.slice(1).map((b, i): P => { const x = b[0] - p[i][0], y = b[1] - p[i][1], l = Math.hypot(x, y); return [x / l, y / l]; });
  return p.map(([x, y], i) => {
    const a = dir[Math.max(0, i - 1)], b = dir[Math.min(dir.length - 1, i)];
    const nx = -a[1] - b[1], ny = a[0] + b[0], k = 2 * d / (nx * nx + ny * ny);
    return [x + nx * k, y + ny * k];
  });
}

let traces = "", parts = "";
function bundle(points: P[], count: number, pitch = 9) {
  for (let i = 0; i < count; i++) {
    const p = shift(points, (i - (count - 1) / 2) * pitch);
    traces += "M" + p.map(q => q.map(v => v.toFixed(1)).join(" ")).join("L");
  }
}
const mirror = (p: P[], sx: number, sy: number) => p.map(([x, y]): P => [x * sx, y * sy]);

// From the processor to all sides, straight and at 45 degrees like on a real board.
for (const sx of [1, -1]) {
  bundle(mirror([[200, -40], [320, -40], [470, -190], [1010, -190], [1110, -290], [1620, -290]], sx, 1), 7);
  bundle(mirror([[200, 60], [300, 60], [440, 200], [900, 200], [1040, 340], [1680, 340]], sx, 1), 8);
  bundle(mirror([[200, 0], [1180, 0], [1260, 80], [1700, 80]], sx, 1), 5, 12);
  bundle(mirror([[150, 160], [150, 230], [350, 430], [760, 430], [960, 630], [960, 1020]], sx, 1), 8);
  bundle(mirror([[250, -170], [350, -270], [350, -480], [560, -690], [1120, -690], [1300, -870], [1660, -870]], sx, 1), 7);
  bundle(mirror([[420, -330], [420, -400], [520, -500], [1240, -500], [1330, -590], [1700, -590]], sx, 1), 5, 11);
  bundle(mirror([[1120, 500], [1120, 760], [1250, 890], [1250, 1180]], sx, 1), 6);
  bundle(mirror([[380, 560], [560, 740], [560, 1160]], sx, 1), 6, 11);
  bundle(mirror([[420, -900], [560, -1040], [1180, -1040], [1280, -1140], [1700, -1140]], sx, 1), 6);
}
for (let i = 0; i < 4; i++) bundle([[-105 + i * 70, -160], [-105 + i * 70, -215]], 5);
for (let i = 0; i < 4; i++) bundle([[-105 + i * 70, 160], [-105 + i * 70, 290]], 5);

// Processor socket, memory slots above it, card slots below, large chips around. Nothing smaller: details pull the eye from the cards.
parts += rect([-190, -150, 380, 300]);
for (let i = 0; i < 8; i++) parts += rect([-221 + i * 58, -760, 26, 510]);
for (let i = 0; i < 6; i++) parts += rect([-300, 310 + i * 128, 600, 28]);
for (const [x, y, s] of [[1105, 535, 190], [1350, -180, 120], [760, 930, 140], [820, -840, 120], [1470, -710, 100]])
  for (const sx of [1, -1]) parts += rect([sx * x - s / 2, y - s / 2, s, s]);

export const Backdrop = memo(function Backdrop() {
  return (
    <svg id="mobo" aria-hidden="true" viewBox={`${-BW} ${-BH} ${BW * 2} ${BH * 2}`} style={{ left: CX - BW, top: CY - BH, width: BW * 2, height: BH * 2 }}>
      <rect className="pcb" x={-BW + 1} y={-BH + 1} width={BW * 2 - 2} height={BH * 2 - 2} rx={3} />
      <path className="traces" d={traces} />
      <path className="parts" d={parts} />
    </svg>
  );
});
