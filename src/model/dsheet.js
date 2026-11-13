// Design sheets (DS1): blueprint.sheet = any number of named views, each with its own camera (the orthographic
// side / top / front / back / bottom / right, any yaw / pitch / roll, perspective with a field of view, an eye point,
// a room wall seen from inside, a section at a station, a detail call-out of another view, exploded and cut-away
// views), an optional underlay (an image or a clay render of the built model from the same camera) and CONCEPT paint
// (shaded fills, brushes, line styles, shadows, glow, glass, swatches) on layers. CONSTRUCTION (what builders read:
// the side / top / front paths, form points / ridges / faces, sections, rooms and their items) is drawn into every
// view it projects into. Builders never read concept paint; review reports paint that no construction explains, and
// compare scores a model render against the painted view. Pure functions: the ops are in src/blueprintops.js.
import { normBlueprint, expandPts, materialFields, inside } from './blueprint.js';
import { depthData } from './bpsection.js';
import { normArch } from '../arch/ops.js';
import { kitParts } from '../arch/kit.js';
import { archMats } from '../arch/building.js';
import { strokeLoops } from '../hud/raster.js';
import { buildForm } from './form.js';
import { applyEdit } from './formedit.js';
import {
  maskOf, lineMask, dashed, blurMask, insideDistance, domeNormals, toneOf, TONES, lit, Layer, paintInto, compositeLayer, toRGBA,
  BRUSHES, brushMask, smudge, delaunay, triangleIndex, facetPoints, fbm, textLines, hexRGB, clamp01, hash3, BLENDS,
} from './dpaint.js';

const D2R = Math.PI / 180;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Camera presets (yaw / pitch as the model preview uses them, so a sheet view and a preview view agree). */
export const PRESETS = { side: { yaw: -90, pitch: 0 }, right: { yaw: 90, pitch: 0 }, top: { yaw: -90, pitch: 90 }, bottom: { yaw: 90, pitch: -90 }, front: { yaw: 0, pitch: 0 }, back: { yaw: 180, pitch: 0 }, three_quarter: { yaw: -35, pitch: 25 } };
export const PAINT_KINDS = ['fill', 'brush', 'line', 'hatch', 'stamp', 'shadow', 'ao', 'rim', 'glow', 'swatch', 'text'];
export const LINE_KINDS = { outline: { w: 2.2, col: '#121418', a: 1 }, crease: { w: 1.4, col: '#1d2026', a: 0.85 }, panel: { w: 1, col: '#22262c', a: 0.7 }, hidden: { w: 1, col: '#9aa3ad', a: 0.8, dash: [6, 4] }, center: { w: 1, col: '#7fa7d6', a: 0.8, dash: [14, 4, 3, 4] }, rim: { w: 2.5, col: '#ffffff', a: 0.55, soft: true }, highlight: { w: 1.2, col: '#ffffff', a: 0.85 }, reflect: { w: 4, col: '#ffffff', a: 0.3, soft: true } };
const STAMPS = ['noise', 'grime', 'scratch', 'speckle'];
const LIGHT = norm([-0.45, 0.75, 0.5]);

/** Camera basis from yaw / pitch / roll (degrees): zc points from the target toward the eye. */
export function basisOf(yaw, pitch, roll = 0) {
  const yr = yaw * D2R, pr = pitch * D2R;
  const zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up = Math.abs(zc[1]) > 0.999 ? [-Math.sin(yr), 0, -Math.cos(yr)] : [0, 1, 0];
  let xc = norm(cross(up, zc)), yc = cross(zc, xc);
  if (roll) { const c = Math.cos(roll * D2R), s = Math.sin(roll * D2R); [xc, yc] = [xc.map((v, i) => v * c + yc[i] * s), yc.map((v, i) => -xc[i] * s + v * c)]; }
  return [xc, yc, zc];
}
const anglesOf = (zc) => ({ yaw: r4(Math.atan2(zc[0], zc[2]) / D2R), pitch: r4(Math.asin(Math.max(-1, Math.min(1, zc[1]))) / D2R) });

// ---------- construction data in 3D ----------
const AX = { side: (u, v, d) => [d, v, u], top: (u, v, d) => [v, d, u], front: (u, v, d) => [u, v, d] };
/** Form (shared with FM1): {points:{id:[x,y,z]}, ridges:[[ids]|{pts}], faces:[[ids]|{pts|ids, id?, group?, material?}], mirror?}. */
export function formOf(bp) {
  const F = bp && bp.form;
  if (!F || typeof F !== 'object') return null;
  // INT4: FM1's own normaliser first, so faces made by loft / fan / strip / grid, ops, solved picks and stored edits
  // are drawn as the form part builds them; a form it refuses (a missing point, inline coordinates) falls back to the
  // lenient reader below, which counts what it cannot draw
  try { return builtForm(F); } catch { /* the lenient reader */ }
  const P = F.points && typeof F.points === 'object' ? F.points : {};
  let missing = 0;
  const pt = (id) => { if (Array.isArray(id) && id.length === 3 && id.every(fin)) return id; const p = P[id]; if (Array.isArray(p) && p.length >= 3 && p.slice(0, 3).every(fin)) return p.slice(0, 3); missing++; return null; };
  const ids = (e) => (Array.isArray(e) ? e : e && typeof e === 'object' ? (e.pts ?? e.ids ?? e.points ?? []) : []);
  const faces = [], ridges = [];
  // faces / ridges at the top, or per mass (FM1: masses:[{id, faces, ridges, material?, group?, hidden?}])
  const lists = [{ faces: F.faces, ridges: F.ridges, pre: '' }, ...(Array.isArray(F.masses) ? F.masses.filter((M) => M && !M.hidden).map((M, mi) => ({ faces: M.faces, ridges: M.ridges, pre: `${M.id ?? `m${mi}`}.`, material: M.material, group: M.group })) : [])];
  for (const Ls of lists) {
    (Array.isArray(Ls.faces) ? Ls.faces : []).forEach((f, i) => { const q = ids(f).map(pt); if (q.length >= 3 && q.every(Boolean)) faces.push({ id: (f && f.id) ?? `${Ls.pre}${i}`, group: f?.group ?? Ls.group ?? null, material: f?.material ?? Ls.material ?? null, pts: q }); });
    (Array.isArray(Ls.ridges) ? Ls.ridges : []).forEach((r) => { const q = ids(r).map(pt).filter(Boolean); if (q.length >= 2) ridges.push(q); });
  }
  if (F.mirror) {
    const m = (q) => [-q[0], q[1], q[2]], off = (q) => Math.abs(q[0]) > 1e-6;
    for (const f of [...faces]) if (f.pts.some(off)) faces.push({ ...f, id: `${f.id}_m`, pts: f.pts.map(m).reverse() });
    for (const r of [...ridges]) if (r.some(off)) ridges.push(r.map(m));
  }
  return { faces, ridges, points: Object.values(P).filter((p) => Array.isArray(p) && p.slice(0, 3).every(fin)).map((p) => p.slice(0, 3)), missing };
}
/** A form through FM1's buildForm: every visible mass's faces and ridges after generators, ops, edits and the mirror. */
function builtForm(F) {
  const built = buildForm(F, { extraPoints: F.solved ? new Map(Object.entries(F.solved)) : null, edits: Array.isArray(F.edits) && F.edits.length ? (B) => F.edits.forEach((e, j) => applyEdit(B, e, `form.edits[${j}]`)) : null });
  const P = built.P, at = (id) => P.get(id).slice(0, 3);
  const faces = [], ridges = [];
  for (const m of built.masses) {
    if (m.hidden) continue;
    for (const p of m.polys) faces.push({ id: p.id, group: p.group ?? m.group ?? null, material: p.mat ?? m.material ?? null, pts: p.ids.map(at) });
    for (const r of m.ridges) if (r.ids.length >= 2) ridges.push(r.ids.map(at));
  }
  return { faces, ridges, points: [...P.values()].map((p) => p.slice(0, 3)), missing: 0 };
}
/** Rooms with their item part boxes (world, metres). */
export function roomsOf(bp) {
  if (!bp || !bp.rooms) return [];
  let A; try { A = normArch(bp); } catch { return []; }
  return A.R.map((m) => {
    const items = [];
    for (const [i, o] of (m.raw.items ?? []).entries()) {
      if (!o || !Array.isArray(o.at) || o.kind === 'model') continue;
      let made; try { made = kitParts([{ ...o, at: [0, 0], yaw: 0, face: undefined }], { y: 0, mats: archMats(bp) }).parts; } catch { continue; }
      const yaw = Array.isArray(o.face) ? Math.atan2(o.face[0] - o.at[0], o.face[1] - o.at[1]) / D2R : fin(o.yaw) ? o.yaw : 0;
      const c = Math.cos(yaw * D2R), s = Math.sin(yaw * D2R), y0 = (m.floor ?? 0) + (fin(o.y0) ? o.y0 : 0);
      const boxes = made.map(partBox).filter(Boolean).map(([a, b]) => ({ a, b }));
      items.push({ id: o.id ?? `${o.kind}${i}`, kind: o.kind, at: [o.at[0], y0, o.at[1]], place: (p) => [o.at[0] + p[0] * c + p[2] * s, y0 + p[1], o.at[1] - p[0] * s + p[2] * c], boxes });
    }
    return { id: m.id, pts: m.pts, floor: m.floor ?? 0, h: m.h ?? 2.8, items };
  });
}
/** Local bounds [[min], [max]] of a kit part (plates, cylinders, tubes, boxes; rotation ignored). */
function partBox(p) {
  const at = p.at ?? [0, 0, 0];
  if (p.type === 'plate' && Array.isArray(p.points)) {
    const t = (p.t ?? 0.02) / 2, P = p.points;
    const map = { xz: (q) => [q[0], 0, q[1]], xy: (q) => [q[0], q[1], 0], zy: (q) => [0, q[1], q[0]] }[p.plane ?? 'xz'] ?? ((q) => [q[0], 0, q[1]]);
    const n = { xz: 1, xy: 2, zy: 0 }[p.plane ?? 'xz'] ?? 1, a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
    for (const q of P) { const w = map(q); for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], w[k] + at[k]); b[k] = Math.max(b[k], w[k] + at[k]); } }
    a[n] -= t; b[n] += t;
    return [a, b];
  }
  if (p.type === 'cylinder') { const r = Math.max(p.r ?? 0.1, p.r_bottom ?? 0), h = (p.h ?? 0.2) / 2; return [[at[0] - r, at[1] - h, at[2] - r], [at[0] + r, at[1] + h, at[2] + r]]; }
  if (p.type === 'box') { const w = (p.w ?? 0.1) / 2, h = (p.h ?? 0.1) / 2, d = (p.d ?? 0.1) / 2; return [[at[0] - w, at[1] - h, at[2] - d], [at[0] + w, at[1] + h, at[2] + d]]; }
  if (p.type === 'tube' && Array.isArray(p.path)) { const r = p.r ?? 0.02, a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (const q of p.path) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], q[k] + at[k] - r); b[k] = Math.max(b[k], q[k] + at[k] + r); } return [a, b]; }
  return null;
}
const boxFaces = (a, b) => {
  const c = (i, j, k) => [i ? b[0] : a[0], j ? b[1] : a[1], k ? b[2] : a[2]];
  return [[c(0, 0, 0), c(0, 1, 0), c(0, 1, 1), c(0, 0, 1)], [c(1, 0, 0), c(1, 0, 1), c(1, 1, 1), c(1, 1, 0)], [c(0, 0, 0), c(0, 0, 1), c(1, 0, 1), c(1, 0, 0)], [c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1)], [c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0)], [c(0, 0, 1), c(0, 1, 1), c(1, 1, 1), c(1, 0, 1)]];
};
/** World sample points of every construction source (framing and default camera distances). */
function worldSamples(N, form, rooms, T) {
  const out = [];
  for (const [v, P] of Object.entries(N?.views ?? {})) for (const p of P) { const d = p.depth ?? [0, 0]; for (const q of p.pts) { out.push(AX[v](q[0], q[1], d[0])); out.push(AX[v](q[0], q[1], d[1])); } }
  if (form) out.push(...form.points);
  for (const r of rooms) for (const q of r.pts) { out.push([q[0], r.floor, q[1]]); out.push([q[0], r.floor + r.h, q[1]]); }
  if (T && T.length) { const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { if (T[i + k] < a[k]) a[k] = T[i + k]; if (T[i + k] > b[k]) b[k] = T[i + k]; } for (let m = 0; m < 8; m++) out.push([m & 1 ? b[0] : a[0], m & 2 ? b[1] : a[1], m & 4 ? b[2] : a[2]]); }
  return out;
}

