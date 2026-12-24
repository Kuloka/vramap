// Reads .gguf model files piece by piece: the header, the list of tensors and single rows of weights.
// Works the same for a file on the server and for a file opened in the browser, which never leaves it.
import { decode, TYPES } from "./quant.ts";

export interface Source {
  name: string;
  size: number;
  /** Where the file is, for the llama-server command. Unknown for a file opened in the browser. */
  path?: string;
  /** count pieces of len bytes, step bytes apart, joined. */
  read(at: number, len: number, step?: number, count?: number): Promise<Uint8Array>;
}

export const fileSource = (f: File): Source => ({
  name: f.name.replace(/\.gguf$/i, ""), size: f.size,
  async read(at, len, step = 0, count = 1) {
    if (count === 1) return new Uint8Array(await f.slice(at, at + len).arrayBuffer());
    const parts = Array.from({ length: count }, (_, i) => f.slice(at + i * step, at + i * step + len));
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  },
});

export interface Tensor {
  name: string;
  /** dims[0] is the length of a row, the rest are rows. */
  dims: number[];
  type: number;
  at: number;
  elements: number;
  bytes: number;
}
export type Meta = string | number | boolean | number[] | null;
export interface Model { source: Source; meta: Map<string, Meta>; tensors: Tensor[] }

export class BadFile extends Error { }
class NeedMore extends Error { }

const MAX_HEADER = 512 << 20, PIECE = 8 << 20;

export async function open(source: Source): Promise<Model> {
  let buf = new Uint8Array(0);
  for (let want = 4 << 20; ; want *= 2) {
    const to = Math.min(want, source.size, MAX_HEADER);
    const next = new Uint8Array(to); next.set(buf);
    for (let at = buf.length; at < to; at += PIECE) next.set(await source.read(at, Math.min(PIECE, to - at)), at);
    buf = next;
    try { return parse(source, buf); }
    catch (e) {
      if (!(e instanceof NeedMore)) throw e;
      if (to < want) throw new BadFile("the header does not fit into the file");
    }
  }
}

/** A model cut into several files, as one: every tensor is found at its place in the joined files. */
export async function openAll(name: string, parts: Source[]): Promise<Model> {
  if (parts.length === 1) return open(parts[0]);
  const models = await Promise.all(parts.map(open)), starts: number[] = [];
  let size = 0;
  for (const p of parts) { starts.push(size); size += p.size; }
  const source: Source = {
    name, size, path: parts[0].path,
    read(at, len, step, count) { const i = starts.findLastIndex(s => s <= at); return parts[i].read(at - starts[i], len, step, count); },
  };
  const meta = new Map(models[0].meta);
  if (meta.get("split.count") === parts.length) meta.delete("split.count"); // nothing is missing
  return { source, meta, tensors: models.flatMap((m, i) => m.tensors.map(t => ({ ...t, at: t.at + starts[i] }))) };
}

function parse(source: Source, buf: Uint8Array): Model {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.length), text = new TextDecoder();
  let p = 0;
  const take = (n: number) => { if (n < 0 || n > MAX_HEADER) throw new BadFile("bad length"); const a = p; if (a + n > buf.length) throw new NeedMore(); p += n; return a; };
  const u32 = () => view.getUint32(take(4), true);
  const u64 = () => { const v = Number(view.getBigUint64(take(8), true)); if (v > Number.MAX_SAFE_INTEGER) throw new BadFile("bad number"); return v; };
  const str = () => { const n = u64(), a = take(n); return text.decode(buf.subarray(a, a + n)); };
  const NUM: Record<number, () => number | boolean> = {
    0: () => view.getUint8(take(1)), 1: () => view.getInt8(take(1)), 2: () => view.getUint16(take(2), true), 3: () => view.getInt16(take(2), true),
    4: u32, 5: () => view.getInt32(take(4), true), 6: () => view.getFloat32(take(4), true), 7: () => view.getUint8(take(1)) !== 0,
    10: () => Number(view.getBigUint64(take(8), true)), 11: () => Number(view.getBigInt64(take(8), true)), 12: () => view.getFloat64(take(8), true),
  };
  const SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const value = (): Meta => {
    const type = u32();
    if (type === 8) return str();
    if (NUM[type]) return NUM[type]();
    if (type !== 9) throw new BadFile("unknown value type " + type);
    const of = u32(), n = u64();
    if (of === 8) { for (let i = 0; i < n; i++) take(u64()); return null; } // token lists, not needed here
    if (!NUM[of]) throw new BadFile("unknown array type " + of);
    if (n > 4096) { take(n * SIZE[of]); return null; }
    return Array.from({ length: n }, () => Number(NUM[of]()));
  };

  if (u32() !== 0x46554747) throw new BadFile("this is not a GGUF file");
  const version = u32();
  if (version !== 2 && version !== 3) throw new BadFile("GGUF version " + version + " is not supported");
  const count = u64(), pairs = u64();
  if (count > 1e6 || pairs > 1e6) throw new BadFile("bad header");
  const meta = new Map<string, Meta>();
  for (let i = 0; i < pairs; i++) meta.set(str(), value());
  const tensors: Tensor[] = [];
  for (let i = 0; i < count; i++) {
    const name = str(), n = u32();
    if (n < 1 || n > 4) throw new BadFile("bad tensor " + name);
    const dims = Array.from({ length: n }, u64), type = u32(), at = u64(), t = TYPES[type];
    const elements = dims.reduce((a, b) => a * b, 1);
    tensors.push({ name, dims, type, at, elements, bytes: t ? elements / t.block * t.bytes : NaN });
  }
  const align = Number(meta.get("general.alignment") ?? 32);
  if (!(align > 0)) throw new BadFile("bad alignment");
  const start = Math.ceil(p / align) * align;
  for (const t of tensors) {
    t.at += start;
    if (t.at + (t.bytes || 0) > source.size) throw new BadFile("the file is cut off, " + t.name + " is not complete");
  }
  return { source, meta, tensors };
}

