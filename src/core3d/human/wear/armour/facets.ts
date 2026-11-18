// Angular shells: a plate's surface built from large flat panels instead of a smoothed copy of
// the body. The panels are the cells of a lattice of stated lines in the frame's own coordinates
// (round and along a limb or the trunk, round and down a dome), each cell two flat triangles. The
// lattice is lifted just far enough that every panel stands over what is under it (the body, the
// layers under, with the clearance), then stated lifts raise or sink single nodes (a crest, a
// brow, cheeks brought forward). An outline is meshed inside the lattice so that every lattice
// line is an edge: the creases stay sharp and each panel stays flat.
import type { V3 } from "../../../rig/math.ts";
import { add3, cross3, dot3, len3, scale3, sub3, unit3 } from "../body.ts";
import { triangulatePolygon } from "../../../soft/cdt.ts";

/** The angular statement on an armour spec. */
export interface FacetSpec {
  /** Lattice lines of the first coordinate (degrees round), at least two. */
  around: number[];
  /** Lattice lines of the second coordinate (along a wrap 0..1, degrees down a cap), at least two. */
  along: number[];
  /** Raise (+) or sink (-) the lattice node nearest [a, b] by metres: `[a, b, metres]`. */
  lift?: [number, number, number][];
}

export interface Lattice {
  /** Chart points of the nodes. */
  N: [number, number][];
  /** Ray origin, direction and length of each node. */
  O: V3[];
  D: V3[];
  H: number[];
  /** Triangles (CCW in the chart). */
  tris: [number, number, number][];
  /** Undirected edges; `diagonal` marks the cell diagonals (folds), the rest are creases. */
  edges: { a: number; b: number; diagonal: boolean }[];
  last: number;
}

const ekey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);

function bary(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number],
): [number, number, number] {
  const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(den) < 1e-18) return [1, 0, 0];
  const u =
    ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / den;
  const v =
    ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / den;
  return [u, v, 1 - u - v];
}

/**
 * Builds the lattice in chart space: nodes at every (around, along) crossing mapped by `chart`,
 * nodes on the same chart point merged (the pole of a cap), each cell split along the diagonal
 * that keeps the left and right sides mirror images.
 */
export function makeLattice(
  spec: FacetSpec,
  chart: (p: [number, number]) => [number, number],
  ray: (x: number, y: number) => { o: V3; d: V3 },
  name: string,
): Lattice {
  const A = [...spec.around].sort((x, y) => x - y);
  const B = [...spec.along].sort((x, y) => x - y);
  if (A.length < 2 || B.length < 2)
    throw new Error(
      `armour ${name}: facets need at least two lines each way, e.g. { around: [-60, -20, 20, 60], along: [0.3, 0.6, 0.9] }`,
    );
  const N: [number, number][] = [];
  const id: number[][] = [];
  const scale = (() => {
    let s = 0;
    for (const a of A)
      for (const b of B) {
        const c = chart([a, b]);
        s = Math.max(s, Math.abs(c[0]), Math.abs(c[1]));
      }
    return s || 1;
  })();
  for (let i = 0; i < A.length; i++) {
    id.push([]);
    for (let j = 0; j < B.length; j++) {
      const c = chart([A[i], B[j]]);
      let k = N.findIndex(
        (q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 1e-7 * scale,
      );
      if (k < 0) {
        k = N.length;
        N.push(c);
      }
      id[i].push(k);
    }
  }
  const tris: [number, number, number][] = [];
  const diag = new Set<string>();
  const area = (a: number, b: number, c: number) =>
    (N[b][0] - N[a][0]) * (N[c][1] - N[a][1]) -
    (N[b][1] - N[a][1]) * (N[c][0] - N[a][0]);
  const addTri = (a: number, b: number, c: number) => {
    if (a === b || b === c || a === c) return;
    const s = area(a, b, c);
    if (Math.abs(s) < 1e-12 * scale * scale) return;
    tris.push(s > 0 ? [a, b, c] : [a, c, b]);
  };
  for (let i = 0; i + 1 < A.length; i++)
    for (let j = 0; j + 1 < B.length; j++) {
      const p00 = id[i][j],
        p10 = id[i + 1][j],
        p01 = id[i][j + 1],
        p11 = id[i + 1][j + 1];
      const mid = (A[i] + A[i + 1]) / 2;
      if (mid >= 0) {
        addTri(p00, p10, p11);
        addTri(p00, p11, p01);
        if (p00 !== p11) diag.add(ekey(p00, p11));
      } else {
        addTri(p10, p11, p01);
        addTri(p10, p01, p00);
        if (p10 !== p01) diag.add(ekey(p10, p01));
      }
    }
  if (!tris.length)
    throw new Error(`armour ${name}: the facet lattice has no cells`);
  const seen = new Set<string>();
  const edges: Lattice["edges"] = [];
  for (const t of tris)
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      const key = ekey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a, b, diagonal: diag.has(key) });
    }
  const O: V3[] = [],
    D: V3[] = [];
  for (const [x, y] of N) {
    const r = ray(x, y);
    O.push(r.o);
    D.push(r.d);
  }
  return { N, O, D, H: N.map(() => 0), tris, edges, last: 0 };
}

