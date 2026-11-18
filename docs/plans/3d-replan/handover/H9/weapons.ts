// H9 proof weapons (development time): H8's carbine with a real-size hand guard (48 mm across the
// side rails, 40 mm across the octagon's flats) and its grip parts stated (`frames.parts`), and
// H8's pistol. H8's description follows.
//
// H8 proof weapons (development time): a carbine and a pistol made of real shapes rather than
// boxes. Side profiles (z along the bore, y up) are extruded across their width with a chamfer on
// both faces; tubes are prisms. Carbine: upper receiver with an ejection port and its cover, lower
// receiver with the magazine well, top rail with teeth, octagonal hand guard with its own rail,
// barrel, gas block, muzzle device with ports, folding sights, buffer tube, stock with a butt
// plate, angled pistol grip with finger bumps, trigger guard, trigger, curved magazine, side
// charging handle. Pistol: slide with serrations and sights, frame with a dust cover, grip with a
// beavertail, guard, trigger, magazine with a base plate. Weapon space: +Z toward the muzzle, +Y up,
// +X the weapon's left side; metres. Each part carries a colour per triangle.
import {
  cylinderMesh,
  joinMeshes,
} from "../../../../../src/core3d/rig/grip.ts";
import type { TriMesh } from "../../../../../src/core3d/rig/geom.ts";
import type { FpGun } from "../../../../../src/core3d/rig/fparms.ts";
import type { GripPart } from "../../../../../src/core3d/rig/grasp.ts";
import { norm } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

type P2 = [number, number];
export type Coloured = TriMesh & { colour: V3[] };

/** Ear clipping of a simple polygon (counter-clockwise or not); triangles as index triples. */
function earClip(poly: P2[]): number[] {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i],
      b = poly[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area > 0;
  const idx = [...Array(n).keys()];
  const out: number[] = [];
  const crossZ = (a: P2, b: P2, c: P2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: P2, a: P2, b: P2, c: P2) => {
    const d1 = crossZ(a, b, p),
      d2 = crossZ(b, c, p),
      d3 = crossZ(c, a, p);
    return ccw ? d1 > 0 && d2 > 0 && d3 > 0 : d1 < 0 && d2 < 0 && d3 < 0;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length],
        i1 = idx[k],
        i2 = idx[(k + 1) % idx.length];
      const a = poly[i0],
        b = poly[i1],
        c = poly[i2];
      const cz = crossZ(a, b, c);
      if (ccw ? cz <= 1e-12 : cz >= -1e-12) continue;
      let ok = true;
      for (const j of idx)
        if (j !== i0 && j !== i1 && j !== i2 && inside(poly[j], a, b, c))
          ok = false;
      if (!ok) continue;
      out.push(i0, i1, i2);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** A side profile (z, y) extruded from x = cx - w/2 to cx + w/2, the faces inset by a chamfer. */
export function extrude(
  profile: P2[],
  w: number,
  colour: V3,
  opts: { cx?: number; chamfer?: number } = {},
): Coloured {
  const cx = opts.cx ?? 0;
  const ch = Math.min(opts.chamfer ?? 0.0015, w * 0.3);
  const n = profile.length;
  // the inset profile: each point moved toward the polygon's inside along its corner bisector
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = profile[i],
      b = profile[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const s = area > 0 ? 1 : -1;
  const inset: P2[] = profile.map((p, i) => {
    const a = profile[(i + n - 1) % n],
      b = profile[(i + 1) % n];
    const e1 = norm([p[0] - a[0], p[1] - a[1], 0]),
      e2 = norm([b[0] - p[0], b[1] - p[1], 0]);
    const n1: P2 = [-e1[1] * s, e1[0] * s],
      n2: P2 = [-e2[1] * s, e2[0] * s];
    const m = norm([n1[0] + n2[0], n1[1] + n2[1], 0]);
    const k = Math.min(3, 1 / Math.max(0.3, m[0] * n1[0] + m[1] * n1[1]));
    return [p[0] + m[0] * ch * k, p[1] + m[1] * ch * k];
  });
  const P: number[] = [];
  const T: number[] = [];
  const ring = (pr: P2[], x: number) => {
    const o = P.length / 3;
    for (const p of pr) P.push(x, p[1], p[0]);
    return o;
  };
  const r0 = ring(inset, cx - w / 2),
    r1 = ring(profile, cx - w / 2 + ch),
    r2 = ring(profile, cx + w / 2 - ch),
    r3 = ring(inset, cx + w / 2);
  const tri = earClip(inset);
  // caps: x- facing -X, x+ facing +X; the order flips with the profile's winding
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]];
    if (s > 0) {
      T.push(r0 + a, r0 + b, r0 + c);
      T.push(r3 + a, r3 + c, r3 + b);
    } else {
      T.push(r0 + a, r0 + c, r0 + b);
      T.push(r3 + a, r3 + b, r3 + c);
    }
  }
  const band = (ra: number, rb: number) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (s > 0) T.push(ra + i, rb + i, rb + j, ra + i, rb + j, ra + j);
      else T.push(ra + i, rb + j, rb + i, ra + i, ra + j, rb + j);
    }
  };
  band(r0, r1);
  band(r1, r2);
  band(r2, r3);
  const m = { positions: Float64Array.from(P), triangles: Uint32Array.from(T) };
  return { ...m, colour: Array(T.length / 3).fill(colour) };
}

