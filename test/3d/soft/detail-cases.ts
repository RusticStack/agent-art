// Generated shapes for the band and recess tests and sheets: a hull with a canopy hump, the
// frame lines of the canopy (from the seam where the hump meets the hull), a faceted flank.
import type { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import type { BandSpec } from "../../../src/core3d/soft/band.ts";
import type { SoftBody } from "../../../src/core3d/soft/types.ts";

/** A hull along z (nose at +z) with a flat deck at y 0.5 and chamfered flanks. */
export function hullBody(): SoftBody {
  return buildSkin("hull", {
    sections: [
      { at: 0, w: 1.6, h: 1.0, round: 0.25 },
      { at: 4, w: 1.6, h: 1.0, round: 0.25 },
      { at: 6.5, w: 0.7, h: 0.6, round: 0.15 },
    ],
    ends: { end: { kind: "point", length: 1 } },
  } as never);
}

/** A canopy hump on the deck from z 2.2 to 4.6. */
export function canopyBody(sunk = 0): SoftBody {
  return buildSkin("canopy", {
    spine: { start: [0, 0.5 - sunk, 2.2] },
    sections: [
      { at: 0, w: 0.5, h: 0.5, round: 0.2 },
      { at: 0.7, w: 0.9, h: 0.9, round: 0.3 },
      { at: 1.7, w: 0.9, h: 0.9, round: 0.3 },
    ],
    ends: {
      start: { kind: "dome", length: 0.5 },
      end: { kind: "dome", length: 0.6 },
    },
  } as never);
}

/** The hull with the canopy, joined and faceted at 0.25 m. */
export function canopyShip(k: MeshKernel): SoftBody {
  const j = joinBodies(k, "ship", [
    { name: "hull", body: hullBody() },
    { name: "canopy", body: canopyBody() },
  ]);
  return facetBody(k, j, { size: 0.25 });
}

/** The seam line split at its sides into a front arc and a rear arc (each from its right end to its left end, or back). */
export function sillHalves(
  body: SoftBody,
  seam: string,
): { front: Vec3[]; rear: Vec3[] } {
  const pts = body.lines
    .filter((l) => l.name.startsWith(seam))
    .flatMap((l) => l.points);
  const c = pts
    .reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0])
    .map((v) => v / pts.length);
  const ang = (p: Vec3) => Math.atan2(p[0] - c[0], p[2] - c[2]);
  const H = Math.PI / 2;
  const sideOf = (a: number) =>
    pts.reduce((m, p) => (Math.abs(ang(p) - a) < Math.abs(ang(m) - a) ? p : m));
  const left = sideOf(H);
  const right = sideOf(-H);
  const front = pts
    .filter((p) => Math.abs(ang(p)) < H)
    .sort((a, b) => ang(a) - ang(b));
  const rear = pts
    .filter((p) => Math.abs(ang(p)) > H)
    .sort(
      (a, b) =>
        ((ang(a) + 2 * Math.PI) % (2 * Math.PI)) -
        ((ang(b) + 2 * Math.PI) % (2 * Math.PI)),
    );
  return {
    front: thin(
      [right, ...front.filter((p) => p !== right && p !== left), left],
      0.12,
    ),
    rear: thin(
      [left, ...rear.filter((p) => p !== right && p !== left), right],
      0.12,
    ),
  };
}
/** Points no closer than d (the ends kept). */
function thin(p: Vec3[], d: number): Vec3[] {
  const out = [p[0]];
  for (const q of p.slice(1, -1)) {
    const l = out[out.length - 1];
    if (Math.hypot(q[0] - l[0], q[1] - l[1], q[2] - l[2]) >= d) out.push(q);
  }
  out.push(p[p.length - 1]);
  return out;
}

/** The body's section by a plane, the part above the deck (y > deck) inside |x| <= half, ordered by `key`. */
export function sliceAbove(
  k: MeshKernel,
  body: SoftBody,
  normal: Vec3,
  offset: number,
  keep: (p: Vec3) => boolean,
  key: (p: Vec3) => number,
): Vec3[] {
  const loops = k.slice(body.mesh, normal, offset);
  const pts = loops.flat().filter(keep);
  pts.sort((a, b) => key(a) - key(b));
  return thin(pts, 0.02);
}

/** Five frame bands: a front and a rear sill, a ridge, a front and a rear cross; four panes between them. */
export function frameBands(
  k: MeshKernel,
  body: SoftBody,
  sill: { front: Vec3[]; rear: Vec3[] },
  opts: {
    w?: number;
    h?: number;
    deck?: number;
    zf?: number;
    zr?: number;
  } = {},
): BandSpec[] {
  const w = opts.w ?? 0.06;
  const h = opts.h ?? 0.035;
  const deck = opts.deck ?? 0.5;
  const zf = opts.zf ?? 3.75;
  const zr = opts.zr ?? 2.75;
  const halfAt = (z: number) => {
    const all = [...sill.front, ...sill.rear];
    let best = all[0];
    for (const p of all)
      if (p[0] > 0 && Math.abs(p[2] - z) < Math.abs(best[2] - z)) best = p;
    return Math.abs(best[0]);
  };
  const cross = (z: number) =>
    sliceAbove(
      k,
      body,
      [0, 0, 1],
      z,
      (p) => p[1] > deck - 1e-4 && Math.abs(p[0]) <= halfAt(z) + 0.005,
      (p) => Math.atan2(p[0], p[1] - deck + 0.05),
    );
  const top = (l: Vec3[]) =>
    l.reduce((m, p) => (Math.abs(p[0]) < Math.abs(m[0]) ? p : m));
  const mid = sliceAbove(
    k,
    body,
    [1, 0, 0],
    0,
    (p) => p[1] > deck + 0.05 && p[2] > zr + 0.05 && p[2] < zf - 0.05,
    (p) => p[2],
  );
  const ridge = [top(cross(zr)), ...mid, top(cross(zf))];
  const b = { width: w, height: h, bevel: 0.012 };
  return [
    { name: "sill_front", points: sill.front, ...b },
    { name: "sill_rear", points: sill.rear, ...b },
    { name: "front_cross", points: cross(zf), ...b },
    { name: "rear_cross", points: cross(zr), ...b },
    { name: "ridge", points: ridge, ...b },
  ];
}
