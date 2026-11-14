// Generated shapes for the band and recess tests and sheets: a hull with a canopy hump, the
// frame lines of the canopy (from the seam where the hump meets the hull), a faceted flank.
import type { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import { addBands, type BandSpec } from "../../../src/core3d/soft/band.ts";
import { cutRecesses } from "../../../src/core3d/soft/recess.ts";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import { hullLines, rearSteps } from "./stepped-cases.ts";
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
  if (p.length < 2) return [...p];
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
  // where the sill crosses the plane z on the side `sign` (from its segments)
  const sillAt = (z: number, sign: number): Vec3 => {
    let best: Vec3 = [sign * 0.45, deck, z];
    let bd = Infinity;
    for (const line of [sill.front, sill.rear])
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i];
        const c = line[i + 1];
        if (sign * (a[0] + c[0]) <= 0) continue;
        if ((a[2] - z) * (c[2] - z) > 0 || a[2] === c[2]) continue;
        const t = (z - a[2]) / (c[2] - a[2]);
        const p: Vec3 = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, z];
        const d = Math.abs(p[0]);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
    return best;
  };
  const cross = (z: number) => {
    const r = sillAt(z, 1);
    const l = sillAt(z, -1);
    const mid = sliceAbove(
      k,
      body,
      [0, 0, 1],
      z,
      (p) => p[1] > deck + 0.01 && p[0] > l[0] - 0.005 && p[0] < r[0] + 0.005,
      (p) => Math.atan2(p[0], p[1] - deck + 0.05),
    );
    return [l, ...mid, r];
  };
  const top = (l: Vec3[]): Vec3 => {
    const y = Math.max(...l.map((p) => p[1]));
    return [0, y, l[0][2]];
  };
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

/** A canopy sunk into a well of the hull: the well is cut first, the hump joined into it, then framed. */
export function sunkCanopyShip(k: MeshKernel): SoftBody {
  const hull = facetBody(k, hullBody(), { size: 0.25 });
  const well = cutRecesses(k, hull, "well", {
    recesses: [
      {
        name: "well",
        points: [
          [-0.52, 0.5, 1.55],
          [0.52, 0.5, 1.55],
          [0.52, 0.5, 4.65],
          [-0.52, 0.5, 4.65],
        ],
        depth: 0.08,
        wall: 20,
        along: [0, -1, 0],
      },
    ],
  });
  const canopy = facetBody(k, canopyBody(0.08), { size: 0.25 });
  const ship = joinBodies(k, "ship", [
    { name: "hull", body: well },
    { name: "canopy", body: canopy },
  ]);
  const sill = sillHalves(ship, "ship:seam.hull.canopy");
  const deck = Math.min(...[...sill.front, ...sill.rear].map((p) => p[1]));
  const bands = frameBands(k, ship, sill, { deck });
  return addBands(k, ship, "frame", { bands, glazing: true });
}

/** An intake mouth on the hull's flank: a deep recess with leaning walls under a lip band all round. */
export function intakeShip(k: MeshKernel, body?: SoftBody): SoftBody {
  const hull = body ?? facetBody(k, hullBody(), { size: 0.25 });
  const mouth: Vec3[] = [
    [0.8, -0.05, 2.0],
    [0.8, 0.22, 2.0],
    [0.8, 0.22, 2.9],
    [0.8, -0.05, 2.9],
  ];
  const cut = cutRecesses(k, hull, "intake", {
    recesses: [{ name: "mouth", points: mouth, depth: 0.35, wall: 8 }],
  });
  const lip: Vec3[] = [
    [0.8, -0.095, 1.955],
    [0.8, 0.265, 1.955],
    [0.8, 0.265, 2.945],
    [0.8, -0.095, 2.945],
  ];
  return addBands(k, cut, "lip", {
    bands: [
      {
        name: "lip",
        points: lip,
        closed: true,
        width: 0.07,
        height: 0.05,
        bevel: 0.02,
      },
    ],
  });
}

/**
 * The proof craft: a stepped hull through lines (nose toward -z as the stepped case states it),
 * a framed canopy sunk into a well on the spine, intake mouths under lip bands on both flanks,
 * and mirrored wing plates with an edge per side, a slot and a rail.
 */