const coloured = (m: TriMesh, c: V3): Coloured => ({
  ...m,
  colour: Array(m.triangles.length / 3).fill(c),
});

/** A prism along z: n sides of radius r round (x, y), from z0 to z1. */
const tube = (
  x: number,
  y: number,
  z0: number,
  z1: number,
  r: number,
  n: number,
  c: V3,
): Coloured =>
  coloured(cylinderMesh([x, y, (z0 + z1) / 2], [0, 0, 1], r, z1 - z0, n), c);

/** A box (centre, size) as a coloured mesh with a small chamfer. */
const block = (c: V3, sz: V3, col: V3): Coloured =>
  extrude(
    [
      [c[2] - sz[2] / 2, c[1] - sz[1] / 2],
      [c[2] + sz[2] / 2, c[1] - sz[1] / 2],
      [c[2] + sz[2] / 2, c[1] + sz[1] / 2],
      [c[2] - sz[2] / 2, c[1] + sz[1] / 2],
    ],
    sz[0],
    col,
    { cx: c[0], chamfer: Math.min(sz[0], sz[1], sz[2]) * 0.15 },
  );

export function join(parts: Coloured[]): Coloured {
  const m = joinMeshes(parts);
  return { ...m, colour: parts.flatMap((p) => p.colour) };
}

/** An arc of points from a to b bulging by `bulge` (perpendicular, metres). */
function arc(a: P2, b: P2, bulge: number, n: number): P2[] {
  const out: P2[] = [];
  const d: P2 = [b[0] - a[0], b[1] - a[1]];
  const L = Math.hypot(d[0], d[1]);
  const nn: P2 = [-d[1] / L, d[0] / L];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const h = 4 * bulge * t * (1 - t);
    out.push([a[0] + d[0] * t + nn[0] * h, a[1] + d[1] * t + nn[1] * h]);
  }
  return out;
}

const C = {
  receiver: [0.2, 0.205, 0.215] as V3,
  lower: [0.17, 0.175, 0.18] as V3,
  guard: [0.25, 0.25, 0.23] as V3,
  rail: [0.13, 0.135, 0.14] as V3,
  steel: [0.3, 0.3, 0.31] as V3,
  polymer: [0.12, 0.12, 0.115] as V3,
  port: [0.42, 0.4, 0.36] as V3,
  mag: [0.15, 0.15, 0.14] as V3,
  handle: [0.36, 0.37, 0.38] as V3,
};

