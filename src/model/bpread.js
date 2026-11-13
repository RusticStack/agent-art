// Reading a blueprint (the shared design-sheet format, docs: art_help {topic:"3d", section:"blueprints"}):
// {units:"m", views:{side|top|front:{paths:[{id, pts, holes?, op?, depth?, bevel?, round?, material?, group?, layer?}]}}}.
// Axes: side view plane = (z, y), depth along x; top = (z, x), depth along y; front = (x, y), depth along z.
// A blueprint is given inline (an object) or as a path to a .json file. This module only reads and samples paths;
// creating, validating and rendering blueprints is the blueprint op's job.
import fs from 'node:fs';
import path from 'node:path';
import { foldBack } from './backview.js';

export const VIEW_AXES = { side: { u: 2, v: 1, d: 0, names: ['z', 'y'] }, top: { u: 2, v: 0, d: 1, names: ['z', 'x'] }, front: { u: 0, v: 1, d: 2, names: ['x', 'y'] } };
export const VIEW_NAMES = Object.keys(VIEW_AXES);

const cache = new Map();
/** Resolve a blueprint reference: an object, a .json file path (read again when it changes), or {blueprint}. */
export function loadBlueprint(ref, baseDir = null, byName = null) {
  if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
    const bp = ref.views || ref.plan || ref.rooms || ref.buildings || ref.sheet || ref.form ? ref : ref.blueprint && (ref.blueprint.views || ref.blueprint.plan) ? ref.blueprint : null; // P1: a place blueprint may have only a plan (T1: or only rooms / buildings)
    if (!bp) throw new Error('blueprint must be {units:"m", views:{side:{paths:[..]}, top:{..}, front:{..}}} (or a path to such a .json file)');
    return foldBack(bp).bp; // K3 (C8): back-view paths read as front-view paths (same object when there is none)
  }
  if (typeof ref !== 'string' || !ref) throw new Error('blueprint is missing: give the blueprint object, or the path of its .json file');
  const file = path.isAbsolute(ref) || !baseDir ? path.resolve(ref) : path.resolve(baseDir, ref);
  let st;
  try { st = fs.statSync(file); } catch {
    // not a file: the name of a model that stores a blueprint (the blueprint action)
    if (byName && /^[\w.-]+$/.test(ref)) { let d = null; try { d = byName(ref); } catch { d = null; } if (d && d.blueprint) return loadBlueprint(d.blueprint); }
    throw new Error(`blueprint not found: ${ref} is neither a .json file nor a model with a stored blueprint (give the blueprint object, an absolute path to its .json, or the name of the model the blueprint action stored it on; inside that model build_hull needs no blueprint at all)`);
  }
  const hit = cache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.bp;
  let bp;
  try { bp = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`blueprint file ${file} is not valid JSON: ${e.message}`); }
  bp = loadBlueprint(bp);
  cache.set(file, { mtime: st.mtimeMs, size: st.size, bp });
  return bp;
}

/** A path's points as a flat [[u,v],..] loop: arcs {c:[u,v], r, a0, a1 (degrees), n?} expand into n points. */
export function loopPoints(pts, what = 'pts', min = 3) {
  if (!Array.isArray(pts) || pts.length < 1) throw new Error(`${what} must be a list of [u,v] points (or arcs {c, r, a0, a1, n})`);
  const out = [];
  for (const p of pts) {
    if (Array.isArray(p)) {
      if (p.length < 2 || !Number.isFinite(Number(p[0])) || !Number.isFinite(Number(p[1]))) throw new Error(`${what}: every point must be [u, v] in metres`);
      out.push([Number(p[0]), Number(p[1])]);
    } else if (p && typeof p === 'object' && Array.isArray(p.c)) {
      const n = Math.max(1, Math.round(Number(p.n ?? 8))), r = Number(p.r), a0 = Number(p.a0 ?? 0), a1 = Number(p.a1 ?? 360);
      if (!(r > 0)) throw new Error(`${what}: an arc needs r > 0`);
      for (let k = 0; k <= n; k++) { const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180; out.push([Number(p.c[0]) + r * Math.cos(a), Number(p.c[1]) + r * Math.sin(a)]); }
    } else throw new Error(`${what}: unknown point ${JSON.stringify(p)} (use [u,v] or {c:[u,v], r, a0, a1, n})`);
  }
  // drop a closing duplicate and consecutive duplicates
  const clean = out.filter((p, i) => { const q = out[(i + out.length - 1) % out.length]; return i === 0 ? out.length < 2 || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-9 : Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; });
  if (clean.length < min) throw new Error(min < 3 ? `${what}: a line needs 2 or more distinct points` : `${what}: a closed path needs 3 or more distinct points`);
  return clean;
}

