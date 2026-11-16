// P7.7 proof painter (development time): several meshes in one depth buffer, each face its own
// colour (or a texture read by UV), flat facet light as in the P7.1 painter, and marked faces
// (crossings) drawn in red. Orthographic.
import type { V3, Tile, View } from "../P7.1/render.ts";
export { sheet, viewAt } from "../P7.1/render.ts";
export type { V3, Tile, View };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface Tex {
  size: number;
  rgba: Uint8ClampedArray | Uint8Array;
}

export interface Item {
  P: ArrayLike<number>;
  T: ArrayLike<number>;
  /** Per face colour 0..1 (used when no texture). */
  colour?: (face: number) => V3;
  uv?: ArrayLike<number>;
  tex?: Tex;
  /** Faces drawn red (crossings). */
  marked?: Set<number>;
  /** Faces left out. */
  hidden?: Set<number> | Uint8Array;
  edges?: boolean;
}

export function renderItems(
  items: Item[],
  view: View,
  w: number,
  h: number,
  centre: V3,
  pxPerM: number,
): Tile {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7)));
  const fw = norm(add(add(scl(r, 0.6), scl(u, 0.1)), scl(f, -0.7)));
  const img = new Uint8Array(w * h * 3);
  for (let i = 0; i < img.length; i += 3) ((img[i] = 236), (img[i + 1] = 236), (img[i + 2] = 232));
  const zb = new Float64Array(w * h).fill(-Infinity);
  for (const it of items) {
    const P = it.P,
      T = it.T;
    const n = P.length / 3;
    const pr: V3[] = [];
    for (let i = 0; i < n; i++) {
      const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], centre);
      pr.push([w / 2 + dot(q, r) * pxPerM, h / 2 - dot(q, u) * pxPerM, dot(q, f)]);
    }
    const S = it.tex?.size ?? 1;
    for (let t = 0; t < T.length; t += 3) {
      const tt = t / 3;
      if (it.hidden && (it.hidden instanceof Set ? it.hidden.has(tt) : it.hidden[tt])) continue;
      const ia = T[t],
        ib = T[t + 1],
        ic = T[t + 2];
      const A: V3 = [P[ia * 3], P[ia * 3 + 1], P[ia * 3 + 2]];
      const nn = norm(
        cross(sub([P[ib * 3], P[ib * 3 + 1], P[ib * 3 + 2]], A), sub([P[ic * 3], P[ic * 3 + 1], P[ic * 3 + 2]], A)),
      );
      if (dot(nn, f) <= 0) continue;
      const k = Math.max(0, dot(nn, lw));
      const fl = Math.max(0, dot(nn, fw));
      const s = Math.min(1.1, 0.3 + 0.75 * k + 0.15 * fl);
      const mark = it.marked?.has(tt);
      const flat: V3 = mark ? [0.95, 0.1, 0.1] : it.colour ? it.colour(tt) : [0.7, 0.7, 0.7];
      const a = pr[ia],
        b = pr[ib],
        c = pr[ic];
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const lab = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const lbc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const lca = Math.hypot(a[0] - c[0], a[1] - c[1]);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const kk = y * w + x;
          if (z <= zb[kk]) continue;
          zb[kk] = z;
          let col = flat;
          if (!mark && it.tex && it.uv) {
            const uv = it.uv;
            const uu = w0 * uv[tt * 6] + w1 * uv[tt * 6 + 2] + w2 * uv[tt * 6 + 4];
            const vv = w0 * uv[tt * 6 + 1] + w1 * uv[tt * 6 + 3] + w2 * uv[tt * 6 + 5];
            const X = Math.max(0, Math.min(S - 1, Math.floor(uu * S)));
            const Y = Math.max(0, Math.min(S - 1, Math.floor(vv * S)));
            const o = (Y * S + X) * 4;
            col = [it.tex.rgba[o] / 255, it.tex.rgba[o + 1] / 255, it.tex.rgba[o + 2] / 255];
          }
          let e = 1;
          if (it.edges) {
            const dmin = Math.min(
              (w0 * Math.abs(area)) / (lbc || 1),
              (w1 * Math.abs(area)) / (lca || 1),
              (w2 * Math.abs(area)) / (lab || 1),
            );
            if (dmin < 0.6) e = 0.7;
          }
          for (let ch = 0; ch < 3; ch++) img[kk * 3 + ch] = Math.round(255 * Math.min(1, col[ch] * s * e));
        }
    }
  }
  return { w, h, img };
}

/** A deterministic per-face jitter in -0.5..0.5. */
export function jitter(face: number, seed = 0): number {
  const x = Math.sin(face * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

/** Flat colour with a facet-to-facet value change. */
export function toned(base: V3, amount = 0.08): (face: number) => V3 {
  return (t) => {
    const j = jitter(t) * amount;
    return [base[0] * (1 + j), base[1] * (1 + j), base[2] * (1 + j)];
  };
}
