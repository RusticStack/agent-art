// path2d: the compact 2D point grammar shared by every part that takes a 2D polyline (shape / loft
// outlines, revolve profiles, sweep / tube cross-sections). One function turns the agent's short
// list into a well-tessellated polyline plus the per-vertex data the 3D builders need.
//
// Grammar (all optional; plain [x, y] pairs with none of it are NOT touched: isPlain2D() is true and
// the callers keep their old code path, so such definitions stay byte-identical):
//   [x, y, r]                     round this corner with a circular arc of radius r (tangent to both edges)
//   [x, y, {r, n}]                the same with an explicit arc segment count n ("segments" is accepted as an alias)
//   [x, y, {chamfer: d}]          flat cut d from the corner along both edges
//   [x, y, {r: 0}]                keep this corner sharp even with a part-level corner_radius
//   [x, y, {bezier: [[cx1,cy1],[cx2,cy2]]}]   the segment ARRIVING at this point is a cubic Bezier
//   [x, y, {quad: [cx, cy]}]      ... a quadratic Bezier
//   [x, y, {spline: true}]        this point lies on a smooth centripetal Catmull-Rom curve (the curve passes through it)
//   corner_radius: r              default radius for every corner that does not set its own
//   spline: true | [i, j, ...]    every point (or those indices) is a spline point
//   tolerance: t                  max chord error of arcs / curves, in the input units (default 0.25 % of the outline size)
//   arc_segments: n               fixed segment count for every arc and curve span (default: from the tolerance)
//
// Output of expandPath2D (never when plain): { plain:false, closed, pts:[[x,y]], smooth:[bool],
// tan:[[x,y]], len:[edge lengths], s:[cumulative arc length], total, src:[input point index], notes:[],
// tolerance }.  smooth[i] = the path is tangent-continuous at vertex i (inside or at the end of an
// arc / curve): 3D builders shade it with a smooth normal built from tan[i] (travel direction), and
// bevel packages must not bevel it.  Vertices at original sharp corners (and chamfer cuts) are
// smooth:false and stay flat-shaded.  s / len are TRUE arc lengths (UVs follow them).
//
// Tessellation: arcSegments() and curveSegments() pick the counts from a chord-error tolerance with a
// hard cap. Pass cfg.arcSegments / cfg.curveSegments to swap in another rule (e.g. class-based).

export const MAX_SEGMENTS = 48; // hard cap per arc / curve span
export const MAX_STEP = Math.PI / 12; // never coarser than 15 deg per arc segment (a 90 deg corner gets >= 6)
export const REL_TOLERANCE = 0.0025; // default chord error: 0.25 % of the outline size
const EPS = 1e-9;
const KEYS = ['r', 'n', 'segments', 'chamfer', 'spline', 'bezier', 'quad']; // segments = alias of n

const hyp = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Arc segments for a circular arc: chord error <= tol, at most MAX_STEP per segment, at most `cap`. Monotone in tol. */
export function arcSegments(radius, sweep, tol, cap = MAX_SEGMENTS) {
  if (!(sweep > EPS)) return 1;
  const ratio = radius > 0 && tol > 0 ? Math.min(1, tol / radius) : tol > 0 ? 1 : 0;
  const step = ratio >= 1 ? MAX_STEP : Math.min(MAX_STEP, 2 * Math.acos(1 - ratio));
  return clamp(Math.ceil(sweep / Math.max(step, EPS) - 1e-9), 1, cap);
}
/** Segments for a cubic Bezier span (control points p0..p3): chord error <= tol (second-difference bound), 2..cap. */
export function curveSegments(p0, p1, p2, p3, tol, cap = MAX_SEGMENTS) {
  const dd = (a, b, c) => Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1]);
  const M = Math.max(dd(p0, p1, p2), dd(p1, p2, p3));
  if (M < 1e-12) return 1;
  if (!(tol > 0)) return cap;
  return clamp(Math.ceil(Math.sqrt((3 * M) / (4 * tol))), 2, cap);
}
/** Default tolerance for an outline of the given points: REL_TOLERANCE of its largest bbox side. */
export function defaultTolerance(pts) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  return REL_TOLERANCE * Math.max(x1 - x0, y1 - y0, 1e-6);
}