// ---------- normalisation ----------
/** Camera of a view: {xc, yc, zc, persp, fov, eye, dist, clip:[n, d]|null, named, cam (normalised spec)}. */
export function cameraOf(spec, where, ctx) {
  const s = spec ?? 'side';
  let c;
  if (typeof s === 'string') {
    if (!PRESETS[s]) throw new Error(`${where}: cam "${s}" is not a preset (${Object.keys(PRESETS).join(', ')}); or {yaw, pitch, roll?, persp?, fov?}, {eye, look, fov?} or {room, wall}`);
    c = { ...PRESETS[s], preset: s };
  } else if (s && typeof s === 'object') c = { ...(s.view && PRESETS[s.view] ? PRESETS[s.view] : {}), ...s };
  else throw new Error(`${where}: cam must be a preset name or an object`);
  const roll = c.roll ?? 0;
  if (c.room !== undefined) { // a room wall seen from inside (orthographic elevation)
    const R = ctx.rooms.find((r) => r.id === c.room);
    if (!R) throw new Error(`${where}: no room "${c.room}" (rooms: ${ctx.rooms.map((r) => r.id).join(', ') || 'none'})`);
    const i = c.wall ?? 0, a = R.pts[i % R.pts.length], b = R.pts[(i + 1) % R.pts.length];
    if (!a || !b) throw new Error(`${where}: room "${c.room}" has no wall ${i}`);
    const dir = norm([b[0] - a[0], 0, b[1] - a[1]]), area = R.pts.reduce((s2, p, k) => { const q = R.pts[(k + 1) % R.pts.length]; return s2 + p[0] * q[1] - q[0] * p[1]; }, 0);
    let n = [-dir[2], 0, dir[0]]; // left of the wall direction
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!inside([mid[0] + n[0] * 0.05, mid[1] + n[2] * 0.05], R.pts) && area !== 0) n = n.map((v) => -v);
    const zc = n, xc = norm(cross([0, 1, 0], zc)), yc = cross(zc, xc);
    const span = Math.max(...R.pts.map((p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[2]));
    // keep only what lies between this wall and just short of the opposite side
    return { xc, yc, zc, persp: false, clip: [zc, dot(zc, [a[0], 0, a[1]]) + span * 0.92], named: null, cam: { room: c.room, wall: i }, frame0: (() => { const u = [dot([a[0], 0, a[1]], xc), dot([b[0], 0, b[1]], xc)]; return [Math.min(...u), R.floor, Math.max(...u), R.floor + R.h]; })() };
  }
  if (c.eye === undefined && Array.isArray(c.pos) && Array.isArray(c.look)) c = { ...c, eye: c.pos }; // X2: a fitted camera object {pos, look, up, fov, offset, size}
  if (c.eye !== undefined) { // a perspective camera at a point: a seat eye, a door
    let eye = c.eye, look = c.look;
    if (typeof eye === 'string') {
      const it = ctx.rooms.flatMap((r) => r.items).find((x) => x.id === eye);
      if (!it) throw new Error(`${where}: eye "${eye}" is no room item id; give eye:[x,y,z]`);
      const e = it.place([0, 0.48 + 0.74, -0.06]); eye = e; look = look ?? it.place([0, 0.48 + 0.74 - 0.35, 4]);
    }
    if (!Array.isArray(eye) || eye.length !== 3 || !eye.every(fin) || !Array.isArray(look) || look.length !== 3 || !look.every(fin)) throw new Error(`${where}: eye and look must be [x, y, z] metres`);
    const zc = norm(sub(eye, look)), up0 = Array.isArray(c.up) && c.up.length === 3 && c.up.every(fin) && Math.abs(dot(norm(c.up), zc)) < 0.999 ? norm(c.up) : null; // X2: the fitted camera's up
    const up = up0 ?? (Math.abs(zc[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0]);
    let xc = norm(cross(up, zc)), yc = cross(zc, xc);
    if (roll) { const co = Math.cos(roll * D2R), si = Math.sin(roll * D2R); [xc, yc] = [xc.map((v, k) => v * co + yc[k] * si), yc.map((v, k) => -xc[k] * si + v * co)]; }
    const fov = c.fov ?? 60;
    // X2: offset (principal point, image fractions) and size (the reference's pixels) frame the view exactly as the image
    const size = Array.isArray(c.size) && c.size.length === 2 && c.size.every((v) => fin(v) && v > 0) ? c.size : null, off = Array.isArray(c.offset) && c.offset.length === 2 && c.offset.every(fin) ? c.offset : null;
    return { xc, yc, zc, persp: true, fov, eye, dist: 1, clip: null, named: null, ...(size ? { aspect: size[0] / size[1] } : {}), ...(off ? { offset: off } : {}), cam: { eye: eye.map(r4), look: look.map(r4), fov, ...(roll ? { roll } : {}), ...(up0 ? { up: up0.map(r4) } : {}), ...(off ? { offset: off } : {}), ...(size ? { size } : {}) } };
  }
  const yaw = c.yaw ?? 0, pitch = c.pitch ?? 0;
  if (![yaw, pitch, roll].every(fin)) throw new Error(`${where}: yaw, pitch and roll are degrees (numbers)`);
  const [xc, yc, zc] = basisOf(yaw, pitch, roll);
  const persp = !!(c.persp ?? c.perspective), fov = c.fov ?? 35;
  const named = !persp && !roll ? (Object.entries({ side: PRESETS.side, top: PRESETS.top, front: PRESETS.front }).find(([, p]) => p.yaw === yaw && p.pitch === pitch)?.[0] ?? null) : null;
  let eye = null, dist = 1;
  if (persp) {
    const S = ctx.samples, ctr = c.at ?? (S.length ? [0, 1, 2].map((k) => (Math.min(...S.map((p) => p[k])) + Math.max(...S.map((p) => p[k]))) / 2) : [0, 0, 0]);
    const R = S.length ? Math.max(0.05, ...S.map((p) => Math.hypot(...sub(p, ctr)))) : 1;
    dist = c.dist ?? R / Math.sin((fov / 2) * D2R) * 1.05;
    eye = ctr.map((v, k) => v + zc[k] * dist);
  }
  return { xc, yc, zc, persp, fov, eye, dist, clip: null, named, cam: { yaw, pitch, ...(roll ? { roll } : {}), ...(persp ? { persp: true, fov, dist: r4(dist) } : {}), ...(c.preset ? { preset: c.preset } : {}) } };
}
/** Project a world point: [u, v (metres in the view), depth (bigger = nearer), ok]. */
export function project(C, p) {
  if (!C.persp) return [dot(p, C.xc), dot(p, C.yc), dot(p, C.zc), true];
  const q = sub(p, C.eye), zd = -dot(q, C.zc);
  if (zd < 0.02) return [0, 0, -zd, false];
  return [(dot(q, C.xc) / zd) * C.dist, (dot(q, C.yc) / zd) * C.dist, -zd, true];
}
const clipped = (C, p) => C.clip && dot(p, C.clip[0]) > C.clip[1];

/** Normalised sheet: views in order with cameras; throws with the fix. */
export function normSheet(bp, { T = null } = {}) {
  const S0 = bp.sheet ?? {};
  if (typeof S0 !== 'object' || Array.isArray(S0)) throw new Error('blueprint.sheet must be {views:{<id>:{cam, paint?, underlay?, ..}}, light?, cols?, width?} (art_help {topic:"3d", section:"sheet"})');
  let N = null; try { N = Object.keys(bp.views ?? {}).length ? normBlueprint(bp) : null; } catch { N = null; }
  const form = formOf(bp), rooms = roomsOf(bp), samples = worldSamples(N, form, rooms, T);
  const ctx = { rooms, samples };
  let V = S0.views;
  // INT3: HS1's generated top / front outlines of the side's parts (computed once, only when a view draws them)
  let strip0;
  const strip = () => { if (strip0 === undefined) { try { strip0 = N?.views.side ? depthData(N, 'side') : null; } catch { strip0 = null; } } return strip0; };
  if (V === undefined) {
    V = {};
    for (const v of ['side', 'top', 'front']) { if (N?.views[v]) V[v] = { cam: v }; else if (v === 'top' && layeredSide(strip())) V.top = { cam: 'top', depth_strip: true }; } // a layered side with no drawn top: the top shows its depth strip
    if (rooms.length && !V.top) V.plan = { cam: 'top' };
  }
  if (!V || typeof V !== 'object' || Array.isArray(V)) throw new Error('sheet.views must be {<id>: {cam, ..}}');
  const light = S0.light === undefined ? LIGHT : norm(S0.light);
  if (!light.every(fin)) throw new Error('sheet.light must be [x, y, z] (world direction toward the light)');
  const views = [];
  for (const [id, v0] of Object.entries(V)) {
    const where = `sheet.views.${id}`;
    if (!/^[a-z][a-z0-9_]*$/.test(id)) throw new Error(`${where}: view ids are snake_case`);
    const v = v0 && typeof v0 === 'object' ? v0 : {};
    let camSpec = v.cam ?? (PRESETS[id] ? id : undefined);
    let clip = null;
    if (v.section !== undefined) {
      const s = v.section, ax = s.axis ?? 'z';
      if (!fin(s.at) || !['x', 'y', 'z'].includes(ax)) throw new Error(`${where}: section must be {axis:"x"|"y"|"z", at: metres}`);
      camSpec = camSpec ?? { z: 'front', x: 'side', y: 'top' }[ax];
    }
    if (v.detail !== undefined && (typeof v.detail !== 'object' || !V[v.detail.of] || !Array.isArray(v.detail.box) || v.detail.box.length !== 4)) throw new Error(`${where}: detail must be {of:"<another view id>", box:[u0,v0,u1,v1] (metres in that view)}`);
    const C = cameraOf(v.detail ? (V[v.detail.of].cam ?? (PRESETS[v.detail.of] ? v.detail.of : 'side')) : camSpec, where, ctx);
    if (v.section) { const a = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[v.section.axis ?? 'z'], sg = dot(C.zc, a) >= 0 ? 1 : -1; clip = [a.map((x) => x * sg), sg * v.section.at]; } // the axis plane; the camera side of it is hidden
    if (v.cut !== undefined) { if (!Array.isArray(v.cut) || v.cut.length !== 4 || !v.cut.every(fin)) throw new Error(`${where}: cut must be [nx, ny, nz, d] (hides everything where n . p > d)`); clip = [norm(v.cut.slice(0, 3)), v.cut[3] / Math.hypot(...v.cut.slice(0, 3))]; }
    if (clip) C.clip = clip;
    if (v.paint !== undefined && !Array.isArray(v.paint)) throw new Error(`${where}.paint must be a list of commands ({fill|brush|line|hatch|stamp|shadow|ao|rim|glow|swatch|text, ..})`);
    const paint = (v.paint ?? []).map((c, i) => checkCmd(c, `${where}.paint[${i}]`));
    if (v.underlay !== undefined && !(v.underlay === 'model' || (typeof v.underlay === 'object' && (v.underlay.model || v.underlay.image || v.underlay.canvas)))) throw new Error(`${where}.underlay must be "model", {model:true, opacity?} or {image:"<png path>"|canvas:"<name>", box?:[u0,v0,u1,v1], opacity?}`);
    if (v.construction !== undefined && ![false, 'fill', 'lines', 'off'].includes(v.construction)) throw new Error(`${where}.construction must be "fill", "lines" or false`);
    if (v.frame !== undefined && !(Array.isArray(v.frame) && v.frame.length === 4 && v.frame.every(fin))) throw new Error(`${where}.frame must be [u0, v0, u1, v1] metres`);
    if (v.explode !== undefined && (typeof v.explode !== 'object' || Object.values(v.explode).some((o) => !Array.isArray(o) || o.length !== 3 || !o.every(fin)))) throw new Error(`${where}.explode must be {"<path id or group>": [dx, dy, dz] metres}`);
    if (v.depth_strip !== undefined && typeof v.depth_strip !== 'boolean') throw new Error(`${where}.depth_strip must be true or false`);
    if (v.depth_strip && C.named !== 'top' && C.named !== 'front') throw new Error(`${where}: depth_strip draws the side's parts as seen from cam "top" or "front"; set cam to one of them`);
    const depthStrip = v.depth_strip ? strip()?.[C.named] ?? [] : null;
    views.push({ id, depthStrip, label: v.label ?? id.toUpperCase().replace(/_/g, ' '), C, paint, layers: v.layers ?? [], underlay: v.underlay ?? null, construction: v.construction === 'off' ? false : v.construction ?? (paint.length || (v.detail && V[v.detail.of]?.paint?.length) ? 'lines' : 'fill'), form: v.form !== false, frame: v.frame ?? (v.detail ? v.detail.box : C.frame0 ?? null), zoom: fin(v.zoom) ? v.zoom : 1, focus: Array.isArray(v.focus) && v.focus.length ? v.focus.map(String) : null, span: fin(v.span) ? Math.max(1, Math.round(v.span)) : 1, detail: v.detail ?? null, explode: v.explode ?? null, section: v.section ?? null, light: v.light ? norm(v.light) : null });
  }
  if (!views.length) throw new Error('the sheet has no views: sheet:{views:{side:{cam:"side"}, q3:{cam:{yaw:-35, pitch:20, persp:true}}}}');
  return { bp, views, light, N, form, rooms, samples, width: fin(S0.width) ? Math.max(256, Math.min(4096, S0.width)) : 2048, cols: fin(S0.cols) ? Math.max(1, Math.round(S0.cols)) : null, bg: S0.bg ?? '#2a2e35' };
}
/** A side whose parts are layered in depth (sections, wrap, frame, rod, stack, steps, or x spans at different depths). */
function layeredSide(D) {
  if (!D || !D.parts.length) return false;
  return D.parts.some((p) => p.kind !== 'slab' || p.mirror) || new Set(D.parts.map((p) => p.x.join(','))).size > 1;
}
const kindOf = (c) => PAINT_KINDS.find((k) => c[k] !== undefined);
function checkCmd(c, where) {
  if (!c || typeof c !== 'object') throw new Error(`${where} must be an object with one of ${PAINT_KINDS.join(', ')}`);
  const k = kindOf(c);
  if (!k) throw new Error(`${where}: say what it is with one key: ${PAINT_KINDS.join(', ')} (e.g. {fill:"hull", shade:"facet"} or {brush:"soft", pts:[[u,v],..], w:0.05})`);
  if (k === 'brush' && !BRUSHES.includes(c.brush)) throw new Error(`${where}: brush must be ${BRUSHES.join(', ')}`);
  if ((k === 'brush' || k === 'line') && !Array.isArray(k === 'line' ? c.line : c.pts)) throw new Error(`${where}: ${k} needs ${k === 'line' ? 'line' : 'pts'}:[[u,v],..] (metres in the view)`);
  if (k === 'line' && c.kind !== undefined && !LINE_KINDS[c.kind]) throw new Error(`${where}: kind must be ${Object.keys(LINE_KINDS).join(', ')}`);
  if (k === 'stamp' && !STAMPS.includes(c.stamp)) throw new Error(`${where}: stamp must be ${STAMPS.join(', ')}`);
  if (k === 'shadow' && !['cast', 'contact'].includes(c.shadow)) throw new Error(`${where}: shadow must be "cast" or "contact" (with of:<region>)`);
  if (c.blend !== undefined && !BLENDS.includes(c.blend)) throw new Error(`${where}: blend must be ${BLENDS.join(', ')}`);
  if (c.shade !== undefined && !['flat', 'light', 'smooth', 'facet', 'grad'].includes(c.shade)) throw new Error(`${where}: shade must be flat, light (one tone from n), smooth (rounded by the light), facet (flat facets lit by the light) or grad`);
  if (c.a !== undefined && (!fin(c.a) || c.a < 0 || c.a > 1)) throw new Error(`${where}: a (opacity) is 0..1`);
  return { ...c, _k: k };
}

// ---------- layout ----------
/** Frames, raster sizes and the shared scale of every view. -> {cells:[{v, frame, k, W, H, x, y}], W, H} */
export function layout(S, { width = S.width, only = null } = {}) {
  const views = only ? S.views.filter((v) => v.id === only) : S.views;
  const n = views.length, cols = only ? 1 : S.cols ?? (n <= 1 ? 1 : n <= 4 ? 2 : 3), gap = 12, pad = 28, lab = 26;
  const cw = (width - gap * (cols + 1)) / cols;
  const frames = views.map((v) => frameOf(S, v));
  const ext = frames.map((f) => [Math.max(1e-6, f[2] - f[0]), Math.max(1e-6, f[3] - f[1])]);
  // orthographic views share one scale (sizes compare across views); perspective views and details fit their cell
  const ortho = views.map((v) => !v.C.persp && !v.detail);
  const kfit = (i) => Math.min((cw * views[i].span + gap * (views[i].span - 1) - 2 * pad) / ext[i][0], (cw * 1.1 - 2 * pad) / ext[i][1]);
  const kShared = Math.min(...views.map((_, i) => (ortho[i] ? kfit(i) : Infinity)));
  const cells = [];
  let x = gap, y = gap, rowH = 0, col = 0;
  views.forEach((v, i) => {
    const k = (ortho[i] && Number.isFinite(kShared) ? kShared : kfit(i)) * v.zoom;
    const span = Math.min(cols, v.span), W = Math.round(cw * span + gap * (span - 1)), H = Math.round(Math.min(ext[i][1] * k, cw * 1.6) + 2 * pad + lab);
    if (col + span > cols) { x = gap; y += rowH + gap; rowH = 0; col = 0; }
    cells.push({ v, frame: frames[i], k, W, H, x: Math.round(x), y: Math.round(y), pad, lab });
    x += W + gap; col += span; rowH = Math.max(rowH, H);
  });
  return { cells, W: Math.round(width), H: Math.round(y + rowH + gap) };
}
function frameOf(S, v) {
  if (v.frame) return v.frame;
  // X2: a camera with the reference's size (a fitted camera): its frame is exactly the image's (no margin)
  if (v.C.persp && v.C.eye && v.C.dist === 1 && v.C.aspect) {
    const t = Math.tan((v.C.fov / 2) * D2R), a = v.C.aspect, [ox, oy] = v.C.offset ?? [0, 0];
    const f0 = [t * a * (-1 - 2 * ox), t * (-1 - 2 * oy), t * a * (1 - 2 * ox), t * (1 - 2 * oy)];
    if (!(fin(v.zoom) && v.zoom !== 1)) return f0;
  }
  const us = [], vs = [];
  // X2: focus:["<path id or group>", ..] frames those parts only (zoom then crops around them, not the frame centre)
  const fs0 = v.focus ? Object.entries(S.N?.views ?? {}).flatMap(([vw, P]) => P.filter((p) => v.focus.includes(p.id) || (p.group && v.focus.includes(p.group))).flatMap((p) => { const d = p.depth ?? [0, 0]; return p.pts.flatMap((q) => [AX[vw](q[0], q[1], d[0]), AX[vw](q[0], q[1], d[1])]); })) : null;
  if (v.focus && !fs0.length) throw new Error(`sheet view "${v.id}": focus ${JSON.stringify(v.focus)} names no path id or group of the blueprint`);
  for (const p of fs0 ?? S.samples) { if (clipped(v.C, p)) continue; const q = project(v.C, p); if (q[3]) { us.push(q[0]); vs.push(q[1]); } }
  if (fs0) { const f = [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)], m = Math.max(f[2] - f[0], f[3] - f[1]) * 0.06; return [f[0] - m, f[1] - m, f[2] + m, f[3] + m]; }
  for (const c of v.paint) for (const P of cmdPts(c)) for (const q of P) { us.push(q[0]); vs.push(q[1]); }
  for (const o of v.depthStrip ?? []) for (const q of o.pts) { us.push(q[0]); vs.push(q[1]); }
  if (v.underlay && Array.isArray(v.underlay.box)) { us.push(v.underlay.box[0], v.underlay.box[2]); vs.push(v.underlay.box[1], v.underlay.box[3]); }
  if (v.C.persp && v.C.dist && !us.length) { const t = Math.tan((v.C.fov / 2) * D2R) * v.C.dist; us.push(-t * 1.33, t * 1.33); vs.push(-t, t); }
  if (!us.length) return [-1, -1, 1, 1];
  let f = [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
  if (v.C.persp && v.C.eye && v.C.dist === 1) { const t = Math.tan((v.C.fov / 2) * D2R); f = [-t * 1.4, -t, t * 1.4, t]; } // an eye view shows its field of view
  const m = Math.max(f[2] - f[0], f[3] - f[1]) * 0.04;
  return [f[0] - m, f[1] - m, f[2] + m, f[3] + m];
}
function cmdPts(c) {
  const out = [];
  const add = (x) => { if (Array.isArray(x)) { try { out.push(expandPts(x)); } catch { /* reported when painted */ } } };
  for (const k of ['fill', 'hatch', 'ao', 'rim', 'glow', 'in', 'of']) add(c[k]);
  if (c._k === 'line') add(c.line);
  if (c.pts) add(c.pts);
  if (Array.isArray(c.at) && c.at.length === 2) out.push([c.at]);
  return out;
}

// ---------- rendering ----------
/**
 * Render the sheet: every view (or only one, larger), the contact image and the views listing.
 * o: {T (model triangles in metres, Float64Array), images:{<name>: {width, height, data}} (underlays), only, width,
 * show:"all"|"concept"|"construction"}. -> {width, height, data, views:[..], cells}
 */
export function renderSheet(bp, o = {}) {
  const S = normSheet(bp, { T: o.T });
  const L = layout(S, { width: o.width ?? S.width, only: o.only ?? null });
  const bg = hexRGB(S.bg), out = new Uint8ClampedArray(L.W * L.H * 4);
  for (let i = 0; i < L.W * L.H; i++) out.set([20, 22, 26, 255], i * 4);
  const rendered = new Map(), views = [];
  // detail call-outs: boxes drawn on their source view
  const callouts = new Map();
  for (const v of S.views) if (v.detail) (callouts.get(v.detail.of) ?? callouts.set(v.detail.of, []).get(v.detail.of)).push({ id: v.id, box: v.detail.box });
  for (const c of L.cells) {
    const r = renderView(S, c, { ...o, bg, callouts: callouts.get(c.v.id) ?? [], source: c.v.detail ? S.views.find((x) => x.id === c.v.detail.of) : null });
    rendered.set(c.v.id, r);
    for (let y = 0; y < c.H; y++) out.set(r.rgba.subarray(y * c.W * 4, (y + 1) * c.W * 4), ((c.y + y) * L.W + c.x) * 4);
    const ax = axesOf(c.v.C);
    views.push({ view: c.v.id, cam: c.v.C.cam, preview: previewOf(c.v.C), axes: `right ${ax.right}, up ${ax.up}, seen from ${ax.from}`, ...(c.v.underlay && (c.v.underlay.image || c.v.underlay.canvas) ? { underlay_note: ax.box } : {}), frame_m: c.frame.map(r4), px_per_m: r4(c.k), ...(c.v.depthStrip ? { depth_strip: c.v.depthStrip.length } : {}), ...(r.notes.length ? { notes: r.notes.slice(0, 6) } : {}) });
  }
  return { width: L.W, height: L.H, data: out, views, rendered, S, L };
}
/** X10 item 5: an image mirrored across its vertical axis (u), its horizontal axis (v) or both (uv). */
export function flipImage(img, f) {
  if (!['u', 'v', 'uv'].includes(f)) throw new Error('underlay flip must be "u" (left-right), "v" (up-down) or "uv"');
  const { width: W, height: H, data } = img, out = new Uint8ClampedArray(W * H * 4), fu = f.includes('u'), fv = f.includes('v');
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = ((fv ? H - 1 - y : y) * W + (fu ? W - 1 - x : x)) * 4, d = (y * W + x) * 4; out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3]; }
  return { width: W, height: H, data: out };
}
const AXN = ['x', 'y', 'z'];
/** X10 item 5: a view's axes in words: which world direction runs right and up on the sheet, and where it looks from. */
export function axesOf(C) {
  const name = (v) => { const i = [0, 1, 2].reduce((b, k) => (Math.abs(v[k]) > Math.abs(v[b]) ? k : b), 0); return Math.abs(v[i]) > 0.98 ? `${v[i] > 0 ? '+' : '-'}${AXN[i]}` : `[${v.map(r4).join(', ')}]`; };
  return { right: name(C.xc), up: name(C.yc), from: name(C.zc), box: 'underlay box [u0, v0, u1, v1] is in these axes (u = right, v = up); underlay flip:"u" mirrors the image' };
}
/** The model-preview camera of a view (orthographic: yaw / pitch; perspective: a placed camera). */
export function previewOf(C) {
  if (C.persp && C.eye) { const look = C.eye.map((v, k) => v - C.zc[k] * Math.max(1, C.dist)); return { pos: C.eye.map(r4), look: look.map(r4), fov: C.fov }; }
  return { ...anglesOf(C.zc), ...(C.cam.roll ? { roll_note: 'the preview has no roll' } : {}) };
}
/** The preview camera of one sheet view (preview views:["sheet:<id>"]). */
export function sheetCamera(bp, id) {
  const S = normSheet(bp), v = S.views.find((x) => x.id === id);
  if (!v) throw new Error(`the sheet has no view "${id}" (views: ${S.views.map((x) => x.id).join(', ')})`);
  const p = previewOf(v.C), { roll_note: _n, ...cam } = p; // eslint-disable-line no-unused-vars
  return { ...cam, ...(cam.pos ? {} : v.C.persp ? { perspective: true, fov: v.C.fov } : {}), label: id };
}
function viewLight(S, v) { return v.light ?? [dot(S.light, v.C.xc), dot(S.light, v.C.yc), dot(S.light, v.C.zc)]; }

