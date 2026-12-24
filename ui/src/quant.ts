// Unpacks weights the way ggml does. Every type here is checked against the ggml library in test/quant.test.ts,
// types without "read" are only listed with their size.
type Read = (b: Uint8Array, v: DataView, p: number, out: Float32Array, o: number) => void;
export interface Type { name: string; block: number; bytes: number; read?: Read }

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const HALF = new Float32Array(65536);
for (let h = 0; h < 65536; h++) {
  const s = h & 0x8000 ? -1 : 1, e = h >> 10 & 31, m = h & 1023;
  HALF[h] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
}
const half = (v: DataView, p: number) => HALF[v.getUint16(p, true)];
const f = Math.fround;

const each = (get: (v: DataView, p: number) => number): Read => (_, v, p, out, o) => { out[o] = get(v, p); };
/** Two 4-bit numbers in a byte: the low halves are the first half of the block. */
const nibbles = (n: number, at: number, value: (q: number, j: number, v: DataView, p: number) => number): Read => (b, v, p, out, o) => {
  for (let j = 0; j < n / 2; j++) { const q = b[p + at + j]; out[o + j] = value(q & 15, j, v, p); out[o + j + n / 2] = value(q >> 4, j + n / 2, v, p); }
};
const IQ4 = [-127, -104, -83, -65, -49, -35, -22, -10, 1, 13, 25, 38, 53, 69, 89, 113];
const FP4 = [0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12];
const high = (v: DataView, p: number, j: number) => (v.getUint32(p, true) >>> j & 1) << 4;

/** Scale and minimum number j of q4_K and q5_K, six bits each. */
function scaleMin(b: Uint8Array, q: number, j: number): [number, number] {
  if (j < 4) return [b[q + j] & 63, b[q + j + 4] & 63];
  return [b[q + j + 4] & 15 | b[q + j - 4] >> 6 << 4, b[q + j + 4] >> 4 | b[q + j] >> 6 << 4];
}

const q2k: Read = (b, v, p, out, o) => {
  const d = half(v, p + 80), min = half(v, p + 82);
  for (let i = 0; i < 256; i++) {
    const sc = b[p + (i >> 4)], q = b[p + 16 + (i >> 7) * 32 + (i & 31)] >> (i >> 5 & 3) * 2 & 3;
    out[o + i] = f(f(d * (sc & 15)) * q) - f(min * (sc >> 4));
  }
};
const q3k: Read = (b, v, p, out, o) => {
  const d = half(v, p + 108);
  for (let i = 0; i < 256; i++) {
    const g = i >> 4, low = g < 8 ? b[p + 96 + g] & 15 : b[p + 96 + g - 8] >> 4, sc = (low | (b[p + 104 + (g & 3)] >> (g >> 2) * 2 & 3) << 4) - 32;
    const q = b[p + 32 + (i >> 7) * 32 + (i & 31)] >> (i >> 5 & 3) * 2 & 3, h = b[p + (i & 31)] >> (i >> 5) & 1;
    out[o + i] = f(d * sc) * (q - (h ? 0 : 4));
  }
};
const q45k = (five: boolean): Read => (b, v, p, out, o) => {
  const d = half(v, p), min = half(v, p + 2), qs = p + (five ? 48 : 16);
  for (let g = 0; g < 8; g++) {
    const [s, m] = scaleMin(b, p + 4, g), d1 = f(d * s), m1 = f(min * m);
    for (let l = 0; l < 32; l++) {
      let q = b[qs + (g >> 1) * 32 + l]; q = g & 1 ? q >> 4 : q & 15;
      if (five) q += (b[p + 16 + l] >> g & 1) << 4;
      out[o + g * 32 + l] = f(d1 * q) - m1;
    }
  }
};
const q6k: Read = (b, v, p, out, o) => {
  const d = half(v, p + 208);
  for (let i = 0; i < 256; i++) {
    const half128 = i >> 7, l = i & 31, part = i >> 5 & 3, byte = b[p + half128 * 64 + l + (part & 1) * 32];
    const q = (part > 1 ? byte >> 4 : byte & 15) | (b[p + 128 + half128 * 32 + l] >> part * 2 & 3) << 4;
    out[o + i] = f(d * v.getInt8(p + 192 + (i >> 4))) * (q - 32);
  }
};
const iq4xs: Read = (b, v, p, out, o) => {
  const d = half(v, p), h = v.getUint16(p + 2, true);
  for (let g = 0; g < 8; g++) {
    const dl = f(d * ((b[p + 4 + (g >> 1)] >> 4 * (g & 1) & 15 | (h >> 2 * g & 3) << 4) - 32));
    for (let j = 0; j < 16; j++) { const q = b[p + 8 + g * 16 + j]; out[o + g * 32 + j] = dl * IQ4[q & 15]; out[o + g * 32 + j + 16] = dl * IQ4[q >> 4]; }
  }
};