/** The lattice triangle holding a chart point and its barycentric weights (the nearest one outside). */
export function locate(
  L: Lattice,
  x: number,
  y: number,
): { t: number; w: [number, number, number] } {
  const p: [number, number] = [x, y];
  const tryT = (t: number) => {
    const [a, b, c] = L.tris[t];
    return bary(p, L.N[a], L.N[b], L.N[c]);
  };
  const w0 = tryT(L.last);
  if (Math.min(...w0) >= -1e-9) return { t: L.last, w: w0 };
  let best = L.last,
    bw = w0,
    bm = Math.min(...w0);
  for (let t = 0; t < L.tris.length; t++) {
    const w = tryT(t);
    const m = Math.min(...w);
    if (m > bm) ((bm = m), (best = t), (bw = w));
    if (m >= -1e-9) break;
  }
  L.last = best;
  return { t: best, w: bw };
}

/** A lattice point, `off` metres out along the node rays (flat across each triangle). */
export function latticeAt(L: Lattice, x: number, y: number, off: number): V3 {
  const { t, w } = locate(L, x, y);
  let p: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const n = L.tris[t][k];
    p = add3(p, scale3(add3(L.O[n], scale3(L.D[n], L.H[n] + off)), w[k]));
  }
  return p;
}

function triPlane(L: Lattice, t: number): { p: V3; n: V3 } {
  const [a, b, c] = L.tris[t].map((n) => add3(L.O[n], scale3(L.D[n], L.H[n])));
  let n = unit3(cross3(sub3(b, a), sub3(c, a)));
  const d = L.D[L.tris[t][0]];
  if (dot3(n, d) < 0) n = scale3(n, -1);
  return { p: a, n };
}

/**
 * Lifts the lattice over the floor: each node starts at the floor, then while a sample inside a
 * triangle lies above the triangle's plane, the triangle's nodes are raised by their share.
 * `floor(x, y)` is the least ray length at a chart point. Returns the largest gap left (metres,
 * <= 0 when every sample is under the panels).
 */
export function envelope(
  L: Lattice,
  floor: (x: number, y: number) => number,
  ray: (x: number, y: number) => { o: V3; d: V3 },
  samples = 9,
  start?: (x: number, y: number) => number,
): number {
  const st = start ?? floor;
  for (let k = 0; k < L.N.length; k++) L.H[k] = st(L.N[k][0], L.N[k][1]);
  // samples per triangle: barycentric grid (the corners included)
  const S: {
    t: number;
    w: [number, number, number];
    o: V3;
    d: V3;
    f: number;
  }[] = [];
  for (let t = 0; t < L.tris.length; t++) {
    const [a, b, c] = L.tris[t].map((n) => L.N[n]);
    for (let i = 0; i <= samples; i++)
      for (let j = 0; j <= samples - i; j++) {
        const w: [number, number, number] = [
          i / samples,
          j / samples,
          (samples - i - j) / samples,
        ];
        const x = w[0] * a[0] + w[1] * b[0] + w[2] * c[0];
        const y = w[0] * a[1] + w[1] * b[1] + w[2] * c[1];
        const r = ray(x, y);
        S.push({ t, w, o: r.o, d: r.d, f: floor(x, y) });
      }
  }
  // lattice neighbours (along the lines, not the diagonals) for the fairing between rounds
  const nb: number[][] = L.N.map(() => []);
  for (const e of L.edges)
    if (!e.diagonal) {
      nb[e.a].push(e.b);
      nb[e.b].push(e.a);
    }
  let worst = Infinity;
  for (let it = 0; it < 160; it++) {
    // every 20 rounds: dents filled toward the neighbours' mean (raised only, the shell stays convex where it can)
    if (it < 60 && it % 20 === 10)
      for (let k = 0; k < L.N.length; k++) {
        if (nb[k].length < 3) continue;
        const m = nb[k].reduce((s, j) => s + L.H[j], 0) / nb[k].length;
        if (m > L.H[k]) L.H[k] += (m - L.H[k]) * 0.5;
      }
    const raise = new Float64Array(L.N.length);
    const planes = L.tris.map((_, t) => triPlane(L, t));
    worst = -Infinity;
    for (const s of S) {
      const pl = planes[s.t];
      const den = dot3(pl.n, s.d);
      if (den < 0.05) continue;
      const tp = dot3(pl.n, sub3(pl.p, s.o)) / den;
      const gap = s.f - tp;
      worst = Math.max(worst, gap);
      if (gap <= 0) continue;
      for (let k = 0; k < 3; k++) {
        const n = L.tris[s.t][k];
        raise[n] = Math.max(raise[n], gap * s.w[k] * 1.05);
      }
    }
    if (worst <= 1e-5 && it >= 60) break;
    for (let k = 0; k < L.N.length; k++) L.H[k] += raise[k];
  }
  return worst;
}

