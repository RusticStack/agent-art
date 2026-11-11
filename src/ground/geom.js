// Geometry helpers of the ground and water parts (E3): bands that follow a plan outline, thin strips,
// segments clipped to a region, rim solids with a profile, a water slab with a depth gradient.
// Everything is in internal units (32 per metre in both styles), reuses the E2 solids (layeredSolid, beamBox)
// and keeps every solid closed and wound outward: faces are oriented by an explicit outward direction.
import { triangulateShape, area2 } from '../poly2d.js';
import { UPM, layeredSolid, beamBox, offsetLoops, maxInset, inRegion, bbox2 } from '../arch/geom.js';
import { safeOffset } from '../arch/parts.js';

export const U = UPM;
export const P3 = (p, y) => [p[0], y, p[1]];
const rev = (L) => L.slice().reverse();

/** Region offset inward by o (o < 0 grows it): {loops, ok}; ok false when the outline folds before o. */
export function insetLoops(base, o) {
  if (Math.abs(o) < 1e-9) return { loops: base, ok: true, off: 0 };
  if (o < 0) return { loops: offsetLoops(base, o), ok: true, off: o };
  const r = safeOffset(base, o);
  return { loops: r.loops, ok: r.off >= o * 0.98, off: r.off };
}
/** Memoised insets of one region. */
export function insets(base) {
  const cache = new Map();
  return {
    mi: maxInset(base),
    at(o) { const k = Math.round(o * 1e4); if (!cache.has(k)) cache.set(k, insetLoops(base, o)); return cache.get(k); },
  };
}
/** The [outer CCW, hole CW] pair of the band between insets a (nearer the outline) and b of boundary loop k. */
const pairOf = (A, B, k) => (k === 0 ? [A.loops[0], rev(B.loops[0])] : [rev(B.loops[k]), A.loops[k]]);

/**
 * A flat band between insets o0 < o1 of the region, y0 to y1: one closed solid per boundary loop (a ring
 * platform gets a band along its outer and its inner edge). false when the band does not fit.
 */
export function bandSolid(m, IN, base, o0, o1, y0, y1, tex) {
  if (!(o1 - o0 > 1e-4) || o1 > 0.97 * IN.mi) return false;
  const A = IN.at(o0), B = IN.at(o1);
  if (!A.ok || !B.ok) return false;
  base.forEach((_, k) => {
    const pair = pairOf(A, B, k);
    layeredSolid(m, [{ y: y1, loops: pair, tex }, { y: y0, loops: pair }], { top: tex, bottom: tex });
  });
  return true;
}
/**
 * A wall ring solid with a profile: rows [{y, o0, o1, tex}] top first, o0 / o1 = insets of its outer and inner
 * boundary (o0 < o1; a negative o0 grows the ring outward). One closed solid per boundary loop. tex of a row
 * = the band from that row down to the next. top / bottom = the cap textures. false when it does not fit.
 */
export function rimSolid(m, IN, base, rows, { top, bottom, only }) {
  for (const r of rows) {
    if (!(r.o1 - r.o0 > 1e-4) || r.o1 > 0.97 * IN.mi) return false;
    if (!IN.at(r.o0).ok || !IN.at(r.o1).ok) return false;
  }
  base.forEach((_, k) => {
    if (only && !only.includes(k)) return;
    const layers = rows.map((r) => ({ y: r.y, tex: r.tex, loops: pairOf(IN.at(r.o0), IN.at(r.o1), k) }));
    layeredSolid(m, layers, { top, bottom });
  });
  return true;
}
/** Closed slab over a region (top cap, sides, bottom cap). */
export function slab(m, tex, loops, y0, y1, sideTex = tex) {
  return layeredSolid(m, [{ y: y1, loops, tex: sideTex }, { y: y0, loops }], { top: tex, bottom: sideTex });
}
/**
 * A thin closed box between two plan points, y0 to y1, w wide. false for a zero-length strip. c > 0 chamfers
 * every edge of it by c (45 degrees, a few mm at the foot): a board, not a razor-edged brick.
 */
export function stripBox(m, tex, a, b, w, y0, y1, c = 0) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-6 || !(y1 > y0) || !(w > 0)) return false;
  c = Math.min(c, (y1 - y0) * 0.35, w * 0.3, L * 0.3);
  if (!(c > 1e-4)) { const y = (y0 + y1) / 2; beamBox(m, tex, [a[0], y, a[1]], [b[0], y, b[1]], w, y1 - y0); return true; }
  const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
  const c0 = Math.min(c, 0.004 * U * 0.4);
  const ring = (k) => {
    const hl = L / 2 - k, hw = w / 2 - k;
    const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([s1, t1]) => [cx + dx * s1 - dz * t1, cz + dz * s1 + dx * t1]);
    return area2(pts) < 0 ? pts.reverse() : pts;
  };
  layeredSolid(m, [{ y: y1, loops: [ring(c)], tex }, { y: y1 - c, loops: [ring(0)], tex }, { y: y0 + c0, loops: [ring(0)], tex }, { y: y0, loops: [ring(c0)], tex }], { top: tex, bottom: tex });
  return true;
}

