// P0.15 head slice: trial code, not product code.
// Seeded faceting on a closed dense mesh, done as half-edge collapses onto seed vertices:
// the corners are a subset of the dense vertices, every facet is one triangle (planar by
// construction), creases and the symmetry plane are kept as lines, closure is kept by the
// link condition. Then flips for angles, a sliver pass, and an optional free relax.
import fs from "node:fs";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";

export type V3 = [number, number, number];

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const dist = (a: V3, b: V3): number => len(sub(a, b));

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export interface Dense {
  P: V3[];
  T: number[]; // triangles, ccw from outside
  base: number; // vertices below this index are base (source) vertices; above are cap centres
  cap: Set<number>; // cap centre vertices
}

/** Read an all-quad OBJ, split quads, close each open loop with a flat fan to its centre. */
export function loadClosed(file: string): Dense & { apexIn: number } {
  let best: (Dense & { apexIn: number }) | null = null, bf = Infinity;
  for (const off of [0, 0.01, 0.02, 0.03, 0.04, 0.06, 0.08, -0.01, -0.02]) {
    const d = loadCapped(file, off);
    const r = checkMesh(makeMesh({ positions: d.P.flat(), triangles: d.T }));
    const f = Object.values(r.counts).reduce((a, b) => a + b, 0);
    if (process.env.P015_DEBUG) console.log("apex", off, f);
    if (f === 0) return { ...d, apexIn: off };
    if (f < bf) ((bf = f), (best = { ...d, apexIn: off }));
  }
  return best!;
}

function loadCapped(file: string, apexIn: number): Dense {
  const P: V3[] = [];
  const T: number[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "v") P.push([+w[1], +w[2], +w[3]]);
    else if (w[0] === "f") {
      const f = w.slice(1).map((s) => parseInt(s, 10) - 1);
      for (let i = 1; i + 1 < f.length; i++) T.push(f[0], f[i], f[i + 1]);
    }
  }
  const base = P.length;
  // open edges: directed edge with no twin
  const he = new Map<string, number>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) he.set(T[t + k] + "," + T[t + ((k + 1) % 3)], t);
  const next = new Map<number, number>();
  for (const key of he.keys()) {
    const [a, b] = key.split(",").map(Number);
    if (!he.has(b + "," + a)) next.set(b, a); // loop runs opposite to the triangle edge
  }
  const cap = new Set<number>();
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v)) {
      seen.add(v);
      loop.push(v);
      v = next.get(v)!;
    }
    if (loop.length < 40) {
      // small openings (eyes, lip seam): fan to the loop centre (one new point, not a base vertex)
      let c: V3 = [0, 0, 0];
      for (const i of loop) c = add(c, P[i]);
      c = scl(c, 1 / loop.length);
      const ci = P.length;
      P.push(c);
      cap.add(ci);
      for (let i = 0; i < loop.length; i++) T.push(loop[i], loop[(i + 1) % loop.length], ci);
      continue;
    }
    // the cut (neck): fan to an apex pushed into the head by apexIn (m) along the loop's normal
    let nn: V3 = [0, 0, 0];
    for (let i = 0; i < loop.length; i++) {
      const a = P[loop[i]], b = P[loop[(i + 1) % loop.length]];
      nn = add(nn, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
    }
    nn = norm(nn);
    let c: V3 = [0, 0, 0];
    for (const i of loop) c = add(c, P[i]);
    c = add(scl(c, 1 / loop.length), scl(nn, -apexIn));
    const ci = P.length;
    P.push(c);
    cap.add(ci);
    for (let i = 0; i < loop.length; i++) T.push(loop[i], loop[(i + 1) % loop.length], ci);
  }
  return { P, T, base, cap };
}

