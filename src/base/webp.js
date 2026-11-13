// Z2 (U5): a WebP decoder for the lossless format (VP8L), no dependencies. Reads the RIFF container (plain and
// extended VP8X files) and decodes VP8L bitstreams: prefix codes, backward references, the colour cache and the four
// transforms (predictor, colour, subtract green, colour indexing). Lossy WebP (VP8) and animations are refused with
// the fix. -> {width, height, data RGBA}

const ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
// the 120 nearest (dx, dy) neighbours of a backward reference, packed as (dy << 4) | (8 - dx)
const PLANE = [0x18, 0x07, 0x17, 0x19, 0x28, 0x06, 0x27, 0x29, 0x16, 0x1a, 0x26, 0x2a, 0x38, 0x05, 0x37, 0x39, 0x15, 0x1b, 0x36, 0x3a, 0x25, 0x2b, 0x48, 0x04, 0x47, 0x49, 0x14, 0x1c, 0x35, 0x3b, 0x46, 0x4a, 0x24, 0x2c, 0x58, 0x45, 0x4b, 0x34, 0x3c, 0x03, 0x57, 0x59, 0x13, 0x1d, 0x56, 0x5a, 0x23, 0x2d, 0x44, 0x4c, 0x55, 0x5b, 0x33, 0x3d, 0x68, 0x02, 0x67, 0x69, 0x12, 0x1e, 0x66, 0x6a, 0x22, 0x2e, 0x54, 0x5c, 0x43, 0x4d, 0x65, 0x6b, 0x32, 0x3e, 0x78, 0x01, 0x77, 0x79, 0x53, 0x5d, 0x11, 0x1f, 0x64, 0x6c, 0x42, 0x4e, 0x76, 0x7a, 0x21, 0x2f, 0x75, 0x7b, 0x31, 0x3f, 0x63, 0x6d, 0x52, 0x5e, 0x00, 0x74, 0x7c, 0x41, 0x4f, 0x10, 0x20, 0x62, 0x6e, 0x30, 0x73, 0x7d, 0x51, 0x5f, 0x40, 0x72, 0x7e, 0x61, 0x6f, 0x50, 0x71, 0x7f, 0x60, 0x70];

class Bits {
  constructor(d, pos, end) { this.d = d; this.pos = pos; this.end = end; this.bit = 0; }
  read(n) { // LSB first
    let v = 0;
    for (let i = 0; i < n; i++) {
      if (this.pos >= this.end) throw new Error('WebP data ends early (truncated file)');
      v |= ((this.d[this.pos] >> this.bit) & 1) << i;
      if (++this.bit === 8) { this.bit = 0; this.pos++; }
    }
    return v >>> 0;
  }
}