/** One view raster: {rgba (straight, opaque), buf (premultiplied concept), cover (construction coverage), edges..}. */
export function renderView(S, cell, o = {}) {
  const { v, frame, k, W, H, pad, lab } = cell;
  const u0 = frame[0], v1 = frame[3], ox = pad + Math.max(0, (W - 2 * pad - (frame[2] - frame[0]) * k) / 2);
  const tf = ([u, w]) => [ox + (u - u0) * k, lab + pad + (v1 - w) * k];
  const Lv = norm(viewLight(S, v));
  const pen = Math.max(0.75, S.width / 2048) * (o.only ? Math.max(1, (o.width ?? S.width) / 2048) : 1);
  const untf = ([x, y]) => [u0 + (x - ox) / k, v1 - (y - lab - pad) / k];
  const ctx = { W, H, tf, untf, k, Lv, pen, reg: new Map(), notes: [], mats: S.bp?.materials ?? null, labels: [] };
  const base = new Float32Array(W * H * 4);
  // underlay
  const ul = v.underlay;
  if (ul && (ul === 'model' || ul.model)) {
    if (o.T && o.T.length) { const r = clayRender(o.T, v.C, tf, W, H, Lv); paintInto(base, r.mask, (i) => [r.buf[i * 4], r.buf[i * 4 + 1], r.buf[i * 4 + 2]], ul.opacity ?? 0.6); }
    else ctx.notes.push('underlay model: the model has no built parts yet (build it, then render the sheet again)');
  } else if (ul && (ul.image || ul.canvas)) {
    const img0 = o.images?.[ul.image ?? ul.canvas], img = img0 && ul.flip ? flipImage(img0, ul.flip) : img0;   // X10: flip:"u"|"v"|"uv" mirrors the image in the view
    if (img) drawImage(base, W, H, img, ul.box ? [tf([ul.box[0], ul.box[3]]), tf([ul.box[2], ul.box[1]])] : [[ox, lab + pad], [ox + (frame[2] - frame[0]) * k, lab + pad + (frame[3] - frame[1]) * k]], ul.opacity ?? 0.5);
    else ctx.notes.push(`underlay: image "${ul.image ?? ul.canvas}" could not be read`);
  }
  // construction (what builders read)
  const cons = constructionOf(S, v, ctx);
  if (v.C.clip && o.T && o.T.length) { // the built model's section line at the cut
    const T = o.T, [n, d] = v.C.clip, seg = [];
    for (let t = 0; t < T.length; t += 9) {
      const P = [[T[t], T[t + 1], T[t + 2]], [T[t + 3], T[t + 4], T[t + 5]], [T[t + 6], T[t + 7], T[t + 8]]], s = P.map((p) => dot(p, n) - d);
      if ((s[0] > 0) === (s[1] > 0) && (s[1] > 0) === (s[2] > 0)) continue;
      const r = clipPoly3(P, v.C.clip).cut;
      if (r.length === 2) { const a = project(v.C, r[0]), b = project(v.C, r[1]); if (a[3] && b[3]) seg.push([[a[0], a[1]], [b[0], b[1]]]); }
    }
    cons.slice = seg;
  }
  const showCons = o.show !== 'concept' && v.construction;
  if (showCons === 'fill' || o.show === 'construction') drawConstruction(base, cons, ctx, 'fill');
  // concept paint on layers
  const layers = new Map(), order = [];
  for (const l of v.layers) { const L = new Layer(W, H, l); layers.set(L.id, L); order.push(L); }
  const layerOf = (id = 'paint') => { if (!layers.has(id)) { const L = new Layer(W, H, { id }); layers.set(id, L); order.push(L); } return layers.get(id); };
  const paint = o.show === 'construction' ? [] : [...(o.source ? o.source.paint : []), ...v.paint];
  paint.forEach((c, i) => { try { runCmd(c, ctx, layerOf(c.layer), layers); } catch (e) { throw new Error(`sheet.views.${v.id}.paint[${i}] (${c._k}): ${e.message}`); } });
  const concept = new Float32Array(W * H * 4);
  for (const L of order) { const cm = L.clip ? regionMask(L.clip, ctx) : null; compositeLayer(concept, L, cm); compositeLayer(base, L, cm); }
  if (showCons === 'lines' && o.show !== 'concept') drawConstruction(base, cons, ctx, 'lines');
  // annotations: detail boxes, swatches / text, the view label
  for (const d of o.callouts ?? []) { const a = tf([d.box[0], d.box[3]]), b = tf([d.box[2], d.box[1]]); for (const s of dashed([a, [b[0], a[1]], b, [a[0], b[1]]], [7, 4], true)) paintInto(base, lineMask(W, H, s, 1.4 * pen), hexRGB('#ffd257'), 1); label(base, ctx, d.id.toUpperCase(), [b[0] + 4, a[1] + 12], '#ffd257'); }
  for (const t of ctx.labels) drawLabel(base, ctx, t);
  const strip = new Float32Array(W * H); strip.fill(1, 0, W * Math.min(H, lab));
  paintInto(base, strip, o.bg ?? [0.16, 0.17, 0.2], 1);
  const ct = camText(v.C);
  label(base, ctx, ct.toLowerCase() === v.id.replace(/_/g, ' ') ? v.label : `${v.label}  ${ct}`, [8, 18], '#d7dde6', 12 * pen, true);
  const rgba = toRGBA(base, W, H, o.bg ?? [0.16, 0.17, 0.2]);
  return { rgba, concept, cons, ctx, notes: ctx.notes };
}
const camText = (C) => (C.cam.room !== undefined ? `ROOM ${C.cam.room} WALL ${C.cam.wall}` : C.cam.eye ? `EYE FOV ${C.fov}` : C.cam.preset ? C.cam.preset.toUpperCase().replace('_', ' ') : `YAW ${Math.round(C.cam.yaw)} PITCH ${Math.round(C.cam.pitch)}${C.persp ? ` FOV ${C.fov}` : ''}`) + (C.clip ? ' CUT' : '');

