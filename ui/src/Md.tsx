import { memo, useState, type ReactNode } from "react";
import { Glyph } from "./Glyph";
import type { Text } from "./text";

/** `code`, **bold** and *italic*. Links stay plain text: the page opens nothing outside. */
function inline(s: string): ReactNode[] {
  return s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/).map((p, i) =>
    i % 2 === 0 ? p : p[0] === "`" ? <kbd key={i}>{p.slice(1, -1)}</kbd> : p.startsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <em key={i}>{p.slice(1, -1)}</em>);
}

/** Cuts an answer into paragraphs, lists, headings and code. Text inside ``` is never cut. */
export function blocks(s: string) {
  const out: string[] = [];
  let code = false, now: string[] = [];
  const flush = () => { if (now.length) out.push(now.join("\n")); now = []; };
  const list = (l: string) => /^\s*([-*+]|\d+[.)])\s/.test(l);
  for (const l of s.replace(/\r/g, "").split("\n")) {
    if (/^\s*```/.test(l)) { if (!code) flush(); now.push(l); if (code) flush(); code = !code; }
    else if (code) now.push(l);
    else if (!l.trim()) flush();
    else {
      if (/^#{1,6}\s/.test(l) || (now.length && list(l) !== list(now[0]) && !/^\s{2,}/.test(l))) flush();
      now.push(l);
      if (/^#{1,6}\s/.test(l)) flush();
    }
  }
  flush();
  return out;
}

const Block = memo(function Block({ text, L }: { text: string; L: Text }) {
  const [done, setDone] = useState(false);
  if (/^\s*```/.test(text)) {
    const lines = text.split("\n"), code = lines.slice(1, /^\s*```\s*$/.test(lines.at(-1)!) && lines.length > 1 ? -1 : undefined).join("\n");
    const copy = async () => { try { await navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* the text can still be selected */ } };
    return <div className="code"><div><span>{lines[0].replace(/^\s*```/, "").trim()}</span><button onClick={copy}><Glyph name={done ? "ok" : "copy"} />{done ? L.copied : L.copy}</button></div><pre>{code}</pre></div>;
  }
  if (/^#{1,6}\s/.test(text)) return <p className="head2">{inline(text.replace(/^#+\s+/, ""))}</p>;
  if (/^\s*([-*+]|\d+[.)])\s/.test(text)) {
    const items = text.split("\n").reduce<{ mark: string; deep: boolean; text: string }[]>((a, l) => {
      const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
      if (m) a.push({ mark: /\d/.test(m[2]) ? m[2] : "", deep: m[1].length > 1, text: m[3] }); else a[a.length - 1].text += "\n" + l.trim();
      return a;
    }, []);
    return <ul>{items.map((i, k) => <li key={k} className={i.deep ? "deep" : ""}><span className={i.mark ? "" : "dot"}>{i.mark}</span><div>{inline(i.text)}</div></li>)}</ul>;
  }
  return <p>{inline(text)}</p>;
});

export const Md = memo(function Md({ text, L }: { text: string; L: Text }) {
  return blocks(text).map((b, i) => <Block key={i} text={b} L={L} />);
});
