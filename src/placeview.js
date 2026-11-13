// Seeing a place (package E0): named shots, fog, a camera-following sky and a scale figure for `art_model preview`.
// One module decides every camera, so the software rasterizer (renderPlaceSoftware) and the three.js preview
// (src/preview3/model.js) show the same shots. All lengths in here are internal px of the model (the unit the
// meshes are in; 32 px = 1 m for smooth models and the pixel default, `scale` px per m otherwise): the op boundary
// has already turned metres into px for smooth models (src/model/style.js), and replies turn them back.
// The analysis (footprint, walkable floors, solids, cameras, figures, the section) is src/placewalk.js.
//
//   shots   "eye" (1.7 m above a walkable surface, aimed at the mass centre and the tallest structure), "plan"
//           (orthographic top-down with a scale bar and a north arrow), "aerial" (three-quarter view framing the
//           whole footprint), "walk" (eye-level frames along the longest walkable path)
//   fog     {color, start, end} | {color, density}; sky {top, horizon, ground}: the horizon follows the camera pitch
//   figure  a 1.8 m figure drawn in previews only (it is never part of the model or its export)
//   floor / at / cut   steer the guess: the floor height, a point on the floor, the section of a roofed place
//
// Walkable surfaces: the `walk` markers of the model when it has any (kit rooms, ships), else the top-facing
// surfaces a person could stand on (flat, 1.8 m of head room, no solid in the standing column, large enough to stand
// on); a covered floor (an interior) beats the roof over it. The reply says which, and how to override.
import { parseColor } from './color.js';
import { dot } from './model3d.js';
import { makeCamera, renderCamera, renderViewItems, cameraPitch } from './raster3d.js';
import { FONT, FONT_H, textWidth } from './doc.js';
import { packImages } from './sheet.js';
import { encodePNG } from './png.js';
import { Mesh } from './model/mesh.js';
import { mT } from './model/math.js';
import { analyse, proxyGroups, buildSolids, findWalkable, chooseFloor, eyeShots, walkShots, figureSpots, clipGroupsY, basisOf, levelOf, EYE_M, FIGURE_M, FOV, MIN_AREA_M2 } from './placewalk.js';

export { analyse, findWalkable };
const D2R = Math.PI / 180;
export const SHOT_NAMES = ['eye', 'plan', 'aerial', 'walk', 'vista'];
export const DEFAULT_SHOTS = ['eye', 'plan', 'aerial'];
const BG = [30, 33, 40];
const DAYLIGHT = { top: [111, 155, 209], horizon: [219, 230, 239], ground: [168, 172, 160] };

/** True when the call asks for anything this module draws (shots, fog, sky, figure, or a floor / at / cut steer). */
export const wantsPlace = (a) => a.shots !== undefined || a.fog !== undefined || a.sky !== undefined || a.figure !== undefined || a.floor !== undefined || a.at !== undefined || a.cut !== undefined;
/** The place options preview the model at rest: one state, no pose / clip / channel / damage / lod. hide / only work (they filter the parts). */
export function placeGuard(a) {
  const bad = ['channel', 'clip', 'pose', 'parts', 'bones', 'morph', 'damage', 'lod'].filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== false);
  if (bad.length) throw new Error(`shots / fog / sky / figure preview the model at rest: drop ${bad.join(', ')}, or drop the place options`);
}
/** The tile size of a place preview, the same in both renderers: shots and a single free camera 384, a sheet of views 192. */
export const placeSize = (a) => a.size ?? (a.shots !== undefined || a.views?.length === 1 ? 384 : 192);
/** The free cameras of a place preview: views, else a lone `view` (when no shots are drawn). */
export const placeViews = (a) => (a.views && a.views.length ? a.views : a.view !== undefined && a.view !== null && a.shots === undefined ? [a.view] : a.views);
/** The throwaway definition of one scale figure of height h (px): the room kit's figure assembly in a colour that shows on pale decks. Never stored. */
export const figureDef = (h) => ({ name: '_preview_figure', unwrap: false, parts: [{ type: 'figure', h, color: '#e8663d' }] });