function drawImage(buf, W, H, img, [[x0, y0], [x1, y1]], a) {
  const w = x1 - x0, h = y1 - y0; if (w <= 0 || h <= 0) return;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
    const sx = Math.min(img.width - 1, Math.max(0, Math.floor(((x + 0.5 - x0) / w) * img.width))), sy = Math.min(img.height - 1, Math.max(0, Math.floor(((y + 0.5 - y0) / h) * img.height)));
    const s = (sy * img.width + sx) * 4, k = (img.data[s + 3] / 255) * a, o = (y * W + x) * 4, f = 1 - k;
    buf[o] = (img.data[s] / 255) * k + buf[o] * f; buf[o + 1] = (img.data[s + 1] / 255) * k + buf[o + 1] * f; buf[o + 2] = (img.data[s + 2] / 255) * k + buf[o + 2] * f; buf[o + 3] = k + buf[o + 3] * f;
  }
}

// ---------- construction drawing ----------
/** Construction items of a view in view metres: {polys:[{loops, col, kind, id, depth, deco?}], lines:[{pts, kind}], regions}. */
function constructionOf(S, v, ctx) {
  const C = v.C, polys = [], lines = [];
  const off = (id, group) => { const e = v.explode && (v.explode[id] ?? (group ? v.explode[group] : undefined)); return e ? [dot(e, C.xc), dot(e, C.yc)] : null; };
  // the drawn paths of the named view this camera matches
  if (C.named && S.N?.views[C.named]) for (const p of S.N.views[C.named]) {
    const o2 = off(p.id, p.group), sh = (P) => (o2 ? P.map((q) => [q[0] + o2[0], q[1] + o2[1]]) : P);
    if (p.op === 'groove') { lines.push({ pts: sh(p.pts), kind: 'panel', closed: !p.open }); continue; }
    if (p.op === 'line') { lines.push({ pts: sh(p.pts), kind: 'panel', closed: true, col: materialCol(p.material, ctx) }); continue; }
    polys.push({ id: p.id, loops: [sh(p.pts), ...p.holes.map(sh)], op: p.op, material: p.material, deco: p.deco, depth: 0, flat: true });
    ctx.reg.set(p.id, { loops: [p.pts, ...p.holes], material: p.material });
    if (o2) { const c0 = centroid(p.pts); lines.push({ pts: [c0, [c0[0] + o2[0], c0[1] + o2[1]]], kind: 'hidden' }); }
  }
  // INT3: the depth strip: HS1's generated top / front outline of every side part (sections, wraps, x spans)
  if (v.depthStrip) {
    if (!v.depthStrip.length) ctx.notes.push('depth_strip: the blueprint has no side parts to draw');
    // X2: labels that would stack are merged into one per cluster ("id +n"), at most 30, the full count in a note
    const all = v.depthStrip.flatMap((o) => o.pts), bx = all.length ? [Math.min(...all.map((q) => q[0])), Math.min(...all.map((q) => q[1])), Math.max(...all.map((q) => q[0])), Math.max(...all.map((q) => q[1]))] : [0, 0, 1, 1];
    const cell = Math.max(bx[2] - bx[0], bx[3] - bx[1]) / 24 || 1, clusters = new Map();
    for (const o of v.depthStrip) {
      polys.push({ id: `depth:${o.id}`, loops: [o.pts], op: 'add', material: 'shell', depth: 0, flat: true });
      if (!ctx.reg.has(o.id)) ctx.reg.set(o.id, { loops: [o.pts], material: 'shell' }); // paint can name the part in this view
      const c0 = centroid(o.pts), key = `${Math.round(c0[0] / cell)},${Math.round(c0[1] / (cell * 0.5))}`;
      if (!clusters.has(key)) clusters.set(key, { at: c0, ids: [] });
      clusters.get(key).ids.push(o.id);
    }
    const C2 = [...clusters.values()].sort((a, b) => b.ids.length - a.ids.length);
    for (const c of C2.slice(0, 30)) ctx.labels.push({ text: c.ids.length > 1 ? `${c.ids[0]} +${c.ids.length - 1}` : c.ids[0], at: c.at, col: '#e6e9ee', small: true });
    if (C2.length > 30 || C2.length < v.depthStrip.length) ctx.notes.push(`depth_strip: ${v.depthStrip.length} parts; labels merged where they would stack ("id +n" = n more there)${C2.length > 30 ? `, ${C2.length - 30} clusters unlabelled` : ''}`);
  }
  // sections at the station of a section view (blueprint.sections pts, as drawn)
  if (v.section && C.named === 'front' && (v.section.axis ?? 'z') === 'z') for (const [hull, list] of Object.entries(S.bp?.sections ?? {})) {
    const st = (Array.isArray(list) ? list : []).filter((s) => Array.isArray(s.pts)).sort((a, b) => Math.abs(a.z - v.section.at) - Math.abs(b.z - v.section.at))[0];
    if (st) lines.push({ pts: st.pts, kind: 'outline', closed: true, label: hull });
  }
  // form: facets lit by their true normal, ridges as crease lines
  const F = v.form ? S.form : null;
  if (F) {
    for (const f0 of F.faces) {
      let f = f0;
      if (C.clip && f.pts.some((p) => clipped(C, p))) { // cut: keep the part behind the plane, the cut edge is a section line
        const r = clipPoly3(f.pts, C.clip);
        if (r.cut.length === 2) { const a = project(C, r.cut[0]), b = project(C, r.cut[1]); if (a[3] && b[3]) lines.push({ pts: [[a[0], a[1]], [b[0], b[1]]], kind: 'outline', section: true }); }
        if (r.pts.length < 3) continue;
        f = { ...f, pts: r.pts };
      }
      const pr = f.pts.map((p) => project(C, p)); if (pr.some((q) => !q[3])) continue;
      const e = v.explode && f.group && v.explode[f.group]; const o2 = e ? [dot(e, C.xc), dot(e, C.yc)] : [0, 0];
      const n = newell(f.pts), nv = [dot(n, C.xc), dot(n, C.yc), dot(n, C.zc)], facing = C.persp ? -dot(n, sub(f.pts[0], C.eye)) : nv[2];
      const nn = facing < 0 ? nv.map((x) => -x) : nv;
      const loop = pr.map((q) => [q[0] + o2[0], q[1] + o2[1]]);
      polys.push({ id: `f:${f.id}`, loops: [loop], op: 'add', material: f.material ?? 'shell', depth: pr.reduce((s, q) => s + q[2], 0) / pr.length, n: nn, back: facing < 0 });
      ctx.reg.set(`f:${f.id}`, { loops: [loop], material: f.material ?? 'shell', n: nn });
    }
    for (const r of F.ridges) { const pr = r.filter((p) => !clipped(C, p)).map((p) => project(C, p)); if (pr.length >= 2 && pr.every((q) => q[3])) lines.push({ pts: pr.map((q) => [q[0], q[1]]), kind: 'crease', ridge: true }); }
  }
  // rooms: floor and ceiling outlines, wall edges; items as the boxes they are built from
  for (const R of S.rooms) {
    const fl = R.pts.map((q) => [q[0], R.floor, q[1]]), ce = R.pts.map((q) => [q[0], R.floor + R.h, q[1]]);
    for (const loop of [fl, ce]) { const pr = loop.map((p) => project(C, p)); if (pr.every((q) => q[3])) lines.push({ pts: pr.map((q) => [q[0], q[1]]), kind: loop === fl ? 'outline' : 'hidden', closed: true }); }
    for (let i = 0; i < fl.length; i++) { const a = project(C, fl[i]), b = project(C, ce[i]); if (a[3] && b[3] && Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-4) lines.push({ pts: [[a[0], a[1]], [b[0], b[1]]], kind: 'panel' }); }
    const c0 = centroid(R.pts), lp = project(C, [c0[0], R.floor, c0[1]]);
    if (lp[3]) ctx.labels.push({ text: `ROOM ${R.id}`, at: [lp[0], lp[1]], col: '#9fd3ff' });
    for (const it of R.items) {
      let anyPoly = false;
      for (const bx of it.boxes) for (const fq of boxFaces(bx.a, bx.b)) {
        const P = fq.map(it.place); if (P.some((p) => clipped(C, p))) continue;
        const pr = P.map((p) => project(C, p)); if (pr.some((q) => !q[3])) continue;
        const n = newell(P), nv = [dot(n, C.xc), dot(n, C.yc), dot(n, C.zc)], facing = C.persp ? -dot(n, sub(P[0], C.eye)) : nv[2];
        if (facing <= 1e-9) continue;
        polys.push({ id: `item:${it.id}`, loops: [pr.map((q) => [q[0], q[1]])], op: 'add', material: 'mid', depth: pr.reduce((s, q) => s + q[2], 0) / 4, n: nv, item: true });
        anyPoly = true;
      }
      const ip = project(C, it.place([0, 0.9, 0]));
      if (anyPoly && ip[3]) ctx.labels.push({ text: it.id, at: [ip[0], ip[1]], col: '#e6e9ee', small: true });
    }
  }
  return { polys, lines };
}
/** Clip a 3D polygon to n . p <= d: {pts, cut: the points on the plane}. */
export function clipPoly3(P, [n, d]) {
  const out = [], cut = [], s = P.map((p) => dot(p, n) - d);
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], sa = s[i], sb = s[(i + 1) % P.length];
    if (sa <= 0) out.push(a);
    if ((sa <= 0) !== (sb <= 0)) { const t = sa / (sa - sb), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; out.push(q); cut.push(q); }
  }
  return { pts: out, cut };
}
const centroid = (P) => [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
function newell(P) { const n = [0, 0, 0]; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } return norm(n); }
function materialCol(role, ctx) { try { return hexRGB(materialFields(role, ctx.mats ?? {}).color); } catch { return hexRGB('#9aa0a8'); } }
function drawConstruction(buf, cons, ctx, mode) {
  const { W, H, tf, pen } = ctx;
  const P = [...cons.polys].sort((a, b) => (a.flat === b.flat ? a.depth - b.depth : a.flat ? -1 : 1));
  if (cons.slice?.length) { const loops = cons.slice.flatMap((s) => strokeLoops({ pts: s.map(tf), closed: false }, 2.4 * pen, 'round', 'round')); paintInto(buf, maskOf(W, H, loops, 'nonzero'), hexRGB('#ff7a59'), 1); }
  if (mode === 'fill') {
    for (const p of P) {
      const loops = p.loops.map((L) => L.map(tf)), m = maskOf(W, H, loops);
      if (p.op === 'cut') { paintInto(buf, m, [0.12, 0.13, 0.16], 0.85); paintInto(buf, lineMask(W, H, loops[0], 1.2 * pen, true), [0.07, 0.08, 0.1], 1); continue; }
      const base = materialCol(p.material, ctx);
      const col = p.n ? toneOf(base, lit(p.n, ctx.Lv)) : base;
      if (p.op === 'decal' && p.deco) { drawDecal(buf, p, loops, m, base, ctx); continue; }
      paintInto(buf, m, col, 1);
      if (p.flat || p.item) paintInto(buf, lineMask(W, H, loops[0], (p.item ? 0.8 : 1.3) * pen, true), [0.07, 0.08, 0.1], 0.9);
    }
    for (const l of cons.lines) { const st = LINE_KINDS[l.kind] ?? LINE_KINDS.panel, pts = l.pts.map(tf); for (const s of st.dash ? dashed(pts, st.dash.map((d) => d * pen), l.closed) : [pts]) paintInto(buf, lineMask(W, H, s, st.w * pen, l.closed && !st.dash), l.col ?? (l.ridge ? hexRGB('#2a1d10') : hexRGB(st.col)), st.a); }
  } else {
    const cyan = hexRGB('#6fd0ff'), amber = hexRGB('#ffb347');
    for (const p of P) if (!p.back) for (const L of p.loops) paintInto(buf, lineMask(W, H, L.map(tf), (p.item ? 0.7 : 1) * pen, true), cyan, p.item ? 0.45 : 0.6);
    for (const l of cons.lines) paintInto(buf, lineMask(W, H, l.pts.map(tf), (l.ridge ? 1.6 : 0.9) * pen, l.closed), l.ridge ? amber : cyan, l.ridge ? 0.85 : 0.5);
  }
}
/** A decal as it will be built: fill, hazard stripes, lettering in the stroke font. */
function drawDecal(buf, p, loops, m, base, ctx) {
  const { W, H, pen } = ctx, d = p.deco;
  if (d.fill) paintInto(buf, m, base, 1);
  const xs = loops[0].map((q) => q[0]), ys = loops[0].map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (d.pattern === 'hazard') {
    const c2 = d.color2 ? hexRGB(d.color2) : [0.08, 0.08, 0.09], s = Math.max(3, Math.min(x1 - x0, y1 - y0) / 2.5);
    const st = new Float32Array(W * H);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) { const t = ((x + y) / s) % 2; st[y * W + x] = clamp01(Math.min(t, 2 - t) * s - s / 2 + 0.5) > 0.5 ? m[y * W + x] : 0; }
    paintInto(buf, st, c2, 1);
  }
  if (d.text) {
    const h = Math.min((y1 - y0) * 0.6, ((x1 - x0) * 0.9) / Math.max(1, (String(d.text).length * 6 - 2) / 6));
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + h / 2, rot = (d.text_rot ?? 0) * D2R;
    const lines = textLines(d.text, [cx, cy], h, 'center').map((L) => L.map(([x, y]) => [cx + (x - cx) * Math.cos(rot) + (y - (cy - h / 2)) * Math.sin(rot), cy - h / 2 - (x - cx) * Math.sin(rot) + (y - (cy - h / 2)) * Math.cos(rot)]));
    for (const L of lines) paintInto(buf, lineMask(W, H, L, Math.max(0.8, h * 0.13), false), hexRGB(d.text_color ?? '#1a1c20'), 1);
  }
  paintInto(buf, lineMask(W, H, loops[0], 0.8 * pen, true), [0.07, 0.08, 0.1], 0.5);
}

