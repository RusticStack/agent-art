// A small baseline JPEG encoder (no dependencies) for compressed glb maps: 8-bit, three colour
// components without chroma subsampling (4:4:4, so the occlusion, roughness and metal channels of
// an ORM map do not bleed into each other), the standard Huffman tables, quality 1 to 100 as the
// common scaling of the standard quantisation tables. Alpha is dropped. The decoder that reads it
// back is `src/base/jpeg.js`.

const ZZ = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40,
  48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29,
  22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54,
  47, 55, 62, 63,
];
const QY = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16,
  24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109,
  103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
const QC = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56,
  99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99,
];
// standard Huffman tables (counts by length 1..16, then symbols)
const DC_Y = {
  n: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  v: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
const DC_C = {
  n: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  v: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
const AC_Y = {
  n: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  v: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06,
    0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
    0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72,
    0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
    0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
    0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
    0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3,
    0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
    0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
    0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4,
    0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};
const AC_C = {
  n: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  v: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41,
    0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
    0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1,
    0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44,
    0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
    0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74,
    0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a,
    0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
    0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7,
    0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4,
    0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};

/** Code and length per symbol of a standard table. */
function codes(t: { n: number[]; v: number[] }): {
  code: Uint16Array;
  size: Uint8Array;
} {
  const code = new Uint16Array(256),
    size = new Uint8Array(256);
  let c = 0,
    k = 0;
  for (let l = 1; l <= 16; l++) {
    for (let i = 0; i < t.n[l - 1]; i++) {
      code[t.v[k]] = c++;
      size[t.v[k]] = l;
      k++;
    }
    c <<= 1;
  }
  return { code, size };
}

const COS = (() => {
  const c = new Float64Array(64);
  for (let x = 0; x < 8; x++)
    for (let u = 0; u < 8; u++)
      c[u * 8 + x] =
        (u === 0 ? Math.SQRT1_2 : 1) *
        Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  return c;
})();

/** Forward DCT of one 8x8 block (separable, float). */
function fdct(inp: Float64Array, out: Float64Array, tmp: Float64Array): void {
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += COS[u * 8 + x] * inp[y * 8 + x];
      tmp[y * 8 + u] = s / 2;
    }
  for (let u = 0; u < 8; u++)
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += COS[v * 8 + y] * tmp[y * 8 + u];
      out[v * 8 + u] = s / 2;
    }
}

class Bits {
  out: number[] = [];
  private acc = 0;
  private n = 0;
  put(code: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((code >> i) & 1);
      if (++this.n === 8) {
        this.out.push(this.acc);
        if (this.acc === 0xff) this.out.push(0);
        this.acc = 0;
        this.n = 0;
      }
    }
  }
  flush(): void {
    if (this.n) this.put((1 << (8 - this.n)) - 1, 8 - this.n);
  }
}

const scaled = (q: number[], quality: number): number[] => {
  const s = quality < 50 ? 5000 / quality : 200 - quality * 2;
  return q.map((v) =>
    Math.min(255, Math.max(1, Math.floor((v * s + 50) / 100))),
  );
};

/** Encodes RGBA pixels (alpha dropped) as a baseline JPEG at a quality of 1 to 100. */
export function encodeJPEG(
  w: number,
  h: number,
  rgba: ArrayLike<number>,
  quality = 85,
): Uint8Array {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  const qy = scaled(QY, q),
    qc = scaled(QC, q);
  const hdy = codes(DC_Y),
    hdc = codes(DC_C),
    hay = codes(AC_Y),
    hac = codes(AC_C);
  const head: number[] = [0xff, 0xd8];
  const seg = (marker: number, body: number[]) =>
    head.push(
      0xff,
      marker,
      (body.length + 2) >> 8,
      (body.length + 2) & 255,
      ...body,
    );
  seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  seg(0xdb, [0, ...ZZ.map((z) => qy[z]), 1, ...ZZ.map((z) => qc[z])]);
  seg(0xc0, [
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x11,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
  seg(0xc4, [
    0x00,
    ...DC_Y.n,
    ...DC_Y.v,
    0x10,
    ...AC_Y.n,
    ...AC_Y.v,
    0x01,
    ...DC_C.n,
    ...DC_C.v,
    0x11,
    ...AC_C.n,
    ...AC_C.v,
  ]);
  seg(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);
  const bits = new Bits();
  const blk = new Float64Array(64),
    co = new Float64Array(64),
    tmp = new Float64Array(64);
  const prev = [0, 0, 0];
  const cat = (v: number) => {
    let a = Math.abs(v),
      n = 0;
    while (a) {
      n++;
      a >>= 1;
    }
    return n;
  };
  const extra = (v: number, n: number) => (v < 0 ? v + (1 << n) - 1 : v);
  for (let by = 0; by < h; by += 8)
    for (let bx = 0; bx < w; bx += 8)
      for (let c = 0; c < 3; c++) {
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 8; x++) {
            const px = Math.min(w - 1, bx + x),
              py = Math.min(h - 1, by + y);
            const i = (py * w + px) * 4;
            const r = rgba[i],
              g = rgba[i + 1],
              b = rgba[i + 2];
            blk[y * 8 + x] =
              c === 0
                ? 0.299 * r + 0.587 * g + 0.114 * b - 128
                : c === 1
                  ? -0.168736 * r - 0.331264 * g + 0.5 * b
                  : 0.5 * r - 0.418688 * g - 0.081312 * b;
          }
        fdct(blk, co, tmp);
        const qt = c === 0 ? qy : qc;
        const dc = c === 0 ? hdy : hdc;
        const ac = c === 0 ? hay : hac;
        const z = ZZ.map((k) => Math.round(co[k] / qt[k]));
        const d = z[0] - prev[c];
        prev[c] = z[0];
        const n0 = cat(d);
        bits.put(dc.code[n0], dc.size[n0]);
        if (n0) bits.put(extra(d, n0), n0);
        let run = 0;
        for (let k = 1; k < 64; k++) {
          if (z[k] === 0) {
            run++;
            continue;
          }
          while (run > 15) {
            bits.put(ac.code[0xf0], ac.size[0xf0]);
            run -= 16;
          }
          const n = cat(z[k]);
          const sym = (run << 4) | n;
          bits.put(ac.code[sym], ac.size[sym]);
          bits.put(extra(z[k], n), n);
          run = 0;
        }
        if (run) bits.put(ac.code[0], ac.size[0]);
      }
  bits.flush();
  const out = new Uint8Array(head.length + bits.out.length + 2);
  out.set(head, 0);
  out.set(bits.out, head.length);
  out[out.length - 2] = 0xff;
  out[out.length - 1] = 0xd9;
  return out;
}