// ---------- options ----------
const colorOf = (v, what) => {
  try { const c = parseColor(v); return [c[0], c[1], c[2]]; } catch { throw new Error(`${what} must be a colour like "#f6c9c0", got ${JSON.stringify(v)}`); }
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** The valid key nearest to `key` (edit distance of 2 or less, or a shared start), else null. */
function nearest(key, valid) {
  const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
  let best = null, bd = 3;
  for (const v of valid) { const d = v.startsWith(key) || key.startsWith(v) ? 1 : lev(key.toLowerCase(), v); if (d < bd) { bd = d; best = v; } }
  return best;
}
/** Unknown keys of an options object are errors, with the nearest valid key when there is one. */
function onlyKeys(o, valid, what) {
  for (const k of Object.keys(o)) {
    if (valid.includes(k)) continue;
    const m = nearest(k, valid);
    throw new Error(`${what} has no "${k}"${m ? `; did you mean "${m}"?` : ''} Keys: ${valid.join(', ')}`);
  }
}

/**
 * shots: "eye" | ["eye", "plan", {shot:"eye", count:3, height}, {shot:"walk", frames:4}] | true -> [{shot, count?, frames?, height?}] or null.
 * notes (optional list) gets a line for every value that was changed (count capped at 6, frames clamped to 2..12).
 */
export function normShots(v, notes = []) {
  if (v === undefined || v === null || v === false) return null;
  const list = v === true ? DEFAULT_SHOTS : Array.isArray(v) ? v : [v];
  if (!list.length) throw new Error(`shots is empty: use ${JSON.stringify(DEFAULT_SHOTS)} (names: ${SHOT_NAMES.join(', ')})`);
  return list.map((s) => {
    const o = typeof s === 'string' ? { shot: s } : s;
    if (!isObj(o) || !SHOT_NAMES.includes(o.shot)) throw new Error(`shots entries are ${SHOT_NAMES.join(', ')} or {shot, count?, frames?, height?}, got ${JSON.stringify(s)}`);
    onlyKeys(o, ['shot', 'count', 'frames', 'height'], `shot "${o.shot}"`);
    if (o.shot !== 'eye' && o.count !== undefined) throw new Error(`count is for eye shots (shot "${o.shot}" has no count${o.shot === 'walk' ? '; use frames' : ''})`);
    if (o.shot !== 'walk' && o.frames !== undefined) throw new Error(`frames is for walk shots (shot "${o.shot}" has no frames${o.shot === 'eye' ? '; use count' : ''})`);
    if (o.height !== undefined && o.shot !== 'eye' && o.shot !== 'walk') throw new Error(`height is the eye height of eye and walk shots (shot "${o.shot}" has none)`);
    const out = { shot: o.shot };
    if (o.shot === 'eye') {
      const n = Math.round(Number(o.count ?? 3)) || 3;
      out.count = Math.max(1, Math.min(6, n));
      if (n > 6) notes.push(`eye count ${o.count} capped at 6`);
    }
    if (o.shot === 'walk') {
      const n = Math.round(Number(o.frames ?? 4)) || 4;
      out.frames = Math.max(2, Math.min(12, n));
      if (n > 12 || n < 2) notes.push(`walk frames ${o.frames} clamped to ${out.frames} (2 to 12)`);
    }
    if (o.height !== undefined) { out.height = Number(o.height); if (!(out.height > 0)) throw new Error(`shots height must be a length above 0 (default 1.7 m), got ${JSON.stringify(o.height)}`); }
    return out;
  });
}

/**
 * fog: true | {color, start, end} | {color, density} -> {color:[r,g,b], kind:'linear'|'exp2', start, end | density} (px) or null.
 * near / far are read as start / end. show(px) writes a length the way the caller typed it (metres with a unit for smooth models).
 */
export function fogSpec(f, diag, horizon = null, show = (v) => String(v)) {
  if (f === undefined || f === null || f === false) return null;
  const o = f === true ? {} : f;
  if (typeof o !== 'object' || Array.isArray(o)) throw new Error('fog must be true, {color, start, end} or {color, density} (lengths in model units)');
  onlyKeys(o, ['color', 'start', 'end', 'near', 'far', 'density'], 'fog');
  if (o.near !== undefined && o.start !== undefined) throw new Error('fog has both near and start: they are the same thing, give one');
  if (o.far !== undefined && o.end !== undefined) throw new Error('fog has both far and end: they are the same thing, give one');
  const s0 = o.start ?? o.near, e0 = o.end ?? o.far;
  if (o.density !== undefined && (s0 !== undefined || e0 !== undefined)) throw new Error('fog takes start + end (linear) or density (exponential), not both: drop one');
  const color = colorOf(o.color ?? (horizon ? horizon.map((v) => Math.round(v)) : '#c9d3e0'), 'fog.color');
  if (o.density !== undefined) {
    const density = Number(o.density);
    if (!(density > 0)) throw new Error('fog.density must be above 0 (per model unit; 0.01 per metre is thin haze)');
    return { color, kind: 'exp2', density };
  }
  const start = s0 === undefined ? diag * 0.15 : Number(s0), end = e0 === undefined ? diag * 1.2 : Number(e0);
  if (!(start >= 0) || !(end > start)) throw new Error(`fog needs 0 <= start < end, got start ${s0 === undefined ? 'default' : show(start)}, end ${e0 === undefined ? 'default' : show(end)}: e.g. fog:{color:"#f6c9c0", start:40, end:500}`);
  return { color, kind: 'linear', start, end };
}

/**
 * sky: true | {top, horizon, ground} -> {top, horizon, ground} as [r, g, b], or null. Without a sky, fog gets one
 * whose horizon is the fog colour (distant things fade into it); `dflt` asks for daylight when nothing else is set.
 */
export function skySpec(s, fog, dflt = false) {
  if ((s === undefined || s === null || s === false) && !fog) return dflt ? DAYLIGHT : null;
  const o = s && typeof s === 'object' ? s : {};
  if (s && typeof s !== 'object' && s !== true) throw new Error('sky must be true or {top, horizon, ground} (colours like "#c98aa8")');
  if (s && typeof s === 'object') { if (Array.isArray(s)) throw new Error('sky must be true or {top, horizon, ground} (colours like "#c98aa8")'); onlyKeys(o, ['top', 'horizon', 'ground'], 'sky'); }
  const horizon = o.horizon !== undefined ? colorOf(o.horizon, 'sky.horizon') : fog ? fog.color : DAYLIGHT.horizon;
  return {
    horizon,
    top: o.top !== undefined ? colorOf(o.top, 'sky.top') : fog ? mix(horizon, [70, 100, 160], 0.45) : DAYLIGHT.top,
    ground: o.ground !== undefined ? colorOf(o.ground, 'sky.ground') : mix(horizon, [60, 60, 60], 0.18),
  };
}

/** figure: true | [[x, z] | [x, y, z], ...] -> {on, spots (positions as given) | null}. Anything else is an error that shows the valid forms. */
export function figureSpec(v) {
  if (v === undefined || v === null || v === false) return { on: false, spots: null };
  if (v === true) return { on: true, spots: null };
  const forms = 'figure:true, or positions figure:[[x, z], [x, y, z]] (metres in smooth models)';
  if (!Array.isArray(v) || !v.length) throw new Error(`figure must be ${forms}; got ${JSON.stringify(v)}`);
  const spots = v.map((p, i) => {
    if (!Array.isArray(p) || (p.length !== 2 && p.length !== 3) || !p.every((c) => typeof c === 'number' && Number.isFinite(c))) throw new Error(`figure position ${i + 1} must be [x, z] or [x, y, z] with numbers, got ${JSON.stringify(p)}; use ${forms}`);
    return p;
  });
  return { on: true, spots };
}

/** floor / at / cut -> {floor, at, cut}: floor a height, at [x, z], cut false | true | a height above the floor. */
export function steerSpec(a) {
  const out = {};
  if (a.floor !== undefined && a.floor !== null) { if (typeof a.floor !== 'number' || !Number.isFinite(a.floor)) throw new Error(`floor must be a height (a number, e.g. floor:8.4), got ${JSON.stringify(a.floor)}`); out.floor = a.floor; }
  if (a.at !== undefined && a.at !== null) {
    if (!Array.isArray(a.at) || a.at.length !== 2 || !a.at.every((c) => typeof c === 'number' && Number.isFinite(c))) throw new Error(`at must be a point [x, z] on the floor, got ${JSON.stringify(a.at)}`);
    out.at = a.at;
  }
  if (out.floor !== undefined && out.at !== undefined) throw new Error('floor and at both choose the floor: give one');
  if (a.cut !== undefined && a.cut !== null) {
    if (a.cut !== true && a.cut !== false && !(typeof a.cut === 'number' && a.cut > 0)) throw new Error(`cut must be true, false (keep the roof) or a height above the floor (a number above 0, e.g. cut:2.5), got ${JSON.stringify(a.cut)}`);
    out.cut = a.cut;
  }
  return out;
}

// ---------- shots without a camera search ----------
/** Three-quarter camera that frames the footprint box (all eight corners inside a 0.88 margin of the frame). */
function aerialShot(an) {
  const yaw = 30 * D2R, pitch = 35 * D2R, fov = FOV.aerial, th = Math.tan((fov / 2) * D2R) * 0.88;
  const dirv = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const corners = [];
  for (const x of [an.box.min[0], an.box.max[0]]) for (const y of [an.y0, an.y1]) for (const z of [an.box.min[1], an.box.max[1]]) corners.push([x, y, z]);
  let look = an.centre.slice(), d = an.diag;
  const extent = (dd) => {
    const pos = look.map((v, i) => v + dirv[i] * dd), [xc, yc, zc] = basisOf(pos, look);
    let ok = true, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, zs = 0;
    for (const p of corners) {
      const q = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]], zd = -dot(q, zc);
      if (zd < 1e-3) { ok = false; continue; }
      const x = dot(q, xc) / zd, y = dot(q, yc) / zd;
      if (Math.abs(x) > th || Math.abs(y) > th) ok = false;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); zs += zd;
    }
    return { ok, x0, x1, y0, y1, zd: zs / corners.length, xc, yc };
  };
  for (let it = 0; it < 3; it++) {
    let lo = an.diag * 0.2, hi = an.diag * 40;
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (extent(mid).ok) hi = mid; else lo = mid; }
    d = hi;
    const e = extent(d), sx = ((e.x0 + e.x1) / 2) * e.zd, sy = ((e.y0 + e.y1) / 2) * e.zd;   // re-centre the frame on the box
    look = look.map((v, i) => v + e.xc[i] * sx + e.yc[i] * sy);
  }
  return { shot: 'aerial', label: 'aerial', kind: 'persp', pos: look.map((v, i) => v + dirv[i] * d), look, fov, aim: 'whole footprint', sub: '3/4 VIEW' };
}

