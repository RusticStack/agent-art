// Least angles of flat faces: triangles whose normals agree within `deg` and share an edge are
// one face (a planar quad split by its diagonal is one panel), and a face's angle at a corner is
// the sum of its triangles' angles there. So a long planar panel cut by a diagonal does not count
// as two thin triangles; a thin triangle that stands as its own face still does.
// Positions are flat [x, y, z] triples; triangles index them.

export interface FaceAngleStats {
  /** Least corner angle over every flat face, degrees. */
  least: number;
  /** Where it is (the corner's position). */
  at: [number, number, number];
  under5: number;
  under10: number;
  under15: number;
  faces: number;
}

const DEG = 180 / Math.PI;

/** Triangles grouped into flat faces, and each face's corner angles summed per vertex. */
function flatFaceCorners(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  deg: number,
): { root: (t: number) => number; sum: Map<string, number> } {
  const nT = T.length / 3;
  const N: number[][] = [];
  const corner: number[][] = [];
  for (let t = 0; t < nT; t++) {
    const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const p = v.map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
    const w = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const L = Math.hypot(n[0], n[1], n[2]) || 1;
    N.push([n[0] / L, n[1] / L, n[2] / L]);
    corner.push(
      [0, 1, 2].map((k) => {
        const o = p[k];
        const a = p[(k + 1) % 3].map((x, j) => x - o[j]);
        const b = p[(k + 2) % 3].map((x, j) => x - o[j]);
        const l = Math.hypot(...a) * Math.hypot(...b);
        return l > 0
          ? Math.acos(
              Math.max(
                -1,
                Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l),
              ),
            ) * DEG
          : 0;
      }),
    );
  }
  const parent = Array.from({ length: nT }, (_, i) => i);
  const root = (i: number): number =>
    parent[i] === i ? i : (parent[i] = root(parent[i]));
  const edge = new Map<string, number>();
  const cos = Math.cos(deg / DEG);
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[t * 3 + e];
      const b = T[t * 3 + ((e + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      const o = edge.get(k);
      if (o === undefined) edge.set(k, t);
      else if (N[o][0] * N[t][0] + N[o][1] * N[t][1] + N[o][2] * N[t][2] >= cos)
        parent[root(t)] = root(o);
    }
  // per face and corner: the summed angle
  const sum = new Map<string, number>();
  for (let t = 0; t < nT; t++) {
    const r = root(t);
    for (let k = 0; k < 3; k++) {
      const key = `${r},${T[t * 3 + k]}`;
      sum.set(key, (sum.get(key) ?? 0) + corner[t][k]);
    }
  }
  return { root, sum };
}

export function faceAngles(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  deg = 0.5,
): FaceAngleStats {
  const { sum } = flatFaceCorners(P, T, deg);
  let least = 180;
  let at: [number, number, number] = [0, 0, 0];
  const faceLeast = new Map<number, number>();
  for (const [key, a] of sum) {
    const [r, v] = key.split(",").map(Number);
    if (a < (faceLeast.get(r) ?? 180)) faceLeast.set(r, a);
    if (a < least) {
      least = a;
      at = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    }
  }
  let under5 = 0;
  let under10 = 0;
  let under15 = 0;
  for (const a of faceLeast.values()) {
    if (a < 5) under5++;
    if (a < 10) under10++;
    if (a < 15) under15++;
  }
  return { least, at, under5, under10, under15, faces: faceLeast.size };
}

/** A flat face under the limit: its least corner angle, that corner, and its triangles. */
export interface ThinFace {
  deg: number;
  /** The corner's vertex and position. */
  v: number;
  at: [number, number, number];
  tris: number[];
}

/** Every flat face whose least corner angle is under `limit` degrees, thinnest first. */
export function thinFaces(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  limit: number,
  deg = 0.5,
): ThinFace[] {
  const { root, sum } = flatFaceCorners(P, T, deg);
  const worst = new Map<number, { deg: number; v: number }>();
  for (const [key, a] of sum) {
    const [r, v] = key.split(",").map(Number);
    const w = worst.get(r);
    if (a < limit && (!w || a < w.deg)) worst.set(r, { deg: a, v });
  }
  const tris = new Map<number, number[]>();
  for (let t = 0; t < T.length / 3; t++) {
    const r = root(t);
    if (!worst.has(r)) continue;
    const l = tris.get(r);
    if (l) l.push(t);
    else tris.set(r, [t]);
  }
  return [...worst.entries()]
    .map(([r, w]) => ({
      deg: w.deg,
      v: w.v,
      at: [P[w.v * 3], P[w.v * 3 + 1], P[w.v * 3 + 2]] as [
        number,
        number,
        number,
      ],
      tris: tris.get(r) ?? [],
    }))
    .sort((a, b) => a.deg - b.deg);
}
