// Least-cost path along edges between two points (live-wire, Mortensen and Barrett 1995):
// Dijkstra over the 8-connected pixel grid inside a small window, step cost low on strong edges.
import { gradAt, type Gradient } from "./edges.ts";
import type { Pt } from "./contour.ts";

export type Wire = {
  pts: Pt[];
  meanCost: number;
  /** Highest cost over any 3 pixels in a row (ends excluded): about 1 where the path leaves every edge. */ gapCost: number;
};

/**
 * Path from a to b (picture pixels). `strength` is the edge strength to follow: an edge of that
 * strength costs 0.05 per pixel; no edge, or an edge four times as strong, costs about 1. `pad` widens the search window around a and b.
 */
export function liveWire(
  G: Gradient,
  a: Pt,
  b: Pt,
  strength: number,
  pad = 6,
): Wire {
  // Work in the gradient's own pixels (it may cover only a window of the picture), clamped to it.
  const ox = G.x0 ?? 0;
  const oy = G.y0 ?? 0;
  const clampX = (v: number) => Math.min(G.width - 1, Math.max(0, v));
  const clampY = (v: number) => Math.min(G.height - 1, Math.max(0, v));
  const x0 = clampX(Math.floor(Math.min(a[0], b[0]) - ox - pad));
  const y0 = clampY(Math.floor(Math.min(a[1], b[1]) - oy - pad));
  const x1 = Math.max(x0, clampX(Math.ceil(Math.max(a[0], b[0]) - ox + pad)));
  const y1 = Math.max(y0, clampY(Math.ceil(Math.max(a[1], b[1]) - oy + pad)));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const s = Math.max(1, strength / 2);
  const cost = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * G.width + x0 + x;
      // An edge of about the followed strength is cheap; no edge, or a much stronger edge, is dear.
      const m = Math.hypot(G.gx[i], G.gy[i]) / (2 * s);
      const l = m > 1e-3 ? Math.log(m) : -7;
      cost[y * w + x] =
        0.05 + 0.95 * (1 - Math.exp(-(l * l) / (2 * 0.6 * 0.6)));
    }
  const idx = (p: Pt) => {
    const x = Math.min(w - 1, Math.max(0, Math.floor(p[0] - ox) - x0));
    const y = Math.min(h - 1, Math.max(0, Math.floor(p[1] - oy) - y0));
    return y * w + x;
  };
  const src = idx(a);
  const dst = idx(b);
  const dist = new Float64Array(w * h).fill(Infinity);
  const from = new Int32Array(w * h).fill(-1);
  const done = new Uint8Array(w * h);
  // binary heap of [dist, index]
  const heap: number[] = [];
  const push = (d: number, i: number) => {
    heap.push(d, i);
    let k = heap.length / 2 - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[2 * p] <= heap[2 * k]) break;
      [heap[2 * p], heap[2 * k]] = [heap[2 * k], heap[2 * p]];
      [heap[2 * p + 1], heap[2 * k + 1]] = [heap[2 * k + 1], heap[2 * p + 1]];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const d = heap[0];
    const i = heap[1];
    const ld = heap.pop() as number;
    const li = heap.pop() as number;
    // after popping, heap has li at end... restore: last pair is (ld?) careful with order
    if (heap.length) {
      heap[0] = li;
      heap[1] = ld;
      let k = 0;
      const n = heap.length / 2;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < n && heap[2 * l] < heap[2 * m]) m = l;
        if (r < n && heap[2 * r] < heap[2 * m]) m = r;
        if (m === k) break;
        [heap[2 * m], heap[2 * k]] = [heap[2 * k], heap[2 * m]];
        [heap[2 * m + 1], heap[2 * k + 1]] = [heap[2 * k + 1], heap[2 * m + 1]];
        k = m;
      }
    }
    return [d, i];
  };
  dist[src] = 0;
  push(0, src);
  while (heap.length) {
    const [d, i] = pop();
    if (done[i]) continue;
    done[i] = 1;
    if (i === dst) break;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (done[j]) continue;
        const nd = d + (dx && dy ? Math.SQRT2 : 1) * 0.5 * (cost[i] + cost[j]);
        if (nd < dist[j]) {
          dist[j] = nd;
          from[j] = i;
          push(nd, j);
        }
      }
  }
  const pix: number[] = [];
  for (let k = dst; k >= 0; k = from[k]) {
    pix.push(k);
    if (k === src) break;
  }
  pix.reverse();
  const pts: Pt[] = pix.map((k) =>
    refine(G, [ox + x0 + (k % w) + 0.5, oy + y0 + Math.floor(k / w) + 0.5]),
  );
  let len = 0;
  for (let k = 1; k < pix.length; k++) {
    const ax = pix[k - 1] % w;
    const bx = pix[k] % w;
    len +=
      ax !== bx && Math.floor(pix[k - 1] / w) !== Math.floor(pix[k] / w)
        ? Math.SQRT2
        : 1;
  }
  let gapCost = 0;
  for (let k = 2; k + 3 < pix.length; k++)
    gapCost = Math.max(
      gapCost,
      (cost[pix[k]] + cost[pix[k + 1]] + cost[pix[k + 2]]) / 3,
    );
  return { pts, meanCost: len > 0 ? dist[dst] / len : 0, gapCost };
}

/** Move a pixel centre to the edge's middle along the local gradient (centroid of strength within +-1.5 px). */
export function refine(G: Gradient, p: Pt): Pt {
  const [gx, gy] = gradAt(G, p[0], p[1]);
  const m = Math.hypot(gx, gy);
  if (m < 1e-6) return p;
  const nx = gx / m;
  const ny = gy / m;
  const vals: number[] = [];
  for (let q = -6; q <= 6; q++) {
    const [ax, ay] = gradAt(G, p[0] + nx * q * 0.25, p[1] + ny * q * 0.25);
    vals.push(Math.abs(ax * nx + ay * ny));
  }
  const top = Math.max(...vals);
  const base = Math.min(...vals);
  const cut = base + 0.5 * (top - base);
  let sw = 0;
  let sd = 0;
  for (let q = -6; q <= 6; q++) {
    const wv = vals[q + 6] - cut;
    if (wv > 0) {
      sw += wv;
      sd += wv * q * 0.25;
    }
  }
  const d = sw > 0 ? sd / sw : 0;
  return [p[0] + nx * d, p[1] + ny * d];
}
