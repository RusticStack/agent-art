// Constrained Delaunay triangulation of a flat polygon with holes, with quality refinement:
// corners inserted inside (at the circumcentre of the worst triangle, Ruppert's rule) and, when
// such a corner would lie too near a border segment (inside its 30-degree lens) or outside, the
// segment split at its middle instead. Every point carries a 3D position: inserted points take
// the position of the triangle they fall in (barycentric), split points the middle of their edge,
// so the surface is kept exactly. Plain floating point on coordinates scaled to the unit box.
import type { Vec3 } from "../kernel/mesh/types.ts";

export type P2 = [number, number];

export type CdtOptions = {
  /** Triangles under this smallest angle are refined, degrees (default 20). */
  goal?: number;
  /** Border segments are split only for triangles under this angle, degrees (default goal). */
  splitDeg?: number;
  /** Border segments shorter than this share of the polygon's size are never split (default 0.002). */
  minSegment?: number;
  /** Most points inserted, as a multiple of the border points (default 6, plus 60). */
  budget?: number;
  /** Centre line x = 0 (2D) kept as a border inside the polygon: the polygon is meshed on x >= 0 only. */
  half?: boolean;
  /**
   * Asked before a border segment (a, b) of the loops is split: the 3D points it would then
   * hold (in any order). False keeps it whole.
   */
  canSplit?: (a: number, b: number, points: Vec3[]) => boolean;
  /**
   * Segments that must be edges, besides the loops: with them every triangle inside the outer
   * border is kept (no hole is taken out), for the caller to sort.
   */
  segments?: [number, number][];
};

export type CdtResult = {
  /** 2D points; the first `border` of them are the input points, in order. */
  pts: P2[];
  p3: Vec3[];
  border: number;
  /** CCW triangles (indices into pts). */
  tris: [number, number, number][];
  /**
   * Border segments that were split: the input segment (a, b) as given in the loops, and the
   * points inserted on it in order from a to b.
   */
  splits: { a: number; b: number; points: number[] }[];
  /** Smallest angle of the result, degrees. */
  smallest: number;
};

const DEG = Math.PI / 180;

