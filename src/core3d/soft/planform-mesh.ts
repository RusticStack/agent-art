// The planform body's mesh: the half plan (x >= 0) triangulated once (constrained Delaunay, with the
// plan's corners, crease lines and spine edges as edges), its points placed where the surface needs
// them (a point goes where the flat triangles leave the surface by more than `tol`, never nearer
// than `least` to another point), then lifted twice: the top and the bottom height at every point.
// Where the plan's edge closes (sharp, round) top and bottom meet in one point; where it keeps a
// thickness (blunt, cut) a wall joins them, and a cut end is one flat face with an optional rim and
// recess. The half is mirrored across x 0 and shares its centre-line points with the mirror.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { triangulatePolygon, minAngle2 } from "./cdt.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { dropPoints } from "./one-side.ts";
import {
  lineDist,
  segDist,
  type BorderSeg,
  type PlanField,
  type V2,
} from "./planform-field.ts";

const EPS = 1e-9;

/** The least angle of a 3D triangle, degrees (0 when degenerate). */
export function triAngle(a: Vec3, b: Vec3, c: Vec3): number {
  const P = [a, b, c];
  let m = 180;
  for (let k = 0; k < 3; k++) {
    const o = P[k];
    const u = [0, 1, 2].map((j) => P[(k + 1) % 3][j] - o[j]);
    const w = [0, 1, 2].map((j) => P[(k + 2) % 3][j] - o[j]);
    const l = Math.hypot(u[0], u[1], u[2]) * Math.hypot(w[0], w[1], w[2]);
    if (l < 1e-24) return 0;
    const cs = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / l;
    m = Math.min(m, (Math.acos(Math.max(-1, Math.min(1, cs))) * 180) / Math.PI);
  }
  return m;
}

/** Signed area of a loop in (x, z). */
export function area2(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
}

export function insidePoly(q: V2, p: V2[]): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const A = p[i];
    const B = p[j];
    if (A[1] > q[1] !== B[1] > q[1]) {
      const x = A[0] + ((q[1] - A[1]) * (B[0] - A[0])) / (B[1] - A[1]);
      if (x > q[0]) c = !c;
    }
  }
  return c;
}

/** The polygon's part with x >= 0 (Sutherland-Hodgman against the centre plane). */
export function clipHalf(p: V2[]): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const ina = a[0] >= 0;
    const inb = b[0] >= 0;
    if (ina) out.push([Math.max(0, a[0]), a[1]]);
    if (ina !== inb) {
      const t = a[0] / (a[0] - b[0]);
      out.push([0, a[1] + t * (b[1] - a[1])]);
    }
  }
  // no repeated points
  const clean: V2[] = [];
  for (const q of out) {
    const l = clean[clean.length - 1];
    if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 1e-6) clean.push(q);
  }
  while (
    clean.length > 2 &&
    Math.hypot(
      clean[0][0] - clean[clean.length - 1][0],
      clean[0][1] - clean[clean.length - 1][1],
    ) < 1e-6
  )
    clean.pop();
  // centre points in a row: only the two ends of each centre run stay
  const keep = clean.filter((q, i) => {
    if (q[0] > EPS) return true;
    const a = clean[(i - 1 + clean.length) % clean.length];
    const b = clean[(i + 1) % clean.length];
    return !(a[0] <= EPS && b[0] <= EPS);
  });
  return area2(keep) < 0 ? keep.reverse() : keep;
}

/** Douglas-Peucker on a closed loop that keeps the marked points. */
export function simplifyLoop(p: V2[], keep: boolean[], tol: number): number[] {
  const n = p.length;
  let anchors = p.map((_, i) => i).filter((i) => keep[i]);
  if (anchors.length < 2) {
    // the two points furthest apart
    let best = [0, 1];
    let bd = -1;
    for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 64)))
      for (let j = 0; j < n; j++) {
        const d = Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]);
        if (d > bd) ((bd = d), (best = [i, j]));
      }
    anchors = [...new Set([...anchors, ...best])].sort((a, b) => a - b);
  }
  const out = new Set<number>(anchors);
  const rec = (i: number, j: number) => {
    // indices i..j round the loop
    const len = (j - i + n) % n;
    if (len < 2) return;
    const A = p[i];
    const B = p[j];
    let bd = 0;
    let bk = -1;
    for (let s = 1; s < len; s++) {
      const k = (i + s) % n;
      const d = segDist(p[k], A, B);
      if (d > bd) ((bd = d), (bk = k));
    }
    if (bd > tol && bk >= 0) {
      out.add(bk);
      rec(i, bk);
      rec(bk, j);
    }
  };
  for (let a = 0; a < anchors.length; a++)
    rec(anchors[a], anchors[(a + 1) % anchors.length]);
  return [...out].sort((a, b) => a - b);
}

/** Polylines cut to the plan's inside (a `margin` in from its edge), sampled every `step` metres, crossings shared. */
export function constraintLines(
  lines: V2[][],
  inside: (q: V2) => boolean,
  edgeDist: (q: V2) => number,
  margin: number | number[],
  step: number,
): { lines: V2[][]; src: number[] } {
  const runs: V2[][] = [];
  const src: number[] = [];
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    const mg = Array.isArray(margin) ? margin[li] : margin;
    // dense samples
    const dense: V2[] = [];
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i];
      const b = l[i + 1];
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (step / 8)),
      );
      for (let k = 0; k < n; k++)
        dense.push([
          a[0] + ((b[0] - a[0]) * k) / n,
          a[1] + ((b[1] - a[1]) * k) / n,
        ]);
    }
    if (l.length) dense.push(l[l.length - 1]);
    let cur: V2[] = [];
    for (const q of dense) {
      // off the centre line too (it is the half plan's border)
      if (q[0] > Math.min(step * 0.3, 0.05) && inside(q) && edgeDist(q) > mg)
        cur.push(q);
      else {
        if (cur.length > 1) (runs.push(cur), src.push(li));
        cur = [];
      }
    }
    if (cur.length > 1) (runs.push(cur), src.push(li));
  }
  // resample each run every `step` (ends kept)
  const out = runs.map((r) => {
    const len: number[] = [0];
    for (let i = 1; i < r.length; i++)
      len.push(
        len[i - 1] + Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]),
      );
    const L = len[len.length - 1];
    const n = Math.max(1, Math.round(L / step));
    const pts: V2[] = [];
    let j = 0;
    for (let k = 0; k <= n; k++) {
      const s = (L * k) / n;
      while (j < r.length - 2 && len[j + 1] < s) j++;
      const t = (s - len[j]) / Math.max(1e-12, len[j + 1] - len[j]);
      pts.push([
        r[j][0] + t * (r[j + 1][0] - r[j][0]),
        r[j][1] + t * (r[j + 1][1] - r[j][1]),
      ]);
    }
    return pts;
  });
  // crossings: a shared point on both lines
  const cross = (a: V2, b: V2, c: V2, d: V2): V2 | null => {
    const r: V2 = [b[0] - a[0], b[1] - a[1]];
    const s: V2 = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) return null;
    return [a[0] + t * r[0], a[1] + t * r[1]];
  };
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      let again = true;
      let guard = 0;
      while (again && guard++ < 50) {
        again = false;
        outer: for (let a = 0; a + 1 < out[i].length; a++)
          for (let c = 0; c + 1 < out[j].length; c++) {
            const x = cross(out[i][a], out[i][a + 1], out[j][c], out[j][c + 1]);
            if (x) {
              out[i].splice(a + 1, 0, x);
              out[j].splice(c + 1, 0, [x[0], x[1]]);
              again = true;
              break outer;
            }
          }
      }
    }
  const keep = out.map((l) => l.length > 1);
  return {
    lines: out.filter((_, i) => keep[i]),
    src: src.filter((_, i) => keep[i]),
  };
}

