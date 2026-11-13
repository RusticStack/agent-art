// Section outlines of a skin. Every outline becomes a closed polyline in the section's own
// plane (u across, v up; for a skin along +Z, u is world +X, the asset's left, and v is +Y),
// with keys: the four axis points (top, left, bottom, right, where the outline crosses the
// centre lines) and its sharp corners. Keys are what one section's outline has in common with
// the next: a corner of one section joins the corner in the same place of the next, so all
// sections of a skin are cut into the same spans and resampled to the same point counts.
import { KernelError } from "../kernel/exact/errors.ts";
import type { V2 } from "./geom.ts";

/** A corner point of a polygon outline: plain [u, v], or with a name and smoothness. */
export type PolyPoint = V2 | { at: V2; name?: string; smooth?: boolean };

/** One section's outline (sizes are full widths and heights, metres). */
export interface OutlineSpec {
  /** rect (default when w and h are given), ellipse, superellipse, polygon (points), or a traced outline (ref + points). */
  shape?: "rect" | "ellipse" | "superellipse" | "polygon";
  w?: number;
  h?: number;
  /** rect: corner radius, one value or [top_left, top_right, bottom_right, bottom_left]. 0 = sharp corners (creases). */
  round?: number | [number, number, number, number];
  /** superellipse exponent: 2 is an ellipse, 4 a soft square, 8 almost a box. Default 4. */
  n?: number;
  /** polygon corners in the section plane (metres); sharp unless `smooth`. */
  points?: PolyPoint[];
  /** A traced outline: its name in the reference set; `points` carries the loop in metres. */
  ref?: string;
  /** For `ref`: indices of points that are sharp corners. Default none (a smooth traced curve). */
  corners?: number[];
}

export interface Key {
  /** Index into `pts`. */
  i: number;
  name: string;
  sharp: boolean;
  /** "axis" keys are the four centre-line crossings, "corner" keys sharp or named corners. */
  kind: "axis" | "corner";
  /** Quadrant 0..3 the key starts (axis keys) or lies in (corners). */
  quad: number;
}

/** A closed outline, starting at the top key, running towards +u first. */
export interface KeyedOutline {
  pts: V2[];
  keys: Key[];
}

const AXIS_NAMES = ["top", "left", "bottom", "right"];

const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

/** Dense closed polyline with sharp corners, before the keys are set. */
interface Raw {
  pts: V2[];
  corners: { i: number; name: string; sharp: boolean }[];
}

function rectRaw(w: number, h: number, round: OutlineSpec["round"]): Raw {
  const r0 = Array.isArray(round)
    ? round
    : [round ?? 0, round ?? 0, round ?? 0, round ?? 0];
  const lim = Math.min(w, h) / 2;
  const r = r0.map((x) => Math.max(0, Math.min(lim, x)));
  const a = w / 2;
  const b = h / 2;
  // corners clockwise seen from the front (+u right of the picture is the asset's left)
  // order: top_left (+u,+v), bottom_left (+u,-v), bottom_right (-u,-v), top_right (-u,+v)
  const cs: { c: V2; r: number; from: number; name: string }[] = [
    { c: [a - r[0], b - r[0]], r: r[0], from: 90, name: "top_left" },
    { c: [a - r[3], -b + r[3]], r: r[3], from: 0, name: "bottom_left" },
    { c: [-a + r[2], -b + r[2]], r: r[2], from: -90, name: "bottom_right" },
    { c: [-a + r[1], b - r[1]], r: r[1], from: -180, name: "top_right" },
  ];
  const pts: V2[] = [];
  const corners: Raw["corners"] = [];
  for (const k of cs) {
    if (k.r <= 1e-9) {
      corners.push({ i: pts.length, name: k.name, sharp: true });
      pts.push([k.c[0], k.c[1]]);
      continue;
    }
    const steps = 12;
    for (let s = 0; s <= steps; s++) {
      const ang = ((k.from - (90 * s) / steps) * Math.PI) / 180;
      pts.push([k.c[0] + k.r * Math.cos(ang), k.c[1] + k.r * Math.sin(ang)]);
    }
  }
  return { pts, corners };
}

function superRaw(w: number, h: number, n: number): Raw {
  const a = w / 2;
  const b = h / 2;
  const N = 96;
  const pts: V2[] = [];
  for (let s = 0; s < N; s++) {
    // from the top towards +u: angle 90 degrees down to -270
    const t = Math.PI / 2 - (2 * Math.PI * s) / N;
    const c = Math.cos(t);
    const si = Math.sin(t);
    pts.push([
      a * Math.sign(c) * Math.abs(c) ** (2 / n),
      b * Math.sign(si) * Math.abs(si) ** (2 / n),
    ]);
  }
  return { pts, corners: [] };
}

