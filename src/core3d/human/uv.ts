// UVs of the base bodies: one layout on the shared topology, used by both sexes, every morph and
// every texture layer. Our own: charts from named leaf regions, seams cut where they hide (the
// back of the head under the hair, the inner side of the limbs, the pad side of the fingers, the
// sides of the torso), each chart flattened (a Tutte embedding, then as-rigid-as-possible
// iterations with cotangent weights), and a mirror-symmetric atlas: a chart across the midline
// (face, head, torso front and back) sits on the atlas's centre line with its midline vertical,
// and each left chart has its right twin mirrored across that line. Every texel is unique, so a
// one-sided layer (a scar on the left brow) stays on its side.
//
// Density: texels per metre per chart at the stated atlas size, highest on the face, then the
// hands and ears. Deterministic.
import type { FixedMesh } from "../soft/fixed/mesh.ts";
import { regionVertices } from "../soft/fixed/index.ts";

type V3 = [number, number, number];

/** A chart statement: the leaves it covers, its density factor, where its seams should hide. */
export interface ChartSpec {
  name: string;
  leaves: string[];
  /** Density factor over the body's base density. */
  factor: number;
  /** "centre": one chart across the midline. "pair": a left chart (names `left_`), its right mirrored. */
  kind: "centre" | "pair";
  /** Seams prefer surface facing this way (body frame for the left side). */
  hide: V3 | "palm" | "sole";
  /** Also slit open from the border to this landmark (a finger or toe tip), along `hide`. */
  slitTo?: string;
  /** Flattening toward a similarity map (0 rigid, 1 conformal); see `flatten`. */
  similar?: number;
  /** Also every face with all its corners in this (not leaf) region, over the leaves' charts. */
  region?: string;
}

const F = ["thumb", "index", "middle", "ring", "little"];
export const CHARTS: ChartSpec[] = [
  {
    name: "face",
    leaves: [
      "forehead",
      "nose",
      "lips",
      "chin",
      ...["brow", "eye", "cheek"].flatMap((l) => [`left_${l}`, `right_${l}`]),
    ],
    factor: 2.6,
    kind: "centre",
    hide: [0, -1, 0],
    // the dense face (lids, nostrils, lips) flattens with less shear when its faces may scale
    similar: 0.5,
  },
  {
    name: "head",
    leaves: ["scalp", "jaw", "neck"],
    factor: 1.15,
    kind: "centre",
    hide: [0, 0.3, -1],
  },
  {
    name: "torso_front",
    leaves: [
      "chest",
      "belly",
      "pelvis",
      "left_breast",
      "right_breast",
      "left_hip",
      "right_hip",
    ],
    factor: 1,
    kind: "centre",
    hide: [0, -1, 0],
  },
  {
    // the back is split down the spine (a seam along the back), so the centre column stays short
    name: "left_back",
    leaves: ["upper_back+", "lower_back+", "left_buttock"],
    factor: 1,
    kind: "pair",
    hide: [0, 0, -1],
  },
  {
    // P7.10: the eyeball (its iris and white painted on it) and the socket's hidden back behind it
    name: "left_eyeball",
    leaves: [],
    factor: 2.6,
    kind: "pair",
    hide: [0, 0, -1],
    region: "left_eyeball",
  },
  {
    name: "left_socket",
    leaves: [],
    factor: 0.4,
    kind: "pair",
    hide: [0, 0, -1],
    region: "left_socket",
  },
  {
    name: "left_ear",
    leaves: ["left_ear"],
    factor: 1.6,
    kind: "pair",
    hide: [0, 0, -1],
  },
  {
    name: "left_arm",
    leaves: ["left_shoulder", "left_upper_arm", "left_forearm"],
    factor: 1,
    kind: "pair",
    hide: [-0.45, -0.85, -0.25],
  },
  {
    name: "left_palm",
    leaves: ["left_palm"],
    factor: 1.7,
    kind: "pair",
    hide: "palm",
  },
  {
    name: "left_hand_back",
    leaves: ["left_hand_back"],
    factor: 1.7,
    kind: "pair",
    hide: "palm",
  },
  ...F.map((f) => ({
    name: `left_${f}`,
    leaves: [1, 2, 3].map((k) => `left_${f}_${k}`),
    factor: 1.7,
    kind: "pair" as const,
    hide: "palm" as const,
    slitTo: `left_tip_${f}`,
  })),
  {
    name: "left_leg",
    leaves: ["left_thigh", "left_shin"],
    factor: 1,
    kind: "pair",
    hide: [-1, 0, -0.15],
  },
  {
    name: "left_foot",
    leaves: ["left_foot"],
    factor: 1,
    kind: "pair",
    hide: "sole",
  },
  ...[1, 2, 3, 4, 5].map((k) => ({
    name: `left_toe_${k}`,
    leaves: [`left_toe_${k}`],
    factor: 1,
    kind: "pair" as const,
    hide: "sole" as const,
    slitTo: `left_toe_${k}_tip`,
  })),
];

export interface ChartReport {
  name: string;
  faces: number;
  /** Texels per metre at the atlas size. */
  density: number;
  /** Area-weighted mean and worst anisotropy (larger over smaller singular value of the 3D-to-UV map; 1 = none). */
  stretch: number;
  worst: number;
  /** Area-weighted mean of |log2(local scale / chart scale)| (0 = even texel size). */
  scaleSpread: number;
  /** Seam edges cut inside the chart. */
  cuts: number;
  /** Folded (flipped) triangles in the chart (0 for a usable layout). */
  folded: number;
  /** Atlas box [x, y, w, h] in texels. */
  box: [number, number, number, number];
}

