// Taubin smoothing (lambda | mu) with uniform weights and a strength per vertex: removes surface
// detail without shrinking the form. Each step moves a vertex toward the mean of its neighbours by
// strength x lambda, then away by strength x mu. It is a fixed linear map of the input, so the same
// call smooths every shape array of one topology alike (positions, morph targets, weights).

export interface TaubinOptions {
  /** Strength per vertex, 0 (kept) to 1 (full); default 1 everywhere. */
  mask?: ArrayLike<number>;
  /** Default 0.5. */
  lambda?: number;
  /** Default -0.53. */
  mu?: number;
  /** Lambda-mu pairs; default 10. */
  iterations?: number;
}

/** Neighbour lists of a triangle mesh (each vertex's ring). */
export function vertexRings(
  triangles: ArrayLike<number>,
  vertices: number,
): Int32Array[] {
  const sets: Set<number>[] = Array.from({ length: vertices }, () => new Set());
  for (let t = 0; t < triangles.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k],
        b = triangles[t + ((k + 1) % 3)];
      sets[a].add(b);
      sets[b].add(a);
    }
  return sets.map((s) => Int32Array.from(s));
}

/** The smoothed copy of `X` (stride values per vertex). */
export function taubinSmooth(
  X: ArrayLike<number>,
  stride: number,
  rings: Int32Array[],
  o: TaubinOptions = {},
): Float64Array {
  const n = rings.length;
  const lambda = o.lambda ?? 0.5;
  const mu = o.mu ?? -0.53;
  const it = o.iterations ?? 10;
  let A = Float64Array.from(X as ArrayLike<number>);
  let B = new Float64Array(A.length);
  const mask = o.mask;
  const step = (f: number) => {
    for (let v = 0; v < n; v++) {
      const w = (mask ? mask[v] : 1) * f;
      const r = rings[v];
      if (w === 0 || r.length === 0) {
        for (let k = 0; k < stride; k++) B[v * stride + k] = A[v * stride + k];
        continue;
      }
      for (let k = 0; k < stride; k++) {
        let s = 0;
        for (let j = 0; j < r.length; j++) s += A[r[j] * stride + k];
        const x = A[v * stride + k];
        B[v * stride + k] = x + w * (s / r.length - x);
      }
    }
    const t = A;
    A = B;
    B = t;
  };
  for (let i = 0; i < it; i++) {
    step(lambda);
    step(mu);
  }
  return A;
}

/** A mask smoothed over the mesh (plain neighbour averaging, `passes` times), so strengths blend. */
export function blendMask(
  mask: ArrayLike<number>,
  rings: Int32Array[],
  passes: number,
  keep?: (v: number) => boolean,
): Float64Array {
  let A = Float64Array.from(mask as ArrayLike<number>);
  for (let p = 0; p < passes; p++) {
    const B = new Float64Array(A.length);
    for (let v = 0; v < A.length; v++) {
      if (keep?.(v)) {
        B[v] = A[v];
        continue;
      }
      let s = A[v];
      for (const u of rings[v]) s += A[u];
      B[v] = s / (rings[v].length + 1);
    }
    A = B;
  }
  return A;
}