/** Pieces of the plan segment a -> b that lie inside the region, longer than minLen: [[p, q], ..]. */
export function clipSeg(a, b, loops, minLen = 0) {
  const dx = b[0] - a[0], dz = b[1] - a[1], ts = [0, 1];
  for (const L of loops) {
    for (let i = 0; i < L.length; i++) {
      const p = L[i], q = L[(i + 1) % L.length], ex = q[0] - p[0], ez = q[1] - p[1], den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((p[0] - a[0]) * ez - (p[1] - a[1]) * ex) / den, u = ((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / den;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u < 1 - 1e-9) ts.push(t);   // half-open with a margin: a ray through a vertex counts once, never zero times
    }
  }
  ts.sort((x, y) => x - y);
  const spans = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i], t1 = ts[i + 1];
    if (t1 - t0 < 1e-9) continue;
    const tm = (t0 + t1) / 2;
    if (!inRegion(loops, a[0] + dx * tm, a[1] + dz * tm)) continue;
    if (spans.length && Math.abs(spans[spans.length - 1][1] - t0) < 1e-9) spans[spans.length - 1][1] = t1; else spans.push([t0, t1]);
  }
  const L = Math.hypot(dx, dz);
  return spans.filter(([t0, t1]) => (t1 - t0) * L > minLen).map(([t0, t1]) => [[a[0] + dx * t0, a[1] + dz * t0], [a[0] + dx * t1, a[1] + dz * t1]]);
}

/**
 * The water of a basin as a thin closed slab (top at y, thick below it): the top is a gradient surface of rings
 * from the outline inward, and the UV v of every top vertex is its depth factor (0 at the rim .. 1 deepest;
 * the exporter writes it as the _WATER vertex attribute, packages/three applyWater reads it). Sides and bottom
 * are flat (depth 0). The edges are chamfered (a lens of 45 degree steps, so the critique reads them as bevelled,
 * not razor edges). loops = the water outline (outer CCW, holes CW).
 */
export function waterSlab(m, tex, loops, y, thick) {
  const yb = y - thick;
  let c = Math.min(thick * 0.34, 0.012 * U), top = loops;
  const T = c > 0 ? insetLoops(loops, c) : null;
  if (T && T.ok && T.loops.length === loops.length && T.loops.every((l, k) => l.length === loops[k].length)) top = T.loops; else c = 0;
  const IN = insets(top), mi = IN.mi, ring = [[0, 0], [0.22, 0.4], [0.5, 0.75], [0.8, 1]];
  const rings = [];
  for (const [f, d] of ring) {
    const r = IN.at(f * mi);
    if (r.ok && (!rings.length || r.off > rings[rings.length - 1].off + 1e-6 || f === 0)) rings.push({ loops: r.loops, d, off: r.off });
  }
  const N = [0, 1, 0], vt = (d) => [0.5, d];
  for (let i = 0; i + 1 < rings.length; i++) {
    const A = rings[i], B = rings[i + 1];
    A.loops.forEach((la, k) => {
      const lb = B.loops[k];
      for (let j = 0; j < la.length; j++) {
        const j1 = (j + 1) % la.length;
        m.face(tex, [P3(la[j], y), P3(la[j1], y), P3(lb[j1], y), P3(lb[j], y)], N, [vt(A.d), vt(A.d), vt(B.d), vt(B.d)], N, 0);
      }
    });
  }
  const last = rings[rings.length - 1], { pts, tris } = triangulateShape({ outer: last.loops[0], holes: last.loops.slice(1) });
  if (tris.length) m.polygon(tex, pts.map((p) => P3(p, y)), N, pts.map(() => vt(last.d)), tris, 0);
  // sides: top rim -> outline (chamfer), the outline straight down, outline -> bottom rim (chamfer); outward of the solid
  const rows = c > 0 ? [[top, y], [loops, y - c], [loops, yb + c], [top, yb]] : [[loops, y], [loops, yb]];
  for (let i = 0; i + 1 < rows.length; i++) {
    const [LA, ya] = rows[i], [LB, yb2] = rows[i + 1], dy = yb2 - ya;
    LA.forEach((la, k) => {
      const lb = LB[k], n = la.length;
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n, a0 = la[j], a1 = la[j1], b0 = lb[j], b1 = lb[j1];
        const ex = a1[0] - a0[0], ez = a1[1] - a0[1], el = Math.hypot(ex, ez) || 1, ox = ez / el, oz = -ex / el;
        const dr = ((b0[0] + b1[0] - a0[0] - a1[0]) / 2) * ox + ((b0[1] + b1[1] - a0[1] - a1[1]) / 2) * oz;
        const nom = [ox * -dy, dr, oz * -dy], nl = Math.hypot(...nom);
        if (nl < 1e-9) continue;
        const nn = nom.map((v) => v / nl);
        m.face(tex, [P3(a0, ya), P3(a1, ya), P3(b1, yb2), P3(b0, yb2)], nn, [vt(0), vt(0), vt(0), vt(0)], nom, 0);
      }
    });
  }
  const bt = triangulateShape({ outer: top[0], holes: top.slice(1) });
  if (bt.tris.length) m.polygon(tex, bt.pts.map((p) => P3(p, yb)), [0, -1, 0], bt.pts.map(() => vt(0)), bt.tris, 0);
  return rings.length;
}

