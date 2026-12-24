// What the menu of the right mouse button offers for every place.
import { board } from "./board";
import { extras } from "./extras";
import { isDemo } from "./feed";
import { fmt } from "./gpu";
import type { Items } from "./Menu";
import { LIMITS, talk, type TalkState } from "./talk";
import type { Lang, Text } from "./text";

export type Target = { on: "board" | "chat" | "cooldown" | "pick" } | { on: "card"; id: string } | { on: "extra"; id: string } | { on: "message"; i: number };
export interface Does { x: number; y: number; details: (id: string) => void; chat: () => void; models: () => void; log: () => void }

const copy = (text: string) => { void navigator.clipboard.writeText(text).catch(() => { /* the text can still be selected */ }); };

export function itemsFor(target: Target, t: TalkState, lang: Lang, L: Text, does: Does): Items {
  const cooldown: Items[number][] = [0, ...LIMITS].map(l => ({ label: l ? l + " °C" : L.off, checked: t.limit === l, run: () => talk.setLimit(l) }));
  const own = t.models?.filter(m => m.server === "ollama") ?? [], loaded = own.filter(m => m.loaded);
  const pick = (t.models ?? []).map(m => ({ label: m.name, checked: t.chosen === `${m.server} ${m.name}`, note: [m.bytes && `${fmt(lang, m.bytes / 2 ** 30, 1)} ${L.GB}`, m.loaded && L.loaded].filter(Boolean).join(", "), run: () => void talk.swap(m) }));
  const ai: Items = isDemo ? [] : [
    { label: L.stopAi, icon: "stop", off: !t.busy && t.queued === null, run: () => { talk.cancel(); talk.stop(); } },
    { label: loaded.length ? L.swap : L.load2, icon: "swap", off: !!t.working, sub: pick },
    ...loaded.map(m => ({ label: `${L.unload}: ${m.name}`, icon: "eject" as const, off: !!t.working, run: () => { if (t.chosen === "ollama " + m.name) talk.stop(); void talk.put(m, "unload"); } })),
    { label: L.cooldown, icon: "temp", note: t.limit ? t.limit + " °C" : L.off, sub: cooldown as Exclude<Items[number], null>[] },
  ];
  const remote = extras.snapshot().some(e => e.kind === "remote" && (e.at ?? "") === board.machine);
  const add: Items = [
    { label: L.addNote, icon: "note", run: () => extras.add("note", does.x, does.y) },
    ...(isDemo ? [] : [{ label: L.addRemote, icon: "remote" as const, off: remote, run: () => extras.add("remote", does.x, does.y) }]),
  ];
  switch (target.on) {
    case "cooldown": return cooldown;
    case "pick": return pick;
    case "extra": return [{ label: L.remove, icon: "close", run: () => extras.remove(target.id) }, null, ...add];
    case "card": return [
      { label: L.details, icon: "more", run: () => does.details(target.id) },
      ...(target.id === "model" ? [{ label: L.lookInside, icon: "weights" as const, run: does.models }, ...(isDemo ? [] : [{ label: L.chatTitle, icon: "chat" as const, run: does.chat }, { label: L.log, icon: "log" as const, run: does.log }])] : []),
      ...(ai.length && target.id !== "ram" && target.id !== "cpu" ? [null, ...ai] : []),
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
