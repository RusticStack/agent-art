// art_model form (FM1): store / merge a form on the model's blueprint, solve cameras and clicked points, apply and
// replay direct edits, convert any other part to editable form data, and see the form over a reference image.
//
// form {name, form?:{..} (replace) | merge?:{points?, masses?, cameras?, picks?} | remove?:{points?, masses?, picks?},
//       edit?:{op, ..}|[..], undo?:n, to_form?:{part, facets?, as?, hide?}, overlay?:{cam, opacity?, wire?, labels?, diff?, size?},
//       report?:true}
import { filterDef, resolveKeys, cuttersOf, convertibleParts } from './model/partfilter.js';
import fs from 'node:fs';
import path from 'node:path';
import { modelDefs } from './modelstore.js';
import { buildForm, massPolys, formMesh, r4, newell, massIdOf, WEAR_AUDIT } from './model/form.js';
import { applyEdit, EDIT_OPS } from './model/formedit.js';
import { resolveDrawnRidge, resolveDrag, resolveSkinDrawings } from './model/formdraw.js';
import { camOf, fitPairs, solvePick, reprojection } from './model/formcam.js';
import { fitCues } from './model/formcues.js';
import { normTrace } from './model/formtrace.js';
import { traceList, traceRemove, retone } from './model/tracestore.js';
import { visibility, visibilityLine, partMasses } from './model/formvisible.js';
import { CLASSES, CLASS_NAMES } from './model/style.js';
import { decodeImage } from './jpeg.js';
import { encodePNG } from './png.js';
import { decimateMesh } from './simplify.js';
import { unitsPerMetre } from './model/style.js';
import { FONT, FONT_H } from './doc.js';
import { meshTris3, featureSegs, imageEdges, dilate } from './model/compare2.js';
import { Mesh } from './model/mesh.js';
import { formSignatures, compactMasses, wantsFull, idList } from './model/replycompact.js';

const D2R = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const clone = (v) => JSON.parse(JSON.stringify(v));
const ORTHO = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };

// ---------- images ----------
const IMG_CACHE = new Map();
export function loadImage(engine, file) {
  if (typeof file !== 'string') throw new Error('image must be a path to a .png or .jpg file');
  const fp = engine && engine.resolvePath ? engine.resolvePath(file, engine.exportDir) : path.resolve(file);
  if (!/\.(png|jpe?g)$/i.test(fp)) throw new Error(`image must be a PNG or JPEG (got ${path.basename(fp)}): convert it first`);
  if (!fs.existsSync(fp)) throw new Error(`image not found: ${fp}`);
  const st = fs.statSync(fp), key = `${fp}|${st.mtimeMs}|${st.size}`;
  let img = IMG_CACHE.get(key);
  if (!img) { img = decodeImage(fs.readFileSync(fp)); IMG_CACHE.clear(); IMG_CACHE.set(key, img); }
  return img;
}

// ---------- cameras + picks ----------
/** Every camera of a form, solved: {name: {cam (camOf), spec (stored camera), fit?}}. P = known points (pairs by id). */
function solveCameras(engine, form, P) {
  const out = {};
  for (const [name, c0] of Object.entries(form.cameras || {})) {
    if (!c0 || typeof c0 !== 'object') throw new Error(`form camera "${name}" must be {image, pos?, look?, fov?, size?, fit?:{pairs}}`);
    let size = c0.size;
    if (!size) { if (!c0.image) throw new Error(`form camera "${name}" needs size:[W,H] or image:"<path>"`); const im = loadImage(engine, c0.image); size = [im.width, im.height]; }
    let spec = { ...c0, size }, fit = null;
    if (c0.fit && Array.isArray(c0.fit.pairs)) {
      const pairs = c0.fit.pairs.map((p, i) => {
        const w = typeof p.world === 'string' ? P.get(p.world) : p.world;
        if (!Array.isArray(w) || w.length !== 3) throw new Error(`form camera "${name}" fit.pairs[${i}].world must be [x,y,z] metres or a known point id (got ${JSON.stringify(p.world)})`);
        if (!Array.isArray(p.image) || p.image.length !== 2) throw new Error(`form camera "${name}" fit.pairs[${i}].image must be [u, v] pixels`);
        return { image: p.image.map(Number), world: w.map(Number) };
      });
      fit = fitPairs(pairs, size[0], size[1], c0.pos && c0.look ? c0 : null, { fov: c0.fit.fov, fix_offset: c0.fit.fix_offset, cropped: c0.fit.cropped, ground: c0.fit.ground, strict: c0.fit.strict !== false });
      spec = { ...spec, ...fit.camera, image: c0.image };
    } else if (c0.fit && c0.fit.from) {
      // X5: no known points: vanishing points, the floor, mirror pairs and one length
      fit = fitCues(c0.fit.from, size[0], size[1], { fov: c0.fit.fov });
      fit.errors_px = fit.residuals_px; fit.offset_mode = fit.offset_mode ?? 'centred (cue fit)';
      spec = { ...spec, ...fit.camera, image: c0.image };
    }
    out[name] = { cam: camOf(spec), spec, fit };
  }
  return out;
}
/**
 * X2: the camera object {pos, look, up, fov, offset, size, image?} of a stored form camera (fitted when it has pairs):
 * the one value preview views, sheet views, look match and compare accept as {fit:"<camera id>"}.
 */
export function solvedCamera(engine, def, id) {
  const form = def?.blueprint?.form, c0 = form?.cameras?.[id];
  if (!c0) throw new Error(`fit:"${id}": no camera "${id}" on model "${def?.name}" (form cameras: ${Object.keys(form?.cameras ?? {}).join(', ') || 'none: form {name, merge:{cameras:{ref:{image, fit:{pairs}}}}} adds one'})`);
  const P = new Map(Object.entries({ ...(form.points || {}), ...(form.solved || {}) }));
  const c = solveCameras(engine, { cameras: { [id]: c0 } }, P)[id];
  const s = c.spec;
  return { pos: c.cam.pos.map(r4), look: (s.look ?? c.cam.pos.map((v, k) => v - c.cam.zc[k])).map(r4), up: s.up ?? c.cam.yc.map(r4), fov: c.cam.fov, offset: s.offset ?? [0, 0], size: s.size, ...(s.image ? { image: s.image } : {}) };
}
/** X2: {fit:"<camera id>"} anywhere a camera object is taken -> that camera object (other values unchanged). */
export function resolveFit(engine, name, v) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.fit !== 'string') return v;
  const { fit, ...rest } = v;
  return { ...solvedCamera(engine, modelDefs(engine).get(name), fit), ...rest };
}
function solvePicks(engine, form, cams) {
  const picks = form.picks || [];
  if (!picks.length) return { solved: new Map(), rows: [] };
  const base = new Map(Object.entries(form.points || {}));
  const solved = new Map(), rows = [];
  const C = Object.fromEntries(Object.entries(cams).map(([k, v]) => [k, v.cam]));
  let surfCache = null;
  const surface = (mid) => {
    if (!surfCache) {
      const b = buildForm({ ...form, picks: undefined }, { allowEmpty: true, extraPoints: solved });
      surfCache = new Map(b.masses.map((m) => [m.id, m.polys.flatMap((p) => { const Q = p.ids.map((id) => b.P.get(id)); const T = []; for (let i = 1; i + 1 < Q.length; i++) T.push([Q[0], Q[i], Q[i + 1]]); return T; })]));
    }
    const T = surfCache.get(mid);
    if (!T) throw new Error(`pick on:{surface:"${mid}"}: no mass "${mid}" (masses: ${[...surfCache.keys()].join(', ')})`);
    return T;
  };
  const all = new Map([...base, ...solved]);
  // surface picks last (they need the other points' masses)
  const order = [...picks.filter((p) => !(p.on && p.on.surface !== undefined)), ...picks.filter((p) => p.on && p.on.surface !== undefined)];
  for (const pk of order) {
    const r = solvePick(pk, C, all, surface);
    solved.set(r.id, r.at); all.set(r.id, r.at);
    rows.push(r);
  }
  return { solved, rows };
}

/** Resolve picks in an edit ({pick:{view|cam, at:[u,v]}}) to the nearest point / face / edge ids. */
function resolvePick(e, built, cams, where) {
  if (!e.pick) return e;
  const pk = e.pick, P = built.P, out = { ...e };
  let proj;
  if (pk.cam !== undefined) { const c = cams[pk.cam]; if (!c) throw new Error(`${where}: pick cam "${pk.cam}" is not in form.cameras`); proj = (X) => { const q = c.cam.project(X); return q ? [q[0], q[1], -q[2]] : null; }; }
  else { const ax = ORTHO[pk.view]; if (!ax) throw new Error(`${where}: pick needs view:"side"|"top"|"front" (u, v in metres as in the blueprint) or cam:"<camera>" (pixels)`); proj = (X) => [X[ax.u], X[ax.v], X[ax.d]]; }
  const [u, v] = pk.at || [];
  if (!Number.isFinite(u) || !Number.isFinite(v)) throw new Error(`${where}: pick.at must be [u, v]`);
  const wants = ['split', 'extrude', 'inset', 'shade', 'delete_face'].includes(e.op) ? 'face' : ['bevel', 'collapse', 'flip_edge'].includes(e.op) ? 'edge' : 'point';
  const ids = new Set(); for (const m of built.masses) for (const p of m.polys) for (const id of p.ids) ids.add(id);
  if (wants === 'point') {
    let best = null, bd = Infinity;
    for (const id of ids) { const q = proj(P.get(id)); if (!q) continue; const dd = Math.hypot(q[0] - u, q[1] - v) - q[2] * 1e-6; if (dd < bd) { bd = dd; best = id; } }
    out.pt = best;
  } else if (wants === 'edge') {
    let best = null, bd = Infinity;
    for (const m of built.masses) for (const p of m.polys) p.ids.forEach((a, i) => {
      const b = p.ids[(i + 1) % p.ids.length], A = proj(P.get(a)), B = proj(P.get(b)); if (!A || !B) return;
      const dx = B[0] - A[0], dy = B[1] - A[1], t = Math.max(0, Math.min(1, ((u - A[0]) * dx + (v - A[1]) * dy) / (dx * dx + dy * dy || 1)));
      const dd = Math.hypot(A[0] + dx * t - u, A[1] + dy * t - v); if (dd < bd) { bd = dd; best = [a, b]; }
    });
    out.edge = best;
  } else {
    let best = null, bz = -Infinity;
    for (const m of built.masses) for (const p of m.polys) {
      const Q = p.ids.map((id) => proj(P.get(id))); if (Q.some((q) => !q)) continue;
      let inside = false; for (let i = 0, j = Q.length - 1; i < Q.length; j = i++) if ((Q[i][1] > v) !== (Q[j][1] > v) && u < ((Q[j][0] - Q[i][0]) * (v - Q[i][1])) / (Q[j][1] - Q[i][1]) + Q[i][0]) inside = !inside;
      const z = Q.reduce((s, q) => s + q[2], 0) / Q.length;
      if (inside && z > bz) { bz = z; best = p.id; }
    }
    if (!best) throw new Error(`${where}: the pick at [${u}, ${v}] is on no face in that view`);
    out.face = best;
  }
  return out;
}

