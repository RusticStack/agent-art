// Generated shapes for the fixed-topology tests and proof: a head-like ovoid with a nose, a brow
// ridge, a jaw and a closed mouth (the lips touch through a shallow pocket, so they are close in
// the air but far apart over the surface), and a capsule limb. Symmetric across X = 0.
import {
  makeMesh,
  type RegionMesh,
  type Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";

/** A latitude-longitude closed surface from rows of points (bottom pole, rings, top pole). */
function lathe(
  rings: Vec3[][],
  bottom: Vec3,
  top: Vec3,
  groupOf: (ring: number, col: number) => number,
  groups: string[],
): RegionMesh {
  const C = rings[0].length;
  const pos: number[] = [...bottom];
  for (const r of rings) for (const p of r) pos.push(...p);
  const topId = 1 + rings.length * C;
  pos.push(...top);
  const tri: number[] = [];
  const reg: number[] = [];
  const id = (r: number, c: number) => 1 + r * C + (c % C);
  // winding: counter-clockwise seen from outside, with columns running from +Z toward +X
  for (let c = 0; c < C; c++) {
    tri.push(0, id(0, c + 1), id(0, c));
    reg.push(groupOf(0, c));
  }
  for (let r = 0; r + 1 < rings.length; r++)
    for (let c = 0; c < C; c++) {
      tri.push(id(r, c), id(r, c + 1), id(r + 1, c + 1));
      tri.push(id(r, c), id(r + 1, c + 1), id(r + 1, c));
      reg.push(groupOf(r, c), groupOf(r, c));
    }
  const L = rings.length - 1;
  for (let c = 0; c < C; c++) {
    tri.push(topId, id(L, c), id(L, c + 1));
    reg.push(groupOf(L, c));
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: groups,
  });
}

export interface HeadInfo {
  mesh: RegionMesh;
  /** Named places on the generated head (metres). */
  at: {
    nose_tip: Vec3;
    brow_mid: Vec3;
    chin: Vec3;
    crown: Vec3;
    left_cheek: Vec3;
    left_jaw: Vec3;
    left_mouth_corner: Vec3;
    upper_lip: Vec3;
    lower_lip: Vec3;
    left_temple: Vec3;
  };
  /** Rows of the upper and lower lip at the front column (vertex ids). */
  upperLip: number;
  lowerLip: number;
}

