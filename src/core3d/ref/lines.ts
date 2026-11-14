// Straight lines of a picture found without corners: the borders between regions of nearly
// constant shade, even when the two shades differ little (low-contrast chines between flat
// facets). Edge pixels (gradient over a threshold set from the picture's own noise, thinned across
// the edge) are grown into regions of one direction; each region that is straight and long
// enough is a line. Collinear pieces broken by a mark are joined. Where lines meet, their
// junctions are corners. Coordinates are continuous picture pixels (pixel i covers [i, i + 1)).
import type { Raster } from "../backends/picture.ts";
import { gradient } from "./edges.ts";
import type { Px } from "./symmetry.ts";

export type FoundLine = {
  a: Px;
  b: Px;
  length: number;
  /** Mean gradient across the line, grey levels per px. */
  contrast: number;
  /** Rms distance of its pixels from the fitted line, px. */
  spread: number;
};

export type LineOptions = {
  /** 1 (default) finds borders clearly over the noise; 2 to 4 finds fainter ones. */
  sensitivity?: number;
  /** Shortest line kept, px (default 12). */
  min_length?: number;
};

/** Straight lines in the rectangle [x, y, w, h] of a picture (whole picture when absent). */
export function straightLines(
  r: Raster,
  rect?: [number, number, number, number],
  opts: LineOptions = {},
): FoundLine[] {
  const sens = Math.max(0.25, opts.sensitivity ?? 1);
  const minLen = opts.min_length ?? 12;
  const [rx, ry, rw, rh] = rect ?? [0, 0, r.width, r.height];
  const pad = 4;
  const x0 = Math.max(0, Math.floor(rx) - pad);
  const y0 = Math.max(0, Math.floor(ry) - pad);
  const x1 = Math.min(r.width, Math.ceil(rx + rw) + pad);
  const y1 = Math.min(r.height, Math.ceil(ry + rh) + pad);
  const W = x1 - x0;
  const H = y1 - y0;
  const c = r.channels;
  const data = new Uint8Array(W * H * c);
  for (let y = 0; y < H; y++)
    data.set(
      r.data.subarray(
        ((y0 + y) * r.width + x0) * c,
        ((y0 + y) * r.width + x1) * c,
      ),
      y * W * c,
    );
  // a wider blur for faint borders in a grainy picture
  const G = gradient(
    { width: W, height: H, channels: c, data } as Raster,
    sens > 1.5 ? 1.3 : 1.0,
  );
  const n = W * H;
  const mag = new Float32Array(n);
  for (let i = 0; i < n; i++) mag[i] = Math.hypot(G.gx[i], G.gy[i]);
  // noise level: the median gradient; the threshold a multiple of it, never under 1 grey level
  const sample: number[] = [];
  for (let i = 0; i < n; i += 5) sample.push(mag[i]);
  sample.sort((a, b) => a - b);
  const med = sample[Math.floor(sample.length / 2)] ?? 0;
  const thr = Math.max(1 / sens, (3 / sens) * med, 0.6);
  // thinned: a pixel is kept when it is the largest across the edge
  const keep = new Uint8Array(n);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const m = mag[i];
      if (m < thr) continue;
      const dx = G.gx[i] / m;
      const dy = G.gy[i] / m;
      const sx = Math.round(dx);
      const sy = Math.round(dy);
      const a = mag[(y + sy) * W + x + sx];
      const b = mag[(y - sy) * W + x - sx];
      if (m >= a && m >= b) keep[i] = 1;
    }
  const order: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) order.push(i);
  order.sort((a, b) => mag[b] - mag[a]);
  const used = new Uint8Array(n);
  const tol = Math.cos((20 * Math.PI) / 180);
  const out: FoundLine[] = [];
  for (const seed of order) {
    if (used[seed]) continue;
    used[seed] = 1;
    const reg = [seed];
    let ux = G.gx[seed] / mag[seed];
    let uy = G.gy[seed] / mag[seed];
    let sx = ux;
    let sy = uy;
    for (let k = 0; k < reg.length; k++) {
      const i = reg[k];
      const x = i % W;
      const y = (i / W) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const j = yy * W + xx;
          if (used[j] || !keep[j]) continue;
          const vx = G.gx[j] / mag[j];
          const vy = G.gy[j] / mag[j];
          if (vx * ux + vy * uy < tol) continue;
          used[j] = 1;
          reg.push(j);
          sx += vx;
          sy += vy;
          const l = Math.hypot(sx, sy) || 1;
          ux = sx / l;
          uy = sy / l;
        }
    }
    if (reg.length < minLen * 0.6) continue;
    const f = fitLine(reg, W, mag);
    if (f.length < minLen || f.spread > 1.0) continue;
    let s = 0;
    for (const i of reg) s += mag[i];
    out.push({
      a: [f.a[0] + x0, f.a[1] + y0],
      b: [f.b[0] + x0, f.b[1] + y0],
      length: f.length,
      contrast: s / reg.length,
      spread: f.spread,
    });
  }
  const merged = mergeCollinear(out);
  return merged
    .filter(
      (l) =>
        l.length >= minLen &&
        Math.max(l.a[0], l.b[0]) >= rx &&
        Math.min(l.a[0], l.b[0]) <= rx + rw &&
        Math.max(l.a[1], l.b[1]) >= ry &&
        Math.min(l.a[1], l.b[1]) <= ry + rh,
    )
    .sort((p, q) => q.length - p.length)
    .map((l) => ({
      ...l,
      a: [Math.round(l.a[0] * 100) / 100, Math.round(l.a[1] * 100) / 100],
      b: [Math.round(l.b[0] * 100) / 100, Math.round(l.b[1] * 100) / 100],
      length: Math.round(l.length * 10) / 10,
      contrast: Math.round(l.contrast * 10) / 10,
      spread: Math.round(l.spread * 100) / 100,
    }));
}

