// Paint across UV seams: for every mesh edge whose two faces sit in different places of the atlas,
// the colour read (bilinear, as a renderer reads it) just inside each face along the edge, compared
// side to side. A visible seam is a tone step along such an edge.
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/mesh.ts";

export interface SeamTone {
  /** Seam edges measured. */
  edges: number;
  /** Mean over the seam edges of the mean side-to-side difference, 0..255 per channel. */
  mean: number;
  /** 95th percentile of the per-edge mean difference. */
  p95: number;
  /** Largest per-edge mean difference, and where (metres). */
  worst: number;
  at: [number, number, number];
}

export function seamTone(
  f: FixedMesh,
  rgba: Uint8ClampedArray,
  size: number,
  uv: ArrayLike<number> = f.carried.uv!,
): SeamTone {
  const T = f.triangles;
  const P = f.positions;
  const nf = T.length / 3;
  const S = size;
  const read = (u: number, v: number, c: number) => {
    const x = u * S - 0.5,
      y = v * S - 0.5;
    const x0 = Math.max(0, Math.min(S - 1, Math.floor(x))),
      y0 = Math.max(0, Math.min(S - 1, Math.floor(y)));
    const x1 = Math.min(S - 1, x0 + 1),
      y1 = Math.min(S - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, x - x0)),
      fy = Math.max(0, Math.min(1, y - y0));
    const g = (xx: number, yy: number) => rgba[(yy * S + xx) * 4 + c];
    return (
      g(x0, y0) * (1 - fx) * (1 - fy) +
      g(x1, y0) * fx * (1 - fy) +
      g(x0, y1) * (1 - fx) * fy +
      g(x1, y1) * fx * fy
    );
  };
  const corner = (t: number, vert: number) => {
    for (let k = 0; k < 3; k++) if (T[t * 3 + k] === vert) return k;
    return -1;
  };
  const edgeFaces = new Map<string, number[]>();
  for (let t = 0; t < nf; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k],
        b = T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const l = edgeFaces.get(key);
      if (l) l.push(t);
      else edgeFaces.set(key, [t]);
    }
  const diffs: { d: number; at: [number, number, number] }[] = [];
  const eps = 1e-6;
  for (const [key, fs] of edgeFaces) {
    if (fs.length !== 2) continue;
    const [a, b] = key.split(",").map(Number);
    const [t0, t1] = fs;
    const ka0 = corner(t0, a),
      kb0 = corner(t0, b),
      ka1 = corner(t1, a),
      kb1 = corner(t1, b);
    const same =
      Math.abs(uv[t0 * 6 + ka0 * 2] - uv[t1 * 6 + ka1 * 2]) < eps &&
      Math.abs(uv[t0 * 6 + ka0 * 2 + 1] - uv[t1 * 6 + ka1 * 2 + 1]) < eps &&
      Math.abs(uv[t0 * 6 + kb0 * 2] - uv[t1 * 6 + kb1 * 2]) < eps &&
      Math.abs(uv[t0 * 6 + kb0 * 2 + 1] - uv[t1 * 6 + kb1 * 2 + 1]) < eps;
    if (same) continue;
    // sample along the edge, a little inside each face (toward its third corner)
    const side = (t: number, ka: number, kb: number, s: number) => {
      const kc = 3 - ka - kb;
      const w = 0.04;
      const u =
        (1 - w) * ((1 - s) * uv[t * 6 + ka * 2] + s * uv[t * 6 + kb * 2]) +
        w * uv[t * 6 + kc * 2];
      const v =
        (1 - w) *
          ((1 - s) * uv[t * 6 + ka * 2 + 1] + s * uv[t * 6 + kb * 2 + 1]) +
        w * uv[t * 6 + kc * 2 + 1];
      return [read(u, v, 0), read(u, v, 1), read(u, v, 2)];
    };
    let sum = 0;
    const n = 5;
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) / n;
      const p = side(t0, ka0, kb0, s),
        q = side(t1, ka1, kb1, s);
      sum +=
        (Math.abs(p[0] - q[0]) +
          Math.abs(p[1] - q[1]) +
          Math.abs(p[2] - q[2])) /
        3;
    }
    diffs.push({
      d: sum / n,
      at: [
        (P[a * 3] + P[b * 3]) / 2,
        (P[a * 3 + 1] + P[b * 3 + 1]) / 2,
        (P[a * 3 + 2] + P[b * 3 + 2]) / 2,
      ],
    });
  }
  diffs.sort((x, y) => x.d - y.d); (globalThis as any).DIFFS = diffs;
  const mean = diffs.reduce((s, x) => s + x.d, 0) / (diffs.length || 1);
  const w = diffs[diffs.length - 1] ?? {
    d: 0,
    at: [0, 0, 0] as [number, number, number],
  };
  return {
    edges: diffs.length,
    mean: +mean.toFixed(2),
    p95: +(diffs[Math.floor(diffs.length * 0.95)]?.d ?? 0).toFixed(2),
    worst: +w.d.toFixed(2),
    at: w.at.map((x) => +x.toFixed(3)) as [number, number, number],
  };
}

