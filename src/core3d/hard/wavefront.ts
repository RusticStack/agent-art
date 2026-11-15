// Offset rings of an outline: every edge's line moves inward at its own speed (a weighted
// straight skeleton), and the region each edge sweeps between two levels is one flat facet.
// - Loops: the outer loop counter-clockwise, holes clockwise; edge i runs from pts[i] to
//   pts[i + 1] and moves `w[i]` metres per unit of time (0: it stays where it is).
// - Time tau runs from 0 at the outline; at tau the edge's line lies w * tau inside.
// - Rings merge where the body is narrow (an edge shrinks to nothing, a corner meets the far
//   side and splits the region in two, a hole's ring meets the outer ring): no crossing, no
//   crease fan, no long thin triangle.
// - Facets: for each slice between two event or level times, each moving edge sweeps one flat
//   piece (a quad, or a triangle where the edge ends); points carry their time, so a height
//   that is a function of time gives flat faces for each edge between two levels.
// - Top: the loops left at the last level (the middle), with the source of each edge.

import type { V2 } from "../kernel/exact/section.ts";

export interface SweepLoop {
  pts: V2[];
  /** Speed of each edge (metres per unit time), edge i from pts[i] to pts[i + 1]. */
  w: number[];
  /** The caller's id for each edge (names, stretches); carried to facets and the top. */
  src: number[];
}

export interface Facet {
  /** Points as [x, y, tau], in loop order (counter-clockwise seen from +z). */
  pts: [number, number, number][];
  src: number;
}

export interface Sweep {
  facets: Facet[];
  /** Loops at the last level (outer counter-clockwise, holes clockwise). */
  top: V2[][];
  /** Source id of each top edge (edge i from top[k][i] to top[k][i + 1]). */
  topSrc: number[][];
  /** Number of events (edges that ended, splits and merges). */
  events: number;
}

interface Line {
  n: V2;
  c: number;
  w: number;
  src: number;
}
interface Vert {
  p: V2;
  t0: number;
  v: V2;
  eL: number;
  eR: number;
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const len = (a: V2) => Math.hypot(a[0], a[1]);

/** Signed area (positive: counter-clockwise). */
export function loopArea(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) a += cross(p[i]!, p[(i + 1) % p.length]!);
  return a / 2;
}

export class SweepError extends Error {}

/**
 * Sweeps the loops inward to time `levels[levels.length - 1]`, slicing at every level (sorted,
 * above 0). Throws SweepError when the loops are not simple or the events do not settle.
 */