/** Head-like ovoid, about 0.15 x 0.22 x 0.19 m, facing +Z, its centre 0.11 m up. */
export function headMesh(
  opts: { cols?: number; rows?: number } = {},
): HeadInfo {
  const C = opts.cols ?? 48;
  const R = opts.rows ?? 30;
  const rx = 0.075;
  const ry = 0.11;
  const rz = 0.092;
  const cy = 0.11;
  const phiM = -0.42; // mouth
  const phiN = -0.12; // nose
  const phiB = 0.12; // brow
  const g = 0.012; // half band of the lips (radians)
  const depth = 0.012; // pocket depth, metres
  const thetaM = 0.42; // mouth half-width (radians)
  const shape = (th: number, ph: number, inward = 0): Vec3 => {
    const front = Math.exp(-((th / 0.75) ** 2));
    let x = Math.cos(ph) * Math.sin(th) * rx;
    let y = Math.sin(ph) * ry;
    let z = Math.cos(ph) * Math.cos(th) * rz;
    // jaw: the lower face is narrower at the sides and the chin comes forward
    if (ph < 0) {
      const k = Math.min(1, -ph / 1.1);
      x *= 1 - 0.18 * k * k;
      z += 0.01 * k * front;
    }
    const nose =
      0.024 * Math.exp(-((th / 0.12) ** 2) - ((ph - phiN) / 0.15) ** 2);
    const brow = 0.006 * front * Math.exp(-(((ph - phiB) / 0.06) ** 2));
    const bump = nose + brow;
    x += Math.sin(th) * 0.4 * bump;
    z += bump;
    const s = 1 - inward;
    return [x * s, cy + y * s, z * s];
  };
  // latitudes: regular rows with the lip band inserted
  const lats: { ph: number; pocket: number }[] = [];
  for (let i = 1; i < R; i++) {
    const ph = -Math.PI / 2 + (Math.PI * i) / R;
    if (ph > phiM - 0.06 && ph < phiM + 0.06) continue;
    lats.push({ ph, pocket: 0 });
  }
  lats.push(
    { ph: phiM - g, pocket: 0 }, // lower lip
    { ph: phiM - g / 2, pocket: 0.6 },
    { ph: phiM, pocket: 1 },
    { ph: phiM + g / 2, pocket: 0.6 },
    { ph: phiM + g, pocket: 0 }, // upper lip
  );
  lats.sort((a, b) => a.ph - b.ph);
  const rings: Vec3[][] = lats.map(({ ph, pocket }) => {
    const ring: Vec3[] = [];
    for (let c = 0; c < C; c++) {
      const th = (2 * Math.PI * c) / C;
      const t = th > Math.PI ? th - 2 * Math.PI : th;
      const wm = Math.max(0, 1 - (t / thetaM) ** 2);
      const inward = (pocket * wm * depth) / rz;
      ring.push(shape(t, ph, inward));
    }
    return ring;
  });
  const lower = lats.findIndex((l) => l.ph === phiM - g);
  const upper = lats.findIndex((l) => l.ph === phiM + g);
  const groups = ["head:face", "head:back", "head:lips"];
  const mesh = lathe(
    rings,
    [0, cy - ry, 0],
    [0, cy + ry, 0],
    (r, c) => {
      const th = (2 * Math.PI * c) / C;
      const t = th > Math.PI ? th - 2 * Math.PI : th;
      if (r >= lower - 1 && r <= upper && Math.abs(t) < thetaM) return 2;
      return Math.abs(t) < Math.PI / 2 ? 0 : 1;
    },
    groups,
  );
  const front = (r: number) => 1 + r * C;
  return {
    mesh,
    at: {
      nose_tip: shape(0, phiN),
      brow_mid: shape(0, phiB),
      chin: shape(0, -1.05),
      crown: [0, cy + ry, 0],
      left_cheek: shape(0.75, -0.2),
      left_jaw: shape(1.1, -0.62),
      left_mouth_corner: shape(thetaM, phiM),
      upper_lip: shape(0, phiM + g),
      lower_lip: shape(0, phiM - g),
      left_temple: shape(1.15, 0.25),
    },
    upperLip: front(upper),
    lowerLip: front(lower),
  };
}

/** A capsule limb along -Y from the origin: length between the two end points, radius, rings. */
export function limbMesh(
  opts: {
    length?: number;
    radius?: number;
    cols?: number;
    rings?: number;
  } = {},
): { mesh: RegionMesh; top: Vec3; bottom: Vec3; ringRows: number[] } {
  const L = opts.length ?? 0.5;
  const r = opts.radius ?? 0.05;
  const C = opts.cols ?? 24;
  const N = opts.rings ?? 21;
  const cap = 5;
  const rows: { y: number; rad: number }[] = [];
  for (let i = 1; i < cap; i++) {
    const a = (Math.PI / 2) * (i / cap);
    rows.push({ y: -L - r * Math.cos(a) + r, rad: r * Math.sin(a) });
  }
  const ringRows: number[] = [];
  for (let i = 0; i < N; i++) {
    ringRows.push(rows.length);
    rows.push({ y: -L + r + ((L - 2 * r) * i) / (N - 1), rad: r });
  }
  for (let i = cap - 1; i >= 1; i--) {
    const a = (Math.PI / 2) * (i / cap);
    rows.push({ y: -r + r * Math.cos(a), rad: r * Math.sin(a) });
  }
  const rings: Vec3[][] = rows.map(({ y, rad }) => {
    const ring: Vec3[] = [];
    for (let c = 0; c < C; c++) {
      const th = (2 * Math.PI * c) / C;
      ring.push([Math.sin(th) * rad, y, Math.cos(th) * rad]);
    }
    return ring;
  });
  const mid = Math.floor(rows.length / 2);
  const mesh = lathe(rings, [0, -L, 0], [0, 0, 0], (ri) => (ri < mid ? 1 : 0), [
    "limb:upper",
    "limb:lower",
  ]);
  return { mesh, top: [0, 0, 0], bottom: [0, -L, 0], ringRows };
}