// ---------- X8: sculpt ----------
/** A blueprint side path as a sculpt spec {path, outline:[[z,y]..], width, x} (depth: total width, or [x0, x1]), or null. */
function sidePath(def, id) {
  const L = def?.blueprint?.views?.side?.paths || [], p = L.find((q) => q && q.id === id);
  if (!p || !Array.isArray(p.pts) || p.pts.length < 3) return null;
  const dp = p.depth, width = Array.isArray(dp) ? Math.abs(Number(dp[1]) - Number(dp[0])) : Number(dp ?? 0.03), x = Array.isArray(dp) ? (Number(dp[0]) + Number(dp[1])) / 2 : 0;
  return { path: id, outline: p.pts.map((q) => [Number(q[0]), Number(q[1])]), width: width > 0 ? width : 0.03, x, ...(p.edge_highlight !== undefined ? { edge_highlight: p.edge_highlight } : {}) };   // INT7: the path's X6 edge_highlight carries over
}

// ---------- X8: trace ----------
/**
 * form {trace:{cam, mass, polys, ridges?, tone_from?:"ref", light?, snap_px?}}: the drawing and a snapshot of the fitted
 * camera onto the mass. Y3: {remove} drops stored traces, {retone} re-tones every traced mass of a camera under one light.
 */
function storeTrace(engine, form, cams, t, extra, def) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('trace must be {cam:"<camera id>", mass:"<mass id>", polys:[{id?, pts:[[u,v], ..], tone?}], ridges?:[[[u,v], ..]], tone_from?:"ref"} (or {list:true}, {remove:"<mass>"|"<mass>.<facet>"|"all"}, {retone:true|{cam, light}})');
  const out = {};
  if (t.remove !== undefined) out.removed = traceRemove(form, t.remove, massIdOf);
  const drawing = t.polys !== undefined || t.ridges !== undefined || t.mass !== undefined;
  const rt = t.retone === undefined || t.retone === false ? null : t.retone === true ? {} : t.retone;
  if (!drawing && !rt) { if (!out.removed) throw new Error('trace needs mass + polys / ridges (a drawing), or list:true, remove, or retone'); return out; }
  const name = (rt && rt.cam) ?? t.cam ?? Object.keys(cams)[0], c = cams[name];
  if (!c) throw new Error(`trace.cam must be one of form.cameras (${Object.keys(cams).join(', ') || 'none: add cameras:{ref:{image, fit:{..}}} first'})`);
  const s = c.spec;
  let M = null;
  if (drawing) {
    M = (form.masses || []).find((m) => massIdOf(m.id) === massIdOf(String(t.mass ?? '')));
    if (!M) {
      // Y3 (2e): a blueprint part or a placed model is not a form mass: say the one call that makes it one
      const part = partNamed(def, String(t.mass ?? ''));
      if (part && part.model) throw new Error(`trace.mass "${t.mass}" is a placed model ("${part.model}"): trace on that model's own form (form {name:"${part.model}", trace:{..}} with a camera fitted there)`);
      if (part) throw new Error(`trace.mass "${t.mass}" is a blueprint part, not a form mass. One call converts it and traces on it: form {name:"${def.name}", to_form:{part:"${part.key}", as:"${massIdOf(part.key)}_f"}, trace:{cam:"${name}", mass:"${massIdOf(part.key)}_f", polys:[..]}} (the part's cuts are carried, the part is hidden)`);
      throw new Error(`trace.mass must name a mass of the form (masses: ${(form.masses || []).map((m) => m.id).slice(0, 12).join(', ')})`);
    }
    const camera = { pos: c.cam.pos.map(r4), look: (s.look ?? c.cam.pos.map((v, k) => v - c.cam.zc[k])).map(r4), up: (s.up ?? c.cam.yc).map(r4), fov: c.cam.fov, offset: s.offset ?? [0, 0], size: s.size };
    M.trace = normTrace({ camera, cam: name, polys: t.polys ?? [], ridges: t.ridges ?? [], ...(t.snap_px !== undefined ? { snap_px: t.snap_px } : {}) }, 'trace');
    Object.assign(out, { mass: M.id, cam: name });
    if (t.tone_from !== undefined && t.tone_from !== 'ref') throw new Error('trace.tone_from must be "ref" (each traced facet takes its light-to-dark step from the reference image)');
    if (t.tone_from === 'ref') for (const tp of M.trace.polys) if (tp.tone === undefined) tp.auto = true;
  }
  if ((drawing && t.tone_from === 'ref') || rt) {
    if (!s.image) throw new Error(`trace ${rt ? 'retone' : 'tone_from:"ref"'}: camera "${name}" has no image`);
    const img = loadImage(engine, s.image);
    const b = buildForm(form, { allowEmpty: true, extraPoints: extra, edits: (F) => (form.edits || []).forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) });
    // one light per reference: every mass traced through this camera (an older stored trace has no camera name: same pose)
    const pose = c.cam.pos.map(r4).join(','), same = (X) => (X.trace.cam !== undefined ? X.trace.cam === name : (X.trace.camera.pos || []).map(r4).join(',') === pose);
    const light = (rt && rt.light) ?? t.light;
    const r = retone(form, b, name, c.cam.pos, img, { light, all: !!(rt && rt.all), same, idOf: massIdOf });
    if (rt) { if (!r) throw new Error(`trace retone: no traced facet through camera "${name}" (form {name, trace:{list:true}} lists the stored traces)`); out.retoned = { cam: name, light_dir: r.light_dir, light_from: r.light_from, masses: r.masses, facets: r.facets, note: 'every traced mass of this camera now takes its steps under this one light: aim the key light of the preview from light_dir' }; }
    else if (r) out.tone_from_ref = { light_dir: r.light_dir, key_dir: r.light_dir, light_from: r.light_from, masses: r.masses, steps: r.steps[M.id] ?? [], note: 'steps are the target\'s facet values over the shading of one key light (light_dir, toward the light) fitted over every mass traced through this camera (bounded -0.45..0.45): light the preview from there; trace:{retone:{light:[x,y,z]}} re-tones them all under your own light' };
    else out.tone_from_ref = { steps: M.trace.polys.map(() => null) };
  }
  return out;
}
/** Y3: a top-level part of a model by id, name or blueprint path id. -> {key, model?} | null */
function partNamed(def, key) {
  if (!def || !key) return null;
  for (const p of def.parts || []) {
    if (!p) continue;
    const ids = [p.id, p.name, typeof p.id === 'string' && p.id.startsWith('bp:') ? p.id.slice(3) : undefined].filter((x) => typeof x === 'string');
    if (ids.some((x) => x === key || x.toLowerCase() === key.toLowerCase())) return { key: typeof p.id === 'string' && p.id.startsWith('bp:') ? p.id.slice(3) : ids[0], ...(p.type === 'model' ? { model: p.model } : {}) };
  }
  const bpath = Object.values(def.blueprint?.views || {}).flatMap((v) => (v && v.paths) || []).find((p) => p && typeof p.id === 'string' && p.id.toLowerCase() === key.toLowerCase());
  return bpath ? { key: bpath.id } : null;
}