export interface BodyUV {
  /** Atlas side in texels the densities are stated for. */
  size: number;
  /** u, v per face corner (6 per face), 0 to 1, v down (glTF). */
  uv: Float32Array;
  /** Per face: its chart index (into `charts`, the right twin of a pair is listed apart). */
  chartOf: Uint32Array;
  charts: ChartReport[];
  margin: number;
  ms: number;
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

/** Leaf of every vertex (the leaf regions split the body). */
function leafOfVertex(f: FixedMesh): string[] {
  const out = new Array<string>(f.positions.length / 3).fill("");
  for (const r of f.regions) {
    if (!(r.how as { leaf?: boolean })?.leaf) continue;
    for (const v of r.vertices) out[v] = r.name;
  }
  return out;
}

/**
 * The chart of every face: the chart most of its corners belong to (ties: the earlier chart, by
 * the left chart's place for a right chart, so mirrored faces break a tie the mirrored way).
 */
function facesToCharts(
  f: FixedMesh,
  specs: { leaves: string[]; name?: string; region?: string }[],
): Int32Array {
  const leaf = leafOfVertex(f);
  const side = (i: number) =>
    (specs[i]?.name ?? "").replace(/^(left|right)_/, "");
  const rank = specs.map((_, i) => {
    const j = specs.findIndex((_s, k) => side(k) === side(i));
    return side(i) ? j * 2 + (i === j ? 0 : 1) : i * 2;
  });
  const earlier = (x: number, y: number) => y < 0 || rank[x] < rank[y];
  const chartOfLeaf = new Map<string, number>();
  specs.forEach((s, i) => s.leaves.forEach((l) => chartOfLeaf.set(l, i)));
  const T = f.triangles;
  const out = new Int32Array(T.length / 3);
  for (let t = 0; t < T.length / 3; t++) {
    // a midline leaf split by side: "upper_back+" is its part with the face's centre at x >= 0
    const cx =
      f.positions[T[t * 3] * 3] +
      f.positions[T[t * 3 + 1] * 3] +
      f.positions[T[t * 3 + 2] * 3];
    const c = [0, 1, 2].map((k) => {
      const l = leaf[T[t * 3 + k]];
      return (
        chartOfLeaf.get(l) ??
        chartOfLeaf.get(l + (cx >= -1e-9 ? "+" : "-")) ??
        -1
      );
    });
    // a face that is its own mirror (it spans the midline) goes to a chart that is not sided
    const own = [0, 1, 2].map((k) => T[t * 3 + k]);
    const selfMirror =
      f.mirror.length > 0 &&
      own.every((v) => own.includes(f.mirror[v])) &&
      c.some((x) => x >= 0 && !/^(left|right)_/.test(specs[x]?.name ?? ""));
    let best = -1;
    let bn = 0;
    for (const x of c) {
      if (x < 0) continue;
      if (selfMirror && /^(left|right)_/.test(specs[x]?.name ?? "")) continue;
      const n = c.filter((y) => y === x).length;
      if (n > bn || (n === bn && earlier(x, best))) ((bn = n), (best = x));
    }
    if (best < 0)
      throw new Error(`uv: face ${t} has no chart (leaves ${c.join(",")})`);
    out[t] = best;
  }
  // charts of a stated region: its faces (every corner in it) taken over
  specs.forEach((s, i) => {
    const r = s.region && f.regions.find((x) => x.name === s.region);
    if (!r) return;
    const inR = new Set(r.vertices);
    for (let t = 0; t < T.length / 3; t++)
      if ([0, 1, 2].every((k) => inR.has(T[t * 3 + k]))) out[t] = i;
  });
  // islands of under 12 faces (a face whose corners vote across a border) join the neighbouring
  // chart they share most edges with (ties: the earlier chart, so mirrored islands go the mirrored way)
  const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const byEdge = new Map<string, number[]>();
  for (let t = 0; t < T.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      (byEdge.get(key) ?? byEdge.set(key, []).get(key)!).push(t);
    }
  const nbOf = (t: number) =>
    [0, 1, 2].flatMap((k) =>
      byEdge
        .get(ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]))!
        .filter((u) => u !== t),
    );
  for (let pass = 0; pass < 6; pass++) {
    const seen = new Uint8Array(out.length);
    let moved = 0;
    for (let t = 0; t < out.length; t++) {
      if (seen[t]) continue;
      const comp = [t];
      seen[t] = 1;
      for (let i = 0; i < comp.length; i++)
        for (const u of nbOf(comp[i]))
          if (!seen[u] && out[u] === out[t]) ((seen[u] = 1), comp.push(u));
      if (comp.length >= 12) continue;
      const votes = new Map<number, number>();
      for (const u of comp)
        for (const w of nbOf(u))
          if (out[w] !== out[t])
            votes.set(out[w], (votes.get(out[w]) ?? 0) + 1);
      const spans = comp.some((u) => {
        const o = [0, 1, 2].map((k) => T[u * 3 + k]);
        return f.mirror.length > 0 && o.every((v) => o.includes(f.mirror[v]));
      });
      if (spans)
        for (const c of [...votes.keys()])
          if (/^(left|right)_/.test(specs[c]?.name ?? "")) votes.delete(c);
      let best = -1;
      let bv = 0;
      for (const [c, v] of votes)
        if (v > bv || (v === bv && earlier(c, best))) ((bv = v), (best = c));
      if (best < 0) continue;
      for (const u of comp) out[u] = best;
      moved++;
    }
    if (!moved) break;
  }
  return out;
}

interface Local {
  /** Global vertex per local vertex. */
  vert: number[];
  /** Local corners, 3 per chart face. */
  tri: number[];
  faces: number[];
}

/** The chart's own mesh: a vertex is split where cut edges separate its fan. */
function localMesh(f: FixedMesh, faces: number[], cut: Set<string>): Local {
  const T = f.triangles;
  const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const inc = new Map<number, number[]>(); // global vertex -> chart face slots
  faces.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k];
      (inc.get(v) ?? inc.set(v, []).get(v)!).push(i);
    }
  });
  const edgeFaces = new Map<string, number[]>();
  faces.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      (edgeFaces.get(key) ?? edgeFaces.set(key, []).get(key)!).push(i);
    }
  });
  const vert: number[] = [];
  const tri = new Array<number>(faces.length * 3).fill(-1);
  for (const [v, list] of inc) {
    // union faces round v joined by an uncut edge (v, w)
    const parent = new Map<number, number>(list.map((i) => [i, i]));
    const find = (x: number): number =>
      parent.get(x) === x
        ? x
        : (parent.set(x, find(parent.get(x)!)), parent.get(x)!);
    for (const i of list) {
      const t = faces[i];
      for (let k = 0; k < 3; k++) {
        const w = T[t * 3 + k];
        if (w === v) continue;
        const key = ek(v, w);
        if (cut.has(key)) continue;
        for (const j of edgeFaces.get(key) ?? [])
          if (parent.has(j)) parent.set(find(i), find(j));
      }
    }
    const idOf = new Map<number, number>();
    for (const i of list) {
      const r = find(i);
      if (!idOf.has(r)) (idOf.set(r, vert.length), vert.push(v));
      const t = faces[i];
      for (let k = 0; k < 3; k++)
        if (T[t * 3 + k] === v) tri[i * 3 + k] = idOf.get(r)!;
    }
  }
  return { vert, tri, faces };
}

/** Boundary loops of a local mesh, as ordered local vertex lists. */
function boundaryLoops(L: Local): number[][] {
  const count = new Map<string, number>();
  const dir = new Map<number, number>();
  for (let i = 0; i < L.tri.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = L.tri[i + k],
        b = L.tri[i + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  for (let i = 0; i < L.tri.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = L.tri[i + k],
        b = L.tri[i + ((k + 1) % 3)];
      if (count.get(a < b ? `${a},${b}` : `${b},${a}`) === 1) dir.set(a, b);
    }
  const loops: number[][] = [];
  const seen = new Set<number>();
  for (const s of [...dir.keys()].sort((a, b) => a - b)) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v)) (seen.add(v), loop.push(v), (v = dir.get(v)!));
    loops.push(loop);
  }
  return loops;
}

