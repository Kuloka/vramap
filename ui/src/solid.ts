// The solid drawings on the cards: the model as a globe of weights, and a graphics card whose fans are made of the same dots.
// board.ts calls them from its one animation loop. Everything here only draws, it keeps nothing.
type Pen = CanvasRenderingContext2D;

/** A part of the model on the globe: which share of the weights it holds, and how far it stands from the middle. */
export interface Cut { id: string; color: string; from: number; to: number; shift: number }
export interface GpuLook {
  color: string; hot: boolean;
  /** False for a server card without fans of its own, it gets a heatsink. */
  fans: boolean;
  /** How far the fans have turned, in degrees. */
  angle: number;
  /** How much of its part of the model has arrived, 0 to 1. */
  fill: number;
  /** Where a word is on its way outwards, 0 to 1, below 0 when there is none. */
  word: number;
}

export const PW = 264, PH = 140;
const BASE = [22, 23, 24], HOT = "#ff6b4a", GRAY = "#8d9096", TAU = Math.PI * 2, { sin, cos, sqrt, max, min, abs } = Math;
const shades = new Map<string, string>();
/** Below 1 the color sinks into the card, above 1 it goes to white. */
function shade(c: string, k: number) {
  k = Math.round(max(0, min(2, k)) * 24) / 24;
  const id = c + k, old = shades.get(id);
  if (old) return old;
  const s = `rgb(${[1, 3, 5].map((i, j) => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(k <= 1 ? BASE[j] + (v - BASE[j]) * k : v + (255 - v) * (k - 1)); }).join()})`;
  shades.set(id, s);
  return s;
}

/** Takes a canvas ready for drawing. It has as many dots as the screen shows, so a zoomed card stays sharp. */
export function pen(c: HTMLCanvasElement, scale: number): Pen | null {
  const w = Math.round(PW * scale), h = Math.round(PH * scale), g = c.getContext("2d");
  if (c.width !== w) { c.width = w; c.height = h; }
  if (!g) return null;
  g.setTransform(scale, 0, 0, scale, 0, 0); g.clearRect(0, 0, PW, PH);
  return g;
}

/** Cuts the globe between the cards. Equal heights of a sphere have equal areas, so every slice is as large as its share. */
export function cutGlobe(places: readonly { id: string; weights: number; color: string }[]) {
  const sum = places.reduce((a, p) => a + p.weights, 0), n = places.length, gap = n > 1 ? min(.24, .9 / (n - 1)) : 0;
  let at = 0;
  const cuts: Cut[] = places.map((p, i) => ({ id: p.id, color: p.color, from: at, to: at += sum ? p.weights / sum : 0, shift: (i - (n - 1) / 2) * gap }));
  return { cuts, R: min(52, 120 / (2 + gap * max(0, n - 1))) };
}

const STEP = 2.39996, TILT = .3, CT = cos(TILT), ST = sin(TILT);
interface Dots { x: number; y: number; R: number; spin: number; color: string; from: number; to: number; count: number; shift: number; full: (u: number) => boolean; rest: boolean; wave: (u: number) => number; dim: number }
/** A band of the sphere made of dots, the far side first. */
function dots(g: Pen, o: Dots) {
  for (const back of [true, false]) for (let i = 0; i < o.count; i++) {
    const u = o.from + (i + .5) / o.count * (o.to - o.from), on = o.full(u);
    if (!on && !o.rest) continue;
    const y0 = 2 * u - 1, r = sqrt(max(0, 1 - y0 * y0)), a = i * STEP + o.spin, z0 = sin(a) * r;
    if ((z0 > 0) !== back) continue;
    const w = on ? o.wave(u) : 0, k = 1 + w * .12, x = cos(a) * r * k, y = y0 * k + o.shift, d = (1 - z0) / 2, s = 1 + d * 1.7 + w;
    g.fillStyle = on ? shade(o.color, (.2 + d * .85 + w * .7) * o.dim) : shade(GRAY, .12 + d * .4);
    g.fillRect(o.x + x * o.R - s / 2, o.y + (y * CT - z0 * k * ST) * o.R - s / 2, s, s);
  }
}

export function drawGlobe(g: Pen, o: { cuts: Cut[]; R: number; spin: number; full: number; word: number; near: string | null; hot: (id: string) => boolean }) {
  const list = o.cuts.length ? o.cuts : [{ id: "", color: GRAY, from: 0, to: 1, shift: 0 }];
  for (const c of list) dots(g, {
    x: PW / 2, y: PH / 2, R: o.R, spin: o.spin, color: o.hot(c.id) ? HOT : c.color, from: c.from, to: c.to, count: Math.round(620 * (c.to - c.from)), shift: c.shift * min(1, o.full * 1.5),
    full: u => !!c.id && u < o.full, rest: true, wave: u => o.word < 0 ? 0 : max(0, 1 - abs(u - o.word) / .07), dim: o.near && o.near !== c.id ? .3 : 1,
  });
}

/** The dots of one fan or heatsink: place, ring from the middle, and the order in which they take the color. */
const noise = (i: number) => { const x = sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const FAN = Array.from({ length: 12 }, (_, i) => i + 1).flatMap(r => Array.from({ length: 6 + r * 5 }, (_, k) => ({ r, a: k / (6 + r * 5) * TAU + r * .37, n: noise(k + r * 71) })));
const FINS = Array.from({ length: 24 }, (_, x) => Array.from({ length: 13 }, (_, y) => ({ x: 28 + x * 9.05, y: 16 + y * 9, r: abs(x - 11.5), n: noise(x * 31 + y) }))).flat();

/** A graphics card made of the same dots as the globe. They take the color of the card as the layers arrive. */
export function drawGpu(g: Pen, o: GpuLook) {
  const c = o.hot ? HOT : o.color, share = o.fill && .06 + o.fill * .94;
  const wave = (at: number) => o.word < 0 ? 0 : max(0, 1 - abs(at - o.word) / .16);
  const put = (x: number, y: number, s: number, light: number, on: boolean) => { g.fillStyle = on ? shade(c, light) : shade(GRAY, light * .5); g.fillRect(x - s / 2, y - s / 2, s, s); };
  if (!o.fans) {
    for (const d of FINS) { const on = d.n < share, w = on ? wave(d.r / 12) : 0; put(d.x, d.y, 3 + w * 2, .5 + .3 * d.n + w * .8, on); }
    return;
  }
  const turn = o.angle * Math.PI / 180;
  // The two fans turn towards each other, like on real cards.
  for (const [x, s] of [[69, 1], [195, -1]]) for (const d of FAN) {
    const phase = (((d.a * s - turn + d.r * .17) * 5 / TAU) % 1 + 1) % 1, light = phase < .58 ? .45 + phase * .95 : .12;
    const on = (s > 0 ? d.n : 1 - d.n) < share, w = on ? wave(d.r / 12) : 0, R = 5 + d.r * 4.7 + w * 2;
    put(x + cos(d.a) * R, PH / 2 + sin(d.a) * R, 1.2 + light * 2.2 + w, light + w * .9, on);
  }
}