// ---------- to_form ----------
/** A built mesh (metres) as a form mass: welded points, coplanar triangle pairs merged into quads, feature ridges. */
export function meshToForm(T, id, opts = {}) {
  const tol = opts.weld ?? 1e-5, key = new Map(), pts = [], tris = [];
  const vid = (x, y, z) => { const s = `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`; let i = key.get(s); if (i === undefined) { i = pts.length; pts.push([x, y, z]); key.set(s, i); } return i; };
  for (let o = 0; o < T.length; o += 9) { const a = vid(T[o], T[o + 1], T[o + 2]), b = vid(T[o + 3], T[o + 4], T[o + 5]), c = vid(T[o + 6], T[o + 7], T[o + 8]); if (a !== b && b !== c && a !== c) tris.push([a, b, c]); }
  const N = tris.map((t) => unit(newell(t.map((i) => pts[i]))));
  const E = new Map(), ek = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  tris.forEach((t, ti) => t.forEach((a, k) => { const s = ek(a, t[(k + 1) % 3]); (E.get(s) ?? E.set(s, []).get(s)).push(ti); }));
  const used = new Uint8Array(tris.length), faces = [];
  const cosF = Math.cos(((opts.feature ?? 30) * Math.PI) / 180);
  for (const [s, L] of E) {
    if (L.length !== 2 || used[L[0]] || used[L[1]] || dot(N[L[0]], N[L[1]]) < 0.9995) continue;
    const [a, b] = s.split(',').map(Number), t1 = tris[L[0]], t2 = tris[L[1]];
    const c = t1.find((x) => x !== a && x !== b), d = t2.find((x) => x !== a && x !== b), k = t1.indexOf(a);
    const q = t1[(k + 1) % 3] === b ? [a, d, b, c] : [b, d, a, c];
    // convex in its plane?
    const Q = q.map((i) => pts[i]), n = N[L[0]];
    let ok = true; for (let i = 0; i < 4; i++) { const e1 = sub(Q[(i + 1) % 4], Q[i]), e2 = sub(Q[(i + 2) % 4], Q[(i + 1) % 4]); if (dot([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], n) <= 1e-12) ok = false; }
    if (!ok) continue;
    used[L[0]] = used[L[1]] = 1; faces.push(q);
  }
  tris.forEach((t, i) => { if (!used[i]) faces.push(t); });
  const ridges = [];
  for (const [s, L] of E) if (L.length === 2 && dot(N[L[0]], N[L[1]]) < cosF) ridges.push(s.split(',').map(Number));
  const name = (i) => `${id}_p${i}`;
  const points = Object.fromEntries(pts.map((p, i) => [name(i), p.map((v) => Math.round(v * 1e5) / 1e5)]));
  return { points, mass: { id, faces: faces.map((f) => f.map(name)), ridges: chains(ridges).map((c) => c.map(name)), shade: opts.shade ?? 'auto', crease: opts.feature ?? 30 } };
}
/** Join 2-point ridge edges into chains. */
function chains(edges) {
  const adj = new Map();
  for (const [a, b] of edges) { (adj.get(a) ?? adj.set(a, []).get(a)).push(b); (adj.get(b) ?? adj.set(b, []).get(b)).push(a); }
  const seen = new Set(), out = [], ek = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const [a, b] of edges) {
    if (seen.has(ek(a, b))) continue;
    seen.add(ek(a, b));
    const ch = [a, b];
    for (const dir of [1, -1]) {
      for (;;) {
        const end = dir > 0 ? ch[ch.length - 1] : ch[0], nb = adj.get(end);
        if (!nb || nb.length !== 2) break;
        const nx = nb.find((x) => !seen.has(ek(end, x)));
        if (nx === undefined) break;
        seen.add(ek(end, nx));
        if (dir > 0) ch.push(nx); else ch.unshift(nx);
      }
    }
    out.push(ch);
  }
  return out;
}

// ---------- overlay (C) ----------
function drawText(img, text, x, y, col) {
  for (const ch of String(text).toUpperCase()) {
    const g = FONT[ch] || FONT['?'];
    for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') put(img, x + gx, y + gy, col);
    x += g[0].length + 1;
  }
}
function put(img, x, y, c, a = 1) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  img.data[o] = img.data[o] * (1 - a) + c[0] * a; img.data[o + 1] = img.data[o + 1] * (1 - a) + c[1] * a; img.data[o + 2] = img.data[o + 2] * (1 - a) + c[2] * a; img.data[o + 3] = 255;
}
function line(img, A, B, c, dash = 0, a = 1) {
  const n = Math.ceil(Math.max(Math.abs(B[0] - A[0]), Math.abs(B[1] - A[1]))) + 1;
  for (let i = 0; i <= n; i++) { if (dash && Math.floor(i / dash) % 2) continue; const t = i / n; put(img, A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, c, a); }
}
/**
 * The model from a camera over its reference image: underlay (photo), shaded model at opacity, face edges (wire),
 * ridges (hard solid orange, soft dashed), point ids, and a difference layer (model silhouette + creases vs the
 * photo's edges: white = both, yellow = model only, cyan = photo only). Output at the image's aspect ratio.
 */
export function overlayImage(img, c, T, built, o = {}, S = null) {
  const W0 = img.width, H0 = img.height, sc = Math.min(1, (o.size ?? 1024) / Math.max(W0, H0));
  const W = Math.max(16, Math.round(W0 * sc)), H = Math.max(16, Math.round(H0 * sc));
  const out = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = (Math.min(H0 - 1, Math.floor((y + 0.5) / sc)) * W0 + Math.min(W0 - 1, Math.floor((x + 0.5) / sc))) * 4; out.data.set([img.data[s], img.data[s + 1], img.data[s + 2], 255], (y * W + x) * 4); }
  const pr = (X) => { const q = c.project(X); return q ? [q[0] * sc, q[1] * sc, q[2]] : null; };
  // shaded model: per-triangle Lambert, z-buffered. INT5: with S (meshShade) each pixel takes its material like the
  // preview: the texture colour (wear included), emissive faces glow unlit, glass is see-through over what is behind it
  const zb = new Float32Array(W * H).fill(Infinity), mask = new Uint8Array(W * H), op = o.opacity ?? 0.5;
  const L = unit([0.4, 0.8, 0.5]);
  const MC = new Float32Array(W * H * 3), WT = new Float32Array(W * H);
  const raster = (t, fn) => {
    const A = [T[t], T[t + 1], T[t + 2]], B = [T[t + 3], T[t + 4], T[t + 5]], C = [T[t + 6], T[t + 7], T[t + 8]];
    const p = [pr(A), pr(B), pr(C)]; if (p.some((q) => !q)) return;
    const n = unit(newell([A, B, C])), lum = 0.35 + 0.65 * Math.abs(dot(n, L));
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]); if (Math.abs(d) < 1e-12) return;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      fn(y * W + x, w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2], lum, w0, w1, w2);
    }
  };
  const glassTris = [];
  for (let t = 0; t < T.length; t += 9) {
    const s = S ? S[t / 9] : null;
    if (s && s.glass) { glassTris.push(t); continue; }
    raster(t, (q, z, lum, w0, w1, w2) => {
      if (!(z < zb[q])) return;
      if (s && s.alpha && !(s.alpha(w0, w1, w2) >= 128)) return;   // X10: a decal's clear backing is not drawn
      zb[q] = z; mask[q] = 1;
      if (!s) { const v = 225 * lum; MC.set([v, v * 1.02, v * 1.06], q * 3); WT[q] = op; return; }
      const col = s.sample(w0, w1, w2);
      if (s.emissive) { const e = s.emissive(w0, w1, w2), g = [0, 1, 2].map((k) => col[k] * 0.5 + e[k]), m = Math.max(255, ...g); MC.set(g.map((x) => (x * 255) / m), q * 3); WT[q] = Math.max(op, 0.85); return; }   // a glow brighter than white keeps its hue
      MC.set([col[0] * lum, col[1] * lum, col[2] * lum], q * 3); WT[q] = op;
    });
  }
  // glass after the opaque faces (nearest first is not needed: one layer reads): tinted over the model behind it (or the photo)
  for (const t of glassTris) {
    const s = S[t / 9], a = s.opacity;
    raster(t, (q, z, lum, w0, w1, w2) => {
      if (!(z < zb[q])) return;
      const col = s.sample(w0, w1, w2);
      for (let k = 0; k < 3; k++) MC[q * 3 + k] = mask[q] && WT[q] ? MC[q * 3 + k] * (1 - a) + col[k] * (0.6 + 0.4 * lum) * a : col[k] * (0.6 + 0.4 * lum);
      WT[q] = mask[q] && WT[q] ? WT[q] : op * Math.max(0.35, a);
      mask[q] = 1; zb[q] = z; // the depth stays the nearest surface, so edges and scores are those of the plain overlay
    });
  }
  for (let q = 0; q < W * H; q++) if (mask[q]) for (let k = 0; k < 3; k++) out.data[q * 4 + k] = out.data[q * 4 + k] * (1 - WT[q]) + MC[q * 3 + k] * WT[q];
  const visible = (X) => { const q = pr(X); if (!q) return null; const x = Math.floor(q[0]), y = Math.floor(q[1]); if (x < 0 || y < 0 || x >= W || y >= H) return q; return q[2] <= zb[y * W + x] * 1.002 + 1e-4 ? q : null; };
  let diff = null;
  if (o.diff !== false) {
    // model silhouette + creases vs the photo's strong edges
    const ME = new Uint8Array(W * H), S = featureSegs(T, 30);
    for (let s = 0; s < S.length; s += 6) {
      const A = [S[s], S[s + 1], S[s + 2]], B = [S[s + 3], S[s + 4], S[s + 5]], n = 24;
      for (let i = 0; i <= n; i++) { const X = add(A, mul(sub(B, A), i / n)), q = visible(X); if (q && q[0] >= 0 && q[1] >= 0 && q[0] < W && q[1] < H) ME[Math.floor(q[1]) * W + Math.floor(q[0])] = 1; }
    }
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const q = y * W + x; if (mask[q] && (!mask[q - 1] || !mask[q + 1] || !mask[q - W] || !mask[q + W])) ME[q] = 1; }
    const box = Array.isArray(o.roi) ? o.roi : null;
    const RE = imageEdges(img, W, H, box ? roiMask(box, W, H) : dilate(mask, W, H, Math.round(Math.max(W, H) * 0.03)));
    const dA = dilate(ME, W, H, 2), dB = dilate(RE, W, H, 2);
    let both = 0, mOnly = 0, rOnly = 0;
    for (let q = 0; q < W * H; q++) {
      if (ME[q]) { if (dB[q]) { both++; out.data.set([255, 255, 255, 255], q * 4); } else { mOnly++; out.data.set([250, 210, 60, 255], q * 4); } }
      else if (RE[q] && !dA[q]) { rOnly++; out.data.set([60, 230, 230, 255], q * 4); }
    }
    const prec = both / Math.max(1, both + mOnly), rec = both / Math.max(1, both + rOnly);
    diff = { edge_precision: +prec.toFixed(3), edge_recall: +rec.toFixed(3), model_only_px: mOnly, photo_only_px: rOnly };
    // X2: placement, separate from missing detail: how far the model's outline sits from the nearest photo edge
    const DT = distTo(RE, W, H), ds = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const q = y * W + x; if (mask[q] && (!mask[q - 1] || !mask[q + 1] || !mask[q - W] || !mask[q + W])) ds.push(DT[q]); }
    if (ds.length) { ds.sort((p, q) => p - q); diff.outline_on_photo_edges = +(ds.filter((d) => d <= 3).length / ds.length).toFixed(3); const md = ds[Math.floor(ds.length / 2)]; diff.outline_offset_px = md > 1e6 ? null : Math.round(md / sc); }
  }
  if (o.wire !== false) for (const m of built.masses) for (const p of m.polys) p.ids.forEach((a, i) => { const A = visible(built.P.get(a)), B = visible(built.P.get(p.ids[(i + 1) % p.ids.length])); if (A && B) line(out, A, B, [150, 160, 175], 0, 0.6); });
  for (const m of built.masses) for (const r of m.ridges) for (let i = 0; i + 1 < r.ids.length; i++) { const A = pr(built.P.get(r.ids[i])), B = pr(built.P.get(r.ids[i + 1])); if (A && B) line(out, A, B, r.crease === 'soft' ? [120, 200, 255] : [255, 140, 40], r.crease === 'soft' ? 4 : 0); }
  if (o.labels !== false) {
    const ids = new Set(); for (const m of built.masses) for (const p of m.polys) for (const id of p.ids) ids.add(id);
    const shown = o.labels === true || o.labels === undefined ? [...ids].filter((id) => !/_(x|i|t|b\d|g\d)/.test(id)).slice(0, 120) : o.labels;
    for (const id of shown) { const q = visible(built.P.get(id)); if (!q) continue; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) put(out, q[0] + dx, q[1] + dy, [255, 60, 60]); drawText(out, id, q[0] + 3, q[1] - FONT_H - 1, [255, 235, 120]); }
  }
  return { img: out, diff, scale: sc };
}
/** Chamfer distance (px) from every pixel to the nearest set pixel of M (two passes, 3-4 weights). */
function distTo(M, W, H) {
  const D = new Float32Array(W * H);
  for (let q = 0; q < W * H; q++) D[q] = M[q] ? 0 : 1e9;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; let d = D[q]; if (x > 0) d = Math.min(d, D[q - 1] + 3); if (y > 0) { d = Math.min(d, D[q - W] + 3); if (x > 0) d = Math.min(d, D[q - W - 1] + 4); if (x < W - 1) d = Math.min(d, D[q - W + 1] + 4); } D[q] = d; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const q = y * W + x; let d = D[q]; if (x < W - 1) d = Math.min(d, D[q + 1] + 3); if (y < H - 1) { d = Math.min(d, D[q + W] + 3); if (x < W - 1) d = Math.min(d, D[q + W + 1] + 4); if (x > 0) d = Math.min(d, D[q + W - 1] + 4); } D[q] = d; }
  for (let q = 0; q < W * H; q++) D[q] /= 3;
  return D;
}
function roiMask(box, W, H) {
  const M = new Uint8Array(W * H), [x0, y0, x1, y1] = box;
  for (let y = Math.floor(y0 * H); y < Math.ceil(y1 * H); y++) for (let x = Math.floor(x0 * W); x < Math.ceil(x1 * W); x++) if (x >= 0 && y >= 0 && x < W && y < H) M[y * W + x] = 1;
  return M;
}

