// Linear (midpoint) subdivision of a triangle mesh: every triangle into four, every new vertex the
// middle of an edge of the level before. The original vertices keep their places, so a boundary
// or a stated corner of the coarse mesh stays exact. The result is a fixed linear map, so the same
// subdivision can be applied to any array per vertex (positions of each shape, weights).

export interface Subdivision {
  /** Vertices of the input. */
  base: number;
  /** Vertices of the result. */
  count: number;
  triangles: Uint32Array;
  /** For each vertex past `base`, the two vertices (lower ids) it is the middle of. */
  parents: Int32Array;
}

/** Subdivides `levels` times. */
export function subdivideLinear(
  triangles: ArrayLike<number>,
  vertices: number,
  levels: number,
): Subdivision {
  let T = Uint32Array.from(triangles);
  let n = vertices;
  const parents: number[] = [];
  for (let l = 0; l < levels; l++) {
    const mid = new Map<number, number>();
    const key = (a: number, b: number) =>
      a < b ? a * 4294967296 + b : b * 4294967296 + a;
    const midOf = (a: number, b: number) => {
      const k = key(a, b);
      let m = mid.get(k);
      if (m === undefined) {
        m = n++;
        mid.set(k, m);
        parents.push(Math.min(a, b), Math.max(a, b));
      }
      return m;
    };
    const next = new Uint32Array(T.length * 4);
    for (let t = 0; t < T.length / 3; t++) {
      const a = T[t * 3],
        b = T[t * 3 + 1],
        c = T[t * 3 + 2];
      const ab = midOf(a, b),
        bc = midOf(b, c),
        ca = midOf(c, a);
      next.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], t * 12);
    }
    T = next;
  }
  return {
    base: vertices,
    count: n,
    triangles: T,
    parents: Int32Array.from(parents),
  };
}

/** The subdivided array (stride values per vertex). */
export function applySubdivision(
  s: Subdivision,
  X: ArrayLike<number>,
  stride = 3,
): Float64Array {
  const Y = new Float64Array(s.count * stride);
  for (let i = 0; i < s.base * stride; i++) Y[i] = X[i];
  for (let v = s.base; v < s.count; v++) {
    const a = s.parents[(v - s.base) * 2],
      b = s.parents[(v - s.base) * 2 + 1];
    for (let k = 0; k < stride; k++)
      Y[v * stride + k] = 0.5 * (Y[a * stride + k] + Y[b * stride + k]);
  }
  return Y;
}

/** A vertex mirror map (-1 none) carried to the subdivided vertices. */
export function subdivideMirror(
  s: Subdivision,
  mirror: ArrayLike<number>,
): Int32Array {
  const M = new Int32Array(s.count).fill(-1);
  for (let v = 0; v < s.base; v++) M[v] = mirror[v];
  const byPair = new Map<number, number>();
  const key = (a: number, b: number) =>
    a < b ? a * 4294967296 + b : b * 4294967296 + a;
  for (let v = s.base; v < s.count; v++)
    byPair.set(
      key(s.parents[(v - s.base) * 2], s.parents[(v - s.base) * 2 + 1]),
      v,
    );
  for (let v = s.base; v < s.count; v++) {
    const a = M[s.parents[(v - s.base) * 2]],
      b = M[s.parents[(v - s.base) * 2 + 1]];
    if (a < 0 || b < 0) continue;
    M[v] = byPair.get(key(a, b)) ?? -1;
  }
  return M;
}
