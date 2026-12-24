// Reading and wording helpers shared by the cards, the lines and the panel.
import type { Lang, Text } from "./text";
import type { GPU, Host, Reading, State } from "./types";

/** A motherboard with readings: the machine itself, or one beside it. */
export interface Main { id: string; at: string; host: Host; old: number; error?: State["error"] }
/** A card of the whole board: the machine it is in, the motherboard it hangs on, and since when its numbers are old. */
export interface Shown extends GPU { at: string; home: string; old: number }
export interface Whole extends State { gpus: Shown[]; mains: Main[] }

/** Puts the cards of all the machines into one list. Those of the main machine come first. */
export function whole(s: State, online: boolean): Whole {
  const mains: Main[] = [], gpus: Shown[] = [];
  for (const m of [s, ...s.beside ?? []]) {
    const id = m === s ? "cpu" : "cpu " + m.machine, old = oldSince(m, online) || (online ? 0 : s.time);
    mains.push({ id, at: m.machine, host: m.host, old, error: m.error });
    for (const g of m.gpus ?? []) gpus.push({ ...g, at: m === s ? "" : m.machine, home: id, old });
  }
  return { ...s, gpus, mains };
}

export const has = (v: Reading): v is number => v !== null && v !== undefined;
export const fmt = (lang: Lang, v: number, d = 0) => new Intl.NumberFormat(lang, { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
export const gb = (lang: Lang, mib: number) => fmt(lang, mib / 1024, 1);
export const short = (s: string) => s.replace(/^NVIDIA\s+/, "").replace(/^GeForce\s+/, "");
export const cpuName = (s: string) => s.replace(/\((R|TM)\)/gi, "").replace(/\s+(CPU\s*)?@.*$/, "").replace(/\s+\d+-Core Processor.*$/, "").replace(/\s+/g, " ").trim();

export const isHot = (g: GPU) => !g.lost && (g.throttle || (has(g.temp) && g.temp >= 88));
export const isWarm = (g: GPU) => !g.lost && !isHot(g) && has(g.temp) && g.temp >= 80;
export const isNarrow = (g: GPU) => !g.lost && has(g.width) && has(g.widthMax) && g.width * 4 <= g.widthMax;
/** A stopped fan is normal on a cool card, not on a hot one. */
export const isFanDead = (g: GPU) => !g.lost && g.fan === 0 && has(g.temp) && g.temp >= 70;
const isFull = (g: GPU) => !g.lost && has(g.memUsed) && has(g.memTotal) && g.memUsed / g.memTotal > .97;
/** How many fans the drawing of a card gets, by its name. Server cards without a fan sensor have none, they get a heatsink. */
export const fanCount = (name: string) => /\b(3080|3090|4080|4090|5080|5090|7900|9070)\b/.test(name) ? 3 : /\b(3050|1650|1630|A2000)\b/.test(name) ? 1 : 2;
export const fansOf = (g: GPU) => !has(g.fan) && !g.lost && !/GeForce|TITAN/i.test(g.name) ? 0 : fanCount(g.name);
/** The model is known only for the main machine. */
export const placeOf = (s: State, g: GPU & { at?: string }) => g.at ? undefined : s.model?.devices.find(d => d.gpu === g.index);

// Every card has its own color, used on its line, fans, memory bar and layers. Red and amber stay free for trouble.
const COLORS = ["#4f9fe6", "#3dbb9a", "#d97fae", "#a9bd4b", "#82cbe8", "#cbb086", "#5f9f5c", "#b58fd0"];
export const colorAt = (i: number) => COLORS[i % COLORS.length];
export const colorOf = (s: State, g: GPU) => COLORS[s.gpus.findIndex(x => x.id === g.id) % COLORS.length];

export const ramText = (s: State, L: Text, lang: Lang) => {
  const { ramUsed, ramTotal } = s.host;
  return has(ramTotal) && has(ramUsed) ? `${gb(lang, ramUsed)} ${L.of} ${fmt(lang, ramTotal / 1024)} ${L.GB}` : L.noSensor;
};

/** Since when the numbers are old, 0 while they are live. */
export const oldSince = (s: State | null, online: boolean) => !s ? 0 : s.seen ?? (online ? 0 : s.time);
export const when = (lang: Lang, t: number) => new Intl.DateTimeFormat(lang, { ...(new Date(t).toDateString() === new Date().toDateString() ? {} : { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit" }).format(t);

export function problems(s: Whole, L: Text) {
  const a: { id: string; text: string; hot: boolean }[] = [], live = s.gpus.filter(g => !g.old);
  const add = (g: Shown, text: string) => a.push({ id: g.id, text: (g.at && g.at + ": ") + text, hot: isHot(g) });
  for (const g of live) if (g.lost) add(g, L.pLost(g));
  for (const g of live) if (isHot(g)) add(g, (isFanDead(g) ? L.pFan : g.throttle ? L.pHot : L.pWarm)(g));
  for (const m of s.mains.slice(1)) if (m.error === "ssh-failed") a.push({ id: m.id, text: `${m.at}: ${L.sshFailed}`, hot: false });
  for (const g of live) {
    if (isFanDead(g) && !isHot(g)) add(g, L.pFan(g));
    else if (isWarm(g)) add(g, L.pWarm(g));
    if (isNarrow(g)) add(g, L.pNarrow(g));
    if (isFull(g)) add(g, L.pMem(g));
  }
  return a;
}