/** X2: every visible part of a model built, as world triangles in metres -> {T, parts} (null when it cannot build). */
export function wholeModelTris(engine, build, name, filter = null) {
  const def0 = modelDefs(engine).get(name);
  if (!def0 || !(def0.parts || []).length) return null;
  const f = filter ? filterDef(def0, filter, 'overlay') : null, def = f ? f.def : def0;   // X6: hide / only
  try {
    const bb = build(engine, def);
    return { T: meshTris3(bb.mesh, unitsPerMetre(def), bb.shift || [0, 0, 0]), S: meshShade(bb.mesh), parts: def.parts.filter((p) => p && !p.hidden).length };
  } catch { return null; }
}
/**
 * INT5: per triangle of a mesh (the order of meshTris3: overlay groups left out) what the overlay paints, like the
 * preview's material: sample(w0, w1, w2) = the texture colour at that point (wear textures included; a colour key
 * when the texture has no pixels), emissive(w0, w1, w2) = the glow added unlit, glass + opacity = see-through.
 */
export function meshShade(mesh) {
  const S = [];
  const hex = (k) => { const m = /#([0-9a-f]{6})/i.exec(String(k ?? '')); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [190, 194, 202]; };
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const t = g.tex || {}, data = t.data, Wt = t.width | 0, Ht = t.height | 0, has = data && Wt > 0 && Ht > 0 && data.length >= Wt * Ht * 4;
    const flat = has ? null : hex(t.key ?? t.name);
    const spec = t.material || null, tr = Number(t.v2?.transmission?.factor ?? 0) || 0, glass = !!(spec && (spec.glass || (spec.blend && spec.opacity < 1))) || tr > 0;
    const lin8 = (x) => 255 * Math.pow(Math.max(0, Number(x) || 0), 1 / 2.2); // a linear emissive colour as display sRGB
    const e2 = t.v2?.emissive, eS = Math.max(0.6, Math.min(1.5, Number(e2?.strength ?? 1) || 1));
    const at = (idx, w0, w1, w2) => {
      if (!has || !g.uv || !g.uv.length) return 0;
      const a = idx[0], b = idx[1], c = idx[2];
      const u = g.uv[a * 2] * w0 + g.uv[b * 2] * w1 + g.uv[c * 2] * w2, v = g.uv[a * 2 + 1] * w0 + g.uv[b * 2 + 1] * w1 + g.uv[c * 2 + 1] * w2;
      let x = Math.floor(u * Wt) % Wt, y = Math.floor(v * Ht) % Ht; if (x < 0) x += Wt; if (y < 0) y += Ht;
      return (y * Wt + x) * 4;
    };
    for (let i = 0; i + 2 < g.idx.length; i += 3) {
      const idx = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
      const sample = has ? (w0, w1, w2) => { const p = at(idx, w0, w1, w2); return [data[p], data[p + 1], data[p + 2]]; } : () => flat;
      let emissive = null;
      if (t.emissive && t.emissive.length) emissive = (w0, w1, w2) => { const p = at(idx, w0, w1, w2), ea = (t.emissive[p + 3] ?? 255) / 255; return e2?.color ? e2.color.map((x) => Math.min(255, lin8(x) * ea * eS)) : [t.emissive[p] * ea * eS, t.emissive[p + 1] * ea * eS, t.emissive[p + 2] * ea * eS]; };
      else if (e2?.color) emissive = () => e2.color.map((x) => Math.min(255, lin8(x) * eS));
      // X10 item 7: a decal plate shows only its glyphs (its texture alpha), as in the preview
      const alpha = has && t.decal ? (w0, w1, w2) => data[at(idx, w0, w1, w2) + 3] : null;
      S.push({ sample, emissive, alpha, glass, opacity: glass ? Number(spec?.opacity ?? (tr > 0 ? Math.max(0.2, 1 - tr * 0.8) : 0.35)) : 1 });
    }
  }
  return S;
}

// ---------- FM2 B: patch by id ----------
/** Mass ids folded to lower case (ids are case-insensitive). -> the ids that changed ("A_b -> a_b"). */
function lowerIds(form) {
  const out = [];
  for (const m of form.masses || []) if (m && typeof m.id === 'string' && massIdOf(m.id) !== m.id) { out.push(`${m.id} -> ${massIdOf(m.id)}`); m.id = massIdOf(m.id); }
  for (const m of form.masses || []) if (m && m.boolean && typeof m.boolean.with === 'string') m.boolean.with = massIdOf(m.boolean.with);
  return out;
}
/** Where a face id lives in the stored form: {M, i} (a written face) or {M, gen:true} (generated / op face: face_set). */
function findFace(form, fid) {
  for (const M of form.masses || []) {
    const mid = massIdOf(M.id);
    let auto = 0;
    for (let i = 0; i < (M.faces || []).length; i++) {
      const f = M.faces[i], id = f && !Array.isArray(f) && f.id !== undefined ? f.id : `${mid}.f${auto++}`;
      if (id === fid) return { M, i };
    }
  }
  // Y3: the same id in another case (face ids keep the case they were written in)
  if (typeof fid === 'string') for (const M of form.masses || []) {
    const mid = massIdOf(M.id);
    let auto = 0;
    for (let i = 0; i < (M.faces || []).length; i++) {
      const f = M.faces[i], id = f && !Array.isArray(f) && f.id !== undefined ? f.id : `${mid}.f${auto++}`;
      if (typeof id === 'string' && id.toLowerCase() === fid.toLowerCase()) return { M, i };
    }
  }
  const mid = String(fid).split('.')[0], M = (form.masses || []).find((x) => massIdOf(x.id) === massIdOf(mid));
  return M ? { M, gen: true } : null;
}
/**
 * patch:{points?:{id:[x,y,z] | {from, by} | null}, masses?:{"<id>": {..fields} | null}, faces?:{"<face id>": {pts?, material?,
 * shade?, group?, facet_tone?, wear?} | null}, add_faces?:{"<mass id>": [faces]}, defs?:{"<name>": def | null}}.
 * Fields merge into what is stored (null removes). A new mass id adds the mass. -> changed (counts and ids).
 */
