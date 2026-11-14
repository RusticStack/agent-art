// A faceted hull for line and facet tests: a mirrored polygon section ruled from a wide rear to a
// narrower front, flat ends; its chines are the section's corners. Rendered flat shaded through a
// camera (one grey per flat facet), optionally with low contrast and a noise texture.
import type { FitMesh } from "../../../src/core3d/ref/camera.ts";
import {
  groupRenderBasis,
  type Basis,
} from "../../../src/core3d/ref/campairs.ts";
import { noise } from "./craft.ts";

type V3 = [number, number, number];
type P2 = [number, number];

/** The default section's left half from the top centre round to the keel (x >= 0). */
export const SECTION: P2[] = [
  [0, 0.5],
  [0.35, 0.45], // crown chine
  [0.6, 0.3], // upper chine
  [0.75, -0.05], // lower chine
  [0.4, -0.4], // keel chine
  [0, -0.45],
];

/**
 * The hull: `section` (left half, mirrored) at z = -3 (scale 1) and z = 3 (scale `front`).
 * `move` shifts one corner of the left half (index) by [dx, dy]; `drop` removes one corner.
 */
export function hullMesh(
  o: {
    section?: P2[];
    front?: number;
    move?: { corner: number; by: P2 };
    drop?: number;
  } = {},
): FitMesh & { ring: V3[][] } {
  let half = (o.section ?? SECTION).map((p) => [p[0], p[1]] as P2);
  if (o.move)
    half[o.move.corner] = [
      half[o.move.corner][0] + o.move.by[0],
      half[o.move.corner][1] + o.move.by[1],
    ];
  if (o.drop !== undefined) half = half.filter((_, i) => i !== o.drop);
  // full ring, counter-clockwise seen from +z: right half mirrored, then the left half
  const left = half.filter((p) => p[0] > 0);
  const ring2: P2[] = [
    half[0],
    ...left.map((p): P2 => [-p[0], p[1]]),
    half[half.length - 1],
    ...left.slice().reverse(),
  ];
  // dedupe the centre points when the section starts and ends on the centre
  const ringP = ring2.filter(
    (p, i) => i === 0 || p[0] !== ring2[i - 1][0] || p[1] !== ring2[i - 1][1],
  );
  const st = [
    { z: -3, s: 1 },
    { z: 3, s: o.front ?? 0.45 },
  ];
  const ring: V3[][] = st.map(({ z, s }) =>
    ringP.map((p): V3 => [p[0] * s, p[1] * s, z]),
  );
  const pos: number[] = [];
  const idx: number[] = [];
  const add = (p: V3) => {
    pos.push(...p);
    return pos.length / 3 - 1;
  };
  const n = ringP.length;
  const r0 = ring[0].map(add);
  const r1 = ring[1].map(add);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // outward: the ring runs one way round; order so normals face out
    idx.push(r0[i], r1[i], r1[j], r0[i], r1[j], r0[j]);
  }
  // flat ends: fans from their centres
  for (const [r, z, flip] of [
    [r0, -3, true],
    [r1, 3, false],
  ] as const) {
    const c = add([0, 0, z]);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (flip) idx.push(c, r[i], r[j]);
      else idx.push(c, r[j], r[i]);
    }
  }
  // orient every triangle outward (the hull is convex about its axis)
  for (let t = 0; t < idx.length / 3; t++) {
    const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
    const A = pos.slice(3 * a, 3 * a + 3);
    const Bp = pos.slice(3 * b, 3 * b + 3);
    const C = pos.slice(3 * c, 3 * c + 3);
    const u = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]];
    const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const nrm = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const m = [
      (A[0] + Bp[0] + C[0]) / 3,
      (A[1] + Bp[1] + C[1]) / 3,
      (A[2] + Bp[2] + C[2]) / 3,
    ];
    const out = [m[0], m[1], Math.abs(m[2]) > 2.999 ? m[2] : 0];
    if (nrm[0] * out[0] + nrm[1] * out[1] + nrm[2] * out[2] < 0) {
      idx[3 * t + 1] = c;
      idx[3 * t + 2] = b;
    }
  }
  return {
    positions: Float64Array.from(pos),
    indices: Uint32Array.from(idx),
    ring,
  };
}

/**
 * The mesh rendered flat: one grey per triangle from its normal and a light, background 30.
 * `contrast` scales the shade differences (1: full); `grain` adds that many grey levels of
 * deterministic noise per pixel; `spots` small dark marks (dirt, lettering) on the body.
 */
export function renderFlat(
  mesh: FitMesh,
  B: Basis,
  W: number,
  H: number,
  o: { contrast?: number; grain?: number; spots?: number; seed?: number } = {},
): Uint8Array {
  const nt = mesh.indices.length / 3;
  const g = new Int32Array(nt);
  for (let t = 0; t < nt; t++) g[t] = t;
  const { ids } = groupRenderBasis(mesh, g, B, W, H, 1);
  const L = [-0.75, 0.55, 0.35];
  const l = Math.hypot(...L);
  const grey = new Float64Array(nt);
  const p = mesh.positions;
  const ix = mesh.indices;
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [ix[3 * t], ix[3 * t + 1], ix[3 * t + 2]];
    const u = [
      p[3 * b] - p[3 * a],
      p[3 * b + 1] - p[3 * a + 1],
      p[3 * b + 2] - p[3 * a + 2],
    ];
    const v = [
      p[3 * c] - p[3 * a],
      p[3 * c + 1] - p[3 * a + 1],
      p[3 * c + 2] - p[3 * a + 2],
    ];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const k = Math.hypot(n[0], n[1], n[2]) || 1;
    const d = (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / (k * l);
    grey[t] = 140 + (o.contrast ?? 1) * 100 * d;
  }
  const rnd = noise(o.seed ?? 7);
  const data = new Uint8Array(W * H * 3);
  // spots: small dark discs at random places on the body
  const spots: [number, number, number][] = [];
  for (let s = 0; s < (o.spots ?? 0); s++)
    spots.push([
      W * (0.5 + 0.45 * rnd()),
      H * (0.5 + 0.45 * rnd()),
      2 + 2 * Math.abs(rnd()),
    ]);
  for (let i = 0; i < W * H; i++) {
    let v = ids[i] < 0 ? 30 : grey[ids[i]];
    if (ids[i] >= 0) {
      const x = i % W;
      const y = (i / W) | 0;
      for (const [sx, sy, r] of spots)
        if ((x - sx) ** 2 + (y - sy) ** 2 < r * r) v -= 45;
    }
    v += (o.grain ?? 0) * rnd();
    const q = Math.max(0, Math.min(255, Math.round(v)));
    data[i * 3] = q;
    data[i * 3 + 1] = q;
    data[i * 3 + 2] = q;
  }
  return data;
}