/** Canonical prefix code from code lengths: {count, symbols} for bit-by-bit decoding, or {single} for one symbol. */
function makeCode(lengths) {
  const count = new Int32Array(16), offs = new Int32Array(16), symbols = new Int32Array(lengths.length);
  let used = 0, one = -1;
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) { count[lengths[i]]++; used++; one = i; }
  if (used === 0) return { single: 0 };
  if (used === 1) return { single: one };
  for (let l = 1; l < 15; l++) offs[l + 1] = offs[l] + count[l];
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) symbols[offs[lengths[i]]++] = i;
  return { count, symbols };
}
function readSym(br, h) {
  if (h.single !== undefined) return h.single;
  let code = 0, first = 0, index = 0;
  for (let l = 1; l < 16; l++) {
    code |= br.read(1);
    const c = h.count[l];
    if (code - c < first) return h.symbols[index + (code - first)];
    index += c; first += c; first <<= 1; code <<= 1;
  }
  throw new Error('WebP: bad prefix code (corrupt file)');
}
function readCode(br, alphabet) {
  const lengths = new Uint8Array(alphabet);
  if (br.read(1)) { // simple: 1 or 2 symbols
    const n = br.read(1) + 1, s0 = br.read(br.read(1) ? 8 : 1);
    lengths[s0] = 1;
    if (n === 2) lengths[br.read(8)] = 1;
    return makeCode(lengths);
  }
  const cl = new Uint8Array(19), n = 4 + br.read(4);
  for (let i = 0; i < n; i++) cl[ORDER[i]] = br.read(3);
  const clCode = makeCode(cl);
  let max = alphabet;
  if (br.read(1)) { const nb = 2 + 2 * br.read(3); max = 2 + br.read(nb); if (max > alphabet) throw new Error('WebP: bad code length count (corrupt file)'); }
  let prev = 8, i = 0;
  while (i < alphabet && max-- > 0) {
    const s = readSym(br, clCode);
    if (s < 16) { lengths[i++] = s; if (s) prev = s; continue; }
    const rep = s === 16 ? 3 + br.read(2) : s === 17 ? 3 + br.read(3) : 11 + br.read(7), v = s === 16 ? prev : 0;
    if (i + rep > alphabet) throw new Error('WebP: code lengths overflow (corrupt file)');
    for (let k = 0; k < rep; k++) lengths[i++] = v;
  }
  return makeCode(lengths);
}

const sub = (size, bits) => (size + (1 << bits) - 1) >> bits;
const lenDist = (br, sym) => { if (sym < 4) return sym + 1; const extra = (sym - 2) >> 1, off = (2 + (sym & 1)) << extra; return off + br.read(extra) + 1; };

/** One entropy-coded ARGB image (Uint32Array of 0xAARRGGBB). main: the spatially coded image (may carry a meta prefix image). */
function decodeImage(br, xs, ys, main) {
  let cacheBits = 0;
  if (br.read(1)) { cacheBits = br.read(4); if (cacheBits < 1 || cacheBits > 11) throw new Error('WebP: bad colour cache size (corrupt file)'); }
  /** @type {Uint32Array | null} */
  let meta = null;
  let metaBits = 0, groups = 1;
  if (main && br.read(1)) {
    metaBits = br.read(3) + 2;
    const m = decodeImage(br, sub(xs, metaBits), sub(ys, metaBits), false);
    meta = m;
    for (let i = 0; i < m.length; i++) { m[i] = (m[i] >> 8) & 0xffff; if (m[i] + 1 > groups) groups = m[i] + 1; }
  }
  const cacheSize = cacheBits ? 1 << cacheBits : 0, G = [];
  for (let g = 0; g < groups; g++) G.push([readCode(br, 256 + 24 + cacheSize), readCode(br, 256), readCode(br, 256), readCode(br, 256), readCode(br, 40)]);
  const out = new Uint32Array(xs * ys), cache = cacheBits ? new Uint32Array(cacheSize) : null;
  const put = (c) => { if (cache) cache[(Math.imul(c, 0x1e35a7bd) >>> (32 - cacheBits))] = c; };
  const total = xs * ys, mw = meta ? sub(xs, metaBits) : 0;
  let p = 0, x = 0, y = 0, grp = G[0];
  while (p < total) {
    if (meta) grp = G[meta[(y >> metaBits) * mw + (x >> metaBits)]];
    const s = readSym(br, grp[0]);
    if (s < 256) {
      const r = readSym(br, grp[1]), b = readSym(br, grp[2]), a = readSym(br, grp[3]), c = ((a << 24) | (r << 16) | (s << 8) | b) >>> 0;
      out[p++] = c; put(c);
      if (++x === xs) { x = 0; y++; }
    } else if (s < 280) {
      const len = lenDist(br, s - 256), dc = lenDist(br, readSym(br, grp[4]));
      let dist;
      if (dc > 120) dist = dc - 120; else { const v = PLANE[dc - 1]; dist = (v >> 4) * xs + (8 - (v & 15)); if (dist < 1) dist = 1; }
      if (dist > p || p + len > total) throw new Error('WebP: backward reference out of range (corrupt file)');
      for (let k = 0; k < len; k++) { const c = out[p - dist]; out[p++] = c; put(c); }
      x += len; while (x >= xs) { x -= xs; y++; }
    } else {
      if (!cache || s - 280 >= cacheSize) throw new Error('WebP: bad colour cache index (corrupt file)');
      const c = cache[s - 280];
      out[p++] = c; put(c);
      if (++x === xs) { x = 0; y++; }
    }
  }
  return out;
}