export function patchForm(form, pt) {
  if (!pt || typeof pt !== 'object' || Array.isArray(pt)) throw new Error('patch must be {points?, masses?, faces?, add_faces?, defs?} (each keyed by id; null removes)');
  const known = ['points', 'masses', 'faces', 'add_faces', 'defs', 'mirror'];
  for (const k of Object.keys(pt)) if (!known.includes(k)) throw new Error(`patch.${k} is not a field (${known.join(', ')})`);
  const ch = {};
  const note = (k, s) => (ch[k] ??= []).push(s);
  if (pt.mirror !== undefined) { form.mirror = pt.mirror; note('form', `mirror ${JSON.stringify(pt.mirror)}`); }
  for (const [id, v] of Object.entries(pt.points || {})) {
    form.points = form.points || {};
    if (v === null) { if (!Object.hasOwn(form.points, id)) throw new Error(`patch.points: no point "${id}" to remove`); delete form.points[id]; note('points', `-${id}`); }
    else { note('points', `${Object.hasOwn(form.points, id) ? '' : '+'}${id}`); form.points[id] = v; }
  }
  for (const [name, v] of Object.entries(pt.defs || {})) { form.defs = form.defs || {}; if (v === null) delete form.defs[name]; else form.defs[name] = v; note('defs', `${v === null ? '-' : ''}${name}`); }
  form.masses = form.masses || [];
  for (const [id0, v] of Object.entries(pt.masses || {})) {
    const id = massIdOf(id0), i = form.masses.findIndex((m) => massIdOf(m.id) === id);
    if (v === null) { if (i < 0) throw new Error(`patch.masses: no mass "${id0}" to remove (masses: ${form.masses.map((m) => m.id).join(', ')})`); form.masses.splice(i, 1); note('masses', `-${id}`); continue; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`patch.masses["${id0}"] must be {field: value | null, ..}`);
    if (i < 0) { form.masses.push({ id, ...v }); note('masses', `+${id}`); continue; }
    const M = form.masses[i];
    for (const [k, x] of Object.entries(v)) { if (k === 'id') continue; if (x === null) delete M[k]; else M[k] = x; }
    note('masses', `${id}: ${Object.keys(v).join(', ')}`);
  }
  for (const [mid0, list] of Object.entries(pt.add_faces || {})) {
    const M = form.masses.find((m) => massIdOf(m.id) === massIdOf(mid0));
    if (!M) throw new Error(`patch.add_faces: no mass "${mid0}"`);
    if (!Array.isArray(list)) throw new Error(`patch.add_faces["${mid0}"] must be a list of faces ([ids] or {pts, id?, material?})`);
    M.faces = [...(M.faces || []), ...list];
    note('faces', `+${list.length} on ${massIdOf(mid0)}`);
  }
  for (const [fid, v] of Object.entries(pt.faces || {})) {
    const hit = findFace(form, fid);
    if (!hit) throw new Error(`patch.faces: no face "${fid}" (face ids are <mass>.f<n>, or the id you gave; the form reply lists masses)`);
    const { M } = hit;
    if (hit.gen) {
      // a generated or op-made face: its fields go to face_set (geometry comes from the generator)
      if (v === null) throw new Error(`patch.faces["${fid}"]: a generated face cannot be removed here; use edit {op:"delete_face", face:"${fid}"}`);
      if (v.pts) throw new Error(`patch.faces["${fid}"]: a generated face has no pts to set; move its points (patch.points) or edit it`);
      M.face_set = { ...(M.face_set || {}), [fid]: { ...((M.face_set || {})[fid] || {}), ...v } };
      note('faces', `${fid} (face_set): ${Object.keys(v).join(', ')}`);
      continue;
    }
    if (v === null) { M.faces.splice(hit.i, 1); note('faces', `-${fid}`); continue; }
    const f0 = M.faces[hit.i], f = Array.isArray(f0) ? { pts: f0 } : { ...f0 };
    // an auto-named face keeps its id when it becomes an object
    if (f.id === undefined) f.id = fid;
    for (const [k, x] of Object.entries(v)) { if (x === null) delete f[k]; else f[k] = x; }
    M.faces[hit.i] = f;
    note('faces', `${f.id}: ${Object.keys(v).join(', ')}`);   // Y3: the id as stored (the patch may name it in another case)
  }
  return Object.fromEntries(Object.entries(ch).map(([k, L]) => [k, L.length > 12 ? [...L.slice(0, 12), `.. ${L.length - 12} more`] : L]));
}

// ---------- FM2 C: facade check ----------
/**
 * Per mass: closed or open, thin size (smallest extent across its main axes), single floating panels; for the whole form:
 * the share of what the six standard views see that is a back face (seen from behind = not modelled). -> {facade} or {}.
 */
export function facadeCheck(built, T) {
  const masses = [];
  for (const m of built.masses) {
    if (m.hidden || thinByDesign(m)) continue; // INT5: glass, holograms, wire frames and ground mats are thin on purpose
    const ids = new Set(); for (const p of m.polys) for (const id of p.ids) ids.add(id);
    const Q = [...ids].map((id) => built.P.get(id));
    const c = mul(Q.reduce(add, [0, 0, 0]), 1 / Math.max(1, Q.length));
    // principal axes from the covariance (power iteration for the smallest spread = 3 - the two largest)
    const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const q of Q) { const d = sub(q, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j]; }
    const thin = minExtent(Q, c, C);
    const open = m.topo ? m.topo.open.length : 0;
    masses.push({ mass: m.id, closed: !open && !(m.topo && m.topo.nonManifold.length), ...(open ? { open_edges: open } : {}), thin_m: r4(thin), ...(open && m.polys.length <= 2 ? { panel: true } : {}) });
  }
  // back faces seen from the six views (orthographic, 96 px)
  const views = { front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
  const share = {};
  for (const [v, dir] of Object.entries(views)) share[v] = backShare(T, dir);
  const worst = Object.entries(share).sort((x, y) => y[1] - x[1])[0];
  const openN = masses.filter((x) => !x.closed).length, panels = masses.filter((x) => x.panel).map((x) => x.mass);
  return { masses, seen_from_behind: share, worst_view: worst[0], open_masses: openN, panels };
}
function minExtent(Q, c, C) {
  let best = Infinity;
  // try the axis directions and the covariance eigen-ish directions (power iteration on C and its inverse proxy)
  const dirs = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  let v = [0.57, 0.58, 0.58];
  for (let it = 0; it < 30; it++) { const w = [dot(C[0], v), dot(C[1], v), dot(C[2], v)]; v = unit(w); if (!Number.isFinite(v[0])) break; }
  let v2 = unit(sub([0.3, 0.9, 0.1], mul(v, dot([0.3, 0.9, 0.1], v))));
  for (let it = 0; it < 30; it++) { let w = [dot(C[0], v2), dot(C[1], v2), dot(C[2], v2)]; w = sub(w, mul(v, dot(w, v))); v2 = unit(w); }
  const v3 = unit([v[1] * v2[2] - v[2] * v2[1], v[2] * v2[0] - v[0] * v2[2], v[0] * v2[1] - v[1] * v2[0]]);
  dirs.push(v3);
  for (const d of dirs) { if (!(Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) > 0.5)) continue; let lo = Infinity, hi = -Infinity; for (const q of Q) { const s = dot(sub(q, c), d); lo = Math.min(lo, s); hi = Math.max(hi, s); } best = Math.min(best, hi - lo); }
  return best;
}
/** Share (0..1) of covered pixels whose front-most triangle faces away from a viewer looking along -dir. */
function backShare(T, dir) {
  const N = 96, up = Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const r = unit([up[1] * dir[2] - up[2] * dir[1], up[2] * dir[0] - up[0] * dir[2], up[0] * dir[1] - up[1] * dir[0]]), u = [dir[1] * r[2] - dir[2] * r[1], dir[2] * r[0] - dir[0] * r[2], dir[0] * r[1] - dir[1] * r[0]];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < T.length; i += 3) { const p = [T[i], T[i + 1], T[i + 2]], x = dot(p, r), y = dot(p, u); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const s = (N - 2) / Math.max(1e-9, x1 - x0, y1 - y0);
  const zb = new Float32Array(N * N).fill(-Infinity), back = new Uint8Array(N * N);
  for (let t = 0; t < T.length; t += 9) {
    const P3 = [[T[t], T[t + 1], T[t + 2]], [T[t + 3], T[t + 4], T[t + 5]], [T[t + 6], T[t + 7], T[t + 8]]];
    const n = newell(P3), facing = dot(n, dir);
    if (Math.abs(facing) < 1e-12) continue;
    const p = P3.map((q) => [(dot(q, r) - x0) * s + 1, (dot(q, u) - y0) * s + 1, dot(q, dir)]);
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(d) < 1e-12) continue;
    const xa = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), xb = Math.min(N - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const ya = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), yb = Math.min(N - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const q = y * N + x, z = w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2];
      if (z > zb[q] + 1e-9) { zb[q] = z; back[q] = facing < 0 ? 1 : 0; }
    }
  }
  let cov = 0, b = 0;
  for (let q = 0; q < N * N; q++) if (zb[q] > -Infinity) { cov++; b += back[q]; }
  return cov ? +(b / cov).toFixed(3) : 0;
}
/** INT5: a material you see through (glass, tinted glass, a canopy, transmission, opacity under 1, additive glow). */
function seeThrough(mat) {
  if (typeof mat === 'string') return /glass|canopy/i.test(mat);
  if (!mat || typeof mat !== 'object' || Array.isArray(mat)) return false;
  return !!(mat.glass || mat.transmission || mat.additive || (mat.opacity !== undefined && Number(mat.opacity) < 1) || (typeof mat.lib === 'string' && /glass/i.test(mat.lib)));
}
/**
 * INT5: a mass that is thin by design, never a facade: ground:true (a mat or floor under the object), a hologram
 * (holo), a canopy, a wire-only frame, or every face see-through (a glass pane). -> the reason, or null.
 */