/** The orthographic plan: fit points (the footprint corners) and the scale bar / north arrow overlay data. */
function planShot(an) {
  const [x0, z0] = an.box.min, [x1, z1] = an.box.max;
  return { shot: 'plan', label: 'plan', kind: 'ortho', fit: [[x0, an.y0, z0], [x1, an.y0, z0], [x1, an.y0, z1], [x0, an.y0, z1]], sub: 'TOP, N UP' };
}

/** Screen px per model px of the plan view of an S x S frame (the rule of makeCamera / frameCamera for the top view). */
export function planScale(fit, S) {
  const margin = Math.max(2, Math.round(S * 0.06));
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of fit) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  return Math.min((S - 2 * margin) / Math.max(1e-6, x1 - x0), (S - 2 * margin) / Math.max(1e-6, z1 - z0));
}

// ---------- the plan overlay: scale bar and north arrow ----------
const NICE = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
/** Draw the scale bar (bottom left) and a north arrow (top right; north is -z, up in the plan) on an RGBA image. k: screen px per model px. */
export function drawPlanOverlay(img, k, ppm) {
  const { width: W, height: H, data } = img;
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; data.set(c, (y * W + x) * 4); };
  const dark = [10, 12, 16, 255], white = [245, 247, 250, 255];
  const text = (s, x, y) => {
    const draw = (ox, oy, col) => { let cx = x + ox; for (const ch of String(s).toUpperCase()) { const g = FONT[ch] || FONT['?']; for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') put(cx + gx, y + oy + gy, col); cx += g[0].length + 1; } };
    for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) draw(ox, oy, dark);
    draw(0, 0, white);
  };
  const perM = ppm * k, maxPx = W * 0.3;
  let m = NICE[0];
  for (const v of NICE) if (v * perM <= maxPx) m = v;
  const len = Math.max(4, Math.round(m * perM)), x0 = 8, y0 = H - 14;
  for (let x = x0 - 1; x <= x0 + len + 1; x++) for (let y = y0 - 1; y <= y0 + 3; y++) put(x, y, dark);
  for (let x = x0; x <= x0 + len; x++) for (let y = y0; y <= y0 + 2; y++) put(x, y, white);
  for (const x of [x0, x0 + len]) for (let y = y0 - 4; y <= y0; y++) { put(x - 1, y, dark); put(x + 1, y, dark); }
  for (const x of [x0, x0 + len]) for (let y = y0 - 3; y <= y0; y++) put(x, y, white);
  text(`${m < 1 ? m : Math.round(m)} M`, x0, y0 - 6 - FONT_H);
  // north arrow: a shaft and a head pointing up the image, N below it
  const ax = W - 14, top = 8, base = 8 + 22;
  for (let y = top - 1; y <= base + 1; y++) for (let x = ax - 2; x <= ax + 2; x++) put(x, y, dark);
  for (let i = 0; i <= 7; i++) for (let x = ax - i - 1; x <= ax + i + 1; x++) put(x, top + i, dark);
  for (let y = top; y <= base; y++) put(ax, y, white);
  for (let i = 0; i <= 6; i++) for (let x = ax - i; x <= ax + i; x++) put(x, top + i, white);
  text('N', ax - Math.floor(textWidth('N') / 2), base + 4);
  return img;
}

