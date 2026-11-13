// X7 item 1: the hull skin detail (V3d skindetail: recesses, vents with slats, framed glazing, bevelled plates with
// gaps and steps, grooves) aimed at a form face by id (a faceted face too: "<id>" or "<id>.<n>"), at a region drawn in
// a view (side / top / front, metres), or at a region drawn on a reference through a fitted camera (pixels, resolved to
// a plane by the form action). The mass mesh is turned into the face's own frame (u right, v up, the face looking +z),
// the skin detail is built there exactly as on a hull skin, and the result is turned back.
//   detail:[{skin:"<face id>" | {view, pts} | {cam, pts}, op?:"cut"|"add"|"groove", pts?:[[u,v],..] (face frame,
//     metres, centred on the face; default: the face outline inset by inset m), inset?, up?, mirror?, frame?:w m (a
//     raised ring round a cut), + every hull path option: sink, chamfer, slats, glaze, gap, t, bevel, lift, steps,
//     holes, w, profile, open, material, shade}]
import { Mesh } from './mesh.js';
import { applySkinDetail } from './skindetail.js';
import { insetLoop2 } from './layers.js';
import { area2 } from '../poly2d.js';
import { decalBasis } from './bpdecal.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const newell = (Q) => { const n = [0, 0, 0]; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } return n; };
const AX = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
export const SKIN_HELP = 'detail:[{skin:"<face id>" | {view:"side"|"top"|"front", pts:[[u,v],..] metres, from?:"+"|"-"} | {cam:"<camera>", pts:[[px,py],..]}, op?:"cut"|"add"|"groove", pts?, inset?, sink?, chamfer?, slats?:{n, w?, dir?:"u"|"v"}, glaze?, frame?, gap?, t?, bevel?, steps?, w?, profile?, open?, material?}]';

/** Turn a mesh into a frame (c origin, r / u / n axes, internal units) or back (inv). Reflected frames flip the winding. */
function xform(mesh, F, inv) {
  const { c, r, u, n } = F;
  const flip = dot(cross(r, u), n) < 0;
  const fp = inv ? (p) => add(c, add(add(mul(r, p[0]), mul(u, p[1])), mul(n, p[2]))) : (p) => { const s = sub(p, c); return [dot(s, r), dot(s, u), dot(s, n)]; };
  const fn = inv ? (q) => add(add(mul(r, q[0]), mul(u, q[1])), mul(n, q[2])) : (q) => [dot(q, r), dot(q, u), dot(q, n)];
  mesh.map(fp, fn);
  if (flip) for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) { const t = g.idx[i + 1]; g.idx[i + 1] = g.idx[i + 2]; g.idx[i + 2] = t; }
  return mesh;
}
const reflectX = (v) => [-v[0], v[1], v[2]];

/**
 * The frame of a skin target (metres): {c, r, u, n, outline (face loop in frame coords, or null), rise, mirrored}.
 * L = the faces the id names (polysById), P = the built points.
 */
export function skinFrame(m, built, d, L, where) {
  const s = d.skin;
  if (typeof s === 'string') {
    const f = L.length === 1 && !(L[0].of !== undefined && L[0].of === s) ? L[0] : { ids: L[0].ofIds ?? L[0].ids };
    const Q = f.ids.map((id) => built.P.get(id));
    let n = unit(newell(Q));
    if (f !== L[0] || L.length > 1) { const g = L.reduce((acc, p) => add(acc, newell(p.ids.map((id) => built.P.get(id)))), [0, 0, 0]); if (dot(g, n) < 0) n = mul(n, -1); }
    const c0 = mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length), B = decalBasis(n, d.up);
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const q of Q) { const v = sub(q, c0), x = dot(v, B.r), y = dot(v, B.u); lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)]; }
    const c = add(add(c0, mul(B.r, (lo[0] + hi[0]) / 2)), mul(B.u, (lo[1] + hi[1]) / 2));
    let rise = 0;
    for (const p of L) for (const id of p.ids) rise = Math.max(rise, dot(sub(built.P.get(id), c), n));
    const outline = Q.map((q) => { const v = sub(q, c); return [dot(v, B.r), dot(v, B.u)]; });
    return { c, r: B.r, u: B.u, n, outline, rise, size: [hi[0] - lo[0], hi[1] - lo[1]] };
  }
  if (!s || typeof s !== 'object') throw new Error(`${where}: skin must be "<face id>", {view, pts} or {cam, pts}`);
  if (s.plane) {   // resolved from a camera drawing by the form action
    const { at, n, r } = s.plane;
    if (![at, n, r].every((v) => Array.isArray(v) && v.length === 3 && v.every(fin))) throw new Error(`${where}: skin.plane must be {at, n, r} (the form action fills it from cam + pts)`);
    const nn = unit(n), rr = unit(r);
    return { c: at, r: rr, u: cross(nn, rr), n: nn, outline: null, rise: 0, size: s.size ?? null };
  }
  if (s.cam !== undefined) throw new Error(`${where}: skin:{cam, pts} is resolved by the form action (art_model form {name, patch}); this build has no camera`);
  const ax = AX[s.view];
  if (!ax) throw new Error(`${where}: skin:{view:"side"|"top"|"front", pts:[[u,v],..]} (u, v metres as in the blueprint)`);
  const sg = s.from === '-' ? -1 : 1, r = [0, 0, 0], u = [0, 0, 0], n = [0, 0, 0];
  r[ax.u] = 1; u[ax.v] = 1; n[ax.d] = sg;
  // the region's own top: the highest point of the mass along the view, so the rays start above it
  let top = -Infinity;
  for (const p of m.polys) for (const id of p.ids) top = Math.max(top, built.P.get(id)[ax.d] * sg);
  return { c: [0, 0, 0], r, u, n, outline: null, rise: top, size: null };
}