export function thinByDesign(m) {
  if (m.ground) return 'ground';
  if (m.holo) return 'holo';
  if (m.canopy) return 'canopy';
  if (m.wire && typeof m.wire === 'object' && m.wire.only) return 'wire';
  if (m.polys.length && m.polys.every((p) => seeThrough(p.mat ?? m.material))) return 'glass';
  return null;
}
/** The reply part of the facade check (short; the warning names the fix). rebuild(ids) = the form mesh of those masses. */
function facadeReply(built, mesh, rebuild = null) {
  // INT5: masses thin by design are left out of the panels and of what the views see (their faces are meant to be seen from both sides)
  const exempt = built.masses.filter((m) => !m.hidden && thinByDesign(m));
  const keep = built.masses.filter((m) => !m.hidden && !thinByDesign(m)).map((m) => m.id);
  const T = !exempt.length ? meshTris3(mesh, unitsPerMetre({ style: 'smooth' })) : keep.length && rebuild ? meshTris3(rebuild(new Set(keep)), unitsPerMetre({ style: 'smooth' })) : new Float64Array(0);
  const ex = exempt.length ? { exempt: exempt.slice(0, 8).map((m) => `${m.id} (${thinByDesign(m)})`) } : {};
  if (!T.length) return exempt.length ? { facade: { open_masses: 0, ...ex } } : {};
  const f = facadeCheck(built, T);
  const worst = f.seen_from_behind[f.worst_view];
  const out = { facade: { open_masses: f.open_masses, seen_from_behind: f.seen_from_behind, ...(f.panels.length ? { panels: f.panels.slice(0, 8) } : {}), thin: f.masses.filter((x) => x.thin_m < 0.004).map((x) => x.mass).slice(0, 8), ...ex } };
  if (worst > 0.15 || f.panels.length) out.facade.warning = `a facade: ${Math.round(worst * 100)}% of the ${f.worst_view} view sees faces from behind${f.panels.length ? `, ${f.panels.length} single panels (${f.panels.slice(0, 3).join(', ')})` : ''}. Make volumes: close:true, thickness:m, or box / prism / tub; then preview {views:"turntable"}`;
  return out;
}