function orient(a: P2, b: P2, c: P2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function inCircle(a: P2, b: P2, c: P2, d: P2): number {
  const ax = a[0] - d[0];
  const ay = a[1] - d[1];
  const bx = b[0] - d[0];
  const by = b[1] - d[1];
  const cx = c[0] - d[0];
  const cy = c[1] - d[1];
  return (
    (ax * ax + ay * ay) * (bx * cy - cx * by) -
    (bx * bx + by * by) * (ax * cy - cx * ay) +
    (cx * cx + cy * cy) * (ax * by - bx * ay)
  );
}

/** The angle at p between q and r, degrees. */
function angleAt(p: P2, q: P2, r: P2): number {
  const ux = q[0] - p[0];
  const uy = q[1] - p[1];
  const wx = r[0] - p[0];
  const wy = r[1] - p[1];
  const l = Math.hypot(ux, uy) * Math.hypot(wx, wy);
  return l > 0
    ? Math.acos(Math.max(-1, Math.min(1, (ux * wx + uy * wy) / l))) / DEG
    : 0;
}

export function minAngle2(a: P2, b: P2, c: P2): number {
  return Math.min(angleAt(a, b, c), angleAt(b, c, a), angleAt(c, a, b));
}

function circumcentre(a: P2, b: P2, c: P2): P2 | null {
  const d =
    2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-300) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  return [
    (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
    (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
  ];
}

/** Segments ab and cd cross at one point inside both (no shared ends). */
function crosses(a: P2, b: P2, c: P2, d: P2): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

class Mesh2 {
  p: P2[] = [];
  p3: Vec3[] = [];
  t: number[] = [];
  e = new Map<number, number>();
  fixed = new Set<number>();
  private N = 1 << 22;
  key(a: number, b: number) {
    return a * this.N + b;
  }
  ukey(a: number, b: number) {
    return a < b ? a * this.N + b : b * this.N + a;
  }
  alive(i: number) {
    return this.t[i * 3] >= 0;
  }
  tri(i: number): [number, number, number] {
    return [this.t[i * 3], this.t[i * 3 + 1], this.t[i * 3 + 2]];
  }
  add(a: number, b: number, c: number): number {
    const i = this.t.length / 3;
    this.t.push(a, b, c);
    this.e.set(this.key(a, b), i);
    this.e.set(this.key(b, c), i);
    this.e.set(this.key(c, a), i);
    return i;
  }
  kill(i: number) {
    const [a, b, c] = this.tri(i);
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      if (this.e.get(this.key(x, y)) === i) this.e.delete(this.key(x, y));
    this.t[i * 3] = -1;
  }
  across(x: number, y: number): number {
    return this.e.get(this.key(y, x)) ?? -1;
  }
  count() {
    return this.t.length / 3;
  }
  contains(i: number, q: P2, eps: number): boolean {
    const [a, b, c] = this.tri(i);
    const P = this.p;
    return (
      orient(P[a], P[b], q) >= -eps &&
      orient(P[b], P[c], q) >= -eps &&
      orient(P[c], P[a], q) >= -eps
    );
  }
  locate(q: P2, eps = 1e-12): number {
    for (let i = 0; i < this.count(); i++)
      if (this.alive(i) && this.contains(i, q, eps)) return i;
    return -1;
  }
  /**
   * Bowyer-Watson insertion of point v from triangle `start`, the cavity blocked at fixed
   * edges. `skip` is an edge v lies on (a split segment): no triangle is made on it. Returns
   * false (and changes nothing) when a new triangle would not face the right way.
   */
  insert(v: number, start: number, skip?: [number, number]): boolean {
    const P = this.p;
    const q = P[v];
    const cav = new Set<number>([start]);
    const stack = [start];
    const extra = skip ? this.across(skip[0], skip[1]) : -1;
    if (extra >= 0) {
      cav.add(extra);
      stack.push(extra);
    }
    while (stack.length) {
      const i = stack.pop()!;
      const [a, b, c] = this.tri(i);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        if (this.fixed.has(this.ukey(x, y))) continue;
        const j = this.across(x, y);
        if (j < 0 || cav.has(j)) continue;
        const [d, e, f] = this.tri(j);
        if (inCircle(P[d], P[e], P[f], q) > 0) {
          cav.add(j);
          stack.push(j);
        }
      }
    }
    const rim: [number, number][] = [];
    for (const i of cav) {
      const [a, b, c] = this.tri(i);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const j = this.across(x, y);
        if (j >= 0 && cav.has(j)) continue;
        if (
          skip &&
          ((x === skip[0] && y === skip[1]) || (x === skip[1] && y === skip[0]))
        )
          continue;
        rim.push([x, y]);
      }
    }
    for (const [x, y] of rim) {
      const o = orient(P[x], P[y], q);
      const l = Math.hypot(P[y][0] - P[x][0], P[y][1] - P[x][1]);
      if (!(o > 1e-12 * l)) return false;
    }
    for (const i of cav) this.kill(i);
    for (const [x, y] of rim) this.add(x, y, v);
    return true;
  }
  flip(x: number, y: number): boolean {
    const i = this.e.get(this.key(x, y));
    const j = this.e.get(this.key(y, x));
    if (i === undefined || j === undefined) return false;
    const z = this.tri(i).find((v) => v !== x && v !== y)!;
    const w = this.tri(j).find((v) => v !== x && v !== y)!;
    const P = this.p;
    if (!(orient(P[x], P[w], P[z]) > 0 && orient(P[w], P[y], P[z]) > 0))
      return false;
    this.kill(i);
    this.kill(j);
    this.add(x, w, z);
    this.add(w, y, z);
    return true;
  }
}

