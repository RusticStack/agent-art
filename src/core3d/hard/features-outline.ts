// Outlines of features: a drawn loop or a shape by size, resolved to named primitives in the
// feature's own plane (u across, v up, metres, centred on the feature's position), then turned
// and mirrored as the feature needs, and written back as a loop the exact kernel takes.

import { KernelError } from "../kernel/exact/errors.ts";
import { resolveSection, samples } from "../kernel/exact/section.ts";
import type { LoopSpec, Prim, SegSpec, V2 } from "../kernel/exact/section.ts";

/**
 * One outline. Sizes in metres.
 * - `rect: [w, h]`; `rounded: [w, h, r]`; `circle: d` (diameter); `slot: [length, width]`
 *   (straight sides, round ends, length along u); `polygon: n, size` (regular, `size` across
 *   corners, a flat side at the bottom); `loop`: any drawn loop (the kernel's `LoopSpec`).
 */
export type OutlineSpec =
  | { rect: [number, number] }
  | { rounded: [number, number, number] }
  | { circle: number }
  | { slot: [number, number] }
  | { polygon: number; size: number }
  | { loop: LoopSpec };

const FRONT = {
  origin: [0, 0, 0] as [number, number, number],
  xDir: [1, 0, 0] as [number, number, number],
  normal: [0, 0, 1] as [number, number, number],
};

const bad = (what: string, retry: string): KernelError =>
  new KernelError("section.zero", `Outline: ${what}.`, "", retry);

const pos = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x) && x > 0;

function lineLoop(pts: V2[], corner: number): LoopSpec {
  const segs: SegSpec[] = pts.slice(1).map((to) => ({ to }));
  const names = [...segs.map((_, i) => String(i)), "close"];
  return {
    start: pts[0]!,
    segments: segs,
    close: true,
    ...(corner > 0
      ? { corners: names.map((at) => ({ at, fillet: corner })) }
      : {}),
  };
}

/** The outline as primitives in the feature plane, before turn and mirror. */
export function outlinePrims(spec: OutlineSpec, corner = 0): Prim[] {
  // a body's outline form (a loop { start, segments } itself) is taken as { loop }
  if (spec && typeof spec === "object" && "start" in spec && "segments" in spec)
    spec = { loop: spec as unknown as LoopSpec };
  if (!spec || typeof spec !== "object")
    throw bad(
      "no outline given",
      "give outline: {rect: [w, h]}, {rounded: [w, h, r]}, {circle: d}, {slot: [length, width]}, {polygon: n, size} or {loop: {...}}",
    );
  let loop: LoopSpec;
  if ("rect" in spec || "rounded" in spec) {
    const [w, h, r] = "rect" in spec ? [...spec.rect, corner] : spec.rounded;
    if (!pos(w) || !pos(h))
      throw bad(
        `width and height must be above 0 (got ${w}, ${h})`,
        "give rect: [0.03, 0.02]",
      );
    if ((r ?? 0) * 2 >= Math.min(w, h))
      throw bad(
        `corner radius ${r} m is half the smaller side or more`,
        `use a radius under ${(Math.min(w, h) / 2).toFixed(4)} m`,
      );
    loop = lineLoop(
      [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
      ],
      r ?? 0,
    );
  } else if ("circle" in spec) {
    if (!pos(spec.circle))
      throw bad(
        `diameter must be above 0 (got ${spec.circle})`,
        "give circle: 0.01",
      );
    return [{ kind: "circle", c: [0, 0], r: spec.circle / 2, name: "0" }];
  } else if ("slot" in spec) {
    const [L, W] = spec.slot;
    if (!pos(L) || !pos(W) || L <= W)
      throw bad(
        `a slot needs length above width, both above 0 (got ${L}, ${W})`,
        "give slot: [0.04, 0.01] (length, width)",
      );
    const r = W / 2;
    const s = L / 2 - r;
    loop = {
      start: [-s, -r],
      segments: [
        { to: [s, -r] },
        { to: [s, r], through: [L / 2, 0] },
        { to: [-s, r] },
        { to: [-s, -r], through: [-L / 2, 0] },
      ],
    };
  } else if ("polygon" in spec) {
    const n = spec.polygon;
    if (!Number.isInteger(n) || n < 3 || !pos(spec.size))
      throw bad(
        `a polygon needs 3 or more sides and a size above 0 (got ${n}, ${spec.size})`,
        "give polygon: 6, size: 0.02",
      );
    const R = spec.size / 2;
    const a0 = -Math.PI / 2 + Math.PI / n;
    const pts: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (2 * Math.PI * i) / n;
      pts.push([R * Math.cos(a), R * Math.sin(a)]);
    }
    loop = lineLoop(pts, corner);
  } else if ("loop" in spec) {
    loop = spec.loop;
    if (corner > 0 && !loop.corners) {
      const names = loop.segments.map((s, i) => s.name ?? String(i));
      if (loop.close) names.push("close");
      const lines = new Set(
        loop.segments
          .map((s, i) =>
            Object.keys(s).length <= 2 &&
            !("through" in s) &&
            !("radius" in s) &&
            !("tangent" in s)
              ? (s.name ?? String(i))
              : "",
          )
          .filter(Boolean),
      );
      if (loop.close) lines.add("close");
      loop = {
        ...loop,
        corners: names
          .filter((n) => lines.has(n))
          .map((at) => ({ at, fillet: corner })),
      };
    }
  } else
    throw bad(
      `unknown outline kind ${JSON.stringify(Object.keys(spec))}`,
      "use rect, rounded, circle, slot, polygon or loop",
    );
  return resolveSection({ ...loop, frame: FRONT }).loops[0]!;
}