/** Angles between neighbouring lattice triangles (degrees): across lines (creases) and across cell diagonals (folds). */
export function creaseAngles(L: Lattice): {
  creases: number[];
  folds: number[];
} {
  const byEdge = new Map<string, number[]>();
  L.tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const key = ekey(t[k], t[(k + 1) % 3]);
      const l = byEdge.get(key) ?? [];
      l.push(i);
      byEdge.set(key, l);
    }
  });
  const planes = L.tris.map((_, t) => triPlane(L, t));
  const creases: number[] = [],
    folds: number[] = [];
  for (const e of L.edges) {
    const l = byEdge.get(ekey(e.a, e.b));
    if (!l || l.length !== 2) continue;
    const d = dot3(planes[l[0]].n, planes[l[1]].n);
    const ang = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
    (e.diagonal ? folds : creases).push(ang);
  }
  return { creases, folds };
}

function inside(poly: [number, number][], q: [number, number]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > q[1] !== yj > q[1]) {
      const x = xi + ((q[1] - yi) * (xj - xi)) / (yj - yi);
      if (x > q[0]) c = !c;
    }
  }
  return c;
}

/**
 * Meshes a CCW chart polygon inside the lattice so every lattice line is an edge: the outline with
 * its crossings of the lattice lines first (`M` points), then the lattice nodes inside. Null when
 * the polygon cannot be meshed that way (a lattice line along the outline).
 */
