// A lip where two rails bodies meet (soft/rails.ts, `lip` on a share): the shared face between the
// two shared rails is cut, at each station, into a rounded lip and a recess under it. Seen across
// the body: from the upper shared rail the surface rounds over a nose standing `overhang` out of the
// side (toward the other body), comes back under it, goes `recess` into the body and back out to the
// side, then on to the lower shared rail. The same rails are added to both bodies (same vertices),
// so inside the shared stretch the lip is hidden with the shared face; at the stretch's ends it is
// the edge both bodies end on, and past each end it runs on along the sharer's own side, shrinking
// over `length` back into the side. Where it has shrunk the points lie spread along the side (never
// one point), so its cells stay quads. The same profile is the end of a repaired run-out.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";
import { widthAt, type WidthAlong } from "./rails-round.ts";

/** `lip` on a share: a rounded lip standing out over a recess, at the stretch's ends and past them. */
export interface ShareLip {
  /** How far the lip's nose stands out of the side (metres; a list `[{ z, width }]` along the body). */
  overhang: WidthAlong;
  /** The nose's radius (half the lip's thickness), metres. */
  radius: WidthAlong;
  /** How deep the recess under the lip goes into the body, metres. */
  recess: WidthAlong;
  /** Panels round the nose (1 to 6, default 3). */
  facets?: number;
  /** Past each end of the stretch the lip shrinks into the side over this length (default 0.4 m). */
  length?: number;
  /** Which ends carry it (default both). */
  at?: "front" | "rear" | "both";
  /** The recess's material (default the body's). */
  material?: string;
  /**
   * true: a station added on the host just past each lip end, so its side returns from the lip's
   * profile to flat in one short row (default false: the host's stations as stated).
   */
  host_station?: boolean;
}

export const lipFacets = (n: number | undefined) =>
  Math.max(1, Math.min(6, Math.round(n ?? 3)));

/** How much of the side's length the whole lip may take (the rest stays plain side). */
export const LIP_ROOM = 0.8;

/** The lip's parts along the side: `facets` nose points, then 3 recess points. */
export const lipCount = (facets: number) => facets + 3;

/** Names of the lip's rails on one body. */
export const lipNames = (prefix: string, facets: number) =>
  Array.from({ length: lipCount(facets) }, (_, k) => `${prefix}_${k + 1}`);

/** The lip's size at a z: radius clamped to the side's room (and whether it was). */
export function lipSize(
  lip: ShareLip,
  z: number,
  side: number,
): { r: number; o: number; d: number; clamped: boolean } {
  let r = widthAt(lip.radius, z);
  const want = 4 * r;
  let clamped = false;
  if (want > LIP_ROOM * side) ((r = (LIP_ROOM * side) / 4), (clamped = true));
  return { r, o: widthAt(lip.overhang, z), d: widthAt(lip.recess, z), clamped };
}

/**
 * The lip's points between `U` (upper shared rail) and `L` (lower) at one station, from U toward L:
 * `facets` points round the nose (the last back on the side under it), then the recess's roof,
 * floor and the point where it comes back to the side. `n` is the side's normal toward the other
 * body (x, y); `s` scales the lip out of the side (0: every point on the side, spread along it).
 */
export function lipPoints(
  U: Vec3,
  L: Vec3,
  n: [number, number],
  size: { r: number; o: number; d: number },
  facets: number,
  s: number,
): Vec3[] {
  const ex = L[0] - U[0];
  const ey = L[1] - U[1];
  const l = Math.hypot(ex, ey) || 1;
  const e: [number, number] = [ex / l, ey / l];
  const { r, o, d } = size;
  const at: [number, number][] = [];
  for (let k = 1; k <= facets; k++) {
    const th = (Math.PI * k) / facets;
    at.push([r * (1 - Math.cos(th)), k === facets ? 0 : o * Math.sin(th)]);
  }
  at.push([2.1 * r, -d], [3.5 * r, -d], [4 * r, 0]);
  return at.map(([a, out]) => [
    U[0] + e[0] * a + n[0] * out * s,
    U[1] + e[1] * a + n[1] * out * s,
    U[2],
  ]);
}

/** The side's normal at U-L pointing away from `inside` (a point inside the body), in x, y. */
export function sideNormal(U: Vec3, L: Vec3, inside: Vec3): [number, number] {
  const ex = L[0] - U[0];
  const ey = L[1] - U[1];
  const l = Math.hypot(ex, ey) || 1;
  let n: [number, number] = [-ey / l, ex / l];
  const mx = (U[0] + L[0]) / 2 - inside[0];
  const my = (U[1] + L[1]) / 2 - inside[1];
  if (n[0] * mx + n[1] * my < 0) n = [-n[0], -n[1]];
  return n;
}

/** A smooth fade from 1 at t 0 to 0 at t 1 (clamped). */
export const fade = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return 1 - x * x * (3 - 2 * x);
};

/** Where the lip stands at its full size, as a share of `length` past the stretch's end. */
export const LIP_PEAK = 0.25;

/** The lip's size past an end (t: share of `length`): 0 at the end, 1 at the peak, 0 at t 1. */
export const lipBump = (t: number) =>
  t <= 0 || t >= 1
    ? 0
    : t < LIP_PEAK
      ? 1 - fade(t / LIP_PEAK)
      : fade((t - LIP_PEAK) / (1 - LIP_PEAK));

/** The sharer's stations a lip adds past an end at `end` (`dir` +1 front, -1 rear). */
export const lipStations = (end: number, dir: 1 | -1, length: number) =>
  [0.1, LIP_PEAK, 0.5, 0.75, 1].map(
    (k) => Math.round((end + dir * k * length) * 1e6) / 1e6,
  );
