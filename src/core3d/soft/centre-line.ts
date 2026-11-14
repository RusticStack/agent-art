// Sculpting outlines on a mirrored body (the half plan x >= 0, mirrored to x < 0): an outline that
// crosses the centre line is cut there and its kept half closes on x 0; the stretch on x 0 is no
// rim (the mirror carries the shape on). Metres, the plan's [x, z].
import type { V2 } from "./planform-field.ts";

const EPS = 1e-6;

export interface CentreOutline {
  /** The outline on x >= 0, closed on x 0 where it met or crossed the centre line. */
  loop: V2[];
  /** Per segment (i to i + 1): it lies on the centre line (no rim there). */
  centre: boolean[];
  /** How the outline met the centre line. */
  how: "off" | "closes" | "crosses" | "mirrored";
  /** Crossing outlines: how far its part at x < 0 lies from the mirror of the kept half. */
  mismatch: number;
}

function area2(l: V2[]): number {
  let a = 0;
  for (let i = 0; i < l.length; i++) {
    const p = l[i];
    const q = l[(i + 1) % l.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

function segDist(p: V2, a: V2, b: V2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t =
    l2 > 0
      ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2))
      : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

/**
 * The outline cut to x >= 0. Throws a reason (a string) when nothing of it is left on the half
 * plan, or what is left has no area (all on the centre line, or a line).
 */
export function centreOutline(loop: V2[]): CentreOutline {
  const n = loop.length;
  const minX = Math.min(...loop.map((p) => p[0]));
  const maxX = Math.max(...loop.map((p) => p[0]));
  if (n < 3) throw `it has ${n} points; an outline needs three or more`;
  // wholly on the other side (x < 0): its mirror, as on the half plan
  if (maxX <= EPS && minX < -EPS) {
    const m = centreOutline(loop.map((p): V2 => [-p[0], p[1]]));
    return { ...m, how: m.how === "off" ? "mirrored" : m.how };
  }
  // the half x >= 0 (one pass of polygon clipping against the line x = 0)
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const ina = a[0] >= -EPS;
    const inb = b[0] >= -EPS;
    if (ina) out.push([Math.max(0, a[0]), a[1]]);
    if (ina !== inb) {
      const t = (0 - a[0]) / (b[0] - a[0]);
      out.push([0, a[1] + t * (b[1] - a[1])]);
    }
  }
  // drop repeated points
  const kept: V2[] = [];
  for (const p of out) {
    const q = kept[kept.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > EPS) kept.push(p);
  }
  while (
    kept.length > 1 &&
    Math.hypot(
      kept[0][0] - kept[kept.length - 1][0],
      kept[0][1] - kept[kept.length - 1][1],
    ) <= EPS
  )
    kept.pop();
  const a = Math.abs(area2(kept)) / 2;
  const span = Math.max(...kept.map((p) => p[0]));
  if (kept.length < 3 || a < 1e-6 || span < 1e-3)
    throw `on the half plan (x >= 0) it collapses to ${kept.length < 3 ? "a point or a line" : `an area of ${a.toFixed(6)} m2, ${span.toFixed(4)} m wide`}: give the outline across x 0 or beside it, not along it`;
  const centre = kept.map((p, i) => {
    const q = kept[(i + 1) % kept.length];
    return Math.abs(p[0]) <= EPS && Math.abs(q[0]) <= EPS;
  });
  const how: CentreOutline["how"] =
    minX < -EPS ? "crosses" : centre.some((c) => c) ? "closes" : "off";
  // the part at x < 0 against the mirror of the kept half
  let mismatch = 0;
  if (how === "crosses") {
    const mir = kept.map((p): V2 => [-p[0], p[1]]);
    for (const p of loop) {
      if (p[0] >= -EPS) continue;
      let d = Infinity;
      for (let i = 0; i < mir.length; i++)
        d = Math.min(d, segDist(p, mir[i], mir[(i + 1) % mir.length]));
      mismatch = Math.max(mismatch, d);
    }
  }
  return { loop: kept, centre, how, mismatch };
}

/**
 * The outline's rim as open runs that leave out its stretches on the centre line (each run starts
 * and ends on x 0); an outline off the centre line gives its two halves.
 */
export function rimRuns(loop: V2[], centre: boolean[]): V2[][] {
  const n = loop.length;
  const first = centre.findIndex((c) => c);
  if (first < 0) {
    const m = Math.max(1, Math.floor(n / 2));
    return [loop.slice(0, m + 1), [...loop.slice(m), loop[0]]];
  }
  const runs: V2[][] = [];
  let cur: V2[] = [];
  for (let k = 1; k <= n; k++) {
    const i = (first + k) % n;
    // segment i to i + 1
    if (!cur.length) cur.push(loop[i]);
    if (centre[i]) {
      if (cur.length > 1) runs.push(cur);
      cur = [];
    } else cur.push(loop[(i + 1) % n]);
  }
  if (cur.length > 1) runs.push(cur);
  return runs;
}

/**
 * The floor's edge `d` m inside the outline, its stretches on the centre line kept on x 0 (the
 * neighbouring offset edges meet x 0 there).
 */
export function insetOnCentre(
  loop: V2[],
  centre: boolean[],
  d: number,
  offsetLoop: (l: V2[], d: number) => V2[],
): V2[] {
  const inner = offsetLoop(loop, d);
  if (!centre.some((c) => c)) return inner;
  const n = loop.length;
  const sg = area2(loop) >= 0 ? 1 : -1;
  return inner.map((q, k) => {
    const prevC = centre[(k - 1 + n) % n];
    const nextC = centre[k];
    if (!prevC && !nextC) return q;
    if (prevC && nextC) return [0, loop[k][1]] as V2;
    // the other segment's offset line, cut at x 0
    const a = prevC ? loop[k] : loop[(k - 1 + n) % n];
    const b = prevC ? loop[(k + 1) % n] : loop[k];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / l) * sg;
    const nz = ((b[0] - a[0]) / l) * sg;
    const A: V2 = [a[0] + nx * d, a[1] + nz * d];
    const B: V2 = [b[0] + nx * d, b[1] + nz * d];
    if (Math.abs(B[0] - A[0]) < 1e-9) return [0, q[1]] as V2;
    const t = (0 - A[0]) / (B[0] - A[0]);
    return [0, A[1] + t * (B[1] - A[1])] as V2;
  });
}
