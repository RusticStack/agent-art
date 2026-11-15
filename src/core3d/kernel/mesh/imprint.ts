// A line cut into a triangle mesh. The line is stated in a view's plane (2D, metres): it is the
// trace of a curtain along that view's axis. Every chosen triangle the curtain crosses is split so
// that the line is made of mesh edges, exactly (no stepping across cells); a triangle next to one
// takes the new points on their shared edge (no T-junctions). Vertices are only added (old indices
// stay), each piece keeps its triangle's orientation and is listed with its parent.
// Each triangle is split in its own barycentric frame (corners at (0,0), (1,0), (0,1)): points are
// inserted one by one (on an edge: both triangles there split; inside: three), then every piece of
// the line inside it is made an edge by flipping the edges that cross it.
import type { Vec3 } from "./types.ts";

export type P2 = [number, number];

/** A triangle soup over a growing vertex store. */
export interface ImprintSoup {
  tris: [number, number, number][];
  /** The position of vertex v. */
  at: (v: number) => Vec3;
  /** A vertex at p (it may be an existing one at that place). */
  add: (p: Vec3) => number;
}

export interface ImprintLine {
  /** A point's place in the view plane, metres. */
  proj: (p: Vec3) => P2;
  line: P2[];
  closed?: boolean;
  /**
   * A corner nearer the line than this is on it, and a crossing this near a corner is the corner
   * (metres, default 0.05 mm): the line moves by at most this, and no sliver is made.
   */
  snap?: number;
}

export interface ImprintResult {
  tris: [number, number, number][];
  /** Per triangle: the input triangle it is (a piece of). */
  parent: number[];
  /** Vertices on the line. */
  on: Set<number>;
  /** Mesh edges along the line (vertex pairs). */
  edges: [number, number][];
  /** Input edges split: key "a,b" (a < b) to the vertices along it from a to b, ends included. */
  splits: Map<string, number[]>;
  /** Pieces of the line a triangle could not take as an edge (should be 0). */
  missed: number;
}

/**
 * Distance in the view plane under which two places are one (metres): a crossing this near a
 * corner is the corner, a line's corner this near an edge lies on it (the line moves by at most
 * this much; no sliver is made).
 */
const SNAP = 5e-5;
const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
const cr = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const sub2 = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const orient = (a: P2, b: P2, c: P2) => cr(sub2(b, a), sub2(c, a));

interface Member {
  seg: number;
  ts: number;
}

