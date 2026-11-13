// FM1: a small baseline JPEG decoder (no dependencies) so reference photos can be used without converting them.
// Supports baseline / extended sequential Huffman (SOF0 / SOF1), 8-bit, 1 or 3 components, any sampling factors,
// restart intervals. Progressive (SOF2) and arithmetic coding are refused with the fix. -> {width, height, data RGBA}
import { decodePNG } from './png.js';
import { decodeWebP, isWebP } from './webp.js';

const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

function buildHuff(counts, symbols) {
  // code -> symbol lookup by (length, code)
  const maxcode = new Int32Array(18).fill(-1), valptr = new Int32Array(17), mincode = new Int32Array(17);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k; mincode[l] = code;
    code += counts[l - 1]; k += counts[l - 1];
    maxcode[l] = counts[l - 1] ? code - 1 : -1;
    code <<= 1;
  }
  return { maxcode, valptr, mincode, symbols };
}

/** Inverse DCT of one 8x8 block (float, separable). */
const COS = (() => { const c = new Float64Array(64); for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16); return c; })();
function idct(inp, out) {
  const tmp = new Float64Array(64);
  for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let v = 0; v < 8; v++) s += COS[y * 8 + v] * inp[v * 8 + u]; tmp[y * 8 + u] = s / 2; }
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += COS[x * 8 + u] * tmp[y * 8 + u]; out[y * 8 + x] = s / 2; }
}