// ---------- concept paint ----------
function regionLoops(spec, ctx, what = 'region') {
  if (typeof spec === 'string') {
    const r = ctx.reg.get(spec);
    if (!r) throw new Error(`no region "${spec}": use a path id drawn in this view, a form face "f:<id>", an earlier paint id, or [[u,v],..]`);
    return r;
  }
  if (Array.isArray(spec)) return { loops: [expandPts(spec, what)] };
  if (spec && typeof spec === 'object' && Array.isArray(spec.pts)) return { loops: [expandPts(spec.pts, what), ...(spec.holes ?? []).map((h) => expandPts(h, what))] };
  throw new Error(`${what} must be [[u,v],..] metres, {pts, holes?} or the id of a region`);
}
function regionMask(spec, ctx) { const r = regionLoops(spec, ctx); return maskOf(ctx.W, ctx.H, r.loops.map((L) => L.map(ctx.tf))); }
const toneT = (t) => (typeof t === 'string' ? (TONES[t] ?? (() => { throw new Error(`tone must be ${Object.keys(TONES).join(', ')} or 0..1`); })()) : clamp01(t));
function colOf(c, ctx, fallback) {
  const role = c.col ?? c.color ?? fallback ?? 'shell';
  if (Array.isArray(role)) return role.map((x) => x / 255);
  if (typeof role === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(role)) return hexRGB(role);
  return hexRGB(materialFields(role, ctx.mats ?? {}).color);
}
function runCmd(c, ctx, layer, layers) {
  const { W, H, tf, k, Lv, pen } = ctx, buf = layer.buf;
  const clip = c.clip ? regionMask(c.clip, ctx) : null, a = c.a ?? 1, blend = c.blend ?? 'normal', seed = fin(c.seed) ? c.seed : 1;
  const reg = (spec, what) => { const r = regionLoops(spec, ctx, what); const loops = r.loops.map((L) => L.map(tf)); return { r, loops, m: maskOf(W, H, loops) }; };
  const save = (loops) => { if (c.id) ctx.reg.set(c.id, { loops }); };
  switch (c._k) {
    case 'fill': {
      const { r, loops, m } = reg(c.fill, 'fill');
      const base = colOf(c, ctx, r.material ?? (c.glass ? 'glass' : undefined));
      const shade = c.shade ?? (c.n || r.n ? 'light' : c.grad ? 'grad' : 'flat');
      if (c.glass) { glassFill(buf, m, loops, base, a, ctx, seed); break; }
      if (shade === 'flat') paintInto(buf, m, c.tone !== undefined ? toneOf(base, toneT(c.tone)) : base, a, blend, clip);
      else if (shade === 'light') { const n = norm(c.n ?? r.n ?? [0, 0, 1]); paintInto(buf, m, toneOf(base, lit(n, Lv)), a, blend, clip); }
      else if (shade === 'grad') {
        const g = c.grad ?? {}, xs = r.loops[0].map((q) => q[0]), ys = r.loops[0].map((q) => q[1]);
        const from = tf(g.from ?? [(Math.min(...xs) + Math.max(...xs)) / 2, Math.max(...ys)]), to = tf(g.to ?? [(Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys)]);
        const t0 = toneT(g.tones?.[0] ?? 'light'), t1 = toneT(g.tones?.[1] ?? 'dark'), dx = to[0] - from[0], dy = to[1] - from[1], L2 = dx * dx + dy * dy || 1;
        paintInto(buf, m, (i) => { const x = (i % W) + 0.5, y = Math.floor(i / W) + 0.5; const t = g.radial ? Math.min(1, Math.hypot(x - from[0], y - from[1]) / Math.sqrt(L2)) : clamp01(((x - from[0]) * dx + (y - from[1]) * dy) / L2); return toneOf(base, t0 + (t1 - t0) * t); }, a, blend, clip);
      } else {
        // the rounded surface is computed in metres on the region's own raster, so every view and zoom agrees
        const D = domeField(r.loops, fin(c.bulge) ? c.bulge : 0), un = ctx.untf;
        if (shade === 'smooth') {
          const spec = c.spec ?? 0.2, Hh = norm([Lv[0], Lv[1], Lv[2] + 1]);
          paintInto(buf, m, (i) => { const n = D.at(un([(i % W) + 0.5, Math.floor(i / W) + 0.5])); const col = toneOf(base, lit(n, Lv)); const s = spec * Math.pow(Math.max(0, n[0] * Hh[0] + n[1] * Hh[1] + n[2] * Hh[2]), 30); return [Math.min(1, col[0] + s), Math.min(1, col[1] + s), Math.min(1, col[2] + s)]; }, a, blend, clip);
        } else { // facet: one flat tone per facet (auto irregular facets, or the drawn ones), placed in metres
          let Pm, tris;
          if (Array.isArray(c.facets)) { Pm = []; tris = []; c.facets.forEach((f, j) => { const poly = expandPts(f, `facets[${j}]`), b = Pm.length; Pm.push(...poly); for (let q = 1; q + 1 < poly.length; q++) tris.push([b, b + q, b + q + 1]); }); }
          else {
            const am = Math.abs(r.loops.reduce((s2, Lp, li) => s2 + (li ? -1 : 1) * Math.abs(area2m(Lp)), 0)), n = fin(c.facets) ? Math.max(4, Math.min(2000, c.facets)) : fin(c.size) && c.size > 0 ? Math.min(2000, Math.max(4, am / c.size ** 2)) : 30;
            Pm = facetPointsM(r.loops, Math.sqrt(am / n), seed); tris = delaunay(Pm);
          }
          const P = Pm.map(tf), idx = triangleIndex(W, H, P, tris), tone = new Float32Array(tris.length), jit = c.jitter ?? 0.25;
          tris.forEach((t, j) => {
            const nd = D.at([(Pm[t[0]][0] + Pm[t[1]][0] + Pm[t[2]][0]) / 3, (Pm[t[0]][1] + Pm[t[1]][1] + Pm[t[2]][1]) / 3]);
            tone[j] = lit(norm([nd[0] + (hash3(j, 1, seed) - 0.5) * jit, nd[1] + (hash3(j, 2, seed) - 0.5) * jit, nd[2]]), Lv);
          });
          // pixels no facet covers (AA rim) take the nearest facet to the left / above
          let last = 0;
          paintInto(buf, m, (i) => { const j = idx[i]; if (j >= 0) last = j; return toneOf(base, tone[j >= 0 ? j : last] ?? 0.6); }, a, blend, clip);
          if (c.edges) for (const t of tris) paintInto(buf, lineMask(W, H, [P[t[0]], P[t[1]], P[t[2]]], 0.6 * pen, true), toneOf(base, 0.95), 0.25 * (typeof c.edges === 'number' ? c.edges : 1), 'normal', m);
        }
      }
      if (fin(c.glow)) glowPass(buf, m, base, c.glow * k, a, W, H);
      save(r.loops);
      break;
    }
    case 'brush': {
      const pts = expandPts(c.pts, 'pts').map(tf), w = Array.isArray(c.w) ? c.w.map((x) => x * k) : (c.w ?? 0.02) * k;
      if (c.brush === 'smudge') { smudge(layer, pts, w, c.strength ?? 0.6); break; }
      const m = brushMask(W, H, c.brush === 'erase' ? 'hard' : c.brush, pts, w, { taper: c.taper ?? (c.brush === 'hard' || c.brush === 'marker' || c.brush === 'erase' ? 'none' : 'both'), flow: c.flow ?? 0.12, angle: c.angle ?? 45 });
      if (c.brush === 'erase') { paintInto(buf, m, null, a, 'erase', clip); break; }
      const base = colOf(c, ctx, 'shell');
      paintInto(buf, m, c.tone !== undefined ? toneOf(base, toneT(c.tone)) : base, a, blend, clip);
      break;
    }
    case 'line': {
      const st = LINE_KINDS[c.kind ?? 'outline'], pts = expandPts(c.line, 'line').map(tf), w = (c.w ?? st.w) * pen;
      let m = new Float32Array(W * H);
      for (const s of st.dash ? dashed(pts, st.dash.map((d) => d * pen), !!c.closed) : [pts]) { const q = lineMask(W, H, s, w, !!c.closed && !st.dash); for (let i = 0; i < m.length; i++) if (q[i] > m[i]) m[i] = q[i]; }
      if (st.soft) blurMask(m, W, H, Math.max(1, w / 2));
      paintInto(buf, m, c.col || c.color ? colOf(c, ctx) : hexRGB(st.col), (c.a ?? st.a), blend, clip);
      break;
    }
    case 'hatch': {
      const { loops, m } = reg(c.hatch, 'hatch');
      const gap = Math.max(2, (c.gap ?? 0.02) * k), xs = loops.flat().map((q) => q[0]), ys = loops.flat().map((q) => q[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, R = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + gap;
      const hm = new Float32Array(W * H);
      for (const ang of c.cross ? [c.angle ?? 45, (c.angle ?? 45) + 90] : [c.angle ?? 45]) {
        const d = [Math.cos(ang * D2R), -Math.sin(ang * D2R)], nrm = [-d[1], d[0]];
        for (let s = -R; s <= R; s += gap) { const q = lineMask(W, H, [[cx + nrm[0] * s - d[0] * R, cy + nrm[1] * s - d[1] * R], [cx + nrm[0] * s + d[0] * R, cy + nrm[1] * s + d[1] * R]], (c.w ?? 1) * pen); for (let i = 0; i < hm.length; i++) if (q[i] > hm[i]) hm[i] = q[i]; }
      }
      for (let i = 0; i < hm.length; i++) hm[i] *= m[i];
      paintInto(buf, hm, c.col || c.color || c.tone !== undefined ? toneOf(colOf(c, ctx, 'core'), toneT(c.tone ?? 'mid')) : [0.1, 0.11, 0.13], c.a ?? 0.7, blend, clip);
      break;
    }
    case 'stamp': {
      const region = c.in ?? (Array.isArray(c.at) && fin(c.r) ? [{ c: c.at, r: c.r, a0: 0, a1: 360, n: 24 }] : null);
      if (!region) throw new Error('a stamp needs in:<region> or at:[u,v] + r');
      const { m, loops } = reg(region, 'in'), sc = Math.max(1.5, (c.scale ?? 0.03) * k), amt = c.amount ?? 0.5;
      const base = c.col || c.color ? colOf(c, ctx) : c.stamp === 'scratch' ? [0.92, 0.93, 0.95] : [0.06, 0.06, 0.07];
      const sm = new Float32Array(W * H);
      if (c.stamp === 'noise') for (let i = 0; i < sm.length; i++) { if (m[i] > 0) sm[i] = m[i] * clamp01((fbm(i % W, Math.floor(i / W), sc, seed) - 0.5) * 2 * amt + 0.5 * amt); }
      else if (c.stamp === 'grime') {
        const d = insideDistance(m, W, H), ys = loops.flat().map((q) => q[1]), yb = Math.max(...ys), yt = Math.min(...ys);
        for (let i = 0; i < sm.length; i++) { if (m[i] <= 0) continue; const y = Math.floor(i / W), low = clamp01((y - yt) / Math.max(1, yb - yt)), edge = clamp01(1 - d[i] / (sc * 3)), nz = fbm(i % W, y, sc, seed, 4); sm[i] = m[i] * clamp01((nz - 0.62 + 0.3 * low + 0.25 * edge) * 2) * amt; }
      } else {
        const xs = loops.flat().map((q) => q[0]), ys = loops.flat().map((q) => q[1]), bx = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const n = Math.round((c.n ?? 40) * amt * 2);
        for (let j = 0; j < n; j++) {
          const x = bx[0] + hash3(j, 11, seed) * (bx[2] - bx[0]), y = bx[1] + hash3(j, 12, seed) * (bx[3] - bx[1]);
          const i = Math.min(H - 1, Math.max(0, Math.floor(y))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)));
          if (m[i] < 0.5) continue;
          const q = c.stamp === 'scratch' ? (() => { const ang = (c.angle ?? hash3(j, 13, seed) * 180) * D2R + (hash3(j, 14, seed) - 0.5) * 0.6, L = sc * (0.5 + hash3(j, 15, seed) * 1.5); return lineMask(W, H, [[x, y], [x + Math.cos(ang) * L, y - Math.sin(ang) * L]], 0.7 * pen); })() : brushMask(W, H, 'soft', [[x, y]], sc * (0.3 + hash3(j, 16, seed) * 0.5));
          for (let p = 0; p < sm.length; p++) if (q[p] > sm[p]) sm[p] = q[p] * m[p];
        }
      }
      paintInto(buf, sm, base, a, c.blend ?? (c.stamp === 'scratch' ? 'screen' : 'normal'), clip);
      break;
    }
    case 'shadow': {
      const { r, m } = reg(c.of ?? c.shadow_of, 'of');
      const xs = r.loops[0].map((q) => q[0]), ys = r.loops[0].map((q) => q[1]), diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const contact = c.shadow === 'contact', L2 = Math.hypot(Lv[0], Lv[1]) || 1;
      const dir = c.dir ?? (contact ? [0, -diag * 0.015] : [(-Lv[0] / L2) * diag * 0.05, (-Lv[1] / L2) * diag * 0.05]);
      const sx = dir[0] * k, sy = -dir[1] * k, sm = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = Math.round(x - sx), Y = Math.round(y - sy); if (X >= 0 && Y >= 0 && X < W && Y < H) sm[y * W + x] = m[Y * W + X]; }
      blurMask(sm, W, H, Math.max(1, (c.soft ?? (contact ? diag * 0.01 : diag * 0.025)) * k));
      const on = c.on ? regionMask(c.on, ctx) : null;
      if (on) for (let i = 0; i < sm.length; i++) sm[i] *= on[i];
      paintInto(buf, sm, c.col || c.color ? colOf(c, ctx) : [0.05, 0.06, 0.1], c.a ?? (contact ? 0.7 : 0.45), c.blend ?? 'multiply', clip);
      break;
    }
    case 'ao': {
      const { r, m } = reg(c.ao, 'ao'), d = insideDistance(m, W, H);
      const xs = r.loops[0].map((q) => q[0]), ys = r.loops[0].map((q) => q[1]), w = Math.max(1.5, (c.w ?? Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.12) * k);
      const am = new Float32Array(W * H);
      for (let i = 0; i < am.length; i++) if (m[i] > 0) { const t = clamp01(1 - d[i] / w); am[i] = m[i] * t * t; }
      paintInto(buf, am, c.col || c.color ? colOf(c, ctx) : [0.04, 0.05, 0.08], c.a ?? 0.65, c.blend ?? 'multiply', clip);
      break;
    }
    case 'rim': {
      const { m } = reg(c.rim, 'rim'), w = Math.max(1.5, (c.w ?? 0.01) * k), D = domeNormals(m, W, H, w * 2);
      const back = c.side === 'back', L2 = Math.hypot(Lv[0], Lv[1]) || 1, lx = (back ? -Lv[0] : Lv[0]) / L2, ly = (back ? -Lv[1] : Lv[1]) / L2;
      const rm = new Float32Array(W * H);
      for (let i = 0; i < rm.length; i++) if (m[i] > 0 && D.d[i] < w) { const f = Math.hypot(D.nx[i], D.ny[i]) || 1; rm[i] = m[i] * (1 - D.d[i] / w) * clamp01((D.nx[i] * lx + D.ny[i] * ly) / f); }
      paintInto(buf, rm, c.col || c.color ? colOf(c, ctx) : [1, 0.98, 0.94], c.a ?? 0.8, c.blend ?? 'screen', clip);
      break;
    }
    case 'glow': {
      const { m } = reg(c.glow, 'glow'), base = colOf(c, ctx, 'emissive');
      glowPass(buf, m, base, (c.r ?? 0.03) * k, a, W, H);
      paintInto(buf, m, base.map((x) => Math.min(1, x * 1.15 + 0.2)), a, 'normal', clip);
      break;
    }
    case 'swatch': {
      const s = c.swatch ?? {}, at = tf(c.at ?? [0, 0]), base = colOf({ col: s.col ?? s.color }, ctx, 'shell'), rr = 15 * pen;
      if (Array.isArray(c.to)) paintInto(buf, lineMask(W, H, [at, tf(c.to)], 1 * pen), [0.85, 0.87, 0.9], 0.8);
      const ball = maskOf(W, H, [Array.from({ length: 32 }, (_, j) => [at[0] + rr * Math.cos((j / 32) * 2 * Math.PI), at[1] + rr * Math.sin((j / 32) * 2 * Math.PI)])]);
      const rough = fin(s.rough) ? s.rough : 0.5, metal = fin(s.metal) ? s.metal : 0, Hh = norm([Lv[0], Lv[1], Lv[2] + 1]);
      paintInto(buf, ball, (i) => { const x = ((i % W) + 0.5 - at[0]) / rr, y = -((Math.floor(i / W) + 0.5) - at[1]) / rr, z = Math.sqrt(Math.max(0, 1 - x * x - y * y)), n = [x, y, z]; const dif = toneOf(base.map((q) => q * (1 - metal * 0.5)), lit(n, Lv)); const sp = (1 - rough) * Math.pow(Math.max(0, dot(n, Hh)), 4 + (1 - rough) * 80) * (metal ? 1.2 : 0.7); const tint = metal ? base : [1, 1, 1]; return dif.map((q, j) => Math.min(1, q + sp * tint[j])); }, 1);
      ctx.labels.push({ text: `${s.note ?? ''} R${rough} M${metal}`.trim(), at: [(c.at ?? [0, 0])[0], (c.at ?? [0, 0])[1]], col: '#e6e9ee', dx: rr + 4, small: true, fixed: true });
      break;
    }
    case 'text': ctx.labels.push({ text: String(c.text), at: c.at ?? [0, 0], col: c.col ?? c.color ?? '#e6e9ee', h: c.h, fixed: true }); break;
    default: break;
  }
}
const area2m = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const inLoops = (q, loops) => loops.reduce((n, Lp) => n + (inside(q, Lp) ? 1 : 0), 0) % 2 === 1;
/** Rounded-surface normals of a region in metres: {at([u,v]) -> [nx, ny, nz]} (view space). */
function domeField(loops, bulge) {
  const xs = loops.flat().map((q) => q[0]), ys = loops.flat().map((q) => q[1]), u0 = Math.min(...xs), v0 = Math.min(...ys), u1 = Math.max(...xs), v1 = Math.max(...ys);
  const res = 400 / Math.max(1e-6, u1 - u0, v1 - v0), Wd = Math.ceil((u1 - u0) * res) + 5, Hd = Math.ceil((v1 - v0) * res) + 5;
  const tfd = ([u, v]) => [2 + (u - u0) * res, 2 + (v1 - v) * res];
  const D = domeNormals(maskOf(Wd, Hd, loops.map((Lp) => Lp.map(tfd))), Wd, Hd, bulge > 0 ? bulge * res : 0);
  return { at: (q) => { const [x, y] = tfd(q), X = Math.floor(x), Y = Math.floor(y); if (X < 0 || Y < 0 || X >= Wd || Y >= Hd) return [0, 0, 1]; const i = Y * Wd + X; return [D.nx[i], D.ny[i], D.nz[i]]; } };
}
/** Irregular facet points of a region (metres): a jittered grid at spacing s plus samples along its outlines. */
function facetPointsM(loops, s, seed) {
  const xs = loops.flat().map((q) => q[0]), ys = loops.flat().map((q) => q[1]), u0 = Math.min(...xs), v0 = Math.min(...ys), P = [];
  for (let iy = 0; v0 + (iy + 0.5) * s < Math.max(...ys); iy++) for (let ix = 0; u0 + (ix + 0.5) * s < Math.max(...xs); ix++) {
    const q = [u0 + (ix + 0.5 + (hash3(ix, iy, seed) - 0.5) * 0.8) * s, v0 + (iy + 0.5 + (hash3(iy, ix, seed + 7) - 0.5) * 0.8) * s];
    if (inLoops(q, loops)) P.push(q);
  }
  for (const Lp of loops) for (let i = 0; i < Lp.length; i++) { const a = Lp[i], b = Lp[(i + 1) % Lp.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / s)); for (let k2 = 0; k2 < n; k2++) P.push([a[0] + ((b[0] - a[0]) * k2) / n, a[1] + ((b[1] - a[1]) * k2) / n]); }
  return P;
}
function glassFill(buf, m, loops, base, a, ctx, seed) {
  const { W, H, pen } = ctx, ys = loops[0].map((q) => q[1]), xs = loops[0].map((q) => q[0]), y0 = Math.min(...ys), y1 = Math.max(...ys), x0 = Math.min(...xs), x1 = Math.max(...xs);
  paintInto(buf, m, (i) => toneOf(base, 0.85 - 0.6 * clamp01((Math.floor(i / W) - y0) / Math.max(1, y1 - y0))), 0.7 * a);
  const w = Math.max(2, (x1 - x0) * 0.08);
  for (const [f, ww] of [[0.3 + hash3(1, 2, seed) * 0.1, w], [0.48 + hash3(3, 4, seed) * 0.1, w * 0.4]]) {
    const cx = x0 + (x1 - x0) * f, sm = lineMask(W, H, [[cx - (y1 - y0) * 0.4, y1], [cx + (y1 - y0) * 0.4, y0]], ww);
    blurMask(sm, W, H, Math.max(1, ww * 0.25));
    for (let i = 0; i < sm.length; i++) sm[i] *= m[i];
    paintInto(buf, sm, [1, 1, 1], 0.35 * a, 'screen');
  }
  paintInto(buf, lineMask(W, H, loops[0], 1.2 * pen, true), toneOf(base, 0.2), 0.8);
}
function glowPass(buf, m, col, r, a, W, H) {
  const g = Float32Array.from(m);
  blurMask(g, W, H, Math.max(1, r));
  paintInto(buf, g, col, Math.min(1, 1.6 * a), 'add');
}
/** Labels placed without overlap: right, left, above, below, then pushed down. */
function drawLabel(buf, ctx, t) {
  const { W, H, tf, pen } = ctx, h = (t.h ? t.h * ctx.k : t.small ? 8 : 10) * pen, w = (String(t.text).length * 6 - 2) / 6 * h;
  const p = tf(t.at), placed = (ctx.placed ??= []);
  const cands = t.fixed ? [[p[0] + (t.dx ?? 0), p[1] + h / 2]] : [[p[0] + 6, p[1] - 4], [p[0] - w - 6, p[1] - 4], [p[0] - w / 2, p[1] - 8], [p[0] - w / 2, p[1] + h + 8]];
  for (let s = 1; s < 8; s++) cands.push([p[0] + 6, p[1] - 4 + s * (h + 4)], [p[0] + 6, p[1] - 4 - s * (h + 4)]);
  const hit = (x, y) => placed.some((r) => x < r[2] && x + w > r[0] && y - h < r[3] && y > r[1]) || x < 0 || y - h < 0 || x + w > W || y > H;
  const at = cands.find(([x, y]) => !hit(x, y)) ?? cands[0];
  placed.push([at[0] - 2, at[1] - h - 2, at[0] + w + 2, at[1] + 2]);
  if (!t.fixed && Math.hypot(at[0] - p[0], at[1] - p[1]) > h * 2.5) paintInto(buf, lineMask(W, H, [p, [at[0], at[1] - h / 2]], 0.7 * pen), hexRGB(t.col), 0.5);
  label(buf, ctx, t.text, at, t.col, h);
}
function label(buf, ctx, text, at, col, h = 10 * ctx.pen, bold = false) {
  const L = textLines(text, at, h, 'left'), m = new Float32Array(ctx.W * ctx.H);
  for (const s of L) { const q = lineMask(ctx.W, ctx.H, s, Math.max(1, h * (bold ? 0.16 : 0.12)), false); for (let i = 0; i < m.length; i++) if (q[i] > m[i]) m[i] = q[i]; }
  const halo = blurMask(Float32Array.from(m), ctx.W, ctx.H, 1);
  paintInto(buf, halo, [0.05, 0.06, 0.08], 0.7);
  paintInto(buf, m, hexRGB(col), 1);
}