/**
 * The outline shrunk by `k` on every side, made again by size where it is a shape by size
 * (rounded corners lose `k` of their radius, down to sharp), so a corner smaller than `k` does
 * not stop it; a drawn loop gets the kernel's offset. Null when nothing is left.
 */
export function insetOutline(
  spec: OutlineSpec,
  corner: number,
  k: number,
): { spec: OutlineSpec; corner: number } | null {
  const c = Math.max(0, corner - k);
  if ("rect" in spec) {
    const [w, h] = spec.rect;
    return w > 2 * k && h > 2 * k
      ? { spec: { rect: [w - 2 * k, h - 2 * k] }, corner: c }
      : null;
  }
  if ("rounded" in spec) {
    const [w, h, r] = spec.rounded;
    if (!(w > 2 * k && h > 2 * k)) return null;
    const r2 = Math.max(0, r - k);
    return r2 > 0
      ? { spec: { rounded: [w - 2 * k, h - 2 * k, r2] }, corner: 0 }
      : { spec: { rect: [w - 2 * k, h - 2 * k] }, corner: 0 };
  }
  if ("circle" in spec)
    return spec.circle > 2 * k
      ? { spec: { circle: spec.circle - 2 * k }, corner: 0 }
      : null;
  if ("slot" in spec) {
    const [L, W] = spec.slot;
    return W > 2 * k
      ? { spec: { slot: [L - 2 * k, W - 2 * k] }, corner: 0 }
      : null;
  }
  if ("polygon" in spec) {
    const n = spec.polygon;
    // across corners shrinks by k / cos(pi / n) on each side
    const size = spec.size - (2 * k) / Math.cos(Math.PI / n);
    return size > 0 ? { spec: { polygon: n, size }, corner: c } : null;
  }
  return {
    spec: { loop: { ...spec.loop, offset: (spec.loop.offset ?? 0) - k } },
    corner,
  };
}

