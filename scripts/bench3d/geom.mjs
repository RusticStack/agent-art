// Geometry measurements on a delivered model (glbread.mjs): separate components, how much of each is
// visible from outside (or from inside for interior briefs) by z-buffer rendering with one owner id per
// component, where it sits relative to the whole asset, and whether a floor is walkable end to end.
// Deterministic: no randomness, fixed cameras, fixed resolution.

const Q = 1e4; // weld tolerance 0.1 mm (model units are metres)

/** Connected components of every mesh node. -> {pos, owner, comps:[{id,node,name,tris,bbox,centre,area}], nt} (world-space). */
export function buildSoup(model, { skip = () => false } = {}) {
  const parts = [];
  let nt = 0;
  for (const n of model.nodes) {
    if (n.mesh === undefined || skip(n)) continue;
    const w = model.tris(n.index);
    if (w.length) { parts.push([n, w]); nt += w.length / 9; }
  }
  const pos = new Float64Array(nt * 9);
  const owner = new Int32Array(nt);
  const comps = [];
  let t0 = 0;
  for (const [n, w] of parts) {
    const m = w.length / 9;
    pos.set(w, t0 * 9);
    // weld vertices by position, union the three corners of each triangle
    const ids = new Map();
    const parent = [];
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const vid = (x, y, z) => {
      const k = `${Math.round(x * Q)},${Math.round(y * Q)},${Math.round(z * Q)}`;
      let v = ids.get(k);
      if (v === undefined) { v = parent.length; parent.push(v); ids.set(k, v); }
      return v;
    };
    const corner = new Int32Array(m);
    for (let t = 0; t < m; t++) {
      const o = t * 9;
      const a = vid(w[o], w[o + 1], w[o + 2]), b = vid(w[o + 3], w[o + 4], w[o + 5]), c = vid(w[o + 6], w[o + 7], w[o + 8]);
      corner[t] = a;
      const ra = find(a), rb = find(b), rc = find(c);
      parent[rb] = ra; parent[find(rc)] = find(ra);
    }
    const byRoot = new Map();
    for (let t = 0; t < m; t++) {
      const r = find(corner[t]);
      let c = byRoot.get(r);
      if (!c) {
        c = { id: comps.length, node: n.index, name: n.name, tris: 0, bbox: { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, area: 0 };
        byRoot.set(r, c); comps.push(c);
      }
      owner[t0 + t] = c.id;
      c.tris++;
      const o = t * 9;
      for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) { const x = w[o + v * 3 + k]; if (x < c.bbox.min[k]) c.bbox.min[k] = x; if (x > c.bbox.max[k]) c.bbox.max[k] = x; }
      const ux = w[o + 3] - w[o], uy = w[o + 4] - w[o + 1], uz = w[o + 5] - w[o + 2], vx = w[o + 6] - w[o], vy = w[o + 7] - w[o + 1], vz = w[o + 8] - w[o + 2];
      c.area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    }
    t0 += m;
  }
  for (const c of comps) c.centre = c.bbox.min.map((v, i) => (v + c.bbox.max[i]) / 2);
  return { pos, owner, comps, nt };
}

const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Orthographic cameras: 6 axis views + 8 cube-corner views. */
export function outsideViews() {
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) dirs.push(norm([x, y, z]));
  return dirs.map((d, i) => ({ id: i, kind: 'ortho', dir: d }));
}

/** Perspective cameras inside an interior asset: stations along the long axis, four directions each. */
export function insideViews(bounds, longAxis) {
  const lat = longAxis === 0 ? 2 : 0;
  const views = [];
  const y = bounds.min[1] + Math.min(1.5, 0.6 * (bounds.max[1] - bounds.min[1]));
  const mid = (bounds.min[lat] + bounds.max[lat]) / 2;
  for (const f of [0.08, 0.25, 0.42, 0.58, 0.75, 0.92]) {
    const p = [0, y, 0];
    p[longAxis] = bounds.min[longAxis] + f * (bounds.max[longAxis] - bounds.min[longAxis]);
    p[lat] = mid;
    for (const [axis, sign] of [[longAxis, 1], [longAxis, -1], [lat, 1], [lat, -1]]) {
      const d = [0, 0, 0]; d[axis] = sign;
      views.push({ id: 100 + views.length, kind: 'persp', pos: p, dir: d, fov: 80 });
    }
  }
  return views;
}

