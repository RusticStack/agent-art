// P1.1 normal pass (style "smooth" only; the pixel style keeps every builder's own normals).
//
// Runs once on the finished mesh (after booleans, merge, CTM, overlays and displacement), so cut and
// merged results get the same shading rules as untouched parts. Steps:
//   1. weld every base vertex by position (tolerance: 0.1 mm = 0.0032 internal units at 32 per metre),
//      logically: no vertex is merged or dropped, so UVs, UV seams, skin weights, morph targets,
//      vertex colours and tangents (computed at export from these normals) all survive;
//   2. around each welded position, group the triangles into smoothing fans: two triangles sharing an
//      edge join when they have the same texture and material, neither is "flat" or hard, and their
//      angle is under the crease angle (default from the asset class; per model and per part:
//      crease:<degrees>). Bevel faces (f.soft, written by P1.2 bevels) join up to 95 degrees, so a
//      bevel always reads as a soft edge;
//   3. one normal per fan: area-and-angle weighted ("smooth"), or only the largest flat regions
//      ("face_weighted": keeps big flat faces flat next to bevels and small cut faces). In both modes a
//      bevel face never bends the normal of a flat face it borders.
// Per face: f.crease (deg), f.nm (normals mode), f.soft (bevel face), f.hard (every edge hard).
// Modes: smooth (default) | face_weighted | flat (deliberately faceted) | source (the builder's normals).
import { UNITS_PER_METRE } from './style.js';

export const NORMAL_MODES = ['smooth', 'face_weighted', 'flat', 'source'];
/** Weld tolerance in metres (0.1 mm). */
export const WELD_M = 0.0001;
const SOFT_COS = Math.cos((95 * Math.PI) / 180);
const ROUND_COS = Math.cos((89.5 * Math.PI) / 180);

/** Validate a normals mode (model or part). -> the mode, or throws with the fix. */
export function normMode(v, where = 'normals') {
  if (v === undefined || v === null) return undefined;
  if (!NORMAL_MODES.includes(v)) throw new Error(`${where} must be "smooth" (default: weighted, split at the crease angle), "face_weighted" (big flat faces stay flat next to bevels), "flat" (faceted low-poly) or "source" (each part's own normals); got ${JSON.stringify(v)}`);
  return v;
}
/** Validate a crease angle in degrees (model or part). */
export function normCrease(v, where = 'crease') {
  if (v === undefined || v === null) return undefined;
  const d = Number(v);
  if (typeof v === 'boolean' || !Number.isFinite(d) || d < 0 || d > 180) throw new Error(`${where} must be an angle 0..180 degrees (edges sharper than it stay hard; 0 = every edge hard, 180 = all smooth); got ${JSON.stringify(v)}`);
  return d;
}

/**
 * Recompute the normals of every base group of mesh in place. opts: {crease (deg, default 35), mode
 * (default "smooth"), weld (internal units)}. -> stats {mode, crease, positions, split_positions, triangles}.
 */