export function decodeJPEG(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new Error('not a JPEG file (no SOI marker)');
  const qt = [], hts = { dc: [], ac: [] };
  let frame = null, restart = 0, p = 2, adobe = null;
  const u16 = (o) => (d[o] << 8) | d[o + 1];
  while (p < d.length) {
    if (d[p] !== 0xff) { p++; continue; }
    const m = d[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
    if (m === 0xd9) break;
    const L = u16(p + 2), s = p + 4, e = p + 2 + L;
    if (m === 0xdb) {
      for (let o = s; o < e;) { const pq = d[o] >> 4, tq = d[o] & 15; o++; const t = new Int32Array(64); for (let i = 0; i < 64; i++) { t[ZZ[i]] = pq ? u16(o + i * 2) : d[o + i]; } o += pq ? 128 : 64; qt[tq] = t; }
    } else if (m === 0xc4) {
      for (let o = s; o < e;) { const tc = d[o] >> 4, th = d[o] & 15; o++; const counts = d.subarray(o, o + 16); let n = 0; for (const c of counts) n += c; o += 16; const sym = d.slice(o, o + n); o += n; (tc ? hts.ac : hts.dc)[th] = buildHuff(counts, sym); }
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (d[s] !== 8) throw new Error(`JPEG with ${d[s]}-bit samples is not supported (8-bit only): save it as PNG or 8-bit JPEG`);
      const H = u16(s + 1), W = u16(s + 3), nc = d[s + 5], comps = [];
      for (let i = 0; i < nc; i++) { const o = s + 6 + i * 3; comps.push({ id: d[o], h: d[o + 1] >> 4, v: d[o + 1] & 15, tq: d[o + 2] }); }
      const hmax = Math.max(...comps.map((c) => c.h)), vmax = Math.max(...comps.map((c) => c.v));
      const mcux = Math.ceil(W / (8 * hmax)), mcuy = Math.ceil(H / (8 * vmax));
      for (const c of comps) { c.bw = mcux * c.h; c.bh = mcuy * c.v; c.px = new Uint8ClampedArray(c.bw * 8 * c.bh * 8); c.pred = 0; }
      frame = { W, H, comps, hmax, vmax, mcux, mcuy, progressive: m === 0xc2 };
      if (frame.progressive) for (const c of comps) c.coef = new Int16Array(c.bw * c.bh * 64); // Z2 (U5): coefficients build up over the scans
    } else if (m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      throw new Error('lossless or arithmetic-coded JPEG is not supported: save the image as PNG or as a baseline / progressive JPEG');
    } else if (m === 0xdd) restart = u16(s);
    else if (m === 0xee && d[s] === 0x41 && d[s + 1] === 0x64) adobe = d[s + 11];
    else if (m === 0xda) {
      if (!frame) throw new Error('JPEG scan before its frame header');
      const ns = d[s], sc = [];
      for (let i = 0; i < ns; i++) { const c = frame.comps.find((x) => x.id === d[s + 1 + i * 2]); c.dc = hts.dc[d[s + 2 + i * 2] >> 4]; c.ac = hts.ac[d[s + 2 + i * 2] & 15]; sc.push(c); }
      p = frame.progressive ? decodeProgressiveScan(d, e, frame, sc, restart, d[s + 1 + ns * 2], d[s + 2 + ns * 2], d[s + 3 + ns * 2] >> 4, d[s + 3 + ns * 2] & 15) : decodeScan(d, e, frame, sc, qt, restart);
      continue;
    }
    p = e;
  }
  if (!frame) throw new Error('JPEG has no baseline frame');
  if (frame.progressive) { // dequantise and transform every block once all scans are in
    const blk = new Float64Array(64), outb = new Float64Array(64);
    for (const c of frame.comps) {
      const q = qt[c.tq], stride = c.bw * 8;
      if (!q) throw new Error('JPEG has no quantisation table for a component (corrupt file)');
      for (let by = 0; by < c.bh; by++) for (let bx = 0; bx < c.bw; bx++) {
        const o = (by * c.bw + bx) * 64;
        for (let i = 0; i < 64; i++) blk[i] = c.coef[o + i] * q[i];
        idct(blk, outb);
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) c.px[(by * 8 + y) * stride + bx * 8 + x] = outb[y * 8 + x] + 128;
      }
    }
  }
  const { W, H, comps, hmax, vmax } = frame, out = new Uint8ClampedArray(W * H * 4);
  const sample = (c, x, y) => c.px[Math.min(c.bh * 8 - 1, Math.floor((y * c.v) / vmax)) * c.bw * 8 + Math.min(c.bw * 8 - 1, Math.floor((x * c.h) / hmax))];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    if (comps.length === 1) { const g = sample(comps[0], x, y); out[o] = out[o + 1] = out[o + 2] = g; }
    else {
      const Y = sample(comps[0], x, y), cb = sample(comps[1], x, y) - 128, cr = sample(comps[2], x, y) - 128;
      if (adobe === 0) { out[o] = Y; out[o + 1] = cb + 128; out[o + 2] = cr + 128; } else { out[o] = Y + 1.402 * cr; out[o + 1] = Y - 0.344136 * cb - 0.714136 * cr; out[o + 2] = Y + 1.772 * cb; }
    }
    out[o + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

function decodeScan(d, end, frame, sc, qt, restart) {
  let pos = end, bits = 0, nbits = 0;
  const readBit = () => {
    if (nbits === 0) {
      let b = d[pos++];
      if (b === 0xff) { const n = d[pos]; if (n === 0) pos++; else if (n >= 0xd0 && n <= 0xd7) { b = 0; } }
      bits = b; nbits = 8;
    }
    nbits--;
    return (bits >> nbits) & 1;
  };
  const decode = (h) => {
    let code = 0;
    for (let l = 1; l <= 16; l++) { code = (code << 1) | readBit(); if (code <= h.maxcode[l]) return h.symbols[h.valptr[l] + code - h.mincode[l]]; }
    return 0;
  };
  const receive = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const extend = (v, n) => (n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v);
  const blk = new Float64Array(64), outb = new Float64Array(64);
  const block = (c, bx, by) => {
    blk.fill(0);
    const q = qt[c.tq];
    const t = decode(c.dc), diff = t ? extend(receive(t), t) : 0;
    c.pred += diff; blk[0] = c.pred * q[0];
    for (let k = 1; k < 64;) {
      const rs = decode(c.ac), r = rs >> 4, s = rs & 15;
      if (!s) { if (r === 15) { k += 16; continue; } break; }
      k += r; if (k > 63) break;
      blk[ZZ[k]] = extend(receive(s), s) * q[ZZ[k]]; k++;
    }
    idct(blk, outb);
    const stride = c.bw * 8;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) c.px[(by * 8 + y) * stride + bx * 8 + x] = outb[y * 8 + x] + 128;
  };
  const single = sc.length === 1;
  const total = single ? Math.ceil((Math.ceil(frame.W * sc[0].h / frame.hmax)) / 8) * Math.ceil((Math.ceil(frame.H * sc[0].v / frame.vmax)) / 8) : frame.mcux * frame.mcuy;
  const perRow = single ? Math.ceil(Math.ceil(frame.W * sc[0].h / frame.hmax) / 8) : frame.mcux;
  for (let n = 0; n < total; n++) {
    if (restart && n > 0 && n % restart === 0) {
      nbits = 0;
      while (pos < d.length && !(d[pos] === 0xff && d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7)) pos++;
      pos += 2;
      for (const c of sc) c.pred = 0;
    }
    const mx = n % perRow, my = Math.floor(n / perRow);
    if (single) block(sc[0], mx, my);
    else for (const c of sc) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, mx * c.h + h, my * c.v + v);
  }
  // to the next marker
  while (pos < d.length - 1 && !(d[pos] === 0xff && d[pos + 1] !== 0 && !(d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7))) pos++;
  return pos;
}