// ---------- the action ----------
export function formOpsFor(api) {
  const { build } = api;
  const exportPath = (engine, def, a, ext) => { let file = engine.resolvePath(a.path || `${def.name}${ext}`, engine.exportDir); if (!file.toLowerCase().endsWith(ext)) file += ext; fs.mkdirSync(path.dirname(file), { recursive: true }); return file; };
  return {
    model_form(a) {
      if (!a.name) throw new Error('form needs name (the model the form belongs to; a new name creates it)');
      const def = modelDefs(this).get(a.name);
      // X6: form {name, list:"parts"} = the parts to_form can convert, short
      if (a.list !== undefined) {
        if (a.list !== 'parts') throw new Error('form list must be "parts"');
        if (!def) throw new Error(`no model "${a.name}"`);
        const L = convertibleParts(def);
        return { model: a.name, parts: L.map((c) => `${c.id}${c.cuts ? ` (${c.cuts} cut${c.cuts > 1 ? 's' : ''})` : ''}`), count: L.length, next: `form {name:"${a.name}", to_form:{part:"${L[0]?.id ?? '<id>'}", facets:160, as:"<mass id>"}} turns one into a form mass (cuts aimed at it are carried)` };
      }
      let form = clone(def?.blueprint?.form ?? null);
      // Y3: form {name, trace:{list:true}} = the stored traces, short (nothing is built or stored)
      if (a.trace && a.trace.list) {
        const L = form ? traceList(form) : [];
        return { model: a.name, traces: L, ...(form && form.trace_light ? { light: form.trace_light } : {}), next: L.length ? `trace:{remove:"${L[0].id}"} drops a whole trace, {remove:"${L[0].polys[0] ?? `${L[0].id}.<facet>`}"} one polygon, {remove:"all"} every one; trace:{retone:true} re-tones them under one light` : 'no stored trace: form {name, trace:{cam, mass, polys:[{id, pts}]}} draws one' };
      }
      // X10: the masses as they were, to list only what this call changed (reply:"full" lists all)
      const sig0 = form && a.form === undefined && !wantsFull(a) ? oldSignatures(form) : null;
      if (a.form !== undefined) form = clone(a.form);
      if (a.merge) {
        form = form ?? { points: {}, masses: [] };
        const mg = a.merge;
        if (mg.points) form.points = { ...(form.points || {}), ...mg.points };
        if (mg.mirror !== undefined) form.mirror = mg.mirror;
        if (mg.masses) { form.masses = form.masses || []; for (const m of mg.masses) { const i = form.masses.findIndex((x) => massIdOf(x.id) === massIdOf(m.id)); if (i >= 0) form.masses[i] = m; else form.masses.push(m); } }
        if (mg.cameras) form.cameras = { ...(form.cameras || {}), ...mg.cameras };
        if (mg.picks) { form.picks = form.picks || []; for (const p of mg.picks) { const i = form.picks.findIndex((x) => x.id === p.id); if (i >= 0) form.picks[i] = p; else form.picks.push(p); } }
      }
      // FM2 B: patch by id without re-sending the form; the reply's changed lists what moved
      let changed = null;
      if (a.patch) { if (!form) throw new Error(`model "${a.name}" has no form to patch: send form:{..} first`); changed = patchForm(form, a.patch); }
      const lowered = form ? lowerIds(form) : [];
      if (a.remove) {
        if (!form) throw new Error(`model "${a.name}" has no form to remove from`);
        for (const id of a.remove.points || []) delete form.points[id];
        if (a.remove.masses) form.masses = (form.masses || []).filter((m) => !a.remove.masses.map(massIdOf).includes(massIdOf(m.id)));
        if (a.remove.picks) form.picks = (form.picks || []).filter((p) => !a.remove.picks.includes(p.id));
      }
      let converted = null;
      // X8: to_form {part:"<side path id>", style:"sculpt", as?, width?, crown?, chamfer?, facets?}: the drawn outline as a sculpted mass
      if (a.to_form && a.to_form.style === 'sculpt') {
        const tf = a.to_form, sp = sidePath(def, tf.part);
        if (!sp) throw new Error(`to_form style:"sculpt" needs part = a blueprint side path id of "${a.name}" (side paths: ${(def?.blueprint?.views?.side?.paths || []).map((p) => p.id).filter(Boolean).slice(0, 16).join(', ') || 'none'})`);
        const mid = massIdOf(tf.as ?? `${tf.part}_sculpt`);
        const sideV = def?.blueprint?.views?.side, srcMat = ((Array.isArray(sideV) ? sideV : sideV?.paths) || []).find((p) => p && p.id === tf.part)?.material;
        const spec = { ...sp, ...Object.fromEntries(['width', 'crown', 'chamfer', 'facets', 'x', 'edge_highlight'].filter((k) => tf[k] !== undefined).map((k) => [k, tf[k]])) };
        form = form ?? { points: {}, masses: [] };
        form.masses = [...(form.masses || []).filter((m) => massIdOf(m.id) !== mid), { id: mid, sculpt: spec, ...(tf.material ?? srcMat ? { material: tf.material ?? srcMat } : {}) }]; // Y5: the path's own material is kept
        let hid = 0;
        if (tf.hide !== false) { const rk = resolveKeys(def, [String(tf.part)]); (def.parts || []).forEach((p, i) => { if (p && rk.parts.has(i)) { def.parts[i] = { ...p, hidden: true }; hid++; } }); }
        converted = { mass: mid, style: 'sculpt', from_path: tf.part, outline_points: sp.outline.length, hid_source_parts: hid };
      } else if (a.to_form) {
        if (!def) throw new Error(`to_form needs an existing model "${a.name}" with the part to convert`);
        const tf = a.to_form, parts = def.parts || [];
        // X6: a blueprint path id ("grip") names the part "bp:grip"; the cuts aimed at the part are carried into the mass
        const want = Array.isArray(tf.part) ? tf.part : [tf.part], rk = resolveKeys(def, want.filter((x) => typeof x === 'string'));
        const sel = parts.map((p, i) => [p, i]).filter(([p, i]) => p && !p.boolean && (want.some((x) => x === i || x === p.id || x === p.name) || rk.parts.has(i)));
        if (!sel.length) throw new Error(`to_form part must be a part index, id or blueprint path id of "${a.name}"; got ${JSON.stringify(tf.part)}. Convertible: ${convertibleParts(def).slice(0, 20).map((c) => c.id).join(', ')} (form {name, list:"parts"} lists them)`);
        const cutIdx = cuttersOf(def, new Set(sel.map(([, i]) => i)));
        const sub0 = { ...def, parts: [...sel.map(([p]) => ({ ...p, hidden: false })), ...cutIdx.map((i) => ({ ...parts[i], hidden: false }))] };
        const bb = build(this, sub0), k = unitsPerMetre(def);
        let mesh = bb.mesh;
        const facets = Math.max(8, Math.round(Number(tf.facets ?? 300)));
        if (mesh.triangles > facets) mesh = decimateMesh(mesh, { triangles: facets, featureAngle: 30 }).mesh;
        const T = meshTris3(mesh, k, bb.shift || [0, 0, 0]);
        const mid = tf.as ?? `form_${sel[0][1]}`;
        const r = meshToForm(T, mid, { feature: tf.feature });
        form = form ?? { points: {}, masses: [] };
        form.points = { ...(form.points || {}), ...r.points };
        form.masses = [...(form.masses || []).filter((m) => m.id !== mid), r.mass];
        converted = { mass: mid, from_parts: sel.map(([, i]) => i), ...(cutIdx.length ? { cuts_carried: cutIdx.length } : {}), points: Object.keys(r.points).length, faces: r.mass.faces.length, ridges: r.mass.ridges.length, hid_source: tf.hide !== false };
        // the cutters go with their hidden target (a cutter aimed at a hidden part cannot build)
        if (tf.hide !== false) for (const i of [...sel.map(([, j]) => j), ...cutIdx]) parts[i] = { ...parts[i], hidden: true };
      }
      // X8: sculpt:{path} copies that side path's outline, width and centre from the blueprint (the form keeps them)
      if (form) for (const M of form.masses || []) if (M && M.sculpt && M.sculpt.path !== undefined && M.sculpt.outline === undefined) { const sp = sidePath(def, M.sculpt.path); if (sp) M.sculpt = { ...sp, ...M.sculpt, outline: sp.outline }; }
      if (!form) throw new Error(`model "${a.name}" has no form yet: form {name, form:{points:{id:[x,y,z]}, masses:[{id, faces:[[ids], ..]}]}} (art_help {topic:"3d", section:"form"})`);
      // cameras, picks
      const P0 = new Map(Object.entries(form.points || {}));
      const cams = solveCameras(this, form, P0);
      const picks = solvePicks(this, form, cams);
      for (const c of Object.values(cams)) if (c.fit && c.fit.points) for (const [k, v] of Object.entries(c.fit.points)) if (!P0.has(k)) picks.solved.set(k, v);   // X5: cue-lifted mirror pairs are points
      // X8: facets traced on the reference through a fitted camera (stored on the mass, applied on every build)
      const traceIn = a.trace ? storeTrace(this, form, cams, a.trace, picks.solved, def) : null;
      // edits: resolve picks against the current build, check by building, then store
      form.edits = form.edits || [];
      if (a.undo !== undefined) { const n = Math.max(1, Math.round(Number(a.undo) || 1)); form.edits.splice(Math.max(0, form.edits.length - n), n); }
      const newEdits = a.edit === undefined ? [] : Array.isArray(a.edit) ? a.edit : [a.edit], drawnIds = [];
      for (const [i, e0] of newEdits.entries()) {
        if (!e0 || typeof e0 !== 'object' || !EDIT_OPS.includes(e0.op)) throw new Error(`edit[${i}].op must be one of ${EDIT_OPS.join(', ')}`);
        const cur = buildForm(form, { allowEmpty: true, extraPoints: picks.solved, edits: (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) });
        // X4: a ridge drawn in a view / through a camera, and a point dragged in a view, resolve to stored 3D edits
        const wi = `edit[${i}]`, drawn = e0.op === 'add_ridge' && (e0.view !== undefined || e0.cam !== undefined), drag = e0.op === 'move' && Array.isArray(e0.pick);
        const ed = drawn ? resolveDrawnRidge({ ...e0, prefix: e0.prefix ?? `dr${form.edits.filter((x) => x.op === 'cut_chain').length + 1}` }, cur, cams, wi) : drag ? resolveDrag(e0, cur, cams, wi) : resolvePick(e0, cur, cams, wi);
        if (drawn) drawnIds.push({ ridge: ed.id ?? null, mass: ed.mass, points: ed.chain.map((c) => c.id) });
        if (drag) drawnIds.push({ moved: ed.pt, to: ed.to });
        form.edits.push(ed);
      }
      // X7: skin details drawn through a fitted camera resolve to a plane on the mass (stored, so a model build needs no camera)
      if ((form.masses || []).some((M) => M && Array.isArray(M.detail) && M.detail.some((d) => d && d.skin && typeof d.skin === 'object' && d.skin.cam !== undefined))) resolveSkinDrawings(form, buildForm(form, { allowEmpty: true, extraPoints: picks.solved, edits: (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) }), cams);
      const t0 = performance.now();
      const built = buildForm(form, { allowEmpty: true, extraPoints: picks.solved, edits: (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) });
      const ctx = { tex: (r) => ({ key: String(r), width: 64, height: 64 }), surface: false };
      const mesh = formMesh(built, { blueprint: def?.blueprint ?? null }, ctx);
      const ms = Math.round(performance.now() - t0);
      if (picks.solved.size) form.solved = Object.fromEntries([...picks.solved].map(([k, v]) => [k, v])); else delete form.solved;
      // store: the form on the blueprint, a form part when there is none
      const bp = { ...(def?.blueprint ?? { units: 'm', views: {} }), form };
      if (!bp.views) bp.views = {};
      const hasPart = (def?.parts || []).some((p) => p && p.type === 'form');
      // X2: a form of cameras / points only adds no part (and with no model yet it is stored on a new blueprint)
      const parts = [...(def?.parts || []), ...(hasPart || !built.masses.length ? [] : [{ type: 'form', id: 'form' }])];
      WEAR_AUDIT.clear();
      // X5 item 8: a form model with no class takes the class its size fits (it used to fall back to a weapon class)
      let formBig = 0;
      const fitClass = (() => { let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const m of built.masses) for (const p of m.polys) for (const id of p.ids) { const q = built.P.get(id); lo = lo.map((v, k) => Math.min(v, q[k])); hi = hi.map((v, k) => Math.max(v, q[k])); } const big = Math.max(...hi.map((v, k) => v - lo[k])); formBig = big; return CLASS_NAMES.find((n) => n !== 'fp_weapon' && CLASSES[n].size_m && big >= CLASSES[n].size_m[0] && big <= CLASSES[n].size_m[1]) ?? 'hero_prop'; })();
      // a blueprint-first model got the weapon class by default: a form far too big for it takes the class its size fits
      const reclass = !!def && !a.class && built.masses.length > 0 && fitClass !== def.class && (!def.class || (def.class === 'fp_weapon' && formBig > CLASSES.fp_weapon.size_m[1] && (def.parts || []).every((p) => p && (p.type === 'form' || p.hidden))));
      const r = def ? this.run('model_update', { name: a.name, blueprint: bp, parts, ...(reclass ? { class: fitClass } : {}) }) : !parts.length ? (this.run('model_blueprint', { name: a.name, blueprint: bp, sheet: false }), { triangles: 0 }) : this.run('model_create', { name: a.name, style: 'smooth', class: a.class ?? 'hero_prop', unwrap: false, parts, blueprint: bp });
      wearReply(mesh.formReport);
      const reply = {
        model: a.name, masses: mesh.formReport, points: built.P.size, edits: form.edits.length, build_ms: ms, triangles: r.triangles, ...(drawnIds.length ? { drawn: drawnIds } : {}),
        ...(converted ? { to_form: converted } : {}),
        ...(traceIn && traceIn.mass ? { trace: { mass: traceIn.mass, cam: traceIn.cam, ...(traceIn.tone_from_ref ? { tone_from_ref: traceIn.tone_from_ref } : {}), ...(built.masses.find((m) => m.id === massIdOf(traceIn.mass))?.traced ?? {}) } } : {}),
        ...(traceIn && traceIn.removed ? { trace_removed: traceIn.removed } : {}),
        ...(traceIn && traceIn.retoned ? { trace_retoned: traceIn.retoned } : {}),
        ...(changed ? { changed } : {}),
        ...(lowered.length ? { ids_lowered: lowered.slice(0, 8) } : {}),
        ...(reclass ? { class: `${def.class ?? 'none'} -> ${fitClass} (the form is ${r4(formBig)} m across; update {name, class} sets another)` } : {}),
        ...(built.use_warnings ? { use_warnings: built.use_warnings.slice(0, 6) } : {}),
        ...(built.point_warnings ? { point_warnings: built.point_warnings.slice(0, 6) } : {}),
        ...(a.patch || a.merge ? { sent_chars: JSON.stringify(a.patch ?? a.merge).length } : {}),
        ...facadeReply(built, mesh, (only) => formMesh(built, { blueprint: def?.blueprint ?? null }, ctx, only)),
        ...(Object.keys(cams).length ? { cameras: Object.fromEntries(Object.entries(cams).map(([n, c]) => [n, { pos: c.cam.pos.map(r4), fov: c.spec.fov, size: c.spec.size, ...(c.fit ? { rms_px: c.fit.rms_px, confidence: c.fit.confidence, residuals_px: c.fit.errors_px, offset: c.fit.offset_mode, look_down_deg: c.fit.look_down_deg, ...(c.fit.check_px ? { check_px: c.fit.check_px } : {}), ...(c.fit.fov_range_deg ? { fov_range_deg: c.fit.fov_range_deg } : {}), ...(c.fit.solved ? { solved: c.fit.solved } : {}), ...(c.fit.from ? { from: c.fit.from } : {}), ...(c.fit.note ? { note: c.fit.note } : {}), ...(c.fit.points ? { points: c.fit.points } : {}), ...(c.fit.assumed ? { assumed: c.fit.assumed } : {}), camera: c.fit.camera } : {}) }])) } : {}),
        ...(picks.rows.length ? { picks: picks.rows, reprojection_px: reprojection(form.picks, Object.fromEntries(Object.entries(cams).map(([n, c]) => [n, c.cam])), built.P) } : {}),
      };
      // overlay over a camera's image
      if (a.overlay) {
        const ov = a.overlay === true ? {} : a.overlay, name = (ov.ref !== undefined && cams[ov.ref] ? ov.ref : ov.cam) ?? Object.keys(cams)[0];
        const c = cams[name];
        // Y2: overlay {ref:"<ref id>"} (or cam naming an orthographic ref) = the model over that reference
        const oref = ov.ref ?? (!c && typeof ov.cam === 'string' && def?.refs?.[ov.cam] ? ov.cam : null);
        if (oref !== null && !cams[oref]) return { ...reply, ...this.run('model_refs', { name: a.name, overlay: { ...ov, id: oref }, hide: a.hide, only: a.only }) };
        if (!c) throw new Error(`overlay needs cam: one of form.cameras (${Object.keys(cams).join(', ') || 'none: add cameras:{ref:{image, pos, look, fov} | {image, fit:{pairs}}}'})`);
        if (!c.spec.image) throw new Error(`overlay: camera "${name}" has no image`);
        const img = loadImage(this, c.spec.image);
        // X2: the whole model (blueprint-built parts, hull, rooms, kit and the form) over the reference, scored on all of it
        const whole = wholeModelTris(this, build, a.name, { hide: ov.hide ?? a.hide, only: ov.only ?? a.only });
        const T = whole ? whole.T : meshTris3(mesh, unitsPerMetre({ style: 'smooth' }));
        // INT5: materials as the preview shows them (colour and wear textures, glass see-through, emissive glow); materials:false = plain grey
        const S = ov.materials === false ? null : whole ? whole.S : meshShade(mesh);
        const o = overlayImage(img, c.cam, T, built, ov, S);
        const mats = S ? { glass_tris: S.filter((x) => x.glass).length, emissive_tris: S.filter((x) => x.emissive).length } : { materials: false };
        reply.overlay_drew = whole ? { parts: whole.parts, triangles: T.length / 9, ...mats } : { parts: 'form masses only', triangles: T.length / 9, ...mats };
        const png = encodePNG(o.img.width, o.img.height, o.img.data);
        const file = exportPath(this, modelDefs(this).get(a.name), { path: ov.path ?? `${a.name}.form_overlay.png` }, '.png');
        fs.writeFileSync(file, png);
        Object.assign(reply, { overlay: file, image: png, ...(o.diff ? { diff: o.diff } : {}), legend: 'photo under the shaded model in its materials (glass see-through, emissive glowing; materials:false = plain grey); grey lines = face edges, orange = hard ridges, dashed blue = soft ridges, red dots = point ids; diff: white = model edge on a photo edge, yellow = model only, cyan = photo only; outline_on_photo_edges / outline_offset_px = where the shapes sit (missing detail does not lower them)' });
      }
      // X8: what the fitted camera really sees of each mass, and what covers the rest
      const seeThrough = (m) => ['glass', 'canopy', 'holo', 'wire'].includes(thinByDesign(m));
      if (a.visible) {
        const vv = a.visible === true ? {} : a.visible, name = vv.cam ?? Object.keys(cams)[0], c = cams[name];
        if (!c) throw new Error(`visible needs cam: one of form.cameras (${Object.keys(cams).join(', ') || 'none'})`);
        // Y3 (2e): the model's other parts (blueprint parts, placed models) are rows too, and cover the masses
        let extra = [];
        const dv = modelDefs(this).get(a.name);
        if (dv && (dv.parts || []).some((p) => p && !p.hidden && p.type !== 'form')) { try { const bb = build(this, dv); extra = partMasses(bb.mesh, dv.parts, unitsPerMetre(dv), bb.shift || [0, 0, 0]); } catch (err) { reply.visible_note = `the model's parts could not be built for the check (${err.message}); form masses only`; } }
        reply.visible = visibility(built, c.cam, name, { size: vv.size, seeThrough: (m) => (m.partTris ? !!m.see : seeThrough(m)), extra });
        if (!reply.visible.masses.length) reply.visible.note = 'nothing to check: the model has no visible form mass, blueprint part or placed model';
      } else if (a.overlay && reply.overlay) {
        const name = (a.overlay === true ? {} : a.overlay).cam ?? Object.keys(cams)[0];
        reply.occlusion = visibilityLine(visibility(built, cams[name].cam, name, { size: 240, seeThrough }));
      }
      const hiddenIds = new Set(built.masses.filter((m) => m.hidden).map((m) => m.id)); // X2: a hidden mass (a cutter, a helper) does not steer next
      // X5 item 8: masses the facade check exempts (glass, canopy, holo, thin by design) are open on purpose: no "close the open edges" next
      const thinIds = new Set(built.masses.filter((m) => !m.hidden && thinByDesign(m)).map((m) => m.id));
      const bad = (mesh.formReport || []).filter((m) => m.fix && !hiddenIds.has(m.mass) && !(thinIds.has(m.mass) && m.fix.every((x) => /^close the open edges/.test(x))));
      const stale = compactFormReply(reply, a, built, sig0);
      // Y3: a problem on a mass this call did not touch is a known issue (listed once, short), not the next step again
      const badNow = bad.filter((m) => !stale.has(m.mass));
      if (bad.length && !badNow.length) reply.next = `preview {name:"${a.name}"} to look (known issues on ${idList(bad.map((m) => m.mass), 4).join(', ')} are unchanged: see known_issues)`;
      else reply.next = badNow.length ? `fix ${badNow[0].mass}: ${badNow[0].fix[0]}` : bad.length ? `fix ${bad[0].mass}: ${bad[0].fix[0]}` : a.overlay ? 'move the points that sit off the photo edges (edit {op:"move", pt, to} or a pick), then form {name, overlay} again' : `preview {name:"${a.name}"} to look; edit {op, ..} to change it; overlay:{cam} to check it over a reference`;
      return reply;
    },
  };
}
/** X10: per-mass signatures of a stored form as it builds now (a form that does not build: none). */
function oldSignatures(form) {
  try { return formSignatures(buildForm(clone(form), { allowEmpty: true, extraPoints: form.solved ? new Map(Object.entries(form.solved)) : null, edits: Array.isArray(form.edits) && form.edits.length ? (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) : null })); } catch { return new Map(); }
}
/**
 * X10 item 1: the short form reply. A call that did not re-send the whole form (patch, merge, edit, overlay), or a form
 * of more than 24 masses, lists only the masses this call changed (and any with a problem) plus a summary of the rest;
 * identical warnings are grouped once with the ids. reply:"full" keeps every mass.
 */