/** Pick the points of a skin target in its frame (metres). */
function outlineOf(d, F, where) {
  const pts = d.pts ?? (d.skin && typeof d.skin === 'object' ? d.skin.uv ?? d.skin.pts : undefined);
  if (pts !== undefined) {
    if (!Array.isArray(pts) || pts.length < 2 || !pts.every((q) => Array.isArray(q) && q.length === 2 && q.every((x) => fin(Number(x))))) throw new Error(`${where}: pts must be [[u,v],..] metres in the face's frame (u right, v up, 0,0 = the face centre)`);
    return pts.map((q) => q.map(Number));
  }
  if (!F.outline) throw new Error(`${where}: give pts:[[u,v],..] (the outline of the detail)`);
  let O = F.outline.slice();
  if (area2(O) < 0) O = O.reverse();
  const ext = Math.min(F.size[0], F.size[1]);
  const inset = Number(d.inset ?? Math.max(0.005, ext * 0.12));
  if (!(inset >= 0) || inset * 2 >= ext) throw new Error(`${where}: inset ${inset} m must be under half the face's ${ext.toFixed(3)} m`);
  return inset > 0 ? insetLoop2(O, inset) : O;
}

/**
 * Build one skin detail on mass m. mesh = the finished mass mesh (internal units). texOf(mat) -> texture.
 * -> {mesh (the mass with cuts sunk), adds:[{mesh, mat}], glass: Mesh | null, placed, missed, note}
 */