/** Weighted principal axis of a region's pixel centres: ends, length and rms spread. */
function fitLine(
  reg: number[],
  W: number,
  w: Float32Array,
): { a: Px; b: Px; length: number; spread: number } {
  let sw = 0;
  let mx = 0;
  let my = 0;
  for (const i of reg) {
    const x = (i % W) + 0.5;
    const y = ((i / W) | 0) + 0.5;
    sw += w[i];
    mx += w[i] * x;
    my += w[i] * y;
  }
  mx /= sw;
  my /= sw;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const i of reg) {
    const x = (i % W) + 0.5 - mx;
    const y = ((i / W) | 0) + 0.5 - my;
    xx += w[i] * x * x;
    xy += w[i] * x * y;
    yy += w[i] * y * y;
  }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  const ex = Math.cos(th);
  const ey = Math.sin(th);
  let lo = Infinity;
  let hi = -Infinity;
  let sp = 0;
  for (const i of reg) {
    const x = (i % W) + 0.5 - mx;
    const y = ((i / W) | 0) + 0.5 - my;
    const t = x * ex + y * ey;
    const d = -x * ey + y * ex;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
    sp += d * d;
  }
  // the end pixels' centres lie half a pixel inside the line's ends
  lo -= 0.5;
  hi += 0.5;
  return {
    a: [mx + ex * lo, my + ey * lo],
    b: [mx + ex * hi, my + ey * hi],
    length: hi - lo,
    spread: Math.sqrt(sp / reg.length),
  };
}

/** Pieces of one straight border broken by a mark or a faint stretch, joined. */
function mergeCollinear(lines: FoundLine[]): FoundLine[] {
  const L = lines.slice().sort((p, q) => q.length - p.length);
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < L.length; i++)
      for (let j = i + 1; j < L.length; j++) {
        const p = L[i];
        const q = L[j];
        const ex = (p.b[0] - p.a[0]) / p.length;
        const ey = (p.b[1] - p.a[1]) / p.length;
        const qx = (q.b[0] - q.a[0]) / q.length;
        const qy = (q.b[1] - q.a[1]) / q.length;
        if (Math.abs(ex * qx + ey * qy) < Math.cos((2.5 * Math.PI) / 180))
          continue;
        const off = (v: Px) =>
          Math.abs(-(v[0] - p.a[0]) * ey + (v[1] - p.a[1]) * ex);
        if (off(q.a) > 1.5 || off(q.b) > 1.5) continue;
        const t = (v: Px) => (v[0] - p.a[0]) * ex + (v[1] - p.a[1]) * ey;
        const ta = t(q.a);
        const tb = t(q.b);
        const lo = Math.min(ta, tb);
        const hi = Math.max(ta, tb);
        const gap = Math.max(lo - p.length, -hi, 0);
        if (gap > 10) continue;
        const a0 = Math.min(0, lo);
        const b0 = Math.max(p.length, hi);
        const len = b0 - a0;
        L[i] = {
          a: [p.a[0] + ex * a0, p.a[1] + ey * a0],
          b: [p.a[0] + ex * b0, p.a[1] + ey * b0],
          length: len,
          contrast:
            (p.contrast * p.length + q.contrast * q.length) /
            (p.length + q.length),
          spread: Math.max(p.spread, q.spread),
        };
        L.splice(j, 1);
        changed = true;
        break outer;
      }
  }
  return L;
}

/**
 * Corners where found lines meet: the crossing of two lines at more than 20 degrees that lies
 * within `tol` px of an end of at least one of them and on or near the other. Clustered within 2 px.
 */
export function junctions(lines: FoundLine[], tol = 4): Px[] {
  const out: Px[] = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i];
      const q = lines[j];
      const d1 = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
      const d2 = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      const s = Math.abs(den) / (p.length * q.length);
      if (s < Math.sin((20 * Math.PI) / 180)) continue;
      const t = ((q.a[0] - p.a[0]) * d2[1] - (q.a[1] - p.a[1]) * d2[0]) / den;
      const u = ((q.a[0] - p.a[0]) * d1[1] - (q.a[1] - p.a[1]) * d1[0]) / den;
      const X: Px = [p.a[0] + d1[0] * t, p.a[1] + d1[1] * t];
      const tp = t * p.length;
      const uq = u * q.length;
      const endP = Math.min(Math.abs(tp), Math.abs(tp - p.length)) <= tol;
      const endQ = Math.min(Math.abs(uq), Math.abs(uq - q.length)) <= tol;
      const onP = tp >= -tol && tp <= p.length + tol;
      const onQ = uq >= -tol && uq <= q.length + tol;
      if (!((endP && onQ) || (endQ && onP))) continue;
      if (out.some((c) => Math.hypot(c[0] - X[0], c[1] - X[1]) < 2)) continue;
      out.push(X);
    }
  return out;
}