// ---------- clay render of the built model ----------
/** Z-buffered, flat-lit grey render of triangles (metres) through a view camera. -> {buf (straight rgb), mask, depth, lum} */
export function clayRender(T, C, tf, W, H, Lv) {
  const buf = new Float32Array(W * H * 4), mask = new Float32Array(W * H), zb = new Float32Array(W * H).fill(-Infinity), lum = new Float32Array(W * H);
  const base = [0.72, 0.74, 0.77];
  for (let t = 0; t < T.length; t += 9) {
    const P = [[T[t], T[t + 1], T[t + 2]], [T[t + 3], T[t + 4], T[t + 5]], [T[t + 6], T[t + 7], T[t + 8]]];
    if (C.clip) { const cx = [(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3, (P[0][2] + P[1][2] + P[2][2]) / 3]; if (clipped(C, cx)) continue; }
    const q = P.map((p) => project(C, p)); if (q.some((x) => !x[3])) continue;
    const s = q.map((x) => tf([x[0], x[1]]));
    let n = norm(cross(sub(P[1], P[0]), sub(P[2], P[0])));
    const toCam = C.persp ? norm(sub(C.eye, P[0])) : C.zc;
    if (dot(n, toCam) < 0) n = n.map((x) => -x);
    const col = toneOf(base, lit([dot(n, C.xc), dot(n, C.yc), dot(n, C.zc)], Lv)), L = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2];
    const x0 = Math.max(0, Math.floor(Math.min(s[0][0], s[1][0], s[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(s[0][0], s[1][0], s[2][0]))), y0 = Math.max(0, Math.floor(Math.min(s[0][1], s[1][1], s[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(s[0][1], s[1][1], s[2][1])));
    const area = (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[2][0] - s[0][0]) * (s[1][1] - s[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((s[1][0] - px) * (s[2][1] - py) - (s[2][0] - px) * (s[1][1] - py)) / area, w1 = ((s[2][0] - px) * (s[0][1] - py) - (s[0][0] - px) * (s[2][1] - py)) / area, w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const z = w0 * q[0][2] + w1 * q[1][2] + w2 * q[2][2], i = y * W + x;
      if (z <= zb[i]) continue;
      zb[i] = z; mask[i] = 1; buf[i * 4] = col[0]; buf[i * 4 + 1] = col[1]; buf[i * 4 + 2] = col[2]; buf[i * 4 + 3] = 1; lum[i] = L;
    }
  }
  return { buf, mask, depth: zb, lum };
}

// ---------- review and compare ----------
function sobel(lum, W, H) {
  const e = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, gx = lum[i - W + 1] + 2 * lum[i + 1] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - 1] - lum[i + W - 1], gy = lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - W] - lum[i - W + 1];
    e[i] = Math.hypot(gx, gy);
  }
  return e;
}
const dilate = (m, W, H, r) => { const o = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (!m[y * W + x]) continue; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) o[Y * W + X] = 1; } } return o; };
const lumOf = (buf, i) => { const a = buf[i * 4 + 3]; return a > 0 ? (0.299 * buf[i * 4] + 0.587 * buf[i * 4 + 1] + 0.114 * buf[i * 4 + 2]) / a : 0; };
/** Regions (view metres) of a pixel set, grouped on a coarse grid. */
function regionsOf(bits, W, H, cell, untf, min = 3) {
  const gw = Math.ceil(W / cell), gh = Math.ceil(H / cell), g = new Int32Array(gw * gh);
  for (let i = 0; i < bits.length; i++) if (bits[i]) g[Math.floor(Math.floor(i / W) / cell) * gw + Math.floor((i % W) / cell)]++;
  const seen = new Uint8Array(gw * gh), out = [];
  for (let s = 0; s < g.length; s++) {
    if (seen[s] || g[s] < min) continue;
    const st = [s]; seen[s] = 1; let px = 0, bx = [Infinity, Infinity, -Infinity, -Infinity];
    while (st.length) { const c = st.pop(), cx = c % gw, cy = Math.floor(c / gw); px += g[c]; bx = [Math.min(bx[0], cx), Math.min(bx[1], cy), Math.max(bx[2], cx), Math.max(bx[3], cy)]; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = cx + dx, Y = cy + dy, n = Y * gw + X; if (X >= 0 && Y >= 0 && X < gw && Y < gh && !seen[n] && g[n] >= min) { seen[n] = 1; st.push(n); } } }
    const a = untf([bx[0] * cell, (bx[3] + 1) * cell]), b = untf([(bx[2] + 1) * cell, bx[1] * cell]);
    out.push({ box_m: [a[0], a[1], b[0], b[1]].map((v) => Math.round(v * 1000) / 1000), px });
  }
  return out.sort((p, q) => q.px - p.px);
}
const untfOf = (cell) => { const { frame, k, W, pad, lab } = cell; const ox = pad + Math.max(0, (W - 2 * pad - (frame[2] - frame[0]) * k) / 2); return ([x, y]) => [frame[0] + (x - ox) / k, frame[3] - (y - lab - pad) / k]; };
/**
 * Review of the concept paint against the construction, per painted view: painted area with no construction behind it
 * (a part with no path / form), and painted edges inside the construction that no outline / ridge explains (facets,
 * recesses, panels still to be made buildable).
 */
