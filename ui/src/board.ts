// Everything that moves: card places, lines, pan and zoom, fans and light.
// React draws the elements and hands them over as refs. This class writes to them
// directly, once per animation frame, so no frame ever causes a React render.
import { isDemo } from "./feed";
import { has } from "./gpu";
import { storage } from "./storage";
import type { GPU } from "./types";

export const W = 264, H = 208;
const STEP = 244, COL = 470;
type Point = [x: number, y: number];

/** One card on the board with its elements. Ref callbacks are made once, so React does not detach them on every render. */
class Node {
  x = 0; y = 0;
  angle = 0; speed = 0; flow = Math.random();
  gpu: GPU | null = null;
  card: HTMLElement | null = null;
  path: SVGPathElement | null = null;
  run: SVGPathElement | null = null;
  label: SVGTextElement | null = null;
  fans: [SVGGElement | null, SVGGElement | null] = [null, null];
  readonly cardRef = (e: HTMLElement | null) => { this.card = e; };
  readonly pathRef = (e: SVGPathElement | null) => { this.path = e; };
  readonly runRef = (e: SVGPathElement | null) => { this.run = e; };
  readonly labelRef = (e: SVGTextElement | null) => { this.label = e; };
  readonly fanRefs = [0, 1].map(i => (e: SVGGElement | null) => { this.fans[i] = e; });
  constructor(readonly id: string) { }
}

export class Board {
  private world: HTMLElement | null = null;
  private backdrop: SVGSVGElement | null = null;
  private tile: SVGPatternElement | null = null;
  private cam = { x: 0, y: 0, z: 1 };
  private all = new Map<string, Node>();
  private shown: Node[] = [];
  private gpus: GPU[] = [];
  private shape = "";
  private online = true;
  private moved: Record<string, Point> = {};
  /** Set once the user moves something: from then on the board does not fit itself to the window. */
  private touched = false;
  private dirty = false;
  private last = 0;
  private still = matchMedia("(prefers-reduced-motion: reduce)");

  constructor() {
    if (!isDemo) try { this.moved = JSON.parse(storage.get("places") ?? "") || {}; } catch { /* nothing saved */ }
  }

  worldRef = (e: HTMLElement | null) => { this.world = e; };
  backdropRef = (e: SVGSVGElement | null) => { this.backdrop = e; };
  tileRef = (e: SVGPatternElement | null) => { this.tile = e; };

  node(id: string) {
    let n = this.all.get(id);
    if (!n) this.all.set(id, n = new Node(id));
    return n;
  }

  /** Takes new readings. Cards are laid out again only when the set of cards changes. */
  sync(gpus: GPU[], online: boolean) {
    this.gpus = gpus; this.online = online;
    for (const g of gpus) this.node(g.id).gpu = g;
    const shape = JSON.stringify(gpus.map(g => [g.id, g.lost ? 0 : has(g.fan)]));
    if (shape !== this.shape) { this.shape = shape; this.arrange(); }
  }

  private arrange() {
    const old = new Set(this.shown), gs = this.gpus, two = gs.length > 4;
    const right = two ? Math.ceil(gs.length / 2) : gs.length;
    this.shown = [];
    const put = (id: string, x: number, y: number) => {
      const n = this.node(id);
      [n.x, n.y] = this.moved[id] ?? [x, y];
      if (!old.has(n)) n.angle = n.speed = 0;
      this.shown.push(n);
    };
    put("cpu", 0, 0);
    put("ram", two ? 0 : -COL, two ? -STEP * 1.25 : -STEP * .6);
    put("model", two ? 0 : -COL, two ? STEP * 1.25 : STEP * .6);
    gs.forEach((g, i) => {
      const r = i < right, k = r ? i : i - right, m = r ? right : gs.length - right;
      put(g.id, r ? COL : -COL, (k - (m - 1) / 2) * STEP);
    });
    if (!this.touched) this.fit();
    this.paint();
  }

  /** The "Fit" button: forgets the moved cards and shows the whole board. */
  reset() {
    this.moved = {}; this.touched = false;
    if (!isDemo) storage.set("places", "{}");
    this.arrange();
  }

  private fit() {
    const v = this.shown;
    if (!v.length) return;
    const x0 = Math.min(...v.map(n => n.x)), y0 = Math.min(...v.map(n => n.y)), x1 = Math.max(...v.map(n => n.x)) + W, y1 = Math.max(...v.map(n => n.y)) + H;
    const slim = innerWidth <= 700, top = slim ? 156 : innerWidth <= 900 ? 152 : 102, bottom = slim ? (isDemo ? 156 : 68) : 84, side = slim ? 14 : 36;
    const w = innerWidth - side * 2, h = innerHeight - top - bottom, c = this.cam;
    c.z = Math.max(.15, Math.min(1.15, w / (x1 - x0), h / (y1 - y0)));
    c.x = side + (w - (x1 - x0) * c.z) / 2 - x0 * c.z;
    c.y = top + (h - (y1 - y0) * c.z) / 2 - y0 * c.z;
  }