export function carbine(): FpGun & {
  colours: { body: V3[]; magazine: V3[]; bolt: V3[] };
  tris: number;
} {
  const by = 0.03; // the bore's height
  const parts: Coloured[] = [];
  // upper receiver: a long profile with a raised front and a chamfered rear
  parts.push(
    extrude(
      [
        [-0.095, 0.0],
        [0.19, 0.0],
        [0.19, 0.056],
        [-0.08, 0.056],
        [-0.095, 0.045],
      ],
      0.05,
      C.receiver,
      { chamfer: 0.004 },
    ),
  );
  // ejection port cover (right side) and the forward assist bump
  parts.push(block([-0.0265, 0.03, 0.075], [0.004, 0.026, 0.085], C.port));
  parts.push(tube(-0.024, 0.04, -0.03, 0.0, 0.009, 8, C.receiver));
  // lower receiver with the magazine well and its flared mouth
  parts.push(
    extrude(
      [
        [-0.085, -0.035],
        [-0.03, -0.035],
        [0.0, -0.03],
        [0.07, -0.03],
        [0.072, -0.072],
        [0.165, -0.074],
        [0.168, -0.03],
        [0.19, -0.022],
        [0.19, 0.0],
        [-0.085, 0.0],
      ],
      0.046,
      C.lower,
      { chamfer: 0.003 },
    ),
  );
  // magazine release and bolt catch (left side)
  parts.push(block([0.025, -0.02, 0.06], [0.006, 0.012, 0.012], C.steel));
  parts.push(block([0.025, -0.012, 0.0], [0.004, 0.022, 0.01], C.steel));
  // top rail with teeth over receiver and hand guard
  parts.push(block([0, 0.062, 0.18], [0.022, 0.012, 0.54], C.rail));
  for (let k = 0; k < 26; k++)
    parts.push(
      block([0, 0.07, -0.08 + k * 0.02], [0.024, 0.005, 0.01], C.rail),
    );
  // hand guard: an octagon with flat side rails
  // (real size: octagon of 22 mm vertex radius, side and bottom rails 2.5 mm proud, a mount block
  // joining its top to the top rail)
  parts.push(tube(0, by, 0.19, 0.45, 0.022, 8, C.guard));
  parts.push(block([0.0215, by, 0.33], [0.005, 0.014, 0.2], C.rail));
  parts.push(block([-0.0215, by, 0.33], [0.005, 0.014, 0.2], C.rail));
  parts.push(block([0, by - 0.0215, 0.33], [0.014, 0.005, 0.2], C.rail));
  parts.push(block([0, 0.054, 0.32], [0.02, 0.006, 0.26], C.guard));
  // barrel, gas block, muzzle device with ports
  parts.push(tube(0, by, 0.45, 0.61, 0.0095, 10, C.steel));
  parts.push(block([0, by + 0.004, 0.465], [0.026, 0.03, 0.022], C.steel));
  parts.push(tube(0, by, 0.6, 0.665, 0.0145, 10, C.polymer));
  for (const x of [-0.012, 0.012])
    parts.push(block([x, by + 0.004, 0.635], [0.006, 0.008, 0.03], C.steel));
  // sights: rear aperture tower with two ears, front post on a tapered tower
  parts.push(
    extrude(
      [
        [-0.085, 0.068],
        [-0.055, 0.068],
        [-0.06, 0.08],
        [-0.08, 0.08],
      ],
      0.026,
      C.polymer,
      { chamfer: 0.002 },
    ),
  );
  for (const x of [-0.0085, 0.0085])
    parts.push(block([x, 0.088, -0.07], [0.007, 0.018, 0.012], C.polymer));
  parts.push(
    extrude(
      [
        [0.415, 0.068],
        [0.445, 0.068],
        [0.437, 0.08],
        [0.423, 0.08],
      ],
      0.024,
      C.polymer,
      { chamfer: 0.002 },
    ),
  );
  parts.push(block([0, 0.087, 0.43], [0.004, 0.016, 0.006], C.steel));
  // buffer tube, stock with a cheek line and a butt plate
  parts.push(tube(0, by, -0.3, -0.09, 0.016, 10, C.lower));
  parts.push(
    extrude(
      [
        [-0.33, -0.085],
        [-0.33, 0.06],
        [-0.17, 0.06],
        [-0.165, 0.046],
        [-0.25, 0.04],
        [-0.27, 0.005],
        [-0.23, -0.015],
        [-0.26, -0.04],
        [-0.31, -0.085],
      ],
      0.042,
      C.polymer,
      { chamfer: 0.005 },
    ),
  );
  parts.push(block([0, -0.012, -0.336], [0.046, 0.15, 0.012], C.mag));
  // pistol grip: an angled profile with finger bumps on the front and a palm swell
  const gTop = -0.03;
  const grip: P2[] = [
    [-0.04, gTop],
    [0.012, gTop],
    [0.002, -0.06],
    [0.008, -0.07],
    [-0.006, -0.083],
    [0.0, -0.093],
    [-0.012, -0.108],
    [-0.016, -0.135],
    [-0.065, -0.135],
    [-0.072, -0.12],
    [-0.06, -0.08],
    [-0.05, -0.05],
  ];
  parts.push(extrude(grip, 0.032, C.polymer, { chamfer: 0.006 }));
  // trigger guard: a bottom bar and a front bar (H8's U profile filled its own opening; here the
  // opening is open, so a trigger finger can enter it), and a curved trigger
  parts.push(block([0, -0.063, 0.0435], [0.012, 0.006, 0.063], C.lower));
  parts.push(block([0, -0.0465, 0.0705], [0.012, 0.033, 0.009], C.lower));
  parts.push(
    extrude(
      [
        ...arc([0.027, -0.03], [0.032, -0.056], 0.006, 4),
        [0.027, -0.056],
        ...arc([0.022, -0.054], [0.022, -0.03], -0.004, 3),
      ],
      0.006,
      C.steel,
      { chamfer: 0.001 },
    ),
  );
  const body = join(parts);
  // curved magazine
  const front = arc([0.158, -0.03], [0.215, -0.235], -0.018, 8);
  const back = arc([0.137, -0.235], [0.078, -0.03], 0.016, 8);
  const magazine = join([
    extrude([...front, ...back], 0.024, C.mag, { chamfer: 0.003 }),
    block([0, -0.24, 0.175], [0.03, 0.012, 0.085], C.polymer),
  ]);
  // the side charging handle (left side, at the front of the receiver), with its slot
  const bolt = join([
    block([0.033, 0.036, 0.15], [0.018, 0.012, 0.022], C.handle),
    block([0.03, 0.036, 0.148], [0.012, 0.006, 0.01], C.handle),
  ]);
  const gAxis = norm([0, 1, 0.3]);
  const tris =
    (body.triangles.length +
      magazine.triangles.length +
      bolt.triangles.length) /
    3;
  return {
    name: "carbine",
    body,
    magazine,
    bolt,
    colours: {
      body: body.colour,
      magazine: magazine.colour,
      bolt: bolt.colour,
    },
    tris,
    frames: {
      grip: { at: [0, -0.085, -0.035], axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.05, 0.029],
      fore: { at: [0, by, 0.22], axis: [0, 0, 1] },
      butt: [0, -0.012, -0.342],
      sight: { rear: [0, 0.092, -0.07], front: [0, 0.092, 0.43] },
      magazine: { at: [0, -0.04, 0.12], out: norm([0, -1, 0.25]) },
      bolt: { at: [0.033, 0.036, 0.15], pull: [0, 0, -0.075] },
      muzzle: [0, by, 0.665],
      rear: [0, 0.03, -0.095],
      index: { from: [-0.023, -0.02, 0.0], to: [-0.023, -0.02, 0.07] },
      parts: [handguard, carbineGrip, carbineMagazine, chargingHandle],
    },
  };
}