export function normalPass(mesh, opts = {}) {
  const crease0 = opts.crease ?? 35, mode0 = opts.mode ?? 'smooth';
  const tol = opts.weld ?? WELD_M * UNITS_PER_METRE;
  // ---- triangles
  const T = []; // {g, f, v:[a,b,c] storage, w:[..] welded, n, area, ang:[..], mode, cos, soft, hard, dom}
  const groups = [...mesh.groups.values()].filter((g) => !g.overlay && g.faces);
  const domains = new Map();
  for (const g of groups) {
    for (const f of g.faces) {
      const mode = f.nm ?? mode0;
      if (mode === 'source') continue;
      const dk = `${g.tex.key}|${f.mat ?? ''}`;
      if (!domains.has(dk)) domains.set(dk, domains.size);
      const dom = domains.get(dk);
      const cr = f.crease ?? crease0;
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const v = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
        const P = v.map((k) => [g.pos[k * 3], g.pos[k * 3 + 1], g.pos[k * 3 + 2]]);
        const e1 = sub(P[1], P[0]), e2 = sub(P[2], P[0]);
        const c = cross(e1, e2), l = Math.hypot(c[0], c[1], c[2]);
        if (!(l > 1e-12)) continue;
        const ang = [corner(P[0], P[1], P[2]), corner(P[1], P[2], P[0]), corner(P[2], P[0], P[1])];
        const bn = v.map((k) => [g.nrm[k * 3], g.nrm[k * 3 + 1], g.nrm[k * 3 + 2]]); // the builder's normals (read before any write)
        T.push({ g, f, v, P, bn, n: [c[0] / l, c[1] / l, c[2] / l], area: l / 2, ang, mode, cos: Math.cos((Math.min(180, cr) * Math.PI) / 180), explicit: f.crease !== undefined || !!opts.creaseExplicit, soft: !!f.soft, hard: !!f.hard, dom });
      }
    }
  }
  // ---- weld by position (27-cell neighbourhood: no misses across a cell border)
  const cells = new Map(), W = []; // W[id] = [x,y,z]
  const weldId = (p) => {
    const cx = Math.floor(p[0] / tol), cy = Math.floor(p[1] / tol), cz = Math.floor(p[2] / tol);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const list = cells.get(`${cx + dx},${cy + dy},${cz + dz}`);
      if (list) for (const id of list) { const q = W[id]; if (Math.abs(q[0] - p[0]) <= tol && Math.abs(q[1] - p[1]) <= tol && Math.abs(q[2] - p[2]) <= tol) return id; }
    }
    const id = W.length, key = `${cx},${cy},${cz}`;
    W.push(p);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(id);
    return id;
  };
  for (const t of T) t.w = t.P.map(weldId);
  // ---- incidence per welded position
  const inc = Array.from({ length: W.length }, () => []);
  T.forEach((t, ti) => { for (let k = 0; k < 3; k++) inc[t.w[k]].push(ti); });
  // flat regions (face_weighted): coplanar edge-connected triangles of one domain
  // flat regions: coplanar edge-connected triangles of one domain (a face however it was triangulated)
  const region = flatRegions(T);
  // edge (w, o) shared by a and b: joined when the crease allows, a bevel face is involved, or (no
  // explicit crease) the builder itself made the edge round (equal normals at both ends: cylinder sides,
  // tubes, hull, lathe, rounded outlines keep their intent whatever the class crease)
  const sameBn = (a, b, w) => { const x = a.bn[a.w.indexOf(w)], y = b.bn[b.w.indexOf(w)]; return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 2e-3; };
  const join = (a, b, w, o) => {
    if (a.dom !== b.dom || a.mode === 'flat' || b.mode === 'flat' || a.hard || b.hard) return false;
    if (a.f === b.f) return true;
    const d = dot(a.n, b.n);
    if (d >= Math.max(a.cos, b.cos) || ((a.soft || b.soft) && d >= SOFT_COS)) return true;
    return !a.explicit && !b.explicit && d > ROUND_COS && sameBn(a, b, w) && sameBn(a, b, o);
  };
  const out = new Map(); // triangle index * 3 + corner -> normal
  let split = 0;
  for (let w = 0; w < W.length; w++) {
    const L = inc[w];
    if (!L.length) continue;
    // union triangles that share an edge through w and are allowed to smooth across it
    const par = L.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const byOther = new Map();
    L.forEach((ti, li) => { const t = T[ti]; for (let k = 0; k < 3; k++) if (t.w[k] !== w) { const o = t.w[k]; if (!byOther.has(o)) byOther.set(o, []); byOther.get(o).push(li); } });
    for (const [o, list] of byOther) for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      if (join(T[L[list[x]]], T[L[list[y]]], w, o)) { const a = find(list[x]), b = find(list[y]); if (a !== b) par[a] = b; }
    }
    const fans = new Map();
    L.forEach((ti, li) => { const r = find(li); if (!fans.has(r)) fans.set(r, []); fans.get(r).push(ti); });
    if (fans.size > 1) split++;
    for (const fan of fans.values()) {
      const n = fanNormal(fan, w, T, region), hasHard = fan.some((ti) => !T[ti].soft);
      for (const ti of fan) {
        const t = T[ti];
        // a soft face turned far from the flat faces it borders (a shading-only soft edge on a wall
        // between two caps) takes the halfway normal, so it never interpolates through zero
        const nn = t.mode === 'flat' ? null : t.soft && hasHard && dot(t.n, n) < 0.5 ? unit([n[0] + t.n[0], n[1] + t.n[1], n[2] + t.n[2]]) : n;
        for (let k = 0; k < 3; k++) if (t.w[k] === w) out.set(ti * 3 + k, nn);
      }
    }
  }
  // ---- write: flat faces take their face's (area-weighted) normal; others the fan normal
  const flatN = new Map();
  for (const t of T) if (t.mode === 'flat') { const s = flatN.get(t.f) || [0, 0, 0]; flatN.set(t.f, [s[0] + t.n[0] * t.area, s[1] + t.n[1] * t.area, s[2] + t.n[2] * t.area]); }
  T.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      let n = out.get(ti * 3 + k);
      if (n === undefined) continue;
      if (n === null) n = unit(flatN.get(t.f));
      const v = t.v[k], g = t.g;
      g.nrm[v * 3] = n[0]; g.nrm[v * 3 + 1] = n[1]; g.nrm[v * 3 + 2] = n[2];
    }
  });
  return { mode: mode0, crease: crease0, positions: W.length, split_positions: split, triangles: T.length };
}