/** Mirror map across x = 0 by nearest position (tolerance in metres). -1 if none. */
export function mirrorMap(P: V3[], tol = 0.0015): { M: number[]; worst: number; missing: number } {
  const cell = 0.004;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) =>
    Math.floor(x / cell) + "," + Math.floor(y / cell) + "," + Math.floor(z / cell);
  P.forEach((p, i) => {
    const k = key(p[0], p[1], p[2]);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const M: number[] = [];
  let worst = 0;
  let missing = 0;
  P.forEach((p, i) => {
    const q: V3 = [-p[0], p[1], p[2]];
    let best = -1;
    let bd = tol;
    const cx = Math.floor(q[0] / cell), cy = Math.floor(q[1] / cell), cz = Math.floor(q[2] / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(cx + dx + "," + (cy + dy) + "," + (cz + dz)) ?? []) {
            const d = dist(q, P[j]);
            if (d < bd) {
              bd = d;
              best = j;
            }
          }
    if (best < 0) missing++;
    else worst = Math.max(worst, bd);
    M.push(best);
  });
  return { M, worst, missing };
}

export function triNormal(P: V3[], a: number, b: number, c: number): V3 {
  return norm(cross(sub(P[b], P[a]), sub(P[c], P[a])));
}
export function triArea(P: V3[], a: number, b: number, c: number): number {
  return len(cross(sub(P[b], P[a]), sub(P[c], P[a]))) / 2;
}
export function minAngle(P: V3[], a: number, b: number, c: number): number {
  const ang = (o: V3, p: V3, q: V3) => {
    const u = sub(p, o), v = sub(q, o);
    const d = dot(u, v) / ((len(u) * len(v)) || 1);
    return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
  };
  return Math.min(ang(P[a], P[b], P[c]), ang(P[b], P[c], P[a]), ang(P[c], P[a], P[b]));
}

export function validity(P: V3[], T: number[]): { ok: boolean; message: string } {
  const r = checkMesh(makeMesh({ positions: P.flat(), triangles: T }));
  return { ok: r.ok, message: r.message };
}

const ek = (a: number, b: number) => (a < b ? a + "," + b : b + "," + a);

/** Edges whose dihedral angle is over `deg` degrees. */
export function sharpEdges(P: V3[], T: number[], deg: number): Set<string> {
  const m = new Map<string, number[]>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t + k], T[t + ((k + 1) % 3)]);
      (m.get(key) ?? m.set(key, []).get(key)!).push(t / 3);
    }
  const out = new Set<string>();
  const c = Math.cos((deg * Math.PI) / 180);
  for (const [key, ts] of m) {
    if (ts.length !== 2) continue;
    const n0 = triNormal(P, T[ts[0] * 3], T[ts[0] * 3 + 1], T[ts[0] * 3 + 2]);
    const n1 = triNormal(P, T[ts[1] * 3], T[ts[1] * 3 + 1], T[ts[1] * 3 + 2]);
    if (dot(n0, n1) < c) out.add(key);
  }
  return out;
}

/** Shortest path over dense edges between two vertices. */
export function pathBetween(P: V3[], T: number[], a: number, b: number): number[] {
  const nb: number[][] = P.map(() => []);
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) nb[T[t + k]].push(T[t + ((k + 1) % 3)]);
  const D = new Float64Array(P.length).fill(Infinity);
  const prev = new Int32Array(P.length).fill(-1);
  D[a] = 0;
  const open = new Set<number>([a]);
  while (open.size) {
    let v = -1, best = Infinity;
    for (const o of open) if (D[o] < best) ((best = D[o]), (v = o));
    open.delete(v);
    if (v === b) break;
    for (const w of nb[v]) {
      const d = D[v] + dist(P[v], P[w]);
      if (d < D[w]) {
        D[w] = d;
        prev[w] = v;
        open.add(w);
      }
    }
  }
  const out: number[] = [];
  for (let v = b; v >= 0; v = prev[v]) out.push(v);
  return out.reverse();
}

export function nearestVertex(P: V3[], p: V3, limit = Infinity): number {
  let best = -1, bd = Infinity;
  for (let i = 0; i < Math.min(P.length, limit); i++) {
    const d = dist(P[i], p);
    if (d < bd) ((bd = d), (best = i));
  }
  return best;
}

export interface Box {
  min: V3;
  max: V3;
  size: number; // facet size (m)
  name: string;
}

export interface FacetOpts {
  size: number; // default facet size (m)
  uneven: number; // 0..1
  seed: number;
  creaseDeg: number; // dense dihedral over this is kept as a crease (0 = none)
  boxes?: Box[]; // first containing box wins
  sizeFn?: (p: V3) => number; // instead of boxes
  noSeeds?: (p: V3) => boolean; // places that get only the stated points (rings, lines) as corners
  lines?: V3[][]; // stated crease polylines (points in metres, snapped to the dense mesh)
  facets?: V3[][]; // stated triangles: corners in metres; edges become crease lines; inside gets no seeds
  symmetry: boolean;
  minAngle: number; // degrees
  relax: boolean; // free corners (moved off the base vertices)
}

export interface FacetResult {
  P: V3[];
  T: number[];
  corners: number[]; // dense index of each output vertex
  stats: Record<string, number | string | boolean>;
}

function sizeAt(o: FacetOpts, p: V3): number {
  if (o.sizeFn) return o.sizeFn(p);
  for (const b of o.boxes ?? [])
    if (p[0] >= b.min[0] && p[0] <= b.max[0] && p[1] >= b.min[1] && p[1] <= b.max[1] && p[2] >= b.min[2] && p[2] <= b.max[2])
      return b.size;
  return o.size;
}

function inTri(p: V3, a: V3, b: V3, c: V3, n: V3): boolean {
  const s = (u: V3, v: V3) => dot(cross(sub(v, u), sub(p, u)), n) >= 0;
  return s(a, b) && s(b, c) && s(c, a);
}