/** Turns (degrees, anticlockwise seen from outside) and mirrors primitives in their plane. */
export function transformPrims(
  prims: Prim[],
  turnDeg: number,
  flipU: boolean,
  flipV: boolean,
): Prim[] {
  const c = Math.cos((turnDeg * Math.PI) / 180);
  const s = Math.sin((turnDeg * Math.PI) / 180);
  const f = (p: V2): V2 => {
    const x = p[0] * c - p[1] * s;
    const y = p[0] * s + p[1] * c;
    return [flipU ? -x : x, flipV ? -y : y];
  };
  return prims.map((p) =>
    p.kind === "line"
      ? { ...p, a: f(p.a), b: f(p.b) }
      : p.kind === "arc"
        ? // a mirror (one flip) turns an arc the other way round
          {
            ...p,
            a: f(p.a),
            b: f(p.b),
            m: f(p.m),
            c: f(p.c),
            ccw: flipU !== flipV ? !p.ccw : p.ccw,
          }
        : { ...p, c: f(p.c) },
  );
}

/** Primitives back to a loop the kernel takes (arcs as through-points, a circle as two arcs). */
export function primsToLoop(prims: Prim[]): LoopSpec {
  if (prims.length === 1 && prims[0]!.kind === "circle") {
    const { c, r } = prims[0]!;
    return {
      start: [c[0] + r, c[1]],
      segments: [
        { to: [c[0] - r, c[1]], through: [c[0], c[1] + r], name: "0" },
        { to: [c[0] + r, c[1]], through: [c[0], c[1] - r], name: "1" },
      ],
    };
  }
  const first = prims[0]!;
  if (first.kind === "circle")
    throw bad("a circle inside a loop", "draw it as arcs");
  return {
    start: first.a,
    // walls are numbered in loop order: wall.0, wall.1, ...
    segments: prims.map((p, i) =>
      p.kind === "line"
        ? { to: p.b, name: String(i) }
        : p.kind === "arc"
          ? { to: p.b, through: p.m, name: String(i) }
          : { to: [p.c[0] + p.r, p.c[1]] as V2, name: String(i) },
    ),
  };
}

/** Points along the outline, in order. */
export function outlinePoints(prims: Prim[], n = 16): V2[] {
  const out: V2[] = [];
  for (const p of prims) {
    if (p.kind === "line") {
      for (let i = 0; i < 4; i++) {
        const t = i / 4;
        out.push([
          p.a[0] + (p.b[0] - p.a[0]) * t,
          p.a[1] + (p.b[1] - p.a[1]) * t,
        ]);
      }
    } else out.push(...samples(p, n).slice(0, -1));
  }
  return out;
}

export function bounds2(pts: V2[]): { min: V2; max: V2; size: V2 } {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const min: V2 = [Math.min(...xs), Math.min(...ys)];
  const max: V2 = [Math.max(...xs), Math.max(...ys)];
  return { min, max, size: [max[0] - min[0], max[1] - min[1]] };
}

/** Point in polygon (even-odd). */
export function insidePoly(poly: V2[], q: V2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (
      a[1] > q[1] !== b[1] > q[1] &&
      q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}

/** Distance from a point to the polygon's boundary. */
export function edgeDistance(poly: V2[], q: V2): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    const r: V2 = [b[0] - a[0], b[1] - a[1]];
    const l2 = r[0] * r[0] + r[1] * r[1] || 1;
    const t = Math.max(
      0,
      Math.min(1, ((q[0] - a[0]) * r[0] + (q[1] - a[1]) * r[1]) / l2),
    );
    best = Math.min(
      best,
      Math.hypot(a[0] + r[0] * t - q[0], a[1] + r[1] * t - q[1]),
    );
  }
  return best;
}

/** Largest inward offset (metres) the loop takes before it closes; searched to 10 micrometres. */
export function largestShrink(loop: LoopSpec, limit: number): number {
  const ok = (k: number) => {
    try {
      resolveSection({ ...loop, offset: (loop.offset ?? 0) - k, frame: FRONT });
      return true;
    } catch {
      return false;
    }
  };
  if (ok(limit)) return limit;
  let lo = 0;
  let hi = limit;
  while (hi - lo > 1e-5) {
    const m = (lo + hi) / 2;
    if (ok(m)) lo = m;
    else hi = m;
  }
  return lo;
}