/** Cuts the line into the triangles `pick` chooses (and adds its points to their neighbours). */
export function imprintLine(
  S: ImprintSoup,
  L: ImprintLine,
  pick: (t: number) => boolean,
): ImprintResult {
  const TOL = L.snap ?? SNAP;
  const segs: [P2, P2][] = [];
  const n = L.line.length;
  for (let i = 0; i + 1 < n; i++) segs.push([L.line[i], L.line[i + 1]]);
  if (L.closed && n > 2) segs.push([L.line[n - 1], L.line[0]]);
  const lens = segs.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]));
  const boxes = segs.map(([a, b]) => [
    Math.min(a[0], b[0]) - TOL,
    Math.min(a[1], b[1]) - TOL,
    Math.max(a[0], b[0]) + TOL,
    Math.max(a[1], b[1]) + TOL,
  ]);
  const p2 = new Map<number, P2>();
  const P = (v: number): P2 => {
    let q = p2.get(v);
    if (!q) {
      q = L.proj(S.at(v));
      p2.set(v, q);
    }
    return q;
  };
  const cand: number[] = [];
  for (let t = 0; t < S.tris.length; t++) if (pick(t)) cand.push(t);
  // vertices on the line
  const onV = new Map<number, Member[]>();
  const tested = new Set<number>();
  const memberOf = (v: number, m: Member) => {
    const l = onV.get(v);
    if (!l) onV.set(v, [m]);
    else if (!l.some((x) => x.seg === m.seg)) l.push(m);
  };
  for (const t of cand)
    for (const v of S.tris[t]) {
      if (tested.has(v)) continue;
      tested.add(v);
      const p = P(v);
      segs.forEach(([a, b], j) => {
        const bx = boxes[j];
        if (p[0] < bx[0] || p[0] > bx[2] || p[1] < bx[1] || p[1] > bx[3])
          return;
        const d = sub2(b, a);
        const l2 = d[0] * d[0] + d[1] * d[1];
        if (l2 < 1e-24) return;
        const ts = Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2),
        );
        const q: P2 = [a[0] + ts * d[0], a[1] + ts * d[1]];
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= TOL)
          memberOf(v, { seg: j, ts });
      });
    }
  // points where the line crosses an edge (once per edge)
  interface EP {
    t: number;
    v: number;
    m: Member[];
  }
  const edgePts = new Map<string, EP[]>();
  const seen = new Set<string>();
  for (const t of cand) {
    const tri = S.tris[t];
    for (let e = 0; e < 3; e++) {
      const a0 = tri[e];
      const b0 = tri[(e + 1) % 3];
      const key = ek(a0, b0);
      if (seen.has(key)) continue;
      seen.add(key);
      const lo = Math.min(a0, b0);
      const hi = Math.max(a0, b0);
      const E0 = P(lo);
      const E1 = P(hi);
      const d = sub2(E1, E0);
      const lenE = Math.hypot(d[0], d[1]);
      if (lenE < TOL) continue;
      const ex = [
        Math.min(E0[0], E1[0]),
        Math.min(E0[1], E1[1]),
        Math.max(E0[0], E1[0]),
        Math.max(E0[1], E1[1]),
      ];
      const found: EP[] = [];
      segs.forEach(([S0, S1], j) => {
        const bx = boxes[j];
        if (bx[0] > ex[2] || bx[2] < ex[0] || bx[1] > ex[3] || bx[3] < ex[1])
          return;
        const e2 = sub2(S1, S0);
        const lenS = lens[j];
        if (lenS < 1e-12) return;
        const den = cr(d, e2);
        if (Math.abs(den) <= 1e-12 * lenE * lenS) return;
        const w = sub2(S0, E0);
        const te = cr(w, e2) / den;
        const ts = cr(w, d) / den;
        if (ts * lenS < -TOL || (ts - 1) * lenS > TOL) return;
        if (te * lenE <= TOL) {
          if (te * lenE >= -TOL)
            memberOf(lo, { seg: j, ts: Math.max(0, Math.min(1, ts)) });
          return;
        }
        if ((1 - te) * lenE <= TOL) {
          if ((te - 1) * lenE <= TOL)
            memberOf(hi, { seg: j, ts: Math.max(0, Math.min(1, ts)) });
          return;
        }
        const m = { seg: j, ts: Math.max(0, Math.min(1, ts)) };
        const near = found.find((f) => Math.abs(f.t - te) * lenE <= TOL);
        if (near) {
          if (!near.m.some((x) => x.seg === j)) near.m.push(m);
        } else found.push({ t: te, v: -1, m: [m] });
      });
      if (!found.length) continue;
      found.sort((x, y) => x.t - y.t);
      const A = S.at(lo);
      const B = S.at(hi);
      const kept: EP[] = [];
      for (const f of found) {
        const p: Vec3 = [
          A[0] + f.t * (B[0] - A[0]),
          A[1] + f.t * (B[1] - A[1]),
          A[2] + f.t * (B[2] - A[2]),
        ];
        const v = S.add(p);
        if (v === lo || v === hi) {
          for (const m of f.m) memberOf(v, m);
          continue;
        }
        f.v = v;
        for (const m of f.m) memberOf(v, m);
        kept.push(f);
      }
      if (kept.length) edgePts.set(key, kept);
    }
  }
  // the line's own corners and ends inside a triangle
  const inner = new Map<number, { p: P2; v: number; m: Member[] }[]>();
  const corners: { p: P2; m: Member[] }[] = [];
  for (let i = 0; i < n; i++) {
    const m: Member[] = [];
    if (i < segs.length) m.push({ seg: i, ts: 0 });
    if (i > 0) m.push({ seg: i - 1, ts: 1 });
    else if (L.closed && n > 2) m.push({ seg: segs.length - 1, ts: 1 });
    corners.push({ p: L.line[i], m });
  }
  for (const t of cand) {
    const [a, b, c] = S.tris[t].map(P);
    const area = orient(a, b, c);
    if (Math.abs(area) < 1e-14) continue;
    for (const k of corners) {
      const p = k.p;
      const la = orient(b, c, p) / area;
      const lb = orient(c, a, p) / area;
      const lc = orient(a, b, p) / area;
      if (la < 0 || lb < 0 || lc < 0) continue;
      const dist = (u: P2, w: P2, l: number) =>
        (l * Math.abs(area)) /
        Math.max(1e-30, Math.hypot(w[0] - u[0], w[1] - u[1]));
      if (
        dist(b, c, la) <= TOL ||
        dist(c, a, lb) <= TOL ||
        dist(a, b, lc) <= TOL
      )
        continue;
      const [A, B, C] = S.tris[t].map(S.at);
      const q: Vec3 = [0, 1, 2].map(
        (x) => la * A[x] + lb * B[x] + lc * C[x],
      ) as Vec3;
      const v = S.add(q);
      if (S.tris[t].includes(v)) continue;
      const list = inner.get(t) ?? [];
      list.push({ p: [lb, lc], v, m: k.m });
      inner.set(t, list);
      for (const mm of k.m) memberOf(v, mm);
    }
  }
  // every triangle with a new point: split in its own frame
  const isCand = new Uint8Array(S.tris.length);
  for (const t of cand) isCand[t] = 1;
  const out: [number, number, number][] = [];
  const parent: number[] = [];
  const lineEdges = new Map<string, [number, number]>();
  let missed = 0;
  for (let t = 0; t < S.tris.length; t++) {
    const tri = S.tris[t];
    const extra: { p: P2; v: number }[] = [];
    const LC: P2[] = [
      [0, 0],
      [1, 0],
      [0, 1],
    ];
    for (let e = 0; e < 3; e++) {
      const a0 = tri[e];
      const b0 = tri[(e + 1) % 3];
      const list = edgePts.get(ek(a0, b0));
      if (!list) continue;
      for (const f of list) {
        const s = a0 < b0 ? f.t : 1 - f.t;
        const pa = LC[e];
        const pb = LC[(e + 1) % 3];
        extra.push({
          p: [pa[0] + s * (pb[0] - pa[0]), pa[1] + s * (pb[1] - pa[1])],
          v: f.v,
        });
      }
    }
    for (const ip of inner.get(t) ?? []) extra.push({ p: ip.p, v: ip.v });
    // chords: consecutive points of one segment inside this triangle
    const verts = [...tri, ...extra.map((x) => x.v)];
    const pts: P2[] = [...LC, ...extra.map((x) => x.p)];
    const cons: [number, number][] = [];
    if (isCand[t]) {
      const bySeg = new Map<number, { i: number; ts: number }[]>();
      verts.forEach((v, i) => {
        for (const m of onV.get(v) ?? []) {
          const l = bySeg.get(m.seg) ?? [];
          if (!l.some((x) => x.i === i)) l.push({ i, ts: m.ts });
          bySeg.set(m.seg, l);
        }
      });
      for (const l of bySeg.values()) {
        l.sort((x, y) => x.ts - y.ts);
        for (let k = 0; k + 1 < l.length; k++)
          if (verts[l[k].i] !== verts[l[k + 1].i])
            cons.push([l[k].i, l[k + 1].i]);
      }
    }
    if (!extra.length && !cons.length) {
      out.push(tri);
      parent.push(t);
      continue;
    }
    if (!extra.length) {
      // the line runs along this triangle's own edges only
      for (const [i, j] of cons)
        lineEdges.set(ek(verts[i], verts[j]), [verts[i], verts[j]]);
      out.push(tri);
      parent.push(t);
      continue;
    }
    const tl = splitLocal(pts, 3);
    for (const [i, j] of cons) {
      if (recover(tl, pts, i, j))
        lineEdges.set(ek(verts[i], verts[j]), [verts[i], verts[j]]);
      else missed++;
    }
    for (const [i, j, k] of tl) {
      const g: [number, number, number] = [verts[i], verts[j], verts[k]];
      if (g[0] === g[1] || g[1] === g[2] || g[0] === g[2]) continue;
      out.push(g);
      parent.push(t);
    }
  }
  const splits = new Map<string, number[]>();
  for (const [key, list] of edgePts) {
    const [a, b] = key.split(",").map(Number);
    splits.set(key, [a, ...list.map((f) => f.v), b]);
  }
  return {
    tris: out,
    parent,
    on: new Set(onV.keys()),
    edges: [...lineEdges.values()],
    splits,
    missed,
  };
}

