// Checks on lifted points: how far each one moves when its mark moves by one pixel (a ray that
// grazes its plane makes this large), whether it lies far outside the points lifted from mirrored
// pairs, and whether a plane fitted through lifted points spans enough to carry what is lifted on
// it. Every lift reply lists what fails, shortest form first; nothing far off passes silently.
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import { rayOf, type Plane, type Px } from "./symmetry.ts";

/** How one lifted point is made again from moved marks (for its uncertainty). */
export type Sense = {
  /** The marks the point is lifted from (one, or a pair's two). */
  marks: Px[];
  /** The point again from these marks, or null when the rule gives none. */
  again: (marks: Px[]) => V3 | null;
  kind: "pair" | "plane" | "symmetry" | "line" | "same";
  /** The plane of a point lifted on one (stated, fitted or the symmetry plane). */
  plane?: Plane;
  planeName?: string;
};

/** A plane fitted through lifted points: what it rests on. */
export type PlaneInfo = { names: string[]; pts: V3[] };

/** Stated limits of the checks (the lift call's "warn"; kept for later calls). */
export type WarnLimits = {
  /** Largest movement per pixel of mark, metres (default 1 % of the pair points' size). */
  m_per_px?: number;
  /** The pair points' box is grown by this part of its largest size on every side (default 0.25). A point outside it is named when no other lifted point lies within `alone` of that size (default 0.1).. */
  grow?: number;
  /** A plane met by the view ray under this angle is grazing (default 10 degrees). */
  grazing_deg?: number;
  /** A point outside the box is named only when no other point lies within this part of the size (default 0.1). */
  alone?: number;
  /** A lifted pair over this many times the pairs' rms is named (default 3). */
  pair_x?: number;
};

export type PointCheck = {
  name: string;
  /** Metres moved per pixel of mark. */
  perPx: number;
  /** Angle between the view ray and the point's plane, degrees (points on a plane). */
  angleDeg?: number;
  /** Metres outside the pair points' box, and the side. */
  outM?: number;
  side?: string;
  warn: boolean;
};

const D = 180 / Math.PI;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Metres a lifted point moves when one of its marks moves by one pixel (the worst direction). */
export function perPixel(s: Sense, at: V3): number {
  let worst = 0;
  const steps: Px[] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let i = 0; i < s.marks.length; i++)
    for (const d of steps) {
      const m = s.marks.map((p, j) =>
        j === i ? ([p[0] + d[0], p[1] + d[1]] as Px) : p,
      );
      const X = s.again(m);
      // a ray that no longer meets its rule: the point is as uncertain as it can be
      worst = Math.max(worst, X ? len(sub(X, at)) : Infinity);
    }
  return worst;
}

/** Angle between the ray through a mark and a plane, degrees (0: the ray runs along the plane). */
export function rayPlaneDeg(B: Basis, p: Px, plane: Plane): number {
  return (
    Math.asin(Math.min(1, Math.abs(dot(rayOf(B, p), unit(plane.normal))))) * D
  );
}

/** The box of the points lifted from mirrored pairs, in |x|, y, z. */
export function pairBox(pts: V3[]): { lo: V3; hi: V3; size: number } | null {
  if (pts.length < 2) return null;
  const q = pts.map((p): V3 => [Math.abs(p[0]), p[1], p[2]]);
  const lo: V3 = [0, 1, 2].map((k) => Math.min(...q.map((p) => p[k]))) as V3;
  const hi: V3 = [0, 1, 2].map((k) => Math.max(...q.map((p) => p[k]))) as V3;
  lo[0] = 0;
  const size = Math.max(hi[0] * 2, hi[1] - lo[1], hi[2] - lo[2]);
  return size > 0 ? { lo, hi, size } : null;
}

/** How far a point lies outside a box, and on which side (+z ahead, +y up, +x outboard). */
export function outside(
  X: V3,
  box: { lo: V3; hi: V3 },
): { m: number; side: string } {
  const p: V3 = [Math.abs(X[0]), X[1], X[2]];
  const c = [
    { m: p[2] - box.hi[2], side: "ahead of" },
    { m: box.lo[2] - p[2], side: "behind" },
    { m: p[1] - box.hi[1], side: "above" },
    { m: box.lo[1] - p[1], side: "below" },
    { m: p[0] - box.hi[0], side: "outboard of" },
  ].sort((a, b) => b.m - a.m)[0];
  return c;
}

const ADVICE: Record<Sense["kind"], string> = {
  plane:
    'State a plane the view ray crosses more steeply (a level plane through a lifted point: {"point":"<name>","normal":[0,1,0]}) or a `same` rule.',
  symmetry:
    "If it is not on the centre: mark its twin and lift a pair, or use a `same` rule.",
  same: "State another axis in `same`, or mark it again.",
  line: "Use a lifted line the view ray crosses more steeply, or a `same` rule.",
  pair: "Check its twin (suggest with twin_of) or mark both again.",
};

/**
 * The checks of one state: per lifted point (that has a rule) its metres per pixel, the angle to
 * its plane and how far it lies outside the pair points' box grown by `grow`; per fitted plane its
 * span, its angle to the view and how far the points lifted on it reach. Returns the reply lines
 * (worst first) and the per-point numbers.
 */