/** True when the list uses none of the grammar (plain [x,y] pairs, no corner_radius / spline): callers keep their old path. */
export function isPlain2D(points, o = {}) {
  if (o.corner_radius !== undefined && o.corner_radius !== null && Number(o.corner_radius) !== 0) return false;
  if (o.spline !== undefined && o.spline !== null && o.spline !== false && !(Array.isArray(o.spline) && !o.spline.length)) return false;
  if (!Array.isArray(points)) return true;
  return !points.some((p) => Array.isArray(p) && p.length > 2 && p[2] !== undefined && p[2] !== null);
}

const bez = (a, c1, c2, b, t) => {
  const u = 1 - t;
  return [u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0], u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1]];
};
const dbez = (a, c1, c2, b, t) => {
  const u = 1 - t;
  return [3 * u * u * (c1[0] - a[0]) + 6 * u * t * (c2[0] - c1[0]) + 3 * t * t * (b[0] - c2[0]), 3 * u * u * (c1[1] - a[1]) + 6 * u * t * (c2[1] - c1[1]) + 3 * t * t * (b[1] - c2[1])];
};
const unit = (v, fb) => { const l = Math.hypot(v[0], v[1]); return l > 1e-12 ? [v[0] / l, v[1] / l] : fb; };
/** Bezier handle at P1 (towards P2) of the centripetal Catmull-Rom through P0, P1, P2. */
function crHandle(P0, P1, P2) {
  const a = hyp(P0, P1), b = hyp(P1, P2), d1 = Math.sqrt(a), d2 = Math.sqrt(b);
  const k = 3 * d1 * (d1 + d2);
  return [0, 1].map((c) => (a * P2[c] - b * P0[c] + (2 * a + 3 * d1 * d2 + b) * P1[c]) / k);
}

/**
 * Expand a compact point list. points: [[x,y,opts?],...]; o: the part args (reads corner_radius,
 * spline, tolerance, arc_segments); cfg: { closed (default true), name ('points' | 'profile'),
 * arcSegments?, curveSegments? }. Returns {plain:true} when the grammar is not used.
 */