// ---- inverse transforms ----
const add4 = (a, b) => ((((a & 0xff00ff00) >>> 0) + ((b & 0xff00ff00) >>> 0)) & 0xff00ff00) | (((a & 0x00ff00ff) + (b & 0x00ff00ff)) & 0x00ff00ff);
const avg2 = (a, b) => ((((a ^ b) & 0xfefefefe) >>> 1) + (a & b)) >>> 0;
const ch = (c, s) => (c >>> s) & 0xff;
const clip = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
function predict(mode, L, T, TR, TL) {
  switch (mode) {
    case 0: return 0xff000000;
    case 1: return L;
    case 2: return T;
    case 3: return TR;
    case 4: return TL;
    case 5: return avg2(avg2(L, TR), T);
    case 6: return avg2(L, TL);
    case 7: return avg2(L, T);
    case 8: return avg2(TL, T);
    case 9: return avg2(T, TR);
    case 10: return avg2(avg2(L, TL), avg2(T, TR));
    case 11: { // select: the neighbour nearer to the gradient L + T - TL
      let pl = 0, pt = 0;
      for (const s of [24, 16, 8, 0]) { const p = ch(L, s) + ch(T, s) - ch(TL, s); pl += Math.abs(p - ch(L, s)); pt += Math.abs(p - ch(T, s)); }
      return pl < pt ? L : T;
    }
    case 12: { let o = 0; for (const s of [24, 16, 8, 0]) o |= clip(ch(L, s) + ch(T, s) - ch(TL, s)) << s; return o >>> 0; }
    case 13: { const a = avg2(L, T); let o = 0; for (const s of [24, 16, 8, 0]) o |= clip(ch(a, s) + Math.trunc((ch(a, s) - ch(TL, s)) / 2)) << s; return o >>> 0; }
    default: return 0xff000000;
  }
}
function invPredictor(px, w, h, t) {
  px[0] = add4(px[0], 0xff000000) >>> 0;
  for (let x = 1; x < w; x++) px[x] = add4(px[x], px[x - 1]) >>> 0;
  const bw = sub(w, t.bits);
  for (let y = 1; y < h; y++) {
    const r = y * w;
    px[r] = add4(px[r], px[r - w]) >>> 0;
    for (let x = 1; x < w; x++) {
      const mode = (t.data[(y >> t.bits) * bw + (x >> t.bits)] >> 8) & 15, i = r + x;
      px[i] = add4(px[i], predict(mode, px[i - 1], px[i - w], px[i - w + 1], px[i - w - 1])) >>> 0;
    }
  }
}
const i8 = (v) => (v << 24) >> 24;
function invColor(px, w, h, t) {
  const bw = sub(w, t.bits);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const m = t.data[(y >> t.bits) * bw + (x >> t.bits)], g2r = i8(m & 0xff), g2b = i8((m >> 8) & 0xff), r2b = i8((m >> 16) & 0xff);
    const i = y * w + x, c = px[i], g = i8((c >> 8) & 0xff);
    const r = ((c >> 16) + ((g2r * g) >> 5)) & 0xff;
    const b = (c + ((g2b * g) >> 5) + ((r2b * i8(r)) >> 5)) & 0xff;
    px[i] = ((c & 0xff00ff00) | (r << 16) | b) >>> 0;
  }
}