export const TYPES: Record<number, Type | undefined> = {
  0: { name: "F32", block: 1, bytes: 4, read: each((v, p) => v.getFloat32(p, true)) },
  1: { name: "F16", block: 1, bytes: 2, read: each(half) },
  2: { name: "Q4_0", block: 32, bytes: 18, read: nibbles(32, 2, (q, _, v, p) => (q - 8) * half(v, p)) },
  3: { name: "Q4_1", block: 32, bytes: 20, read: nibbles(32, 4, (q, _, v, p) => f(q * half(v, p)) + half(v, p + 2)) },
  6: { name: "Q5_0", block: 32, bytes: 22, read: nibbles(32, 6, (q, j, v, p) => ((q | high(v, p + 2, j)) - 16) * half(v, p)) },
  7: { name: "Q5_1", block: 32, bytes: 24, read: nibbles(32, 8, (q, j, v, p) => f((q | high(v, p + 4, j)) * half(v, p)) + half(v, p + 2)) },
  8: { name: "Q8_0", block: 32, bytes: 34, read: (_, v, p, out, o) => { const d = half(v, p); for (let j = 0; j < 32; j++) out[o + j] = v.getInt8(p + 2 + j) * d; } },
  10: { name: "Q2_K", block: 256, bytes: 84, read: q2k },
  11: { name: "Q3_K", block: 256, bytes: 110, read: q3k },
  12: { name: "Q4_K", block: 256, bytes: 144, read: q45k(false) },
  13: { name: "Q5_K", block: 256, bytes: 176, read: q45k(true) },
  14: { name: "Q6_K", block: 256, bytes: 210, read: q6k },
  16: { name: "IQ2_XXS", block: 256, bytes: 66 }, 17: { name: "IQ2_XS", block: 256, bytes: 74 },
  18: { name: "IQ3_XXS", block: 256, bytes: 98 }, 19: { name: "IQ1_S", block: 256, bytes: 50 },
  20: { name: "IQ4_NL", block: 32, bytes: 18, read: nibbles(32, 2, (q, _, v, p) => half(v, p) * IQ4[q]) },
  21: { name: "IQ3_S", block: 256, bytes: 110 }, 22: { name: "IQ2_S", block: 256, bytes: 82 },
  23: { name: "IQ4_XS", block: 256, bytes: 136, read: iq4xs },
  24: { name: "I8", block: 1, bytes: 1 }, 25: { name: "I16", block: 1, bytes: 2 }, 26: { name: "I32", block: 1, bytes: 4 }, 27: { name: "I64", block: 1, bytes: 8 },
  28: { name: "F64", block: 1, bytes: 8 }, 29: { name: "IQ1_M", block: 256, bytes: 56 },
  30: { name: "BF16", block: 1, bytes: 2, read: each((v, p) => { u32[0] = v.getUint16(p, true) << 16; return f32[0]; }) },
  34: { name: "TQ1_0", block: 256, bytes: 54 }, 35: { name: "TQ2_0", block: 256, bytes: 66 },
  39: { name: "MXFP4", block: 32, bytes: 17, read: nibbles(32, 1, (q, _, v, p) => FP4[q] * 2 ** (v.getUint8(p) - 128)) },
};

export function decode(type: number, bytes: Uint8Array): Float32Array {
  const t = TYPES[type];
  if (!t?.read) throw new Error("no reader for type " + type);
  const n = Math.floor(bytes.length / t.bytes), out = new Float32Array(n * t.block), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let i = 0; i < n; i++) t.read(bytes, view, i * t.bytes, out, i * t.block);
  return out;
}
