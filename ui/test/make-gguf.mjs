// Writes a tiny but complete .gguf model for the tests.
import { readFileSync } from "node:fs";
const quant = JSON.parse(readFileSync(new URL("./data/quant.json", import.meta.url), "utf8"));
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = s => { const b = Buffer.from(s); return Buffer.concat([u64(b.length), b]); };

/** Rows of 256 weights in q4_K, 32 rows per tensor, and a norm in f32. */
export function makeGguf({ layers = 4, extra = [], name = "Tiny Test" } = {}) {
  const q4 = Buffer.from(quant[12].packed, "base64"), rows = Buffer.concat(Array(16).fill(q4)), ones = Buffer.alloc(1024);
  for (let i = 0; i < 256; i++) ones.writeFloatLE(1, i * 4);
  const tensors = [["token_embd.weight", [256, 32], 12, rows]];
  for (let i = 0; i < layers; i++) tensors.push([`blk.${i}.attn_q.weight`, [256, 32], 12, rows], [`blk.${i}.attn_norm.weight`, [256], 0, ones], [`blk.${i}.odd.weight`, [256, 2], 19, Buffer.alloc(100)]);
  const meta = [["general.architecture", 8, str("llama")], ["general.name", 8, str(name)], ["llama.block_count", 4, u32(layers)], ["llama.context_length", 4, u32(4096)],
    ["llama.embedding_length", 4, u32(256)], ["llama.attention.head_count", 4, u32(8)], ["llama.attention.head_count_kv", 4, u32(2)],
    ["tokenizer.ggml.tokens", 9, Buffer.concat([u32(8), u64(3), str("a"), str("b"), str("слово")])], ["tokenizer.ggml.scores", 9, Buffer.concat([u32(6), u64(5000), Buffer.alloc(20000)])], ...extra];
  const pad = b => Buffer.concat([b, Buffer.alloc((32 - b.length % 32) % 32)]);
  let at = 0;
  const list = tensors.map(([n, dims, type, data]) => { const b = Buffer.concat([str(n), u32(dims.length), ...dims.map(u64), u32(type), u64(at)]); at += pad(data).length; return b; });
  return Buffer.concat([pad(Buffer.concat([Buffer.from("GGUF"), u32(3), u64(tensors.length), u64(meta.length), ...meta.flatMap(([k, t, v]) => [str(k), u32(t), v]), ...list])), ...tensors.map(t => pad(t[3]))]);
}
export { u32, u64, str };
