// Twins from the right part. Marks carry a part name; a mark's twin candidates (the corners near
// its twin line) are ranked: those inside the mirrored region of the same part's lifted marks
// first, then the rest as "other part". Each candidate says the pair's residual and the lifted
// place it would give, and whether it is already the twin of another pair.
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import type { LiftState } from "./liftop.ts";
import { liftPair, projectB, type Px } from "./symmetry.ts";

export type TwinRanked = {
  n: number;
  at: Px;
  off_px: number;
  along_px: number;
  part: "same part" | "other part" | "part not lifted" | "part unknown";
  residual_px: number;
  /** The pair's lifted place (the marked side), metres. */
  lifted: V3 | null;
  /** The pair this candidate is already the twin of. */
  duplicates?: string;
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The marks of a part that are lifted, as their 3D points (the marked side). */
export function liftedOfPart(st: LiftState, part: string): V3[] {
  const L = st.lifted;
  const parts = st.markPart ?? {};
  if (!L) return [];
  const marks = Object.entries(st.points ?? {}).filter(
    ([n]) => parts[n] === part,
  );
  // a pair's marks as stored, or marked again a little off (within 1.5 px)
  const same = (a: Px, b: Px) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
  const out: V3[] = [];
  for (const [name, pr] of Object.entries(L.pairs ?? {}))
    if (marks.some(([, p]) => same(p, pr.left) || same(p, pr.right))) {
      const q = L.points[name];
      if (q) out.push(q.at);
    }
  for (const q of Object.values(L.points)) {
    const m = /^point (.+?)(?:, twin hidden| on a plane)$/.exec(q.from);
    if (m && parts[m[1]] === part) out.push(q.at);
  }
  return out;
}

/** Convex hull of picture points (counter-clockwise). */
function hull(pts: Px[]): Px[] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o: Px, a: Px, b: Px) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Px[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0)
      lo.pop();
    lo.push(q);
  }
  const up: Px[] = [];
  for (const q of p.slice().reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0)
      up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** Distance from a point to a convex polygon (0 inside), or to the nearest of 1 or 2 points. */
function distTo(poly: Px[], p: Px): number {
  const seg = (a: Px, b: Px) => {
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const L2 = ex * ex + ey * ey || 1;
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / L2),
    );
    return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
  };
  if (poly.length === 1)
    return Math.hypot(p[0] - poly[0][0], p[1] - poly[0][1]);
  if (poly.length === 2) return seg(poly[0], poly[1]);
  let inside = true;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0)
      inside = false;
    d = Math.min(d, seg(a, b));
  }
  return inside ? 0 : d;
}

/**
 * The mirrored region of a part: its lifted points mirrored to the other side and drawn through
 * the camera, as a convex outline, and how far round it a candidate still counts (px).
 */
export function mirroredRegion(
  B: Basis,
  pts: V3[],
): { poly: Px[]; grow: number } | null {
  const q = pts
    .map((X) => projectB(B, [-X[0], X[1], X[2]]))
    .filter((p): p is Px => p !== null);
  if (!q.length) return null;
  const poly = hull(q);
  let size = 0;
  for (const a of q)
    for (const b of q)
      size = Math.max(size, Math.hypot(a[0] - b[0], a[1] - b[1]));
  return { poly, grow: Math.max(20, 0.15 * size) };
}

/**
 * The twin candidates of a mark ranked by part: same part first, each by the residual it would
 * give; then the others. `near` are the corners near the twin line (suggest).
 */
