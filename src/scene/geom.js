// Scene geometry helpers: seeded random numbers, 2D polygons and polylines, triangle sets with a
// vertical ray query (snap to the surface below), world bounds of placed models.
import { applyP } from '../model/math.js';

/** Seeded random numbers in [0, 1) (mulberry32). Same seed, same sequence. */
export function rng(seed) {
  let a = (Number(seed) * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 2D (x, z) ----------
export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
export function polyBounds(poly) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { x0, z0, x1, z1 };
}
export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a) / 2;
}
/** Distance from (x, z) to a polyline and the direction of the nearest segment: {d, dir:[dx, dz], t (distance along)}. */
export function nearestOnPolyline(x, z, pts) {
  let best = { d: Infinity, dir: [0, 1], t: 0, p: pts[0] };
  let run = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-12, L = Math.sqrt(L2);
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    const px = ax + dx * u, pz = az + dz * u, d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, dir: [dx / L, dz / L], t: run + u * L, p: [px, pz] };
    run += L;
  }
  return best;
}
/** Catmull-Rom through the points (n samples per segment), ends kept. */
export function catmull(pts, n = 8) {
  if (pts.length < 3) return pts.map((p) => [p[0], p[1]]);
  const out = [];
  const P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i + 1 < pts.length; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  return out;
}
/** Length of a polyline and a sampler: at(s) -> {p:[x, z], dir:[dx, dz]}. */
export function polylineSampler(pts) {
  const seg = [];
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) { const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); seg.push(L); total += L; }
  const at = (s) => {
    let i = 0, acc = 0;
    while (i < seg.length - 1 && acc + seg[i] < s) { acc += seg[i]; i++; }
    const L = seg[i] || 1e-12, u = Math.max(0, Math.min(1, (s - acc) / L));
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1] || pts[i];
    return { p: [ax + (bx - ax) * u, az + (bz - az) * u], dir: [(bx - ax) / L, (bz - az) / L] };
  };
  return { total, at };
}

// ---------- 3D ----------
/** Triangles of a mesh as a flat array of corner positions (local units). */
export function meshTris(mesh) {
  let n = 0;
  for (const g of mesh.groups.values()) if (!g.overlay) n += g.idx.length;
  const out = new Float64Array(n * 3);
  let o = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (const i of g.idx) { out[o++] = g.pos[i * 3]; out[o++] = g.pos[i * 3 + 1]; out[o++] = g.pos[i * 3 + 2]; }
  }
  return out;
}
/**
 * Part types whose surfaces nothing should be scattered on unless the scatter names the object: roofs, crowns,
 * tower tops, and the water surfaces of E3 (pool, channel, fountain: a shrub stands on the floor beside a pool, not on its water). build.js tags every face of such a part (face.pty) so the scene code can leave it out.
 */
export const NON_WALK_TOP = new Set(['canopy_roof', 'roof', 'tree', 'shrub', 'hedge', 'glass_tower', 'pool', 'channel', 'fountain', 'drawn_tree', 'foliage', 'branching', 'rock_stack', 'tufts', 'fence']); // P1: place vegetation and fences
/**
 * Per-triangle flags in meshTris order (1 = a face of a NON_WALK_TOP part), or null when the mesh has none.
 */
export function topFlags(mesh) {
  let n = 0, any = false;
  for (const g of mesh.groups.values()) if (!g.overlay) n += g.idx.length / 3;
  const out = new Uint8Array(n);
  let o = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (const f of g.faces || []) if (f.pty !== undefined) { any = true; for (let t = f.i / 3; t < (f.i + f.ic) / 3; t++) out[o + t] = 1; }
    o += g.idx.length / 3;
  }
  return any ? out : null;
}
/** The triangles of a corner array (9 numbers each) whose flag is 0. */
export function withoutFlagged(tris, flags) {
  const keep = [];
  for (let k = 0; k < flags.length; k++) if (!flags[k]) for (let q = 0; q < 9; q++) keep.push(tris[k * 9 + q]);
  return Float64Array.from(keep);
}
/**
 * Walk areas of a built model (walk markers, as placewalk.js reads them) as local quads {pts (4 corners)}; nk scales
 * a nested model. Vertical quads (no top) are left out.
 */