/**
 * Z2 (U5): one scan of a progressive JPEG (spectral selection ss..se, successive approximation ah / al) into the
 * components' coefficient arrays (natural order, not yet dequantised). Returns the position of the next marker.
 */
function decodeProgressiveScan(d, end, frame, sc, restart, ss, se, ah, al) {
  let pos = end, bits = 0, nbits = 0, stop = false;
  const readBit = () => {
    if (nbits === 0) {
      if (stop || pos >= d.length) { bits = 0; nbits = 8; }
      else {
        let b = d[pos++];
        if (b === 0xff) { const n = d[pos]; if (n === 0) pos++; else { pos--; stop = true; b = 0; } }
        bits = b; nbits = 8;
      }
    }
    nbits--;
    return (bits >> nbits) & 1;
  };
  const decode = (h) => {
    if (!h) throw new Error('JPEG scan uses a Huffman table that was not defined (corrupt file)');
    let code = 0;
    for (let l = 1; l <= 16; l++) { code = (code << 1) | readBit(); if (code <= h.maxcode[l]) return h.symbols[h.valptr[l] + code - h.mincode[l]]; }
    return 0;
  };
  const receive = (n) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const extend = (v, n) => (n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v);
  let eobrun = 0, state = 0, next = 0, run = 0;
  const block = (c, o) => {
    const z = c.coef;
    if (ss === 0) {
      if (ah === 0) { const t = decode(c.dc); c.pred += t ? extend(receive(t), t) : 0; z[o] = c.pred * (1 << al); }
      else if (readBit()) z[o] |= 1 << al;
      return;
    }
    if (ah === 0) { // AC first pass
      if (eobrun > 0) { eobrun--; return; }
      for (let k = ss; k <= se;) {
        const rs = decode(c.ac), r = rs >> 4, s = rs & 15;
        if (!s) { if (r < 15) { eobrun = receive(r) + (1 << r) - 1; break; } k += 16; continue; }
        k += r; if (k > 63) break;
        z[o + ZZ[k]] = extend(receive(s), s) * (1 << al); k++;
      }
      return;
    }
    // AC refinement
    const refine = (i) => { if (readBit()) z[i] += z[i] >= 0 ? 1 << al : -(1 << al); };
    let k = ss;
    while (k <= se) {
      const i = o + ZZ[k];
      if (state === 0) {
        const rs = decode(c.ac), s = rs & 15; run = rs >> 4;
        if (!s) { if (run < 15) { eobrun = receive(run) + (1 << run); state = 4; } else { run = 16; state = 1; } }
        else { next = readBit() ? 1 << al : -(1 << al); state = run ? 2 : 3; }
        continue;
      }
      if (state === 1 || state === 2) { if (z[i]) refine(i); else if (--run === 0) state = state === 2 ? 3 : 0; }
      else if (state === 3) { if (z[i]) refine(i); else { z[i] = next; state = 0; } }
      else if (z[i]) refine(i);
      k++;
    }
    if (state === 4 && --eobrun === 0) state = 0;
  };
  const single = sc.length === 1, c0 = sc[0];
  const perRow = single ? Math.ceil(Math.ceil((frame.W * c0.h) / frame.hmax) / 8) : frame.mcux;
  const total = single ? perRow * Math.ceil(Math.ceil((frame.H * c0.v) / frame.vmax) / 8) : frame.mcux * frame.mcuy;
  for (const c of sc) c.pred = 0;
  for (let n = 0; n < total; n++) {
    if (restart && n > 0 && n % restart === 0) {
      nbits = 0; stop = false;
      while (pos < d.length && !(d[pos] === 0xff && d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7)) pos++;
      pos += 2;
      for (const c of sc) c.pred = 0;
      eobrun = 0; state = 0;
    }
    const mx = n % perRow, my = Math.floor(n / perRow);
    if (single) block(c0, (my * c0.bw + mx) * 64);
    else for (const c of sc) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, ((my * c.v + v) * c.bw + mx * c.h + h) * 64);
  }
  while (pos < d.length - 1 && !(d[pos] === 0xff && d[pos + 1] !== 0 && !(d[pos + 1] >= 0xd0 && d[pos + 1] <= 0xd7))) pos++;
  return pos;
}

/** PNG, JPEG (baseline or progressive) or lossless WebP by its signature. */
export function decodeImage(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (d[0] === 0xff && d[1] === 0xd8) return decodeJPEG(d);
  if (d[0] === 0x89 && d[1] === 0x50) return decodePNG(Buffer.from(d.buffer, d.byteOffset, d.byteLength));
  if (isWebP(d)) return decodeWebP(d);
  throw new Error('image must be a PNG or a baseline JPEG (progressive JPEG and lossless WebP are read too)');
}