/** Triangles of the unit corner triangle with points `pts[first..]` inserted one by one. */
function splitLocal(pts: P2[], first: number): [number, number, number][] {
  const tl: [number, number, number][] = [[0, 1, 2]];
  for (let q = first; q < pts.length; q++) {
    const p = pts[q];
    let done = false;
    for (let k = 0; k < tl.length && !done; k++) {
      const [i, j, m] = tl[k];
      const A = pts[i];
      const B = pts[j];
      const C = pts[m];
      const area = orient(A, B, C);
      if (area <= 0) continue;
      const la = orient(B, C, p) / area;
      const lb = orient(C, A, p) / area;
      const lc = orient(A, B, p) / area;
      const e = 1e-10;
      if (la < -e || lb < -e || lc < -e) continue;
      // on an edge: split this triangle and the one across
      const onEdge: [number, number, number] | null =
        Math.abs(lc) <= e
          ? [i, j, m]
          : Math.abs(la) <= e
            ? [j, m, i]
            : Math.abs(lb) <= e
              ? [m, i, j]
              : null;
      if (onEdge) {
        const [u, v, w] = onEdge;
        tl.splice(k, 1, [u, q, w], [q, v, w]);
        const o = tl.findIndex(
          (x) =>
            (x[0] === v && x[1] === u) ||
            (x[1] === v && x[2] === u) ||
            (x[2] === v && x[0] === u),
        );
        if (o >= 0) {
          const x = tl[o];
          const r = x[0] === v ? 0 : x[1] === v ? 1 : 2;
          const op = x[(r + 2) % 3];
          tl.splice(o, 1, [v, q, op], [q, u, op]);
        }
      } else tl.splice(k, 1, [i, j, q], [j, m, q], [m, i, q]);
      done = true;
    }
  }
  return tl;
}