/**
 * Triangulates the polygon given by `loops` (index lists into `pts`; the outer loop CCW, holes
 * CW) and refines it. Returns null when the polygon cannot be meshed (touching or crossing
 * loops, a border point on another segment), so the caller keeps what it had.
 */
export function triangulatePolygon(
  pts: P2[],
  p3: Vec3[],
  loops: number[][],
  opts: CdtOptions = {},
): CdtResult | null {
  const goal = opts.goal ?? 20;
  const splitDeg = opts.splitDeg ?? goal;
  const n0 = pts.length;
  // scale to the unit box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const s = Math.max(maxX - minX, maxY - minY) || 1;
  // the centre line stays at x = 0 for a half mesh
  const ox = opts.half ? 0 : minX;
  const m = new Mesh2();
  for (let i = 0; i < n0; i++) {
    m.p.push([(pts[i][0] - ox) / s, (pts[i][1] - minY) / s]);
    m.p3.push(p3[i]);
  }
  const segs: [number, number][] = opts.segments ? opts.segments.slice() : [];
  for (const l of loops)
    for (let i = 0; i < l.length; i++) segs.push([l[i], l[(i + 1) % l.length]]);
  // super triangle
  const big = 50;
  const cx0 = opts.half ? 0 : 0.5;
  const sA = m.p.push([cx0 - big, -big]) - 1;
  const sB = m.p.push([cx0 + big, -big]) - 1;
  const sC = m.p.push([cx0, big]) - 1;
  for (let k = 0; k < 3; k++) m.p3.push([0, 0, 0]);
  m.add(sA, sB, sC);
  for (let i = 0; i < n0; i++) {
    const at = m.locate(m.p[i]);
    if (at < 0 || !m.insert(i, at)) return null;
  }
  // border segments of a half mesh: pieces of the centre line inside the polygon
  const P = m.p;
  const inside = (q: P2) => {
    let c = false;
    for (const [a, b] of segs) {
      const A = P[a];
      const B = P[b];
      if (A[1] > q[1] !== B[1] > q[1]) {
        const x = A[0] + ((q[1] - A[1]) * (B[0] - A[0])) / (B[1] - A[1]);
        if (x > q[0]) c = !c;
      }
    }
    return c;
  };
  const splits = new Map<number, { a: number; b: number; points: number[] }>();
  const segOf = new Map<number, { a: number; b: number }>();
  for (const [a, b] of segs) segOf.set(m.ukey(a, b), { a, b });
  let allSegs = segs.slice();
  if (opts.half) {
    // the border crossed by x = 0: a split point there; then the centre pieces inside
    const cut: number[] = [];
    for (const [a, b] of segs) {
      const A = P[a];
      const B = P[b];
      if (Math.abs(A[0]) < 1e-12) {
        cut.push(a);
        continue;
      }
      if (A[0] * B[0] < 0) {
        const r = A[0] / (A[0] - B[0]);
        const v = m.p.push([0, A[1] + r * (B[1] - A[1])]) - 1;
        const a3 = m.p3[a];
        const b3 = m.p3[b];
        m.p3.push([
          a3[0] + r * (b3[0] - a3[0]),
          a3[1] + r * (b3[1] - a3[1]),
          a3[2] + r * (b3[2] - a3[2]),
        ]);
        const at = m.locate(m.p[v]);
        if (at < 0 || !m.insert(v, at)) return null;
        splits.set(m.ukey(a, b), { a, b, points: [v] });
        cut.push(v);
      }
    }
    const nextSegs: [number, number][] = [];
    for (const [a, b] of segs) {
      const sp = splits.get(m.ukey(a, b));
      if (!sp) nextSegs.push([a, b]);
      else {
        nextSegs.push([a, sp.points[0]], [sp.points[0], b]);
        segOf.set(m.ukey(a, sp.points[0]), { a, b });
        segOf.set(m.ukey(sp.points[0], b), { a, b });
      }
    }
    cut.sort((u, w) => P[u][1] - P[w][1]);
    for (let i = 0; i + 1 < cut.length; i++) {
      const a = cut[i];
      const b = cut[i + 1];
      if (P[b][1] - P[a][1] < 1e-12) continue;
      if (inside([0, (P[a][1] + P[b][1]) / 2])) nextSegs.push([a, b]);
    }
    allSegs = nextSegs;
  }
  // constraints recovered by flips
  for (const [a, b] of allSegs) {
    if (m.e.has(m.key(a, b)) || m.e.has(m.key(b, a))) {
      m.fixed.add(m.ukey(a, b));
      continue;
    }
    // a border point on the segment: not a simple polygon
    for (let v = 0; v < m.p.length; v++)
      if (v !== a && v !== b && v < sA) {
        const o = orient(P[a], P[b], P[v]);
        const l2 = (P[b][0] - P[a][0]) ** 2 + (P[b][1] - P[a][1]) ** 2;
        const d =
          (P[v][0] - P[a][0]) * (P[b][0] - P[a][0]) +
          (P[v][1] - P[a][1]) * (P[b][1] - P[a][1]);
        if (Math.abs(o) < 1e-12 * l2 && d > 0 && d < l2) return null;
      }
    const queue: [number, number][] = [];
    const seen = new Set<number>();
    for (let i = 0; i < m.count(); i++) {
      if (!m.alive(i)) continue;
      const [x, y, z] = m.tri(i);
      for (const [u, w] of [
        [x, y],
        [y, z],
        [z, x],
      ]) {
        const k = m.ukey(u, w);
        if (seen.has(k)) continue;
        seen.add(k);
        if (crosses(P[a], P[b], P[u], P[w])) queue.push([u, w]);
      }
    }
    let guard = 0;
    while (queue.length) {
      if (++guard > 20000) return null;
      const [u, w] = queue.shift()!;
      if (!m.e.has(m.key(u, w))) continue;
      if (m.fixed.has(m.ukey(u, w))) return null;
      const i = m.e.get(m.key(u, w))!;
      const j = m.e.get(m.key(w, u));
      if (j === undefined) return null;
      const z = m.tri(i).find((v) => v !== u && v !== w)!;
      const y = m.tri(j).find((v) => v !== u && v !== w)!;
      if (!m.flip(u, w)) {
        queue.push([u, w]);
        continue;
      }
      if (crosses(P[a], P[b], P[z], P[y])) queue.push([z, y]);
    }
    if (!m.e.has(m.key(a, b)) && !m.e.has(m.key(b, a))) return null;
    m.fixed.add(m.ukey(a, b));
  }
  // outside triangles go: flood from the super triangle's corners across free edges
  const out = new Set<number>();
  const st: number[] = [];
  for (let i = 0; i < m.count(); i++)
    if (m.alive(i) && m.tri(i).some((v) => v >= sA && v <= sC)) {
      out.add(i);
      st.push(i);
    }
  while (st.length) {
    const i = st.pop()!;
    const [a, b, c] = m.tri(i);
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      if (m.fixed.has(m.ukey(x, y))) continue;
      const j = m.across(x, y);
      if (j >= 0 && !out.has(j)) {
        out.add(j);
        st.push(j);
      }
    }
  }
  // holes: a triangle whose centre is outside the polygon (by crossings)
  for (let i = 0; i < m.count(); i++) {
    if (!m.alive(i) || out.has(i)) continue;
    const [a, b, c] = m.tri(i);
    const q: P2 = [
      (P[a][0] + P[b][0] + P[c][0]) / 3,
      (P[a][1] + P[b][1] + P[c][1]) / 3,
    ];
    if ((!opts.segments && !inside(q)) || (opts.half && q[0] < 0)) out.add(i);
  }
  for (const i of out) m.kill(i);
  // flood the rest again: a hole region bounded by fixed edges is wholly outside
  // Lawson flips of free edges to the constrained Delaunay mesh
  for (let round = 0; round < 50; round++) {
    let any = false;
    for (let i = 0; i < m.count(); i++) {
      if (!m.alive(i)) continue;
      const [a, b, c] = m.tri(i);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        if (m.fixed.has(m.ukey(x, y))) continue;
        const j = m.across(x, y);
        if (j < 0) continue;
        const z = c === x || c === y ? (a === x || a === y ? b : a) : c;
        const w = m.tri(j).find((v) => v !== x && v !== y)!;
        if (inCircle(P[x], P[y], P[z], P[w]) > 1e-14 && m.flip(x, y)) {
          any = true;
          break;
        }
      }
    }
    if (!any) break;
  }
  // refinement
  const budget = (opts.budget ?? 6) * n0 + 60;
  const minSeg = opts.minSegment ?? 0.002;
  const skip = new Set<string>();
  const tkey = (i: number) =>
    m
      .tri(i)
      .slice()
      .sort((x, y) => x - y)
      .join(",");
  const fixedList = () => {
    const l: [number, number][] = [];
    for (const k of m.fixed) l.push([Math.floor(k / (1 << 22)), k % (1 << 22)]);
    return l;
  };
  const isBorderSeg = (a: number, b: number) =>
    !opts.half || !(Math.abs(P[a][0]) < 1e-12 && Math.abs(P[b][0]) < 1e-12);
  let inserted = 0;
  const splitSeg = (a: number, b: number): boolean => {
    const mid: P2 = [(P[a][0] + P[b][0]) / 2, (P[a][1] + P[b][1]) / 2];
    const a3 = m.p3[a];
    const b3 = m.p3[b];
    const mid3: Vec3 = [
      (a3[0] + b3[0]) / 2,
      (a3[1] + b3[1]) / 2,
      (a3[2] + b3[2]) / 2,
    ];
    const start = m.e.get(m.key(a, b)) ?? m.e.get(m.key(b, a));
    if (start === undefined) return false;
    if (isBorderSeg(a, b) && opts.canSplit) {
      const orig = segOf.get(m.ukey(a, b))!;
      const had = splits.get(m.ukey(orig.a, orig.b))?.points ?? [];
      if (!opts.canSplit(orig.a, orig.b, [...had.map((i) => m.p3[i]), mid3]))
        return false;
    }
    const v = m.p.push(mid) - 1;
    m.p3.push(mid3);
    m.fixed.delete(m.ukey(a, b));
    if (!m.insert(v, start, [a, b])) {
      m.fixed.add(m.ukey(a, b));
      m.p.pop();
      m.p3.pop();
      return false;
    }
    m.fixed.add(m.ukey(a, v));
    m.fixed.add(m.ukey(v, b));
    if (isBorderSeg(a, b)) {
      const orig = segOf.get(m.ukey(a, b))!;
      segOf.set(m.ukey(a, v), orig);
      segOf.set(m.ukey(v, b), orig);
      const k = m.ukey(orig.a, orig.b);
      const sp = splits.get(k) ?? { a: orig.a, b: orig.b, points: [] };
      splits.set(k, sp);
      // keep the points ordered from a to b
      sp.points.push(v);
      const A = P[orig.a];
      sp.points.sort(
        (u, w) =>
          Math.hypot(P[u][0] - A[0], P[u][1] - A[1]) -
          Math.hypot(P[w][0] - A[0], P[w][1] - A[1]),
      );
    } else segOf.set(m.ukey(a, v), segOf.get(m.ukey(a, b)) ?? { a, b });
    return true;
  };
  for (let it = 0; it < budget * 3 && inserted < budget; it++) {
    let worst = -1;
    let wa = goal;
    for (let i = 0; i < m.count(); i++) {
      if (!m.alive(i)) continue;
      const [a, b, c] = m.tri(i);
      const ang = minAngle2(P[a], P[b], P[c]);
      if (ang < wa && !skip.has(tkey(i))) {
        wa = ang;
        worst = i;
      }
    }
    if (worst < 0) break;
    const [a, b, c] = m.tri(worst);
    // the smallest angle between two border segments is the polygon's own: left
    const corners = [a, b, c].map((v, k) => {
      const p = [a, b, c][(k + 1) % 3];
      const q = [a, b, c][(k + 2) % 3];
      return { v, p, q, ang: angleAt(P[v], P[p], P[q]) };
    });
    const at = corners.reduce((x, y) => (x.ang <= y.ang ? x : y));
    if (m.fixed.has(m.ukey(at.v, at.p)) && m.fixed.has(m.ukey(at.v, at.q))) {
      skip.add(tkey(worst));
      continue;
    }
    const cc = circumcentre(P[a], P[b], P[c]);
    if (!cc) {
      skip.add(tkey(worst));
      continue;
    }
    // encroached segments: the centre inside a segment's 30-degree lens, or beyond it
    const enc: [number, number][] = [];
    for (const [u, w] of fixedList()) {
      const ux = P[u][0] - cc[0];
      const uy = P[u][1] - cc[1];
      const wx = P[w][0] - cc[0];
      const wy = P[w][1] - cc[1];
      const l = Math.hypot(ux, uy) * Math.hypot(wx, wy);
      if (l > 0 && (ux * wx + uy * wy) / l < -0.5) enc.push([u, w]);
    }
    let loc = enc.length ? -1 : m.locate(cc);
    if (!enc.length && loc < 0) {
      // outside: the segment between the triangle and its centre
      const g: P2 = [
        (P[a][0] + P[b][0] + P[c][0]) / 3,
        (P[a][1] + P[b][1] + P[c][1]) / 3,
      ];
      for (const [u, w] of fixedList())
        if (crosses(g, cc, P[u], P[w])) {
          enc.push([u, w]);
          break;
        }
      if (!enc.length) {
        skip.add(tkey(worst));
        continue;
      }
    }
    if (enc.length) {
      let did = false;
      if (wa < splitDeg)
        for (const [u, w] of enc) {
          const l = Math.hypot(P[w][0] - P[u][0], P[w][1] - P[u][1]);
          if (l < minSeg) continue;
          if (splitSeg(u, w)) {
            did = true;
            inserted++;
            break;
          }
        }
      if (did) continue;
      // the segment is kept whole: the centre itself when it lies inside
      loc = m.locate(cc);
      if (loc < 0) {
        skip.add(tkey(worst));
        continue;
      }
    }
    // the centre's 3D place: barycentric in the triangle it falls in
    const [x, y, z] = m.tri(loc);
    const area = orient(P[x], P[y], P[z]) || 1;
    const wx = orient(P[y], P[z], cc) / area;
    const wy = orient(P[z], P[x], cc) / area;
    const wz = 1 - wx - wy;
    const X = m.p3[x];
    const Y = m.p3[y];
    const Z = m.p3[z];
    const v = m.p.push(cc) - 1;
    m.p3.push([
      wx * X[0] + wy * Y[0] + wz * Z[0],
      wx * X[1] + wy * Y[1] + wz * Z[1],
      wx * X[2] + wy * Y[2] + wz * Z[2],
    ]);
    if (!m.insert(v, loc)) {
      m.p.pop();
      m.p3.pop();
      skip.add(tkey(worst));
      continue;
    }
    inserted++;
  }
  const tris: [number, number, number][] = [];
  let smallest = 180;
  for (let i = 0; i < m.count(); i++) {
    if (!m.alive(i)) continue;
    const t = m.tri(i);
    if (t.some((v) => v >= sA && v <= sC)) return null;
    tris.push(t);
    smallest = Math.min(smallest, minAngle2(P[t[0]], P[t[1]], P[t[2]]));
  }
  // back to the caller's units; super triangle points stay (unused) so indices hold
  const outPts: P2[] = m.p.map((p) => [p[0] * s + ox, p[1] * s + minY]);
  return {
    pts: outPts,
    p3: m.p3,
    border: n0,
    tris,
    splits: [...splits.values()],
    smallest,
  };
}