function polyRaw(
  points: PolyPoint[],
  sharpDefault: boolean,
  cornerIdx?: number[],
): Raw {
  const pts: V2[] = [];
  const corners: Raw["corners"] = [];
  const cs = new Set(cornerIdx ?? []);
  points.forEach((p, i) => {
    const at: V2 = Array.isArray(p) ? [p[0], p[1]] : [p.at[0], p.at[1]];
    const named = !Array.isArray(p) && p.name ? p.name : undefined;
    const sharp = Array.isArray(p)
      ? sharpDefault || cs.has(i)
      : p.smooth
        ? false
        : sharpDefault || cs.has(i);
    if (sharp || named)
      corners.push({ i: pts.length, name: named ?? `c${i}`, sharp });
    pts.push(at);
  });
  return { pts, corners };
}

/** Signed area (positive counter-clockwise in u, v). */
function area(p: V2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Proper crossing of two segments (shared ends do not count). */
function crosses(a: V2, b: V2, c: V2, d: V2): boolean {
  const o = (p: V2, q: V2, r: V2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Resolves an outline spec to a keyed closed outline. `where` names the section for errors. */
export function keyedOutline(spec: OutlineSpec, where: string): KeyedOutline {
  let raw: Raw;
  const shape = spec.shape ?? (spec.points ? "polygon" : "rect");
  if (shape === "polygon") {
    if (!spec.points || spec.points.length < 3)
      throw fail(
        "skin.outline",
        "a polygon or traced outline needs at least 3 points",
        where,
        'give points: [[u, v], ...] in metres, or shape: "rect" with w and h',
      );
    raw = polyRaw(spec.points, !spec.ref, spec.corners);
  } else {
    const w = spec.w;
    const h = spec.h;
    if (!(typeof w === "number" && w > 0 && typeof h === "number" && h > 0))
      throw fail(
        "skin.outline",
        `a ${shape} needs w and h above 0 m (got w ${w}, h ${h})`,
        where,
        `give w and h in metres, for example { shape: "${shape}", w: 0.4, h: 0.3 }`,
      );
    raw =
      shape === "rect"
        ? rectRaw(w, h, spec.round)
        : superRaw(w, h, shape === "ellipse" ? 2 : Math.max(1, spec.n ?? 4));
  }
  // drop repeated points
  const pts: V2[] = [];
  const map: number[] = [];
  raw.pts.forEach((p, i) => {
    const q = pts[pts.length - 1];
    if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9) {
      map[i] = pts.length - 1;
      return;
    }
    map[i] = pts.length;
    pts.push(p);
  });
  if (
    pts.length > 2 &&
    Math.hypot(
      pts[0][0] - pts[pts.length - 1][0],
      pts[0][1] - pts[pts.length - 1][1],
    ) < 1e-9
  ) {
    pts.pop();
    for (let i = 0; i < map.length; i++) if (map[i] === pts.length) map[i] = 0;
  }
  const corners = raw.corners.map((c) => ({ ...c, i: map[c.i] }));
  if (Math.abs(area(pts)) < 1e-12)
    throw fail(
      "skin.outline",
      "the outline has no area",
      where,
      "give a closed outline with width and height",
    );
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 2; j < pts.length; j++) {
      if (i === 0 && j === pts.length - 1) continue;
      if (
        crosses(
          pts[i],
          pts[(i + 1) % pts.length],
          pts[j],
          pts[(j + 1) % pts.length],
        )
      )
        throw fail(
          "skin.outline",
          `the outline crosses itself between points ${i} and ${j}`,
          `${where}, near (${pts[i][0].toFixed(3)}, ${pts[i][1].toFixed(3)}) m`,
          "reorder the points so the outline runs once around",
        );
    }
  return withKeys(pts, corners, where);
}

/** Inserts the four axis points (rays from the box centre) and orders from the top towards +u. */
function withKeys(
  pts0: V2[],
  corners0: { i: number; name: string; sharp: boolean }[],
  where: string,
): KeyedOutline {
  let lo = [Infinity, Infinity];
  let hi = [-Infinity, -Infinity];
  for (const p of pts0) {
    lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])];
    hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])];
  }
  const c: V2 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
  type P = { p: V2; corner?: { name: string; sharp: boolean }; axis?: number };
  let list: P[] = pts0.map((p, i) => {
    const k = corners0.find((x) => x.i === i);
    return { p, corner: k ? { name: k.name, sharp: k.sharp } : undefined };
  });
  const dirs: V2[] = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ];
  dirs.forEach((d, ai) => {
    // the farthest crossing of the ray from the centre (the outer wall)
    let best: { seg: number; t: number; s: number } | null = null;
    for (let i = 0; i < list.length; i++) {
      const a = list[i].p;
      const b = list[(i + 1) % list.length].p;
      const e: V2 = [b[0] - a[0], b[1] - a[1]];
      const den = d[0] * e[1] - d[1] * e[0];
      if (Math.abs(den) < 1e-15) continue;
      const w: V2 = [a[0] - c[0], a[1] - c[1]];
      const s = (w[0] * e[1] - w[1] * e[0]) / den; // along the ray
      const t = (w[0] * d[1] - w[1] * d[0]) / den; // along the segment
      if (s <= 0 || t < -1e-12 || t > 1 + 1e-12) continue;
      if (!best || s > best.s) best = { seg: i, t, s };
    }
    if (!best)
      throw fail(
        "skin.outline",
        `the outline does not surround its centre towards ${AXIS_NAMES[ai]}`,
        where,
        "give an outline that runs round its centre (convex or star-shaped)",
      );
    const a = list[best.seg].p;
    const b = list[(best.seg + 1) % list.length].p;
    const q: V2 = [
      a[0] + (b[0] - a[0]) * best.t,
      a[1] + (b[1] - a[1]) * best.t,
    ];
    const near = (p: V2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9;
    if (near(a)) list[best.seg].axis = ai;
    else if (near(b)) list[(best.seg + 1) % list.length].axis = ai;
    else {
      list.splice(best.seg + 1, 0, { p: q, axis: ai });
    }
  });
  // start at the top key; run towards +u (the left axis key next)
  const top = list.findIndex((x) => x.axis === 0);
  list = [...list.slice(top), ...list.slice(0, top)];
  const order = list.filter((x) => x.axis !== undefined).map((x) => x.axis);
  if (order[1] !== 1) list = [list[0], ...list.slice(1).reverse()];
  const keys: Key[] = [];
  let quad = 0;
  list.forEach((x, i) => {
    if (x.axis !== undefined) {
      quad = x.axis;
      keys.push({
        i,
        name: x.corner?.name ?? AXIS_NAMES[x.axis],
        sharp: x.corner?.sharp ?? false,
        kind: "axis",
        quad,
      });
    } else if (x.corner)
      keys.push({
        i,
        name: x.corner.name,
        sharp: x.corner.sharp,
        kind: "corner",
        quad,
      });
  });
  return { pts: list.map((x) => x.p), keys };
}

