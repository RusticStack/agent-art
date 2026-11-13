// Test solids built here, so the look tests depend on no other package.
import type { Mesh } from "../../../src/core3d/look/mesh.ts";

type P2 = [number, number];

function area(poly: P2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** Ear clipping for a simple counter-clockwise polygon. */
function earClip(poly: P2[]): number[] {
  const idx = poly.map((_, i) => i);
  const out: number[] = [];
  const cross = (a: P2, b: P2, c: P2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: P2, a: P2, b: P2, c: P2) =>
    cross(a, b, p) > 1e-12 && cross(b, c, p) > 1e-12 && cross(c, a, p) > 1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    for (let i = 0; i < idx.length; i++) {
      const a = poly[idx[(i + idx.length - 1) % idx.length]];
      const b = poly[idx[i]];
      const c = poly[idx[(i + 1) % idx.length]];
      if (cross(a, b, c) <= 1e-12) continue;
      if (idx.some((j) => inside(poly[j], a, b, c))) continue;
      out.push(
        idx[(i + idx.length - 1) % idx.length],
        idx[i],
        idx[(i + 1) % idx.length],
      );
      idx.splice(i, 1);
      break;
    }
  }
  out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** Extrudes a simple polygon in XY along Z from -depth/2 to +depth/2. */
export function extrude(profile: P2[], depth: number): Mesh {
  const poly = area(profile) < 0 ? [...profile].reverse() : profile;
  const n = poly.length;
  const pos: number[] = [];
  for (const [x, y] of poly) pos.push(x, y, depth / 2);
  for (const [x, y] of poly) pos.push(x, y, -depth / 2);
  const idx: number[] = [];
  const cap = earClip(poly);
  for (let i = 0; i < cap.length; i += 3) {
    idx.push(cap[i], cap[i + 1], cap[i + 2]);
    idx.push(n + cap[i], n + cap[i + 2], n + cap[i + 1]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, n + i, n + j, i, n + j, j);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

export function box(sx: number, sy: number, sz: number): Mesh {
  return extrude(
    [
      [-sx / 2, -sy / 2],
      [sx / 2, -sy / 2],
      [sx / 2, sy / 2],
      [-sx / 2, sy / 2],
    ],
    sz,
  );
}

/** 0.2 m block, a row of six 6 mm slots across its top, a 15 mm chamfer on one top edge. */
export function slottedBlock(): Mesh {
  const L = 0.2,
    H = 0.08,
    c = 0.015,
    w = 0.006,
    d = 0.01;
  const pts: P2[] = [
    [-L / 2, -H / 2],
    [L / 2, -H / 2],
    [L / 2, H / 2 - c],
    [L / 2 - c, H / 2],
  ];
  for (let i = 5; i >= 0; i--) {
    const x = -0.06 + i * 0.02;
    pts.push(
      [x + w / 2, H / 2],
      [x + w / 2, H / 2 - d],
      [x - w / 2, H / 2 - d],
      [x - w / 2, H / 2],
    );
  }
  pts.push([-L / 2, H / 2]);
  return extrude(pts, 0.06);
}

/** Faceted sphere of 300 triangles (15 segments, 11 rings), radius 0.1 m. */
export function facetedSphere(): Mesh {
  const S = 15,
    R = 11,
    r = 0.1;
  const pos: number[] = [0, r, 0];
  for (let i = 1; i < R; i++) {
    const th = (Math.PI * i) / R;
    for (let j = 0; j < S; j++) {
      const ph = (2 * Math.PI * j) / S;
      pos.push(
        r * Math.sin(th) * Math.sin(ph),
        r * Math.cos(th),
        r * Math.sin(th) * Math.cos(ph),
      );
    }
  }
  pos.push(0, -r, 0);
  const last = pos.length / 3 - 1;
  const ring = (i: number, j: number) => 1 + (i - 1) * S + (j % S);
  const idx: number[] = [];
  for (let j = 0; j < S; j++) idx.push(0, ring(1, j), ring(1, j + 1));
  for (let i = 1; i < R - 1; i++) {
    for (let j = 0; j < S; j++)
      idx.push(
        ring(i, j),
        ring(i + 1, j),
        ring(i + 1, j + 1),
        ring(i, j),
        ring(i + 1, j + 1),
        ring(i, j + 1),
      );
  }
  for (let j = 0; j < S; j++)
    idx.push(last, ring(R - 1, j + 1), ring(R - 1, j));
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** 0.24 x 0.14 m plate, 4 mm thick, with a row of round holes, built from 4 mm cells. */
export function holedPlate(): Mesh {
  const cell = 0.004,
    nx = 60,
    nz = 35,
    t = 0.004;
  const holes = [
    [-0.08, 0, 0.014],
    [-0.035, 0, 0.018],
    [0.015, 0, 0.022],
    [0.07, 0.02, 0.012],
    [0.07, -0.03, 0.01],
  ];
  const filled = (i: number, k: number) => {
    if (i < 0 || k < 0 || i >= nx || k >= nz) return false;
    const x = (i + 0.5) * cell - (nx * cell) / 2,
      z = (k + 0.5) * cell - (nz * cell) / 2;
    return !holes.some(
      ([hx, hz, hr]) => (x - hx) ** 2 + (z - hz) ** 2 < hr * hr,
    );
  };
  const pos: number[] = [];
  const idx: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    const n = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const X = (i: number) => i * cell - (nx * cell) / 2,
    Z = (k: number) => k * cell - (nz * cell) / 2;
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      if (!filled(i, k)) continue;
      const x0 = X(i),
        x1 = X(i + 1),
        z0 = Z(k),
        z1 = Z(k + 1);
      quad([x0, t / 2, z0], [x0, t / 2, z1], [x1, t / 2, z1], [x1, t / 2, z0]);
      quad(
        [x0, -t / 2, z0],
        [x1, -t / 2, z0],
        [x1, -t / 2, z1],
        [x0, -t / 2, z1],
      );
      if (!filled(i - 1, k))
        quad(
          [x0, -t / 2, z0],
          [x0, -t / 2, z1],
          [x0, t / 2, z1],
          [x0, t / 2, z0],
        );
      if (!filled(i + 1, k))
        quad(
          [x1, -t / 2, z0],
          [x1, t / 2, z0],
          [x1, t / 2, z1],
          [x1, -t / 2, z1],
        );
      if (!filled(i, k - 1))
        quad(
          [x0, -t / 2, z0],
          [x0, t / 2, z0],
          [x1, t / 2, z0],
          [x1, -t / 2, z0],
        );
      if (!filled(i, k + 1))
        quad(
          [x0, -t / 2, z1],
          [x1, -t / 2, z1],
          [x1, t / 2, z1],
          [x0, t / 2, z1],
        );
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Rotates a mesh about Y by a multiple of 90 degrees (exact, no rounding drift). */
export function turnY90(m: Mesh, quarter: number): Mesh {
  const p = Float32Array.from(m.positions);
  for (let i = 0; i < p.length; i += 3) {
    for (let q = 0; q < ((quarter % 4) + 4) % 4; q++) {
      const x = p[i],
        z = p[i + 2];
      p[i] = z;
      p[i + 2] = -x;
    }
  }
  return { positions: p, indices: m.indices, faceColors: m.faceColors };
}