/** Composite a straight-alpha image over an opaque background image (both RGBA, same size); returns a new image. */
export function overBackground(img, bg) {
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const a = img.data[i + 3] / 255;
    out[i] = img.data[i] * a + bg[i] * (1 - a); out[i + 1] = img.data[i + 1] * a + bg[i + 1] * (1 - a); out[i + 2] = img.data[i + 2] * a + bg[i + 2] * (1 - a); out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/**
 * The figures as one mesh (px): buildFigure(height px) -> built mesh of one 1.8 m figure with its feet on y = 0, any
 * x / z; copied to each spot. Preview only: nothing here is stored or exported.
 */
export function figureMesh(buildFigure, spots, ppm) {
  const base = buildFigure(FIGURE_M * ppm), b = base.bounds(), out = new Mesh();
  for (const [x, y, z] of spots) out.add(base.clone().transform(mT(x - (b.min[0] + b.max[0]) / 2, y - b.min[1], z - (b.min[2] + b.max[2]) / 2)));
  return out;
}

// ---------- the plan of a preview ----------
const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * Everything a place preview needs, once: cameras, fog, sky, figures, the section, and the reply fields.
 * groups: mesh groups (px); markers: the build's markers; a: the call; env: {ppm, smooth, buildFigure(h px) -> mesh}.
 * Returns {shots (cameras, px), fog, sky, figures (px) | null, figureMesh | null, section ({y, groups}) | null, info (reply),
 * analysis, weak}. Throws a plain error for any option it does not understand.
 */
export function placeSetup(groups, markers, a, env) {
  const ppm = env.ppm, notes = [];
  const K = env.smooth ? 32 : 1, unit = env.smooth ? 'm' : 'px';
  const U = (v) => +(v / K).toFixed(env.smooth ? 2 : 1);
  const P = (p) => p.map(U);
  const show = (v) => `${U(v)} ${unit}`;
  const an = analyse(groups, ppm, markers);
  const shotList = normShots(a.shots, notes);
  const fog = fogSpec(a.fog, an.diag, a.sky && typeof a.sky === 'object' && a.sky.horizon ? colorOf(a.sky.horizon, 'sky.horizon') : null, show);
  const sky = skySpec(a.sky, fog, !!shotList);
  const fig = figureSpec(a.figure), steer = steerSpec(a);
  if ((steer.floor !== undefined || steer.at !== undefined || steer.cut !== undefined) && !shotList && !fig.on) throw new Error('floor / at / cut steer the shots and the figure: add shots:["eye", "plan"] or figure:true');
  if (a.view !== undefined && a.view !== null && shotList) notes.push('view is ignored next to shots: pass free cameras in views:[...] (the reply gives each shot as one)');
  const needStand = !!shotList && shotList.some((s) => s.shot === 'eye' || s.shot === 'walk');
  const needSection = !!shotList && shotList.some((s) => s.shot === 'plan' || s.shot === 'aerial');
  let W = null, S = null, proxy = null, fl = null;
  if (needStand || fig.on || needSection) {
    proxy = proxyGroups(groups, an, 30000);
    S = buildSolids(proxy, an, ppm);
    W = findWalkable(groups, markers, an, ppm);
    if (W.areas.length) fl = chooseFloor(W, S, an, steer, ppm, U, unit);
    else if (steer.floor !== undefined || steer.at !== undefined) throw new Error('floor / at: this model has no walkable surface to choose from (no walk marker, no flat top-facing surface of 2.5 m2 or more with 1.8 m of head room)');
  }
  const floorMid = fl ? fl.primary.mid : an.y0;
  const eyeOf = (s) => (s.height ?? EYE_M * ppm);
  let walkable = null, weak = [];
  if (W) {
    walkable = W.areas.length
      ? { source: W.source === 'tagged' ? 'walk markers' : 'top-facing surfaces (no walk area is tagged)', areas: W.areas.slice(0, 4).map((r) => ({ area_m2: +r.area_m2.toFixed(1), centre: [U(r.centre[0]), U(r.centre[1])], level: U(r.mid), level_no: levelOf(W, r.mid), ...(r.covered >= 0.5 ? { covered: true, ...(r.ceiling ? { ceiling: U(r.ceiling) } : {}) } : {}) })) }
      : { source: 'none', areas: [] };
    if (!W.areas.length) notes.push(`no walkable area found (no walk marker, no flat top-facing surface of ${MIN_AREA_M2} m2 or more with 1.8 m of head room and no solid in the standing column): eye shots stand just outside the footprint at the base height`);
    else if (W.source !== 'tagged') notes.push('no walk area is tagged: eye shots stand on top-facing surfaces large enough for a person');
  }
  if (an.strays.length) notes.push(`${an.strays.length} small part${an.strays.length === 1 ? '' : 's'} more than 3 footprint widths from the place (${an.strays.slice(0, 3).map((t) => `x ${U((t.min[0] + t.max[0]) / 2)}, z ${U((t.min[2] + t.max[2]) / 2)} ${unit}`).join('; ')}) left out of the framing, the floors and the mass centre: move them closer or preview them on their own`);
  if (an.backdrops.length) notes.push(`${an.backdrops.length} huge flat part${an.backdrops.length === 1 ? '' : 's'} far from the rest (a cloud sea, a far ground) left out of the footprint and the floor`);
  // the section: a roofed place is shown in plan and aerial with everything above eye height over its floor cut away
  let section = null;
  if (fl && needSection) {
    const cutOn = steer.cut === false ? false : typeof steer.cut === 'number' || steer.cut === true ? true : fl.interior && fl.sealed;
    if (cutOn) {
      const h = typeof steer.cut === 'number' ? steer.cut : EYE_M * ppm, y = floorMid + h;
      section = { y, h, groups: clipGroupsY(groups, y) };
    } else if (steer.cut === undefined && fl.interior && !fl.sealed) notes.push('plan / aerial keep the roof: the covered floor is open to the outside');
  }
  const ctx = fl ? { W, an, ppm, proxy, S, pool: fl.pool, interior: fl.interior, primary: fl.primary } : null;
  const shots = [];
  let vistaAsked = false;
  for (const s of shotList || []) {
    if (s.shot === 'eye') {
      let eyes = ctx ? eyeShots(ctx, s.count, eyeOf(s)) : [];
      if (eyes.notes) notes.push(...eyes.notes);
      if (!eyes.length) {
        // no walkable area (or no clear spot): stand on the footprint edge looking at the centre
        const e = eyeOf(s), x = an.centre[0], z = an.box.max[1] + Math.max(2 * ppm, 0.15 * an.diag), y = an.y0 + e;
        eyes = [{ shot: 'eye', label: 'eye 1', kind: 'persp', pos: [x, y, z], look: [an.mass[0], Math.max(y - 0.3 * ppm, Math.min(an.mass[1], y + an.span[2] * 0.3)), an.mass[2]], fov: FOV.eye, aim: 'mass centre', floor: an.y0, sub: 'EYE (NO FLOOR)' }];
        if (ctx) notes.push('eye: no clear spot on the floor, the shot stands outside the footprint');
      }
      shots.push(...eyes);
    } else if (s.shot === 'walk') {
      if (ctx) {
        const w = walkShots(ctx, s.frames, eyeOf(s));
        notes.push(...w.notes);
        if (w.shots.length) { shots.push(...w.shots); weak.push(...w.weak); walkable.path_m = +(w.length / ppm).toFixed(1); } else notes.push('walk: the largest walkable area is too small for a path');
      } else notes.push('walk: no walkable area found, no frames');
    } else if (s.shot === 'vista') vistaAsked = true;   // the camera comes from the vista layout (src/preview3/model.js, three.js with env)
    else if (s.shot === 'aerial') shots.push(aerialShot(an));
    else shots.push(planShot(an));
  }
  if (vistaAsked && a.env === undefined) {
    if (shotList.every((s) => s.shot === 'vista')) throw new Error('shots "vista" looks out at the far view (scene.vista: clouds, skyline, traffic), which is drawn with the time of day. Fix: add env, e.g. {env:"pink_dusk", shots:["vista"]}');
    notes.push('shot "vista" is skipped: it needs env (the far view is drawn with the time of day)');
  }
  if (weak.length) notes.push(`${weak.join(', ')} see less than 5% drawn pixels (a blank wall or empty sky): move the path with at:[x, z] or add a free camera in views`);
  // level labels: when the shots stand on more than one level, say which
  const standing = shots.filter((s) => s.floor !== undefined && s.kind === 'persp' && s.shot !== 'aerial');
  const multi = W && fl && new Set(standing.map((s) => levelOf(W, s.floor))).size > 1;
  for (const s of standing) { s.level = W && fl ? levelOf(W, s.floor) : 1; if (multi) s.label = `${s.label} L${s.level}`; }
  let figures = null, fm = null;
  if (fig.on) {
    const f = figureSpots(fig.spots ?? true, { W: fl ? W : null, an, ppm, S, primary: fl ? fl.primary : null }, shots.filter((s) => s.shot === 'eye' && s.area));
    figures = f.spots;
    notes.push(...f.notes);
    if (env.buildFigure) fm = figureMesh(env.buildFigure, figures, ppm);
  }
  const describe = (s) => s.kind === 'ortho'
    ? { shot: 'plan', label: s.label, view: 'top (orthographic, north up = -z)', centre: [U((an.box.min[0] + an.box.max[0]) / 2), U((an.box.min[1] + an.box.max[1]) / 2)], size: [U(an.span[0]), U(an.span[2])], ...(section ? { section: `cut at ${show(section.y)}` } : {}) }
    : { shot: s.shot, label: s.label, pos: P(s.pos), look: P(s.look), fov: s.fov, ...(s.aim ? { aim: s.aim } : {}), ...(s.level !== undefined ? { floor: U(s.floor), level: s.level } : {}), ...(s.shot === 'aerial' && section ? { section: `cut at ${show(section.y)}` } : {}) };
  const info = {
    units: env.smooth ? 'm' : 'px',
    place: { footprint_min: [U(an.box.min[0]), U(an.box.min[1])], footprint_max: [U(an.box.max[0]), U(an.box.max[1])], height: U(an.y1 - an.y0), floor_level: U(floorMid), ...(fl && Math.abs(floorMid - an.y0) > 0.25 * ppm ? { base_level: U(an.y0) } : {}), ...(W && W.levels.length > 1 ? { levels: W.levels.map(U) } : {}), mass_centre: P(an.mass), ...(an.tall ? { tallest: P(an.tall) } : {}) },
    ...(fl ? { floor_choice: fl.line } : {}),
    ...(shots.length ? { shots: shots.map(describe) } : {}),
    ...(section ? { section: `plan and aerial are cut at ${show(section.y)} (${show(section.h)} over the floor, the roof and everything above is removed): cut:false keeps the roof, cut:<height> moves the cut` } : {}),
    ...(walkable ? { walkable } : {}),
    ...(figures ? { figures: figures.map(P), figure_note: '1.8 m figure, preview only (never exported)' } : {}),
    ...(fog ? { fog: fog.kind === 'exp2' ? { color: hex(fog.color), density: +(fog.density * K).toPrecision(3) } : { color: hex(fog.color), start: U(fog.start), end: U(fog.end) } } : {}),
    ...(notes.length ? { notes } : {}),
    ...(shots.some((s) => s.kind === 'persp') ? { adjust: 'any shot as a free camera: views:[{pos, look, fov, label}] with the numbers above' } : {}),
  };
  return { shots, fog, sky, figures, figureMesh: fm, section, info, analysis: an, weak, vistaAsked };
}

// ---------- the software renderer ----------
/** The plan view image (software): top-down orthographic fitted to the footprint, with the scale bar and north arrow. */
export function renderPlan(groups, shot, S, ppm, extra = {}) {
  const cam = makeCamera('top', S, S, shot.fit, {});
  const img = renderCamera(groups, cam, S, S, extra);
  return drawPlanOverlay(img, cam.zoom, ppm);
}

/**
 * A place preview with the software rasterizer. P: placeSetup's result; o: {size, render (mood options), views (free
 * cameras and view names, appended after the shots), ppm}. -> {image (PNG), views, ...}
 */
export function renderPlaceSoftware(groups, P, o) {
  // INT4: size [w, h] (FM1's preview size of a fitted camera) keeps the free views at that aspect; shots stay square
  const wh = Array.isArray(o.size) ? o.size.map((v) => Math.max(32, Math.min(2048, Math.round(Number(v))))) : null;
  const S = Math.max(32, Math.min(1024, Math.round(wh ? Math.max(...wh) : o.size ?? 384)));
  const fg = P.figureMesh ? [...P.figureMesh.groups.values()].filter((g) => g.idx.length) : [];
  const full = [...groups, ...fg], cut = P.section ? [...P.section.groups, ...fg] : full;
  // vertex AO is interpolated perspective-correct here (only these previews; every other output keeps the screen-space blend)
  const render = groups.some((g) => g.ao) ? { ...(o.render || {}), pcAO: true } : o.render || null;
  const items = [];
  for (const s of P.shots) {
    const gs = s.shot === 'plan' || s.shot === 'aerial' ? cut : full;
    if (s.kind === 'ortho') items.push({ img: renderPlan(gs, s, S, o.ppm, { ...(render || {}) }), label: s.label, sub: s.sub });
    else {
      const it = renderViewItems(gs, { views: [{ pos: s.pos, look: s.look, fov: s.fov, label: s.label }], size: S, render, fog: P.fog, sky: P.sky }).items[0];
      items.push({ ...it, sub: s.sub });
    }
  }
  if (o.views && o.views.length) items.push(...renderViewItems(full, { views: o.views, size: wh ?? S, render, fog: P.fog, sky: P.sky }).items);
  if (!items.length) items.push(...renderViewItems(full, { views: undefined, size: S, render, fog: P.fog, sky: P.sky }).items);
  const sheet = wh && items.length === 1 ? items[0].img : packImages(items, { labels: true, checker: false, columns: Math.min(items.length, 3) });   // INT4: one sized view = the bare image at that size
  return { image: encodePNG(sheet.width, sheet.height, sheet.data), views: items.map((it) => ({ view: it.label, pixels: it.img.drawn })) };
}

export { cameraPitch };