/** The hand guard as a grip part: centre line on the bore, usable from 193 to 410 mm (the front sight tower is past it), top plane at the top rail's teeth (42.5 mm over the bore). */
const handguard: GripPart = {
  name: "handguard",
  frame: { at: [0, 0.03, 0.2], axis: [0, 0, 1], up: [0, 1, 0] },
  span: [-0.007, 0.21],
  top: 0.0425,
  keepOut: [{ min: [-0.016, -0.25, 0.07], max: [0.016, -0.025, 0.222] }],
  grip: { contact: [15, 45], spin: [15, 50], thumb: "side" },
};

/**
 * A pistol grip's section in (side, up) with up toward the front strap: half width w, from the back
 * strap at -back to the front strap at front, corners chamfered by c (counter-clockwise).
 */
const gripSection = (
  w: number,
  back: number,
  front: number,
  c: number,
): P2[] => [
  [-w, -back + c],
  [-w + c, -back],
  [w - c, -back],
  [w, -back + c],
  [w, front - c],
  [w - c, front],
  [-w + c, front],
  [-w, front - c],
];

/**
 * The carbine's pistol grip as a grip part: centre line up the grip (leaning back 17 degrees), section
 * up toward the front strap, 32 x 56 mm; usable from its bottom to the index knuckle's seat at trigger height (the web at the top of the back strap). The palm on the firing side, middle, ring and little round the front strap, the thumb
 * opposed; nothing enters the trigger guard; the middle base phalanx lies under it.
 */