/** Dijkstra over the chart's edges (global ids) weighted to prefer surface facing `hide`. */
function seamPath(
  f: FixedMesh,
  faces: number[],
  from: Set<number>,
  to: Set<number>,
  hide: (v: number) => number,
  avoid: Set<string>,
): number[] {
  const T = f.triangles;
  const P = f.positions;
  const nb = new Map<number, Set<number>>();
  for (const t of faces)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k],
        b = T[t * 3 + ((k + 1) % 3)];
      (nb.get(a) ?? nb.set(a, new Set()).get(a)!).add(b);
      (nb.get(b) ?? nb.set(b, new Set()).get(b)!).add(a);
    }
  const D = new Map<number, number>();
  const prev = new Map<number, number>();
  const open = new Set<number>();
  for (const s of from) (D.set(s, 0), open.add(s));
  let end = -1;
  while (open.size) {
    let v = -1;
    let dv = Infinity;
    for (const x of open)
      if (D.get(x)! < dv || (D.get(x) === dv && x < v))
        ((dv = D.get(x)!), (v = x));
    open.delete(v);
    if (to.has(v) && !from.has(v)) {
      end = v;
      break;
    }
    for (const w of nb.get(v) ?? []) {
      if (from.has(w)) continue;
      const key = v < w ? `${v},${w}` : `${w},${v}`;
      if (avoid.has(key)) continue;
      const len = Math.hypot(
        P[v * 3] - P[w * 3],
        P[v * 3 + 1] - P[w * 3 + 1],
        P[v * 3 + 2] - P[w * 3 + 2],
      );
      const nd = dv + len * (1 + (6 * (hide(v) + hide(w))) / 2);
      if (nd < (D.get(w) ?? Infinity))
        (D.set(w, nd), prev.set(w, v), open.add(w));
    }
  }
  if (end < 0) return [];
  const path = [end];
  while (prev.has(path[path.length - 1]))
    path.push(prev.get(path[path.length - 1])!);
  return path.reverse();
}

/** Area-weighted vertex normals of the body. */
function vertexNormals(f: FixedMesh): Float64Array {
  const P = f.positions;
  const T = f.triangles;
  const N = new Float64Array(P.length);
  for (let t = 0; t < T.length; t += 3) {
    const a: V3 = [P[T[t] * 3], P[T[t] * 3 + 1], P[T[t] * 3 + 2]];
    const n = cross(
      sub([P[T[t + 1] * 3], P[T[t + 1] * 3 + 1], P[T[t + 1] * 3 + 2]], a),
      sub([P[T[t + 2] * 3], P[T[t + 2] * 3 + 1], P[T[t + 2] * 3 + 2]], a),
    );
    for (let k = 0; k < 3; k++)
      for (let c = 0; c < 3; c++) N[T[t + k] * 3 + c] += n[c];
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    ((N[i] /= l), (N[i + 1] /= l), (N[i + 2] /= l));
  }
  return N;
}

/** Conjugate gradients on a symmetric positive system given as sparse rows (Jacobi preconditioned). */
function solveCG(
  rows: Map<number, number>[],
  b: Float64Array,
  x: Float64Array,
  iters = 400,
): void {
  const n = b.length;
  const mul = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (const [j, w] of rows[i]) s += w * v[j];
      out[i] = s;
    }
  };
  const diag = new Float64Array(n).map((_, i) => rows[i].get(i) || 1);
  const r = new Float64Array(n);
  const Ax = new Float64Array(n);
  mul(x, Ax);
  for (let i = 0; i < n; i++) r[i] = b[i] - Ax[i];
  const z = r.map((v, i) => v / diag[i]);
  const p = Float64Array.from(z);
  let rz = r.reduce((s, v, i) => s + v * z[i], 0);
  const Ap = new Float64Array(n);
  const bn = Math.sqrt(b.reduce((s, v) => s + v * v, 0)) || 1;
  for (let it = 0; it < iters; it++) {
    mul(p, Ap);
    const pAp = p.reduce((s, v, i) => s + v * Ap[i], 0);
    if (!(pAp > 0)) break;
    const a = rz / pAp;
    let rr = 0;
    for (let i = 0; i < n; i++)
      ((x[i] += a * p[i]), (r[i] -= a * Ap[i]), (rr += r[i] * r[i]));
    if (Math.sqrt(rr) < 1e-10 * bn) break;
    for (let i = 0; i < n; i++) z[i] = r[i] / diag[i];
    const rz2 = r.reduce((s, v, i) => s + v * z[i], 0);
    const beta = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
}

