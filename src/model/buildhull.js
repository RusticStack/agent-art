// build_hull (V3b): a volume from the same path id drawn in 2 or 3 views of a blueprint (top + side [+ front]).
//
// build_hull {blueprint, path:"<id>"|["<id>", {id, round?, chine?, blend?}, ..], mode?:"faceted"|"smooth", cuts?, ..}
//   faceted (default): the exact intersection of the path's extrusions (each view's outline pushed through its depth,
//     rims chamfered by the path's bevel): flat facets meeting on creases, and every view's silhouette is the drawing.
//   smooth: one sculpted surface whose section at each z spans the top view's width and the side view's height;
//     round 0..1 (boxy .. ellipse), chine 0..1 (where the section is widest; default from the front view), lens
//     (a crisp chine line), sections:[{z, round?, chine?}] (change them along the body); several paths are joined
//     with blend (fillet radius) into one skin; voxel / max_error / triangles control the mesh.
//   facets: the smooth skin decimated to big irregular flat-shaded facets (the faceted low-poly look): facet (m, default
//     1) sets their size, feature_angle keeps feature lines; shade:"flat"|"smooth"|"auto" + crease (deg) picks the normals.
//   cuts: path ids (or true = every op:"cut" path of the blueprint) carved through their depth; cut_blend rounds the
//     rim in smooth mode. Colours come from each path's material (materials:{shell, core, accent, glass, emissive}).
import { Mesh } from './mesh.js';
import { num } from './args.js';
import { plate } from './facet.js';
import { sculpt } from './sculpt.js';
import { robustBoolean } from '../meshbool.js';
import { loadBlueprint, findPath, loopPoints, pathDepth, bboxOf, viewPaths, VIEW_AXES, VIEW_NAMES } from './bpread.js';
import { UNITS_PER_METRE } from './style.js';
import { MATERIALS as BP_MATERIALS } from './blueprint.js';
import { hullFrame } from './hullsec.js';
import { uvFace } from './faces.js';
import { triangulate } from '../poly2d.js';
import { projectLayers } from './hulllayers.js';
import { applySkinDetail } from './skindetail.js';
import { expandStamps } from './stamps.js';
import { applyMaterial } from './surfaces.js';
import { MATERIAL_LIBRARY, libMaterial } from './matlib.js';

/** Colours of the blueprint material roles (the blueprint's own materials and the part's override them). */
export const HULL_MATERIALS = { ...Object.fromEntries(Object.entries(BP_MATERIALS).map(([k, v]) => [k, typeof v === 'string' ? v : v.color])), dark: '#1e2227', trim: '#8a9099' };
// X1: a role given as a library material ("painted_metal" or {lib, ..}) takes that material's colour (it used to be read as a canvas name)
const roleColor = (v) => { try { if (typeof v === 'string') return Object.hasOwn(MATERIAL_LIBRARY, v) ? libMaterial(v).color : v; if (v && typeof v === 'object') return v.lib !== undefined ? libMaterial(v.lib, v).color : v.color; } catch { /* an unknown library name: left as given */ } return typeof v === 'string' ? v : v && v.color; };
const matsOf = (a, bp) => ({ ...HULL_MATERIALS, ...Object.fromEntries(Object.entries((bp && bp.materials) || {}).map(([k, v]) => [k, roleColor(v)])), ...(a.materials || {}) });
const MODES = ['faceted', 'smooth', 'facets'];
/** X1: a role that glows: "emissive", or a blueprint material {color, emissive} (the part's materials override). -> "kit_glow_<hex>" | null */
function glowRef(role, mats, bp) {
  if (typeof role !== 'string') return null;
  const raw = bp && bp.materials && bp.materials[role];
  let def = raw;
  try { def = typeof raw === 'string' && Object.hasOwn(MATERIAL_LIBRARY, raw) ? libMaterial(raw) : raw && typeof raw === 'object' && raw.lib !== undefined ? libMaterial(raw.lib, raw) : raw; } catch { /* unknown library name */ }
  const glows = role === 'emissive' || (def && typeof def === 'object' && def.emissive);
  return glows && typeof mats[role] === 'string' && /^#[0-9a-f]{6}$/i.test(mats[role]) ? `kit_glow_${mats[role].slice(1)}` : null;
}