/** Plan strip around a path: [[x, z], ..] centre points, w wide -> CCW outline loop (flat ends) or null when it folds. */
export function stripLoop(pts, w, closedPath = false) {
  const n = pts.length, left = [], right = [], hw = w / 2;
  const T = (i) => {
    const a = pts[closedPath ? (i - 1 + n) % n : Math.max(0, i - 1)], b = pts[closedPath ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  for (let i = 0; i < n; i++) {
    const t = T(i), nrm = [-t[1], t[0]];
    // mitre: widen by 1 / cos of half the turn between the two segments at a corner (bounded)
    let k = 1;
    if (i > 0 && i < n - 1) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1], t1 = [b[0] - a[0], b[1] - a[1]], t2 = [c[0] - b[0], c[1] - b[1]], l1 = Math.hypot(...t1) || 1, l2 = Math.hypot(...t2) || 1;
      const cs = (t1[0] * t2[0] + t1[1] * t2[1]) / (l1 * l2);
      k = 1 / Math.max(0.5, Math.cos(Math.acos(Math.max(-1, Math.min(1, cs))) / 2));
    }
    left.push([pts[i][0] + nrm[0] * hw * k, pts[i][1] + nrm[1] * hw * k]);
    right.push([pts[i][0] - nrm[0] * hw * k, pts[i][1] - nrm[1] * hw * k]);
  }
  const loop = [...right, ...left.slice().reverse()];
  // left of travel is -x of the heading: the loop right -> left reversed runs CCW in (x, z) when heading +z... check the sign
  let a2 = 0;
  for (let i = 0; i < loop.length; i++) { const p = loop[i], q = loop[(i + 1) % loop.length]; a2 += p[0] * q[1] - q[0] * p[1]; }
  const out = a2 < 0 ? loop.slice().reverse() : loop;
  // simple polygon: no two non-adjacent edges cross
  const E = out.length, X = (p, q, r, s) => { const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]); if (Math.abs(d) < 1e-12) return false; const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d; return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6; };
  for (let i = 0; i < E; i++) for (let j = i + 2; j < E; j++) { if (i === 0 && j === E - 1) continue; if (X(out[i], out[(i + 1) % E], out[j], out[(j + 1) % E])) return null; }
  return out;
}

/**
 * Collider markers (axis-aligned boxes, y0 .. y1) that fill a plan region: rows of boxes along x, each row where the
 * whole strip lies inside the region (so a box never pokes out). A pool, a planter or a fountain is not walkable: the
 * walk export carries these, a place preview takes their footprint out of the floor. Bounded at about cap boxes.
 */
export function colliderRows(loops, y0, y1, room, cap = 24) {
  const b = bbox2(loops[0]), c = Math.max(0.5 * UPM, b.d / cap), out = [], e = 0.01 * UPM, step = Math.max(0.1 * UPM, b.w / 200);
  for (let z0 = b.z0; z0 < b.z1 - 1e-6; z0 += c) {
    const z1 = Math.min(b.z1, z0 + c), zm = (z0 + z1) / 2;
    let run = null;
    const flush = () => { if (run && run[1] - run[0] >= 0.1 * UPM) out.push({ kind: 'collider', pos: [(run[0] + run[1]) / 2, (y0 + y1) / 2, zm], dir: [0, 0, 1], data: { room, w: run[1] - run[0], h: y1 - y0, d: z1 - z0 - 2 * e } }); run = null; };
    for (let x = b.x0; x <= b.x1 + 1e-6; x += step) {
      if (inRegion(loops, x, z0 + e) && inRegion(loops, x, zm) && inRegion(loops, x, z1 - e)) { if (!run) run = [x, x]; else run[1] = x; } else flush();
    }
    flush();
  }
  return out;
}