export function expandPath2D(points, o = {}, cfg = {}) {
  if (isPlain2D(points, o)) return { plain: true };
  const closed = cfg.closed !== false, name = cfg.name || 'points';
  const arcN = cfg.arcSegments || arcSegments, curveN = cfg.curveSegments || curveSegments;
  const fail = (msg, fix) => new Error(`${name}: ${msg}. Fix: ${fix}`);
  // ---- part-level options
  const defR = o.corner_radius === undefined || o.corner_radius === null ? 0 : Number(o.corner_radius);
  if (!Number.isFinite(defR) || defR < 0) throw fail(`corner_radius must be a number >= 0 (got ${JSON.stringify(o.corner_radius)})`, 'corner_radius:2 rounds every corner with radius 2; 0 keeps them sharp');
  if (o.tolerance !== undefined && o.tolerance !== null && !(Number(o.tolerance) > 0 && Number.isFinite(Number(o.tolerance)))) throw fail(`tolerance must be a number > 0 (got ${JSON.stringify(o.tolerance)})`, 'tolerance is the max chord error of arcs and curves in px, e.g. 0.1');
  const fixedN = o.arc_segments === undefined || o.arc_segments === null ? null : Math.round(Number(o.arc_segments));
  if (fixedN !== null && !(fixedN >= 1 && fixedN <= MAX_SEGMENTS)) throw fail(`arc_segments must be an integer 1..${MAX_SEGMENTS} (got ${JSON.stringify(o.arc_segments)})`, 'arc_segments:6 fixes the segment count of every arc and curve span; omit it to let tolerance decide');
  if (!Array.isArray(points)) throw fail(`needs a list of points [[x,y], ...] (got ${JSON.stringify(points)})`, 'pass [[x,y], [x,y,r], ...]');
  // ---- nodes
  let nodes = points.map((p, i) => {
    if (!Array.isArray(p) || p.length < 2) throw fail(`point ${i} must be [x, y] or [x, y, r | {r, chamfer, bezier, spline}] (got ${JSON.stringify(p)})`, 'give every point as [x, y] with optional third element');
    const x = Number(p[0]), y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw fail(`point ${i} has a non-finite coordinate (${JSON.stringify(p.slice(0, 2))})`, 'use finite numbers for x and y');
    const nd = { x, y, i };
    let op = p[2];
    if (op === undefined || op === null) return nd;
    if (typeof op === 'number' || typeof op === 'string') op = { r: op };
    if (typeof op !== 'object' || Array.isArray(op)) throw fail(`point ${i}: third element must be a radius number or an options object (got ${JSON.stringify(op)})`, '[x, y, 2] or [x, y, {r:2, segments:4}]');
    for (const k of Object.keys(op)) if (!KEYS.includes(k)) throw fail(`point ${i}: unknown option "${k}" (options: ${KEYS.join(', ')})`, `use one of ${KEYS.join(', ')}`);
    const num = (v, what) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw fail(`point ${i}: ${what} must be a number >= 0 (got ${JSON.stringify(v)})`, `${what} is a length in the same units as the points, e.g. 2`); return n; };
    if (op.r !== undefined) nd.r = num(op.r, 'r');
    if (op.chamfer !== undefined) nd.chamfer = num(op.chamfer, 'chamfer');
    if (op.n !== undefined || op.segments !== undefined) { const v = op.n ?? op.segments; nd.segments = Math.round(Number(v)); if (!(nd.segments >= 1 && nd.segments <= MAX_SEGMENTS)) throw fail(`point ${i}: n (segment count) must be an integer 1..${MAX_SEGMENTS} (got ${JSON.stringify(v)})`, '[x, y, {r:2, n:4}]: n = arc segments of this corner'); }
    if (op.spline) nd.spline = true;
    const pt2 = (c, what) => { if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(Number(c[0])) || !Number.isFinite(Number(c[1]))) throw fail(`point ${i}: ${what} must be [x, y] numbers (got ${JSON.stringify(c)})`, what === 'quad' ? '{quad:[cx, cy]}' : '{bezier:[[cx1,cy1],[cx2,cy2]]}'); return [Number(c[0]), Number(c[1])]; };
    if (op.bezier !== undefined) {
      if (!Array.isArray(op.bezier) || op.bezier.length !== 2) throw fail(`point ${i}: bezier needs exactly two control points (got ${JSON.stringify(op.bezier)})`, '{bezier:[[cx1,cy1],[cx2,cy2]]}: c1 pulls the curve out of the previous point, c2 into this one (quad:[cx,cy] for one control)');
      nd.bez = [pt2(op.bezier[0], 'bezier'), pt2(op.bezier[1], 'bezier')];
    }
    if (op.quad !== undefined) nd.quad = pt2(op.quad, 'quad');
    return nd;
  });
  const notes = [];
  // every point carries the same third value: probably 3D points [x,y,z] pasted into a 2D list
  const thirds = points.map((p) => (Array.isArray(p) ? p[2] : undefined));
  if (nodes.length >= 3 && thirds.every((v) => typeof v === 'number' && v > 0 && v === thirds[0])) notes.push(`every point has the third value ${thirds[0]}: it was read as a corner radius (3D points? give 2D points [x, y])`);
  if (closed && nodes.length > 3 && Math.hypot(nodes[0].x - nodes[nodes.length - 1].x, nodes[0].y - nodes[nodes.length - 1].y) < EPS) {
    // the closing point repeats point 0: its options belong to point 0 (conflicting ones are an error)
    const last = nodes.pop(), first = nodes[0];
    for (const k of ['r', 'chamfer', 'segments', 'spline', 'bez', 'quad']) {
      if (last[k] === undefined) continue;
      if (first[k] !== undefined && JSON.stringify(first[k]) !== JSON.stringify(last[k])) throw fail(`the closing point repeats point 0 and both carry a different ${k === 'bez' ? 'bezier' : k}`, 'give the options on point 0 only and drop the repeated closing point');
      first[k] = last[k];
    }
  }
  const n = nodes.length, need = closed ? 3 : 2;
  if (n < need) throw fail(`needs at least ${need} points (got ${n})`, closed ? 'an outline needs 3+ points: [[x,y], [x,y], [x,y]]' : 'a profile needs 2+ points');
  for (let i = 0; i < n; i++) {
    const a = nodes[i], b = nodes[(i + 1) % n];
    if ((closed || i < n - 1) && Math.hypot(a.x - b.x, a.y - b.y) < EPS) throw fail(`points ${i} and ${(i + 1) % n} are identical`, 'remove one of the two points');
  }
  if (o.spline !== undefined && o.spline !== null && o.spline !== false) {
    if (o.spline === true) nodes.forEach((nd) => { nd.spline = true; });
    else if (Array.isArray(o.spline)) for (const k of o.spline) { const j = Number(k); if (!Number.isInteger(j) || j < 0 || j >= n) throw fail(`spline index ${JSON.stringify(k)} is not a point index 0..${n - 1}`, 'spline:true flags every point; spline:[1,2,3] flags points 1, 2 and 3'); nodes[j].spline = true; }
    else throw fail(`spline must be true or a list of point indices (got ${JSON.stringify(o.spline)})`, 'spline:true or spline:[1,2,3]');
  }
  nodes.forEach((nd) => {
    if (nd.spline && (nd.bez || nd.quad)) throw fail(`point ${nd.i} is both a spline point and a Bezier end`, 'keep only one of spline / bezier on a point');
    if (nd.spline && (nd.r > 0 || nd.chamfer > 0)) throw fail(`point ${nd.i} is a spline point, it has no corner to round`, 'remove the radius / chamfer, or drop spline for this point');
    if (nd.r > 0 && nd.chamfer > 0) throw fail(`point ${nd.i} has both r and chamfer`, 'use either r (round) or chamfer (flat cut)');
    if ((nd.bez || nd.quad) && !closed && nd.i === 0) throw fail('point 0 of an open path has no segment arriving at it, so it cannot carry bezier / quad', 'put the bezier on the END point of the curved segment');
  });
  const P = nodes.map((nd) => [nd.x, nd.y]);
  const tol = o.tolerance !== undefined && o.tolerance !== null ? Number(o.tolerance) : defaultTolerance(P);
  // ---- segments (a -> b): line | curve (cubic Bezier controls c1 c2)
  const nSeg = closed ? n : n - 1;
  const at = (k) => nodes[((k % n) + n) % n];
  const near = (k, d) => { const j = k + d; return closed ? at(j) : j >= 0 && j < n ? nodes[j] : null; };
  const segs = [];
  for (let j = 0; j < nSeg; j++) {
    const a = nodes[j], b = at(j + 1), A = [a.x, a.y], B = [b.x, b.y];
    let c1, c2, kind = 'line';
    if (b.bez || b.quad) {
      kind = 'curve';
      if (b.bez) [c1, c2] = b.bez; else { c1 = [A[0] + (2 / 3) * (b.quad[0] - A[0]), A[1] + (2 / 3) * (b.quad[1] - A[1])]; c2 = [B[0] + (2 / 3) * (b.quad[0] - B[0]), B[1] + (2 / 3) * (b.quad[1] - B[1])]; }
    } else if (a.spline || b.spline) {
      kind = 'curve';
      const p0 = a.spline ? near(j, -1) : null, p3 = b.spline ? near(j + 1, 1) : null;
      c1 = p0 ? crHandle([p0.x, p0.y], A, B) : [A[0] + (B[0] - A[0]) / 3, A[1] + (B[1] - A[1]) / 3];
      c2 = p3 ? crHandle([p3.x, p3.y], B, A) : [B[0] - (B[0] - A[0]) / 3, B[1] - (B[1] - A[1]) / 3];
    }
    segs.push({ a: j, b: (j + 1) % n, A, B, kind, c1, c2 });
  }
  const segIn = (k) => (closed ? segs[(k - 1 + n) % n] : k > 0 ? segs[k - 1] : null);
  const segOut = (k) => (closed ? segs[k] : k < n - 1 ? segs[k] : null);
  // ---- corners to round
  const cand = new Array(n).fill(null), keptSharp = [];
  nodes.forEach((nd, k) => {
    const sin = segIn(k), sout = segOut(k);
    const explicit = nd.chamfer > 0 || nd.r > 0;
    if (!explicit && !(nd.r === undefined && defR > 0)) return;
    if (!sin || !sout) { if (explicit) throw fail(`point ${k} is an end of the open path: it has no corner to round`, 'put the radius on an interior point'); return; }
    if (sin.kind !== 'line' || sout.kind !== 'line' || nd.spline) { if (!explicit && !nd.spline) keptSharp.push(k); if (explicit) throw fail(`point ${k} touches a curved segment: a radius only rounds the corner between two straight edges`, 'remove the radius there (the curve already is smooth)'); return; }
    const prev = sin.A, c = [nd.x, nd.y], next = sout.B;
    const e1 = [prev[0] - c[0], prev[1] - c[1]], e2 = [next[0] - c[0], next[1] - c[1]];
    const L1 = Math.hypot(...e1), L2 = Math.hypot(...e2);
    const cr = (e1[0] * e2[1] - e1[1] * e2[0]) / (L1 * L2), dt = (e1[0] * e2[0] + e1[1] * e2[1]) / (L1 * L2);
    if (Math.abs(cr) < 1e-6) {
      if (explicit) throw fail(`point ${k} [${nd.x}, ${nd.y}] is ${dt > 0 ? 'a spike that doubles back' : 'collinear with its neighbours'}: there is no corner to ${nd.chamfer > 0 ? 'cut' : 'round'}`, 'remove the radius from this point, or move it off the line');
      return;
    }
    const th = Math.acos(clamp(dt, -1, 1)), tanA = Math.tan(th / 2);
    cand[k] = { kind: nd.chamfer > 0 ? 'chamfer' : 'arc', want: nd.chamfer > 0 ? nd.chamfer : (nd.r ?? defR) / tanA, wantR: nd.r ?? defR, th, tanA, L1, L2, prev, c, next, left: cr < 0 ? 1 : -1, explicit };
  });
  if (keptSharp.length) notes.push(`corner_radius was not applied at point${keptSharp.length > 1 ? 's' : ''} ${keptSharp.join(', ')}: ${keptSharp.length > 1 ? 'they join' : 'it joins'} a spline / Bezier run, so ${keptSharp.length > 1 ? 'those junctions stay' : 'that junction stays'} sharp (a radius rounds only the corner between two straight edges)`);
  // ---- clamp: arcs on neighbouring corners never overlap (half an edge each; a whole edge when the neighbour is not rounded)
  const clamped = [];
  cand.forEach((cd, k) => {
    if (!cd) return;
    const pk = closed ? (k - 1 + n) % n : k - 1, nk = closed ? (k + 1) % n : k + 1;
    const budget = (L, other) => (other >= 0 && other < n && cand[other] ? L / 2 : L);
    cd.t = Math.min(cd.want, budget(cd.L1, pk), budget(cd.L2, nk));
    if (cd.t < cd.want * (1 - 1e-9)) {
      const from = cd.kind === 'arc' ? cd.wantR : cd.want, to = cd.kind === 'arc' ? cd.t * cd.tanA : cd.t;
      clamped.push(`point ${k}: ${cd.kind === 'arc' ? 'radius' : 'chamfer'} ${+from.toFixed(4)} reduced to ${+to.toFixed(4)} (the adjacent edge is too short; lengthen it or use a smaller ${cd.kind === 'arc' ? 'radius' : 'chamfer'})`);
    }
  });
  notes.push(...clamped.slice(0, 6), ...(clamped.length > 6 ? [`... and ${clamped.length - 6} more clamped corners`] : []));
  // ---- emit vertices
  const V = [];
  let pend = null;
  const push = (p, smooth, tan, src, ds) => {
    const d = V.length ? (ds ?? pend ?? hyp(V[V.length - 1].p, p)) : 0;
    pend = null;
    V.push({ p, smooth, tan, src, ds: d });
  };
  const segTan = (s, end) => {
    if (s.kind === 'line') return unit([s.B[0] - s.A[0], s.B[1] - s.A[1]], [1, 0]);
    const fb = unit([s.B[0] - s.A[0], s.B[1] - s.A[1]], [1, 0]);
    return end ? unit(dbez(s.A, s.c1, s.c2, s.B, 1), fb) : unit(dbez(s.A, s.c1, s.c2, s.B, 0), fb);
  };
  const emitNode = (k) => {
    const nd = nodes[k], cd = cand[k], sin = segIn(k), sout = segOut(k);
    if (cd) {
      const u = unit([cd.prev[0] - cd.c[0], cd.prev[1] - cd.c[1]]), v = unit([cd.next[0] - cd.c[0], cd.next[1] - cd.c[1]]);
      const T1 = [cd.c[0] + u[0] * cd.t, cd.c[1] + u[1] * cd.t], T2 = [cd.c[0] + v[0] * cd.t, cd.c[1] + v[1] * cd.t];
      if (cd.kind === 'chamfer') { push(T1, false, null, k); push(T2, false, null, k); return; }
      const r = cd.t * cd.tanA, sinA = Math.sin(cd.th / 2), bis = unit([u[0] + v[0], u[1] + v[1]]);
      const O = [cd.c[0] + (bis[0] * r) / sinA, cd.c[1] + (bis[1] * r) / sinA];
      const phi = Math.PI - cd.th, a1 = Math.atan2(T1[1] - O[1], T1[0] - O[0]), dir = cd.left;
      const cnt = nd.segments ?? fixedN ?? arcN(r, phi, tol);
      const tn = (ang) => [-dir * Math.sin(ang), dir * Math.cos(ang)];
      push(T1, true, tn(a1), k);
      for (let q = 1; q <= cnt; q++) {
        const ang = a1 + dir * phi * (q / cnt);
        push(q === cnt ? T2 : [O[0] + r * Math.cos(ang), O[1] + r * Math.sin(ang)], true, tn(ang), k, (r * phi) / cnt);
      }
      return;
    }
    const tin = sin ? segTan(sin, true) : null, tout = sout ? segTan(sout, false) : null;
    const g1 = !!(tin && tout && (sin.kind !== 'line' || sout.kind !== 'line') && tin[0] * tout[0] + tin[1] * tout[1] > 1 - 5e-7);
    push([nd.x, nd.y], g1, tout || tin, k);
  };
  const emitSeg = (s) => {
    if (s.kind !== 'curve') return;
    const cnt = nodes[s.a].segments ?? nodes[s.b].segments ?? fixedN ?? curveN(s.A, s.c1, s.c2, s.B, tol);
    const lenTo = (t0, t1) => { let acc = 0, prev = bez(s.A, s.c1, s.c2, s.B, t0); for (let q = 1; q <= 8; q++) { const p = bez(s.A, s.c1, s.c2, s.B, t0 + ((t1 - t0) * q) / 8); acc += hyp(prev, p); prev = p; } return acc; };
    const fb = unit([s.B[0] - s.A[0], s.B[1] - s.A[1]], [1, 0]);
    for (let q = 1; q < cnt; q++) push(bez(s.A, s.c1, s.c2, s.B, q / cnt), true, unit(dbez(s.A, s.c1, s.c2, s.B, q / cnt), fb), s.a, lenTo((q - 1) / cnt, q / cnt));
    pend = lenTo((cnt - 1) / cnt, 1);
  };
  for (let k = 0; k < n; k++) { emitNode(k); if (closed || k < n - 1) emitSeg(segs[k]); }
  let closeLen = closed ? pend ?? hyp(V[V.length - 1].p, V[0].p) : 0;
  // ---- dedupe coincident neighbours (an arc that spans a whole edge ends on the next corner)
  const eps = 1e-7 * Math.max(1, tol / REL_TOLERANCE);
  const W = [];
  for (const v of V) {
    const last = W[W.length - 1];
    if (last && hyp(last.p, v.p) < eps) { last.smooth = last.smooth && v.smooth; continue; }
    W.push(v);
  }
  if (closed && W.length > 1 && hyp(W[W.length - 1].p, W[0].p) < eps) { const l = W.pop(); W[0].smooth = W[0].smooth && l.smooth; closeLen += l.ds; }
  const m = W.length;
  if (m < need) throw fail('collapsed to fewer than 3 distinct vertices after rounding', 'use smaller radii or move the points apart');
  const pts = W.map((v) => v.p);
  const len = pts.map((_, i) => (i < m - 1 ? W[i + 1].ds : closed ? closeLen : 0));
  if (!closed) len.pop();
  // ---- validation: a closed outline needs area and must not cross itself
  const nE = closed ? m : m - 1;
  const cr2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const ce = 1e-9 * Math.max(1, tol / REL_TOLERANCE);
  for (let i = 0; i < nE; i++) for (let j = i + 2; j < nE; j++) {
    if (closed && i === 0 && j === nE - 1) continue;
    const a = pts[i], b = pts[(i + 1) % m], c = pts[j], d = pts[(j + 1) % m];
    const d1 = cr2(c, d, a), d2 = cr2(c, d, b), d3 = cr2(a, b, c), d4 = cr2(a, b, d);
    if (((d1 > ce && d2 < -ce) || (d1 < -ce && d2 > ce)) && ((d3 > ce && d4 < -ce) || (d3 < -ce && d4 > ce))) {
      const pa = W[i].src, pb = W[j].src;
      throw fail(`the ${closed ? 'outline' : 'profile'} crosses itself after rounding, near points ${pa} and ${pb}`, 'use a smaller radius / fewer spline points there, move the points apart, or check the order of the points');
    }
  }
  if (closed) { let ar = 0; for (let i = 0; i < m; i++) { const p = pts[i], q = pts[(i + 1) % m]; ar += p[0] * q[1] - q[0] * p[1]; } if (Math.abs(ar) < 1e-9 * tol * tol + 1e-12) throw fail('the outline has zero area', 'check that the points do not all lie on one line'); }
  const s = [0];
  for (let i = 0; i < len.length; i++) s.push(s[i] + len[i]);
  const total = s[len.length];
  s.length = m;
  return { plain: false, closed, pts, smooth: W.map((v) => v.smooth), tan: W.map((v, i) => v.tan || tangentOf(pts, i, closed)), len, s, total, src: W.map((v) => v.src), notes, tolerance: tol };
}
/** Central-difference unit tangent for a vertex without an analytic one (sharp corners: the outgoing edge). */
function tangentOf(pts, i, closed) {
  const m = pts.length, a = pts[i], b = pts[closed ? (i + 1) % m : Math.min(m - 1, i + 1)];
  return unit([b[0] - a[0], b[1] - a[1]], [1, 0]);
}