function decodeVP8L(d, pos, end) {
  if (d[pos] !== 0x2f) throw new Error('WebP: not a lossless (VP8L) stream');
  const br = new Bits(d, pos + 1, end);
  const W = br.read(14) + 1, H = br.read(14) + 1;
  br.read(1);
  if (br.read(3) !== 0) throw new Error('WebP: unknown lossless version');
  const transforms = [];
  let xs = W;
  while (br.read(1)) {
    const type = br.read(2);
    if (transforms.some((t) => t.type === type)) throw new Error('WebP: a transform is used twice (corrupt file)');
    const t = { type, xs };
    if (type === 0 || type === 1) { t.bits = br.read(3) + 2; t.data = decodeImage(br, sub(xs, t.bits), sub(H, t.bits), false); }
    else if (type === 3) {
      const n = br.read(8) + 1;
      t.table = decodeImage(br, n, 1, false);
      for (let i = 1; i < n; i++) t.table[i] = add4(t.table[i], t.table[i - 1]) >>> 0;
      t.bits = n <= 2 ? 3 : n <= 4 ? 2 : n <= 16 ? 1 : 0;
      xs = sub(xs, t.bits);
    }
    transforms.push(t);
  }
  let px = decodeImage(br, xs, H, true);
  for (let k = transforms.length - 1; k >= 0; k--) {
    const t = transforms[k], w = t.xs;
    if (t.type === 0) invPredictor(px, w, H, t);
    else if (t.type === 1) invColor(px, w, H, t);
    else if (t.type === 2) { for (let i = 0; i < px.length; i++) { const c = px[i], g = (c >> 8) & 0xff; px[i] = ((c & 0xff00ff00) | ((((c >> 16) + g) & 0xff) << 16) | ((c + g) & 0xff)) >>> 0; } }
    else {
      const out = new Uint32Array(w * H), bpp = 8 >> t.bits, per = 1 << t.bits, mask = (1 << bpp) - 1, pw = sub(w, t.bits);
      for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
        const idx = t.bits ? (((px[y * pw + (x >> t.bits)] >> 8) & 0xff) >> ((x & (per - 1)) * bpp)) & mask : (px[y * w + x] >> 8) & 0xff;
        out[y * w + x] = idx < t.table.length ? t.table[idx] : 0;
      }
      px = out;
    }
  }
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { const c = px[i]; data[i * 4] = (c >> 16) & 0xff; data[i * 4 + 1] = (c >> 8) & 0xff; data[i * 4 + 2] = c & 0xff; data[i * 4 + 3] = c >>> 24; }
  return { width: W, height: H, data };
}

export const isWebP = (d) => d.length > 12 && d[0] === 0x52 && d[1] === 0x49 && d[2] === 0x46 && d[3] === 0x46 && d[8] === 0x57 && d[9] === 0x45 && d[10] === 0x42 && d[11] === 0x50;

/** Decode a WebP file (lossless only). Lossy and animated files throw an error that names the fix. */
export function decodeWebP(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!isWebP(d)) throw new Error('not a WebP file (no RIFF / WEBP header)');
  const tag = (o) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]), u32 = (o) => (d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24)) >>> 0;
  let lossy = false;
  for (let p = 12; p + 8 <= d.length;) {
    const id = tag(p), size = u32(p + 4), body = p + 8;
    if (id === 'VP8L') return decodeVP8L(d, body, Math.min(d.length, body + size));
    if (id === 'VP8 ') lossy = true;
    if (id === 'ANIM' || id === 'ANMF') throw new Error('animated WebP is not read: save one frame as PNG, JPEG or lossless WebP');
    p = body + size + (size & 1);
  }
  if (lossy) throw new Error('lossy WebP (VP8) is not read; lossless WebP is: save the image as PNG, JPEG or lossless WebP (for example: ffmpeg -i in.webp out.png)');
  throw new Error('WebP file has no image chunk');
}
