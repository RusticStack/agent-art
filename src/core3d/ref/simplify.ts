// An accepted outline, simplified to a smallest feature size, and written as a section loop.
// The rule is the exact kernel's `LoopSpec.simplify`, so the kernel's own pass changes nothing:
// a corner between two straight segments goes when it lies closer than half the size to the line
// through its neighbours, or when it ends a segment shorter than the size and lies closer than the
// size. Here, in addition, an arc whose chord is shorter than the size becomes a line first.
import type { Pt } from "./contour.ts";
import type { Segment } from "./fit.ts";

type V2 = [number, number];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function lineDistance(p: Pt, a: Pt, b: Pt): number {
  const L = dist(a, b);
  if (L < 1e-12) return dist(p, a);
  return (
    Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L
  );
}

function line(from: Pt, to: Pt): Segment {
  return { kind: "line", from, to, first: 0, last: 0, median: 0, worst: 0 };
}

/** Simplify fitted segments to the smallest feature size `size` (px). Returns new segments. */
export function simplifySegments(
  segs: Segment[],
  closed: boolean,
  size: number,
): { segs: Segment[]; removed: number } {
  if (!(size > 0)) return { segs: segs.slice(), removed: 0 };
  let out = segs.map((s) =>
    s.kind === "arc" && dist(s.from, s.to) < size ? line(s.from, s.to) : s,
  );
  let removed = 0;
  for (;;) {
    const n = out.length;
    if (n <= (closed ? 3 : 1)) break;
    let best = -1;
    let bestDev = Infinity;
    for (let i = closed ? 0 : 1; i < n; i++) {
      const prev = out[(i - 1 + n) % n];
      const next = out[i];
      if (prev.kind !== "line" || next.kind !== "line") continue;
      const dev = lineDistance(next.from, prev.from, next.to);
      const short =
        Math.min(dist(prev.from, prev.to), dist(next.from, next.to)) < size;
      if ((dev < size / 2 || (short && dev < size)) && dev < bestDev) {
        best = i;
        bestDev = dev;
      }
    }
    if (best < 0) break;
    const j = (best - 1 + n) % n;
    const merged = line(out[j].from, out[best].to);
    if (best === 0) out = [...out.slice(1, n - 1), merged];
    else out = [...out.slice(0, j), merged, ...out.slice(best + 1)];
    removed++;
  }
  return { segs: out, removed };
}

/** A section loop (`LoopSpec` of the exact kernel) in the shape `{ start, segments, simplify }`. */
export type TracedLoop = {
  start: V2;
  segments: ({ to: V2 } | { to: V2; through: V2 })[];
  close?: boolean;
  simplify?: number;
};

function midArc(s: Extract<Segment, { kind: "arc" }>): Pt {
  const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
  const a = a0 + s.sweep / 2;
  return [
    s.center[0] + s.radius * Math.cos(a),
    s.center[1] + s.radius * Math.sin(a),
  ];
}

/**
 * Picture pixels to section coordinates: metres from `origin` (a picture point), x right, y up
 * (the picture's y points down). A mirrored picture also flips x. Coordinates rounded to 1 um.
 */
export function toLoop(
  segs: Segment[],
  closed: boolean,
  metresPerPx: number,
  origin: Pt,
  opts: { mirrored?: boolean; simplify?: number } = {},
): TracedLoop {
  const sx = opts.mirrored ? -1 : 1;
  const q = (p: Pt): V2 => [
    Math.round(sx * (p[0] - origin[0]) * metresPerPx * 1e6) / 1e6,
    Math.round(-(p[1] - origin[1]) * metresPerPx * 1e6) / 1e6,
  ];
  const start = q(segs[0].from);
  const segments = segs.map((s, k) => {
    // closed: the last segment ends exactly on the start
    const to = closed && k === segs.length - 1 ? start : q(s.to);
    return s.kind === "arc" ? { to, through: q(midArc(s)) } : { to };
  });
  const out: TracedLoop = { start, segments };
  if (opts.simplify)
    out.simplify = Math.round(opts.simplify * metresPerPx * 1e6) / 1e6;
  return out;
}