/** Facet; if the result is not valid, halve the facet size in a 2 cm box round each fault and run again. */
export function facetValid(d: Dense, o: FacetOpts, tries = 4): FacetResult {
  let opts = o;
  let r = facet(d, opts);
  let repairs = 0;
  const t0 = performance.now();
  while (!r.stats.valid && repairs < tries) {
    const rep = checkMesh(makeMesh({ positions: r.P.flat(), triangles: r.T }), { listLimit: 60 });
    const at = rep.faults.map((f) => f.at as V3);
    const prev = opts;
    const boxes: Box[] = [];
    for (const p of at) {
      const ps = o.symmetry ? [p, [-p[0], p[1], p[2]] as V3] : [p];
      for (const q of ps) boxes.push({ name: "repair", min: [q[0] - 0.01, q[1] - 0.01, q[2] - 0.01], max: [q[0] + 0.01, q[1] + 0.01, q[2] + 0.01], size: 0 });
    }
    const inner = (p: V3) => sizeAt(prev, p);
    opts = {
      ...prev,
      sizeFn: (p: V3) => {
        const s = inner(p);
        return boxes.some((b) => p[0] >= b.min[0] && p[0] <= b.max[0] && p[1] >= b.min[1] && p[1] <= b.max[1] && p[2] >= b.min[2] && p[2] <= b.max[2]) ? s * 0.5 : s;
      },
    };
    r = facet(d, opts);
    repairs++;
  }
  r.stats.repairs = repairs;
  r.stats.ms = (r.stats.ms as number) + Math.round(performance.now() - t0);
  return r;
}