export function liftChecks(
  B: Basis,
  points: Record<string, { at: V3; from: string }>,
  sens: Record<string, Sense>,
  planes: Record<string, PlaneInfo & { plane: Plane }>,
  limits: WarnLimits = {},
): { lines: string[]; points: PointCheck[]; limits: string } {
  const pairPts = Object.values(points)
    .filter((p) => /^pair |mirrored pair \(camera\)/.test(p.from))
    .map((p) => p.at);
  const box = pairBox(pairPts);
  const grow = limits.grow ?? 0.25;
  const perPxLimit = limits.m_per_px ?? (box ? 0.01 * box.size : 0.05);
  const grazing = limits.grazing_deg ?? 10;
  const alone = limits.alone ?? 0.1;
  const margin = box ? grow * box.size : 0;
  const checks: PointCheck[] = [];
  const out: { score: number; line: string }[] = [];
  for (const [name, s] of Object.entries(sens)) {
    const P = points[name];
    if (!P) continue;
    const perPx = perPixel(s, P.at);
    const angleDeg = s.plane ? rayPlaneDeg(B, s.marks[0], s.plane) : undefined;
    const o = box ? outside(P.at, box) : null;
    // outside the grown box and alone there (a lone wrong lift, not the tip of a part)
    let near = Infinity;
    if (o && o.m > margin)
      for (const [n, q] of Object.entries(points))
        if (n !== name)
          for (const x of [q.at, [-q.at[0], q.at[1], q.at[2]] as V3])
            near = Math.min(near, len(sub(x, P.at)));
    const far = !!o && o.m > margin && near > alone * box!.size;
    const loose = perPx > perPxLimit;
    const grazes = angleDeg !== undefined && angleDeg < grazing;
    const warn = far || loose || grazes;
    checks.push({
      name,
      perPx,
      ...(angleDeg !== undefined ? { angleDeg } : {}),
      ...(o && o.m > 0 ? { outM: o.m, side: o.side } : {}),
      warn,
    });
    if (!warn) continue;
    const parts: string[] = [];
    if (far)
      parts.push(
        `${r1(o!.m)} m ${o!.side} all pair points, ${r1(near)} m from any other point`,
      );
    if (angleDeg !== undefined)
      parts.push(
        `its ${s.kind === "symmetry" ? "centre plane" : `plane${s.planeName ? ` ${s.planeName}` : ""}`} meets the view ray at ${r1(angleDeg)} degrees`,
      );
    parts.push(
      Number.isFinite(perPx)
        ? `1 px = ${r2(perPx)} m`
        : "1 px moves it off its rule",
    );
    out.push({
      score: (far ? o!.m / (box!.size || 1) : 0) + perPx / perPxLimit,
      line: `${name}: ${parts.join("; ")}. ${ADVICE[s.kind]}`,
    });
  }
  for (const [name, p] of Object.entries(planes)) {
    const c: V3 = [0, 1, 2].map(
      (k) => p.pts.reduce((a, q) => a + q[k], 0) / p.pts.length,
    ) as V3;
    let span = 0;
    for (const a of p.pts)
      for (const b of p.pts) span = Math.max(span, len(sub(a, b)));
    // width: the largest distance from the line of the longest span
    let ia = 0;
    let ib = 0;
    for (let i = 0; i < p.pts.length; i++)
      for (let j = 0; j < p.pts.length; j++)
        if (len(sub(p.pts[i], p.pts[j])) >= span - 1e-12) {
          ia = i;
          ib = j;
        }
    const e = unit(sub(p.pts[ib], p.pts[ia]));
    let width = 0;
    for (const q of p.pts) {
      const w = sub(q, p.pts[ia]);
      const t = dot(w, e);
      width = Math.max(width, len(sub(w, [e[0] * t, e[1] * t, e[2] * t])));
    }
    const ray = unit(sub(c, B.P));
    const ang =
      Math.asin(Math.min(1, Math.abs(dot(ray, unit(p.plane.normal))))) * D;
    let reach = 0;
    const onIt: { n: string; d: number }[] = [];
    for (const [n, s] of Object.entries(sens))
      if (s.planeName === name && points[n]) {
        const d = len(sub(points[n].at, c));
        onIt.push({ n, d });
        reach = Math.max(reach, d);
      }
    const beyond = onIt
      .filter((q) => q.d > 1.5 * Math.max(span, 1e-6))
      .sort((a, b) => b.d - a.d);
    const thin = width < 0.15 * span;
    const graz = ang < grazing;
    const far = reach > 1.5 * Math.max(span, 1e-6);
    if (!(thin || graz || far)) continue;
    out.push({
      score: 10 + reach / Math.max(span, 1e-6),
      line: `plane ${name}: fitted through ${p.names.length} points that span ${r2(span)} by ${r2(width)} m${graz ? `; it meets the view ray at ${r1(ang)} degrees` : `; view ray at ${r1(ang)} degrees`}${beyond.length ? `; ${beyond.map((q) => q.n).join(", ")} ${beyond.length > 1 ? `lie ${r1(beyond[beyond.length - 1].d)} to ${r1(beyond[0].d)}` : `lies ${r1(beyond[0].d)}`} m from them` : ""}. ${thin ? "Its points lie nearly on one line, so its tilt is a guess. " : ""}State a level plane through a lifted point, or fit it through points spread over the whole part.`,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return {
    lines: out.map((x) => x.line),
    points: checks,
    limits: `limits: 1 px over ${r2(perPxLimit)} m, ${grow} x ${box ? r1(box.size) : "?"} m outside the ${pairPts.length} pair points' box, plane under ${grazing} degrees ("warn":{"m_per_px":m,"grow":f,"grazing_deg":d} to change)`,
  };
}