/**
 * Rows along the plan's edge, `d` metres in (one run per stretch where the edge is that far):
 * the bands where a round or sharp edge closes become long strips, not scattered triangles.
 */
export function edgeRows(
  segs: { a: V2; b: V2; edge: { kind: string; r: number } }[],
  inside: (q: V2) => boolean,
  edgeDist: (q: V2) => number,
  fractions: number[],
  least: number,
  step: number,
): { rows: V2[][]; margins: number[] } {
  const rows: V2[][] = [];
  const margins: number[] = [];
  for (const f of fractions) {
    // every accepted point in loop order; a run breaks where two in a row lie far apart
    let cur: V2[] = [];
    const flush = () => {
      if (cur.length > 1) {
        rows.push(cur);
        margins.push(0);
      }
      cur = [];
    };
    for (const s of segs) {
      const d = s.edge.r * f;
      if (s.edge.kind === "cut" || d < least * 0.35) continue;
      const dx = s.b[0] - s.a[0];
      const dz = s.b[1] - s.a[1];
      const L = Math.hypot(dx, dz);
      if (L < 1e-9) continue;
      // the inside is on the left of a counter-clockwise loop
      const n: V2 = [-dz / L, dx / L];
      const k = Math.max(1, Math.ceil(L / (step / 6)));
      for (let i = 0; i <= k; i++) {
        const p: V2 = [
          s.a[0] + (dx * i) / k + n[0] * d,
          s.a[1] + (dz * i) / k + n[1] * d,
        ];
        if (!(p[0] >= 0 && inside(p) && Math.abs(edgeDist(p) - d) < 0.1 * d))
          continue;
        const l = cur[cur.length - 1];
        if (
          l &&
          Math.hypot(p[0] - l[0], p[1] - l[1]) > Math.max(step * 0.75, 2.5 * d)
        )
          flush();
        const l2 = cur[cur.length - 1];
        if (!l2 || Math.hypot(p[0] - l2[0], p[1] - l2[1]) > step / 12)
          cur.push(p);
      }
    }
    flush();
  }
  return { rows, margins };
}

export interface BorderPoint {
  p: V2;
  /** The edge of the segment that starts at this point. */
  seg: Omit<BorderSeg, "a" | "b">;
}

export interface PlanMesh2 {
  pts: V2[];
  tris: [number, number, number][];
  /** Boundary edges (u, v) in the loop's direction with their edge. */
  bound: { u: number; v: number; seg: Omit<BorderSeg, "a" | "b"> }[];
  /** Constraint edges (vertex pairs) kept as hard edges. */
  hard: [number, number][];
  smallest2: number;
  rounds: number;
  /** The largest gap between the flat triangles and the smooth skin, and where (plan point). */
  dev: { err: number; at: V2 };
}

/**
 * Places the plan's points and triangulates it: rounds of constrained Delaunay triangulation, each
 * adding the points where the flat triangles leave the field's top or bottom by more than `tol`
 * (none nearer than `least` to another), then one pass for the triangles' least angle (`goal`).
 */
