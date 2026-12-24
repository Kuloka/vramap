// What the menu of the right mouse button offers for every place.
import { board } from "./board";
import { extras } from "./extras";
import { feed, isDemo } from "./feed";
import { cpuName, fmt, type Whole } from "./gpu";
import type { Item, Items } from "./Menu";
import { KEEP, sameOptions, setup } from "./setup";
import { LIMITS, talk, type TalkState } from "./talk";
import type { Lang, Text } from "./text";

export type Target = { on: "board" | "chat" | "cooldown" | "pick" } | { on: "card"; id: string } | { on: "extra"; id: string } | { on: "line"; id: string } | { on: "message"; i: number };
export interface Does { x: number; y: number; details: (id: string) => void; chat: () => void; models: () => void; history: () => void; log: () => void; connect: () => void; api: () => void; /** Remembered machines. */ known: string[]; whole: Whole | null }

const copy = (text: string) => { void navigator.clipboard.writeText(text).catch(() => { /* the text can still be selected */ }); };

export function itemsFor(target: Target, t: TalkState, lang: Lang, L: Text, does: Does): Items {
  const cooldown: Items[number][] = [0, ...LIMITS].map(l => ({ label: l ? l + " °C" : L.off, checked: t.limit === l, run: () => talk.setLimit(l) }));
  const loaded = (t.models ?? []).filter(m => m.loaded);
  const pick = (t.models ?? []).map(m => ({ label: m.name, checked: t.chosen === `${m.server} ${m.name}`, note: [m.bytes && `${fmt(lang, m.bytes / 2 ** 30, 1)} ${L.GB}`, m.loaded && L.loaded].filter(Boolean).join(", "), run: () => void talk.swap(m) }));
  const ai: Items = isDemo ? [] : [
    { label: L.stopAi, icon: "stop", off: !t.busy && t.queued === null, run: () => { talk.cancel(); talk.stop(); } },
    { label: loaded.length ? L.swap : L.load2, icon: "swap", off: !!t.working, sub: pick },
    ...loaded.map(m => ({ label: `${L.unload}: ${m.name}`, icon: "eject" as const, off: !!t.working, run: () => { if (t.chosen === `${m.server} ${m.name}`) talk.stop(); void talk.put(m, "unload"); } })),
    { label: L.cooldown, icon: "temp", note: t.limit ? t.limit + " °C" : L.off, sub: cooldown as Exclude<Items[number], null>[] },
  ];
  const remote = extras.snapshot().some(e => e.kind === "remote" && (e.at ?? "") === board.machine);
  // More motherboards: a machine with readings, or one that is only drawn. A line can go to the drawn one at once.
  const mains = does.whole?.mains ?? [], here = [does.whole?.machine, ...mains.map(m => m.at)];
  const more = (line?: string): Item[] => [
    ...(isDemo ? [] : does.known.filter(a => !here.includes(a)).map(a => ({ label: a, icon: "link" as const, note: L.withData, run: () => { void feed.beside(a, true); if (line) board.link(line, "cpu " + a); } }))),
    { label: L.drawBoard, icon: "pcie", run: () => { const id = extras.add("board", does.x, does.y); if (id && line) board.link(line, id); } },
    ...(isDemo ? [] : [{ label: L.connectMore, icon: "plus" as const, run: does.connect }]),
  ];
  const lineTo = (id: string): Item[] => {
    const g = does.whole?.gpus.find(g => g.id === id);
    if (!g) return [];
    const now = board.hostOf(g), name = (b: string) => { const m = mains.find(m => m.id === b); return m ? cpuName(m.host.cpu) : extras.snapshot().find(e => e.id === b)?.text || L.mainboard; };
    return [...board.boards.map(b => ({ label: name(b), note: b === g.home ? L.realBoard : mains.find(m => m.id === b)?.at ?? "", checked: b === now, run: () => board.link(id, b) })), ...more(id)];
  };
  // What the model may do with this card at the next start.
  const ruleFor = (id: string): Item[] => {
    const g = does.whole?.gpus.find(g => g.id === id), now = setup.snapshot().options.cards?.[id] ?? 0;
    if (!g || g.at || does.whole!.machine) return [];
    const one = (keep: number, label: string): Item => ({ label, checked: now === keep, run: () => setup.card(id, keep) });
    return [{ label: L.ruleFor, icon: "rules", note: now < 0 ? L.ruleOff : now ? fmt(lang, now / 1024) + " " + L.GB : "", sub: [one(0, L.ruleAny), ...KEEP.filter(k => !g.memTotal || k < g.memTotal * .8).map(k => one(k, L.ruleKeep.replace("{n}", fmt(lang, k / 1024)))), one(-1, L.ruleOff)] }];
  };
  // Another profile starts the running model anew with it.
  const own = (t.models ?? []).find(m => m.server === "vramap"), { rules, options } = setup.snapshot();
  const profiles: Item[] = own && rules.profiles.length ? [{ label: L.profile, icon: "rules", off: !!t.working, note: rules.profiles.find(p => sameOptions(p.options, options))?.name ?? "",
    sub: rules.profiles.map(p => ({ label: p.name, checked: sameOptions(p.options, options), run: () => { setup.take(p.options); void talk.launch("", own.name, 0, p.options); } })) }] : [];
  const add: Items = [
    { label: L.addBoard, icon: "pcie", sub: more() },
    { label: L.addNote, icon: "note", run: () => extras.add("note", does.x, does.y) },
    ...(isDemo ? [] : [{ label: L.addRemote, icon: "remote" as const, off: remote, run: () => extras.add("remote", does.x, does.y) }]),
  ];
  switch (target.on) {
    case "cooldown": return cooldown;
    case "pick": return pick;
    case "line": return lineTo(target.id);
    case "extra": return [{ label: L.remove, icon: "close", run: () => extras.remove(target.id) }, null, ...add];
    case "card": return [
      { label: L.details, icon: "more", run: () => does.details(target.id) },
      ...(does.whole?.gpus.some(g => g.id === target.id) ? [{ label: L.lineTo, icon: "pcie" as const, sub: lineTo(target.id) }] : []),
      ...(does.whole?.gpus.some(g => g.id === target.id) ? [{ label: L.history, icon: "history" as const, run: does.history }] : []),
      ...ruleFor(target.id),
      ...(target.id.startsWith("cpu ") ? [{ label: L.takeOff, icon: "close" as const, run: () => void feed.beside(target.id.slice(4), false) }] : []),
      ...(target.id === "model" ? [{ label: L.lookInside, icon: "weights" as const, run: does.models }, { label: L.why, icon: "history" as const, run: does.history }, ...profiles, ...(isDemo ? [] : [{ label: L.chatTitle, icon: "chat" as const, run: does.chat }, { label: L.api, icon: "link" as const, run: does.api }, { label: L.log, icon: "log" as const, run: does.log }])] : []),
      ...(ai.length && target.id !== "ram" && !target.id.startsWith("cpu") && !target.id.includes("|") ? [null, ...ai] : []),
    ];
    case "message": {
      const m = t.messages[target.i];
      if (!m) return [];
      return [
        { label: L.copy, icon: "copy", off: !m.content, run: () => copy(m.content) },
        { label: L.askAgain, icon: "again", off: t.busy, run: () => void talk.send(talk.back(target.i)) },
        ...(m.role === "user" ? [{ label: L.edit, icon: "note" as const, off: t.busy, run: () => { talk.setDraft(talk.back(target.i)); document.querySelector<HTMLElement>(".say textarea")?.focus(); } }] : []),
        { label: L.remove, icon: "close", off: t.busy, run: () => talk.remove(target.i) }, null, ...ai,
      ];
    }
    case "chat": return [
      { label: L.chatQuick, icon: "play", off: t.busy || !t.chosen, run: () => void talk.send(L.chatAsk) },
      { label: L.addSystem, icon: "note", off: t.system !== null, run: () => { talk.setSystem(""); setTimeout(() => document.querySelector<HTMLElement>(".rule textarea")?.focus(), 30); } },
      { label: L.copyAll, icon: "copy", off: !t.messages.length, run: () => copy(t.messages.map(m => `${m.role === "user" ? L.you : m.model}: ${m.content}`).join("\n\n")) },
      { label: L.clear, icon: "close", off: t.busy || !t.messages.length, run: () => talk.clear() }, null, ...ai,
    ];
    case "board": return [
      ...add, null, ...ai, ...(ai.length ? [{ label: L.chatTitle, icon: "chat" as const, run: does.chat }, null] : []),
      { label: L.fit, icon: "fit", run: () => board.showAll() }, { label: L.tidy, icon: "tidy", off: !board.isMoved(), run: () => board.tidy() },
    ];
  }
}