export function reviewSheet(bp, o = {}) {
  const S = normSheet(bp, { T: o.T });
  const L = layout(S, { width: Math.min(S.width, 1024) });
  const out = [];
  for (const c of L.cells) {
    if (!c.v.paint.length) continue;
    const r = renderView(S, c, { show: 'concept', T: o.T });
    const { W, H } = c, cov = new Float32Array(W * H), edges = new Uint8Array(W * H);
    for (const p of r.cons.polys) if (p.op !== 'cut') { const m = maskOf(W, H, p.loops.map((Lp) => Lp.map(r.ctx.tf))); for (let i = 0; i < cov.length; i++) if (m[i] > cov[i]) cov[i] = m[i]; for (const Lp of p.loops) { const q = lineMask(W, H, Lp.map(r.ctx.tf), 1, true); for (let i = 0; i < q.length; i++) if (q[i] > 0.3) edges[i] = 1; } }
    for (const l of r.cons.lines) { const q = lineMask(W, H, l.pts.map(r.ctx.tf), 1, !!l.closed); for (let i = 0; i < q.length; i++) if (q[i] > 0.3) edges[i] = 1; }
    const lum = new Float32Array(W * H), al = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { lum[i] = lumOf(r.concept, i); al[i] = r.concept[i * 4 + 3]; }
    blurMask(lum, W, H, Math.max(1, Math.round(W / 300)));
    const covD = dilate(Array.from(cov, (x) => (x > 0.5 ? 1 : 0)), W, H, 2), edD = dilate(edges, W, H, 3), e = sobel(lum, W, H);
    const bare = new Uint8Array(W * H), loose = new Uint8Array(W * H);
    let painted = 0;
    for (let i = 0; i < W * H; i++) { if (al[i] > 0.5) painted++; if (al[i] > 0.5 && !covD[i]) bare[i] = 1; if (al[i] > 0.5 && cov[i] > 0.5 && e[i] > 0.35 && !edD[i]) loose[i] = 1; }
    const untf = untfOf(c), cell = Math.max(8, Math.round(W / 48));
    const b = regionsOf(bare, W, H, cell, untf, Math.round(cell * cell * 0.25)).slice(0, 6), l2 = regionsOf(loose, W, H, cell, untf, Math.max(3, Math.round(cell * 0.6))).slice(0, 6);
    const hasCons = r.cons.polys.length > 0;
    out.push({
      view: c.v.id, painted_px: painted, construction: hasCons ? 'yes' : 'none',
      unbuilt: b.map((x) => ({ box_m: x.box_m, what: 'painted, no path or form behind it' })),
      unexplained_edges: l2.map((x) => ({ box_m: x.box_m, what: 'painted edges (facets, recesses, panels) with no outline or ridge' })),
      hint: !hasCons ? `nothing buildable projects into "${c.v.id}": add form points / faces / ridges (any camera), or draw paths in the side / top / front view` : b.length || l2.length ? 'make each box buildable: a path (add / cut / pocket / groove) in a named view, or form faces and ridges' : 'every painted shape has construction behind it',
    });
  }
  return out;
}
/**
 * compare views:["sheet:<id>"]: the model rendered from the view's camera against its painted concept (silhouette
 * IoU, tone correlation, edge F1) and against an image underlay (edge F1, tone). -> {views, image: {width, height, data}}
 */