export function planMesh(
  field: PlanField,
  border0: BorderPoint[],
  holes: BorderPoint[][],
  lines: V2[][],
  opts: {
    tol: number;
    least: number;
    maxEdge: number;
    goal: number;
    maxPoints?: number;
    borderStep?: number;
  },
): PlanMesh2 | null {
  let border = border0.slice();
  const holeLoops = holes.map((h) => h.slice());
  const cache = new Map<string, { top: number; bot: number }>();
  const hAt = (q: V2) => {
    const k = `${q[0]},${q[1]}`;
    let v = cache.get(k);
    if (!v) {
      v = field.heights(q[0], q[1]);
      cache.set(k, v);
    }
    return v;
  };
  // border segments no longer than maxEdge
  const splitLong = (loop: BorderPoint[]): BorderPoint[] => {
    const out: BorderPoint[] = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      out.push(a);
      const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
      const n = Math.ceil(L / (opts.borderStep ?? opts.maxEdge));
      for (let k = 1; k < n; k++)
        out.push({
          p: [
            a.p[0] + ((b.p[0] - a.p[0]) * k) / n,
            a.p[1] + ((b.p[1] - a.p[1]) * k) / n,
          ],
          seg: a.seg,
        });
    }
    return out;
  };
  border = splitLong(border);
  for (let h = 0; h < holeLoops.length; h++)
    holeLoops[h] = splitLong(holeLoops[h]);
  // constraint points (shared where lines cross)
  const conPts: V2[] = [];
  const conKey = new Map<string, number>();
  const conSegs: [number, number][] = [];
  for (const l of lines) {
    let prev = -1;
    for (const q of l) {
      const k = `${q[0].toFixed(9)},${q[1].toFixed(9)}`;
      let i = conKey.get(k);
      if (i === undefined) {
        i = conPts.push(q) - 1;
        conKey.set(k, i);
      }
      if (prev >= 0 && prev !== i) conSegs.push([prev, i]);
      prev = i;
    }
  }
  // interior seed points on a grid of maxEdge (rows offset), away from the border and lines
  const extra: V2[] = [];
  const allBorder = [...border, ...holeLoops.flat()];
  const near = (q: V2, list: V2[], r: number) =>
    list.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < r);
  const outerPoly = border.map((b) => b.p);
  const inPlan = (q: V2) =>
    insidePoly(q, outerPoly) &&
    !holeLoops.some((h) =>
      insidePoly(
        q,
        h.map((b) => b.p),
      ),
    );
  const bdist = (q: V2) => {
    let d = Infinity;
    for (const loop of [border, ...holeLoops])
      for (let i = 0; i < loop.length; i++)
        d = Math.min(d, segDist(q, loop[i].p, loop[(i + 1) % loop.length].p));
    return d;
  };
  {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const b of border) {
      x0 = Math.min(x0, b.p[0]);
      x1 = Math.max(x1, b.p[0]);
      z0 = Math.min(z0, b.p[1]);
      z1 = Math.max(z1, b.p[1]);
    }
    const s = opts.maxEdge;
    const dz = s * 0.866;
    let row = 0;
    for (let z = z0 + dz / 2; z < z1; z += dz, row++)
      for (let x = x0 + (row % 2 ? s / 2 : s / 4); x < x1; x += s) {
        const q: V2 = [x, z];
        if (!inPlan(q)) continue;
        if (bdist(q) < s * 0.45) continue;
        if (near(q, conPts, s * 0.45)) continue;
        if (
          conSegs.some(([a, b]) => segDist(q, conPts[a], conPts[b]) < s * 0.3)
        )
          continue;
        extra.push(q);
      }
  }
  const run = (goal: number) => {
    const pts: V2[] = [];
    const loops: number[][] = [];
    const bl: number[] = [];
    for (const b of border) bl.push(pts.push(b.p) - 1);
    loops.push(bl);
    for (const h of holeLoops) {
      const l: number[] = [];
      for (const b of h) l.push(pts.push(b.p) - 1);
      loops.push(l);
    }
    const c0 = pts.length;
    for (const q of conPts) pts.push(q);
    for (const q of extra) pts.push(q);
    const p3: Vec3[] = pts.map((q) => [q[0], 0, q[1]]);
    const res = triangulatePolygon(pts, p3, loops, {
      goal,
      segments: conSegs.map(([a, b]) => [a + c0, b + c0] as [number, number]),
      budget: goal > 0 ? 2 : 0,
      minSegment: 0.0005,
    });
    return res;
  };
  // the grid of points used by the least-size rule
  const cell = Math.max(opts.least, 1e-3);
  const grid = new Map<string, V2[]>();
  const gkey = (q: V2) =>
    `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`;
  const gadd = (q: V2) => {
    const k = gkey(q);
    const l = grid.get(k);
    if (l) l.push(q);
    else grid.set(k, [q]);
  };
  const gnear = (q: V2, lim = opts.least): boolean => {
    const cx = Math.floor(q[0] / cell);
    const cz = Math.floor(q[1] / cell);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const p of grid.get(`${cx + i},${cz + j}`) ?? [])
          if (Math.hypot(p[0] - q[0], p[1] - q[1]) < lim) return true;
    return false;
  };
  for (const b of allBorder) gadd(b.p);
  for (const q of conPts) gadd(q);
  for (const q of extra) gadd(q);
  const maxPoints = opts.maxPoints ?? 9000;
  let rounds = 0;
  const SAMPLES: [number, number, number][] = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.5, 0.5, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
    [2 / 3, 1 / 6, 1 / 6],
    [1 / 6, 2 / 3, 1 / 6],
    [1 / 6, 1 / 6, 2 / 3],
  ];
  let res = run(0);
  if (!res) return null;
  for (; rounds < 40; rounds++) {
    const r = res!;
    const nb = border.length;
    // edges that may not take a point: a hole's border, a constraint line
    const fixedEdge = new Set<string>();
    {
      let o = nb;
      for (const h of holeLoops) {
        for (let i = 0; i < h.length; i++) {
          const u = o + i;
          const v = o + ((i + 1) % h.length);
          fixedEdge.add(`${Math.min(u, v)},${Math.max(u, v)}`);
        }
        o += h.length;
      }
      for (const [a, b] of conSegs)
        fixedEdge.add(`${Math.min(a + o, b + o)},${Math.max(a + o, b + o)}`);
    }
    const cand: { q: V2; err: number; seg?: number }[] = [];
    for (const [a, b, c] of r.tris) {
      const P = [r.pts[a], r.pts[b], r.pts[c]];
      const H = P.map(hAt);
      let best = 0;
      let bq: V2 | null = null;
      let bseg: number | undefined;
      for (const w of SAMPLES) {
        const q: V2 = [
          w[0] * P[0][0] + w[1] * P[1][0] + w[2] * P[2][0],
          w[0] * P[0][1] + w[1] * P[1][1] + w[2] * P[2][1],
        ];
        const t = w[0] * H[0].top + w[1] * H[1].top + w[2] * H[2].top;
        const bt = w[0] * H[0].bot + w[1] * H[1].bot + w[2] * H[2].bot;
        const h = hAt(q);
        const err = Math.max(Math.abs(h.top - t), Math.abs(h.bot - bt));
        if (err > best) {
          // an edge midpoint on the outer border: a split of that border segment
          let seg: number | undefined;
          const zero = w.findIndex((x) => x === 0);
          if (zero >= 0) {
            const ids = [a, b, c].filter((_, k) => k !== zero);
            const [u, v] = ids;
            if (u < nb && v < nb && ((u + 1) % nb === v || (v + 1) % nb === u))
              seg = (v + 1) % nb === u ? v : u;
            else if (fixedEdge.has(`${Math.min(u, v)},${Math.max(u, v)}`))
              continue;
          }
          best = err;
          bq = q;
          bseg = seg;
        }
      }
      if (bq && best > opts.tol) cand.push({ q: bq, err: best, seg: bseg });
    }
    if (!cand.length) break;
    cand.sort((x, y) => y.err - x.err);
    const splits = new Map<number, V2[]>();
    let added = 0;
    for (const c of cand) {
      if (extra.length + border.length + conPts.length >= maxPoints) break;
      if (gnear(c.q)) continue;
      gadd(c.q);
      if (c.seg !== undefined) {
        const l = splits.get(c.seg) ?? [];
        l.push(c.q);
        splits.set(c.seg, l);
      } else extra.push(c.q);
      added++;
    }
    if (!added) break;
    if (splits.size) {
      const nbx: BorderPoint[] = [];
      border.forEach((b, i) => {
        nbx.push(b);
        const l = (splits.get(i) ?? []).sort(
          (u, w) =>
            Math.hypot(u[0] - b.p[0], u[1] - b.p[1]) -
            Math.hypot(w[0] - b.p[0], w[1] - b.p[1]),
        );
        for (const q of l) nbx.push({ p: q, seg: b.seg });
      });
      border = nbx;
    }
    const nr = run(0);
    if (!nr) break;
    res = nr;
  }
  // the least angle pass
  const fin = (opts.goal > 0 ? run(opts.goal) : null) ?? res!;
  // boundary edges: used by one triangle
  const use = new Map<string, number>();
  const ek = (u: number, v: number) => `${u},${v}`;
  for (const [a, b, c] of fin.tris)
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      use.set(ek(u, v), 1);
  const bound: PlanMesh2["bound"] = [];
  const allLoops = [border, ...holeLoops];
  const segOf = (q: V2): Omit<BorderSeg, "a" | "b"> => {
    let best = allLoops[0][0].seg;
    let bd = Infinity;
    for (const loop of allLoops)
      for (let i = 0; i < loop.length; i++) {
        const d = segDist(q, loop[i].p, loop[(i + 1) % loop.length].p);
        if (d < bd) ((bd = d), (best = loop[i].seg));
      }
    return best;
  };
  for (const [a, b, c] of fin.tris)
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      if (!use.has(ek(v, u))) {
        const P = fin.pts;
        const mid: V2 = [(P[u][0] + P[v][0]) / 2, (P[u][1] + P[v][1]) / 2];
        bound.push({ u, v, seg: segOf(mid) });
      }
  // constraint edges in the final mesh (hard edges)
  const conIdx = new Map<string, number>();
  fin.pts.forEach((q, i) =>
    conIdx.set(`${q[0].toFixed(9)},${q[1].toFixed(9)}`, i),
  );
  const hard: [number, number][] = [];
  for (const [a, b] of conSegs) {
    const u = conIdx.get(
      `${conPts[a][0].toFixed(9)},${conPts[a][1].toFixed(9)}`,
    );
    const v = conIdx.get(
      `${conPts[b][0].toFixed(9)},${conPts[b][1].toFixed(9)}`,
    );
    if (
      u !== undefined &&
      v !== undefined &&
      (use.has(ek(u, v)) || use.has(ek(v, u)))
    )
      hard.push([u, v]);
  }
  // triangles inside holes go
  const tris = fin.tris.filter(([a, b, c]) => {
    const q: V2 = [
      (fin.pts[a][0] + fin.pts[b][0] + fin.pts[c][0]) / 3,
      (fin.pts[a][1] + fin.pts[b][1] + fin.pts[c][1]) / 3,
    ];
    return !holeLoops.some((h) =>
      insidePoly(
        q,
        h.map((b) => b.p),
      ),
    );
  });
  let smallest2 = 180;
  for (const [a, b, c] of tris)
    smallest2 = Math.min(
      smallest2,
      minAngle2(fin.pts[a], fin.pts[b], fin.pts[c]),
    );
  // the largest gap left between the flat triangles and the smooth skin
  const dev = { err: 0, at: [0, 0] as V2 };
  for (const [a, b, c] of tris) {
    const P = [fin.pts[a], fin.pts[b], fin.pts[c]];
    const H = P.map(hAt);
    for (const w of SAMPLES) {
      const q: V2 = [
        w[0] * P[0][0] + w[1] * P[1][0] + w[2] * P[2][0],
        w[0] * P[0][1] + w[1] * P[1][1] + w[2] * P[2][1],
      ];
      const h = hAt(q);
      const err = Math.max(
        Math.abs(h.top - (w[0] * H[0].top + w[1] * H[1].top + w[2] * H[2].top)),
        Math.abs(h.bot - (w[0] * H[0].bot + w[1] * H[1].bot + w[2] * H[2].bot)),
      );
      if (err > dev.err) ((dev.err = err), (dev.at = q));
    }
  }
  return { pts: fin.pts, tris, bound, hard, smallest2, rounds, dev };
}