/** Makes (p, q) an edge of the local triangles by flipping the edges that cross it. */
function recover(
  tl: [number, number, number][],
  pts: P2[],
  p: number,
  q: number,
): boolean {
  const has = () =>
    tl.some((x) =>
      [0, 1, 2].some(
        (r) =>
          (x[r] === p && x[(r + 1) % 3] === q) ||
          (x[r] === q && x[(r + 1) % 3] === p),
      ),
    );
  const P0 = pts[p];
  const Q0 = pts[q];
  const e = 1e-14;
  for (let it = 0; it < 400; it++) {
    if (has()) return true;
    let flipped = false;
    for (let k = 0; k < tl.length && !flipped; k++)
      for (let r = 0; r < 3 && !flipped; r++) {
        const a = tl[k][r];
        const b = tl[k][(r + 1) % 3];
        if (a === p || a === q || b === p || b === q) continue;
        const A = pts[a];
        const B = pts[b];
        const o1 = orient(P0, Q0, A);
        const o2 = orient(P0, Q0, B);
        const o3 = orient(A, B, P0);
        const o4 = orient(A, B, Q0);
        if (!(o1 * o2 < -e && o3 * o4 < -e)) continue;
        const o = tl.findIndex(
          (x, i) =>
            i !== k &&
            [0, 1, 2].some((s) => x[s] === b && x[(s + 1) % 3] === a),
        );
        if (o < 0) continue;
        const u = tl[k][(r + 2) % 3];
        const x = tl[o];
        const s = x[0] === b ? 0 : x[1] === b ? 1 : 2;
        const v = x[(s + 2) % 3];
        // quad a, v, b, u: the new diagonal u-v must leave two positive triangles
        if (orient(pts[a], pts[v], pts[u]) <= 0) continue;
        if (orient(pts[v], pts[b], pts[u]) <= 0) continue;
        const hi = Math.max(k, o);
        const lo = Math.min(k, o);
        tl.splice(hi, 1);
        tl.splice(lo, 1);
        tl.push([a, v, u], [v, b, u]);
        flipped = true;
      }
    if (!flipped) return has();
  }
  return has();
}

/**
 * The closed contour at distance `d` round a polyline in the plane (the polyline's own outline
 * of that width: round at its outer corners and open ends, sharp at its inner corners), as one
 * loop round an open line, or two loops (outer, inner) round a closed one. For small `d` only
 * (smaller than half the shortest segment and the line's own bends).
 */