export const rowsOf = (t: Tensor) => t.elements / t.dims[0];
const rowBytes = (t: Tensor) => { const y = TYPES[t.type]; return y ? t.dims[0] / y.block * y.bytes : NaN; };
export const canPreview = (t: Tensor) => !!TYPES[t.type]?.read && Number.isInteger(rowBytes(t)) && rowBytes(t) <= PIECE && t.elements > 0;

export interface Overview {
  cols: number; rows: number;
  /** Root mean square of the weights in each cell, row by row. */
  cells: Float32Array;
  /** 81 bins from -range to range. */
  bins: number[]; range: number;
  min: number; max: number; mean: number; std: number;
  /** How many weights were read, out of t.elements. */
  read: number;
}

/** Reads rows spread evenly over the tensor, at most about 6 MB, and measures them. */
export async function overview(m: Model, t: Tensor): Promise<Overview> {
  const all = rowsOf(t), size = rowBytes(t), width = t.dims[0];
  const n = Math.max(1, Math.min(all, 256, Math.floor(6 * (1 << 20) / size)));
  const step = Math.floor(all / n), rows = Math.min(64, n), cols = Math.min(96, width);
  const w = decode(t.type, await m.source.read(t.at, size, step * size, n));
  const cells = new Float32Array(rows * cols), hits = new Uint32Array(rows * cols);
  let min = Infinity, max = -Infinity, sum = 0, sq = 0;
  for (let r = 0, i = 0; r < n; r++) for (let c = 0; c < width; c++, i++) {
    const v = w[i], k = Math.floor(r * rows / n) * cols + Math.floor(c * cols / width);
    if (v < min) min = v; if (v > max) max = v;
    sum += v; sq += v * v; cells[k] += v * v; hits[k]++;
  }
  for (let k = 0; k < cells.length; k++) cells[k] = Math.sqrt(cells[k] / hits[k]);
  const mean = sum / w.length, std = Math.sqrt(Math.max(0, sq / w.length - mean * mean));
  // The histogram covers four deviations around zero, single far weights would flatten it.
  const range = Math.min(Math.max(-min, max), Math.abs(mean) + 4 * std) || 1, bins = Array<number>(81).fill(0);
  for (const v of w) if (Math.abs(v) <= range) bins[Math.min(80, Math.floor((v + range) / (2 * range) * 81))]++;
  return { cols, rows, cells, bins, range, min, max, mean, std, read: w.length };
}

export interface Crop { row: number; col: number; rows: number; cols: number; values: Float32Array }

/** Single weights, one to one, starting near the given place. */
export async function crop(m: Model, t: Tensor, row: number, col: number, wantRows = 32, wantCols = 48): Promise<Crop> {
  const all = rowsOf(t), width = t.dims[0], rows = Math.min(wantRows, all, Math.floor(PIECE / rowBytes(t))), cols = Math.min(wantCols, width);
  row = Math.max(0, Math.min(all - rows, Math.floor(row))); col = Math.max(0, Math.min(width - cols, Math.floor(col)));
  const w = decode(t.type, await m.source.read(t.at + row * rowBytes(t), rowBytes(t) * rows)), values = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) values.set(w.subarray(r * width + col, r * width + col + cols), r * cols);
  return { row, col, rows, cols, values };
}
