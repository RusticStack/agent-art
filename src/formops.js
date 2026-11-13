// art_model form (FM1): store / merge a form on the model's blueprint, solve cameras and clicked points, apply and
// replay direct edits, convert any other part to editable form data, and see the form over a reference image.
//
// form {name, form?:{..} (replace) | merge?:{points?, masses?, cameras?, picks?} | remove?:{points?, masses?, picks?},
//       edit?:{op, ..}|[..], undo?:n, to_form?:{part, facets?, as?, hide?}, overlay?:{cam, opacity?, wire?, labels?, diff?, size?},
//       report?:true}
import fs from 'node:fs';
import path from 'node:path';
import { modelDefs } from './modelstore.js';
import { buildForm, massPolys, formMesh, r4, newell } from './model/form.js';
import { applyEdit, EDIT_OPS } from './model/formedit.js';
import { camOf, fitPairs, solvePick, reprojection } from './model/formcam.js';
import { decodeImage } from './jpeg.js';
import { encodePNG } from './png.js';
import { decimateMesh } from './simplify.js';
import { unitsPerMetre } from './model/style.js';
import { FONT, FONT_H } from './doc.js';
import { meshTris3, featureSegs, imageEdges, dilate } from './model/compare2.js';
import { Mesh } from './model/mesh.js';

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
export function overlayImage(img, c, T, built, o = {}) {
  const W0 = img.width, H0 = img.height, sc = Math.min(1, (o.size ?? 1024) / Math.max(W0, H0));
  const W = Math.max(16, Math.round(W0 * sc)), H = Math.max(16, Math.round(H0 * sc));
  const out = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = (Math.min(H0 - 1, Math.floor((y + 0.5) / sc)) * W0 + Math.min(W0 - 1, Math.floor((x + 0.5) / sc))) * 4; out.data.set([img.data[s], img.data[s + 1], img.data[s + 2], 255], (y * W + x) * 4); }
  const pr = (X) => { const q = c.project(X); return q ? [q[0] * sc, q[1] * sc, q[2]] : null; };
  // shaded model: per-triangle Lambert, z-buffered
  const zb = new Float32Array(W * H).fill(Infinity), mask = new Uint8Array(W * H), op = o.opacity ?? 0.5;
  const L = unit([0.4, 0.8, 0.5]);
  const shade = new Float32Array(W * H);
  for (let t = 0; t < T.length; t += 9) {
    const A = [T[t], T[t + 1], T[t + 2]], B = [T[t + 3], T[t + 4], T[t + 5]], C = [T[t + 6], T[t + 7], T[t + 8]];
    const p = [pr(A), pr(B), pr(C)]; if (p.some((q) => !q)) continue;
    const n = unit(newell([A, B, C])), lum = 0.35 + 0.65 * Math.abs(dot(n, L));
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]); if (Math.abs(d) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const q = y * W + x, z = w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2];
      if (z < zb[q]) { zb[q] = z; mask[q] = 1; shade[q] = lum; }
    }
  }
  for (let q = 0; q < W * H; q++) if (mask[q]) { const v = 225 * shade[q]; for (let k = 0; k < 3; k++) out.data[q * 4 + k] = out.data[q * 4 + k] * (1 - op) + [v, v * 1.02, v * 1.06][k] * op; }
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
export function wholeModelTris(engine, build, name) {
  const def = modelDefs(engine).get(name);
  if (!def || !(def.parts || []).length) return null;
  try {
    const bb = build(engine, def);
    return { T: meshTris3(bb.mesh, unitsPerMetre(def), bb.shift || [0, 0, 0]), parts: def.parts.filter((p) => p && !p.hidden).length };
  } catch { return null; }
}