function basisOf(dir) {
  const f = dir; // for ortho: toward the camera; for persp: the looking direction (handled by caller)
  const up = Math.abs(f[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const right = norm(cross(up, f));
  return { right, up: cross(f, right) };
}

/** Rasterize with owner ids. -> {counts: Int32Array(comps), silhouette: pixels covered}. */
export function rasterize(soup, view, bounds, res = 256) {
  const { pos, owner, nt } = soup;
  const counts = new Int32Array(soup.comps.length);
  const depth = new Float32Array(res * res).fill(-Infinity);
  const ids = new Int32Array(res * res).fill(-1);
  const persp = view.kind === 'persp';
  let fwd, right, up, pos0;
  if (persp) {
    fwd = view.dir; ({ right, up } = basisOf([-fwd[0], -fwd[1], -fwd[2]])); pos0 = view.pos;
  } else {
    fwd = [-view.dir[0], -view.dir[1], -view.dir[2]]; ({ right, up } = basisOf(view.dir)); pos0 = [0, 0, 0];
  }
  // view-space extent of the model (orthographic fit)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  if (!persp) {
    for (const cx of [bounds.min[0], bounds.max[0]]) for (const cy of [bounds.min[1], bounds.max[1]]) for (const cz of [bounds.min[2], bounds.max[2]]) {
      const p = [cx, cy, cz], u = dot(p, right), v = dot(p, up);
      if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v;
    }
  }
  const margin = 4;
  const k = persp ? 0 : (res - 2 * margin) / Math.max(1e-9, x1 - x0, y1 - y0);
  const f = persp ? res / 2 / Math.tan((view.fov / 2) * Math.PI / 180) : 0;
  const near = 0.05;
  const proj = (p) => {
    const q = [p[0] - pos0[0], p[1] - pos0[1], p[2] - pos0[2]];
    return [dot(q, right), dot(q, up), persp ? dot(q, fwd) : -dot(q, view.dir)];
  };
  const tri = new Array(3);
  const drawPoly = (poly, id) => {
    // poly: view-space vertices [x, y, z]; project to the screen with a depth value (larger = closer)
    const s = poly.map((p) => (persp ? [res / 2 + (p[0] / p[2]) * f, res / 2 - (p[1] / p[2]) * f, 1 / p[2]] : [res / 2 + (p[0] - (x0 + x1) / 2) * k, res / 2 - (p[1] - (y0 + y1) / 2) * k, -p[2]]));
    for (let i = 1; i + 1 < s.length; i++) {
      const a = s[0], b = s[i], c = s[i + 1];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), maxX = Math.min(res - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), maxY = Math.min(res - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
        const d = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const o = y * res + x;
        if (d > depth[o]) { depth[o] = d; ids[o] = id; }
      }
    }
  };
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    for (let v = 0; v < 3; v++) tri[v] = proj([pos[o + v * 3], pos[o + v * 3 + 1], pos[o + v * 3 + 2]]);
    let poly = tri;
    if (persp) {
      // clip against the near plane (z >= near)
      const out = [];
      for (let i = 0; i < 3; i++) {
        const a = tri[i], b = tri[(i + 1) % 3];
        const ain = a[2] >= near, bin = b[2] >= near;
        if (ain) out.push(a);
        if (ain !== bin) { const u = (near - a[2]) / (b[2] - a[2]); out.push([a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1]), near]); }
      }
      if (out.length < 3) continue;
      poly = out;
    }
    drawPoly(poly, owner[t]);
  }
  let silhouette = 0;
  for (let i = 0; i < ids.length; i++) if (ids[i] >= 0) { counts[ids[i]]++; silhouette++; }
  return { counts, silhouette };
}