export function offsetLoops(line: P2[], d: number, closed: boolean): P2[][] {
  const pts = line.filter(
    (p, i) =>
      i === 0 ||
      Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-9,
  );
  if (closed && pts.length > 2) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-9) pts.pop();
  }
  const side = (seq: P2[], s: 1 | -1, loop: boolean): P2[] => {
    // the offset to the left (s 1) or right (s -1) of the direction of travel
    const N = seq.length;
    const segN = (i: number): P2 => {
      const a = seq[i];
      const b = seq[(i + 1) % N];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(-(b[1] - a[1]) / l) * s, ((b[0] - a[0]) / l) * s];
    };
    const out: P2[] = [];
    const nseg = loop ? N : N - 1;
    for (let i = 0; i < N; i++) {
      const hasIn = loop || i > 0;
      const hasOut = loop || i < N - 1;
      const p = seq[i];
      if (!hasIn) {
        const n0 = segN(0);
        out.push([p[0] + d * n0[0], p[1] + d * n0[1]]);
        continue;
      }
      const n1 = segN((i - 1 + nseg) % nseg);
      if (!hasOut) {
        out.push([p[0] + d * n1[0], p[1] + d * n1[1]]);
        continue;
      }
      const n2 = segN(i % nseg);
      const a = seq[(i - 1 + N) % N];
      const b = seq[(i + 1) % N];
      const turn = cr(sub2(p, a), sub2(b, p)) * s;
      if (turn > 1e-12) {
        // an inner corner on this side: the two offsets meet in one point
        const c = n1[0] * n2[0] + n1[1] * n2[1];
        const k = d / Math.max(0.2, Math.sqrt((1 + c) / 2));
        const m: P2 = [n1[0] + n2[0], n1[1] + n2[1]];
        const lm = Math.hypot(m[0], m[1]) || 1;
        out.push([p[0] + (k * m[0]) / lm, p[1] + (k * m[1]) / lm]);
      } else {
        // an outer corner: round
        out.push(...arc(p, n1, n2, d));
      }
    }
    return out;
  };
  if (closed) return [side(pts, 1, true), side(pts, -1, true)];
  const left = side(pts, 1, false);
  const right = side([...pts].reverse(), 1, false);
  const N = pts.length;
  const endCap = arc(
    pts[N - 1],
    nrm(pts[N - 2], pts[N - 1], 1),
    nrm(pts[N - 2], pts[N - 1], -1),
    d,
    true,
  );
  const startCap = arc(
    pts[0],
    nrm(pts[1], pts[0], 1),
    nrm(pts[1], pts[0], -1),
    d,
    true,
  );
  return [
    [...left, ...endCap.slice(1, -1), ...right, ...startCap.slice(1, -1)],
  ];
}

const nrm = (a: P2, b: P2, s: 1 | -1): P2 => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(-(b[1] - a[1]) / l) * s, ((b[0] - a[0]) / l) * s];
};

/** Points on the circle of radius d round p from direction n1 to n2 (the shorter way, or the half turn). */
function arc(p: P2, n1: P2, n2: P2, d: number, half = false): P2[] {
  const a1 = Math.atan2(n1[1], n1[0]);
  let a2 = Math.atan2(n2[1], n2[0]);
  if (half) {
    // a half turn from n1 forward (the cap round an open end): toward the direction of travel
    a2 = a1 - Math.PI;
  } else {
    while (a2 - a1 > Math.PI) a2 -= 2 * Math.PI;
    while (a2 - a1 < -Math.PI) a2 += 2 * Math.PI;
  }
  const steps = Math.max(1, Math.ceil(Math.abs(a2 - a1) / (Math.PI / 8)));
  const out: P2[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = a1 + ((a2 - a1) * k) / steps;
    out.push([p[0] + d * Math.cos(a), p[1] + d * Math.sin(a)]);
  }
  return out;
}

/** Distance in the plane from p to a polyline (closed or open). */
export function lineDistance(p: P2, line: P2[], closed: boolean): number {
  let best = Infinity;
  const n = line.length;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = line[i];
    const b = line[(i + 1) % n];
    const d = sub2(b, a);
    const l2 = d[0] * d[0] + d[1] * d[1];
    const t =
      l2 < 1e-24
        ? 0
        : Math.max(
            0,
            Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2),
          );
    const q: P2 = [a[0] + t * d[0], a[1] + t * d[1]];
    best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
  }
  if (n === 1) best = Math.hypot(p[0] - line[0][0], p[1] - line[0][1]);
  return best;
}

/** Whether p lies inside a closed polygon in the plane (even-odd). */
export function insideLoop(p: P2, loop: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