  resized = () => { if (!this.touched) { this.fit(); this.dirty = true; } };

  pan(dx: number, dy: number) { this.cam.x += dx; this.cam.y += dy; this.touched = this.dirty = true; }

  zoom(by: number, x = innerWidth / 2, y = innerHeight / 2) {
    const c = this.cam, z = Math.max(Math.min(.25, c.z), Math.min(2.5, c.z * by)), f = z / c.z;
    c.x = x - (x - c.x) * f; c.y = y - (y - c.y) * f; c.z = z;
    this.touched = this.dirty = true;
  }

  get scale() { return this.cam.z; }
  move(n: Node, x: number, y: number) { n.x = x; n.y = y; this.dirty = true; }
  /** Remembers the place of a card after the user moved it. */
  keep(n: Node) {
    this.touched = true; this.moved[n.id] = [Math.round(n.x), Math.round(n.y)];
    if (!isDemo) storage.set("places", JSON.stringify(this.moved));
  }

  /** True when the card is in the right half of the window, so the panel must open on the left. */
  onRight(id: string) { return this.cam.x + (this.node(id).x + W / 2) * this.cam.z > innerWidth / 2; }

  private paint() {
    this.dirty = false;
    const { cam } = this, c = this.node("cpu");
    if (this.world) this.world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`;
    this.tile?.setAttribute("patternTransform", `translate(${cam.x} ${cam.y}) scale(${cam.z})`);
    // From far away the lines come close together, so they are drawn weaker.
    if (this.backdrop) this.backdrop.style.opacity = String(Math.max(.4, Math.min(1, cam.z / .7)));
    for (const n of this.shown) {
      if (n.card) { n.card.style.left = n.x + "px"; n.card.style.top = n.y + "px"; }
      if (!n.path || !n.run || !n.label) continue;
      const dx = n.x - c.x, dy = n.y - c.y;
      let a: Point, b: Point, d: string;
      if (Math.abs(dx) > W) {
        const s = Math.sign(dx);
        a = [c.x + (s > 0 ? W : 0), c.y + H / 2]; b = [n.x + (s > 0 ? 0 : W), n.y + H / 2];
        const k = Math.max(50, Math.abs(b[0] - a[0]) / 2) * s;
        d = `M${a}C${a[0] + k} ${a[1]} ${b[0] - k} ${b[1]} ${b}`;
      } else {
        const s = Math.sign(dy) || 1;
        a = [c.x + W / 2, c.y + (s > 0 ? H : 0)]; b = [n.x + W / 2, n.y + (s > 0 ? 0 : H)];
        const k = Math.max(30, Math.abs(b[1] - a[1]) / 2) * s;
        d = `M${a}C${a[0]} ${a[1] + k} ${b[0]} ${b[1] - k} ${b}`;
      }
      n.path.setAttribute("d", d); n.run.setAttribute("d", d);
      n.label.setAttribute("x", String((a[0] + b[0]) / 2)); n.label.setAttribute("y", String((a[1] + b[1]) / 2));
    }
  }

  /** Starts the animation loop and returns a function that stops it. */
  start() {
    const tick = (now: number) => { this.frame(now); id = requestAnimationFrame(tick); };
    let id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }

  private frame(now: number) {
    const dt = Math.min(.05, (now - this.last) / 1000); this.last = now;
    if (this.dirty) this.paint();
    for (const n of this.shown) {
      const g = n.gpu, run = n.run;
      if (!g) { if (run && run.style.display !== "none") run.style.display = "none"; continue; }
      const off = !this.online || g.lost || this.still.matches, util = off ? 0 : g.util || 0;
      // Slower than a real fan on purpose: above this speed the blades would seem to turn backwards on a 60 Hz screen.
      const pct = off ? 0 : has(g.fan) ? g.fan : util;
      n.speed += ((pct > 0 ? 80 + pct * 4.6 : 0) - n.speed) * Math.min(1, dt * 1.4);
      if (n.speed > .5) {
        n.angle = (n.angle + n.speed * dt) % 360;
        n.fans[0]?.setAttribute("transform", `rotate(${n.angle.toFixed(1)})`);
        n.fans[1]?.setAttribute("transform", `rotate(${(n.angle + 17).toFixed(1)})`);
      }
      n.flow = (n.flow + dt * (.12 + util * .0045)) % 1;
      if (run) { run.style.display = util > 1 ? "" : "none"; run.style.strokeDashoffset = (100 - n.flow * 100).toFixed(2); }
    }
  }
}

export type BoardNode = Node;
export const board = new Board();