/** Best visible share per component: max over views of (its pixels / pixels covered in that view). */
export function visibility(soup, bounds, views, res = 256) {
  const vis = new Float64Array(soup.comps.length);
  const best = new Int32Array(soup.comps.length).fill(-1);
  for (const v of views) {
    const { counts, silhouette } = rasterize(soup, v, bounds, res);
    if (!silhouette) continue;
    for (let c = 0; c < counts.length; c++) {
      const s = counts[c] / silhouette;
      if (s > vis[c]) { vis[c] = s; best[c] = v.id; }
    }
  }
  return { vis, best };
}

/** The horizontal axis (0 = x, 2 = z) along which the asset is longest. */
export const longAxisOf = (bounds) => (bounds.size[0] >= bounds.size[2] ? 0 : 2);

/** Normalised position (0..1 over the asset bounds) of a point on an axis (0, 1, 2) or 'long'. */
export function normPos(point, bounds, axis) {
  const a = axis === 'long' ? longAxisOf(bounds) : { x: 0, y: 1, z: 2 }[axis];
  const span = bounds.size[a] || 1e-9;
  return (point[a] - bounds.min[a]) / span;
}

// ---------------------------------------------------------------------------------------------
// Walkable floor: a path of standing positions from one end of the long axis to the other.

/** Triangles bucketed by xz cell. */
function buckets(pos, nt, cell) {
  const map = new Map();
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const xs = [pos[o], pos[o + 3], pos[o + 6]], zs = [pos[o + 2], pos[o + 5], pos[o + 8]];
    for (let i = Math.floor(Math.min(...xs) / cell); i <= Math.floor(Math.max(...xs) / cell); i++) for (let j = Math.floor(Math.min(...zs) / cell); j <= Math.floor(Math.max(...zs) / cell); j++) {
      const k = `${i},${j}`;
      let a = map.get(k);
      if (!a) { a = []; map.set(k, a); }
      a.push(t);
    }
  }
  return { cell, get: (x, z) => map.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) || [] };
}

/** Segment p0->p1 against triangle t (Moller-Trumbore, both sides). */
function segHits(pos, t, p0, p1) {
  const o = t * 9;
  const e1 = [pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2]], e2 = [pos[o + 6] - pos[o], pos[o + 7] - pos[o + 1], pos[o + 8] - pos[o + 2]];
  const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const h = cross(d, e2), a = dot(e1, h);
  if (Math.abs(a) < 1e-12) return null;
  const s = [p0[0] - pos[o], p0[1] - pos[o + 1], p0[2] - pos[o + 2]];
  const u = dot(s, h) / a;
  if (u < 0 || u > 1) return null;
  const q = cross(s, e1), v = dot(d, q) / a;
  if (v < 0 || u + v > 1) return null;
  const tt = dot(e2, q) / a;
  return tt >= 0 && tt <= 1 ? tt : null;
}

/**
 * Is there a walkable path along the long axis? Stations every `stepL` m along it, lateral samples every
 * `stepW` m; a standing position needs a floor within `floorBand` m of the asset's base with `headroom`
 * clear above and no wall within `radius` at knee / waist / chest height; moves between neighbouring
 * stations may change the floor by `maxStep` and may not cross a triangle. Doors (skipped by the caller)
 * count as open.
 */