const gAxisC = norm([0, 1, 0.3]);
const carbineGrip: GripPart = {
  name: "pistol_grip",
  frame: { at: [0, -0.085, -0.035], axis: gAxisC, up: [0, 0, 1] },
  span: [-0.045, 0.031],
  section: gripSection(0.016, 0.026, 0.03, 0.006),
  keepOut: [{ min: [-0.03, -0.068, 0.004], max: [0.03, -0.03, 0.076] }],
  triggerGuard: { min: [-0.006, -0.066, 0.005], max: [0.006, -0.03, 0.075] },
  top: 0.2,
  grip: {
    contact: [40, 80],
    spin: [5, 20],
    thumb: "opposed",
    wrap: "up",
    fingers: [1, 2, 3],
    seat: "web",
  },
};

/**
 * The carbine's magazine as a grip part (its own mesh, at rest in the well): the exposed body below
 * the well, section up toward its front; the support hand from its side, fingers round the front,
 * thumb opposed on the back.
 */
const carbineMagazine: GripPart = {
  name: "magazine",
  frame: { at: [0, -0.13, 0.15], axis: norm([0, -1, 0.28]), up: [0, 0, 1] },
  span: [-0.03, 0.06],
  grip: { contact: [70, 110], spin: [-10, 10], thumb: "opposed", wrap: "up" },
};

/**
 * The side charging handle as a grip part: its axis out of the receiver's left side, section up toward
 * the muzzle; the palm behind it, index and middle hooked round its front to pull it back.
 */
const chargingHandle: GripPart = {
  name: "bolt",
  frame: { at: [0.033, 0.036, 0.15], axis: [1, 0, 0], up: [0, 0, 1] },
  span: [-0.009, 0.009],
  top: 0.2,
  grip: {
    contact: [-20, 20],
    spin: [-15, 15],
    thumb: "opposed",
    wrap: "up",
    fingers: [0, 1],
  },
};

/** The pistol's grip (its frame below the slide) as a grip part: 30 x 45 mm, leaning back 12 degrees. */
const pistolGrip: GripPart = {
  name: "pistol_frame",
  frame: { at: [0, -0.075, -0.022], axis: norm([0, 1, 0.22]), up: [0, 0, 1] },
  span: [-0.05, 0.04],
  section: gripSection(0.015, 0.0225, 0.023, 0.004),
  keepOut: [{ min: [-0.03, -0.056, 0.004], max: [0.03, -0.022, 0.061] }],
  triggerGuard: { min: [-0.0055, -0.054, 0.0], max: [0.0055, -0.022, 0.06] },
  top: 0.2,
  grip: {
    contact: [40, 80],
    spin: [5, 20],
    thumb: "opposed",
    wrap: "up",
    fingers: [1, 2, 3],
    seat: "web",
  },
  // the support hand over the firing hand: palm on the far side, fingers round the front over the
  // firing fingers, thumb forward along the frame
  second: { contact: [70, 120], spin: [-10, 15], thumb: "opposed", wrap: "up" },
};