export function latticeMesh(
  L: Lattice,
  poly: [number, number][],
): { pts: [number, number][]; tris: number[]; M: number } | null {
  let span = 0;
  for (const p of poly) span = Math.max(span, Math.abs(p[0]), Math.abs(p[1]));
  for (const q of L.N) span = Math.max(span, Math.abs(q[0]), Math.abs(q[1]));
  const eps = 1e-7 * (span || 1);
  const ring: [number, number][] = [];
  // crossings of each lattice edge: [t, ring id]
  const onEdge: { t: number; id: number }[][] = L.edges.map(() => []);
  const near = (p: [number, number]) =>
    ring.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < eps * 50);
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const P0 = poly[i],
      P1 = poly[(i + 1) % n];
    const cuts: { s: number; e: number; t: number }[] = [];
    const ex = P1[0] - P0[0],
      ey = P1[1] - P0[1];
    L.edges.forEach((ed, ei) => {
      const Q0 = L.N[ed.a],
        Q1 = L.N[ed.b];
      const fx = Q1[0] - Q0[0],
        fy = Q1[1] - Q0[1];
      const den = ex * fy - ey * fx;
      if (Math.abs(den) < 1e-14 * (span * span || 1)) return;
      const gx = Q0[0] - P0[0],
        gy = Q0[1] - P0[1];
      const s = (gx * fy - gy * fx) / den;
      const t = (gx * ey - gy * ex) / den;
      if (s < -1e-9 || s >= 1 - 1e-9 || t < -1e-9 || t > 1 + 1e-9) return;
      cuts.push({ s: Math.max(0, s), e: ei, t: Math.max(0, Math.min(1, t)) });
    });
    cuts.sort((u, v) => u.s - v.s);
    let id = near(P0);
    if (id < 0) {
      id = ring.length;
      ring.push(P0);
    }
    for (const c of cuts) {
      const p: [number, number] = [P0[0] + ex * c.s, P0[1] + ey * c.s];
      let k = near(p);
      if (k < 0) {
        k = ring.length;
        ring.push(p);
      }
      onEdge[c.e].push({ t: c.t, id: k });
    }
  }
  // a ring point repeated (the outline's first point met again) closes the ring
  const M = ring.length;
  const pts: [number, number][] = [...ring];
  const nodeId = new Map<number, number>();
  const nodeOf = (nd: number): number | undefined => {
    if (nodeId.has(nd)) return nodeId.get(nd);
    const q = L.N[nd];
    let k: number | undefined;
    const r = ring.findIndex(
      (p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < eps * 50,
    );
    if (r >= 0) k = r;
    else if (inside(poly, q)) {
      k = pts.length;
      pts.push(q);
    }
    nodeId.set(nd, k as number);
    return k;
  };
  const segs: [number, number][] = [];
  const segSeen = new Set<string>();
  L.edges.forEach((ed, ei) => {
    const run: { t: number; id: number | undefined }[] = [
      { t: 0, id: nodeOf(ed.a) },
      ...onEdge[ei],
      { t: 1, id: nodeOf(ed.b) },
    ].sort((u, v) => u.t - v.t);
    for (let k = 0; k + 1 < run.length; k++) {
      const u = run[k],
        v = run[k + 1];
      if (u.id === undefined || v.id === undefined || u.id === v.id) continue;
      if (v.t - u.t < 1e-9) continue;
      const m = (u.t + v.t) / 2;
      const A = L.N[ed.a],
        B = L.N[ed.b];
      const q: [number, number] = [
        A[0] + (B[0] - A[0]) * m,
        A[1] + (B[1] - A[1]) * m,
      ];
      if (!inside(poly, q)) continue;
      // a border segment is in the loop already
      const key = ekey(u.id, v.id);
      if (segSeen.has(key)) continue;
      if (
        u.id < M &&
        v.id < M &&
        (Math.abs(u.id - v.id) === 1 || Math.abs(u.id - v.id) === M - 1)
      )
        continue;
      segSeen.add(key);
      segs.push([u.id, v.id]);
    }
  });
  const loop = Array.from({ length: M }, (_, i) => i);
  const r = triangulatePolygon(
    pts,
    pts.map(() => [0, 0, 0]),
    [loop],
    { goal: 0, budget: 0, segments: segs },
  );
  // no point may be added (the super triangle's three corners stay unused)
  if (!r || r.tris.some((t) => t.some((v) => v >= pts.length))) return null;
  const tris: number[] = [];
  for (const t of r.tris) tris.push(t[0], t[1], t[2]);
  return { pts, tris, M };
}

/** The node nearest a chart point. */
export function nearestNode(L: Lattice, p: [number, number]): number {
  let b = 0,
    bd = Infinity;
  L.N.forEach((q, i) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) ((bd = d), (b = i));
  });
  return b;
}

/** Facts of a lattice for the reply: panels, crease angles (degrees) and the largest panel side (m). */
export function latticeFacts(L: Lattice): {
  panels: number;
  creaseMin: number;
  creaseMedian: number;
  creaseMax: number;
  foldMax: number;
  panelMax: number;
} {
  const { creases, folds } = creaseAngles(L);
  const s = [...creases].sort((a, b) => a - b);
  let panelMax = 0;
  for (const e of L.edges) {
    if (e.diagonal) continue;
    const a = add3(L.O[e.a], scale3(L.D[e.a], L.H[e.a]));
    const b = add3(L.O[e.b], scale3(L.D[e.b], L.H[e.b]));
    panelMax = Math.max(panelMax, len3(sub3(a, b)));
  }
  return {
    panels: L.tris.length,
    creaseMin: s.length ? s[0] : 0,
    creaseMedian: s.length ? s[Math.floor(s.length / 2)] : 0,
    creaseMax: s.length ? s[s.length - 1] : 0,
    foldMax: folds.length ? Math.max(...folds) : 0,
    panelMax,
  };
}
