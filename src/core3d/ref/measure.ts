// Measures of a traced outline against the picture: the edge's own noise (sets the fit tolerance)
// and the distance from the fitted line to the picture's gradient ridge it lies on.
import { gradAt, type Gradient } from "./edges.ts";
import type { Pt } from "./contour.ts";
import { sampleSegments, type Segment } from "./fit.ts";

function median(a: number[]): number {
  const s = a.slice().sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
}

/**
 * Noise of a followed edge (px): robust spread of the points about a running mean of 9 points.
 * About 0.1 on a clean edge, 0.5 to 1 on a textured rim.
 */
export function edgeNoise(pts: Pt[], closed: boolean): number {
  const n = pts.length;
  if (n < 9) return 0;
  const res: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i < 4 || i >= n - 4)) continue;
    let mx = 0;
    let my = 0;
    for (let q = -4; q <= 4; q++) {
      const p = pts[(i + q + n) % n];
      mx += p[0];
      my += p[1];
    }
    mx /= 9;
    my /= 9;
    const a = pts[(i - 2 + n) % n];
    const b = pts[(i + 2) % n];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    res.push(Math.abs(((pts[i][0] - mx) * -ty + (pts[i][1] - my) * tx) / l));
  }
  return 1.4826 * median(res);
}

/** Fit tolerance for an edge of the given noise (px): 0.8 on a clean edge, up to 2 on a rough one. */
export function toleranceFor(noise: number): number {
  return Math.min(2, Math.max(0.8, 3 * noise));
}

export type EdgeDistance = {
  /** Distance from the fitted line to the nearest gradient ridge, px, over points where one was found. */
  median: number;
  worst: number;
  within1: number;
  within2: number;
  /** Share of the line with no ridge of the followed strength within `reach` px (bridged or lost). */
  noEdge: number;
  /** Per sample: the distance, or -1 where no ridge was found. */
  d: Float32Array;
  pts: Pt[];
};

/**
 * Distance from the fitted outline to the picture's edge: at every half pixel along the line,
 * look along its normal for the nearest ridge of gradient strength (a local maximum of at least
 * `minStrength`), with sub-pixel position. This is measured in the picture, not against the
 * followed points, so a fit that smooths over the edge, or a follow that left it, shows here.
 */
export function lineToEdge(
  G: Gradient,
  segs: Segment[],
  minStrength: number,
  reach = 4,
): EdgeDistance {
  const pts = sampleSegments(segs, 0.5);
  const n = pts.length;
  const d = new Float32Array(n).fill(-1);
  const st = 0.125;
  const K = Math.round(reach / st);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 2)];
    const b = pts[Math.min(n - 1, i + 2)];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tx, ty);
    if (l < 1e-6) continue;
    const nx = -ty / l;
    const ny = tx / l;
    const v = new Float32Array(2 * K + 1);
    for (let k = -K; k <= K; k++) {
      const [gx, gy] = gradAt(
        G,
        pts[i][0] + nx * k * st,
        pts[i][1] + ny * k * st,
      );
      v[k + K] = Math.abs(gx * nx + gy * ny);
    }
    let best = Infinity;
    for (let k = 1; k < 2 * K; k++) {
      if (v[k] < minStrength) continue;
      if (v[k] < v[k - 1] || v[k] < v[k + 1]) continue;
      // centre of the ridge above half its height
      const cut = 0.5 * v[k];
      let lo = k;
      let hi = k;
      while (lo > 0 && v[lo - 1] >= cut) lo--;
      while (hi < 2 * K && v[hi + 1] >= cut) hi++;
      let sw = 0;
      let sd = 0;
      for (let q = lo; q <= hi; q++) {
        sw += v[q] - cut;
        sd += (v[q] - cut) * (q - K) * st;
      }
      const off = sw > 0 ? sd / sw : (k - K) * st;
      if (Math.abs(off) < Math.abs(best)) best = off;
    }
    if (Number.isFinite(best)) d[i] = Math.abs(best);
  }
  const found = Array.from(d).filter((x) => x >= 0);
  const m = found.length || 1;
  return {
    median: median(found),
    worst: found.length ? Math.max(...found) : 0,
    within1: found.filter((x) => x <= 1).length / m,
    within2: found.filter((x) => x <= 2).length / m,
    noEdge: n ? (n - found.length) / n : 1,
    d,
    pts,
  };
}