export function facet(d: Dense, o: FacetOpts): FacetResult {
  const t0 = performance.now();
  const P = d.P.map((p) => [...p] as V3);
  const n = P.length;
  const T = d.T.slice();
  const nt = T.length / 3;
  const alive = new Uint8Array(nt).fill(1);
  const vt: Set<number>[] = P.map(() => new Set());
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) vt[T[t * 3 + k]].add(t);
  const vnorm: V3[] = P.map(() => [0, 0, 0]);
  for (let t = 0; t < nt; t++) {
    const nn = cross(sub(P[T[t * 3 + 1]], P[T[t * 3]]), sub(P[T[t * 3 + 2]], P[T[t * 3]]));
    for (let k = 0; k < 3; k++) vnorm[T[t * 3 + k]] = add(vnorm[T[t * 3 + k]], nn);
  }
  for (let i = 0; i < n; i++) vnorm[i] = norm(vnorm[i]);

  // symmetry
  let M: number[] = P.map((_, i) => i);
  let symWorst = 0;
  if (o.symmetry) {
    const mm = mirrorMap(P);
    M = mm.M.map((j, i) => (j < 0 ? i : j));
    symWorst = mm.worst;
  }
  const centre = (i: number) => o.symmetry && M[i] === i;

  // crease edges
  const crease = new Set<string>(o.creaseDeg > 0 ? sharpEdges(P, T, o.creaseDeg) : []);
  const denseCrease = crease.size;
  const addPath = (pts: V3[]) => {
    const ids = pts.map((p) => nearestVertex(P, p));
    for (let i = 0; i + 1 < ids.length; i++) {
      const path = pathBetween(P, T, ids[i], ids[i + 1]);
      for (let k = 0; k + 1 < path.length; k++) crease.add(ek(path[k], path[k + 1]));
    }
    return ids;
  };
  const forced = new Set<number>();
  const blocked = new Uint8Array(n); // inside stated facets: never a seed
  const lineSets = [...(o.lines ?? [])];
  if (o.symmetry) for (const l of o.lines ?? []) if (l.some((p) => Math.abs(p[0]) > 1e-4)) lineSets.push(l.map((p) => [-p[0], p[1], p[2]] as V3));
  const statedEnds = new Set<number>();
  for (const l of lineSets) for (const id of addPath(l)) (forced.add(id), statedEnds.add(id));
  const facetSets = [...(o.facets ?? [])];
  if (o.symmetry) for (const f of o.facets ?? []) if (f.some((p) => Math.abs(p[0]) > 1e-4)) facetSets.push(f.map((p) => [-p[0], p[1], p[2]] as V3));
  for (const f of facetSets) {
    const ids = addPath([...f, f[0]]);
    for (const id of ids) forced.add(id);
    const [a, b, c] = ids.slice(0, 3).map((i) => P[i]);
    const nn = norm(cross(sub(b, a), sub(c, a)));
    for (let i = 0; i < n; i++) {
      // inside the stated triangle (projected along its normal, near its plane)
      const q = P[i];
      if (Math.abs(dot(sub(q, a), nn)) < 0.012 && inTri(q, a, b, c, nn)) blocked[i] = 1;
    }
  }
  // symmetry plane as a crease
  if (o.symmetry)
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k], b = T[t * 3 + ((k + 1) % 3)];
        if (centre(a) && centre(b)) crease.add(ek(a, b));
      }
  const creaseDeg = (v: number) => {
    let c = 0;
    for (const t of vt[v]) for (let k = 0; k < 3; k++) {
      const w = T[t * 3 + k];
      if (w !== v && crease.has(ek(v, w))) c++;
    }
    return c / 2; // each edge seen from two triangles
  };
  for (let i = 0; i < n; i++) {
    const c = creaseDeg(i);
    if (c >= 3) forced.add(i); // crease junctions (ends of found creases may shorten; stated points are forced above)
  }
  for (const i of [...forced]) {
    blocked[i] = 0;
    if (o.symmetry) forced.add(M[i]);
  }

  // seeds: forced, then crease vertices, then the rest; dart throwing with per-seed radius
  const rand = rng(o.seed);
  const isSeed = new Uint8Array(n);
  const seeds: number[] = [];
  const rad = new Float64Array(n);
  for (let i = 0; i < n; i++) rad[i] = sizeAt(o, P[i]) * (1 - 0.45 * o.uneven + 1.2 * o.uneven * rand());
  if (o.symmetry) for (let i = 0; i < n; i++) if (P[i][0] < 0 && M[i] !== i) rad[i] = rad[M[i]];
  const cell = 0.01;
  const grid = new Map<string, number[]>();
  const gk = (p: V3) => Math.floor(p[0] / cell) + "," + Math.floor(p[1] / cell) + "," + Math.floor(p[2] / cell);
  const place = (i: number) => {
    if (isSeed[i]) return;
    isSeed[i] = 1;
    seeds.push(i);
    const k = gk(P[i]);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  };
  const free = (i: number, r: number) => {
    const R = Math.ceil(r / cell);
    const cx = Math.floor(P[i][0] / cell), cy = Math.floor(P[i][1] / cell), cz = Math.floor(P[i][2] / cell);
    for (let dx = -R; dx <= R; dx++)
      for (let dy = -R; dy <= R; dy++)
        for (let dz = -R; dz <= R; dz++)
          for (const j of grid.get(cx + dx + "," + (cy + dy) + "," + (cz + dz)) ?? [])
            if (dist(P[i], P[j]) < Math.min(r, rad[j]) && dot(vnorm[i], vnorm[j]) > 0.2) return false;
    return true;
  };
  for (const i of forced) place(i);
  const order = [...Array(n).keys()].filter((i) => !o.symmetry || P[i][0] >= -1e-6);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const creaseV = order.filter((i) => creaseDeg(i) > 0);
  for (const pass of [creaseV, order])
    for (const i of pass) {
      if (isSeed[i] || blocked[i] || d.cap.has(i) || o.noSeeds?.(P[i])) continue;
      const r = pass === creaseV ? rad[i] * 0.7 : rad[i];
      if (free(i, r)) {
        place(i);
        if (o.symmetry && M[i] !== i) place(M[i]);
      }
    }

  // quadrics (area-weighted planes of the original triangles)
  const Q: Float64Array[] = P.map(() => new Float64Array(10));
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const nn = triNormal(P, a, b, c);
    const w = triArea(P, a, b, c);
    const dd = -dot(nn, P[a]);
    const q = [nn[0] * nn[0], nn[0] * nn[1], nn[0] * nn[2], nn[0] * dd, nn[1] * nn[1], nn[1] * nn[2], nn[1] * dd, nn[2] * nn[2], nn[2] * dd, dd * dd];
    for (const v of [a, b, c]) for (let k = 0; k < 10; k++) Q[v][k] += q[k] * w;
  }
  const qerr = (q: Float64Array, p: V3) =>
    q[0] * p[0] * p[0] + 2 * q[1] * p[0] * p[1] + 2 * q[2] * p[0] * p[2] + 2 * q[3] * p[0] +
    q[4] * p[1] * p[1] + 2 * q[5] * p[1] * p[2] + 2 * q[6] * p[1] + q[7] * p[2] * p[2] + 2 * q[8] * p[2] + q[9];

  const nbrs = (v: number) => {
    const s = new Set<number>();
    for (const t of vt[v]) for (let k = 0; k < 3; k++) s.add(T[t * 3 + k]);
    s.delete(v);
    return s;
  };

  // can v collapse onto u? returns min angle of the new triangles, or -1
  const tryCollapse = (v: number, u: number): number => {
    const shared = [...vt[v]].filter((t) => vt[u].has(t));
    if (shared.length !== 2) return -1;
    const opp = new Set<number>();
    for (const t of shared) for (let k = 0; k < 3; k++) opp.add(T[t * 3 + k]);
    opp.delete(v);
    opp.delete(u);
    const nu = nbrs(u);
    for (const w of nbrs(v)) if (w !== u && nu.has(w) && !opp.has(w)) return -1;
    if (vt[v].size <= 3 || vt[u].size <= 3) return -1;
    let worst = 180;
    for (const t of vt[v]) {
      if (shared.includes(t)) continue;
      const tri = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      const n0 = triNormal(P, tri[0], tri[1], tri[2]);
      const nt2 = tri.map((x) => (x === v ? u : x));
      if (triArea(P, nt2[0], nt2[1], nt2[2]) < 1e-10) return -1;
      const n1 = triNormal(P, nt2[0], nt2[1], nt2[2]);
      if (dot(n0, n1) < 0.2) return -1;
      worst = Math.min(worst, minAngle(P, nt2[0], nt2[1], nt2[2]));
    }
    return worst;
  };
  const doCollapse = (v: number, u: number) => {
    for (const t of [...vt[v]]) {
      if (vt[u].has(t)) {
        alive[t] = 0;
        for (let k = 0; k < 3; k++) vt[T[t * 3 + k]].delete(t);
      } else {
        for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) T[t * 3 + k] = u;
        vt[u].add(t);
      }
    }
    vt[v].clear();
    for (const key of [...crease]) {
      const [a, b] = key.split(",").map(Number);
      if (a === v || b === v) {
        crease.delete(key);
        const w = a === v ? b : a;
        if (w !== u) crease.add(ek(u, w));
      }
    }
    for (let k = 0; k < 10; k++) Q[u][k] += Q[v][k];
  };
  // crease-aware target filter
  const allowed = (v: number, u: number) => {
    const cv = creaseDeg(v);
    if (cv > 0) return crease.has(ek(v, u)) && (cv === 2 || !forced.has(v));
    return true;
  };
  const bestTarget = (v: number, minA: number): number => {
    let best = -1, bc = Infinity;
    for (const u of nbrs(v)) {
      if (!allowed(v, u)) continue;
      if (o.symmetry && !centre(v) && centre(u) && nbrs(M[v]).has(v)) continue; // keep pair collapses apart
      const a = tryCollapse(v, u);
      if (a < 0 || a < minA) continue;
      const q = new Float64Array(10);
      for (let k = 0; k < 10; k++) q[k] = Q[v][k] + Q[u][k];
      const c = qerr(q, P[u]) - 1e-9 * a;
      if (c < bc) ((bc = c), (best = u));
    }
    return best;
  };

  // collapse every non-seed vertex, in rounds, with a falling angle floor
  let rounds = 0;
  for (const minA of [20, 10, 3, 0]) {
    let changed = true;
    while (changed) {
      changed = false;
      rounds++;
      const todo = [...Array(n).keys()].filter((v) => !isSeed[v] && vt[v].size > 0 && (!o.symmetry || P[v][0] >= -1e-6));
      todo.sort((a, b) => qerr(Q[a], P[a]) - qerr(Q[b], P[b]));
      for (const v of todo) {
        if (vt[v].size === 0) continue;
        const u = bestTarget(v, minA);
        if (u < 0) continue;
        const mv = M[v];
        if (o.symmetry && mv !== v) {
          doCollapse(v, u);
          const mu = M[u];
          if (vt[mv].size && tryCollapse(mv, mu) >= 0 && allowed(mv, mu)) doCollapse(mv, mu);
        } else doCollapse(v, u);
        changed = true;
      }
    }
  }
  const leftover = [...Array(n).keys()].filter((v) => !isSeed[v] && vt[v].size > 0).length;

  // edge flips for angles (mirrored), never across creases or strong folds
  const tris = () => [...Array(nt).keys()].filter((t) => alive[t]);
  const flipEdge = (a: number, b: number, check: boolean, fold = 20): boolean => {
    if (crease.has(ek(a, b))) return false;
    const sh = [...vt[a]].filter((t) => vt[b].has(t));
    if (sh.length !== 2) return false;
    const other = (t: number) => [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].find((x) => x !== a && x !== b)!;
    const [t1, t2] = sh;
    const c = other(t1), e = other(t2);
    if (nbrs(c).has(e)) return false;
    // orient: t1 has a->b in order?
    const ord = (t: number, x: number, y: number) => {
      for (let k = 0; k < 3; k++) if (T[t * 3 + k] === x && T[t * 3 + ((k + 1) % 3)] === y) return true;
      return false;
    };
    let A = a, B = b, C = c, E = e;
    if (!ord(t1, a, b)) ((A = b), (B = a));
    // t1 = (A,B,C), t2 = (B,A,E)
    if (ord(t1, A, B) === false) return false;
    const before = Math.min(minAngle(P, A, B, C), minAngle(P, B, A, E));
    const n1 = triNormal(P, A, B, C), n2 = triNormal(P, B, A, E);
    if (dot(n1, n2) < Math.cos((fold * Math.PI) / 180)) return false;
    const after = Math.min(minAngle(P, C, E, B), minAngle(P, E, C, A));
    if (check && after < before + 2) return false;
    const m1 = triNormal(P, C, E, B), m2 = triNormal(P, E, C, A);
    const avg = norm(add(n1, n2));
    if (dot(m1, avg) < 0.9 || dot(m2, avg) < 0.9) return false;
    T[t1 * 3] = C; T[t1 * 3 + 1] = E; T[t1 * 3 + 2] = B;
    T[t2 * 3] = E; T[t2 * 3 + 1] = C; T[t2 * 3 + 2] = A;
    vt[A].delete(t1); vt[B].delete(t2); vt[E].add(t1); vt[C].add(t2);
    return true;
  };
  let flips = 0;
  for (let it = 0; it < 6; it++) {
    let f = 0;
    for (const t of tris()) {
      if (!alive[t]) continue;
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k], b = T[t * 3 + ((k + 1) % 3)];
        if (o.symmetry && P[a][0] < -1e-6 && P[b][0] < -1e-6) continue;
        if (flipEdge(a, b, true)) {
          f++;
          if (o.symmetry && (M[a] !== a || M[b] !== b)) {
            const ma = M[a], mb = M[b];
            if (!(ek(ma, mb) === ek(a, b))) flipEdge(ma, mb, false);
          }
          break;
        }
      }
    }
    flips += f;
    if (!f) break;
  }

  // sliver pass: collapse the shortest edge of a triangle under the floor (crease rules hold)
  let sliverFix = 0;
  for (let it = 0; it < 4; it++) {
    let f = 0;
    for (const t of tris()) {
      if (!alive[t]) continue;
      const tri = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      if (minAngle(P, tri[0], tri[1], tri[2]) >= o.minAngle) continue;
      if (o.symmetry && tri.every((x) => P[x][0] < -1e-6)) continue;
      const es: [number, number][] = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]];
      es.sort((x, y) => dist(P[x[0]], P[x[1]]) - dist(P[y[0]], P[y[1]]));
      let done = false;
      // first try flipping the longest edge
      const [la, lb] = es[2];
      if (flipEdge(la, lb, true, 35)) {
        if (o.symmetry && ek(M[la], M[lb]) !== ek(la, lb)) flipEdge(M[la], M[lb], false, 35);
        done = true;
      }
      for (const [a, b] of es) {
        if (done) break;
        for (const [v, u] of [[a, b], [b, a]]) {
          if (forced.has(v) || !allowed(v, u) || (o.symmetry && centre(u) !== centre(v) && !centre(u))) continue;
          if (o.symmetry && !centre(v) && centre(u)) continue;
          const ma = tryCollapse(v, u);
          if (ma < o.minAngle * 0.5) continue;
          doCollapse(v, u);
          if (o.symmetry && M[v] !== v && vt[M[v]].size && tryCollapse(M[v], M[u]) >= 0) doCollapse(M[v], M[u]);
          done = true;
          break;
        }
      }
      if (done) f++;
    }
    sliverFix += f;
    if (!f) break;
  }

  // compact
  const used = new Map<number, number>();
  const outT: number[] = [];
  const corners: number[] = [];
  for (const t of tris())
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k];
      if (!used.has(v)) {
        used.set(v, corners.length);
        corners.push(v);
      }
      outT.push(used.get(v)!);
    }
  let outP = corners.map((v) => [...P[v]] as V3);

  // free relax: each corner to the best point of its accumulated quadric, held near (not on crease lines)
  let moved = 0;
  if (o.relax) {
    const isCrease = (v: number) => creaseDeg(v) > 0 || forced.has(v) || d.cap.has(v);
    const next = outP.map((p) => [...p] as V3);
    corners.forEach((v, i) => {
      if (isCrease(v)) return;
      if (o.symmetry && P[v][0] < -1e-6) return;
      const q = Q[v];
      // solve A x = -b with A from q (3x3), b = (q3,q6,q8)
      const A = [[q[0], q[1], q[2]], [q[1], q[4], q[5]], [q[2], q[5], q[7]]];
      const B = [-q[3], -q[6], -q[8]];
      // regularise toward the current point
      const lam = 1e-3 * (q[0] + q[4] + q[7]);
      for (let k = 0; k < 3; k++) ((A[k][k] += lam), (B[k] += lam * P[v][k]));
      const det = (m: number[][]) =>
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D0 = det(A);
      if (Math.abs(D0) < 1e-30) return;
      const x: V3 = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const m = A.map((r, ri) => r.map((c, ci) => (ci === k ? B[ri] : c)));
        x[k] = det(m) / D0;
      }
      if (centre(v)) x[0] = 0;
      const step = sub(x, P[v]);
      const cap = 0.35 * sizeAt(o, P[v]);
      const s = len(step) > cap ? cap / len(step) : 1;
      next[i] = add(P[v], scl(step, s));
      moved++;
    });
    if (o.symmetry)
      corners.forEach((v, i) => {
        if (P[v][0] < -1e-6 && M[v] !== v && used.has(M[v])) {
          const q = next[used.get(M[v])!];
          next[i] = [-q[0], q[1], q[2]];
        }
      });
    // reject moves that flip a triangle
    const ok = (Pp: V3[]) => {
      for (let t = 0; t < outT.length; t += 3) {
        const n0 = triNormal(outP, outT[t], outT[t + 1], outT[t + 2]);
        const n1 = triNormal(Pp, outT[t], outT[t + 1], outT[t + 2]);
        if (dot(n0, n1) < 0.3) return false;
      }
      return true;
    };
    if (ok(next)) outP = next;
    else {
      // halve the steps once
      const half = outP.map((p, i) => add(p, scl(sub(next[i], p), 0.5)));
      if (ok(half)) outP = half;
      else moved = 0;
    }
  }

  // stats
  let minA = 180;
  for (let t = 0; t < outT.length; t += 3) minA = Math.min(minA, minAngle(outP, outT[t], outT[t + 1], outT[t + 2]));
  const v = validity(outP, outT);
  const dev = deviation(d.P.slice(0, d.base), outP, outT);
  const onBase = corners.filter((c, i) => c < d.base && dist(outP[i], d.P[c]) < 1e-9).length;
  return {
    P: outP,
    T: outT,
    corners,
    stats: {
      seeds: seeds.length,
      corners: corners.length,
      triangles: outT.length / 3,
      facets: coplanarGroups(outP, outT, 3),
      leftover,
      flips,
      sliverFix,
      smallestAngle: +minA.toFixed(1),
      under12: countUnder(outP, outT, 12),
      maxDevMm: +(dev.max * 1000).toFixed(1),
      meanDevMm: +(dev.mean * 1000).toFixed(2),
      cornersOnBase: onBase,
      relaxed: moved,
      denseCreaseEdges: denseCrease,
      symWorstMm: +(symWorst * 1000).toFixed(2),
      valid: v.ok,
      validity: v.message,
      ms: Math.round(performance.now() - t0),
      rounds,
    },
  };
}