/** Arc length positions along the outline from key k to key k+1 (fractions 0..1 of that run). */
function spanPoints(o: KeyedOutline, k: number): V2[] {
  const a = o.keys[k].i;
  const b = k + 1 < o.keys.length ? o.keys[k + 1].i : o.pts.length;
  const out: V2[] = [];
  for (let i = a; i <= b; i++) out.push(o.pts[i % o.pts.length]);
  return out;
}

function runLength(p: V2[]): number {
  let s = 0;
  for (let i = 0; i + 1 < p.length; i++)
    s += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  return s;
}

/** Point at fraction f of the arc length of a polyline. */
function atFraction(p: V2[], f: number): V2 {
  const L = runLength(p);
  let goal = f * L;
  for (let i = 0; i + 1 < p.length; i++) {
    const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
    if (goal <= l || i + 2 === p.length) {
      const t = l > 0 ? Math.min(1, goal / l) : 0;
      return [
        p[i][0] + (p[i + 1][0] - p[i][0]) * t,
        p[i][1] + (p[i + 1][1] - p[i][1]) * t,
      ];
    }
    goal -= l;
  }
  return p[p.length - 1];
}

/** Fractions of the corner keys along their quadrant (axis key to next axis key). */
function quadrantFractions(
  o: KeyedOutline,
  q: number,
): { f: number; key: Key }[] {
  const ks = o.keys.filter((k) => k.quad === q);
  const start = ks[0].i;
  const nextAxis = o.keys.find(
    (k) => k.kind === "axis" && k.quad === (q + 1) % 4,
  );
  const end = q === 3 ? o.pts.length : (nextAxis as Key).i;
  const run: V2[] = [];
  for (let i = start; i <= end; i++) run.push(o.pts[i % o.pts.length]);
  const L = runLength(run);
  return ks
    .filter((k) => k.kind === "corner")
    .map((k) => {
      const part: V2[] = [];
      for (let i = start; i <= k.i; i++) part.push(o.pts[i % o.pts.length]);
      return { f: L > 0 ? runLength(part) / L : 0, key: k };
    });
}

