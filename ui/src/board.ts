// Everything that moves: card places, lines, pan and zoom, fans and light.
// React draws the elements and hands them over as refs. This class writes to them
// directly, once per animation frame, so no frame ever causes a React render.
import { isDemo } from "./feed";
import { fansOf, has, isHot, type Main, type Shown } from "./gpu";
import { cutGlobe, drawGlobe, drawGpu, pen } from "./solid";
import { storage } from "./storage";

export const W = 264, H = 208;
const COL = 470, SIDE = W / 2 + 16;
type Point = [x: number, y: number];
/** A cubic curve: its start, two handles and its end. */
type Curve = [Point, Point, Point, Point];

const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const straight = (a: Point, b: Point): Curve => [a, mix(a, b, 1 / 3), mix(a, b, 2 / 3), b];
const turned = ([a, b, c, d]: Curve): Curve => [d, c, b, a];
/** De Casteljau with its own t on every level: the same three t give a point, different ones the handles of a part. */
const along = ([a, b, c, d]: Curve, t: number, u = t, v = t) => {
  const p = mix(b, c, t);
  return mix(mix(mix(a, b, t), p, u), mix(p, mix(c, d, t), u), v);
};
const part = (c: Curve, t: number, u: number): Curve => [along(c, t), along(c, t, t, u), along(c, t, u, u), along(c, u)];
const draw = ([a, b, c, d]: Curve) => `M${a}C${b} ${c} ${d}`;

/** Where a part of the model lies: a card, or "ram" for what the processor counts. */
export interface Place { id: string; weights: number; color: string }
/** One layer on its way between the model and a card. */
interface Bit { e: SVGRectElement; to: Node; born: number }
const FLIGHT = 1150, BITS = 48;
/** A word on its way through the cards, in the order of the layers they hold. */
interface Spark { e: SVGGElement; born: number; stop: number }
const TAIL = 14, GAP = 4, PACE = 1.15;

/** One card on the board with its elements. Ref callbacks are made once, so React does not detach them on every render. */
class Node {
  x = 0; y = 0;
  /** Where the card glides to, null when it stands. */
  to: Point | null = null;
  angle = 0; speed = 0; flow = Math.random();
  gpu: Shown | null = null;
  card: HTMLElement | null = null;
  path: SVGPathElement | null = null;
  run: SVGPathElement | null = null;
  label: SVGTextElement | null = null;
  /** A wide invisible line, easy to grab. */
  hit: SVGPathElement | null = null;
  /** The solid drawing on the card, and what was drawn on it last, so a card at rest costs nothing. */
  pic: HTMLCanvasElement | null = null; drawn = "";
  /** How much of its part of the model has arrived: now, and where it is going. Layers that are still to come. */
  fill = 0; full = 0; due = 0; come = 0;
  /** The line as it is drawn, without a break, and where it starts when it first goes straight. */
  curve: Curve | null = null;
  lead: Point | null = null;
  /** How far the line is torn, 0 to 1, and how fast it moves. A spring, so the loose ends swing. */
  cut = 0; pace = 0;
  /** When a layer has arrived, and when a word was here. */
  got = 0; lit = 0; said = 0;
  /** How the card leans towards the pointer, -1 to 1, and where it is going. */
  lean: Point = [0, 0]; aim: Point = [0, 0];
  /** A finger also sends mouse events, but the card leans only to a real mouse. */
  mouse = false;
  readonly cardRef = (e: HTMLElement | null) => { this.card = e; };
  readonly pathRef = (e: SVGPathElement | null) => { this.path = e; };
  readonly runRef = (e: SVGPathElement | null) => { this.run = e; };
  readonly hitRef = (e: SVGPathElement | null) => { this.hit = e; };
  readonly labelRef = (e: SVGTextElement | null) => { this.label = e; };
  readonly picRef = (e: HTMLCanvasElement | null) => { this.pic = e; this.drawn = ""; };
  constructor(readonly id: string) { }
}