export function pistol(): FpGun & {
  colours: { body: V3[]; magazine: V3[]; bolt: V3[] };
  tris: number;
} {
  const parts: Coloured[] = [];
  // frame with a dust cover and a beavertail grip, angled
  parts.push(
    extrude(
      [
        [-0.03, 0.0],
        [0.165, 0.0],
        [0.165, -0.02],
        [0.06, -0.022],
        [0.05, -0.028],
        [0.0, -0.028],
        [-0.004, -0.04],
        [0.006, -0.058],
        [0.0, -0.07],
        [0.004, -0.082],
        [-0.004, -0.13],
        [-0.05, -0.13],
        [-0.04, -0.06],
        [-0.032, -0.02],
        [-0.045, -0.005],
      ],
      0.03,
      C.polymer,
      { chamfer: 0.004 },
    ),
  );
  // trigger guard and trigger
  parts.push(
    extrude(
      [
        [0.0, -0.022],
        [0.06, -0.022],
        [0.06, -0.05],
        [0.05, -0.054],
        [0.004, -0.054],
        [0.004, -0.048],
        [0.048, -0.048],
        [0.054, -0.045],
        [0.054, -0.024],
      ].reverse() as P2[],
      0.011,
      C.polymer,
      { chamfer: 0.002 },
    ),
  );
  parts.push(
    extrude(
      [
        ...arc([0.03, -0.022], [0.034, -0.042], 0.005, 4),
        [0.028, -0.042],
        ...arc([0.024, -0.04], [0.025, -0.022], -0.003, 3),
      ],
      0.006,
      C.steel,
      { chamfer: 0.001 },
    ),
  );
  const body = join(parts);
  const magazine = join([
    extrude(
      [
        [-0.044, -0.128],
        [-0.002, -0.128],
        [0.002, -0.14],
        [-0.05, -0.14],
      ],
      0.032,
      C.mag,
      { chamfer: 0.003 },
    ),
    extrude(
      [
        [-0.04, -0.03],
        [-0.008, -0.03],
        [-0.006, -0.128],
        [-0.042, -0.128],
      ],
      0.022,
      C.mag,
      { chamfer: 0.002 },
    ),
  ]);
  // the slide: a long block with a chamfered top, serrations at the rear, sights
  const slide: Coloured[] = [
    extrude(
      [
        [-0.035, 0.0],
        [0.17, 0.0],
        [0.17, 0.026],
        [0.16, 0.032],
        [-0.028, 0.032],
        [-0.035, 0.024],
      ],
      0.027,
      C.receiver,
      { chamfer: 0.004 },
    ),
    block([-0.012, 0.039, -0.02], [0.02, 0.012, 0.01], C.steel),
    block([0.0, 0.039, 0.155], [0.004, 0.01, 0.006], C.steel),
    tube(0, 0.015, 0.17, 0.175, 0.006, 8, C.steel),
  ];
  for (let k = 0; k < 6; k++)
    for (const x of [-0.0138, 0.0138])
      slide.push(
        block([x, 0.017, -0.026 + k * 0.006], [0.002, 0.02, 0.0025], C.steel),
      );
  const bolt = join(slide);
  const gAxis = norm([0, 1, 0.22]);
  const tris =
    (body.triangles.length +
      magazine.triangles.length +
      bolt.triangles.length) /
    3;
  return {
    name: "pistol",
    body,
    magazine,
    bolt,
    colours: {
      body: body.colour,
      magazine: magazine.colour,
      bolt: bolt.colour,
    },
    tris,
    frames: {
      grip: { at: [0, -0.075, -0.022], axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.034, 0.03],
      sight: { rear: [0, 0.045, -0.02], front: [0, 0.045, 0.155] },
      magazine: { at: [0, -0.03, -0.022], out: norm([0, -1, -0.22]) },
      bolt: { at: [0, 0.016, -0.03], pull: [0, 0, -0.045] },
      muzzle: [0, 0.015, 0.175],
      rear: [0, 0.016, -0.035],
      index: { from: [-0.015, -0.012, 0.0], to: [-0.015, -0.012, 0.06] },
      parts: [pistolGrip],
    },
  };
}