/** Whether the plan with these lines as edges can be triangulated (one plain pass). */
export function triangulates(
  border: BorderPoint[],
  holes: BorderPoint[][],
  lines: V2[][],
): boolean {
  const pts: V2[] = [];
  const loops: number[][] = [];
  for (const loop of [border, ...holes]) {
    const l: number[] = [];
    for (const b of loop) l.push(pts.push(b.p) - 1);
    loops.push(l);
  }
  const key = new Map<string, number>();
  const segs: [number, number][] = [];
  for (const l of lines) {
    let prev = -1;
    for (const q of l) {
      const k = `${q[0].toFixed(9)},${q[1].toFixed(9)}`;
      let i = key.get(k);
      if (i === undefined) {
        i = pts.push(q) - 1;
        key.set(k, i);
      }
      if (prev >= 0 && prev !== i) segs.push([prev, i]);
      prev = i;
    }
  }
  const p3: Vec3[] = pts.map((q) => [q[0], 0, q[1]]);
  return !!triangulatePolygon(pts, p3, loops, {
    goal: 0,
    segments: segs,
    budget: 0,
  });
}

export interface CutFace {
  name: string;
  inset: number;
  recess: number;
  /** Degrees from upright, its top leaning out along the plan (negative: in); default 0. */
  rake?: number;
}

export interface Lifted {
  positions: number[];
  triangles: number[];
  region: number[];
  regionNames: string[];
  hard: number[];
  /** Per 2D point: its top and bottom vertex. */
  top: number[];
  bot: number[];
  /** Lines for the reply (a cut built plainer than stated, and why). */
  notes: string[];
  /** Points taken out of the top and of the bottom skin (lines of the other skin only). */
  dropped?: [number, number];
}

/** Whether segments ab and cd cross at a point inside both. */
function crossesProper(a: V2, b: V2, c: V2, d: V2): boolean {
  const o = (p: V2, q: V2, r: V2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Makes every triangle's winding agree with its neighbours' and the volume positive. */
export function orient(pos: number[], tri: number[]): void {
  const nt = tri.length / 3;
  const edge = new Map<string, number[]>();
  const k = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const key = k(tri[t * 3 + e], tri[t * 3 + ((e + 1) % 3)]);
      const l = edge.get(key);
      if (l) l.push(t);
      else edge.set(key, [t]);
    }
  const seen = new Uint8Array(nt);
  const has = (t: number, u: number, v: number) => {
    for (let e = 0; e < 3; e++)
      if (tri[t * 3 + e] === u && tri[t * 3 + ((e + 1) % 3)] === v) return true;
    return false;
  };
  for (let s = 0; s < nt; s++) {
    if (seen[s]) continue;
    seen[s] = 1;
    const st = [s];
    const comp = [s];
    while (st.length) {
      const t = st.pop()!;
      for (let e = 0; e < 3; e++) {
        const u = tri[t * 3 + e];
        const v = tri[t * 3 + ((e + 1) % 3)];
        for (const o of edge.get(k(u, v)) ?? []) {
          if (o === t || seen[o]) continue;
          // the neighbour must run the shared edge the other way
          if (has(o, u, v)) {
            const x = tri[o * 3 + 1];
            tri[o * 3 + 1] = tri[o * 3 + 2];
            tri[o * 3 + 2] = x;
          }
          seen[o] = 1;
          st.push(o);
          comp.push(o);
        }
      }
    }
    let vol = 0;
    for (const t of comp) {
      const a = tri[t * 3] * 3;
      const b = tri[t * 3 + 1] * 3;
      const c = tri[t * 3 + 2] * 3;
      vol +=
        pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) -
        pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) +
        pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
    }
    if (vol < 0)
      for (const t of comp) {
        const x = tri[t * 3 + 1];
        tri[t * 3 + 1] = tri[t * 3 + 2];
        tri[t * 3 + 2] = x;
      }
  }
}