export class Board {
  private world: HTMLElement | null = null;
  private backdrop: SVGSVGElement | null = null;
  private tile: SVGPatternElement | null = null;
  private cam = { x: 0, y: 0, z: 1 };
  /** Where the camera glides to, null when it stands. */
  private goal: { x: number; y: number; z: number } | null = null;
  /** Room on the right taken by open windows. */
  private rooms: Record<string, number> = {};
  /** How lively the model talks right now, 0 to 1. Every word sets it to 1, then it fades. */
  private talk = 0;
  private all = new Map<string, Node>();
  private shown: Node[] = [];
  private gpus: Shown[] = [];
  private mains: Main[] = [];
  /** Which motherboard the user has drawn the line of a card to. Replaced as a whole on every change. */
  private links: Readonly<Record<string, string>> = {};
  /** The line that is held by the pointer now, in board coordinates. */
  private pull: { n: Node; x: number; y: number; over: Node | null } | null = null;
  private shape = "";
  /** Notes and the control panel, see extras.ts. */
  private extras: string[] = [];
  /** A phone held upright: two columns of cards under each other instead of a wide board. */
  private tall = false;
  private listeners = new Set<() => void>();
  /** The machine on the board, "" is this computer. */
  machine = "";
  private moved: Record<string, Point> = {};
  /** Set once the user moves something: from then on the board does not fit itself to the window. */
  private touched = false;
  private dirty = false;
  private last = 0;
  private sky: SVGGElement | null = null;
  private bits: Bit[] = [];
  private places: readonly Place[] = [];
  private placed = "";
  private near: string | null = null;
  private sparks: Spark[] = [];
  private spoke = 0;
  /** The model as a globe: its slices, how much of it is spread over the cards, and its turning. */
  private globe = cutGlobe([]);
  private spread = 0; private spin = 0; private sent = 0;
  private still = matchMedia("(prefers-reduced-motion: reduce)");

  constructor() {
    if (!isDemo) try { this.moved = JSON.parse(storage.get("places") ?? "") || {}; } catch { /* nothing saved */ }
    if (!isDemo) try { this.links = JSON.parse(storage.get("links") ?? "") || {}; } catch { /* nothing saved */ }
  }

  // For the button that puts moved cards back.
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  isMoved = () => this.shown.some(n => !this.extras.includes(n.id) && this.placeKey(n.id) in this.moved);
  // Every machine has its own places. This computer has no prefix, "|" cannot be in an address.
  private placeKey(id: string, tall = this.tall) { return (this.machine && this.machine + "|") + (tall ? "tall " : "") + id; }
  private saveMoved() { if (!isDemo) storage.set("places", JSON.stringify(this.moved)); for (const f of this.listeners) f(); }

  worldRef = (e: HTMLElement | null) => { this.world = e; };
  backdropRef = (e: SVGSVGElement | null) => { this.backdrop = e; };
  tileRef = (e: SVGPatternElement | null) => { this.tile = e; };

  skyRef = (e: SVGGElement | null) => { this.sky = e; if (!e) { this.bits = []; this.sparks = []; } };

  /** Tells where the model lies now. When that changes, its layers fly to the cards, or back when it leaves. */
  model(name: string, places: readonly Place[]) {
    const key = this.machine + JSON.stringify([name, places.map(p => [p.id, Math.round(p.weights)])]);
    if (key === this.placed) return this.look(this.near);
    const first = !this.placed, old = this.places;
    this.placed = key; this.places = places;
    this.look(this.near);
    if (places.length) this.globe = cutGlobe(places);
    for (const n of this.all.values()) n.full = 0;
    if (places.length) this.fly(places, false, first ? 900 : 0);
    else if (!first) this.fly(old.filter(p => !this.node(p.id).gpu?.lost), true, 0);
  }
  private fly(places: readonly Place[], back: boolean, wait: number) {
    for (const b of this.bits) b.e.remove();
    this.bits = [];
    const sum = places.reduce((a, p) => a + p.weights, 0);
    if (!this.sky || !sum || this.still.matches || document.hidden) {
      this.sent = 0;
      for (const p of places) this.node(p.id).full = back ? 0 : 1;
      return;
    }
    let i = 0, till = 0;
    for (const p of places) {
      till += p.weights / sum * BITS;
      const n = this.node(p.id); n.due = Math.round(till) - i; n.come = 0; n.full = back || n.due ? 0 : 1;
      for (; i < Math.round(till); i++) {
        const e = document.createElementNS("http://www.w3.org/2000/svg", "rect");
        e.setAttribute("x", "-1.7"); e.setAttribute("y", "-11"); e.setAttribute("width", "3.4"); e.setAttribute("height", "22");
        e.setAttribute("fill", p.color); e.style.display = "none";
        this.sky.append(e);
        const to = this.node(p.id), born = performance.now() + wait + i * 30;
        this.bits.push({ e, to, born });
      }
    }
    this.sent = this.bits.length;
    if (back) for (const b of this.bits) b.e.dataset.back = "";
  }
  /** From the model over the motherboard to a card, through the same lines the user sees. */
  private route(to: Node, k: number): Point | null {
    const m = this.node("model").curve, c = to.curve;
    if (!m || !c) return null;
    const start = to.lead ?? c[0], way = [turned(m), straight(m[0], start), ...to.lead ? [straight(to.lead, c[0])] : [], c];
    const long = way.map(w => Math.hypot(w[3][0] - w[0][0], w[3][1] - w[0][1])), all = long.reduce((a, b) => a + b, 0);
    let d = k * all;
    for (let i = 0; i < way.length; i++) { if (d <= long[i] || i === way.length - 1) return along(way[i], long[i] ? Math.min(1, d / long[i]) : 1); d -= long[i]; }
    return null;
  }
  private flying(now: number) {
    if (this.bits.length) this.bits = this.bits.filter(b => {
      const age = (now - b.born) / FLIGHT, back = "back" in b.e.dataset;
      if (age < 0) return true;
      const k = age * age * (3 - 2 * age), p = age < 1 ? this.route(b.to, back ? 1 - k : k) : null;
      if (p) { b.e.style.display = ""; b.e.setAttribute("transform", `translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})`); return true; }
      b.e.remove();
      const end = back ? this.node("model") : b.to;
      if (!back) { end.come++; end.full = end.come / Math.max(1, end.due); }
      end.got = now; end.card?.setAttribute("data-got", "");
      return false;
    });
    for (const n of this.shown) if (n.got && now - n.got > 220) { n.got = 0; n.card?.removeAttribute("data-got"); }
  }