export function walkable(soup, bounds, { radius = 0.35, headroom = 1.8, maxStep = 0.25, floorBand = 0.6, stepL = 0.2, stepW = 0.15 } = {}) {
  const L = longAxisOf(bounds), W = L === 0 ? 2 : 0;
  const { pos, nt } = soup;
  if (!nt) return { ok: false, reached: 0, stations: 0, reason: 'no geometry' };
  const grid = buckets(pos, nt, 0.5);
  const horizontal = (t) => {
    const o = t * 9;
    const a = [pos[o + 3] - pos[o], pos[o + 4] - pos[o + 1], pos[o + 5] - pos[o + 2]], b = [pos[o + 6] - pos[o], pos[o + 7] - pos[o + 1], pos[o + 8] - pos[o + 2]];
    const n = cross(a, b), l = Math.hypot(...n);
    return l > 0 && Math.abs(n[1]) / l > 0.5;
  };
  const point = (l, w, y) => { const p = [0, y, 0]; p[L] = l; p[W] = w; return p; };
  // vertical hits of horizontal-ish triangles at (l, w): heights, sorted
  const columnHits = (l, w, any) => {
    const hits = [];
    const x = L === 0 ? l : w, z = L === 0 ? w : l;
    for (const t of grid.get(x, z)) {
      if (!any && !horizontal(t)) continue;
      const o = t * 9;
      const [ax, az, bx, bz, cx, cz] = [pos[o], pos[o + 2], pos[o + 3], pos[o + 5], pos[o + 6], pos[o + 8]];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den, l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      hits.push(l1 * pos[o + 1] + l2 * pos[o + 4] + l3 * pos[o + 7]);
    }
    return hits.sort((p, q) => p - q);
  };
  const blocked = (p0, p1) => {
    // any triangle crossing the segment (checked through the buckets along it)
    const seen = new Set();
    const n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) / 0.25));
    for (let i = 0; i <= n; i++) {
      const x = p0[0] + (p1[0] - p0[0]) * i / n, z = p0[2] + (p1[2] - p0[2]) * i / n;
      for (const t of grid.get(x, z)) { if (seen.has(t)) continue; seen.add(t); if (segHits(pos, t, p0, p1) !== null) return true; }
    }
    return false;
  };
  const l0 = bounds.min[L] + 0.05, l1 = bounds.max[L] - 0.05;
  const ns = Math.max(2, Math.floor((l1 - l0) / stepL) + 1);
  const nw = Math.max(1, Math.floor((bounds.size[W] - 0.1) / stepW) + 1);
  const floorAt = (i, j) => {
    const l = l0 + i * stepL, w = bounds.min[W] + 0.05 + j * stepW;
    const hits = columnHits(l, w, false);
    const any = columnHits(l, w, true);
    const cap = bounds.min[1] + floorBand;
    let best = null;
    for (const h of hits) {
      if (h > cap) continue;
      if (any.some((a) => a > h + 0.05 && a < h + headroom)) continue; // something in the way above it
      best = h; // keep the highest valid floor under the cap
    }
    if (best === null) return null;
    // walls within the radius (sideways across the long axis and along it) at knee, waist and chest
    for (const dh of [0.3, 0.9, 1.5]) {
      if (blocked(point(l, w - radius, best + dh), point(l, w + radius, best + dh))) return null;
    }
    return { l, w, h: best };
  };
  let frontier = [];
  const cells = [];
  for (let i = 0; i < ns; i++) { cells.push([]); for (let j = 0; j < nw; j++) cells[i].push(undefined); }
  const at = (i, j) => { if (cells[i][j] === undefined) cells[i][j] = floorAt(i, j); return cells[i][j]; };
  for (let j = 0; j < nw; j++) if (at(0, j)) frontier.push(j);
  let reached = frontier.length ? 1 : 0;
  for (let i = 1; i < ns && frontier.length; i++) {
    const next = new Set();
    for (const j of frontier) {
      const a = at(i - 1, j);
      for (let dj = -2; dj <= 2; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= nw || next.has(jj)) continue;
        const b = at(i, jj);
        if (!b || Math.abs(b.h - a.h) > maxStep) continue;
        let ok = true;
        for (const dh of [0.3, 0.9, 1.5]) if (blocked(point(a.l, a.w, a.h + dh), point(b.l, b.w, b.h + dh))) { ok = false; break; }
        if (ok) next.add(jj);
      }
    }
    frontier = [...next];
    if (frontier.length) reached = i + 1;
  }
  const ok = reached >= ns;
  const where = ok ? null : `${(l0 + (reached - 1) * stepL - bounds.min[L]).toFixed(2)} m from the start of the long axis`;
  return { ok, reached, stations: ns, fraction: Math.round((reached / ns) * 1000) / 1000, width_samples: nw, long_axis: 'xyz'[L], ...(where ? { blocked_after: where } : {}) };
}
