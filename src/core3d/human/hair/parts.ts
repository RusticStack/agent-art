// Closed faceted pieces the hair is built from: a shell over a sheet (cap, beard patch), a tube
// along a path (lock, clump, tail), a faceted blob (bun, curl, coil lump, braid lobe). Every piece
// is closed and outward by construction; the builder unites them into one solid.
import { type V3, sub, cross, dot, norm, add, scl, hash01 } from "./vec.ts";

export interface Piece {
  positions: number[];
  triangles: number[];
  /** Per triangle: 0 at the root, 1 at the tip (the colour ramp). */
  along: number[];
  /** Per triangle: a strip id (the facet tone is shared along a strip, root to tip). */
  strip?: number[];
}

const empty = (): Piece => ({ positions: [], triangles: [], along: [] });
const push = (p: Piece, v: V3) => {
  p.positions.push(v[0], v[1], v[2]);
  return p.positions.length / 3 - 1;
};

/** Signed volume (positive when outward). */
export function signedVolume(p: {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
}): number {
  const P = p.positions,
    T = p.triangles;
  let v = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3,
      b = T[t + 1] * 3,
      c = T[t + 2] * 3;
    v +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** Turns a piece inside out when its volume is negative. */
export function outward(p: Piece): Piece {
  if (signedVolume(p) >= 0) return p;
  const T = p.triangles;
  for (let t = 0; t < T.length; t += 3)
    [T[t + 1], T[t + 2]] = [T[t + 2], T[t + 1]];
  return p;
}

/**
 * A closed shell from a sheet: the sheet's triangles at `outer` (outer surface) and at `inner`
 * (reversed), joined by walls along every open edge of the sheet. `tris` index both arrays.
 */
export function sheetShell(
  outer: V3[],
  inner: V3[],
  tris: [number, number, number][],
  along: number[],
): Piece {
  const p = empty();
  const n = outer.length;
  for (const v of outer) push(p, v);
  for (const v of inner) push(p, v);
  const edges = new Set<string>();
  for (const [a, b, c] of tris) {
    edges.add(`${a},${b}`);
    edges.add(`${b},${c}`);
    edges.add(`${c},${a}`);
  }
  tris.forEach(([a, b, c], i) => {
    p.triangles.push(a, b, c);
    p.along.push(along[i]);
    p.triangles.push(n + a, n + c, n + b);
    p.along.push(along[i]);
  });
  // walls on open edges
  tris.forEach(([a, b, c], i) => {
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      if (edges.has(`${y},${x}`)) continue;
      p.triangles.push(y, x, n + x, y, n + x, n + y);
      p.along.push(along[i], along[i]);
    }
  });
  return outward(p);
}

/**
 * A tube through rings of points (each ring the same count, in the same turning sense), closed
 * at the root by a fan and at the tip by a point (`tip` given) or a fan.
 */
export function ringTube(rings: V3[][], alongs: number[], tip?: V3): Piece {
  const p = empty();
  const k = rings[0].length;
  const idx = rings.map((r) => r.map((v) => push(p, v)));
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < k; j++) {
      const a = idx[i][j],
        b = idx[i][(j + 1) % k],
        c = idx[i + 1][(j + 1) % k],
        d = idx[i + 1][j];
      // split each quad along the shorter diagonal (flatter planes)
      const ac = dist2(p, a, c),
        bd = dist2(p, b, d);
      if (ac <= bd) p.triangles.push(a, b, c, a, c, d);
      else p.triangles.push(a, b, d, b, c, d);
      const t = (alongs[i] + alongs[i + 1]) / 2;
      p.along.push(t, t);
    }
  // root fan
  const r0 = idx[0];
  const c0 = push(p, centroid(rings[0]));
  for (let j = 0; j < k; j++) {
    p.triangles.push(c0, r0[(j + 1) % k], r0[j]);
    p.along.push(alongs[0]);
  }
  const last = idx[idx.length - 1];
  const tl = alongs[alongs.length - 1];
  const ct = push(p, tip ?? centroid(rings[rings.length - 1]));
  for (let j = 0; j < k; j++) {
    p.triangles.push(ct, last[j], last[(j + 1) % k]);
    p.along.push(tl);
  }
  return outward(p);
}