/** Plan point and unit tangent at arc length s along a plan polyline [[x, z], ..] (open). */
export function planAt(pts, s) {
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= acc + l + 1e-9 || i === pts.length - 2) { const f = l > 1e-9 ? (s - acc) / l : 0; return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t: l > 1e-9 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [1, 0] }; }
    acc += l;
  }
  return { p: pts[pts.length - 1], t: [1, 0] };
}
/** Length of a plan polyline. */
export const planLen = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/**
 * Visible same-facing overlaps of coplanar triangles of different materials (the flicker of z-fighting): triangles that
 * do not face down (a downward face is a hidden contact face), face the same way, lie within tol of one plane and overlap
 * in it, each pair in two different materials (two overlapping faces of one colour cannot flicker). -> [{area, at}]
 */
export function coplanarOverlaps(mesh, tol = 0.002 * UPM) {
  const tris = [];
  for (const [gk, g] of mesh.groups) {
    for (let i = 0; i < g.idx.length; i += 3) {
      const P = [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
      const u = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], v = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      if (l < 1e-9) continue;
      const nn = n.map((x) => x / l);
      if (nn[1] < -0.5) continue;
      tris.push({ P, n: nn, g: gk, d: nn[0] * P[0][0] + nn[1] * P[0][1] + nn[2] * P[0][2], lo: [0, 1, 2].map((k) => Math.min(P[0][k], P[1][k], P[2][k])), hi: [0, 1, 2].map((k) => Math.max(P[0][k], P[1][k], P[2][k])) });
    }
  }
  const B = tol * 8, buckets = new Map();
  for (const t of tris) {
    const key = `${t.n.map((x) => Math.round(x * 50)).join(',')}|${Math.floor(t.d / B)}`;
    (buckets.get(key) || buckets.set(key, []).get(key)).push(t);
  }
  const hits = [], test = (a, b) => {
    if (a.g === b.g || Math.abs(a.d - b.d) > tol || a.n[0] * b.n[0] + a.n[1] * b.n[1] + a.n[2] * b.n[2] < 0.999) return;
    for (let k = 0; k < 3; k++) if (a.hi[k] < b.lo[k] - tol || b.hi[k] < a.lo[k] - tol) return;
    const ov = overlapArea(a, b);
    if (ov > 1e-6) hits.push({ area: ov, at: a.P[0], groups: [a.g, b.g], y: [a.P[0][1], b.P[0][1]] });
  };
  for (const [key, list] of buckets) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) test(list[i], list[j]);
    const [nk, dk] = key.split('|'), next = buckets.get(`${nk}|${Number(dk) + 1}`);
    if (next) for (const a of list) for (const b of next) test(a, b);
  }
  return hits;
}
/** Overlap area of two coplanar triangles (convex clip in the plane of a). */
function overlapArea(a, b) {
  // project on the two axes of the plane
  const n = a.n, ax = Math.abs(n[0]) > 0.9 ? 1 : 0, u = (() => { const e = ax ? [0, 1, 0] : [1, 0, 0]; const d = e[0] * n[0] + e[1] * n[1] + e[2] * n[2]; const w = [e[0] - n[0] * d, e[1] - n[1] * d, e[2] - n[2] * d]; const l = Math.hypot(...w); return w.map((x) => x / l); })();
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const pr = (T) => T.P.map((p) => [p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2]]);
  const area = (P) => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + (p[0] * q[1] - q[0] * p[1]); }, 0) / 2;
  let A = pr(a), B = pr(b);
  if (area(A) < 0) A = A.slice().reverse();
  if (area(B) < 0) B = B.slice().reverse();
  let poly = A;
  for (let i = 0; i < B.length && poly.length; i++) {
    const p = B[i], q = B[(i + 1) % B.length], side = (x) => (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]), out = [];
    for (let j = 0; j < poly.length; j++) {
      const c = poly[j], d = poly[(j + 1) % poly.length], sc = side(c), sd = side(d);
      if (sc >= 0) out.push(c);
      if ((sc > 0 && sd < 0) || (sc < 0 && sd > 0)) { const t = sc / (sc - sd); out.push([c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t]); }
    }
    poly = out;
  }
  return poly.length >= 3 ? Math.abs(area(poly)) : 0;
}