export function walkQuads(markers, nk = 1) {
  const out = [];
  for (const k of markers || []) {
    if (k.kind !== 'walk' || (k.data?.kind ?? 'walk') === 'seat' || !(k.data?.w > 0 && k.data?.d > 0) || !(k.pos || k.at)) continue;
    const f = k.dir || [0, 0, 1], fl = Math.hypot(...f) || 1, F = f.map((v) => v / fl);
    let S = [F[2], 0, -F[0]]; // cross([0, 1, 0], F)
    const sl = Math.hypot(...S);
    S = sl < 1e-6 ? [1, 0, 0] : S.map((v) => v / sl);
    const N = [F[1] * S[2] - F[2] * S[1], F[2] * S[0] - F[0] * S[2], F[0] * S[1] - F[1] * S[0]];
    if (Math.abs(N[1]) < 0.2) continue;
    const c = (k.pos || k.at).map((v) => v * nk), w = k.data.w * nk, d = k.data.d * nk;
    out.push({ pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [0, 1, 2].map((i) => c[i] + (S[i] * a * w) / 2 + (F[i] * b * d) / 2)) });
  }
  return out;
}
/** Walk quads under a 3x4 matrix -> world quads {pts, poly (x, z), n (unit normal)}. */
export function worldQuads(quads, M) {
  return quads.map(({ pts }) => {
    const P = pts.map((p) => applyP(M, p));
    const u = [0, 1, 2].map((i) => P[1][i] - P[0][i]), v = [0, 1, 2].map((i) => P[3][i] - P[0][i]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nl = Math.hypot(...n) || 1;
    return { pts: P, poly: P.map((p) => [p[0], p[2]]), n: n.map((x) => x / nl) };
  });
}
/** Highest walk-quad surface under (x, z): {y, up} or null. */
export function walkHeightAt(wq, x, z) {
  let best = null;
  for (const q of wq) {
    if (!pointInPoly(x, z, q.poly) || Math.abs(q.n[1]) < 1e-6) continue;
    const y = q.pts[0][1] - (q.n[0] * (x - q.pts[0][0]) + q.n[2] * (z - q.pts[0][2])) / q.n[1];
    if (!best || y > best.y) best = { y, up: Math.abs(q.n[1]) };
  }
  return best;
}
/** Local bounds of a corner array: {min, max} (zero box when empty). */
export function trisBounds(t) {
  if (!t.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const v = t[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max };
}
/** World AABB of a local box under M (3x4). */
export function boxUnder(b, M) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
    const q = applyP(M, [x, y, z]);
    for (let k = 0; k < 3; k++) { if (q[k] < min[k]) min[k] = q[k]; if (q[k] > max[k]) max[k] = q[k]; }
  }
  return { min, max };
}
/**
 * World triangle set of a placed model with an x/z bucket grid for vertical ray queries.
 * -> {t (world corners), b (world box), cell, grid: Map "i,j" -> triangle indices}
 */
export function worldTriSet(local, M) {
  const t = new Float64Array(local.length);
  for (let i = 0; i < local.length; i += 3) { const q = applyP(M, [local[i], local[i + 1], local[i + 2]]); t[i] = q[0]; t[i + 1] = q[1]; t[i + 2] = q[2]; }
  const b = trisBounds(t);
  const n = t.length / 9;
  const ext = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2], 1e-6);
  const cell = Math.max(ext / Math.max(4, Math.min(64, Math.round(Math.sqrt(n)))), 1e-6);
  const grid = new Map();
  for (let k = 0; k < n; k++) {
    const o = k * 9;
    const x0 = Math.min(t[o], t[o + 3], t[o + 6]), x1 = Math.max(t[o], t[o + 3], t[o + 6]);
    const z0 = Math.min(t[o + 2], t[o + 5], t[o + 8]), z1 = Math.max(t[o + 2], t[o + 5], t[o + 8]);
    for (let i = Math.floor((x0 - b.min[0]) / cell); i <= Math.floor((x1 - b.min[0]) / cell); i++)
      for (let j = Math.floor((z0 - b.min[2]) / cell); j <= Math.floor((z1 - b.min[2]) / cell); j++) {
        const key = `${i},${j}`;
        let l = grid.get(key);
        if (!l) grid.set(key, (l = []));
        l.push(k);
      }
  }
  return { t, b, cell, grid };
}
/**
 * Highest surface of a triangle set under (x, z) at or below maxY: {y, up (|normal y|, 1 = flat)} or null.
 */
export function heightAt(ts, x, z, maxY = Infinity) {
  if (!ts || x < ts.b.min[0] - 1e-6 || x > ts.b.max[0] + 1e-6 || z < ts.b.min[2] - 1e-6 || z > ts.b.max[2] + 1e-6) return null;
  const l = ts.grid.get(`${Math.floor((x - ts.b.min[0]) / ts.cell)},${Math.floor((z - ts.b.min[2]) / ts.cell)}`);
  if (!l) return null;
  const t = ts.t;
  let best = null;
  for (const k of l) {
    const o = k * 9;
    const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) continue; // vertical triangle
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
    if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
    const y = u * ay + v * by + w * cy;
    if (y > maxY + 1e-6) continue;
    if (!best || y > best.y) {
      const e1 = [bx - ax, by - ay, bz - az], e2 = [cx - ax, cy - ay, cz - az];
      const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
      best = { y, up: Math.abs(ny) / (Math.hypot(nx, ny, nz) || 1) };
    }
  }
  return best;
}
/**
 * Is (x, y, z) inside the closed surface of a triangle set? Counts the surface crossings straight up
 * (crossings at the same height, a shared edge, count once): odd = inside.
 */