function countUnder(P: V3[], T: number[], deg: number): number {
  let c = 0;
  for (let t = 0; t < T.length; t += 3) if (minAngle(P, T[t], T[t + 1], T[t + 2]) < deg) c++;
  return c;
}

/** Facets as groups of edge-neighbour triangles within `deg` degrees of each other. */
export function coplanarGroups(P: V3[], T: number[], deg: number): number {
  const nt = T.length / 3;
  const par = [...Array(nt).keys()];
  const find = (x: number): number => (par[x] === x ? x : (par[x] = find(par[x])));
  const m = new Map<string, number>();
  const c = Math.cos((deg * Math.PI) / 180);
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      const o = m.get(key);
      if (o === undefined) m.set(key, t);
      else if (dot(triNormal(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]), triNormal(P, T[o * 3], T[o * 3 + 1], T[o * 3 + 2])) > c) par[find(t)] = find(o);
    }
  return new Set(par.map(find)).size;
}

function closestOnTri(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return dist(p, a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return dist(p, b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return dist(p, add(a, scl(ab, d1 / (d1 - d3))));
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return dist(p, c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return dist(p, add(a, scl(ac, d2 / (d2 - d6))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return dist(p, add(b, scl(sub(c, b), w)));
  }
  const den = 1 / (va + vb + vc);
  return dist(p, add(a, add(scl(ab, vb * den), scl(ac, vc * den))));
}

/** Distance of each base vertex to the faceted mesh: largest and mean. */
export function deviation(base: V3[], P: V3[], T: number[]): { max: number; mean: number } {
  let mx = 0, sum = 0;
  for (const p of base) {
    let best = Infinity;
    for (let t = 0; t < T.length; t += 3) {
      const a = P[T[t]];
      if (Math.abs(a[0] - p[0]) > 0.05 || Math.abs(a[1] - p[1]) > 0.05 || Math.abs(a[2] - p[2]) > 0.05) continue;
      best = Math.min(best, closestOnTri(p, a, P[T[t + 1]], P[T[t + 2]]));
    }
    if (!Number.isFinite(best)) best = 0.05;
    mx = Math.max(mx, best);
    sum += best;
  }
  return { max: mx, mean: sum / base.length };
}

// ---------- painter ----------

export interface View {
  dir: V3; // from the subject toward the camera
  up: V3;
}
export const LIGHT = norm([-0.5, 0.55, 0.7]); // key from upper front left (left as seen from the front)
const FILL = norm([0.6, 0.1, -0.7]);

export function tone(n: V3, light: V3 = LIGHT, fill: V3 = FILL): number {
  const k = Math.max(0, dot(n, light));
  const f = Math.max(0, dot(n, fill));
  return Math.min(1, 0.18 + 0.82 * k + 0.15 * f);
}

/** Orthographic flat-shaded render. Returns RGB bytes. `fit` = half extent in metres. */
export function render(
  P: V3[], T: number[], view: View, size: number, centre: V3, fit: number,
  colour: V3 = [0.86, 0.72, 0.62], edges = false, grid = 0,
): Uint8Array {
  const f = norm(view.dir);
  const r = norm(cross(view.up, f));
  const u = cross(f, r);
  const lw = norm(add(add(scl(r, -0.5), scl(u, 0.55)), scl(f, 0.7))); // key: upper front left of the camera
  const fw = norm(add(add(scl(r, 0.6), scl(u, 0.1)), scl(f, -0.7)));
  const img = new Uint8Array(size * size * 3);
  for (let i = 0; i < img.length; i += 3) ((img[i] = 236), (img[i + 1] = 236), (img[i + 2] = 232));
  const zb = new Float64Array(size * size).fill(-Infinity);
  const sc = size / (2 * fit);
  const pr = P.map((p) => {
    const q = sub(p, centre);
    return [size / 2 + dot(q, r) * sc, size / 2 - dot(q, u) * sc, dot(q, f)] as V3;
  });
  for (let t = 0; t < T.length; t += 3) {
    const a = pr[T[t]], b = pr[T[t + 1]], c = pr[T[t + 2]];
    const nn = triNormal(P, T[t], T[t + 1], T[t + 2]);
    if (dot(nn, f) <= 0) continue;
    const s = tone(nn, lw, fw);
    const col = colour.map((x) => Math.round(255 * Math.min(1, x * s))) as V3;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const k = y * size + x;
        if (z <= zb[k]) continue;
        zb[k] = z;
        const edge = edges && Math.min(w0, w1, w2) * Math.abs(area) / Math.max(dist(a, b), dist(b, c), dist(c, a)) < 0.6;
        img[k * 3] = edge ? col[0] * 0.6 : col[0];
        img[k * 3 + 1] = edge ? col[1] * 0.6 : col[1];
        img[k * 3 + 2] = edge ? col[2] * 0.6 : col[2];
      }
  }
  if (grid > 0) {
    // lines at world multiples of `grid` along the screen axes (red every 5th)
    const c0 = dot(centre, r), c1 = dot(centre, u);
    for (let x = 0; x < size; x++) {
      const w = c0 + (x + 0.5 - size / 2) / sc;
      const i = Math.round(w / grid);
      if (Math.abs(w - i * grid) * sc < 0.5)
        for (let y = 0; y < size; y++) ((img[(y * size + x) * 3] = i % 5 ? 120 : 220), (img[(y * size + x) * 3 + 1] = 120), (img[(y * size + x) * 3 + 2] = 160));
    }
    for (let y = 0; y < size; y++) {
      const w = c1 - (y + 0.5 - size / 2) / sc;
      const i = Math.round(w / grid);
      if (Math.abs(w - i * grid) * sc < 0.5)
        for (let x = 0; x < size; x++) ((img[(y * size + x) * 3] = i % 5 ? 120 : 220), (img[(y * size + x) * 3 + 1] = 120), (img[(y * size + x) * 3 + 2] = 160));
    }
  }
  return img;
}

export function viewAt(azDeg: number, elDeg = 0): View {
  const a = (azDeg * Math.PI) / 180, e = (elDeg * Math.PI) / 180;
  return { dir: [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)], up: [0, 1, 0] };
}

/** Compose tiles (RGB, square, same size) into a PNG with labels. */
export async function sheet(
  file: string, tiles: Uint8Array[][], size: number, labels: string[][], title: string,
): Promise<void> {
  const sharp = (await import("sharp")).default;
  const rows = tiles.length, cols = Math.max(...tiles.map((r) => r.length));
  const W = cols * size, H = rows * (size + 18) + 22;
  const comps: { input: Buffer; left: number; top: number; raw?: { width: number; height: number; channels: 3 } }[] = [];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="6" y="16" font-family="Arial" font-size="14">${title}</text>`;
  tiles.forEach((row, ri) =>
    row.forEach((t, ci) => {
      comps.push({ input: Buffer.from(t), left: ci * size, top: 22 + ri * (size + 18), raw: { width: size, height: size, channels: 3 } });
      svg += `<text x="${ci * size + 4}" y="${22 + ri * (size + 18) + size + 14}" font-family="Arial" font-size="12">${labels[ri]?.[ci] ?? ""}</text>`;
    }),
  );
  svg += "</svg>";
  comps.push({ input: Buffer.from(svg), left: 0, top: 0 });
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite(comps)
    .png()
    .toFile(file);
}