export function compareSheet(bp, T, ids, o = {}) {
  const S = normSheet(bp, { T });
  const panels = [], res = [];
  for (const id of ids) {
    const v = S.views.find((x) => x.id === id);
    if (!v) throw new Error(`compare: the sheet has no view "${id}" (views: ${S.views.map((x) => x.id).join(', ')})`);
    const L = layout(S, { width: o.size ?? 768, only: id }), c = L.cells[0];
    const r = renderView(S, c, { show: 'concept', T, images: o.images });
    const ctx = r.ctx, { W, H } = c, Lv = ctx.Lv, cl = clayRender(T, v.C, ctx.tf, W, H, Lv);
    const conceptA = new Float32Array(W * H), conceptL = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) { conceptA[i] = r.concept[i * 4 + 3]; conceptL[i] = lumOf(r.concept, i); }
    // a view with no paint compares against its construction fill
    if (!v.paint.length) { const b2 = new Float32Array(W * H * 4); drawConstruction(b2, r.cons, ctx, 'fill'); for (let i = 0; i < W * H; i++) { conceptA[i] = b2[i * 4 + 3]; conceptL[i] = lumOf(b2, i); } }
    let I = 0, U = 0, n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
    for (let i = 0; i < W * H; i++) { const A = conceptA[i] > 0.5, B = cl.mask[i] > 0.5; if (A && B) { I++; const x = conceptL[i], y = cl.lum[i]; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; } if (A || B) U++; }
    const iou = U ? I / U : 0, cov2 = n ? sab / n - (sa / n) * (sb / n) : 0, va = n ? saa / n - (sa / n) ** 2 : 0, vb = n ? sbb / n - (sb / n) ** 2 : 0, tone = va > 1e-9 && vb > 1e-9 ? cov2 / Math.sqrt(va * vb) : 0;
    const eA = sobel(conceptL, W, H), eB = sobel(cl.lum, W, H), EA = eA.map((x) => (x > 0.3 ? 1 : 0)), EB = eB.map((x) => (x > 0.3 ? 1 : 0));
    const f1 = edgeF1(EA, EB, W, H);
    const missing = new Uint8Array(W * H), extra = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) { if (conceptA[i] > 0.5 && cl.mask[i] <= 0.5) missing[i] = 1; if (cl.mask[i] > 0.5 && conceptA[i] <= 0.5) extra[i] = 1; }
    const untf = untfOf(c), cell = Math.max(8, Math.round(W / 40));
    const regions = [...regionsOf(missing, W, H, cell, untf, cell * 2).slice(0, 4).map((x) => ({ ...x, what: 'model missing (painted, not built)' })), ...regionsOf(extra, W, H, cell, untf, cell * 2).slice(0, 4).map((x) => ({ ...x, what: 'model extra (built, not painted)' }))].map(({ px, ...x }) => x);
    const entry = { view: id, iou: r3(iou), tone: r3(tone), edges_f1: r3(f1), regions };
    // against an image underlay: edge agreement and tone where the model is
    if (v.underlay && (v.underlay.image || v.underlay.canvas) && o.images?.[v.underlay.image ?? v.underlay.canvas]) {
      const ub = new Float32Array(W * H * 4), img0 = o.images[v.underlay.image ?? v.underlay.canvas], img = v.underlay.flip ? flipImage(img0, v.underlay.flip) : img0, fr = c.frame, ox = c.pad + Math.max(0, (W - 2 * c.pad - (fr[2] - fr[0]) * c.k) / 2);
      drawImage(ub, W, H, img, v.underlay.box ? [ctx.tf([v.underlay.box[0], v.underlay.box[3]]), ctx.tf([v.underlay.box[2], v.underlay.box[1]])] : [[ox, c.lab + c.pad], [ox + (fr[2] - fr[0]) * c.k, c.lab + c.pad + (fr[3] - fr[1]) * c.k]], 1);
      const ul = new Float32Array(W * H); for (let i = 0; i < W * H; i++) ul[i] = lumOf(ub, i);
      const eU = sobel(ul, W, H).map((x) => (x > 0.3 ? 1 : 0));
      let m2 = 0, a2 = 0, b2 = 0, aa = 0, bb = 0, ab = 0;
      for (let i = 0; i < W * H; i++) if (cl.mask[i] > 0.5) { const x = ul[i], y = cl.lum[i]; m2++; a2 += x; b2 += y; aa += x * x; bb += y * y; ab += x * y; }
      const cv = m2 ? ab / m2 - (a2 / m2) * (b2 / m2) : 0, v1 = m2 ? aa / m2 - (a2 / m2) ** 2 : 0, v2 = m2 ? bb / m2 - (b2 / m2) ** 2 : 0;
      entry.underlay = { edges_f1: r3(edgeF1(eU, EB, W, H)), tone: r3(v1 > 1e-9 && v2 > 1e-9 ? cv / Math.sqrt(v1 * v2) : 0) };
    }
    entry.hint = iou < 0.85 ? 'the silhouette differs: the regions say where (box_m in view metres)' : tone < 0.5 ? 'silhouette fits; the light and dark areas differ: facets or recesses the paint shows are not built (or face another way)' : f1 < 0.5 ? 'silhouette and tone fit; the edges differ: ridges / panel lines in the paint are not in the model' : 'close: judge the detail by eye side by side';
    res.push(entry);
    // panel: concept | model | overlay
    const P1 = toRGBA(r.concept, W, H, [0.16, 0.17, 0.2]), P2 = toRGBA(cl.buf, W, H, [0.16, 0.17, 0.2]), P3 = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { const A = conceptA[i] > 0.5, B = cl.mask[i] > 0.5, o4 = i * 4; const g = A && B ? [150, 150, 150] : A ? [70, 110, 230] : B ? [225, 70, 60] : [36, 38, 44]; P3.set([...g, 255], o4); if (EA[i] && EB[i]) P3.set([255, 255, 255, 255], o4); else if (EB[i]) P3.set([250, 210, 60, 255], o4); else if (EA[i]) P3.set([60, 230, 230, 255], o4); }
    panels.push([P1, P2, P3].map((d) => ({ width: W, height: H, data: d })));
  }
  const W = Math.max(...panels.map((p) => p[0].width * 3 + 16)), H = panels.reduce((s, p) => s + p[0].height + 8, 0), data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([16, 17, 20, 255], i * 4);
  let y0 = 0;
  for (const row of panels) { row.forEach((im, j) => { const x0 = j * (im.width + 8); for (let y = 0; y < im.height; y++) data.set(im.data.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y0 + y) * W + x0) * 4); }); y0 += row[0].height + 8; }
  return { views: res, image: { width: W, height: H, data } };
}
const r3 = (v) => Math.round(v * 1000) / 1000;
function edgeF1(A, B, W, H) {
  const dA = dilate(A, W, H, 2), dB = dilate(B, W, H, 2);
  let a = 0, b = 0, ta = 0, tb = 0;
  for (let i = 0; i < W * H; i++) { if (A[i]) { a++; if (dB[i]) ta++; } if (B[i]) { b++; if (dA[i]) tb++; } }
  const p = b ? tb / b : 0, rc = a ? ta / a : 0;
  return p + rc > 0 ? (2 * p * rc) / (p + rc) : 0;
}
/** Problems of a stored sheet (validate). */
export function checkSheet(bp) {
  if (bp.sheet === undefined) return [];
  try { const S = normSheet(bp); for (const v of S.views) { const L = layout(S, { width: 512, only: v.id }); renderView(S, L.cells[0], { show: 'concept' }); } return []; } catch (e) { return [e.message]; }
}