/** The paths of one view (empty list when the view is missing). */
export function viewPaths(bp, view) {
  if (!VIEW_AXES[view]) throw new Error(`view must be ${VIEW_NAMES.join(', ')}; got ${JSON.stringify(view)}`);
  const v = bp.views && bp.views[view];
  if (!v) return [];
  if (!Array.isArray(v.paths)) throw new Error(`blueprint views.${view}.paths must be a list of paths`);
  return v.paths;
}
/** The path with this id in a view, or null. */
export function findPath(bp, view, id) {
  return viewPaths(bp, view).find((p) => p && p.id === id) || null;
}
/** Depth of a path: [d0, d1] metres, a number w = [-w/2, w/2], or null when not given. */
export function pathDepth(p) {
  if (p.depth === undefined || p.depth === null) return null;
  if (Array.isArray(p.depth)) { const [a, b] = p.depth.map(Number); if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`path ${p.id}: depth must be [d0, d1] or one number`); return [Math.min(a, b), Math.max(a, b)]; }
  const w = Number(p.depth);
  if (!Number.isFinite(w)) throw new Error(`path ${p.id}: depth must be [d0, d1] or one number`);
  return [-Math.abs(w) / 2, Math.abs(w) / 2];
}

/** Even-odd point in polygon. */
export function inPoly(P, x, y) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  return c;
}
/** Signed distance to a closed polygon (negative inside; holes subtract). */
export function polyDist(P, x, y, holes) {
  // V3d (build time): the loops are packed once per polygon array (edge start, direction, 1 / length^2, loop index)
  // and the distance and the even-odd inside tests run in one pass over flat numbers; the field of a sculpt calls
  // this millions of times
  const hk = holes && holes.length ? holes : null;
  let c = POLY_PACK.get(P);
  if (!c || c.holes !== hk) { c = packPoly(P, hk); POLY_PACK.set(P, c); }
  const E = c.E, n = c.n;
  let d2 = Infinity, par = 0;
  for (let q = 0; q < n; q++) {
    const o = q * 6, ax = E[o], ay = E[o + 1], ex = E[o + 2], ey = E[o + 3];
    const dx = x - ax, dy = y - ay;
    let t = (dx * ex + dy * ey) * E[o + 4];
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = dx - ex * t, py = dy - ey * t, s = px * px + py * py;
    if (s < d2) d2 = s;
    // even-odd crossing of the ray to +u, per loop (bit = loop index): the same test as inPoly
    const by = ay + ey;
    if ((by > y) !== (ay > y) && x < (ex * (y - by)) / (ay - by) * -1 + ax + ex) par ^= E[o + 5];
  }
  const d = Math.sqrt(d2);
  // inside = in the outline (bit 1) and in no hole (other bits)
  return (par & 1) && !(par & ~1) ? -d : d;
}
const POLY_PACK = new WeakMap();
function packPoly(P, holes) {
  const loops = holes ? [P, ...holes] : [P];
  let n = 0;
  for (const L of loops) n += L.length;
  const E = new Float64Array(n * 6);
  let q = 0;
  loops.forEach((L, li) => {
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const ax = L[j][0], ay = L[j][1], ex = L[i][0] - ax, ey = L[i][1] - ay;
      E.set([ax, ay, ex, ey, 1 / (ex * ex + ey * ey || 1e-12), li < 30 ? 2 ** li : 0], q * 6);
      q++;
    }
  });
  return { E, n, holes };
}
/** The interval [lo, hi] of v where a vertical line u = const crosses the loop (null when it misses). */
export function spanAt(P, u) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[j], b = P[i];
    if ((a[0] - u) * (b[0] - u) > 0) continue;
    if (Math.abs(b[0] - a[0]) < 1e-12) { lo = Math.min(lo, a[1], b[1]); hi = Math.max(hi, a[1], b[1]); continue; }
    const v = a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  return lo <= hi ? [lo, hi] : null;
}
export function bboxOf(P) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [u, v] of P) { b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v); }
  return b;
}
