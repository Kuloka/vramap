// The weights of one tensor: an overview, a one to one close-up and the numbers.
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { fmt } from "./gpu";
import { canPreview, crop, overview, rowsOf, type Crop, type Model, type Overview, type Tensor } from "./gguf";
import { TYPES } from "./quant";
import type { Lang, Text } from "./text";

const MINUS = [79, 159, 230], PLUS = [203, 176, 134], ZERO = [22, 23, 24];

function draw(c: HTMLCanvasElement, cols: number, rows: number, color: (i: number) => readonly number[]) {
  c.width = cols; c.height = rows;
  const g = c.getContext("2d")!, img = g.createImageData(cols, rows);
  for (let i = 0; i < cols * rows; i++) { const [r, gr, b] = color(i); img.data.set([r, gr, b, 255], i * 4); }
  g.putImageData(img, 0, 0);
}
/** What a tensor does, by the names llama.cpp gives them. Unknown names get no explanation. */
function kindOf(name: string, L: Text) {
  const k = name.replace(/^blk\.\d+\./, "");
  if (/norm/.test(k)) return L.kNorm;
  if (/^token_embd/.test(k)) return L.kEmbd;
  if (/^output\./.test(k)) return L.kOut;
  if (/^ffn_gate_inp/.test(k)) return L.kExp;
  const m = /^(attn_q|attn_k|attn_v|attn_output|ffn_up|ffn_down|ffn_gate)(_exps)?\./.exec(k)?.[1];
  return m ? { attn_q: L.kQ, attn_k: L.kK, attn_v: L.kV, attn_output: L.kAO, ffn_up: L.kUp, ffn_down: L.kDown, ffn_gate: L.kGate }[m] : "";
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

export function Weights({ model, tensor: t, lang, L }: { model: Model; tensor: Tensor; lang: Lang; L: Text }) {
  const big = useRef<HTMLCanvasElement>(null), near = useRef<HTMLCanvasElement>(null);
  const [o, setO] = useState<Overview | null>(null), [c, setC] = useState<Crop | null>(null), [at, setAt] = useState<[number, number]>([48, 32]), [error, setError] = useState("");
  const can = canPreview(t), out = useRef<HTMLParagraphElement>(null);
  const what = kindOf(t.name, L), head = <h3>{t.name}{what && <small>{what}</small>}</h3>;

  // The parent gives this component a key per tensor, so it starts empty for every tensor.
  useEffect(() => {
    if (!can) return;
    let off = false;
    overview(model, t).then(v => { if (!off) { setAt([v.cols >> 1, v.rows >> 1]); setO(v); } }, e => { if (!off) setError(String(e.message ?? e)); });
    return () => { off = true; };
  }, [model, t, can]);
  useEffect(() => {
    if (!o) return;
    let off = false;
    crop(model, t, (at[1] + .5) / o.rows * rowsOf(t) - 16, (at[0] + .5) / o.cols * t.dims[0] - 24).then(v => { if (!off) setC(v); }, e => { if (!off) setError(String(e.message ?? e)); });
    return () => { off = true; };
  }, [model, t, o, at]);
  useEffect(() => {
    if (!o) return;
    const top = [...o.cells].sort((a, b) => a - b)[Math.floor((o.cells.length - 1) * .98)] || 1;
    draw(big.current!, o.cols, o.rows, i => mix(ZERO, [214, 217, 222], Math.min(1, o.cells[i] / top) ** 1.4));
  }, [o]);
  useEffect(() => {
    if (!c || !o) return;
    out.current!.textContent = where(0, 0);
    draw(near.current!, c.cols, c.rows, i => { const v = c.values[i] / (o.std * 2.5 || Math.abs(o.max) || 1); return mix(ZERO, v < 0 ? MINUS : PLUS, Math.min(1, Math.abs(v))); });
  }, [c, o]);

  const n = (v: number) => new Intl.NumberFormat(lang, { maximumSignificantDigits: 4 }).format(v);
  const where = (row: number, col: number) => c ? `${L.closeUp.replace("{r}", fmt(lang, c.row + row)).replace("{c}", fmt(lang, c.col + col))}: ${n(c.values[row * c.cols + col])}` : "";
  // Written past React: the pointer crosses many weights a second.
  const point = (e: MouseEvent) => { if (c) { const r = e.currentTarget.getBoundingClientRect(), i = (v: number, all: number) => Math.max(0, Math.min(all - 1, Math.floor(v * all))); out.current!.textContent = where(i((e.clientY - r.y) / r.height, c.rows), i((e.clientX - r.x) / r.width, c.cols)); } };

  const size = <dl className="stats"><dt>{L.shape}</dt><dd>{t.dims.join(" × ")}</dd><dt>{L.format}</dt><dd>{TYPES[t.type]?.name ?? t.type}</dd></dl>;
  if (!can) return <>{head}{size}<p>{L.noPreview}</p></>;
  if (error) return <>{head}<p className="bad">{L.badFile}: {error}</p></>;
  if (!o) return <>{head}<p>{L.reading}</p></>;

  const click = (e: MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); setAt([Math.max(0, Math.min(o.cols - 1, Math.floor((e.clientX - r.x) / r.width * o.cols))), Math.max(0, Math.min(o.rows - 1, Math.floor((e.clientY - r.y) / r.height * o.rows)))]); };
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d) { e.preventDefault(); setAt(([x, y]) => [Math.max(0, Math.min(o.cols - 1, x + d[0])), Math.max(0, Math.min(o.rows - 1, y + d[1]))]); }
  };
  const top = Math.max(...o.bins), share = o.read / t.elements * 100;
  return (
    <>
      {head}
      <div className="look">
        <div>
          <div className="aim"><canvas ref={big} tabIndex={0} role="img" aria-label={L.overview} onClick={click} onKeyDown={key} /><i style={{ left: `${(at[0] + .5) / o.cols * 100}%`, top: `${(at[1] + .5) / o.rows * 100}%` }} /></div>
          <p>{L.overview}</p>
        </div>
        <div>
          <canvas ref={near} className="still" role="img" aria-label={L.weightsTitle} onPointerMove={point} />
          <p ref={out} className="plain" />
          <div className="legend"><span><i style={{ background: `rgb(${MINUS})` }} />{L.minus}</span><span><i style={{ background: `rgb(${PLUS})` }} />{L.plus}</span></div>
        </div>
        <div className="side">
          {size}
          <dl className="stats">
            <dt>{L.min}</dt><dd>{n(o.min)}</dd><dt>{L.max}</dt><dd>{n(o.max)}</dd><dt>{L.mean}</dt><dd>{n(o.mean)}</dd><dt>{L.std}</dt><dd>{n(o.std)}</dd>
            <dt>{L.read}</dt><dd>{fmt(lang, share, share < 1 ? 2 : 0)}%</dd>
          </dl>
          <svg className="hist" viewBox="0 0 81 40" preserveAspectRatio="none" aria-hidden="true"><path d={o.bins.map((v, i) => `M${i + .5} 40V${40 - v / top * 38}`).join("")} /></svg>
          <div className="ends"><span>{n(-o.range)}</span><span>0</span><span>{n(o.range)}</span></div>
        </div>
      </div>
    </>
  );
}