  /** Sends one word through all the cards that hold the model and back. */
  private speak(now: number) {
    if (!this.sky || this.still.matches || document.hidden || now - this.spoke < 520 || this.sparks.length > 5 || this.bits.length) return;
    this.spoke = now;
    const e = document.createElementNS("http://www.w3.org/2000/svg", "g"); e.setAttribute("class", "spark");
    for (let i = 0; i < TAIL; i++) { const c = document.createElementNS("http://www.w3.org/2000/svg", "circle"); c.setAttribute("r", (4.4 - i * .28).toFixed(2)); c.style.opacity = (1 - i / TAIL).toFixed(2); e.append(c); }
    this.sky.append(e); this.sparks.push({ e, born: now, stop: 0 });
  }
  /** The way of a word: over the motherboard into every card in turn, then back to the model. */
  private tour() {
    const m = this.node("model").curve, way: { c: Curve; at?: Node }[] = [];
    if (!m) return null;
    let last = m[0]; way.push({ c: turned(m) });
    for (const p of [...this.places].sort((a, b) => Number(b.id === "ram") - Number(a.id === "ram"))) {
      const n = this.node(p.id), c = n.curve;
      if (!c) continue;
      const start = n.lead ?? c[0], lead = n.lead && straight(n.lead, c[0]);
      way.push({ c: straight(last, start) }); if (lead) way.push({ c: lead });
      way.push({ c, at: n }, { c: turned(c) }); if (lead) way.push({ c: turned(lead) });
      last = start;
    }
    way.push({ c: straight(last, m[0]) }, { c: m });
    const ends: number[] = []; let all = 0;
    for (const { c } of way) ends.push(all += Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]));
    return { way, ends, all };
  }
  private sparkle(now: number) {
    const t = this.sparks.length ? this.tour() : null;
    if (!t) { for (const s of this.sparks) s.e.remove(); this.sparks = []; }
    else this.sparks = this.sparks.filter(s => {
      // Longer ways are taken faster, so eight cards do not take forever.
      const speed = PACE * Math.max(1, t.all / 2600), head = (now - s.born) * speed;
      if (head - TAIL * GAP > t.all) { s.e.remove(); return false; }
      for (; s.stop < t.way.length && t.ends[s.stop] <= head; s.stop++) { const n = t.way[s.stop].at; if (n) { n.lit = n.said = now; n.card?.setAttribute("data-lit", ""); } }
      for (let i = 0; i < TAIL; i++) {
        const c = s.e.children[i] as SVGCircleElement, d = head - i * GAP;
        if (d < 0 || d > t.all) { c.setAttribute("visibility", "hidden"); continue; }
        const k = t.ends.findIndex(x => x >= d), from = k ? t.ends[k - 1] : 0, p = along(t.way[k].c, t.ends[k] > from ? (d - from) / (t.ends[k] - from) : 1);
        c.setAttribute("visibility", "visible"); c.setAttribute("cx", p[0].toFixed(1)); c.setAttribute("cy", p[1].toFixed(1));
      }
      return true;
    });
    for (const n of this.shown) if (n.lit && now - n.lit > 170) { n.lit = 0; n.card?.removeAttribute("data-lit"); }
  }

  /** A card leans towards the mouse as if it lay on a finger. */
  lean(n: Node, x: number, y: number) { n.aim = this.still.matches ? [0, 0] : [x, y]; }
  private leaning(dt: number) {
    for (const n of this.shown) {
      const [x, y] = n.lean, [X, Y] = n.aim;
      if (x === X && y === Y) continue;
      const k = 1 - Math.exp(-dt * 12);
      n.lean = Math.abs(X - x) + Math.abs(Y - y) < .004 ? [X, Y] : [x + (X - x) * k, y + (Y - y) * k];
      const s = n.card?.style, [a, b] = n.lean;
      if (!s) continue;
      s.transform = a || b ? `perspective(720px) rotateX(${(-b * 9).toFixed(2)}deg) rotateY(${(a * 11).toFixed(2)}deg)` : "";
    }
  }

  /** The pointer is on a card or on a layer: what belongs together stands out, the rest steps back. */
  look(id: string | null) {
    this.near = id;
    const strip = this.node("model").card, on = id !== null && this.places.some(p => p.id === id);
    strip?.toggleAttribute("data-look", on);
    for (const e of strip?.querySelectorAll<SVGRectElement>(".layer") ?? []) e.toggleAttribute("data-lit", on && e.dataset.at === id);
    for (const n of this.all.values()) {
      n.card?.toggleAttribute("data-near", on && n.id === id);
      n.path?.parentElement?.toggleAttribute("data-dim", on && n.id !== id && n.id !== "model");
    }
  }

  node(id: string) {
    let n = this.all.get(id);
    if (!n) this.all.set(id, n = new Node(id));
    return n;
  }

  /** Takes new readings. Cards are laid out again only when the set of cards changes. */
  sync(gpus: Shown[], mains: Main[], machine: string) {
    this.gpus = gpus; this.mains = mains; this.machine = machine;
    for (const g of gpus) this.node(g.id).gpu = g;
    const shape = machine + mains.map(m => m.id) + JSON.stringify(gpus.map(g => [g.id, g.lost ? 0 : has(g.fan)]));
    if (shape !== this.shape) { this.shape = shape; this.arrange(); }
  }

  setExtras(ids: string[]) {
    if (ids.join() === this.extras.join()) return;
    this.extras = ids;
    if (this.shown.length) this.arrange();
  }
  /** Gives a new element its place: the free one nearest to a point of the window. */
  place(id: string, x: number, y: number) {
    const X = (x - this.cam.x) / this.cam.z, Y = (y - this.cam.y) / this.cam.z, gap = 20;
    const free = (a: number, b: number) => this.shown.every(n => Math.abs((n.to ?? [n.x])[0] - a) >= W + gap || Math.abs((n.to ?? [0, n.y])[1] - b) >= H + gap);
    let best: Point = [X, Y];
    search: for (let r = 0; r < 3000; r += 20) for (let i = 0; i < 24; i++) {
      const a = X + r * Math.cos(i * Math.PI / 12), b = Y + r * Math.sin(i * Math.PI / 12);
      if (free(a, b)) { best = [a, b]; break search; }
    }
    this.moved[this.placeKey(id)] = [Math.round(best[0]), Math.round(best[1])];
    this.saveMoved();
  }
  forget(id: string) { delete this.moved[this.placeKey(id, false)]; delete this.moved[this.placeKey(id, true)]; this.saveMoved(); }
  forgetMachine(m: string) { for (const k of Object.keys(this.moved)) if (k.startsWith(m + "|") || k.startsWith(`tall ${m}|`) || k.endsWith("cpu " + m)) delete this.moved[k]; this.saveMoved(); }

  /** Motherboards on the board now: with readings, and the drawn ones. */
  get boards() { return [...this.mains.map(m => m.id), ...this.extras.filter(e => e.startsWith("board"))]; }
  allLinks = () => this.links;
  /** The motherboard a card hangs on: the one the user has chosen, or the one it really reports from. */
  hostOf(g: Shown) { const to = this.links[this.placeKey(g.id, false)]; return to && this.boards.includes(to) ? to : g.home; }
  link(id: string, to: string) {
    const key = this.placeKey(id, false), { [key]: _, ...rest } = this.links;
    this.links = this.node(id).gpu?.home === to ? rest : { ...rest, [key]: to };
    if (!isDemo) storage.set("links", JSON.stringify(this.links));
    this.dirty = true;
    for (const f of this.listeners) f();
  }
  /** The free end of a line follows the pointer. The motherboard under it lights up. */
  hold(n: Node, x: number, y: number) {
    const X = (x - this.cam.x) / this.cam.z, Y = (y - this.cam.y) / this.cam.z, near = 14;
    const over = this.boards.map(id => this.node(id)).findLast(b => X > b.x - near && X < b.x + W + near && Y > b.y - near && Y < b.y + H + near) ?? null;
    this.mark(over); this.pull = { n, x: X, y: Y, over }; this.dirty = true;
  }
  /** Lets the line go. Returns false when there was no motherboard under it, it goes back then. */
  drop(cancel = false) {
    const p = this.pull; this.mark(null); this.pull = null; this.dirty = true;
    if (p?.over && !cancel) this.link(p.n.id, p.over.id);
    return !!p?.over;
  }
  private mark(over: Node | null) {
    if (this.pull?.over === over) return;
    if (this.pull?.over?.card) delete this.pull.over.card.dataset.over;
    if (over?.card) over.card.dataset.over = "";
  }

  private arrange() {
    this.tall = innerWidth <= 700 && innerHeight > innerWidth;
    const old = new Set(this.shown), gs = this.gpus.filter(g => g.home === "cpu"), two = gs.length > 4, STEP = two ? 220 : 244;
    const right = two ? Math.ceil(gs.length / 2) : gs.length;
    this.shown = [];
    const put = (id: string, x: number, y: number) => {
      const n = this.node(id);
      const p = this.moved[this.placeKey(id)] ?? [x, y];
      if (old.has(n) && !this.still.matches) n.to = [p[0], p[1]]; else { [n.x, n.y] = p; n.to = null; }
      if (!old.has(n)) n.angle = n.speed = 0;
      this.shown.push(n);
    };
    put("cpu", 0, 0);
    if (this.tall) {
      put("ram", -SIDE, -H - 50); put("model", SIDE, -H - 50);
      gs.forEach((g, i) => put(g.id, gs.length === 1 ? 0 : i % 2 ? SIDE : -SIDE, H + 90 + (i >> 1) * (H + 70)));
    } else {
    put("ram", two ? 0 : -COL, two ? -STEP * 1.3 : -STEP * .6);
    put("model", two ? 0 : -COL, two ? STEP * 1.3 : STEP * .6);
    gs.forEach((g, i) => {
      const r = i < right, k = r ? i : i - right, m = r ? right : gs.length - right;
      put(g.id, r ? COL : -COL, (k - (m - 1) / 2) * STEP);
    });
    }
    // Every other machine is a row of its own under the main one: its motherboard, then its cards.
    let y = Math.max(...this.shown.map(n => n.to ? n.to[1] : n.y)) + H + 44;
    for (const m of this.mains.slice(1)) {
      const own = this.gpus.filter(g => g.home === m.id);
      if (this.tall) {
        put(m.id, 0, y);
        own.forEach((g, i) => put(g.id, own.length === 1 ? 0 : i % 2 ? SIDE : -SIDE, y + H + 90 + (i >> 1) * (H + 70)));
        y += H + 90 + Math.ceil(own.length / 2) * (H + 70);
      } else {
        put(m.id, 0, y + Math.max(0, own.length - 1) * STEP / 2);
        own.forEach((g, i) => put(g.id, COL, y + i * STEP));
        y += Math.max(1, own.length) * STEP;
      }
    }
    // An element without a place, after the window was turned: under all the cards.
    const under = Math.max(...this.shown.map(n => n.to ? n.to[1] : n.y)) + H + 40;
    this.extras.forEach((id, i) => put(id, i % 2 ? SIDE : -SIDE, under + (i >> 1) * (H + 40)));
    if (!this.touched) old.size ? this.glide() : this.fit();
    this.paint();
  }

  /** The "Fit" button: shows the whole board, the cards stay where the user put them. */
  showAll() { this.touched = false; this.glide(); }
  /** Makes room for the panel, so it does not cover the cards. After the user moved the view it stays as it is. */
  setRoom(who: string, width: number) {
    const was = this.inset + this.west;
    this.rooms[who] = width;
    if (was !== this.inset + this.west && !this.touched) this.glide();
  }
  private get inset() { return Math.max(0, ...Object.entries(this.rooms).map(([k, v]) => k === "west" ? 0 : v)); }
  /** The start screen stands on the left. */
  private get west() { return this.rooms.west ?? 0; }
  /** A word has come from the model: the light runs along its line and through its layers. */
  word() { this.talk = 1; this.speak(performance.now()); }
  private glide() {
    const from = { ...this.cam };
    this.fit();
    if (!this.still.matches) { this.goal = { ...this.cam }; Object.assign(this.cam, from); }
    this.dirty = true;
  }
  /** Puts moved cards back. */
  tidy() {
    for (const n of this.shown) if (!this.extras.includes(n.id)) delete this.moved[this.placeKey(n.id)];
    this.touched = false; this.arrange(); this.saveMoved();
  }

  private fit() {
    this.goal = null;
    const v = this.shown;
    if (!v.length) return;
    const xs = v.map(n => n.to ? n.to[0] : n.x), ys = v.map(n => n.to ? n.to[1] : n.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs) + W, y1 = Math.max(...ys) + H;
    const slim = innerWidth <= 700, top = slim ? 84 : 102, bottom = slim ? (isDemo ? 122 : 74) : 84, side = slim ? 10 : 36;
    const w = innerWidth - side * 2 - this.inset - this.west, h = innerHeight - top - bottom, c = this.cam;
    c.z = Math.max(.15, Math.min(1.15, w / (x1 - x0), h / (y1 - y0)));
    c.x = side + this.west + (w - (x1 - x0) * c.z) / 2 - x0 * c.z;
    c.y = top + (h - (y1 - y0) * c.z) / 2 - y0 * c.z;
    // Many cards on a phone: keep them readable and start from the top, the rest is one swipe away.
    if (this.tall && c.z < .58) { c.z = Math.min(.62, w / (x1 - x0)); c.x = side + (w - (x1 - x0) * c.z) / 2 - x0 * c.z; c.y = top - y0 * c.z; }
  }

  resized = () => {
    if (this.tall !== (innerWidth <= 700 && innerHeight > innerWidth)) { this.touched = false; return this.arrange(); }
    if (!this.touched) { this.fit(); this.dirty = true; }
  };

  pan(dx: number, dy: number) { this.goal = null; this.cam.x += dx; this.cam.y += dy; this.touched = this.dirty = true; }

  zoom(by: number, x = innerWidth / 2, y = innerHeight / 2) {
    this.goal = null;
    const c = this.cam, z = Math.max(Math.min(.25, c.z), Math.min(2.5, c.z * by)), f = z / c.z;
    c.x = x - (x - c.x) * f; c.y = y - (y - c.y) * f; c.z = z;
    this.touched = this.dirty = true;
  }

  get scale() { return this.cam.z; }
  move(n: Node, x: number, y: number) { n.to = null; n.x = x; n.y = y; this.dirty = true; }
  /** Remembers the place of a card after the user moved it. */
  keep(n: Node) {
    this.touched = true; this.moved[this.placeKey(n.id)] = [Math.round(n.x), Math.round(n.y)];
    this.saveMoved();
  }

  /** True when the panel on the right would cover the card, it opens on the left then. */
  onRight(id: string) { return !!this.rooms.chat || (this.touched || innerWidth <= 1240) && this.cam.x + (this.node(id).x + W / 2) * this.cam.z > innerWidth / 2; }

  private paint() {
    this.dirty = false;
    const { cam, pull } = this;
    if (this.world) this.world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`;
    this.tile?.setAttribute("patternTransform", `translate(${cam.x} ${cam.y}) scale(${cam.z})`);
    // From far away the lines come close together, so they are drawn weaker.
    if (this.backdrop) this.backdrop.style.opacity = String(Math.max(.4, Math.min(1, cam.z / .7)));
    for (const n of this.shown) {
      if (n.card) { n.card.style.left = n.x + "px"; n.card.style.top = n.y + "px"; }
      if (!n.path || !n.run || !n.label) continue;
      // A held line starts at the pointer: as if a motherboard of no size stood there.
      const held = pull?.n === n && !pull.over ? pull : null, c = held ? { x: held.x - W / 2, y: held.y - H / 2 } : pull?.n === n ? pull.over! : this.node(n.gpu ? this.hostOf(n.gpu) : "cpu");
      const dx = n.x - c.x, dy = n.y - c.y;
      let a: Point, b: Point, c1: Point, c2: Point;
      n.lead = null;
      if (held) {
        const s = Math.sign(dx) || 1, k = Math.max(40, Math.abs(dx) / 2 - W / 4) * s;
        a = [held.x, held.y]; b = [n.x + (s > 0 ? 0 : W), n.y + H / 2];
        c1 = [a[0] + k, a[1]]; c2 = [b[0] - k, b[1]];
      } else if (this.tall && n.gpu && dy > H) {
        // Down between the two columns, then into the card from above. Each line has its own place in the gap.
        const off = this.gpus.indexOf(n.gpu) * 4 - (this.gpus.length - 1) * 2;
        b = [n.x + W / 2, n.y]; a = [c.x + W / 2 + off, b[1] - 74]; n.lead = [a[0], c.y + H];
        c1 = [a[0], b[1] - 14]; c2 = [b[0], b[1] - 60];
      } else if (Math.abs(dx) > W) {
        const s = Math.sign(dx);
        a = [c.x + (s > 0 ? W : 0), c.y + H / 2]; b = [n.x + (s > 0 ? 0 : W), n.y + H / 2];
        const k = Math.max(50, Math.abs(b[0] - a[0]) / 2) * s;
        c1 = [a[0] + k, a[1]]; c2 = [b[0] - k, b[1]];
      } else {
        const s = Math.sign(dy) || 1;
        a = [c.x + W / 2, c.y + (s > 0 ? H : 0)]; b = [n.x + W / 2, n.y + (s > 0 ? 0 : H)];
        const k = Math.max(30, Math.abs(b[1] - a[1]) / 2) * s;
        c1 = [a[0], a[1] + k]; c2 = [b[0], b[1] - k];
      }
      n.curve = [a, c1, c2, b];
      const lead = n.lead ? `M${n.lead}L${a}` : "", d = lead + draw(n.curve);
      n.path.setAttribute("d", n.cut > .002 && !held ? lead + this.torn(n) : d); n.run.setAttribute("d", d); n.hit?.setAttribute("d", d);
      n.label.setAttribute("x", String((a[0] + b[0]) / 2)); n.label.setAttribute("y", String((a[1] + b[1]) / 2));
    }
  }

  /** Two loose ends instead of a line. They hang down, and swing while the spring is moving. */
  private torn(n: Node) {
    const gap = .2 * Math.min(1.25, n.cut), sag = 52 * n.cut, one = part(n.curve!, 0, .5 - gap), two = part(n.curve!, .5 + gap, 1);
    one[3] = [one[3][0] - sag * .3, one[3][1] + sag]; one[2] = [one[2][0] + sag * .12, one[2][1] + sag * .2];
    two[0] = [two[0][0] + sag * .3, two[0][1] + sag * .8]; two[1] = [two[1][0] - sag * .12, two[1][1] + sag * .15];
    return draw(one) + draw(two);
  }
  private tear(dt: number) {
    for (const n of this.shown) {
      const goal = n.gpu?.lost ? 1 : 0;
      if (n.cut === goal && !n.pace) continue;
      if (this.still.matches) { n.cut = goal; n.pace = 0; } else {
        // Torn it swings for a moment, joined again it closes without going past zero.
        n.pace += ((goal - n.cut) * 210 - n.pace * (goal ? 9 : 24)) * dt; n.cut = Math.max(0, n.cut + n.pace * dt);
        if (Math.abs(goal - n.cut) < .003 && Math.abs(n.pace) < .03) { n.cut = goal; n.pace = 0; }
      }
      this.dirty = true;
    }
  }

  /** Starts the animation loop and returns a function that stops it. */
  start() {
    const tick = (now: number) => { this.frame(now); id = requestAnimationFrame(tick); };
    let id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }

  private talking(dt: number) {
    const n = this.node("model"), { run, card } = n;
    this.talk = this.still.matches ? 0 : Math.max(0, this.talk - dt * 1.6);
    const on = this.talk > 0;
    if (card && card.hasAttribute("data-talk") !== on) card.toggleAttribute("data-talk", on);
    if (run && run.style.display !== "none") run.style.display = "none"; // the words themselves are the light on this line
  }

  /** The globe and the cards. Each is drawn only when something in its picture has changed. */
  private solids(now: number, dt: number) {
    const scale = Math.max(1, Math.min(3, Math.ceil(devicePixelRatio * this.cam.z * 2) / 2)), live = !this.still.matches, m = this.node("model"), on = this.places.length > 0;
    const ease = (from: number, to: number, k: number) => !live || Math.abs(to - from) < .004 ? to : from + (to - from) * Math.min(1, dt * k);
    if (live && (on || this.talk)) this.spin += dt * (.1 + this.talk * .55);
    // The globe takes its colors as the layers set out, and loses them as they come back.
    const waiting = this.bits.filter(b => now < b.born || "back" in b.e.dataset).length;
    this.spread = ease(this.spread, this.sent && this.bits.length ? on ? 1 - waiting / this.sent : waiting / this.sent : on ? 1 : 0, 10);
    const paint = (n: Node, key: string, f: (g: CanvasRenderingContext2D) => void) => {
      if (!n.pic || n.drawn === (key += "|" + scale)) return;
      const g = pen(n.pic, scale);
      if (g) { f(g); n.drawn = key; }
    };
    const since = (now - this.spoke) / 1100, word = live && this.spoke && since < 1 ? since * 1.2 - .1 : -1, near = on && this.places.some(p => p.id === this.near) ? this.near : null, hot = (id: string) => { const g = this.node(id).gpu; return !!g && !g.old && isHot(g); };
    paint(m, [this.spin.toFixed(3), this.spread.toFixed(3), word.toFixed(3), near, this.placed, this.globe.cuts.map(c => hot(c.id))].join(), g => drawGlobe(g, { ...this.globe, spin: this.spin, full: this.spread, word, near, hot }));
    for (const n of this.shown) {
      const c = n.gpu;
      if (!c || !n.pic) continue;
      n.fill = c.lost ? 0 : ease(n.fill, n.full, 9);
      const at = (now - n.said) / 520, word = live && n.said && at < 1 ? at * 1.3 - .15 : -1, color = c.lost ? "#8d9096" : n.pic.dataset.c ?? "#8d9096", red = hot(n.id);
      paint(n, [n.angle.toFixed(1), n.fill.toFixed(3), word.toFixed(2), color, red, fansOf(c)].join(), g => drawGpu(g, { color, hot: red, fans: fansOf(c) > 0, angle: n.angle, fill: n.fill, word }));
    }
  }

  private frame(now: number) {
    const dt = Math.min(.05, (now - this.last) / 1000); this.last = now;
    if (this.goal) {
      const c = this.cam, g = this.goal, k = 1 - Math.exp(-dt * 13);
      c.x += (g.x - c.x) * k; c.y += (g.y - c.y) * k; c.z += (g.z - c.z) * k;
      if (Math.abs(g.x - c.x) + Math.abs(g.y - c.y) + Math.abs(g.z - c.z) * 500 < .5) { Object.assign(c, g); this.goal = null; }
      this.dirty = true;
    }
    for (const n of this.shown) if (n.to) {
      const k = 1 - Math.exp(-dt * 11);
      n.x += (n.to[0] - n.x) * k; n.y += (n.to[1] - n.y) * k;
      if (Math.abs(n.to[0] - n.x) + Math.abs(n.to[1] - n.y) < .5) { [n.x, n.y] = n.to; n.to = null; }
      this.dirty = true;
    }
    this.tear(dt);
    if (this.dirty) this.paint();
    this.flying(now); this.sparkle(now); this.leaning(dt); this.talking(dt);
    for (const n of this.shown) {
      const g = n.gpu, run = n.run;
      if (n.id === "model") continue;
      if (!g) { if (run && run.style.display !== "none") run.style.display = "none"; continue; }
      const off = !!g.old || g.lost || this.still.matches, util = off ? 0 : g.util || 0;
      // Slower than a real fan on purpose: above this speed the blades would seem to turn backwards on a 60 Hz screen.
      const pct = off ? 0 : has(g.fan) ? g.fan : util;
      n.speed += ((pct > 0 ? 80 + pct * 4.6 : 0) - n.speed) * Math.min(1, dt * 1.4);
      if (n.speed > .5) n.angle = (n.angle + n.speed * dt) % 360;
      n.flow = (n.flow + dt * (.12 + util * .0045)) % 1;
      if (run) { run.style.display = util > 1 ? "" : "none"; run.style.strokeDashoffset = (100 - n.flow * 100).toFixed(2); }
    }
    this.solids(now, dt);
  }
}

export type BoardNode = Node;
export const board = new Board();