/** With no options build_hull builds a small default: a 2 m wedge drawn in the top and side views. */
const DEFAULT_BP = { units: 'm', views: { top: { paths: [{ id: 'hull', pts: [[-1, -0.4], [1, -0.15], [1, 0.15], [-1, 0.4]] }] }, side: { paths: [{ id: 'hull', pts: [[-1, 0], [1, 0], [1, 0.25], [-1, 0.6]] }] } } };
function pathList(a) {
  const raw = a.path ?? a.paths ?? (a.blueprint === undefined ? 'hull' : undefined);
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  if (!list.length) throw new Error('build_hull needs path: "<blueprint path id>" (a path drawn with the same id in the top and side views, optionally the front view), or a list of ids');
  return list.map((x, i) => {
    if (typeof x === 'string') return { id: x };
    if (x && typeof x === 'object' && typeof x.id === 'string') return x;
    throw new Error(`build_hull path[${i}] must be an id string or {id, round?, chine?, blend?}`);
  });
}
/** Texture of a path: part colour > materials[path.material] > the default palette > shell. */
function texOf(a, ctx, p) { return ctx.tex(refOf(a, p)); }
function refOf(a, p) {
  if (a.texture !== undefined || a.color !== undefined) return a.texture ?? a.color;
  const mats = matsOf(a, a._bp), m = p && p.material;
  if (m !== 'emissive') { const g = glowRef(m, mats, a._bp); if (g) return g; }
  return mats[m] ??(typeof m === 'string' && /^#|^kit_/.test(m) ? m : mats.shell);
}
function cutIds(a, bp) {
  if (a.cuts === undefined || a.cuts === null || a.cuts === false) return [];
  if (a.cuts === true) { const s = new Set(); for (const v of VIEW_NAMES) for (const p of viewPaths(bp, v)) if (p && p.op === 'cut' && p.id) s.add(p.id); return [...s]; }
  if (!Array.isArray(a.cuts) || a.cuts.some((x) => typeof x !== 'string')) throw new Error('build_hull cuts must be true (every op:"cut" path) or a list of path ids');
  return a.cuts;
}

/** The extrusion of one view's path through its depth (internal units), a closed slab with chamfered rims. */
function extrusion(p, view, depth, ctx, tex, k) {
  const ax = VIEW_AXES[view];
  const P = loopPoints(p.pts, `${view} ${p.id}`);
  const mid = (depth[0] + depth[1]) / 2, t = depth[1] - depth[0];
  const to3 = ([u, v]) => { const q = [0, 0, 0]; q[ax.u] = u * k; q[ax.v] = v * k; q[ax.d] = mid * k; return q; };
  const toward = [0, 0, 0]; toward[ax.d] = 1;
  const bev = Math.max(0, Number(p.bevel ?? 0)) * k;
  const holes = (Array.isArray(p.holes) ? p.holes : []).map((h, i) => loopPoints(h, `${view} ${p.id} holes[${i}]`).map(to3));
  return plate({ points: P.map(to3), t: t * k, grow: 'center', toward, ...(bev > 0 ? { chamfer: { w: bev, h: bev } } : {}), holes, color: tex, hard: true }, ctx);
}

function hullBody(a0, ctx) {
  const bp = loadBlueprint(a0.blueprint ?? DEFAULT_BP, null, ctx.getModel), a = { ...a0, _bp: bp };
  const ids0 = pathList(a);
  const mode = a.mode ?? (bp.sections && ids0.some((h) => bp.sections[h.id]) ? 'smooth' : 'faceted');
  if (!MODES.includes(mode)) throw new Error(`build_hull mode must be "faceted" (the exact intersection of the views: flat facets, creases) or "smooth" (one sculpted skin; round, chine, lens) or "facets" (the sculpted skin cut into big flat facets of about facet:1 m); got ${JSON.stringify(mode)}`);
  const ids = ids0, k = UNITS_PER_METRE;
  // facets: the sculpted skin (smooth mode, blends and sections) decimated to big flat-shaded facets of about facet m
  const facet = a.facet !== undefined && a.facet !== null && a.facet !== false ? num(a.facet, 0, 'facet') : mode === 'facets' ? k : 0;
  const cuts = cutIds(a, bp);
  const blended = ids.some((h, i) => i > 0 && Number(h.blend ?? a.blend ?? 0) > 0) || Number(a.cut_blend ?? 0) > 0;
  if (mode === 'smooth' && !blended && !facet && a.shade === undefined) {
    // section loft per hull: exact outlines, sections between, crease lines hard, the rest smooth
    let mesh = new Mesh();
    const notes = [];
    for (const h of ids) {
      const p = findPath(bp, 'top', h.id) || findPath(bp, 'side', h.id);
      const r = loftHull(bp, h.id, { round: h.round ?? a.round, samples: a.samples, around: a.around, section: a.section }, ctx, texOf(a, ctx, p), k);
      mesh.add(r.mesh); notes.push(`${h.id}: ${r.rings} stations x ${r.around} around, ${r.creases} crease lines; ${r.notes.join('; ')}`);
    }
    mesh = cutAll(mesh, cuts, bp, a, ctx, ids, k);
    mesh.notes = [`build_hull smooth: ${notes.join(' | ')}${cuts.length ? `; cuts ${cuts.join(', ')}` : ''}`];
    return mesh;
  }
  if (mode === 'smooth' || mode === 'facets') {
    const shapes = ids.flatMap((h, i) => {
      const p = findPath(bp, 'top', h.id) || findPath(bp, 'side', h.id);
      if ((h.form ?? (i === 0 ? a.form : undefined)) === 'views') {
        // V3d: one compound shape, so any path (not only the first) can be a views mass and blend into the others
        const crown = Number(h.crown ?? a.crown ?? 0);
        if (!(crown >= 0 && crown <= 1)) throw new Error(`build_hull path "${h.id}": crown must be 0..1 (0 = the plain visual hull; 0.3-1 = curved across the view: boxy .. round sections, or the blueprint sections / front outline)`);
        return { ...viewsForm(bp, h.id, num(h.soften ?? a.soften, 0, 'soften'), texOf(a, ctx, p), k, crown > 0 ? { kind: 'hull', path: h.id, blueprint: bp, round: crown, chine: h.chine ?? a.chine, lens: h.lens ?? a.lens, sections: h.sections, samples: a.samples } : null), blend: i === 0 ? 0 : h.blend ?? a.blend ?? 0 };
      }
      return { kind: 'hull', path: h.id, blueprint: bp, round: h.round ?? a.round, chine: h.chine ?? a.chine, lens: h.lens ?? a.lens, sections: h.sections ?? (i === 0 ? a.sections : undefined), samples: a.samples, blend: i === 0 ? 0 : h.blend ?? a.blend ?? 0, _tex: texOf(a, ctx, p) };
    });
    for (const id of cuts) for (const v of VIEW_NAMES) {
      const p = findPath(bp, v, id);
      if (!p) continue;
      const d = pathDepth(p);
      shapes.push({ kind: 'prism', plane: v, pts: loopPoints(p.pts, `${v} ${id}`).map(([u, w]) => [u * k, w * k]), ...(p.holes ? { holes: p.holes.map((hh) => loopPoints(hh).map(([u, w]) => [u * k, w * k])) } : {}), depth: d ? d.map((x) => x * k) : null, op: 'cut', blend: num(a.cut_blend, 0, 'cut_blend'), ...(p.material ? { _tex: texOf(a, ctx, p) } : {}) });
    }
    const m = sculpt({ shapes, voxel: a.voxel, max_error: a.max_error, triangles: a.triangles, feature_angle: a.feature_angle, crease: a.crease, ...(a.relax !== undefined ? { relax: a.relax } : {}), color: a.color, texture: a.texture, ...(facet ? { facet } : {}), ...(a.shade !== undefined ? { shade: a.shade } : {}) }, ctx);
    // FM1: a path's own round is read by build_layers only; say so instead of ignoring it silently
    const pr = ids.filter((h) => VIEW_NAMES.some((v) => { const p = findPath(bp, v, h.id); return p && p.round !== undefined && p.round !== 0; }) && h.round === undefined && a.round === undefined).map((h) => h.id);
    m.notes = [`build_hull ${facet ? 'facets' : 'smooth'}: ${ids.map((h) => h.id).join(', ')}${cuts.length ? `, cuts ${cuts.join(', ')}` : ''}`, ...(pr.length ? [`path round on ${pr.join(', ')} is not used by build_hull (build_layers reads it): set round on the part or path:[{id, round}]`] : []), ...(m.notes || [])];
    return m;
  }
  // faceted: intersection of each path's extrusions, then the cuts
  const out = new Mesh();
  const notes = [];
  for (const h of ids) {
    const vs = VIEW_NAMES.map((v) => [v, findPath(bp, v, h.id)]).filter(([, p]) => p);
    if (vs.length < 2) throw new Error(`blueprint path "${h.id}" is drawn in ${vs.map(([v]) => v).join(', ') || 'no view'}; build_hull needs it in at least two views (top + side, optionally front)`);
    // the full extent of every axis from the views that see it (for paths without a depth)
    const ext = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
    for (const [v, p] of vs) {
      const ax = VIEW_AXES[v], b = bboxOf(loopPoints(p.pts, `${v} ${h.id}`));
      ext[ax.u] = [Math.min(ext[ax.u][0], b[0]), Math.max(ext[ax.u][1], b[2])];
      ext[ax.v] = [Math.min(ext[ax.v][0], b[1]), Math.max(ext[ax.v][1], b[3])];
    }
    let acc = null;
    const tex = refOf(a, vs[0][1]);
    for (const [v, p] of vs) {
      const ax = VIEW_AXES[v];
      const pad = 0.05 * (ext[ax.d][1] - ext[ax.d][0] || 1);
      const depth = pathDepth(p) ?? (Number.isFinite(ext[ax.d][0]) ? [ext[ax.d][0] - pad, ext[ax.d][1] + pad] : null);
      if (!depth) throw new Error(`blueprint path "${h.id}" in the ${v} view needs depth: [d0, d1] (no other view gives its ${'xyz'[ax.d]} extent)`);
      const e = extrusion(p, v, depth, ctx, tex, k);
      acc = acc ? robustBoolean('intersect', acc, e).mesh : e;
    }
    out.add(acc);
    notes.push(`${h.id}: ${vs.map(([v]) => v).join(' x ')}`);
  }
  const mesh = cutAll(out, cuts, bp, a, ctx, ids, k);
  for (const { f } of mesh.faces) f.hard = true;
  mesh.notes = [`build_hull faceted: ${notes.join('; ')}${cuts.length ? `; cuts ${cuts.join(', ')}` : ''}`];
  return mesh;
}

/**
 * form "views": the mass is the intersection of its outlines pushed through the other views' extents (the visual hull of
 * the drawing: every silhouette exact, also for a mass with pods, arms or a fin in one outline), as sculpt prisms so the
 * skin can blend, be cut and be reduced to facets; soften (internal units) rounds the edges where two views meet.
 */
function viewsForm(bp, id, soften, tex, k, crownHull = null) {
  const vs = VIEW_NAMES.map((v) => [v, findPath(bp, v, id)]).filter(([, p]) => p);
  if (vs.length < 2) throw new Error(`blueprint path "${id}" is drawn in ${vs.map(([v]) => v).join(', ') || 'no view'}; form "views" needs it in at least two views`);
  const ext = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
  for (const [v, p] of vs) {
    const ax = VIEW_AXES[v], b = bboxOf(loopPoints(p.pts, `${v} ${id}`));
    ext[ax.u] = [Math.min(ext[ax.u][0], b[0]), Math.max(ext[ax.u][1], b[2])];
    ext[ax.v] = [Math.min(ext[ax.v][0], b[1]), Math.max(ext[ax.v][1], b[3])];
  }
  const prisms = vs.map(([v, p]) => {
    const ax = VIEW_AXES[v], e = ext[ax.d], pad = 0.02 * (e[1] - e[0] || 1);
    const depth = Number.isFinite(e[0]) ? [(e[0] - pad) * k, (e[1] + pad) * k] : null;
    return { plane: v, pts: loopPoints(p.pts, `${v} ${id}`).map(([u, w]) => [u * k, w * k]), ...(p.holes ? { holes: p.holes.map((hh) => loopPoints(hh).map(([u, w]) => [u * k, w * k])) } : {}), depth };
  });
  return { kind: 'views', prisms, soften, ...(crownHull ? { crown_hull: crownHull } : {}), op: 'add', _tex: tex };
}

/** Subtract each cut path's extrusion (through its depth, or through the whole hull). */
function cutAll(mesh, cuts, bp, a, ctx, ids, k) {
  for (const id of cuts) for (const v of VIEW_NAMES) {
    const p = findPath(bp, v, id);
    if (!p) continue;
    const bb = mesh.bounds(), ax = VIEW_AXES[v];
    const depth = pathDepth(p) ?? [bb.min[ax.d] / k - 1, bb.max[ax.d] / k + 1];
    mesh = robustBoolean('subtract', mesh, extrusion(p, v, depth, ctx, p.material ? refOf(a, p) : refOf(a, findPath(bp, 'side', ids[0].id)), k)).mesh;
  }
  return mesh;
}

/**
 * Section loft of one hull (internal units): rings at the frame's stations, the section curve scaled into the box
 * of the top / side outlines; corner normals from the surface (custom normals), split at crease points.
 */
export function loftHull(bp, id, o, ctx, tex, k = UNITS_PER_METRE) {
  const fr = hullFrame(bp, id, o);
  const rings = fr.zs.map((z) => {
    const b = fr.box(z), c = fr.curve(z), cx = (b.xl + b.xr) / 2, hx = (b.xr - b.xl) / 2, cy = (b.yb + b.yt) / 2, hy = (b.yt - b.yb) / 2;
    return { P: c.pts.map(([u, v]) => [(cx + u * hx) * k, (cy + v * hy) * k, z * k]), C: c.crease, size: Math.max(hx, hy) };
  });
  const R = rings.length, M = fr.M;
  const sub3 = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const crs = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const nrm = (v) => { const l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : null; };
  // normal at ring r, column i, with the around tangent from side: 0 = both neighbours, -1 = previous, +1 = next
  const N = (r, i, side) => {
    for (const rr of [r, r + 1, r - 1, r + 2, r - 2]) {
      if (rr < 0 || rr >= R || rings[rr].size < 1e-6) continue;
      const P = rings[rr].P, prev = P[(i + M - 1) % M], next = P[(i + 1) % M], here = P[i];
      const ta = side < 0 ? sub3(here, prev) : side > 0 ? sub3(next, here) : sub3(next, prev);
      const a = rings[Math.max(0, rr - 1)].P[i], b = rings[Math.min(R - 1, rr + 1)].P[i];
      const n = nrm(crs(ta, sub3(b, a)));
      if (n) return n;
    }
    return [0, 1, 0];
  };
  const m = new Mesh();
  let creases = 0;
  for (let r = 0; r + 1 < R; r++) for (let i = 0; i < M; i++) {
    const j = (i + 1) % M;
    const A = rings[r].P[i], B = rings[r].P[j], Cc = rings[r + 1].P[j], D = rings[r + 1].P[i];
    const ci = rings[r].C[i] && rings[r + 1].C[i], cj = rings[r].C[j] && rings[r + 1].C[j];
    const nA = N(r, i, ci ? 1 : 0), nD = N(r + 1, i, ci ? 1 : 0), nB = N(r, j, cj ? -1 : 0), nC = N(r + 1, j, cj ? -1 : 0);
    const nom = nrm([0, 1, 2].map((q) => nA[q] + nB[q] + nC[q] + nD[q])) || [0, 1, 0];
    const Q = [A, B, Cc, D], NN = [nA, nB, nC, nD];
    const f = m.face(tex, Q, NN, uvFace(Q, nom, tex, true), nom, 1);
    f.nm = 'source';
  }
  for (let i = 0; i < M; i++) if (rings.every((g) => g.C[i])) creases++;
  // end caps where the outline ends in a face (not a point)
  for (const [r, dir] of [[0, -1], [R - 1, 1]]) {
    if (rings[r].size * k < 1e-3) continue;
    const P = rings[r].P, tris = triangulate(P.map((p) => [p[0], p[1]]));
    if (!tris.length) continue;
    const f = m.polygon(tex, P, [0, 0, dir], uvFace(P, [0, 0, dir], tex, true), tris, 1);
    f.hard = true;
  }
  return { mesh: m, rings: R, around: M, creases, notes: fr.notes };
}
const LAYER_ROLE = { cut: 'dark', rim: 'trim', line: 'dark', floor: 'dark', wall: 'dark', interior: 'dark', groove: 'dark', slat: 'trim', frame: 'trim', glass: 'glass' };
// V3d: roles whose colour is fixed by the role (the path's material colours its floor, plate or groove only)
const ROLE_FIXED = new Set(['rim', 'wall', 'interior', 'frame', 'glass']);
/** build_hull: the hull body, then (layers) the other paths of the views projected onto it. */
export function build_hull(a, ctx) {
  let m = hullBody(a, ctx);
  // X1: a drawn hull path's own round (a build_layers plate option) does not shape the hull: say so and name the option that does
  {
    const bp0 = loadBlueprint(a.blueprint ?? DEFAULT_BP, null, ctx.getModel), list = pathList(a);
    const odd = list.filter((h) => h.round === undefined && a.round === undefined && VIEW_NAMES.some((v) => { const p = findPath(bp0, v, h.id); return p && p.round !== undefined; })).map((h) => h.id);
    if (odd.length) m.notes = [...(m.notes || []), `round on the drawn path${odd.length > 1 ? 's' : ''} ${odd.join(', ')} is a build_layers plate option and does not shape a hull${(a.mode ?? '') === 'faceted' || a.mode === undefined ? '' : ` in a ${a.mode} build`}; round the hull with the part's round:0..1 (or path:[{id:"${odd[0]}", round:0.6}]) in smooth / facets mode`];
  }
  if (a.layers === undefined || a.layers === false || a.layers === null) return m;
  const bp = expandStamps(loadBlueprint(a.blueprint ?? DEFAULT_BP, null, ctx.getModel)).bp, L = a.layers === true ? {} : a.layers;
  if (typeof L !== 'object') throw new Error('build_hull layers must be true or {views?:["top","side","front"], paths?:[ids], step?:0.25, t?:0.03, lift?:0.006, detail?:false}');
  const mine = new Set(pathList(a).map((h) => h.id)), cuts = new Set(cutIds(a, bp));
  const hullIds = new Set(viewPaths(bp, 'top').filter((p) => p && findPath(bp, 'side', p.id)).map((p) => p.id));
  const only = Array.isArray(L.paths) ? new Set(L.paths) : null;
  const mats = matsOf(a, bp);
  const texCache = new Map();
  const tex = (p, role) => {
    let ref;
    const own = role === 'slat' ? (p.slats && p.slats.material) : role === 'frame' ? (p.glaze && p.glaze.frame_material) : p.material;
    if (own !== undefined && !ROLE_FIXED.has(role)) ref = mats[own] ?? own;
    else ref = mats[LAYER_ROLE[role]] ?? mats.shell;
    if (own === 'emissive' && !ROLE_FIXED.has(role)) ref = `kit_glow_${String(mats.emissive).replace('#', '')}`;
    else if (own !== undefined && !ROLE_FIXED.has(role)) ref = glowRef(own, mats, bp) ?? ref; // X1: a blueprint role with emissive glows
    if (!texCache.has(ref)) texCache.set(ref, ctx.tex(ref));
    return texCache.get(ref);
  };
  const views = Array.isArray(L.views) ? L.views : VIEW_NAMES;
  const detail = L.detail !== false, glass = new Mesh(), extra = [];
  const notes = [];
  let placed = 0, tried = 0, missed = [], decals = 0;
  for (const v of views) {
    const cand = viewPaths(bp, v).filter((p) => p && !hullIds.has(p.id) && !mine.has(p.id) && !cuts.has(p.id) && (!only || only.has(p.id)) && (p.on === undefined || mine.has(p.on)));
    // X1: decals stay decals (linework builds them as crisp decal quads); a layer plate would hide the decal's text
    decals += cand.filter((p) => p.op === 'decal').length;
    const paths = cand.filter((p) => p.op !== 'decal').sort((x, y) => (Number(x.layer ?? 0) - Number(y.layer ?? 0)));
    if (!paths.length) continue;
    // later layers stand on the earlier ones: each layer projects onto the hull plus what is placed so far
    const byLayer = new Map();
    for (const p of paths) { const k = Number(p.layer ?? 0); if (!byLayer.has(k)) byLayer.set(k, []); byLayer.get(k).push(p); }
    for (const [, list] of [...byLayer.entries()].sort((x, y) => x[0] - y[0])) {
      let rest = list;
      if (detail) {
        // V3d: cuts sunk into the skin (recess, vent, glazing, groove) and plates with thickness and bevels
        const keep = m.notes;
        const r = applySkinDetail(m, v, list, { k: UNITS_PER_METRE, t: L.t, step: L.step, tex, depthOf: pathDepth });
        m = r.mesh; m.notes = keep; glass.add(r.glass);
        placed += r.placed; missed = missed.concat(r.missed);
        if (r.note) extra.push(r.note);
        rest = list.filter((p) => !r.handled.has(p.id));
      }
      if (!rest.length) continue;
      const r = projectLayers(m, v, rest, { k: UNITS_PER_METRE, t: L.t, lift: L.lift, step: L.step, tex });
      m.add(r.mesh);
      placed += r.placed; missed = missed.concat(r.missed);
    }
    tried += paths.length; notes.push(`${v} ${paths.length}`);
  }
  // T2 (H7): the glazing panes get their own transparent glass material (a group of their own in the same part)
  m.add(glass.triangles ? applyMaterial(glass, { glass: true, opacity: Number(L.glass_opacity ?? 0.35) }, ctx) : glass);
  m.notes = [...(m.notes || []), `layers: ${placed} of ${tried} paths placed (tried per view: ${notes.join(', ') || 'none'})${missed.length ? `; ${missed.length} not placed: ${missed.slice(0, 4).join('; ')}` : ''}${extra.length ? `; ${extra.join('; ')}` : ''}${decals ? `; ${decals} decal path${decals > 1 ? 's' : ''} left as decals (build them with the linework action)` : ''}`];
  return m;
}