/** The same path traversed backwards (to flip a clockwise outline to counter-clockwise). */
export function reversePath2D(ex) {
  if (ex.plain) return ex;
  const m = ex.pts.length, rev = (a) => a.slice().reverse();
  const len = ex.closed ? ex.len.map((_, k) => ex.len[(m - 2 - k + 2 * m) % m]) : rev(ex.len);
  const s = [0];
  for (let i = 0; i < len.length; i++) s.push(s[i] + len[i]);
  s.length = m;
  return { ...ex, pts: rev(ex.pts), smooth: rev(ex.smooth), tan: rev(ex.tan).map((t) => [-t[0], -t[1]]), len, s, src: rev(ex.src) };
}
/** Apply a point map and a vector map (linear part: tangents) to a path. */
export function mapPath2D(ex, fp, fv) {
  if (ex.plain) return ex;
  return { ...ex, pts: ex.pts.map(fp), tan: ex.tan.map(fv) };
}
/** Signed area (positive = counter-clockwise) of a closed path. */
export function pathArea2D(ex) {
  let ar = 0;
  const m = ex.pts.length;
  for (let i = 0; i < m; i++) { const p = ex.pts[i], q = ex.pts[(i + 1) % m]; ar += p[0] * q[1] - q[0] * p[1]; }
  return ar / 2;
}
