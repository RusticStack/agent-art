// A closed edge loop cut into a dense mesh by a plane, round an axis point: the loop where a limb
// or a finger crosses the plane becomes real edges (each crossed edge gets a new vertex, each
// crossed triangle becomes three). Used to state loops at joints and section rings on fingers
// before faceting, so the faceted body has rings exactly in the stated plane.
// New vertices are given as points on source edges (a, b, s), so any other shape of the same
// mesh can place them too.

type V3 = [number, number, number];

export interface LoopCut {
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per new vertex (ids from the old vertex count up): the edge it lies on and its share from a to b. */
  added: { a: number; b: number; s: number }[];
  /** The loop's vertex ids in order (counter-clockwise seen along the plane normal). */
  loop: number[];
}

export interface LoopCutSpec {
  point: V3;
  normal: V3;
  /** Only triangles whose corners all pass are cut (the limb's region). */
  keep?: (v: number) => boolean;
  /** Only triangles within this distance of the point (metres). */
  radius: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Cut the loop; throws with the reason when no closed loop round the point exists. */
export function cutLoop(
  positions: Float64Array,
  triangles: Uint32Array,
  spec: LoopCutSpec,
): LoopCut {
  const n = positions.length / 3;
  const N = norm(spec.normal);
  const p = (i: number): V3 => [
    positions[i * 3],
    positions[i * 3 + 1],
    positions[i * 3 + 2],
  ];
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = dot(sub(p(i), spec.point), N);
    d[i] = Math.abs(s) < 1e-9 ? 1e-9 : s;
  }
  const nt = triangles.length / 3;
  const ek = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
  // crossed candidate triangles and the two crossed edges of each
  const segs = new Map<number, number[]>(); // edge key -> triangles
  const triEdges = new Map<number, [number, number]>();
  for (let t = 0; t < nt; t++) {
    const v = [triangles[t * 3], triangles[t * 3 + 1], triangles[t * 3 + 2]];
    const pos = v.filter((x) => d[x] > 0).length;
    if (pos === 0 || pos === 3) continue;
    if (spec.keep && !v.every(spec.keep)) continue;
    if (!v.every((x) => Math.hypot(...sub(p(x), spec.point)) < spec.radius))
      continue;
    const es: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k];
      const b = v[(k + 1) % 3];
      if (d[a] > 0 !== d[b] > 0) es.push(ek(a, b));
    }
    triEdges.set(t, [es[0], es[1]]);
    for (const e of es) {
      const l = segs.get(e);
      if (l) l.push(t);
      else segs.set(e, [t]);
    }
  }
  // closed cycles: every edge with two candidate triangles
  const seen = new Set<number>();
  const cycles: { edges: number[]; tris: number[] }[] = [];
  for (const [e0] of segs) {
    if (seen.has(e0)) continue;
    const edges: number[] = [];
    const tris: number[] = [];
    let e = e0;
    let prevT = -1;
    let closed = false;
    for (let guard = 0; guard < 100000; guard++) {
      seen.add(e);
      edges.push(e);
      const ts = segs.get(e)!;
      if (ts.length !== 2) break;
      const t = ts[0] === prevT ? ts[1] : ts[0];
      tris.push(t);
      const [x, y] = triEdges.get(t)!;
      const next = x === e ? y : x;
      prevT = t;
      if (next === e0) {
        closed = true;
        break;
      }
      if (seen.has(next)) break;
      e = next;
    }
    if (closed) cycles.push({ edges, tris });
  }
  // the cycle that goes round the point: winding angle about the normal near 2 pi
  const cross0 = (e: number): V3 => {
    const a = Math.floor(e / n);
    const b = e % n;
    const s = d[a] / (d[a] - d[b]);
    const A = p(a);
    const B = p(b);
    return [
      A[0] + (B[0] - A[0]) * s,
      A[1] + (B[1] - A[1]) * s,
      A[2] + (B[2] - A[2]) * s,
    ];
  };
  const U = norm(
    Math.abs(N[0]) < 0.9 ? cross(N, [1, 0, 0]) : cross(N, [0, 1, 0]),
  );
  const W = cross(N, U);
  let best: { edges: number[]; tris: number[] } | null = null;
  let bestDist = Infinity;
  for (const c of cycles) {
    let wind = 0;
    let mean = 0;
    const ang = c.edges.map((e) => {
      const q = sub(cross0(e), spec.point);
      mean += Math.hypot(...q);
      return Math.atan2(dot(q, W), dot(q, U));
    });
    for (let i = 0; i < ang.length; i++) {
      let da = ang[(i + 1) % ang.length] - ang[i];
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      wind += da;
    }
    mean /= c.edges.length;
    if (Math.abs(Math.abs(wind) - 2 * Math.PI) < 0.5 && mean < bestDist) {
      bestDist = mean;
      best = c;
    }
  }
  if (!best)
    throw new Error(
      `no closed loop round [${spec.point.map((x) => x.toFixed(3)).join(", ")}] m within ${spec.radius} m (${cycles.length} closed cycles found)`,
    );
  // new vertices on the crossed edges, in loop order
  const P = Array.from(positions);
  const added: LoopCut["added"] = [];
  const vid = new Map<number, number>();
  for (const e of best.edges) {
    const a = Math.floor(e / n);
    const b = e % n;
    const s = d[a] / (d[a] - d[b]);
    vid.set(e, n + added.length);
    added.push({ a, b, s });
    P.push(...cross0(e));
  }
  let loop = best.edges.map((e) => vid.get(e)!);
  // orient counter-clockwise about N
  {
    let wind = 0;
    const ang = loop.map((i) => {
      const q = sub([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], spec.point);
      return Math.atan2(dot(q, W), dot(q, U));
    });
    for (let i = 0; i < ang.length; i++) {
      let da = ang[(i + 1) % ang.length] - ang[i];
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      wind += da;
    }
    if (wind < 0) loop = loop.reverse();
  }
  // re-triangulate the crossed triangles
  const cut = new Set(best.tris);
  const T: number[] = [];
  for (let t = 0; t < nt; t++) {
    const v = [triangles[t * 3], triangles[t * 3 + 1], triangles[t * 3 + 2]];
    if (!cut.has(t)) {
      T.push(...v);
      continue;
    }
    // the lone vertex x (alone on its side), then y, z in order
    let k = 0;
    for (; k < 3; k++) {
      const s0 = d[v[k]] > 0;
      if (s0 !== d[v[(k + 1) % 3]] > 0 && s0 !== d[v[(k + 2) % 3]] > 0) break;
    }
    const x = v[k];
    const y = v[(k + 1) % 3];
    const z = v[(k + 2) % 3];
    const pq = vid.get(ek(x, y))!;
    const qq = vid.get(ek(z, x))!;
    // the quad pq, y, z, qq is split on its shorter diagonal, so a mirrored triangle is cut the
    // mirrored way (a fixed diagonal would follow the winding, which a mirror reverses)
    const len2 = (a: number, b: number) =>
      (P[a * 3] - P[b * 3]) ** 2 +
      (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 +
      (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
    if (len2(pq, z) <= len2(y, qq)) T.push(x, pq, qq, pq, y, z, pq, z, qq);
    else T.push(x, pq, qq, pq, y, qq, y, z, qq);
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    added,
    loop,
  };
}