export function insideSolid(ts, x, y, z) {
  if (!ts || x <= ts.b.min[0] || x >= ts.b.max[0] || z <= ts.b.min[2] || z >= ts.b.max[2] || y <= ts.b.min[1] || y >= ts.b.max[1]) return false;
  const l = ts.grid.get(`${Math.floor((x - ts.b.min[0]) / ts.cell)},${Math.floor((z - ts.b.min[2]) / ts.cell)}`);
  if (!l) return false;
  const t = ts.t, ys = [];
  for (const k of l) {
    const o = k * 9;
    const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
    if (u < -1e-9 || v < -1e-9 || w < -1e-9) continue;
    const yy = u * ay + v * by + w * cy;
    if (yy > y) ys.push(yy);
  }
  ys.sort((a, b) => a - b);
  let n = 0;
  for (let i = 0; i < ys.length; i++) if (!i || ys[i] - ys[i - 1] > 1e-6) n++;
  return n % 2 === 1;
}
/** A 2D (x, z) bucket hash of items with boxes: add(item, box), near(x0, z0, x1, z1) -> unique items. */
export function boxHash(cell) {
  const g = new Map();
  const c = Math.max(cell, 1e-9);
  const span = (a, b, f) => { const i0 = Math.floor(a / c), i1 = Math.floor(b / c); for (let i = i0; i <= i1; i++) f(i); };
  return {
    add(item, b) { span(b.min[0], b.max[0], (i) => span(b.min[2], b.max[2], (j) => { const k = `${i},${j}`; let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(item); })); },
    near(x0, z0, x1, z1) {
      const out = new Set();
      if (Math.floor(x1 / c) - Math.floor(x0 / c) > 2000 || Math.floor(z1 / c) - Math.floor(z0 / c) > 2000) { for (const l of g.values()) for (const it of l) out.add(it); return out; }
      span(x0, x1, (i) => span(z0, z1, (j) => { const l = g.get(`${i},${j}`); if (l) for (const it of l) out.add(it); }));
      return out;
    },
  };
}
/** Points sampled on the triangles of a world set inside a box (spacing s), for the narrow overlap test. */
export function surfacePoints(ts, box, s, max = 20000) {
  const out = [];
  const t = ts.t, inside = (p) => p[0] >= box.min[0] && p[0] <= box.max[0] && p[1] >= box.min[1] && p[1] <= box.max[1] && p[2] >= box.min[2] && p[2] <= box.max[2];
  for (let o = 0; o < t.length && out.length < max; o += 9) {
    const a = [t[o], t[o + 1], t[o + 2]], b = [t[o + 3], t[o + 4], t[o + 5]], c = [t[o + 6], t[o + 7], t[o + 8]];
    if (Math.max(a[0], b[0], c[0]) < box.min[0] || Math.min(a[0], b[0], c[0]) > box.max[0] || Math.max(a[1], b[1], c[1]) < box.min[1] || Math.min(a[1], b[1], c[1]) > box.max[1] || Math.max(a[2], b[2], c[2]) < box.min[2] || Math.min(a[2], b[2], c[2]) > box.max[2]) continue;
    const L = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]), Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]));
    const n = Math.max(1, Math.min(40, Math.ceil(L / s)));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const u = i / n, v = j / n, w = 1 - u - v;
      const p = [a[0] * w + b[0] * u + c[0] * v, a[1] * w + b[1] * u + c[1] * v, a[2] * w + b[2] * u + c[2] * v];
      if (inside(p)) out.push(p);
    }
  }
  return out;
}
/** Overlap of two boxes: per-axis extents (negative = apart). */
export function boxOverlap(a, b) {
  return [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
}
/** Maximal empty rectangle in a boolean grid (true = free). -> {i, j, w, h} in cells, or null. */
export function largestRect(free, W, H) {
  const hgt = new Array(W).fill(0);
  let best = null;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) hgt[i] = free[j * W + i] ? hgt[i] + 1 : 0;
    const st = [];
    for (let i = 0; i <= W; i++) {
      const h = i < W ? hgt[i] : 0;
      let start = i;
      while (st.length && st[st.length - 1][1] >= h) {
        const [s, sh] = st.pop();
        const area = sh * (i - s);
        if (sh > 0 && (!best || area > best.w * best.h)) best = { i: s, j: j - sh + 1, w: i - s, h: sh };
        start = s;
      }
      st.push([start, h]);
    }
  }
  return best;
}