/** Normal of one smoothing fan around welded position w. */
function fanNormal(fan, w, T, region) {
  // a bevel face never bends a flat face: when the fan has non-bevel faces, only they count
  const hard = fan.filter((ti) => !T[ti].soft);
  let use = hard.length ? hard : fan;
  const fw = use.some((ti) => T[ti].mode === 'face_weighted');
  if (fw) {
    // face_weighted: only the largest flat regions (area >= half the largest) count, by corner angle
    let big = 0;
    for (const ti of use) big = Math.max(big, region.area[region.of[ti]]);
    use = use.filter((ti) => region.area[region.of[ti]] >= big * 0.5);
  }
  let s = [0, 0, 0];
  for (const ti of use) {
    // weight: the flat region's area (not the triangle's: a boolean's slivers count as the face they came from) x corner angle
    const t = T[ti], k = t.w.indexOf(w), wt = (fw ? 1 : region.area[region.of[ti]]) * t.ang[k];
    s = [s[0] + t.n[0] * wt, s[1] + t.n[1] * wt, s[2] + t.n[2] * wt];
  }
  if (Math.hypot(s[0], s[1], s[2]) < 1e-12) for (const ti of fan) { const t = T[ti]; s = [s[0] + t.n[0] * t.area, s[1] + t.n[1] * t.area, s[2] + t.n[2] * t.area]; }
  return unit(s);
}

/** Coplanar (within 0.5 deg), edge-connected triangles of one domain -> {of: tri -> region, area: region -> area}. */
function flatRegions(T) {
  const par = T.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const edges = new Map(), c = Math.cos((0.5 * Math.PI) / 180);
  T.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const a = t.w[k], b = t.w[(k + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`;
      const list = edges.get(key);
      if (list) for (const tj of list) { const u = T[tj]; if (u.dom === t.dom && dot(u.n, t.n) >= c) { const x = find(ti), y = find(tj); if (x !== y) par[x] = y; } }
      if (list) list.push(ti); else edges.set(key, [ti]);
    }
  });
  const of = T.map((_, i) => find(i)), area = new Map();
  T.forEach((t, i) => area.set(of[i], (area.get(of[i]) || 0) + t.area));
  return { of, area: Object.fromEntries(area) };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Interior angle at p between edges to q and r. */
function corner(p, q, r) {
  const a = sub(q, p), b = sub(r, p), la = Math.hypot(...a), lb = Math.hypot(...b);
  if (!(la > 0 && lb > 0)) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (la * lb))));
}