// ---------- the action ----------
export function formOpsFor(api) {
  const { build } = api;
  const exportPath = (engine, def, a, ext) => { let file = engine.resolvePath(a.path || `${def.name}${ext}`, engine.exportDir); if (!file.toLowerCase().endsWith(ext)) file += ext; fs.mkdirSync(path.dirname(file), { recursive: true }); return file; };
  return {
    model_form(a) {
      if (!a.name) throw new Error('form needs name (the model the form belongs to; a new name creates it)');
      const def = modelDefs(this).get(a.name);
      let form = clone(def?.blueprint?.form ?? null);
      if (a.form !== undefined) form = clone(a.form);
      if (a.merge) {
        form = form ?? { points: {}, masses: [] };
        const mg = a.merge;
        if (mg.points) form.points = { ...(form.points || {}), ...mg.points };
        if (mg.mirror !== undefined) form.mirror = mg.mirror;
        if (mg.masses) { form.masses = form.masses || []; for (const m of mg.masses) { const i = form.masses.findIndex((x) => x.id === m.id); if (i >= 0) form.masses[i] = m; else form.masses.push(m); } }
        if (mg.cameras) form.cameras = { ...(form.cameras || {}), ...mg.cameras };
        if (mg.picks) { form.picks = form.picks || []; for (const p of mg.picks) { const i = form.picks.findIndex((x) => x.id === p.id); if (i >= 0) form.picks[i] = p; else form.picks.push(p); } }
      }
      if (a.remove) {
        if (!form) throw new Error(`model "${a.name}" has no form to remove from`);
        for (const id of a.remove.points || []) delete form.points[id];
        if (a.remove.masses) form.masses = (form.masses || []).filter((m) => !a.remove.masses.includes(m.id));
        if (a.remove.picks) form.picks = (form.picks || []).filter((p) => !a.remove.picks.includes(p.id));
      }
      let converted = null;
      if (a.to_form) {
        if (!def) throw new Error(`to_form needs an existing model "${a.name}" with the part to convert`);
        const tf = a.to_form, parts = def.parts || [];
        const sel = parts.map((p, i) => [p, i]).filter(([p, i]) => (Array.isArray(tf.part) ? tf.part : [tf.part]).some((x) => x === i || x === p.id || x === p.name));
        if (!sel.length) throw new Error(`to_form part must be a part index or id of "${a.name}" (0..${parts.length - 1}); got ${JSON.stringify(tf.part)}`);
        const sub0 = { ...def, parts: sel.map(([p]) => ({ ...p, hidden: false })) };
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
        converted = { mass: mid, from_parts: sel.map(([, i]) => i), points: Object.keys(r.points).length, faces: r.mass.faces.length, ridges: r.mass.ridges.length, hid_source: tf.hide !== false };
        if (tf.hide !== false) for (const [, i] of sel) parts[i] = { ...parts[i], hidden: true };
      }
      if (!form) throw new Error(`model "${a.name}" has no form yet: form {name, form:{points:{id:[x,y,z]}, masses:[{id, faces:[[ids], ..]}]}} (art_help {topic:"3d", section:"form"})`);
      // cameras, picks
      const P0 = new Map(Object.entries(form.points || {}));
      const cams = solveCameras(this, form, P0);
      const picks = solvePicks(this, form, cams);
      // edits: resolve picks against the current build, check by building, then store
      form.edits = form.edits || [];
      if (a.undo !== undefined) { const n = Math.max(1, Math.round(Number(a.undo) || 1)); form.edits.splice(Math.max(0, form.edits.length - n), n); }
      const newEdits = a.edit === undefined ? [] : Array.isArray(a.edit) ? a.edit : [a.edit];
      for (const [i, e0] of newEdits.entries()) {
        if (!e0 || typeof e0 !== 'object' || !EDIT_OPS.includes(e0.op)) throw new Error(`edit[${i}].op must be one of ${EDIT_OPS.join(', ')}`);
        const cur = buildForm(form, { allowEmpty: true, extraPoints: picks.solved, edits: (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) });
        form.edits.push(resolvePick(e0, cur, cams, `edit[${i}]`));
      }
      const t0 = performance.now();
      const built = buildForm(form, { allowEmpty: true, extraPoints: picks.solved, edits: (F) => form.edits.forEach((e, j) => applyEdit(F, e, `edits[${j}]`)) });
      const ctx = { tex: (r) => ({ key: String(r), width: 64, height: 64 }) };
      const mesh = formMesh(built, {}, ctx);
      const ms = Math.round(performance.now() - t0);
      if (picks.solved.size) form.solved = Object.fromEntries([...picks.solved].map(([k, v]) => [k, v])); else delete form.solved;
      // store: the form on the blueprint, a form part when there is none
      const bp = { ...(def?.blueprint ?? { units: 'm', views: {} }), form };
      if (!bp.views) bp.views = {};
      const hasPart = (def?.parts || []).some((p) => p && p.type === 'form');
      // X2: a form of cameras / points only adds no part (and with no model yet it is stored on a new blueprint)
      const parts = [...(def?.parts || []), ...(hasPart || !built.masses.length ? [] : [{ type: 'form', id: 'form' }])];
      const r = def ? this.run('model_update', { name: a.name, blueprint: bp, parts }) : !parts.length ? (this.run('model_blueprint', { name: a.name, blueprint: bp, sheet: false }), { triangles: 0 }) : this.run('model_create', { name: a.name, style: 'smooth', class: a.class ?? 'hero_prop', unwrap: false, parts, blueprint: bp });
      const reply = {
        model: a.name, masses: mesh.formReport, points: built.P.size, edits: form.edits.length, build_ms: ms, triangles: r.triangles,
        ...(converted ? { to_form: converted } : {}),
        ...(Object.keys(cams).length ? { cameras: Object.fromEntries(Object.entries(cams).map(([n, c]) => [n, { pos: c.cam.pos.map(r4), fov: c.spec.fov, size: c.spec.size, ...(c.fit ? { rms_px: c.fit.rms_px, confidence: c.fit.confidence, residuals_px: c.fit.errors_px, offset: c.fit.offset_mode, look_down_deg: c.fit.look_down_deg, ...(c.fit.from ? { from: c.fit.from } : {}), ...(c.fit.note ? { note: c.fit.note } : {}), camera: c.fit.camera } : {}) }])) } : {}),
        ...(picks.rows.length ? { picks: picks.rows, reprojection_px: reprojection(form.picks, Object.fromEntries(Object.entries(cams).map(([n, c]) => [n, c.cam])), built.P) } : {}),
      };
      // overlay over a camera's image
      if (a.overlay) {
        const ov = a.overlay === true ? {} : a.overlay, name = ov.cam ?? Object.keys(cams)[0];
        const c = cams[name];
        if (!c) throw new Error(`overlay needs cam: one of form.cameras (${Object.keys(cams).join(', ') || 'none: add cameras:{ref:{image, pos, look, fov} | {image, fit:{pairs}}}'})`);
        if (!c.spec.image) throw new Error(`overlay: camera "${name}" has no image`);
        const img = loadImage(this, c.spec.image);
        // X2: the whole model (blueprint-built parts, hull, rooms, kit and the form) over the reference, scored on all of it
        const whole = wholeModelTris(this, build, a.name);
        const T = whole ? whole.T : meshTris3(mesh, unitsPerMetre({ style: 'smooth' }));
        const o = overlayImage(img, c.cam, T, built, ov);
        reply.overlay_drew = whole ? { parts: whole.parts, triangles: T.length / 9 } : { parts: 'form masses only', triangles: T.length / 9 };
        const png = encodePNG(o.img.width, o.img.height, o.img.data);
        const file = exportPath(this, modelDefs(this).get(a.name), { path: ov.path ?? `${a.name}.form_overlay.png` }, '.png');
        fs.writeFileSync(file, png);
        Object.assign(reply, { overlay: file, image: png, ...(o.diff ? { diff: o.diff } : {}), legend: 'photo under the shaded model; grey = face edges, orange = hard ridges, dashed blue = soft ridges, red dots = point ids; diff: white = model edge on a photo edge, yellow = model only, cyan = photo only; outline_on_photo_edges / outline_offset_px = where the shapes sit (missing detail does not lower them)' });
      }
      const hiddenIds = new Set(built.masses.filter((m) => m.hidden).map((m) => m.id)); // X2: a hidden mass (a cutter, a helper) does not steer next
      const bad = (mesh.formReport || []).filter((m) => m.fix && !hiddenIds.has(m.mass));
      reply.next = bad.length ? `fix ${bad[0].mass}: ${bad[0].fix[0]}` : a.overlay ? 'move the points that sit off the photo edges (edit {op:"move", pt, to} or a pick), then form {name, overlay} again' : `preview {name:"${a.name}"} to look; edit {op, ..} to change it; overlay:{cam} to check it over a reference`;
      return reply;
    },
  };
}
export { EDIT_OPS, massPolys };
export const _test = { Mesh };