/** Flatten a disk chart: Tutte on a circle, then ARAP. Returns u, v per local vertex (metres). */
function flatten(
  f: FixedMesh,
  L: Local,
  loop: number[],
  arapIters = 40,
  /** 0: as rigid as possible; up to 1: each face may also scale (as similar as possible), which
   * trades scale spread for less anisotropic stretch (the face chart, P7.10). */
  similar = 0,
): Float64Array {
  const P = f.positions;
  const n = L.vert.length;
  const at = (i: number): V3 => {
    const v = L.vert[i];
    return [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
  };
  const U = new Float64Array(n * 2);
  // boundary on a circle by arc length, radius from the perimeter
  const cum = [0];
  for (let k = 1; k <= loop.length; k++)
    cum.push(
      cum[k - 1] +
        Math.hypot(...sub(at(loop[k % loop.length]), at(loop[k - 1]))),
    );
  const per = cum[loop.length];
  const R = per / (2 * Math.PI);
  const onB = new Uint8Array(n);
  loop.forEach((v, k) => {
    const a = (2 * Math.PI * cum[k]) / per;
    U[v * 2] = R * Math.cos(a);
    U[v * 2 + 1] = R * Math.sin(a);
    onB[v] = 1;
  });
  // Tutte: uniform weights, interior solved
  const nbr: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < L.tri.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = L.tri[i + k],
        b = L.tri[i + ((k + 1) % 3)];
      nbr[a].add(b);
      nbr[b].add(a);
    }
  const inner = [...Array(n).keys()].filter((i) => !onB[i]);
  if (inner.length) {
    const idx = new Map(inner.map((v, i) => [v, i]));
    const rows = inner.map((v) => {
      const m = new Map<number, number>([[idx.get(v)!, nbr[v].size]]);
      for (const w of nbr[v])
        if (!onB[w]) m.set(idx.get(w)!, (m.get(idx.get(w)!) ?? 0) - 1);
      return m;
    });
    for (const c of [0, 1]) {
      const b = new Float64Array(inner.length);
      inner.forEach((v, i) => {
        for (const w of nbr[v]) if (onB[w]) b[i] += U[w * 2 + c];
      });
      const x = new Float64Array(inner.length);
      solveCG(rows, b, x, 2000);
      inner.forEach((v, i) => (U[v * 2 + c] = x[i]));
    }
  }
  // ARAP: each triangle's own flat shape, rotations fitted, then one cotangent system
  const nt = L.tri.length / 3;
  const ref: [number, number][][] = [];
  const cot: number[][] = [];
  for (let t = 0; t < nt; t++) {
    const a = at(L.tri[t * 3]),
      b = at(L.tri[t * 3 + 1]),
      c = at(L.tri[t * 3 + 2]);
    const e1 = sub(b, a);
    const l1 = Math.hypot(...e1) || 1e-12;
    const x = norm(e1);
    const e2 = sub(c, a);
    const nn = norm(cross(e1, e2));
    const y = cross(nn, x);
    const q: [number, number][] = [
      [0, 0],
      [l1, 0],
      [dot(e2, x), dot(e2, y)],
    ];
    ref.push(q);
    const ct = (i: number) => {
      const p0 = q[i],
        p1 = q[(i + 1) % 3],
        p2 = q[(i + 2) % 3];
      const u1 = [p1[0] - p0[0], p1[1] - p0[1]],
        u2 = [p2[0] - p0[0], p2[1] - p0[1]];
      const cr = Math.abs(u1[0] * u2[1] - u1[1] * u2[0]) || 1e-12;
      return Math.max(-50, Math.min(50, (u1[0] * u2[0] + u1[1] * u2[1]) / cr));
    };
    cot.push([ct(0), ct(1), ct(2)]); // cot at corner i, weights the opposite edge
  }
  // fixed Laplacian (pin vertex 0)
  const rows: Map<number, number>[] = Array.from(
    { length: n },
    () => new Map(),
  );
  for (let t = 0; t < nt; t++)
    for (let i = 0; i < 3; i++) {
      const a = L.tri[t * 3 + ((i + 1) % 3)],
        b = L.tri[t * 3 + ((i + 2) % 3)];
      const w = Math.max(1e-4, cot[t][i] / 2);
      rows[a].set(a, (rows[a].get(a) ?? 0) + w);
      rows[b].set(b, (rows[b].get(b) ?? 0) + w);
      rows[a].set(b, (rows[a].get(b) ?? 0) - w);
      rows[b].set(a, (rows[b].get(a) ?? 0) - w);
    }
  const pin = 0;
  const pinned = [U[pin * 2], U[pin * 2 + 1]];
  for (let i = 0; i < n; i++) {
    if (i === pin) {
      rows[i] = new Map([[i, 1]]);
      continue;
    }
    rows[i].delete(pin);
  }
  const folded = (X: Float64Array) => {
    let k = 0;
    let s = 0;
    for (let t = 0; t < nt; t++) {
      const [a, b, c] = [L.tri[t * 3], L.tri[t * 3 + 1], L.tri[t * 3 + 2]];
      const ar =
        (X[b * 2] - X[a * 2]) * (X[c * 2 + 1] - X[a * 2 + 1]) -
        (X[c * 2] - X[a * 2]) * (X[b * 2 + 1] - X[a * 2 + 1]);
      s += ar;
      if (ar <= 0) k++;
    }
    return s < 0 ? nt - k : k; // orientation of the whole chart may be either way round
  };
  // the chart's border edges: a fold-free disk overlaps itself only where its border crosses
  const edgeUse = new Map<string, [number, number, number]>();
  for (let t = 0; t < nt; t++)
    for (let i = 0; i < 3; i++) {
      const a = L.tri[t * 3 + i],
        b = L.tri[t * 3 + ((i + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      const e = edgeUse.get(k);
      if (e) e[2]++;
      else edgeUse.set(k, [a, b, 1]);
    }
  const border = [...edgeUse.values()].filter((e) => e[2] === 1);
  const crosses = (X: Float64Array) => {
    const side = (a: number, b: number, c: number) =>
      (X[b * 2] - X[a * 2]) * (X[c * 2 + 1] - X[a * 2 + 1]) -
      (X[b * 2 + 1] - X[a * 2 + 1]) * (X[c * 2] - X[a * 2]);
    let k = 0;
    for (let i = 0; i < border.length; i++)
      for (let j = i + 1; j < border.length; j++) {
        const [a, b] = border[i],
          [c, d] = border[j];
        if (a === c || a === d || b === c || b === d) continue;
        if (
          side(a, b, c) * side(a, b, d) < 0 &&
          side(c, d, a) * side(c, d, b) < 0
        )
          k++;
      }
    return k;
  };
  // the score of a layout: folds and border crossings both make it unusable; Tutte has neither
  const bad = (X: Float64Array) => folded(X) + crosses(X);
  let best = Float64Array.from(U);
  let bestBad = bad(U);
  for (let it = 0; it < arapIters; it++) {
    const R: [number, number, number, number][] = [];
    for (let t = 0; t < nt; t++) {
      const q = ref[t];
      // covariance S = sum w (u_i - u_j)(q_i - q_j)^T
      let s00 = 0,
        s01 = 0,
        s10 = 0,
        s11 = 0;
      for (let i = 0; i < 3; i++) {
        const a = (i + 1) % 3,
          b = (i + 2) % 3;
        const w = cot[t][i];
        const du = [
          U[L.tri[t * 3 + a] * 2] - U[L.tri[t * 3 + b] * 2],
          U[L.tri[t * 3 + a] * 2 + 1] - U[L.tri[t * 3 + b] * 2 + 1],
        ];
        const dq = [q[a][0] - q[b][0], q[a][1] - q[b][1]];
        s00 += w * du[0] * dq[0];
        s01 += w * du[0] * dq[1];
        s10 += w * du[1] * dq[0];
        s11 += w * du[1] * dq[1];
      }
      // the closest rotation (and with `similar`, the closest scale toward a similarity)
      const th = Math.atan2(s10 - s01, s00 + s11);
      let sc = 1;
      if (similar > 0) {
        let qq = 0;
        for (let i = 0; i < 3; i++) {
          const a = (i + 1) % 3,
            b = (i + 2) % 3;
          const dq = [q[a][0] - q[b][0], q[a][1] - q[b][1]];
          qq += cot[t][i] * (dq[0] * dq[0] + dq[1] * dq[1]);
        }
        const s = qq > 1e-20 ? Math.hypot(s00 + s11, s10 - s01) / qq : 1;
        sc = Math.pow(Math.min(4, Math.max(0.25, s)), similar);
      }
      R.push([
        sc * Math.cos(th),
        -sc * Math.sin(th),
        sc * Math.sin(th),
        sc * Math.cos(th),
      ]);
    }
    for (const c of [0, 1]) {
      const b = new Float64Array(n);
      for (let t = 0; t < nt; t++) {
        const q = ref[t];
        const r = R[t];
        for (let i = 0; i < 3; i++) {
          const a = (i + 1) % 3,
            bb = (i + 2) % 3;
          const w = Math.max(1e-4, cot[t][i] / 2);
          const dq = [q[a][0] - q[bb][0], q[a][1] - q[bb][1]];
          const rq =
            c === 0 ? r[0] * dq[0] + r[1] * dq[1] : r[2] * dq[0] + r[3] * dq[1];
          b[L.tri[t * 3 + a]] += w * rq;
          b[L.tri[t * 3 + bb]] -= w * rq;
        }
      }
      b[pin] = pinned[c];
      // move the pinned column to the right side
      for (let t = 0; t < nt; t++)
        for (let i = 0; i < 3; i++) {
          const a = L.tri[t * 3 + ((i + 1) % 3)],
            bb = L.tri[t * 3 + ((i + 2) % 3)];
          const w = Math.max(1e-4, cot[t][i] / 2);
          if (bb === pin && a !== pin) b[a] += w * pinned[c];
          if (a === pin && bb !== pin) b[bb] += w * pinned[c];
        }
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) x[i] = U[i * 2 + c];
      solveCG(rows, b, x, 600);
      for (let i = 0; i < n; i++) U[i * 2 + c] = x[i];
    }
    // keep the latest layout that is no worse than the best so far (later ones have less stretch)
    const b = bad(U);
    if (b <= bestBad) ((best = Float64Array.from(U)), (bestBad = b));
  }
  return best;
}

/** Stretch of one face: singular values of the map from its 3D shape to UV (any common scale). */
function svals(
  a: V3,
  b: V3,
  c: V3,
  ua: number[],
  ub: number[],
  uc: number[],
): [number, number, number] {
  const e1 = sub(b, a),
    e2 = sub(c, a);
  const x = norm(e1);
  const nn = norm(cross(e1, e2));
  const y = cross(nn, x);
  const q1 = [dot(e1, x), 0],
    q2 = [dot(e2, x), dot(e2, y)];
  const d1 = [ub[0] - ua[0], ub[1] - ua[1]],
    d2 = [uc[0] - ua[0], uc[1] - ua[1]];
  const det = q1[0] * q2[1] - q2[0] * q1[1];
  if (Math.abs(det) < 1e-18) return [1, 1, 0];
  // J = D Q^-1
  const i00 = q2[1] / det,
    i01 = -q2[0] / det,
    i10 = -q1[1] / det,
    i11 = q1[0] / det;
  const j00 = d1[0] * i00 + d2[0] * i10,
    j01 = d1[0] * i01 + d2[0] * i11;
  const j10 = d1[1] * i00 + d2[1] * i10,
    j11 = d1[1] * i01 + d2[1] * i11;
  const E = j00 * j00 + j10 * j10,
    G = j01 * j01 + j11 * j11,
    Fm = j00 * j01 + j10 * j11;
  const r = Math.sqrt((E - G) * (E - G) + 4 * Fm * Fm);
  const s1 = Math.sqrt(Math.max(0, (E + G + r) / 2)),
    s2 = Math.sqrt(Math.max(0, (E + G - r) / 2));
  return [s1, s2, Math.abs(det) / 2];
}

export interface BodyUVOptions {
  /** Atlas side in texels (default 2048). */
  size?: number;
  /** Texels between charts (default 12 at 2048, scaled with the size). */
  margin?: number;
  /** ARAP iterations per chart (default 40). */
  iterations?: number;
}

/**
 * The UV layout of a base body (both sexes share it: lay it out on the female base). Every face
 * corner gets u, v; the reply names each chart with its density, stretch and cuts.
 */
export function bodyUVs(f: FixedMesh, opts: BodyUVOptions = {}): BodyUV {
  const t0 = performance.now();
  const S = opts.size ?? 2048;
  const margin = opts.margin ?? Math.max(4, Math.round((12 * S) / 2048));
  const T = f.triangles;
  const P = f.positions;
  const nf = T.length / 3;
  // every chart statement, the right twins written out (index order: centre, left, right)
  const lefts = CHARTS.filter((c) => c.kind === "pair");
  const specs: (ChartSpec & { twin?: number })[] = [...CHARTS];
  for (const c of lefts)
    specs.push({
      ...c,
      name: c.name.replace(/^left_/, "right_"),
      leaves: c.leaves.map((l) =>
        l.replace(/^left_/, "right_").replace(/\+$/, "-"),
      ),
      ...(c.region ? { region: c.region.replace(/^left_/, "right_") } : {}),
      twin: specs.indexOf(c),
    });
  const chartOf = facesToCharts(f, specs);
  const N = vertexNormals(f);
  const lm = (name: string) => {
    const l = f.landmarks.find((x) => x.name === name);
    if (!l) throw new Error(`uv: no landmark ${name}`);
    const [a, b, c] = [T[l.face * 3], T[l.face * 3 + 1], T[l.face * 3 + 2]];
    return [0, 1, 2].map(
      (k) =>
        l.bary[0] * P[a * 3 + k] +
        l.bary[1] * P[b * 3 + k] +
        l.bary[2] * P[c * 3 + k],
    ) as V3;
  };
  // the back of the left hand (for "palm": seams on the palm side)
  const handBack = (): V3 => {
    const along = norm(sub(lm("left_tip_middle"), lm("left_wrist")));
    let back = norm(
      cross(along, sub(lm("left_knuckle_index"), lm("left_knuckle_little"))),
    );
    if (back[0] < 0) back = [-back[0], -back[1], -back[2]];
    // the back of the hand faces up in the rest pose
    if (back[1] < 0) back = [-back[0], -back[1], -back[2]];
    return back;
  };
  const uv = new Float32Array(nf * 6);
  // flatten the centre charts and the left charts; components of a chart are charts of their own
  interface Piece {
    spec: number;
    name: string;
    faces: number[];
    U: Float64Array;
    L: Local;
    cuts: number;
  }
  const pieces: Piece[] = [];
  for (let ci = 0; ci < specs.length; ci++) {
    const spec = specs[ci];
    if (spec.twin !== undefined) continue;
    const faces = [...Array(nf).keys()].filter((t) => chartOf[t] === ci);
    if (!faces.length) continue;
    // connected components over shared edges
    const comp = new Map<number, number>();
    const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    const byEdge = new Map<string, number[]>();
    for (const t of faces)
      for (let k = 0; k < 3; k++) {
        const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
        (byEdge.get(key) ?? byEdge.set(key, []).get(key)!).push(t);
      }
    let nc = 0;
    for (const t of faces) {
      if (comp.has(t)) continue;
      const st = [t];
      comp.set(t, nc);
      while (st.length) {
        const u = st.pop()!;
        for (let k = 0; k < 3; k++)
          for (const w of byEdge.get(
            ek(T[u * 3 + k], T[u * 3 + ((k + 1) % 3)]),
          )!)
            if (!comp.has(w)) (comp.set(w, nc), st.push(w));
      }
      nc++;
    }
    const hideDir: V3 =
      spec.hide === "palm"
        ? (([x, y, z]) => [-x, -y, -z] as V3)(handBack())
        : spec.hide === "sole"
          ? [0, -1, 0.2]
          : norm(spec.hide);
    const hideCost = (v: number) =>
      (1 -
        (N[v * 3] * hideDir[0] +
          N[v * 3 + 1] * hideDir[1] +
          N[v * 3 + 2] * hideDir[2])) /
      2;
    for (let c = 0; c < nc; c++) {
      const cf = faces.filter((t) => comp.get(t) === c);
      // single-face slivers stay out of the way: a component of under 3 faces goes with its chart anyway
      const cut = new Set<string>();
      let L = localMesh(f, cf, cut);
      let loops = boundaryLoops(L);
      if (!loops.length) {
        // a closed piece (an eyeball): slit open from its rearmost corner, three edges down its back
        const near = new Map<number, Set<number>>();
        for (const t of cf)
          for (let k = 0; k < 3; k++) {
            const a = T[t * 3 + k],
              b = T[t * 3 + ((k + 1) % 3)];
            (near.get(a) ?? near.set(a, new Set()).get(a)!).add(b);
            (near.get(b) ?? near.set(b, new Set()).get(b)!).add(a);
          }
        let v = [...near.keys()].reduce((a, b) =>
          P[b * 3 + 2] < P[a * 3 + 2] ? b : a,
        );
        const path = [v];
        for (let s = 0; s < 3; s++) {
          const next = [...near.get(v)!]
            .filter((w) => !path.includes(w))
            .reduce((a, b) => (P[b * 3 + 1] < P[a * 3 + 1] ? b : a));
          cut.add(ek(v, next));
          path.push((v = next));
        }
        L = localMesh(f, cf, cut);
        loops = boundaryLoops(L);
      }
      let guard = 0;
      while (loops.length > 1 && guard++ < 20) {
        const from = new Set(loops[0].map((v) => L.vert[v]));
        const to = new Set(
          loops
            .slice(1)
            .flat()
            .map((v) => L.vert[v]),
        );
        const path = seamPath(f, cf, from, to, hideCost, cut);
        if (path.length < 2) break;
        for (let k = 0; k + 1 < path.length; k++)
          cut.add(ek(path[k], path[k + 1]));
        L = localMesh(f, cf, cut);
        loops = boundaryLoops(L);
      }
      if (spec.slitTo) {
        // slit from the border to the tip along the hidden side
        const tipP = lm(spec.slitTo);
        let tip = -1;
        let bd = Infinity;
        for (const t of cf)
          for (let k = 0; k < 3; k++) {
            const v = T[t * 3 + k];
            const d = Math.hypot(
              P[v * 3] - tipP[0],
              P[v * 3 + 1] - tipP[1],
              P[v * 3 + 2] - tipP[2],
            );
            if (d < bd) ((bd = d), (tip = v));
          }
        const from = new Set(loops[0].map((v) => L.vert[v]));
        if (!from.has(tip)) {
          const path = seamPath(f, cf, from, new Set([tip]), hideCost, cut);
          // stop short of the tip, so the tip's fan stays whole
          for (let k = 0; k + 1 < path.length - 1; k++)
            cut.add(ek(path[k], path[k + 1]));
          L = localMesh(f, cf, cut);
          loops = boundaryLoops(L);
        }
      }
      if (loops.length !== 1)
        throw new Error(
          `uv: chart ${spec.name} is not a disk after cutting (${loops.length} borders)`,
        );
      const U = flatten(
        f,
        L,
        loops[0],
        opts.iterations ?? 40,
        spec.similar ?? 0,
      );
      pieces.push({
        spec: ci,
        name: nc > 1 ? `${spec.name}#${c}` : spec.name,
        faces: cf,
        U,
        L,
        cuts: cut.size,
      });
    }
  }
  // orient: centre charts with their midline vertical (top up), the rest to their smallest box
  interface Placed2 {
    piece: Piece;
    pts: Float64Array;
    w: number;
    h: number;
    scale: number;
  }
  const shaped: Placed2[] = [];
  for (const pc of pieces) {
    const spec = specs[pc.spec];
    const n = pc.L.vert.length;
    // the chart's own scale: UV length per metre over the chart (area based)
    let a3 = 0,
      a2 = 0;
    for (let i = 0; i < pc.L.tri.length; i += 3) {
      const [a, b, c] = [pc.L.tri[i], pc.L.tri[i + 1], pc.L.tri[i + 2]];
      const g = (j: number): V3 => [
        P[pc.L.vert[j] * 3],
        P[pc.L.vert[j] * 3 + 1],
        P[pc.L.vert[j] * 3 + 2],
      ];
      a3 += Math.hypot(...cross(sub(g(b), g(a)), sub(g(c), g(a)))) / 2;
      a2 +=
        Math.abs(
          (pc.U[b * 2] - pc.U[a * 2]) * (pc.U[c * 2 + 1] - pc.U[a * 2 + 1]) -
            (pc.U[c * 2] - pc.U[a * 2]) * (pc.U[b * 2 + 1] - pc.U[a * 2 + 1]),
        ) / 2;
    }
    const k = Math.sqrt(a3 / (a2 || 1)); // metres per UV unit
    const pts = new Float64Array(n * 2);
    for (let i = 0; i < n * 2; i++) pts[i] = pc.U[i] * k;
    // make the chart read from outside (counter-clockwise faces as seen in the atlas, v down)
    let sArea = 0;
    for (let i = 0; i < pc.L.tri.length; i += 3) {
      const [a, b, c] = [pc.L.tri[i], pc.L.tri[i + 1], pc.L.tri[i + 2]];
      sArea +=
        (pts[b * 2] - pts[a * 2]) * (pts[c * 2 + 1] - pts[a * 2 + 1]) -
        (pts[c * 2] - pts[a * 2]) * (pts[b * 2 + 1] - pts[a * 2 + 1]);
    }
    if (sArea > 0) for (let i = 0; i < n; i++) pts[i * 2] = -pts[i * 2];
    let angle = 0;
    if (spec.kind === "centre") {
      // midline vertices (x = 0) fitted by a line; that line turned to vertical, head up
      const mids = [...Array(n).keys()].filter(
        (i) => Math.abs(P[pc.L.vert[i] * 3]) < 1e-6,
      );
      const use = mids.length >= 2 ? mids : [...Array(n).keys()];
      let mx = 0,
        my = 0;
      for (const i of use) ((mx += pts[i * 2]), (my += pts[i * 2 + 1]));
      ((mx /= use.length), (my /= use.length));
      let sxx = 0,
        sxy = 0,
        syy = 0;
      for (const i of use) {
        const dx = pts[i * 2] - mx,
          dy = pts[i * 2 + 1] - my;
        ((sxx += dx * dx), (sxy += dx * dy), (syy += dy * dy));
      }
      const dirA = 0.5 * Math.atan2(2 * sxy, sxx - syy); // principal direction angle
      angle = Math.PI / 2 - dirA;
      // head up: the highest body point at the smallest v
      const rot = (i: number) => {
        const x = pts[i * 2] - mx,
          y = pts[i * 2 + 1] - my;
        return [
          x * Math.cos(angle) - y * Math.sin(angle),
          x * Math.sin(angle) + y * Math.cos(angle),
        ];
      };
      let top = 0;
      for (let i = 1; i < n; i++)
        if (P[pc.L.vert[i] * 3 + 1] > P[pc.L.vert[top] * 3 + 1]) top = i;
      let bot = 0;
      for (let i = 1; i < n; i++)
        if (P[pc.L.vert[i] * 3 + 1] < P[pc.L.vert[bot] * 3 + 1]) bot = i;
      if (rot(top)[1] > rot(bot)[1]) angle += Math.PI;
      const ca = Math.cos(angle),
        sa = Math.sin(angle);
      for (let i = 0; i < n; i++) {
        const x = pts[i * 2] - mx,
          y = pts[i * 2 + 1] - my;
        pts[i * 2] = x * ca - y * sa;
        pts[i * 2 + 1] = x * sa + y * ca;
      }
      // the body's left at +u: if the left side's mean sits at -u, mirror (keeps the faces' turn by flipping v too)
      let lu = 0;
      for (let i = 0; i < n; i++)
        if (P[pc.L.vert[i] * 3] > 1e-6) lu += pts[i * 2];
      if (lu < 0) for (let i = 0; i < n; i++) pts[i * 2] = -pts[i * 2];
      // centre on the midline: u of the midline vertices to 0
      let mu = 0;
      for (const i of use) mu += pts[i * 2];
      mu /= use.length;
      for (let i = 0; i < n; i++) pts[i * 2] -= mu;
    } else {
      let bestA = 0,
        bestArea = Infinity;
      for (let d = 0; d < 180; d += 2) {
        const a = (d * Math.PI) / 180,
          ca = Math.cos(a),
          sa = Math.sin(a);
        let x0 = Infinity,
          x1 = -Infinity,
          y0 = Infinity,
          y1 = -Infinity;
        for (let i = 0; i < n; i++) {
          const x = pts[i * 2] * ca - pts[i * 2 + 1] * sa,
            y = pts[i * 2] * sa + pts[i * 2 + 1] * ca;
          ((x0 = Math.min(x0, x)),
            (x1 = Math.max(x1, x)),
            (y0 = Math.min(y0, y)),
            (y1 = Math.max(y1, y)));
        }
        if ((x1 - x0) * (y1 - y0) < bestArea - 1e-12)
          ((bestArea = (x1 - x0) * (y1 - y0)), (bestA = a));
      }
      const ca = Math.cos(bestA),
        sa = Math.sin(bestA);
      for (let i = 0; i < n; i++) {
        const x = pts[i * 2],
          y = pts[i * 2 + 1];
        pts[i * 2] = x * ca - y * sa;
        pts[i * 2 + 1] = x * sa + y * ca;
      }
    }
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let i = 0; i < n; i++)
      ((x0 = Math.min(x0, pts[i * 2])),
        (x1 = Math.max(x1, pts[i * 2])),
        (y0 = Math.min(y0, pts[i * 2 + 1])),
        (y1 = Math.max(y1, pts[i * 2 + 1])));
    if (spec.kind === "centre") {
      const hw = Math.max(-x0, x1);
      for (let i = 0; i < n; i++) pts[i * 2 + 1] -= y0;
      shaped.push({ piece: pc, pts, w: hw, h: y1 - y0, scale: spec.factor });
    } else {
      for (let i = 0; i < n; i++) ((pts[i * 2] -= x0), (pts[i * 2 + 1] -= y0));
      shaped.push({
        piece: pc,
        pts,
        w: x1 - x0,
        h: y1 - y0,
        scale: spec.factor,
      });
    }
  }
  // pack the right half of the atlas (u from 0.5 to 1): centre half-charts down the centre line,
  // the left charts beside them; the largest base density that fits
  const half = S / 2;
  // raster packing on cells of `cell` texels over the right half: each chart's footprint (its
  // triangles grown by half the margin), centre charts first down the centre line, then the pair
  // charts largest first at the first free place from the top, lying or turned a quarter
  const cell = Math.max(2, Math.round(S / 512));
  const GW = Math.floor(half / cell),
    GH = Math.floor(S / cell);
  const footprintOf = (
    s: Placed2,
    d: number,
    rot: boolean,
    centre: boolean,
  ) => {
    const sc = d * s.scale;
    const w = (rot ? s.h : s.w) * sc,
      h = (rot ? s.w : s.h) * sc;
    const wc = Math.ceil((w + margin) / cell) + 1,
      hc = Math.ceil((h + margin) / cell) + 1;
    const g = new Uint8Array(wc * hc);
    const grow = margin / 2;
    const L = s.piece.L;
    for (let i = 0; i < L.tri.length; i += 3) {
      const p = [0, 1, 2].map((k) => {
        let x = s.pts[L.tri[i + k] * 2] * sc,
          y = s.pts[L.tri[i + k] * 2 + 1] * sc;
        if (rot) [x, y] = [y, s.w * sc - x];
        return [x + (centre ? 0 : grow), y + grow];
      });
      const x0 = Math.min(...p.map((q) => q[0])) - grow,
        x1 = Math.max(...p.map((q) => q[0])) + grow;
      const y0 = Math.min(...p.map((q) => q[1])) - grow,
        y1 = Math.max(...p.map((q) => q[1])) + grow;
      // conservative: the triangle's box (charts are made of many small triangles)
      for (
        let y = Math.max(0, Math.floor(y0 / cell));
        y <= Math.min(hc - 1, Math.floor(y1 / cell));
        y++
      )
        for (
          let x = Math.max(0, Math.floor(x0 / cell));
          x <= Math.min(wc - 1, Math.floor(x1 / cell));
          x++
        )
          g[y * wc + x] = 1;
    }
    return { wc, hc, g };
  };
  const tryPack = (d: number, order = 0) => {
    const grid = new Uint8Array(GW * GH);
    const fits = (
      fp: { wc: number; hc: number; g: Uint8Array },
      ox: number,
      oy: number,
    ) => {
      if (ox + fp.wc > GW || oy + fp.hc > GH) return false;
      for (let y = 0; y < fp.hc; y++)
        for (let x = 0; x < fp.wc; x++)
          if (fp.g[y * fp.wc + x] && grid[(oy + y) * GW + ox + x]) return false;
      return true;
    };
    const mark = (
      fp: { wc: number; hc: number; g: Uint8Array },
      ox: number,
      oy: number,
    ) => {
      for (let y = 0; y < fp.hc; y++)
        for (let x = 0; x < fp.wc; x++)
          if (fp.g[y * fp.wc + x]) grid[(oy + y) * GW + ox + x] = 1;
    };
    // the centre charts stack down the centre line, which binds the density; a few stacking orders
    // are tried (as stated, largest first, tallest first, smallest first) and the densest is kept
    const area = (s: Placed2) => s.w * s.h * s.scale * s.scale;
    const cs0 = shaped.filter((s) => specs[s.piece.spec].kind === "centre");
    const cs =
      order === 0
        ? cs0
        : [...cs0].sort((a, b) =>
            order === 1
              ? area(b) - area(a)
              : order === 2
                ? b.h * b.scale - a.h * a.scale
                : area(a) - area(b),
          );
    const ps = shaped
      .filter((s) => specs[s.piece.spec].kind !== "centre")
      .sort(
        (a, b) => b.w * b.h * b.scale * b.scale - a.w * a.h * a.scale * a.scale,
      );
    const where = new Map<Placed2, { x: number; y: number; rot: boolean }>();
    // centre charts: their right half (u >= 0) on the centre line, stacked top down where they fit
    for (const s of cs) {
      // the right half's footprint: points with x >= 0 (mirrored left half has the same extent)
      const sc = d * s.scale;
      const half2: Placed2 = {
        ...s,
        pts: s.pts.map((v, i) => (i % 2 === 0 ? Math.abs(v) : v)),
      };
      const fp = footprintOf(half2, d, false, true);
      let placed = false;
      for (let oy = 0; oy + fp.hc <= GH && !placed; oy++)
        if (fits(fp, 0, oy)) {
          mark(fp, 0, oy);
          where.set(s, { x: 0, y: oy * cell + margin / 2, rot: false });
          placed = true;
        }
      if (!placed) return null;
      void sc;
    }
    for (const s of ps) {
      let best: {
        x: number;
        y: number;
        rot: boolean;
        fp: ReturnType<typeof footprintOf>;
      } | null = null;
      for (const rot of [false, true]) {
        const fp = footprintOf(s, d, rot, false);
        search: for (let oy = 0; oy + fp.hc <= GH; oy++) {
          if (best && oy >= best.y) break;
          for (let ox = 0; ox + fp.wc <= GW; ox++)
            if (fits(fp, ox, oy)) {
              best = { x: ox, y: oy, rot, fp };
              break search;
            }
        }
      }
      if (!best) return null;
      mark(best.fp, best.x, best.y);
      where.set(s, {
        x: best.x * cell + margin / 2,
        y: best.y * cell + margin / 2,
        rot: best.rot,
      });
    }
    return where;
  };
  let d = 0;
  let bestOrder = 0;
  for (let order = 0; order < 4; order++) {
    let lo = 50,
      hi = 20000;
    for (let it = 0; it < 24; it++) {
      const mid = Math.sqrt(lo * hi);
      if (tryPack(mid, order)) lo = mid;
      else hi = mid;
    }
    if (lo > d * 1.001) ((d = lo), (bestOrder = order));
  }
  const where = tryPack(d, bestOrder)!;
  // write the UVs: right half for the left side, mirrored for the right side
  const T2 = new Map<string, number>(); // sorted vertex triple -> face
  for (let t = 0; t < nf; t++)
    T2.set(
      [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].sort((a, b) => a - b).join(","),
      t,
    );
  const writeFace = (t: number, uvs: number[][]) => {
    for (let k = 0; k < 3; k++)
      ((uv[t * 6 + k * 2] = uvs[k][0]), (uv[t * 6 + k * 2 + 1] = uvs[k][1]));
  };
  const out: ChartReport[] = [];
  const outChartOf = new Uint32Array(nf);
  for (const s of shaped) {
    const pc = s.piece;
    const spec = specs[pc.spec];
    const wh = where.get(s)!;
    const sc = d * s.scale;
    const pos = (i: number): [number, number] => {
      let x = s.pts[i * 2] * sc,
        y = s.pts[i * 2 + 1] * sc;
      if (wh.rot) [x, y] = [y, s.w * sc - x];
      return [(half + wh.x + x) / S, (wh.y + y) / S];
    };
    const ri = out.length;
    out.push(
      report(spec.name === pc.name ? pc.name : pc.name, pc.faces, (t, k) =>
        pos(pc.L.tri[pc.faces.indexOf(t) * 3 + k]),
      ),
    );
    for (let fi = 0; fi < pc.faces.length; fi++) {
      const t = pc.faces[fi];
      writeFace(
        t,
        [0, 1, 2].map((k) => pos(pc.L.tri[fi * 3 + k])),
      );
      outChartOf[t] = ri;
    }
    if (spec.kind === "centre") {
      // the chart covers both sides already (its left half at u > 0.5)
      continue;
    }
    // the right twin: the mirrored face takes the mirrored UVs
    const rname = pc.name.replace(/^left_/, "right_");
    const rfaces: number[] = [];
    for (let fi = 0; fi < pc.faces.length; fi++) {
      const t = pc.faces[fi];
      const m = [0, 1, 2].map((k) => f.mirror[T[t * 3 + k]]);
      const mt = T2.get([...m].sort((a, b) => a - b).join(","));
      if (mt === undefined)
        throw new Error(`uv: face ${t} of ${pc.name} has no mirrored face`);
      if (mt === t) continue; // a face across the midline stays with the left chart
      rfaces.push(mt);
      const uvs = [0, 1, 2].map((k) => {
        const p = pos(pc.L.tri[fi * 3 + k]);
        return [1 - p[0], p[1]];
      });
      // corner k of t mirrors to the corner of mt holding m[k]
      const per: number[][] = [[], [], []];
      for (let k = 0; k < 3; k++)
        per[[0, 1, 2].find((j) => T[mt * 3 + j] === m[k])!] = uvs[k];
      writeFace(mt, per);
    }
    const ri2 = out.length;
    out.push(
      report(rname, rfaces, (t, k) => [
        uv[t * 6 + k * 2],
        uv[t * 6 + k * 2 + 1],
      ]),
    );
    for (const t of rfaces) outChartOf[t] = ri2;
  }
  function report(
    name: string,
    faces: number[],
    uvAt: (t: number, k: number) => [number, number],
  ): ChartReport {
    let a3 = 0,
      a2 = 0;
    const per: { s1: number; s2: number; a: number }[] = [];
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    let fold = 0;
    let signSum = 0;
    const signs: number[] = [];
    for (const t of faces) {
      const g = (k: number): V3 => [
        P[T[t * 3 + k] * 3],
        P[T[t * 3 + k] * 3 + 1],
        P[T[t * 3 + k] * 3 + 2],
      ];
      const u = [0, 1, 2].map((k) => uvAt(t, k).map((x) => x * S));
      for (const p of u)
        ((x0 = Math.min(x0, p[0])),
          (x1 = Math.max(x1, p[0])),
          (y0 = Math.min(y0, p[1])),
          (y1 = Math.max(y1, p[1])));
      const [s1, s2, ar] = svals(g(0), g(1), g(2), u[0], u[1], u[2]);
      per.push({ s1, s2, a: ar });
      a3 += ar;
      const sa =
        (u[1][0] - u[0][0]) * (u[2][1] - u[0][1]) -
        (u[2][0] - u[0][0]) * (u[1][1] - u[0][1]);
      a2 += Math.abs(sa) / 2;
      signs.push(Math.sign(sa));
      signSum += Math.sign(sa);
    }
    for (const s of signs) if (s !== Math.sign(signSum || 1)) fold++;
    const dens = Math.sqrt(a2 / (a3 || 1));
    let st = 0,
      worst = 1,
      spread = 0;
    for (const p of per) {
      const an = p.s2 > 0 ? p.s1 / p.s2 : 99;
      st += an * p.a;
      worst = Math.max(worst, an);
      spread +=
        Math.abs(Math.log2(Math.max(1e-9, Math.sqrt(p.s1 * p.s2)) / dens)) *
        p.a;
    }
    return {
      name,
      faces: faces.length,
      density: Math.round(dens),
      stretch: +(st / (a3 || 1)).toFixed(3),
      worst: +worst.toFixed(2),
      scaleSpread: +(spread / (a3 || 1)).toFixed(3),
      cuts:
        pieces.find((p) => p.name === name.replace(/^right_/, "left_"))?.cuts ??
        0,
      folded: fold,
      box: [
        Math.floor(x0),
        Math.floor(y0),
        Math.ceil(x1 - x0),
        Math.ceil(y1 - y0),
      ],
    };
  }
  return {
    size: S,
    uv,
    chartOf: outChartOf,
    charts: out,
    margin,
    ms: Math.round(performance.now() - t0),
  };
}

/** Reply lines: one per chart kind (left and right reported once), densities at the atlas size. */
export function uvLines(b: BodyUV): string[] {
  const lines = [
    `body uv: ${b.charts.length} charts on ${b.size} x ${b.size}, margin ${b.margin} texels, ${b.ms} ms.`,
  ];
  for (const c of b.charts) {
    if (c.name.startsWith("right_")) continue;
    lines.push(
      `  ${c.name}: ${c.faces} faces, ${c.density} texels/m, stretch ${c.stretch} (worst ${c.worst}), scale spread ${c.scaleSpread}, ${c.cuts} seam edges, ${c.folded} folded`,
    );
  }
  return lines;
}

/** UVs onto a frozen mesh's carried data (a copy; the base keeps its own). */
export function withUVs<M extends FixedMesh>(f: M, b: BodyUV): M {
  if (b.uv.length !== f.triangles.length * 2)
    throw new Error(
      `uv: layout has ${b.uv.length / 6} faces, the body ${f.triangles.length / 3}`,
    );
  return { ...f, carried: { ...f.carried, uv: Float32Array.from(b.uv) } };
}

void regionVertices;