const dist2 = (p: Piece, a: number, b: number) => {
  const P = p.positions;
  return (
    (P[a * 3] - P[b * 3]) ** 2 +
    (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 +
    (P[a * 3 + 2] - P[b * 3 + 2]) ** 2
  );
};
const centroid = (r: V3[]): V3 => {
  const c: V3 = [0, 0, 0];
  for (const v of r) for (let k = 0; k < 3; k++) c[k] += v[k] / r.length;
  return c;
};

/**
 * A faceted blob: `rings` latitude rings between two poles, `segs` round, on the axes x, y, z
 * (half sizes as vectors), each corner moved by up to `jitter` of its radius (seeded).
 */
export function blob(
  centre: V3,
  ax: V3,
  ay: V3,
  az: V3,
  rings: number,
  segs: number,
  jitter: number,
  seed: number,
  along = 0.5,
): Piece {
  const p = empty();
  const at = (lat: number, lon: number, k: number): V3 => {
    const j = 1 + jitter * (hash01(seed, k, 7) * 2 - 1);
    const s = Math.sin(lat) * j,
      c = Math.cos(lat) * j;
    return add(
      centre,
      add(
        scl(ay, c),
        add(scl(ax, s * Math.cos(lon)), scl(az, s * Math.sin(lon))),
      ),
    );
  };
  const top = push(p, at(0, 0, 0));
  const ids: number[][] = [];
  let k = 1;
  for (let i = 1; i <= rings; i++) {
    const lat = (Math.PI * i) / (rings + 1);
    const off = (i % 2) * 0.5;
    ids.push(
      Array.from({ length: segs }, (_, j) =>
        push(p, at(lat, (2 * Math.PI * (j + off)) / segs, k++)),
      ),
    );
  }
  const bot = push(p, at(Math.PI, 0, k++));
  for (let j = 0; j < segs; j++) {
    p.triangles.push(top, ids[0][(j + 1) % segs], ids[0][j]);
    p.along.push(along);
  }
  for (let i = 0; i + 1 < ids.length; i++)
    for (let j = 0; j < segs; j++) {
      const a = ids[i][j],
        b = ids[i][(j + 1) % segs],
        c = ids[i + 1][(j + 1) % segs],
        d = ids[i + 1][j];
      if (i % 2 === 0) p.triangles.push(a, b, d, b, c, d);
      else p.triangles.push(a, b, c, a, c, d);
      p.along.push(along, along);
    }
  const lr = ids[ids.length - 1];
  for (let j = 0; j < segs; j++) {
    p.triangles.push(bot, lr[j], lr[(j + 1) % segs]);
    p.along.push(along);
  }
  return outward(p);
}

/** A frame (b, n) at right angles to t, n near `up`. */
export function frameAt(t: V3, up: V3): { b: V3; n: V3 } {
  let b = cross(t, up);
  if (Math.hypot(b[0], b[1], b[2]) < 1e-6) b = cross(t, [0, 0, 1]);
  b = norm(b);
  const n = norm(cross(b, t));
  return { b, n };
}

/** Section shapes in (b, n) units: the width runs along b, the thickness along n (outward). */
export const SECTIONS: Record<number, [number, number][]> = {
  3: [
    [-1, 0],
    [0, 1],
    [1, 0],
  ],
  4: [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -0.45],
  ],
  5: [
    [-1, 0],
    [-0.4, 0.95],
    [0.45, 1],
    [1, 0],
    [0, -0.45],
  ],
  6: [
    [-1, 0],
    [-0.5, 0.92],
    [0.5, 0.92],
    [1, 0],
    [0.5, -0.45],
    [-0.5, -0.45],
  ],
};

/** A ring of a section at c: half width w along b, thickness h along n. */
export function sectionRing(
  c: V3,
  b: V3,
  n: V3,
  w: number,
  h: number,
  sides: number,
): V3[] {
  const s = SECTIONS[sides] ?? SECTIONS[4];
  return s.map(([x, y]) => add(c, add(scl(b, x * w), scl(n, y * h))));
}

export { dot, sub };