export function proofCraft(k: MeshKernel): SoftBody {
  const hull0 = facetBody(
    k,
    buildSkin("hull", {
      sections: [],
      through: ["spine", "chine"],
      lines: hullLines,
      under: 0.6,
      steps: rearSteps,
    } as never),
    { size: 0.4 },
  );
  const well = cutRecesses(k, hull0, "well", {
    recesses: [
      {
        name: "well",
        points: [
          [-0.42, 1.2, 2.05],
          [0.42, 1.2, 2.05],
          [0.42, 1.2, 4.85],
          [-0.42, 1.2, 4.85],
        ],
        depth: 0.05,
        wall: 15,
        along: [0, -1, 0],
      },
    ],
  });
  const fr = well.mesh.regions.findIndex((r) => r.name === "well:well.floor");
  let floorY = Infinity;
  for (let t = 0; t < well.mesh.region.length; t++)
    if (well.mesh.region[t] === fr)
      for (let q = 0; q < 3; q++)
        floorY = Math.min(
          floorY,
          well.mesh.positions[well.mesh.triangles[t * 3 + q] * 3 + 1],
        );
  const canopy = facetBody(
    k,
    buildSkin("canopy", {
      spine: { start: [0, floorY + 0.1, 2.6] },
      sections: [
        { at: 0, w: 0.45, h: 0.6, round: 0.15 },
        { at: 0.6, w: 0.7, h: 0.8, round: 0.25 },
        { at: 1.6, w: 0.7, h: 0.8, round: 0.25 },
      ],
      ends: {
        start: { kind: "dome", length: 0.45 },
        end: { kind: "dome", length: 0.6 },
      },
    } as never),
    { size: 0.2 },
  );
  const ship = joinBodies(k, "ship", [
    { name: "hull", body: well },
    { name: "canopy", body: canopy },
  ]);
  const sill = sillHalves(ship, "ship:seam.hull.canopy");
  const deck = Math.min(...[...sill.front, ...sill.rear].map((p) => p[1]));
  const framed = addBands(k, ship, "frame", {
    bands: frameBands(k, ship, sill, {
      deck,
      zf: 3.1,
      zr: 4.0,
      w: 0.05,
      h: 0.03,
    }),
    glazing: true,
  });
  // intake mouths on both flanks, under the chine
  const mouth = (s: number): Vec3[] => [
    [s * 0.7, 0.5, 5.8],
    [s * 0.7, 0.5, 6.7],
    [s * 0.66, 0.95, 6.7],
    [s * 0.66, 0.95, 5.8],
  ];
  const lip = (s: number): Vec3[] => [
    [s * 0.71, 0.44, 5.74],
    [s * 0.71, 0.44, 6.76],
    [s * 0.65, 1.01, 6.76],
    [s * 0.65, 1.01, 5.74],
  ];
  const cut = cutRecesses(k, framed, "intake", {
    recesses: [
      { name: "left", points: mouth(1), depth: 0.3, wall: 8 },
      { name: "right", points: mouth(-1), depth: 0.3, wall: 8 },
    ],
  });
  const lips = addBands(k, cut, "lip", {
    bands: [
      {
        name: "left",
        points: lip(1),
        closed: true,
        width: 0.05,
        height: 0.035,
        step: 0.08,
      },
      {
        name: "right",
        points: lip(-1),
        closed: true,
        width: 0.05,
        height: 0.035,
        step: 0.08,
      },
    ],
  });
  // the wing: thin edge toward the nose (side 4 here), square root, chamfered tip
  const plate = buildPlate("wing", {
    outline: [
      [0.85, 0.45, 5.4],
      [3.4, 0.45, 5.0],
      [3.4, 0.45, 4.3],
      [0.85, 0.45, 2.6],
    ],
    thickness: { root: 0.14, tip: 0.07 },
    edge: [
      { side: 3, taper: 0.3 },
      { side: "root", square: true },
      { side: "tip", chamfer: 0.025 },
      { side: 1, taper: 0.08, thickness: 0.03 },
    ],
  });
  const slotted = cutRecesses(k, plate, "wingcut", {
    recesses: [
      {
        name: "slot",
        slot: {
          from: [1.6, 0.6, 4.6],
          to: [2.9, 0.6, 4.55],
          width: 0.08,
          round: true,
        },
        depth: 0.03,
      },
    ],
  });
  const railed = addBands(k, slotted, "wingrail", {
    bands: [
      {
        name: "rail",
        points: [
          [1.4, 0.6, 3.6],
          [3.2, 0.6, 4.55],
        ],
        width: 0.05,
        height: 0.03,
        bevel: 0.01,
      },
    ],
  });
  return joinBodies(k, "craft", [
    { name: "body", body: lips },
    { name: "wing", body: railed, mirror: true },
  ]);
}