function insertAtFraction(
  o: KeyedOutline,
  q: number,
  f: number,
  name: string,
): KeyedOutline {
  const ks = o.keys.filter((k) => k.quad === q);
  const start = ks[0].i;
  const nextAxis = o.keys.find(
    (k) => k.kind === "axis" && k.quad === (q + 1) % 4,
  );
  const end = q === 3 ? o.pts.length : (nextAxis as Key).i;
  const run: V2[] = [];
  for (let i = start; i <= end; i++) run.push(o.pts[i % o.pts.length]);
  const L = runLength(run);
  let goal = f * L;
  for (let i = 0; i + 1 < run.length; i++) {
    const l = Math.hypot(run[i + 1][0] - run[i][0], run[i + 1][1] - run[i][1]);
    if (goal <= l + 1e-12 || i + 2 === run.length) {
      const t = l > 0 ? Math.max(0, Math.min(1, goal / l)) : 0;
      const p: V2 = [
        run[i][0] + (run[i + 1][0] - run[i][0]) * t,
        run[i][1] + (run[i + 1][1] - run[i][1]) * t,
      ];
      const at = start + i + 1;
      const pts = [...o.pts];
      pts.splice(at, 0, p);
      const keys = o.keys.map((k) => (k.i >= at ? { ...k, i: k.i + 1 } : k));
      keys.push({ i: at, name, sharp: false, kind: "corner", quad: q });
      keys.sort((a, b) => a.i - b.i);
      return { pts, keys };
    }
    goal -= l;
  }
  return o;
}

/**
 * Gives every outline the same key structure: per quadrant the same number of corner keys.
 * An outline with fewer corners in a quadrant gets soft keys at the fractions of the outline
 * that has the most there (matched in order, nearest fractions first).
 */
export function matchKeys(outlines: KeyedOutline[]): KeyedOutline[] {
  let out = outlines.map((o) => ({ pts: [...o.pts], keys: [...o.keys] }));
  for (let q = 0; q < 4; q++) {
    const fr = out.map((o) => quadrantFractions(o, q));
    let ref = 0;
    fr.forEach((f, i) => {
      if (f.length > fr[ref].length) ref = i;
    });
    const R = fr[ref];
    if (!R.length) continue;
    out = out.map((o, i) => {
      const mine = fr[i];
      if (mine.length === R.length) return o;
      // in-order assignment of my corners to reference slots, least total fraction distance
      const n = mine.length;
      const m = R.length;
      const cost: number[][] = Array.from({ length: n + 1 }, () =>
        new Array(m + 1).fill(Infinity),
      );
      const pick: boolean[][] = Array.from({ length: n + 1 }, () =>
        new Array(m + 1).fill(false),
      );
      for (let b = 0; b <= m; b++) cost[0][b] = 0;
      for (let a2 = 1; a2 <= n; a2++)
        for (let b = 1; b <= m; b++) {
          const skip = cost[a2][b - 1];
          const take =
            cost[a2 - 1][b - 1] + Math.abs(mine[a2 - 1].f - R[b - 1].f);
          if (take <= skip) {
            cost[a2][b] = take;
            pick[a2][b] = true;
          } else cost[a2][b] = skip;
        }
      const used = new Set<number>();
      let a2 = n;
      let b = m;
      while (a2 > 0 && b > 0) {
        if (pick[a2][b]) {
          used.add(b - 1);
          a2--;
          b--;
        } else b--;
      }
      let res = o;
      for (let s = 0; s < m; s++)
        if (!used.has(s)) res = insertAtFraction(res, q, R[s].f, R[s].key.name);
      return res;
    });
  }
  return out;
}

/**
 * Resamples matched outlines: span k gets `counts[k]` points (start key included, end key
 * excluded), evenly by arc length. All outlines then have the same point count; point j of one
 * section joins point j of the next.
 */
export function resample(
  o: KeyedOutline,
  counts: number[],
  halfStep: boolean[] = [],
): V2[] {
  const out: V2[] = [];
  for (let k = 0; k < o.keys.length; k++) {
    const run = spanPoints(o, k);
    // a soft key need not be a vertex: sampling half a step on keeps points off the centre lines
    const h = halfStep[k] ? 0.5 : 0;
    for (let s = 0; s < counts[k]; s++)
      out.push(atFraction(run, (s + h) / counts[k]));
  }
  return out;
}

/** Span lengths of an outline, key to key, metres. */
export function spanLengths(o: KeyedOutline): number[] {
  return o.keys.map((_, k) => runLength(spanPoints(o, k)));
}