/** Lifts the plan mesh to the closed, mirrored body. */
export function liftPlan(
  op: string,
  field: PlanField,
  m: PlanMesh2,
  cuts: CutFace[],
  bands: { name: string; pts: V2[]; width: number }[],
  opts: {
    /** Walls and cut faces taller than this get points up their sides (a faceted build). */
    wallStep?: number;
    /** Per plan point: 1 on lines of the top skin only, -1 of the bottom only (the other skin drops it), 0 both. */
    only?: Int8Array;
  } = {},
): Lifted {
  const droppedPts = [0, 0];
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  const regIdx = new Map<string, number>();
  const R = (role: string) => {
    const n = `${op}:${role}`;
    let i = regIdx.get(n);
    if (i === undefined) {
      i = names.push(n) - 1;
      regIdx.set(n, i);
    }
    return i;
  };
  const add = (p: Vec3) => pos.push(p[0], p[1], p[2]) / 3 - 1;
  const warn: string[] = [];
  const marks = (mm: PlanMesh2) => {
    const isBound = new Uint8Array(mm.pts.length);
    // 1: beside a closing edge (sharp, round), 2: beside a blunt edge (keeps a wall)
    const closes = new Uint8Array(mm.pts.length);
    for (const b of mm.bound) {
      isBound[b.u] = 1;
      isBound[b.v] = 1;
      // the centre line is no edge
      if (mm.pts[b.u][0] <= EPS && mm.pts[b.v][0] <= EPS) continue;
      const k = b.seg.edge.kind;
      // a designed edge with a low flat side closes at its shoulder; a taller side is a wall, and
      // so is every designed side of a faceted build (its corners taken from where they turn)
      const tall =
        k === "designed" &&
        ((b.seg.edge.design?.side ?? 0) >= 0.1 || field.designWall > 0);
      const f =
        k === "blunt" || tall
          ? 2
          : k === "sharp" || k === "round" || k === "designed"
            ? 1
            : 0;
      for (const v of [b.u, b.v]) closes[v] |= f;
    }
    return { isBound, closes };
  };
  let { isBound, closes } = marks(m);
  // a plan edge across the inside between two points of a closing edge (where top and bottom meet
  // in one point) would pinch both skins into one edge there (the wing between a notch's corner and
  // the trailing edge at large panels): its middle is taken as a point of the inside
  {
    const sp = splitChords(m, (i) => isBound[i] === 1 && closes[i] === 1);
    if (sp.split) {
      m = sp.mesh;
      ({ isBound, closes } = marks(m));
      if (opts.only) {
        const o = new Int8Array(m.pts.length);
        o.set(opts.only.subarray(0, Math.min(opts.only.length, o.length)));
        opts = { ...opts, only: o };
      }
      warn.push(
        `${sp.split} plan edge${sp.split > 1 ? "s" : ""} across the inside between two points of a closing edge took a point at the middle (top and bottom would have met along it): at ${sp.at.map((q) => `[${q.map((v) => Math.round(v * 1000) / 1000).join(", ")}]`).join(", ")}`,
      );
    }
  }
  const top: number[] = [];
  const bot: number[] = [];
  // only the points a triangle uses (the triangulation's helper points are left out)
  const used = new Uint8Array(m.pts.length);
  for (const [a, b, c] of m.tris) used[a] = used[b] = used[c] = 1;
  m.pts.forEach((q, i) => {
    if (!used[i]) {
      top.push(-1);
      bot.push(-1);
      return;
    }
    const h = field.heights(q[0], q[1]);
    // on a closing edge top and bottom meet in one point (a few millimetres of thickness left by
    // the edge's steep start would be a wall of slivers)
    if (isBound[i] && closes[i] === 1) {
      const t = add([q[0], (h.top + h.bot) / 2, q[1]]);
      top.push(t);
      bot.push(t);
      return;
    }
    const t = add([q[0], h.top, q[1]]);
    top.push(t);
    if (isBound[i] && q[0] > EPS && h.top - h.bot < 1e-5) bot.push(t);
    else if (isBound[i] && q[0] <= EPS && h.top - h.bot < 1e-5) bot.push(t);
    else bot.push(add([q[0], h.bot, q[1]]));
  });
  // a raked cut end: its top skin points move out along the plan by (top - mid) x tan(rake), its
  // bottom ones by (bot - mid) x tan(rake) (in): the face leans, the skin beside it follows
  const leanOf = new Map<string, { mid: Map<number, number>; t: number }>();
  {
    const nrm = new Map<number, [number, number, number]>();
    for (const b of m.bound) {
      const name = b.seg?.cut;
      if (!name) continue;
      const rk = cuts.find((c) => c.name === name)?.rake ?? 0;
      if (!rk) continue;
      const P = m.pts;
      if (P[b.u][0] <= EPS && P[b.v][0] <= EPS) continue;
      const dx = P[b.v][0] - P[b.u][0];
      const dz = P[b.v][1] - P[b.u][1];
      const l = Math.hypot(dx, dz) || 1;
      let nx = dz / l;
      let nz = -dx / l;
      const inner = m.tris.find((t) => t.includes(b.u) && t.includes(b.v));
      if (inner) {
        const w = inner.find((v) => v !== b.u && v !== b.v)!;
        if ((P[w][0] - P[b.u][0]) * nx + (P[w][1] - P[b.u][1]) * nz > 0)
          ((nx = -nx), (nz = -nz));
      }
      for (const v of [b.u, b.v]) {
        const o = nrm.get(v) ?? [0, 0, Math.tan((rk * Math.PI) / 180)];
        nrm.set(v, [o[0] + nx, o[1] + nz, o[2]]);
      }
      if (!leanOf.has(name))
        leanOf.set(name, {
          mid: new Map(),
          t: Math.tan((rk * Math.PI) / 180),
        });
    }
    // the skin beside it follows: a point within D of the face moves the same way, by less the
    // further in it lies (by under 0.4 of its distance: the skin keeps its order)
    const shiftT = new Map<number, number>();
    const shiftB = new Map<number, number>();
    for (const [v, [, , t]] of nrm) {
      if (top[v] < 0) continue;
      const yt = pos[top[v] * 3 + 1];
      const yb = pos[bot[v] * 3 + 1];
      const mid = (yt + yb) / 2;
      shiftT.set(v, (yt - mid) * t);
      shiftB.set(v, (yb - mid) * t);
    }
    let most = 0;
    for (const s of shiftT.values()) most = Math.max(most, Math.abs(s));
    const D = Math.max(0.05, 2.5 * most);
    const rakedEdges = m.bound.filter(
      (b) =>
        b.seg?.cut &&
        shiftT.has(b.u) &&
        shiftT.has(b.v) &&
        !(m.pts[b.u][0] <= EPS && m.pts[b.v][0] <= EPS),
    );
    if (rakedEdges.length)
      m.pts.forEach((q, i) => {
        if (top[i] < 0 || nrm.has(i)) return;
        let best = Infinity;
        let at: { s: number; b: (typeof rakedEdges)[number] } | null = null;
        for (const b of rakedEdges) {
          const A2 = m.pts[b.u];
          const B2 = m.pts[b.v];
          const dx = B2[0] - A2[0];
          const dz = B2[1] - A2[1];
          const L2 = dx * dx + dz * dz || 1;
          const s = Math.max(
            0,
            Math.min(1, ((q[0] - A2[0]) * dx + (q[1] - A2[1]) * dz) / L2),
          );
          const d = Math.hypot(q[0] - A2[0] - s * dx, q[1] - A2[1] - s * dz);
          if (d < best) ((best = d), (at = { s, b }));
        }
        if (!at || best >= D) return;
        const { s, b } = at;
        const f = 1 - best / D;
        const n1 = nrm.get(b.u)!;
        const n2 = nrm.get(b.v)!;
        let ux = n1[0] + n2[0];
        let uz = n1[1] + n2[1];
        if (q[0] <= EPS) ux = 0;
        const l = Math.hypot(ux, uz) || 1;
        ((ux /= l), (uz /= l));
        const sT =
          (shiftT.get(b.u)! + s * (shiftT.get(b.v)! - shiftT.get(b.u)!)) * f;
        const sB =
          (shiftB.get(b.u)! + s * (shiftB.get(b.v)! - shiftB.get(b.u)!)) * f;
        const moves: [number, number][] =
          top[i] === bot[i]
            ? [[top[i], (sT + sB) / 2]]
            : [
                [top[i], sT],
                [bot[i], sB],
              ];
        for (const [k, d] of moves) {
          pos[k * 3] += ux * d;
          pos[k * 3 + 2] += uz * d;
        }
      });
    for (const [v, [nx, nz, t]] of nrm) {
      // (a point on the centre line stays on it)
      const onC = m.pts[v][0] <= EPS;
      const l = Math.hypot(onC ? 0 : nx, nz) || 1;
      const ux = onC ? 0 : nx / l;
      const uz = nz / l;
      const a = top[v];
      const b = bot[v];
      if (a < 0) continue;
      const mid = (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2;
      for (const k of a === b ? [a] : [a, b]) {
        const d = (pos[k * 3 + 1] - mid) * t;
        pos[k * 3] += ux * d;
        pos[k * 3 + 2] += uz * d;
      }
      for (const L of leanOf.values()) L.mid.set(v, mid);
    }
  }
  const T = (a: number, b: number, c: number, r: number) => {
    if (a === b || b === c || a === c) return;
    tri.push(a, b, c);
    reg.push(r);
  };
  // a border point's column, top to bottom: tall walls get points up their side (so a wall or a
  // cut face is not a row of needles)
  const P3v = (v: number): Vec3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const cols = new Map<number, number[]>();
  const col = (i: number): number[] => {
    let c = cols.get(i);
    if (c) return c;
    c = [top[i]];
    const step = opts.wallStep ?? 0;
    if (bot[i] !== top[i]) {
      const a = P3v(top[i]);
      const b = P3v(bot[i]);
      const n = step > 0 ? Math.floor(Math.abs(a[1] - b[1]) / step) : 0;
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        // (along the line from top to bottom: a raked face leans)
        c.push(
          add([
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
            a[2] + (b[2] - a[2]) * t,
          ]),
        );
      }
      c.push(bot[i]);
    }
    cols.set(i, c);
    return c;
  };
  // the strip between two columns (u before v along the border), each step the triangle with
  // the larger least angle
  const zip = (A: number[], B: number[], r: number) => {
    let i = 0;
    let j = 0;
    while (i < A.length - 1 || j < B.length - 1) {
      const onB =
        j < B.length - 1 ? triAngle(P3v(A[i]), P3v(B[j]), P3v(B[j + 1])) : -1;
      const onA =
        i < A.length - 1 ? triAngle(P3v(A[i]), P3v(B[j]), P3v(A[i + 1])) : -1;
      if (onB >= onA) {
        T(A[i], B[j], B[j + 1], r);
        j++;
      } else {
        T(A[i], B[j], A[i + 1], r);
        i++;
      }
    }
  };
  const rTop = R("top");
  const rBot = R("bottom");
  // a line of one skin only: the other skin loses its points (one-side.ts)
  const side = (s: 1 | -1): [number, number, number][] => {
    if (!opts.only) return m.tris;
    const drop: number[] = [];
    opts.only.forEach((o, i) => {
      if (o === -s && !isBound[i] && top[i] >= 0) drop.push(i);
    });
    if (!drop.length) return m.tris;
    const ix = s > 0 ? top : bot;
    const r = dropPoints(m.pts, m.tris, drop, (i) => P3v(ix[i]));
    droppedPts[s > 0 ? 0 : 1] = r.dropped;
    return r.tris;
  };
  const noVolume = (a: number, b: number, c: number) =>
    top[a] === bot[a] && top[b] === bot[b] && top[c] === bot[c];
  for (const [a, b, c] of side(1)) {
    const q: V2 = [
      (m.pts[a][0] + m.pts[b][0] + m.pts[c][0]) / 3,
      (m.pts[a][1] + m.pts[b][1] + m.pts[c][1]) / 3,
    ];
    // top and bottom one and the same (every corner on a closed edge): no volume, left out
    if (noVolume(a, b, c)) continue;
    const band = bands.find((s) => lineDist(q, s.pts).d < s.width);
    T(top[a], top[c], top[b], band ? R(`spine.${band.name}`) : rTop);
  }
  for (const [a, b, c] of side(-1)) {
    if (noVolume(a, b, c)) continue;
    T(bot[a], bot[b], bot[c], rBot);
  }
  // walls on the edge (centre edges excluded); cut stretches gathered
  const cutEdges = new Map<string, { u: number; v: number }[]>();
  const rEdge = R("edge");
  for (const b of m.bound) {
    const P = m.pts;
    if (P[b.u][0] <= EPS && P[b.v][0] <= EPS) continue;
    if (b.seg.cut) {
      const l = cutEdges.get(b.seg.cut) ?? [];
      l.push({ u: b.u, v: b.v });
      cutEdges.set(b.seg.cut, l);
      continue;
    }
    zip(col(b.u), col(b.v), rEdge);
  }
  const hard: number[] = [];
  for (const [u, v] of m.hard) hard.push(top[u], top[v]);
  for (const [name, edges] of cutEdges) {
    const spec = cuts.find((c) => c.name === name) ?? {
      name,
      inset: 0,
      recess: 0,
    };
    const rc = R(`cut.${name}`);
    // the chain in loop order
    const next = new Map(edges.map((e) => [e.u, e.v]));
    const starts = edges.filter((e) => !edges.some((f) => f.v === e.u));
    const chains: number[][] = [];
    for (const s of starts.length ? starts : [edges[0]]) {
      const ch = [s.u];
      let c = s.u;
      let guard = 0;
      while (next.has(c) && guard++ < 100000) {
        c = next.get(c)!;
        if (c === ch[0]) break;
        ch.push(c);
      }
      chains.push(ch);
    }
    for (const ch of chains) {
      for (let i = 0; i + 1 < ch.length; i++) {
        hard.push(top[ch[i]], top[ch[i + 1]]);
        if (bot[ch[i]] !== top[ch[i]] || bot[ch[i + 1]] !== top[ch[i + 1]])
          hard.push(bot[ch[i]], bot[ch[i + 1]]);
      }
      // a quad between two columns of the face split along the diagonal with the larger least angle
      const P3 = (v: number): Vec3 => [
        pos[v * 3],
        pos[v * 3 + 1],
        pos[v * 3 + 2],
      ];
      const quad = (a: number, b: number, c: number, d: number) => {
        // a, b along the top; d, c below them
        const q1 = Math.min(
          triAngle(P3(a), P3(b), P3(c)),
          triAngle(P3(a), P3(c), P3(d)),
        );
        const q2 = Math.min(
          triAngle(P3(a), P3(b), P3(d)),
          triAngle(P3(b), P3(c), P3(d)),
        );
        if (q1 >= q2) {
          T(a, b, c, rc);
          T(a, c, d, rc);
        } else {
          T(a, b, d, rc);
          T(b, c, d, rc);
        }
      };
      if (!(spec.inset > 0 || spec.recess > 0)) {
        for (let i = 0; i + 1 < ch.length; i++)
          zip(col(ch[i]), col(ch[i + 1]), rc);
        continue;
      }
      // the face's loop: top rim along, down the end column, bottom rim back, up the first column
      // (each column's place in it kept)
      const loop: number[] = [];
      const loopTop: number[] = [];
      const loopBot: number[] = [];
      for (const i of ch) loopTop.push(loop.push(top[i]) - 1);
      const cEnd = col(ch[ch.length - 1]);
      for (let k = 1; k + 1 < cEnd.length; k++) loop.push(cEnd[k]);
      for (let k = ch.length - 1; k >= 0; k--)
        loopBot[k] = loop.push(bot[ch[k]]) - 1;
      const cStart = col(ch[0]);
      for (let k = cStart.length - 2; k >= 1; k--) loop.push(cStart[k]);
      const L: number[] = [];
      const at: number[] = [];
      for (const v of loop) {
        if (L[L.length - 1] !== v) L.push(v);
        at.push(L.length - 1);
      }
      while (L.length > 1 && L[0] === L[L.length - 1]) {
        L.pop();
        for (let k = 0; k < at.length; k++) if (at[k] === L.length) at[k] = 0;
      }
      if (L.length < 3) continue;
      const nc = ch.length;
      const posTop = ch.map((_, k) => at[loopTop[k]]);
      const posBot = ch.map((_, k) => at[loopBot[k]]);
      const p3 = (v: number): Vec3 => [
        pos[v * 3],
        pos[v * 3 + 1],
        pos[v * 3 + 2],
      ];
      const A = p3(top[ch[0]]);
      const B = p3(top[ch[ch.length - 1]]);
      const along: V2 = [B[0] - A[0], B[2] - A[2]];
      const al = Math.hypot(along[0], along[1]) || 1;
      const tx = along[0] / al;
      const tz = along[1] / al;
      // outward: away from the plan's inside (the triangle beside the first edge)
      const inner = m.tris.find((t) => t.includes(ch[0]) && t.includes(ch[1]));
      let nx = tz;
      let nz = -tx;
      if (inner) {
        const w = inner.find((v) => v !== ch[0] && v !== ch[1])!;
        const d = (m.pts[w][0] - A[0]) * nx + (m.pts[w][1] - A[2]) * nz;
        if (d > 0) ((nx = -nx), (nz = -nz));
      }
      const uv = L.map((v) => {
        const p = p3(v);
        return [(p[0] - A[0]) * tx + (p[2] - A[2]) * tz, p[1]] as V2;
      });
      const c: V2 = [
        uv.reduce((s, q) => s + q[0], 0) / uv.length,
        uv.reduce((s, q) => s + q[1], 0) / uv.length,
      ];
      // the rim: the face's outline offset inward by `inset` (mitred at its corners, the mitre
      // held to three times the inset; toward the middle where the face is too thin for it)
      const sgn = area2(uv) >= 0 ? 1 : -1;
      // each edge's inward normal and length; a point's direction is the mean of the normals of
      // the outline within the inset on both sides (at a corner of two long edges the mitre; where
      // the outline turns in steps smaller than the inset, as down a box's square shoulder, smooth,
      // so the rim does not fold)
      const nE = uv.length;
      const en: V2[] = [];
      const el: number[] = [];
      for (let k = 0; k < nE; k++) {
        const a = uv[k];
        const b = uv[(k + 1) % nE];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
        el.push(l);
        en.push([(-(b[1] - a[1]) / l) * sgn, ((b[0] - a[0]) / l) * sgn]);
      }
      const insetAt = (reach: number) =>
        uv.map((q, k) => {
          let bx = 0;
          let by = 0;
          const parts: [number, number][] = [];
          for (const dir of [-1, 1]) {
            let left = reach;
            let e = dir < 0 ? (k - 1 + nE) % nE : k;
            for (let s = 0; s < nE && left > 1e-12; s++) {
              const w = Math.min(left, el[e]);
              parts.push([e, w]);
              left -= w;
              e = (e + dir + nE) % nE;
            }
          }
          for (const [e, w] of parts)
            ((bx += en[e][0] * w), (by += en[e][1] * w));
          const bl = Math.hypot(bx, by);
          const e0 = en[(k - 1 + nE) % nE];
          if (bl < 1e-6) ((bx = e0[0]), (by = e0[1]));
          else ((bx /= bl), (by /= bl));
          let cs = 0;
          let ws = 0;
          for (const [e, w] of parts)
            ((cs += (bx * en[e][0] + by * en[e][1]) * w), (ws += w));
          const cosh = Math.max(1 / 3, ws > 0 ? cs / ws : 1);
          let d = spec.inset / cosh;
          // never past the middle of the face
          const toC = Math.hypot(q[0] - c[0], q[1] - c[1]);
          d = Math.min(d, toC * 0.6);
          return [q[0] + bx * d, q[1] + by * d] as V2;
        });
      // the rim folds when the outline bends tighter than the inset (a square shoulder seen from
      // the front): the spokes and the inner outline must not cross; wider windows, then a
      // smoothing of the inner outline, then the plain cut
      const folds = (iv: V2[]): boolean => {
        const S: [V2, V2, number, number][] = [];
        for (let k = 0; k < nE; k++) {
          S.push([uv[k], iv[k], k, -1]);
          S.push([iv[k], iv[(k + 1) % nE], k, (k + 1) % nE]);
        }
        const shares = (a: (typeof S)[number], b: (typeof S)[number]) =>
          a[2] === b[2] ||
          a[2] === b[3] ||
          (a[3] >= 0 && (a[3] === b[2] || a[3] === b[3]));
        for (let i = 0; i < S.length; i++)
          for (let j = i + 1; j < S.length; j++) {
            if (shares(S[i], S[j])) continue;
            if (crossesProper(S[i][0], S[i][1], S[j][0], S[j][1])) return true;
          }
        return area2(iv) * area2(uv) <= 0;
      };
      let inV: V2[] | null = null;
      for (const f of [1, 2, 4]) {
        const iv = insetAt(Math.max(spec.inset * f, 1e-6));
        if (!folds(iv)) {
          inV = iv;
          break;
        }
      }
      if (!inV) {
        let iv = insetAt(Math.max(spec.inset * 4, 1e-6));
        for (let pass = 0; pass < 8 && folds(iv); pass++)
          iv = iv.map((q, k) => {
            const a = iv[(k - 1 + nE) % nE];
            const b = iv[(k + 1) % nE];
            return [
              (a[0] + 2 * q[0] + b[0]) / 4,
              (a[1] + 2 * q[1] + b[1]) / 4,
            ] as V2;
          });
        if (!folds(iv)) inV = iv;
      }
      if (!inV) {
        warn.push(
          `cut ${spec.name}: its rim folds where the outline bends tighter than the inset ${spec.inset} m; built as a plain cut`,
        );
        for (let i = 0; i + 1 < ch.length; i++)
          quad(top[ch[i]], top[ch[i + 1]], bot[ch[i + 1]], bot[ch[i]]);
        continue;
      }
      // (a raked face: a point leans out by its height over the face's middle x tan(rake); the
      // inset rim and the recess floor lean with it)
      const lean = leanOf.get(name);
      // (the face's line on the plan, before the lean: the first chain point's plan place)
      const Ap = m.pts[ch[0]];
      const uvOf = (v: number) =>
        (m.pts[v][0] - Ap[0]) * tx + (m.pts[v][1] - Ap[1]) * tz;
      const mids = lean
        ? ch
            .map((v) => [uvOf(v), lean.mid.get(v) ?? 0] as V2)
            .sort((p, q) => p[0] - q[0])
        : [];
      const midAt = (u: number) => {
        if (!mids.length) return 0;
        if (u <= mids[0][0]) return mids[0][1];
        for (let k = 0; k + 1 < mids.length; k++)
          if (u <= mids[k + 1][0]) {
            const s =
              (u - mids[k][0]) / Math.max(1e-12, mids[k + 1][0] - mids[k][0]);
            return mids[k][1] + s * (mids[k + 1][1] - mids[k][1]);
          }
        return mids[mids.length - 1][1];
      };
      const at3 = (q: V2, depth: number): Vec3 => {
        const o = lean ? (q[1] - midAt(q[0])) * lean.t : 0;
        return [
          Ap[0] + q[0] * tx + nx * (o - depth),
          q[1],
          Ap[1] + q[0] * tz + nz * (o - depth),
        ];
      };
      const I = inV.map((q) => add(at3(q, 0)));
      const Rr = inV.map((q) => add(at3(q, spec.recess)));
      const n = L.length;
      for (let k = 0; k < n; k++) {
        const k1 = (k + 1) % n;
        T(L[k], L[k1], I[k1], rc);
        T(L[k], I[k1], I[k], rc);
        if (spec.recess > 0) {
          T(I[k], I[k1], Rr[k1], rc);
          T(I[k], Rr[k1], Rr[k], rc);
          hard.push(I[k], I[k1], Rr[k], Rr[k1]);
        } else hard.push(I[k], I[k1]);
      }
      // the floor: a quality triangulation of the inner outline (no fan of long triangles); in
      // columns when that fails
      const capIdx = spec.recess > 0 ? Rr : I;
      const depth = spec.recess > 0 ? spec.recess : 0;
      const ring =
        area2(inV) >= 0
          ? inV.map((_, k) => k)
          : inV.map((_, k) => inV.length - 1 - k);
      const cdt = triangulatePolygon(
        inV,
        inV.map((q) => at3(q, depth)),
        [ring],
        { goal: 25, budget: 3, canSplit: () => false },
      );
      if (cdt) {
        const ids = new Map<number, number>();
        const id = (k: number) => {
          if (k < inV.length) return capIdx[k];
          let v = ids.get(k);
          if (v === undefined) {
            v = add(cdt.p3[k]);
            ids.set(k, v);
          }
          return v;
        };
        for (const [a, b, cc] of cdt.tris) T(id(a), id(b), id(cc), rc);
        continue;
      }
      const cap = (k: number, top: boolean) =>
        capIdx[top ? posTop[k] : posBot[k]];
      for (let k = 0; k + 1 < nc; k++) {
        const a = cap(k, true);
        const b = cap(k + 1, true);
        const c = cap(k + 1, false);
        const d = cap(k, false);
        if (a === d && b === c) continue;
        if (a === d) T(a, b, c, rc);
        else if (b === c) T(a, b, d, rc);
        else quad(a, b, c, d);
      }
    }
  }
  // the mirror across x 0: centre points shared
  const nv = pos.length / 3;
  const mir = new Int32Array(nv);
  for (let v = 0; v < nv; v++) {
    if (pos[v * 3] <= EPS) mir[v] = v;
    else mir[v] = add([-pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
  }
  const nt = tri.length / 3;
  for (let t = 0; t < nt; t++) {
    tri.push(mir[tri[t * 3]], mir[tri[t * 3 + 2]], mir[tri[t * 3 + 1]]);
    reg.push(reg[t]);
  }
  const nh = hard.length;
  for (let i = 0; i < nh; i++) hard.push(mir[hard[i]]);
  orient(pos, tri);
  return {
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
    hard,
    top,
    bot,
    notes: warn,
    ...(droppedPts[0] || droppedPts[1]
      ? { dropped: droppedPts as [number, number] }
      : {}),
  };
}

/**
 * Splits every inner plan edge whose two ends satisfy `pinch` (points of a closing edge) at its
 * middle: the two triangles on it become four. Edges of the boundary are never split.
 */
export function splitChords(
  m: PlanMesh2,
  pinch: (i: number) => boolean,
): { mesh: PlanMesh2; split: number; at: V2[] } {
  const boundary = new Set<string>();
  const key = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
  for (const b of m.bound) boundary.add(key(b.u, b.v));
  const pts = m.pts.slice();
  let tris = m.tris.map((t) => [t[0], t[1], t[2]] as [number, number, number]);
  let hard = m.hard.slice();
  const at: V2[] = [];
  for (let guard = 0; guard < 1000; guard++) {
    const owner = new Map<string, number[]>();
    tris.forEach((t, k) => {
      for (let e = 0; e < 3; e++) {
        const kk = key(t[e], t[(e + 1) % 3]);
        const l = owner.get(kk);
        if (l) l.push(k);
        else owner.set(kk, [k]);
      }
    });
    let found: [number, number, number[]] | null = null;
    for (const [kk, ks] of owner) {
      if (ks.length !== 2 || boundary.has(kk)) continue;
      const [u, v] = kk.split(",").map(Number);
      if (u >= m.pts.length || v >= m.pts.length) continue;
      if (pinch(u) && pinch(v)) {
        found = [u, v, ks];
        break;
      }
    }
    if (!found) break;
    const [u, v, ks] = found;
    const M =
      pts.push([(pts[u][0] + pts[v][0]) / 2, (pts[u][1] + pts[v][1]) / 2]) - 1;
    at.push(pts[M]);
    const add: [number, number, number][] = [];
    for (const k of ks) {
      const t = tris[k];
      // (a, b) the edge in this triangle's order, w the far corner
      const j = [0, 1, 2].find(
        (e) =>
          (t[e] === u && t[(e + 1) % 3] === v) ||
          (t[e] === v && t[(e + 1) % 3] === u),
      )!;
      const a = t[j];
      const b = t[(j + 1) % 3];
      const w = t[(j + 2) % 3];
      add.push([a, M, w], [M, b, w]);
    }
    const gone = new Set(ks);
    tris = [...tris.filter((_, k) => !gone.has(k)), ...add];
    hard = hard.flatMap(([a, b]) =>
      key(a, b) === key(u, v)
        ? ([
            [a, M],
            [M, b],
          ] as [number, number][])
        : [[a, b] as [number, number]],
    );
  }
  return at.length
    ? { mesh: { ...m, pts, tris, hard }, split: at.length, at }
    : { mesh: m, split: 0, at };
}
