// Reading and wording helpers shared by the cards, the lines and the panel.
import type { Lang, Text } from "./text";
import type { GPU, Reading, State } from "./types";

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
export const placeOf = (s: State, g: GPU) => s.model?.devices.find(d => d.gpu === g.index);

// Every card has its own color, used on its line, fans, memory bar and layers. Red and amber stay free for trouble.
const COLORS = ["#4f9fe6", "#3dbb9a", "#d97fae", "#a9bd4b", "#82cbe8", "#cbb086", "#5f9f5c", "#b58fd0"];
export const colorOf = (s: State, g: GPU) => COLORS[s.gpus.findIndex(x => x.id === g.id) % COLORS.length];

export const ramText = (s: State, L: Text, lang: Lang) => {
  const { ramUsed, ramTotal } = s.host;
  return has(ramTotal) && has(ramUsed) ? `${gb(lang, ramUsed)} ${L.of} ${fmt(lang, ramTotal / 1024)} ${L.GB}` : L.noSensor;
};

/** Since when the numbers are old, 0 while they are live. */
export const oldSince = (s: State | null, online: boolean) => !s ? 0 : s.seen ?? (online ? 0 : s.time);
export const when = (lang: Lang, t: number) => new Intl.DateTimeFormat(lang, { ...(new Date(t).toDateString() === new Date().toDateString() ? {} : { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit" }).format(t);

export function problems(s: State, L: Text) {
  const a: { id: string; text: string; hot: boolean }[] = [], add = (g: GPU, text: string) => a.push({ id: g.id, text, hot: isHot(g) });
  for (const g of s.gpus) if (g.lost) add(g, L.pLost(g));
  for (const g of s.gpus) if (isHot(g)) add(g, (isFanDead(g) ? L.pFan : g.throttle ? L.pHot : L.pWarm)(g));
  for (const g of s.gpus) {
    if (isFanDead(g) && !isHot(g)) add(g, L.pFan(g));
    else if (isWarm(g)) add(g, L.pWarm(g));
    if (isNarrow(g)) add(g, L.pNarrow(g));
    if (isFull(g)) add(g, L.pMem(g));
  }
  return a;
}