function compactFormReply(reply, a, built, sig0) {
  const reps = reply.masses || [], stale = new Set();
  if (wantsFull(a)) return stale;
  if (!sig0 && reps.length <= 24) { shareWear(reply); return stale; }
  const sig1 = formSignatures(built), list = new Set();
  // a whole form of many masses sent again: the masses with a problem are listed, the rest summed
  if (sig0) for (const [id, h] of sig1) if (sig0.get(id) !== h) list.add(id);
  // Y3: masses with a geometry problem that this call left as they were: one short line each instead of the whole report
  const known = [];
  if (sig0) for (const r of reps) if (!list.has(r.mass) && sig0.has(r.mass) && r.fix && !r.skin_warnings) { stale.add(r.mass); known.push(`${r.mass}: ${r.fix[0]}`); }
  const c = compactMasses(reps.filter((r) => !stale.has(r.mass)), list, sig0 ? 'count' : 'group');
  if (known.length) reply.known_issues = { unchanged_by_this_call: known.length > 6 ? [...known.slice(0, 6), `+${known.length - 6} more`] : known, note: 'reply:"full" lists these masses in full' };
  if (c.masses_rest && !sig0) c.masses_rest.note = 'built without a problem; reply:"full" lists every mass';
  reply.masses = c.masses;
  if (c.masses_rest) reply.masses_rest = c.masses_rest;
  if (c.warnings_shared) reply.warnings_shared = c.warnings_shared;
  if (sig0) { const gone = [...sig0.keys()].filter((id) => !sig1.has(id)); if (gone.length) reply.masses_removed = idList(gone); }
  shareWear(reply);
  return stale;
}
/** Y3: the same wear_drawn line on 3+ listed masses (use-copies) is said once with the ids. */
function shareWear(reply) {
  const by = new Map();
  for (const r of reply.masses || []) if (typeof r.wear_drawn === 'string') { if (!by.has(r.wear_drawn)) by.set(r.wear_drawn, []); by.get(r.wear_drawn).push(r.mass); }
  const shared = [...by].filter(([, ids]) => ids.length >= 3);
  if (!shared.length) return;
  const S = new Set(shared.map(([w]) => w));
  reply.masses = reply.masses.map((r) => { if (!S.has(r.wear_drawn)) return r; const { wear_drawn, ...rest } = r; return rest; });
  reply.wear_drawn_shared = shared.map(([w, ids]) => ({ wear_drawn: w, masses: idList(ids) }));
}
/** X5 item 1: the wear the full build really drew on each mass (faces per key, tile size) and what it could not draw. */
function wearReply(reports) {
  for (const rep of reports || []) {
    const au = rep.surface && WEAR_AUDIT.get(`${rep.mass}|${rep.surface.join('|')}`);
    if (!au) continue;
    rep.wear_drawn = au.line;
    if (au.warnings.length) rep.surface_warnings = [...new Set([...(rep.surface_warnings || []), ...au.warnings])];
  }
}
export { EDIT_OPS, massPolys };
export const _test = { Mesh };