export function rankTwins(
  st: LiftState,
  B: Basis,
  mark: string | Px,
  near: { n: number; at: Px; off_px: number; along_px: number }[],
): { ranked: TwinRanked[]; part: string | null; region: Px[] | null } {
  const at: Px | null =
    typeof mark === "string" ? (st.points?.[mark] ?? null) : mark;
  if (!at) return { ranked: [], part: null, region: null };
  const part = typeof mark === "string" ? (st.markPart?.[mark] ?? null) : null;
  const own = part ? liftedOfPart(st, part) : [];
  const region = part ? mirroredRegion(B, own) : null;
  // the part's box in metres (|x|), grown by its own size: a twin whose lifted place falls in it
  // (by half its size) is near the part even outside the mirrored picture region
  const box = own.length
    ? [0, 1, 2].map((k) => {
        const v = own.map((p) => (k === 0 ? Math.abs(p[k]) : p[k]));
        return [Math.min(...v), Math.max(...v)];
      })
    : null;
  const grow = box
    ? Math.max(0.25, 0.5 * Math.max(...box.map(([lo, hi]) => hi - lo)))
    : 0;
  const nearPart = (X: V3) =>
    !!box &&
    [Math.abs(X[0]), X[1], X[2]].every(
      (v, k) => v >= box[k][0] - grow && v <= box[k][1] + grow,
    );
  const L = st.lifted;
  const ranked: TwinRanked[] = near.map((c) => {
    const x = liftPair(B, at, c.at);
    const dup = Object.entries(L?.pairs ?? {}).find(
      ([, p]) =>
        Math.hypot(p.right[0] - c.at[0], p.right[1] - c.at[1]) < 1.5 ||
        Math.hypot(p.left[0] - c.at[0], p.left[1] - c.at[1]) < 1.5,
    );
    return {
      ...c,
      part: region
        ? distTo(region.poly, c.at) <= region.grow ||
          (!x.behind && nearPart(x.at))
          ? "same part"
          : "other part"
        : part
          ? "part not lifted"
          : "part unknown",
      residual_px: x.behind ? Infinity : r1(x.residualPx),
      lifted: x.behind ? null : (x.at.map(r3) as V3),
      ...(dup ? { duplicates: dup[0] } : {}),
    };
  });
  const rank = (t: TwinRanked) =>
    (t.part === "same part" ? 0 : t.part === "other part" ? 2 : 1) +
    (t.duplicates ? 3 : 0);
  ranked.sort((a, b) => rank(a) - rank(b) || a.residual_px - b.residual_px);
  return { ranked, part, region: region?.poly ?? null };
}

/**
 * One line when no candidate is a plausible twin, with the reason; null when one is. Plausible: not
 * of another part, not already another pair's twin, a pair residual within `maxRes` px and a lifted
 * place on the marked side (x > 0).
 */
export function noPlausibleTwin(
  ranked: TwinRanked[],
  within: number,
  maxRes = 1.5,
): string | null {
  const ok = (t: TwinRanked) =>
    t.part !== "other part" &&
    !t.duplicates &&
    t.residual_px <= maxRes &&
    !!t.lifted &&
    t.lifted[0] > 0;
  if (ranked.some(ok)) return null;
  if (!ranked.length)
    return `no plausible twin: no corner lies within ${within} px of the twin line (the twin is hidden or its corner not found); lift it with "hidden" or on a plane, or give "within" more px`;
  const why: string[] = [];
  const n = (f: (t: TwinRanked) => boolean) => ranked.filter(f).length;
  const other = n((t) => t.part === "other part");
  const dup = n((t) => !!t.duplicates);
  const far = n((t) => t.residual_px > maxRes);
  const side = n((t) => !t.lifted || t.lifted[0] <= 0);
  if (other) why.push(`${other} of another part`);
  if (dup) why.push(`${dup} already another pair's twin`);
  if (far) why.push(`${far} with a pair residual over ${maxRes} px`);
  if (side) why.push(`${side} lifting to the far side or behind the camera`);
  return `no plausible twin among ${ranked.length} candidates: ${why.join(", ")}; the twin is likely hidden (lift with "hidden" or on a plane)`;
}

/** One reply line per ranked candidate. */
export function twinLine(t: TwinRanked): string {
  return `corner ${t.n} [${t.at.join(", ")}]: ${t.part}, pair residual ${Number.isFinite(t.residual_px) ? `${t.residual_px} px` : "behind the camera"}${t.lifted ? `, lifts to [${t.lifted.join(", ")}] m` : ""}, ${t.off_px} px off the line${t.duplicates ? `; already a mark of pair ${t.duplicates}` : ""}`;
}