export function formSkinDetail(m, built, mesh, d, L, k, texOf, where) {
  const op = d.op ?? 'cut';
  if (!['cut', 'add', 'groove'].includes(op)) throw new Error(`${where}: op must be "cut", "add" or "groove"`);
  const F0 = skinFrame(m, built, d, L, where);
  const pts = outlineOf(d, F0, where);
  // defaults scaled to the target: a small face gets a shallow sink, thin plates and a fine sampling step
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const q of pts) { lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])]; hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])]; }
  const ext = Math.max(1e-3, Math.min(hi[0] - lo[0], hi[1] - lo[1]) || Math.max(hi[0] - lo[0], hi[1] - lo[1]));
  const step = Number(d.step ?? Math.max(0.01, Math.min(0.25, ext / 4)));
  const p = { ...d, id: d.id ?? `skin_${op}`, op, pts };
  if (op === 'cut' && d.sink === undefined) p.sink = d.glaze ? Math.min(0.25, ext * 0.5) : Math.min(0.06, Math.max(0.004, ext * 0.25));
  if (op === 'add' && d.t === undefined) p.t = Math.min(0.03, Math.max(0.002, ext * 0.08));
  if (op === 'groove' && d.w === undefined) p.w = Math.min(0.025, Math.max(0.003, ext * 0.05));
  delete p.skin;
  const mats = new Map();
  const roleMat = (q, role) => {
    if (role === 'slat') return (q.slats && q.slats.material) ?? q.slat_material ?? 'trim';
    if (role === 'frame') return (q.glaze && q.glaze.frame_material) ?? q.frame_material ?? 'trim';
    if (role === 'glass') return (q.glaze && q.glaze.material) ?? 'glass';
    if (role === 'rim') return q.rim_material ?? 'trim';
    if (role === 'wall' || role === 'interior') return q.wall_material ?? q.material ?? 'dark';
    if (role === 'add') return q.material ?? m.material ?? 'trim';
    return q.material ?? 'dark';
  };
  const tex = (q, role) => {
    const mat = roleMat(q, role), base = texOf(mat), key = `skin:${typeof mat === 'string' ? mat : JSON.stringify(mat)}`;
    if (!mats.has(key)) mats.set(key, { mat, tex: { ...base, key } });
    return mats.get(key).tex;
  };
  const frames = [F0];
  const hasTwin = typeof d.skin === 'string' ? m.polys.some((x) => x.id === `${d.skin}_m` || (x.of !== undefined && x.of === `${d.skin}_m`)) : m.polys.some((x) => /_m(\.|$|~)/.test(String(x.id)));
  if (d.mirror !== false && built.mirror && hasTwin && Math.abs(F0.c[0]) > 1e-4) frames.push({ ...F0, c: reflectX(F0.c), r: reflectX(F0.r), u: reflectX(F0.u), n: reflectX(F0.n) });
  let cur = mesh, placed = 0;
  const missed = [], notes = [], glass = new Mesh(), adds = new Mesh();
  for (const F of frames) {
    const Fk = { ...F, c: mul(F.c, k) };
    const loc = xform(cur.clone(), Fk, false);
    const top = Math.max(0.05, F.rise + 0.05);
    const r = applySkinDetail(loc, 'front', [p], { k, t: p.t, step, tex, depthOf: () => [0, top] });
    if (r.missed.length) missed.push(...r.missed);
    if (!r.handled.has(p.id)) missed.push(`${p.id}: ${op === 'groove' ? 'off the face' : 'part of it is off the face or over a gap'}`);
    else placed++;
    if (r.note) notes.push(r.note);
    // the solids the detail added (plates, slats, frames) are kept apart so they take their own material's finish
    // (and the recess floors / walls the boolean left in the mass: they take the detail's material the same way)
    const out = new Mesh();
    for (const [key, g] of r.mesh.groups) { const one = new Mesh(); one.groups.set(key, g); if (mats.has(key)) adds.add(xform(one, Fk, true)); else out.groups.set(key, g); }
    cur = xform(out, Fk, true);
    if (r.glass.triangles) glass.add(xform(r.glass, Fk, true));
  }
  // frame:w around a cut: a raised ring plate (outline pushed out by w)
  if (op === 'cut' && Number(d.frame) > 0) {
    // the ring's hole stands 1 mm outside the cut's rim, so no ray runs down the recess wall
    const O = area2(pts) < 0 ? pts.slice().reverse() : pts;
    const w = Number(d.frame), ring = { id: `${p.id}_frame`, op: 'add', pts: insetLoop2(O, -w - 0.001), holes: [insetLoop2(O, -0.001)], t: Number(d.frame_t ?? Math.min(0.02, Math.max(0.002, ext * 0.06))), bevel: Number(d.frame_bevel ?? Math.min(w * 0.3, 0.01)), material: d.frame_material ?? 'trim' };
    for (const F of frames) {
      const Fk = { ...F, c: mul(F.c, k) };
      // Y3: the ring is laid on the skin as it was before the cut (on a face that is not flat the recess wall leans
      // past the 1 mm margin, the ring then spanned the skin and the recess floor and was rebuilt on a fine grid)
      const loc = xform(mesh.clone(), Fk, false);
      const r = applySkinDetail(loc, 'front', [ring], { k, t: ring.t, step, tex, depthOf: () => [0, Math.max(0.05, F.rise + 0.05)] });
      if (r.note) notes.push(r.note);
      if (r.handled.has(ring.id)) { for (const [key, g] of r.mesh.groups) if (mats.has(key)) { const one = new Mesh(); one.groups.set(key, g); adds.add(xform(one, Fk, true)); } }
      else missed.push(`${ring.id}: the frame ring runs off the face (a smaller frame, or a smaller outline)`);
    }
  }
  // split the added solids by material
  const byMat = [];
  for (const [key, g] of adds.groups) { const one = new Mesh(); one.groups.set(key, g); byMat.push({ mesh: one, mat: mats.has(key) ? mats.get(key).mat : 'trim' }); }
  return { mesh: cur, adds: byMat, glass: glass.triangles ? glass : null, placed, missed, note: [...new Set(notes)].join('; ') || null, frames: frames.length, step };
}
