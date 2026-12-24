// What the user puts on the board: notes and the control panel. Their places are kept by board.ts with the places of the cards.
import { board } from "./board";
import { isDemo } from "./feed";
import { storage } from "./storage";

export interface Extra { id: string; kind: "note" | "remote" | "board"; text: string; /** The machine it belongs to, left out for this computer. */ at?: string }

class Extras {
  private list: readonly Extra[] = [];
  private listeners = new Set<() => void>();
  constructor() {
    if (!isDemo) try {
      const a: unknown = JSON.parse(storage.get("extras") ?? "[]");
      if (Array.isArray(a)) this.list = a.filter((e): e is Extra => typeof e?.id === "string" && typeof e.text === "string" && ["note", "remote", "board"].includes(e.kind));
    } catch { /* nothing saved */ }
  }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.list;
  private set(l: readonly Extra[]) { this.list = l; if (!isDemo) storage.set("extras", JSON.stringify(l)); for (const f of this.listeners) f(); }

  /** Puts a new element with its corner at this point of the window. */
  add(kind: Extra["kind"], x: number, y: number) {
    const at = board.machine, id = kind === "remote" ? "remote" + (at && " " + at) : kind + Date.now();
    if (this.list.some(e => e.id === id)) return;
    board.place(id, x, y);
    this.set([...this.list, { id, kind, text: "", ...(at && { at }) }]);
    return id;
  }
  remove(id: string) { board.forget(id); this.set(this.list.filter(e => e.id !== id)); }
  forgetMachine(m: string) { this.set(this.list.filter(e => e.at !== m)); }
  write(id: string, text: string) { this.set(this.list.map(e => e.id === id ? { ...e, text } : e)); }
}
export const extras = new Extras();