export function sweep(loops: SweepLoop[], levels: number[]): Sweep {
  const L: Line[] = [];
  const V: Vert[] = [];
  const W: number[][] = [];
  const end = levels[levels.length - 1]!;
  // a corner between two edges moving at different speeds whose corner would slide along the
  // slower edge (in one line, or at a shallow angle: faster than 1.5 times the larger speed)
  // gets a short edge across the slower one, moving along it at the larger speed: the wider ring
  // ends in a ramp there instead of running down the slower edge
  const SLIDE = 1.5;
  const slides = (a: Line, b: Line): boolean => {
    if (Math.abs(a.w - b.w) <= 1e-12 || dot(a.n, b.n) <= 0) return false;
    const det = cross(a.n, b.n);
    if (Math.abs(det) < 1e-12) return true;
    const vx = (a.w * b.n[1] - a.n[1] * b.w) / det;
    const vy = (a.n[0] * b.w - b.n[0] * a.w) / det;
    return Math.hypot(vx, vy) > SLIDE * Math.max(a.w, b.w);
  };
  for (const lp of loops) {
    const n = lp.pts.length;
    const lines: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = lp.pts[i]!;
      const b = lp.pts[(i + 1) % n]!;
      const d = sub(b, a);
      const l = len(d);
      if (l < 1e-12) throw new SweepError(`edge ${i} has no length`);
      const nn: V2 = [-d[1] / l, d[0] / l];
      L.push({ n: nn, c: dot(nn, a), w: lp.w[i]!, src: lp.src[i]! });
      lines.push(L.length - 1);
    }
    const ring: number[] = [];
    for (let i = 0; i < n; i++) {
      const e1 = lines[(i - 1 + n) % n]!;
      const e2 = lines[i]!;
      const p = lp.pts[i]!;
      const a = L[e1]!;
      const b = L[e2]!;
      if (slides(a, b)) {
        // along the slower edge, away from the corner
        const nc: V2 = a.w > b.w ? [b.n[1], -b.n[0]] : [-a.n[1], a.n[0]];
        L.push({
          n: nc,
          c: dot(nc, p),
          w: Math.max(a.w, b.w),
          src: a.w > b.w ? a.src : b.src,
        });
        const ec = L.length - 1;
        V.push({ p, t0: 0, v: [0, 0], eL: e1, eR: ec });
        ring.push(V.length - 1);
        V.push({ p, t0: 0, v: [0, 0], eL: ec, eR: e2 });
        ring.push(V.length - 1);
      } else {
        V.push({ p, t0: 0, v: [0, 0], eL: e1, eR: e2 });
        ring.push(V.length - 1);
      }
    }
    W.push(ring);
  }
  const dir = (e: number): V2 => [L[e]!.n[1], -L[e]!.n[0]];
  const vel = (e1: number, e2: number): V2 => {
    const a = L[e1]!;
    const b = L[e2]!;
    const det = cross(a.n, b.n);
    if (Math.abs(det) < 1e-12) {
      if (dot(a.n, b.n) > 0)
        return [(a.n[0] * (a.w + b.w)) / 2, (a.n[1] * (a.w + b.w)) / 2];
      return [0, 0];
    }
    return [
      (a.w * b.n[1] - a.n[1] * b.w) / det,
      (a.n[0] * b.w - b.n[0] * a.w) / det,
    ];
  };
  for (const v of V) v.v = vel(v.eL, v.eR);
  const pos = (i: number, t: number): V2 => {
    const v = V[i]!;
    return [v.p[0] + v.v[0] * (t - v.t0), v.p[1] + v.v[1] * (t - v.t0)];
  };
  const reflex = (i: number) => cross(dir(V[i]!.eL), dir(V[i]!.eR)) < -1e-12;

  const facets: Facet[] = [];
  const slice = (t0: number, t1: number) => {
    if (t1 - t0 < 1e-12) return;
    for (const ring of W) {
      const m = ring.length;
      for (let k = 0; k < m; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % m]!;
        const raw: [number, number, number][] = [
          [...pos(a, t0), t0],
          [...pos(b, t0), t0],
          [...pos(b, t1), t1],
          [...pos(a, t1), t1],
        ];
        const pts = raw.filter((q, i) => {
          const r = raw[(i + 1) % 4]!;
          return !(
            Math.abs(q[0] - r[0]) < 1e-12 &&
            Math.abs(q[1] - r[1]) < 1e-12 &&
            q[2] === r[2]
          );
        });
        if (pts.length >= 3) facets.push({ pts, src: L[V[a]!.eR]!.src });
      }
    }
  };
  const area = (ring: number[], t: number) =>
    loopArea(ring.map((i) => pos(i, t)));
  const tidy = (t: number) => {
    for (let k = W.length - 1; k >= 0; k--)
      if (W[k]!.length < 3 || Math.abs(area(W[k]!, t)) < 1e-14) W.splice(k, 1);
  };

  let now = 0;
  let events = 0;
  const lv = levels.filter((x) => x > 0).sort((a, b) => a - b);
  let li = 0;
  const maxEvents = 40 * V.length + 100;
  for (;;) {
    // the earliest event
    let best: {
      t: number;
      kind: "edge" | "split";
      ring: number;
      k: number;
      ring2?: number;
      k2?: number;
    } | null = null;
    for (let r = 0; r < W.length; r++) {
      const ring = W[r]!;
      const m = ring.length;
      for (let k = 0; k < m; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % m]!;
        const t = dir(V[a]!.eR);
        const l = dot(sub(pos(b, now), pos(a, now)), t);
        const rate = dot(sub(V[b]!.v, V[a]!.v), t);
        if (rate < -1e-12) {
          const te = now + Math.max(0, -l / rate);
          if (!best || te < best.t - 1e-12)
            best = { t: te, kind: "edge", ring: r, k };
        }
      }
    }
    for (let r = 0; r < W.length; r++) {
      const ring = W[r]!;
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!;
        if (!reflex(a)) continue;
        const va = V[a]!;
        const pa = pos(a, now);
        for (let r2 = 0; r2 < W.length; r2++) {
          const ring2 = W[r2]!;
          const m2 = ring2.length;
          for (let k2 = 0; k2 < m2; k2++) {
            const c = ring2[k2]!;
            const d = ring2[(k2 + 1) % m2]!;
            if (c === a || d === a) continue;
            const f = V[c]!.eR;
            if (f === va.eL || f === va.eR) continue;
            const lf = L[f]!;
            const s = dot(lf.n, pa) - (lf.c + lf.w * now);
            const ds = dot(lf.n, va.v) - lf.w;
            if (ds >= -1e-12 || s < -1e-9) continue;
            const te = now + Math.max(0, s / -ds);
            if (te > end + 1e-9) continue;
            if (best && te > best.t + 1e-12) continue;
            const x = pos(a, te);
            const pc = pos(c, te);
            const pd = pos(d, te);
            const tf = dir(f);
            const lfl = dot(sub(pd, pc), tf);
            if (lfl <= 1e-12) continue;
            const u = dot(sub(x, pc), tf) / lfl;
            if (u < -1e-9 || u > 1 + 1e-9) continue;
            // an edge event at the same time goes first
            if (!best || te < best.t - 1e-12)
              best = { t: te, kind: "split", ring: r, k, ring2: r2, k2 };
          }
        }
      }
    }
    const nextLevel = li < lv.length ? lv[li]! : Infinity;
    if (!best || best.t > nextLevel - 1e-12) {
      if (nextLevel === Infinity) break;
      slice(now, nextLevel);
      now = nextLevel;
      li++;
      if (now >= end - 1e-12) break;
      continue;
    }
    if (++events > maxEvents)
      throw new SweepError(`the rings did not settle after ${events} events`);
    slice(now, best.t);
    now = Math.max(now, best.t);
    if (best.kind === "edge") {
      const ring = W[best.ring]!;
      const m = ring.length;
      const a = ring[best.k]!;
      const b = ring[(best.k + 1) % m]!;
      const pa = pos(a, now);
      const pb = pos(b, now);
      const eL = V[a]!.eL;
      const eR = V[b]!.eR;
      V.push({
        p: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2],
        t0: now,
        v: vel(eL, eR),
        eL,
        eR,
      });
      const nv = V.length - 1;
      if (best.k + 1 < m) ring.splice(best.k, 2, nv);
      else {
        ring.splice(best.k, 1, nv);
        ring.splice(0, 1);
      }
    } else {
      const ra = W[best.ring]!;
      const a = ra[best.k]!;
      const rb = W[best.ring2!]!;
      const c = rb[best.k2!]!;
      const f = V[c]!.eR;
      const x = pos(a, now);
      V.push({ p: x, t0: now, v: vel(V[a]!.eL, f), eL: V[a]!.eL, eR: f });
      const a1 = V.length - 1;
      V.push({ p: x, t0: now, v: vel(f, V[a]!.eR), eL: f, eR: V[a]!.eR });
      const a2 = V.length - 1;
      const rot = (r: number[], i: number) => [...r.slice(i), ...r.slice(0, i)];
      if (best.ring === best.ring2) {
        const s = rot(ra, best.k); // [a, x1, ..., c, d, ..., y]
        const ic = s.indexOf(c);
        const p1 = [a1, ...s.slice(ic + 1)]; // a1, d, ..., y
        const p2 = [a2, ...s.slice(1, ic + 1)]; // a2, x1, ..., c
        W.splice(best.ring, 1, p1, p2);
      } else {
        const s = rot(ra, best.k); // [a, x1, ..., y]
        const t = rot(rb, (best.k2! + 1) % rb.length); // [d, ..., c]
        const merged = [a1, ...t, a2, ...s.slice(1)];
        const hi = Math.max(best.ring, best.ring2!);
        const lo = Math.min(best.ring, best.ring2!);
        W.splice(hi, 1);
        W.splice(lo, 1, merged);
      }
    }
    tidy(now);
    if (!W.length) break;
  }
  // the levels left after every ring has closed: nothing more to slice
  const top: V2[][] = [];
  const topSrc: number[][] = [];
  for (const ring of W) {
    const pts = ring.map((i) => pos(i, end));
    if (Math.abs(loopArea(pts)) < 1e-14) continue;
    top.push(pts);
    topSrc.push(ring.map((i) => L[V[i]!.eR]!.src));
  }
  return { facets, top, topSrc, events };
}

/**
 * The loops `d` metres inside (every edge at speed 1), each top edge with its source edge
 * index (counting the outer loop's edges first, then each hole's).
 */
export function insetLoops(
  loops: V2[][],
  d: number,
): { loops: V2[][]; src: number[][] } {
  let base = 0;
  const sl: SweepLoop[] = loops.map((pts) => {
    const s = {
      pts,
      w: pts.map(() => 1),
      src: pts.map((_, i) => base + i),
    };
    base += pts.length;
    return s;
  });
  const r = sweep(sl, [d]);
  return { loops: r.top, src: r.topSrc };
}
