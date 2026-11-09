// Design-first hero poses for hand-drawn first person (art_fp design / hero / arm): the classic
// Doom / Blood / Duke way. The gun is designed freely on a blank side-view canvas (a scale ruler and
// a hand-size ghost, no stock gun unless asked), anchors are placed on the drawing (with a direction:
// grip axis, bore, magazine axis), and the hip pose (plus ADS / reload / inspect keys) is painted in
// the game frame itself over a perspective underlay. Arms come from blocked, shaded mitten hands
// (palm mass, finger group, thumb wedge) on the anchors, forearms tapering to the frame edge.
// Animation (fpheroanim.js) moves these drawings with transform presets and switches drawings only
// at authored key poses.
//
// Canvas meta (meta.fphero):
//   design: {kind:"design", set, class, px_per_cm, anchors}            layers art, mag, guides
//   pose:   {kind:"pose", set, pose, frame:[w,h], anchors, hand_px_per_cm, hands?}
//           layers back (behind the gun: far fingers), gun, mag, front (hands / arms over the gun), guides
// Anchors: {name: {at:[x, y], axis?: deg}} (screen degrees, y down: 0 = right, 90 = down). grip axis
// = down the pistol grip; muzzle / support axis = the bore (toward the muzzle); mag_well axis = the
// way the magazine slides out.
import { Doc, Layer } from './doc.js';
import { parseColor, makeRamp, toHex } from './color.js';
import { checkName } from './util.js';
import { GUN_CLASSES, fpGeometry } from './fpkit.js';
import { suggestAnchors } from './fp2d.js';

export const HERO_FRAME = [384, 216];
export const POSE_LAYERS = ['back', 'gun', 'mag', 'front'];
export const DESIGN_LAYERS = ['art', 'mag'];
export const HERO_GUIDES = 'guides';
/** Design canvas scale (px per cm) and the hero hand scale at 216 px frame height (px per cm). */
export const DESIGN_PX_PER_CM = 4;
export const HAND_PX_PER_CM = 4.2;
/** Wrist bend (deg between forearm and hand) that check / critique warn and fail on. */
export const WRIST_WARN = 30, WRIST_FAIL = 45;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;
const G1 = '#40c0ff', G2 = '#ff40ff', G3 = '#ffd040', G4 = '#7ad07a';

// ---------- small vector helpers ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const dirOf = (deg) => [Math.cos(deg * D2R), Math.sin(deg * D2R)];
const angOf = (v) => ((Math.atan2(v[1], v[0]) * R2D) % 360 + 360) % 360;
const perp = (v) => [-v[1], v[0]];
export const angDiff = (a, b) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
const norm360 = (a) => ((a % 360) + 360) % 360;

// ---------- canvases ----------
export const heroOf = (d) => d?.meta?.fphero || null;
export function designOf(engine, set) { const d = engine.docs.get(`${set}_design`); return heroOf(d)?.kind === 'design' ? d : null; }
/** Pose canvases of a set: Map pose -> doc. */
export function posesOf(engine, set) {
  const out = new Map();
  for (const d of engine.docs.values()) { const m = heroOf(d); if (m?.kind === 'pose' && m.set === set) out.set(m.pose, d); }
  return new Map([...out].sort((a, b) => a[0].localeCompare(b[0])));
}
export const heroSets = (engine) => [...new Set([...engine.docs.values()].map(heroOf).filter((m) => m?.set).map((m) => m.set))].sort();

function newDoc(engine, name, w, h, layers, meta, a, source) {
  checkName(name, 'canvas');
  if (engine.docs.has(name) && !a.overwrite) throw new Error(`Canvas "${name}" exists (pass overwrite: true)`);
  if (w < 16 || h < 16 || w > 1024 || h > 1024) throw new Error(`size ${w}x${h}: 16..1024 px per side`);
  if (engine.docs.has(name)) engine.docs.delete(name);
  const d = new Doc({ name, width: w, height: h });
  d.layers[0].name = layers[0];
  for (const l of layers.slice(1)) d.layers.push(new Layer(l, w, h));
  d.layers.push(new Layer(HERO_GUIDES, w, h));
  if (a.project) { engine.getProject(a.project); d.project = a.project; }
  d.meta = meta;
  engine.attach(d);
  return d;
}
const layerIdx = (d, n) => d.layers.findIndex((l) => l.name === n);
export function layerImg(d, n) { const i = layerIdx(d, n); return i < 0 ? null : { width: d.width, height: d.height, data: d.composite({ layer: i }) }; }
export const opaqueCount = (data) => { let n = 0; for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) n++; return n; };

/** Anchor input ([x, y] | {at, axis?}) -> {at, axis?}. */
export function normAnchor(v, n) {
  const pt = (p) => { if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) throw new Error(`anchor ${n}: [x, y] or {at:[x, y], axis?: deg}`); return [r2(p[0]), r2(p[1])]; };
  if (Array.isArray(v)) return { at: pt(v) };
  if (v && typeof v === 'object') {
    const o = { at: pt(v.at) };
    if (v.axis !== undefined) { const ax = Number(v.axis); if (!Number.isFinite(ax)) throw new Error(`anchor ${n}: axis must be degrees`); o.axis = r1(norm360(ax)); }
    return o;
  }
  throw new Error(`anchor ${n}: [x, y] or {at:[x, y], axis?: deg}`);
}
/** Bore direction (deg) of an anchor set: grip -> muzzle, else the muzzle / support axis, else 180 (muzzle left). */
export function boreOf(an) {
  if (an.grip && an.muzzle) return angOf(sub(an.muzzle.at, an.grip.at));
  return an.muzzle?.axis ?? an.support?.axis ?? 180;
}
/** Anchors with their default axes filled in (grip: 105 deg clockwise of the bore, magazine: 90, bore along the barrel). */
export function withAxes(an = {}) {
  const b = boreOf(an), out = {};
  for (const [n, v] of Object.entries(an)) {
    const def = n === 'grip' ? b - 105 : n === 'mag_well' ? b - 90 : n === 'muzzle' || n === 'support' || n === 'sight' ? b : undefined;
    out[n] = { ...v, ...(v.axis === undefined && def !== undefined ? { axis: r1(norm360(def)) } : {}) };
  }
  return out;
}

// ---------- design canvas ----------
const DESIGN_SIZE = { pistol: [150, 104], smg: [230, 120], shotgun: [320, 120], rifle: [300, 128], dmr: [330, 128], lmg: [340, 140], sniper: [360, 128], launcher: [360, 150] };
/** Hand ghost (mitten outline) at px_per_cm, palm centre at c, fingers along dir. -> polygon points */
function mittenOutline(c, s, dir = [1, 0], up = [0, -1]) {
  const P = (u, v) => add(c, add(mul(dir, u * s), mul(up, v * s)));
  return [P(-9, -3.6), P(-3, -4.4), P(1, -4.4), P(3.2, -6.5), P(5, -6), P(3.5, -3.8), P(9.5, -3.6), P(10.5, -1), P(10.5, 2.4), P(9, 4.4), P(-3, 4.3), P(-9, 3.4)].map((p) => [Math.round(p[0]), Math.round(p[1])]);
}
function designGuides(w, h, s, cls, guide) {
  const g = [];
  // ruler along the bottom: a tick every 5 cm, long ticks every 10 cm
  const y = h - 4;
  g.push({ op: 'line', x1: 2, y1: y, x2: w - 3, y2: y, color: G1 });
  for (let cm = 0; cm * s <= w - 4; cm += 5) { const x = Math.round(2 + cm * s); g.push({ op: 'line', x1: x, y1: y - (cm % 10 ? 1 : 3), x2: x, y2: y, color: G1 }); }
  g.push({ op: 'text', x: 4, y: h - 13, text: '10CM', color: G1 });
  // hand ghost bottom right (fingers left: the trigger hand reaching for a muzzle-left grip)
  g.push({ op: 'polygon', points: mittenOutline([w - 12 * s, h - 8 - 5 * s], s, [-1, 0], [0, -1]), color: G4, fill: false });
  // muzzle direction
  g.push({ op: 'line', x1: 4, y1: 6, x2: 16, y2: 6, color: G3 }, { op: 'pixels', color: G3, points: [[5, 5], [5, 7], [6, 4], [6, 8]] }, { op: 'text', x: 20, y: 3, text: 'MUZZLE', color: G3 });
  if (guide && cls && GUN_CLASSES.includes(cls)) {
    // the stock class layout (only when asked): anchors in side view, grip at 62% width / 60% height
    const geo = fpGeometry(cls), o = [Math.round(w * 0.62), Math.round(h * 0.6)];
    const P = (X) => [Math.round(o[0] + X[2] * s), Math.round(o[1] - X[1] * s)];
    for (const k of ['muzzle', 'support', 'mag_well', 'sight', 'stock']) if (geo[k]) { const [x, yy] = P(geo[k]); g.push({ op: 'pixels', color: G2, points: [[x, yy], [x - 2, yy], [x + 2, yy], [x, yy - 2], [x, yy + 2]] }); }
    g.push({ op: 'pixels', color: G2, points: [o, [o[0] - 2, o[1]], [o[0] + 2, o[1]], [o[0], o[1] - 2], [o[0], o[1] + 2]] });
  }
  return g;
}
/**
 * How close an anchored design is to the stock class layout (shares of the grip-to-muzzle length).
 * -> {layout: conventional|bullpup|top_mag|pistol|..., stock_like: bool, note}
 */
export function layoutOf(an, cls) {
  if (!an.grip || !an.muzzle) return null;
  const b = unit(sub(an.muzzle.at, an.grip.at)), L = len(sub(an.muzzle.at, an.grip.at)) || 1, n = perp(b);
  const sh = (k) => (an[k] ? dot(sub(an[k].at, an.grip.at), b) / L : null), up = (k) => (an[k] ? dot(sub(an[k].at, an.grip.at), n) / L : null);
  const mag = sh('mag_well'), magUp = up('mag_well');
  const out = { layout: !an.support && !an.mag_well ? 'single_hand' : mag === null ? 'no_mag_well' : mag < -0.02 ? 'bullpup' : magUp !== null && magUp > 0.08 ? 'top_or_side_mag' : 'conventional' };
  if (cls && GUN_CLASSES.includes(cls) && mag !== null) {
    const geo = fpGeometry(cls), mz = -geo.muzzle[2] || 1;
    const dm = Math.abs(mag - (-geo.mag_well[2] / mz)), ds = an.support ? Math.abs(sh('support') - (-geo.support[2] / mz)) : 0;
    out.stock_like = dm < 0.035 && ds < 0.05;
    if (out.stock_like) out.note = `the grip / magazine / support spacing matches the stock ${cls} almost exactly: an original design usually moves them (bullpup: magazine behind the grip; drum or top magazine; longer or shorter handguard)`;
  }
  return out;
}

// ---------- the card stamp (design -> game frame) ----------
/**
 * A side-view design mapped as a card into the frame: grip -> to.grip, muzzle -> to.muzzle, the far
 * end scaled by depth (muzzle scale / grip scale, 1 = flat). -> {fwd(p), inv(q), scaleAt(p)}
 */
export function cardMap(Gd, Md, Gf, Mf, k = 0.6) {
  k = Math.min(1.5, Math.max(0.25, Number(k)));
  const Ld = len(sub(Md, Gd)) || 1, Lf = len(sub(Mf, Gf)) || 1, ud = unit(sub(Md, Gd)), nd = perp(ud), uf = unit(sub(Mf, Gf));
  let nf = perp(uf);
  // keep the gun's top up (a card turned past vertical is mirrored instead of upside down)
  const topUp = nd[1] < 0;
  if ((nf[1] < 0) !== topUp) nf = mul(nf, -1);
  const w = (s) => 1 + s * (1 / k - 1), sc = (s) => Lf / (k * Ld * w(s));
  const fwd = (p) => { const d = sub(p, Gd), s = dot(d, ud) / Ld, t = dot(d, nd), ww = w(s); if (ww <= 0.05) return null; return add(Gf, add(mul(uf, (Lf * s) / (k * ww)), mul(nf, t * sc(s)))); };
  const inv = (q) => {
    const d = sub(q, Gf), a = dot(d, uf) / Lf, den = 1 - a * (1 - k);
    if (den <= 0.05) return null;
    const s = (a * k) / den, ww = w(s);
    if (ww <= 0.05) return null;
    return add(Gd, add(mul(ud, s * Ld), mul(nd, dot(d, nf) / sc(s))));
  };
  return { fwd, inv, scaleAt: (p) => sc(dot(sub(p, Gd), ud) / Ld) };
}
function stamp(src, dst, map, W, H) {
  // destination bounds: the forward-mapped opaque bounds of the source
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) if (src.data[(y * src.width + x) * 4 + 3] >= 128) { const q = map.fwd([x + 0.5, y + 0.5]); if (!q) continue; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  if (x0 === Infinity) return 0;
  let n = 0;
  for (let y = Math.max(0, Math.floor(y0 - 2)); y <= Math.min(H - 1, Math.ceil(y1 + 2)); y++) for (let x = Math.max(0, Math.floor(x0 - 2)); x <= Math.min(W - 1, Math.ceil(x1 + 2)); x++) {
    const p = map.inv([x + 0.5, y + 0.5]);
    if (!p) continue;
    const X = Math.floor(p[0]), Y = Math.floor(p[1]);
    if (X < 0 || Y < 0 || X >= src.width || Y >= src.height) continue;
    const s = (Y * src.width + X) * 4;
    if (src.data[s + 3] < 128) continue;
    dst.set(src.data.subarray(s, s + 4), (y * W + x) * 4);
    n++;
  }
  return n;
}
const mapAxis = (map, at, axis) => { const p = map.fwd(at), q = map.fwd(add(at, mul(dirOf(axis), 4))); return p && q ? r1(angOf(sub(q, p))) : axis; };

// ---------- pose canvas guides ----------
/** Default hip placement of a design's grip / muzzle in a frame (muzzle below-right of the crosshair). */
export const hipPlace = (W, H) => ({ grip: [Math.round(W * 0.74), Math.round(H * 0.86)], muzzle: [Math.round(W * 0.5), Math.round(H * 0.68)], depth: 0.55 });
/** Muzzle target of a placement: along grip -> aim (default below-right of the crosshair) so the grip end is at scale gs (the hand fits the grip). */
function placeMuzzle(grip, aim, gs, k, Ld) { const d = unit(sub(aim, grip)); return add(grip, mul(d, gs * k * Ld)); }
function poseGuides(W, H, pose, an, s) {
  const g = [], c = [Math.floor(W / 2), Math.floor(H / 2)];
  // perspective underlay: rays from the vanishing point (the crosshair) to the bottom edge and corners
  for (const fx of [0, 0.25, 0.5, 0.75, 1]) g.push({ op: 'line', x1: c[0], y1: c[1], x2: Math.round(fx * (W - 1)), y2: H - 1, color: '#2c5a70' });
  g.push({ op: 'line', x1: c[0], y1: c[1], x2: 0, y2: Math.round(H * 0.7), color: '#2c5a70' }, { op: 'line', x1: c[0], y1: c[1], x2: W - 1, y2: Math.round(H * 0.7), color: '#2c5a70' });
  // safe zone (5 %) and the crosshair
  const mx = Math.round(W * 0.05), my = Math.round(H * 0.05);
  g.push({ op: 'rect', x: mx, y: my, w: W - 2 * mx, h: H - 2 * my, color: G3, fill: false });
  g.push({ op: 'line', x1: c[0] - 8, y1: c[1], x2: c[0] - 3, y2: c[1], color: G2 }, { op: 'line', x1: c[0] + 3, y1: c[1], x2: c[0] + 8, y2: c[1], color: G2 }, { op: 'line', x1: c[0], y1: c[1] - 8, x2: c[0], y2: c[1] - 3, color: G2 }, { op: 'line', x1: c[0], y1: c[1] + 3, x2: c[0], y2: c[1] + 8, color: G2 });
  // light from the upper left
  g.push({ op: 'line', x1: mx + 2, y1: my + 2, x2: mx + 12, y2: my + 12, color: G3 }, { op: 'text', x: mx + 14, y: my + 8, text: 'LIGHT', color: G3 });
  if (pose === 'hip' || !pose) {
    // keep the muzzle out of this circle (the aim point stays visible)
    g.push({ op: 'ellipse', x: c[0] - Math.round(W * 0.06), y: c[1] - Math.round(W * 0.06), w: Math.round(W * 0.12), h: Math.round(W * 0.12), color: G2, fill: false });
  }
  // hand ghosts on the grip / support anchors (or where a hip pose usually has them)
  const hp = hipPlace(W, H);
  const gripAt = an.grip?.at || hp.grip, supAt = an.support?.at || [Math.round(W * 0.47), Math.round(H * 0.8)];
  const bore = boreOf(an.grip && an.muzzle ? an : { grip: { at: hp.grip }, muzzle: { at: hp.muzzle } });
  g.push({ op: 'polygon', points: mittenOutline(gripAt, s, dirOf(bore), dirOf(bore - 90)), color: G4, fill: false });
  g.push({ op: 'polygon', points: mittenOutline(supAt, s, dirOf(bore - 90), dirOf(bore - 180)), color: G4, fill: false });
  for (const [, v] of Object.entries(an)) { const [x, y] = v.at.map(Math.floor); g.push({ op: 'pixels', color: G2, points: [[x, y], [x - 2, y], [x + 2, y], [x, y - 2], [x, y + 2]].filter(([px, py]) => px >= 0 && py >= 0 && px < W && py < H) }); }
  return g;
}

// ---------- hands: blocked, shaded mitten shapes ----------
/** Hand presets in hand space (cm): u toward the fingers, v along the held object's axis. */
const FINGER_V = [-3.3, -1.2, 0.9, 2.85];
function handShapes(preset, o) {
  const tipM = o.fingerless ? 'skin' : 'glove', S = [];
  const cap = (a, b, ra, rb, m, g, z, L = 'front') => S.push({ k: 'cap', a, b, ra, rb: rb ?? ra, m, g, z, L });
  const box = (c, hx, hy, r, m, g, z, L = 'front') => S.push({ k: 'box', c, hx, hy, r, m, g, z, L });
  const ell = (c, rx, ry, m, g, z, L = 'front') => S.push({ k: 'ell', c, rx, ry, m, g, z, L });
  if (preset === 'support') {
    box([-4.8, 0.2], 2.6, 4.6, 2.2, 'glove', 'palm', 2);
    cap([-5.6, -3.2], [-8.6, -4.6], 2.6, 2.7, 'glove', 'palm', 1);
    FINGER_V.forEach((v, i) => { cap([-2.6, v + 0.6], [2.6, v + 0.9], i === 3 ? 0.9 : 1.05, null, 'glove', `f${i}`, 3, 'back'); cap([2.6, v + 0.9], [3.5, v + 0.6], i === 3 ? 0.85 : 0.98, null, tipM, `f${i}t`, 3, 'back'); });
    cap([-4.2, -2.8], [-1.6, 0.4], 1.5, 1.35, 'glove', 'th', 6);
    cap([-1.6, 0.4], [-0.7, 3.2], 1.3, 1.15, 'glove', 'th', 6);
    cap([-0.7, 3.2], [-0.5, 4.3], 1.12, 1.0, tipM, 'tht', 6);
    return S;
  }
  // grip / mag / fist / open: the back of the hand over the held object's side
  box([-3.7, 0.25], 4.0, 4.35, 2.6, 'glove', 'palm', 2);
  cap([-7.2, 0.3], [-9.6, 0.45], 2.75, 2.7, 'glove', 'palm', 1);
  const trig = preset === 'grip', open = preset === 'open';
  FINGER_V.forEach((v, i) => {
    const r = i === 3 ? 0.92 : 1.08;
    ell([0.55, v + 0.05], 1.25, r + 0.05, 'glove', 'palm', 3); // knuckle ridge
    if (trig && i === 0) {
      cap([0.3, v], [3.6, v - 0.45], 1.0, 0.95, 'glove', 'f0', 5);
      cap([3.6, v - 0.45], [4.7, v + 0.35], 0.92, 0.85, tipM, 'f0t', 5);
    } else if (open) {
      cap([0.4, v], [4.4, v * 1.12], r, r * 0.95, 'glove', `f${i}`, 4);
      cap([4.4, v * 1.12], [6.6, v * 1.2], r * 0.95, r * 0.85, tipM, `f${i}t`, 4);
    } else {
      cap([0.4, v], [2.7, v + 0.25], r, r * 0.97, 'glove', `f${i}`, 4);
      cap([2.7, v + 0.25], [3.2, v + 0.65], r * 0.95, r * 0.9, tipM, `f${i}t`, 4);
    }
  });
  if (preset === 'mag' || preset === 'fist') {
    cap([-4.6, -2.2], [-1.6, -4.9], 1.5, 1.3, 'glove', 'th', 6);
    cap([-1.6, -4.9], [-0.1, -6.1], 1.2, 1.05, tipM, 'tht', 6);
  } else if (open) {
    cap([-5.4, -3.4], [-2.6, -6.6], 1.5, 1.3, 'glove', 'th', 6);
    cap([-2.6, -6.6], [-0.6, -8.2], 1.2, 1.0, tipM, 'tht', 6);
  } else {
    cap([-5.6, -3.3], [-2.4, -4.6], 1.55, 1.4, 'glove', 'th', 6);
    cap([-2.4, -4.6], [1.0, -4.15], 1.3, 1.15, 'glove', 'th', 6);
    cap([1.0, -4.15], [2.2, -3.85], 1.12, 1.0, tipM, 'tht', 6);
  }
  return S;
}
/** Signed distance (px, < 0 inside) of a screen-space shape. */
function sdOf(sh, p) {
  if (sh.k === 'cap') {
    const ab = sub(sh.b, sh.a), l2 = dot(ab, ab) || 1e-9, t = Math.max(0, Math.min(1, dot(sub(p, sh.a), ab) / l2));
    return len(sub(p, add(sh.a, mul(ab, t)))) - (sh.ra + (sh.rb - sh.ra) * t);
  }
  const d = sub(p, sh.c), det = sh.U[0] * sh.V[1] - sh.U[1] * sh.V[0] || 1, x = (d[0] * sh.V[1] - d[1] * sh.V[0]) / det, y = (sh.U[0] * d[1] - sh.U[1] * d[0]) / det;
  if (sh.k === 'ell') { const q = Math.hypot(x / sh.rx, y / sh.ry); return (q - 1) * Math.min(sh.rx, sh.ry); }
  const qx = Math.abs(x) - sh.hx + sh.r, qy = Math.abs(y) - sh.hy + sh.r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - sh.r;
}
const bevelOf = (sh) => (sh.k === 'cap' ? Math.max(sh.ra, sh.rb) : sh.k === 'ell' ? Math.min(sh.rx, sh.ry) : Math.min(sh.hx, sh.hy) * 0.95);
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const LIGHT = (() => { const v = [-0.45, -0.68, 0.58], l = Math.hypot(...v); return v.map((x) => x / l); })();
export const ARM_COLORS = { glove: '#3d3631', skin: '#c48a66', sleeve: '#5b6a3e', cuff: '#2d2824', wrap: '#b9ab8a', outline: '#16110e' };

/**
 * Rasterise shaded shapes (screen space) -> {pixels: Map layer -> Map hex -> [[x, y]], box, count}.
 * Light from the upper left (the same light the guides mark); silhouette outline (selective: lit
 * edges take the material's darkest tone), contour lines where one group overlaps another, contact
 * shadow on what lies under a nearer group, ordered dither on cloth.
 */
export function shadeShapes(shapes, W, H, colors, extra = {}) {
  const ramps = {};
  for (const [k, v] of Object.entries(colors)) if (k !== 'outline') ramps[k] = makeRamp(v, { steps: 5, hueShift: 14, spread: 0.55 }).map((h) => parseColor(h));
  const outline = parseColor(colors.outline || ARM_COLORS.outline);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of shapes) {
    const pts = s.k === 'cap' ? [s.a, s.b] : [s.c], r = s.k === 'cap' ? Math.max(s.ra, s.rb) : Math.max(s.hx ?? s.rx, s.hy ?? s.ry) * 1.5;
    for (const p of pts) { x0 = Math.min(x0, p[0] - r); y0 = Math.min(y0, p[1] - r); x1 = Math.max(x1, p[0] + r); y1 = Math.max(y1, p[1] + r); }
  }
  x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2); x1 = Math.min(W - 1, Math.ceil(x1) + 2); y1 = Math.min(H - 1, Math.ceil(y1) + 2);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  if (bw <= 0 || bh <= 0) return { pixels: new Map(), count: 0, box: null };
  const id = new Int16Array(bw * bh).fill(-1);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const p = [x0 + x + 0.5, y0 + y + 0.5];
    let best = -1;
    for (let i = 0; i < shapes.length; i++) if ((best < 0 || shapes[i].z >= shapes[best].z) && sdOf(shapes[i], p) < 0) best = i;
    id[y * bw + x] = best;
  }
  // past the frame edge the shapes go on (an arm is cut by the frame, never outlined along it)
  const off = (x, y) => { const X = x0 + x, Y = y0 + y; if (X >= 0 && Y >= 0 && X < W && Y < H) return -1; const p = [X + 0.5, Y + 0.5]; let best = -1; for (let i = 0; i < shapes.length; i++) if ((best < 0 || shapes[i].z >= shapes[best].z) && sdOf(shapes[i], p) < 0) best = i; return best; };
  const at = (x, y) => (x < 0 || y < 0 || x >= bw || y >= bh ? off(x, y) : id[y * bw + x]);
  const pixels = new Map();
  let count = 0;
  const put = (L, rgb, X, Y) => { const hex = toHex([rgb[0], rgb[1], rgb[2], 255]); if (!pixels.has(L)) pixels.set(L, new Map()); const m = pixels.get(L); if (!m.has(hex)) m.set(hex, []); m.get(hex).push([X, Y]); count++; };
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = id[y * bw + x];
    if (i < 0) continue;
    const sh = shapes[i], X = x0 + x, Y = y0 + y, p = [X + 0.5, Y + 0.5];
    const R = bevelOf(sh), d = Math.min(R, Math.max(0, -sdOf(sh, p)));
    const e = 0.5, gx = sdOf(sh, [p[0] + e, p[1]]) - sdOf(sh, [p[0] - e, p[1]]), gy = sdOf(sh, [p[0], p[1] + e]) - sdOf(sh, [p[0], p[1] - e]);
    const gl = Math.hypot(gx, gy) || 1, h = Math.sqrt(Math.max(0, R * R - (R - d) * (R - d)));
    const n = [(gx / gl) * (R - d), (gy / gl) * (R - d), h], nl = Math.hypot(...n) || 1;
    let I = 0.12 + 0.88 * Math.max(0, (n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) / nl);
    if (sh.m === 'sleeve' || sh.m === 'wrap') I += (BAYER[Y & 3][X & 3] / 16 - 0.47) * 0.12;
    if (extra.fold) I += extra.fold(sh, p) || 0;
    let tone = I > 0.86 ? 4 : I > 0.66 ? 3 : I > 0.43 ? 2 : I > 0.24 ? 1 : 0;
    // contact shadow: a nearer group within 2 px casts onto this one (toward the lower right: light from the upper left)
    let shade = false;
    for (const [dx, dy] of [[-1, -1], [-2, -2], [-1, 0], [0, -1], [-2, -1], [-1, -2]]) { const j = at(x + dx, y + dy); if (j >= 0 && shapes[j].g !== sh.g && shapes[j].z > sh.z) { shade = true; break; } }
    if (shade) tone = Math.max(0, tone - 1);
    // outline: silhouette (empty 4-neighbour) and contours over a farther group
    let edge = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const j = at(x + dx, y + dy);
      if (j < 0) { edge = 2; break; }
      if (shapes[j].g !== sh.g && shapes[j].z < sh.z && !(shapes[j].m === sh.m && extra.soft?.has(`${shapes[j].g}|${sh.g}`))) edge = Math.max(edge, 1);
    }
    const ramp = ramps[sh.m] || ramps.glove;
    const lit = n[0] * LIGHT[0] + n[1] * LIGHT[1] > 0.25 * nl;
    const rgb = edge === 2 ? (lit ? ramp[0] : outline) : edge === 1 ? ramp[0] : ramp[tone];
    put(sh.L, rgb, X, Y);
  }
  return { pixels, count, box: [x0, y0, bw, bh] };
}

/**
 * A blocked arm on a pose canvas: forearm from the frame edge to the wrist, hand preset on the
 * anchor, aligned with its axis. -> {shapes, wrist, entry, U, V, bend, hand_len_px, notes}
 */
export function armLayout(o) {
  const { at, axis, preset, side, s, W, H } = o;
  const V = dirOf(axis);
  // fingers toward the muzzle (grip / mag / fist / open) or over the top (support)
  let U = perp(V);
  if (preset === 'support') { if (U[1] > 0) U = mul(U, -1); } else {
    const toward = o.toward ? sub(o.toward, at) : sub([W / 2, H / 2], at);
    if (dot(U, toward) < 0) U = mul(U, -1);
  }
  // foreshortening: the hand leans toward where its forearm comes from (the elbow is below the frame,
  // nearer the camera), so the back of the hand is seen skewed against the held axis
  const elbow = o.entry || (side === 'right' ? [W * 1.02, H * 1.18] : [W * 0.3, H * 1.25]);
  const lean = Math.min(0.85, Math.max(0, Number(o.lean ?? 0.55)));
  // (never so far that fingers and held axis fold together: the hand would collapse to a blade)
  if (lean > 0) for (let l = lean; l >= 0; l -= 0.05) { const u2 = unit(add(mul(U, 1 - l), mul(unit(sub(at, elbow)), l))); if (Math.abs(u2[0] * V[1] - u2[1] * V[0]) >= 0.72 || l < 0.05) { U = u2; break; } }
  const P = (q) => add(at, add(mul(U, q[0] * s), mul(V, q[1] * s)));
  const shapes = handShapes(preset, o).map((sh) => sh.k === 'cap' ? { ...sh, a: P(sh.a), b: P(sh.b), ra: sh.ra * s, rb: sh.rb * s } : { ...sh, c: P(sh.c), U, V, ...(sh.k === 'ell' ? { rx: sh.rx * s, ry: sh.ry * s } : { hx: sh.hx * s, hy: sh.hy * s, r: sh.r * s }) });
  const wristLocal = preset === 'support' ? [-8.6, -4.6] : [-9.6, 0.45];
  const wrist = P(wristLocal), handDir = unit(sub(at, wrist));
  // forearm: straight back from the hand (no bend) to the frame edge unless an entry point is given
  let fdir = mul(handDir, -1);
  if (!o.entry && preset === 'support') { const sgn = side === 'left' ? -1 : 1; const a = angOf(fdir) + sgn * 0; fdir = dirOf(a); }
  let entry;
  if (o.entry) entry = o.entry;
  else {
    // the first frame edge the forearm crosses; a wrist already outside the frame enters right there
    const inFrame = wrist[0] >= 0 && wrist[1] >= 0 && wrist[0] <= W && wrist[1] <= H;
    let t = Infinity;
    if (inFrame) for (const [lim, k] of [[0, 0], [W, 0], [0, 1], [H, 1]]) { const v = fdir[k]; if (Math.abs(v) < 1e-6) continue; const tt = (lim - wrist[k]) / v; if (tt > 0) t = Math.min(t, tt); }
    entry = add(wrist, mul(fdir, inFrame ? (Number.isFinite(t) ? t : W) : 1));
  }
  const farm = unit(sub(wrist, entry)), bend = r1(Math.acos(Math.max(-1, Math.min(1, dot(farm, handDir)))) * R2D);
  // beyond the frame edge so the arm is cut by the frame, never ends in the air
  const far = add(entry, mul(farm, -4.2 * s));
  const re = 4.4 * s, rw = 2.75 * s, cuffEnd = add(wrist, mul(sub(entry, wrist), 0.16));
  shapes.push({ k: 'cap', a: wrist, b: cuffEnd, ra: rw * 1.02, rb: rw * 1.12, m: 'cuff', g: 'cuff', z: 0.6, L: preset === 'support' ? 'front' : 'front' });
  if (o.wrap) shapes.push({ k: 'cap', a: add(cuffEnd, mul(farm, 0.2 * s)), b: add(cuffEnd, mul(farm, -2.6 * s)), ra: rw * 1.16, rb: rw * 1.22, m: 'wrap', g: 'wrap', z: 0.55, L: 'front' });
  shapes.push({ k: 'cap', a: cuffEnd, b: far, ra: rw * 1.1, rb: re, m: 'sleeve', g: 'sleeve', z: 0.5, L: 'front', fold: true });
  return { shapes, wrist, entry, far, U, V, bend, hand_len_px: r1(19 * s), forearm: { from: entry, to: wrist } };
}
/** A shaded hand block in any frame (templates): preset at `at`, fingers along U, held axis V. -> [[layer, commands]] */
export function handBlock(preset, { at, U, V, s, W, H, colors = {}, fingerless = false }) {
  const P = (q) => add(at, add(mul(U, q[0] * s), mul(V, q[1] * s)));
  const shapes = handShapes(preset, { fingerless }).map((sh) => (sh.k === 'cap' ? { ...sh, a: P(sh.a), b: P(sh.b), ra: sh.ra * s, rb: sh.rb * s } : { ...sh, c: P(sh.c), U, V, ...(sh.k === 'ell' ? { rx: sh.rx * s, ry: sh.ry * s } : { hx: sh.hx * s, hy: sh.hy * s, r: sh.r * s }) }));
  const r = shadeShapes(shapes, W, H, { ...ARM_COLORS, ...colors });
  return [...r.pixels].map(([L, cols]) => [L, [...cols].map(([color, points]) => ({ op: 'pixels', color, points }))]);
}
/** Sleeve folds: two soft creases across the forearm (in the sleeve shape's own frame). */
function foldOf(sh, p) {
  if (!sh.fold) return 0;
  const ab = sub(sh.b, sh.a), l = len(ab) || 1, t = dot(sub(p, sh.a), ab) / (l * l), across = dot(sub(p, sh.a), perp(unit(ab))) / Math.max(1, sh.ra + (sh.rb - sh.ra) * t);
  let v = 0;
  for (const c of [0.28, 0.5, 0.72]) { const d = t - c - 0.05 * across * across; if (Math.abs(d) < 0.022) v -= 0.22; else if (d > 0.022 && d < 0.05) v += 0.12; }
  return v;
}

// ---------- ops ----------
export const HERO_OPS = {
  /** Blank gun design canvas: scale ruler + hand ghost (+ the stock class layout only when asked). */
  fp_design(a, source) {
    if (!a.name) throw new Error('design needs "name" (the hero set: canvases <name>_design, <name>_hip, ...)');
    const set = checkName(a.name, 'set name');
    const cls = a.class || 'rifle';
    if (!GUN_CLASSES.includes(cls)) throw new Error(`class "${cls}" (${GUN_CLASSES.join(' | ')})`);
    const s = Number(a.px_per_cm ?? DESIGN_PX_PER_CM);
    if (!(s >= 1 && s <= 12)) throw new Error('px_per_cm: 1..12');
    const [w, h] = a.size ? [].concat(a.size).map(Math.round) : DESIGN_SIZE[cls].map((v) => Math.min(1024, Math.round((v * s) / 3))); // table sizes are at 3 px/cm
    const name = `${set}_design`;
    const d = newDoc(this, name, w, h, DESIGN_LAYERS, { fphero: { kind: 'design', set, class: cls, px_per_cm: s, anchors: {} } }, a, source);
    d.execute(designGuides(w, h, s, cls, a.guide), { layer: HERO_GUIDES, label: 'fp design guides' });
    d.active = 0;
    this.changed(d, { op: 'fp_design', source, label: `fp design ${name}`, structural: true });
    return {
      canvas: name, size: `${w}x${h}`, px_per_cm: s, layers: [...DESIGN_LAYERS, HERO_GUIDES],
      note: `draw the gun's LEFT side, muzzle LEFT, at ${s} px/cm (ruler ticks = 5 cm; the green ghost = a hand at this scale: the grip must fit it). Any layout: bullpup, drum, top magazine, pistol. Layer "art" = the gun, "mag" = the detachable magazine (reloads move it). Silhouette first (one dark fill), then big shapes, then light from the upper left.`,
      next: `art_fp anchors {canvas:"${name}", set:{grip:{at:[x,y], axis:75}, muzzle:[x,y], support, mag_well, eject, sight}} (or suggest:true), then art_fp hero {name:"${set}", pose:"hip"}`,
    };
  },

  /** Game-frame pose canvas: perspective underlay, crosshair, safe zone, hand ghosts; the design stamped as a card (optional). */
  fp_hero(a, source) {
    if (!a.name) throw new Error('hero needs "name" (the set; art_fp design makes <name>_design)');
    const set = checkName(a.name, 'set name'), pose = checkName(a.pose || 'hip', 'pose');
    const design = designOf(this, set), dm = heroOf(design);
    const fromDoc = a.from ? this.docs.get(`${set}_${a.from}`) : null;
    if (a.from && heroOf(fromDoc)?.kind !== 'pose') throw new Error(`no pose "${a.from}" in set "${set}" (${[...posesOf(this, set).keys()].join(', ') || 'none yet'})`);
    const [W, H] = a.size ? [].concat(a.size).map(Math.round) : fromDoc ? [fromDoc.width, fromDoc.height] : (posesOf(this, set).values().next().value ? (() => { const p = posesOf(this, set).values().next().value; return [p.width, p.height]; })() : HERO_FRAME);
    const s = r2(Number(a.hand_px_per_cm ?? (HAND_PX_PER_CM * H) / 216));
    const name = `${set}_${pose}`;
    const meta = { fphero: { kind: 'pose', set, pose, frame: [W, H], anchors: {}, hand_px_per_cm: s } };
    const d = newDoc(this, name, W, H, POSE_LAYERS, meta, a, source);
    const notes = [];
    let anchors = {};
    if (fromDoc) {
      for (const L of POSE_LAYERS) { const src = layerImg(fromDoc, L), i = layerIdx(d, L); if (src && i >= 0 && fromDoc.width === W && fromDoc.height === H) d.layers[i].data.set(src.data); }
      anchors = JSON.parse(JSON.stringify(heroOf(fromDoc).anchors || {}));
      if (heroOf(fromDoc).hands) meta.fphero.hands = JSON.parse(JSON.stringify(heroOf(fromDoc).hands));
      notes.push(`started from "${fromDoc.name}" (pixels + anchors): repaint what changes`);
    }
    const place = a.place === false ? null : a.place || (pose === 'hip' && !fromDoc && design ? {} : null);
    if (place) {
      if (!design) throw new Error(`place needs the design canvas "${set}_design" (art_fp design)`);
      const da = withAxes(dm.anchors || {});
      if (!da.grip || !da.muzzle) throw new Error(`place: the design needs grip and muzzle anchors (art_fp anchors {canvas:"${set}_design", set:{grip, muzzle}})`);
      const hp = hipPlace(W, H), depth = Number(place.depth ?? hp.depth), grip = place.grip || hp.grip;
      // without a muzzle point the grip end gets the hand's scale (hand px/cm over design px/cm): the hand fits the grip
      const gscale = Number(place.scale ?? s / (dm.px_per_cm || DESIGN_PX_PER_CM));
      const to = { grip, muzzle: place.muzzle || placeMuzzle(grip, place.aim || hp.muzzle, gscale, depth, len(sub(da.muzzle.at, da.grip.at))), depth };
      const map = cardMap(da.grip.at, da.muzzle.at, to.grip, to.muzzle, to.depth);
      const ghost = !!place.ghost;
      let n = 0;
      for (const [srcL, dstL] of [['art', 'gun'], ['mag', 'mag']]) {
        const img = layerImg(design, srcL);
        if (!img) continue;
        const i = layerIdx(d, ghost ? HERO_GUIDES : dstL);
        n += stamp(img, d.layers[i].data, map, W, H);
      }
      for (const [k, v] of Object.entries(da)) { const q = map.fwd(v.at); if (q) anchors[k] = { at: [r1(q[0]), r1(q[1])], ...(v.axis !== undefined ? { axis: mapAxis(map, v.at, v.axis) } : {}) }; }
      const gs = map.scaleAt(da.grip.at), ms = map.scaleAt(da.muzzle.at);
      notes.push(`design stamped as a ${ghost ? 'ghost on the guides layer' : 'card on the gun layer'} (${n} px; scale ${r2(gs)} at the grip, ${r2(ms)} at the muzzle): ${ghost ? 'paint the gun over it' : 'now repaint it in the frame: give it a top / near side and the light, add depth; it is a starting block, not the result'}`);
      if (gs > 1.4) notes.push(`the grip end is enlarged ${r2(gs)}x: the stamped pixels are chunky (mixed pixel density) - draw the design bigger (px_per_cm) or repaint at frame resolution`);
    }
    meta.fphero.anchors = anchors;
    d.meta = meta;
    d.execute(poseGuides(W, H, pose, anchors, s), { layer: HERO_GUIDES, label: 'fp hero guides' });
    d.active = layerIdx(d, 'gun');
    this.changed(d, { op: 'fp_hero', source, label: `fp hero ${name}`, structural: true });
    return {
      canvas: name, size: `${W}x${H}`, pose, layers: [...POSE_LAYERS, HERO_GUIDES], anchors, hand_px_per_cm: s,
      note: `paint in the game frame: "gun" (+ "mag": the magazine on its own layer), "front" = hands / arms over the gun, "back" = what is behind it (far fingers). Guides: crosshair (keep the hip muzzle out of the magenta circle, below-right of it), 5% safe zone, perspective rays to the crosshair, light from the upper left, green hand ghosts at the hand scale (${s} px/cm: a hand is ~${Math.round(19 * s)} px long - big hands read; tiny ones look like sticks).${notes.length ? ' ' + notes.join('; ') : ''}`,
      next: `art_fp arm {canvas:"${name}", side:"right"} and {side:"left"} block the arms on the anchors; then art_fp animate {name:"${set}"}`,
    };
  },

  /** A blocked, shaded arm (forearm to the frame edge + mitten hand) on a pose canvas anchor. */
  fp_arm(a, source) {
    const d = this.get(a.canvas);
    const m = heroOf(d);
    if (m?.kind !== 'pose') throw new Error(`canvas "${d.name}" is not a hero pose (art_fp hero makes one)`);
    const side = a.side || 'right';
    if (!['right', 'left'].includes(side)) throw new Error('side: right | left');
    const preset = a.hand || (side === 'right' ? 'grip' : 'support');
    if (!['grip', 'support', 'mag', 'fist', 'open'].includes(preset)) throw new Error('hand: grip | support | mag | fist | open');
    const an = withAxes(m.anchors || {});
    const key = typeof a.at === 'string' ? a.at : Array.isArray(a.at) ? null : side === 'right' ? 'grip' : 'support';
    const atA = key ? an[key] : { at: a.at };
    if (!atA) throw new Error(`no "${key}" anchor on "${d.name}": place it (art_fp anchors {canvas, set:{${key}:{at:[x,y], axis}}}) or pass at:[x,y]`);
    const at = atA.at;
    const axis = a.axis !== undefined ? Number(a.axis) : atA.axis ?? (preset === 'support' ? boreOf(an) : preset === 'grip' ? boreOf(an) - 105 : 90);
    if (!Number.isFinite(axis)) throw new Error('axis: degrees');
    const s = Number(a.scale ?? m.hand_px_per_cm ?? HAND_PX_PER_CM);
    const colors = { ...ARM_COLORS, ...(a.colors || {}) };
    for (const [k, v] of Object.entries(colors)) { try { parseColor(v); } catch { throw new Error(`colors.${k}: a colour (#rrggbb)`); } }
    const toward = an.muzzle?.at;
    const lay = armLayout({ at, axis, preset, side, s, W: d.width, H: d.height, entry: a.entry, toward, fingerless: !!a.fingerless, wrap: !!a.wrap });
    const soft = new Set(['palm|cuff', 'cuff|palm']);
    const r = shadeShapes(lay.shapes, d.width, d.height, colors, { fold: foldOf, soft });
    const label = `fp arm ${side} ${preset}`;
    for (const [L, cols] of r.pixels) {
      const cmds = [...cols].map(([color, points]) => ({ op: 'pixels', color, points }));
      if (cmds.length) d.execute(cmds, { layer: L, label });
    }
    const hands = { ...(m.hands || {}) };
    hands[side] = { hand: preset, at, axis: r1(axis), wrist: lay.wrist.map(r1), entry: lay.entry.map(r1), bend: lay.bend, thumb: 'near', scale: s, len_px: lay.hand_len_px };
    d.meta = { ...d.meta, fphero: { ...m, hands } };
    this.changed(d, { op: 'fp_arm', source, label, structural: true });
    const warnings = [];
    if (lay.bend > WRIST_FAIL) warnings.push(`wrist bent ${lay.bend} deg (fail > ${WRIST_FAIL}): move entry toward ${lay.far.map(Math.round)} or omit it`);
    else if (lay.bend > WRIST_WARN) warnings.push(`wrist bent ${lay.bend} deg (warn > ${WRIST_WARN})`);
    const edge = lay.entry[0] <= 1 || lay.entry[1] <= 1 || lay.entry[0] >= d.width - 1 || lay.entry[1] >= d.height - 1;
    if (!edge) warnings.push('the forearm does not reach the frame edge (entry inside the frame): a floating arm reads as a stick');
    return {
      canvas: d.name, side, hand: preset, at, axis: r1(axis), wrist: hands[side].wrist, entry: hands[side].entry, wrist_bend_deg: lay.bend, px: r.count, box: r.box, hand_len_px: lay.hand_len_px,
      ...(warnings.length ? { warnings } : {}),
      note: 'a shaded block (palm mass, finger group, thumb wedge, cuff, sleeve to the frame edge) on layers front / back: paint over it (knuckle highlights, glove seams, rips, straps), keep the mass and the wrist line. art_undo removes it.',
    };
  },
};

/** art_fp anchors on a design / pose canvas: set (with axes), remove, suggest (design), layout + checks. */
export function heroAnchors(engine, d, a, source) {
  const m = heroOf(d);
  const next = { ...(m.anchors || {}) };
  let changed = false;
  for (const [n, v] of Object.entries(a.set || {})) { checkName(n, 'anchor'); next[n] = normAnchor(v, n); changed = true; }
  for (const n of [].concat(a.remove || [])) { delete next[n]; changed = true; }
  let suggestions;
  if (m.kind === 'design' && (a.suggest || a.accept !== undefined)) {
    const img = { width: d.width, height: d.height, data: d.composite({ exclude: [HERO_GUIDES] }) };
    const sg = suggestAnchors(img, { kind: 'gun', class: m.class, view: 'side', anchors: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, v.at])) });
    suggestions = Object.fromEntries(Object.entries(sg).filter(([k]) => ['grip', 'muzzle', 'support', 'mag_well', 'sight'].includes(k)));
    // hero grips hold the grasp centre (a third down the grip), not the top of the grip
    if (suggestions.grip) { const b = suggestions.muzzle ? angOf(sub(suggestions.muzzle.at, suggestions.grip.at)) : 180, d = dirOf(b - 105), k = 3.5 * (m.px_per_cm || DESIGN_PX_PER_CM); suggestions.grip = { ...suggestions.grip, at: [r1(suggestions.grip.at[0] + d[0] * k), r1(suggestions.grip.at[1] + d[1] * k)], why: `${suggestions.grip.why}, 3.5 cm down: the grasp centre` }; }
    const min = a.accept === undefined ? null : Number(a.accept);
    if (min !== null) for (const [n, sv] of Object.entries(suggestions)) if (sv.confidence >= min && (a.overwrite || !next[n])) { next[n] = { at: sv.at }; changed = true; }
  }
  if (changed) {
    d.meta = { ...d.meta, fphero: { ...m, anchors: next } };
    engine.changed(d, { op: 'fp_anchors', source, label: `fp hero anchors ${d.name}`, structural: true });
  }
  const full = withAxes(next), warnings = [];
  const art = { width: d.width, height: d.height, data: d.composite({ exclude: [HERO_GUIDES] }) };
  for (const [n, v] of Object.entries(full)) {
    if (n === 'sight' || n === 'eject' || n === 'pivot') continue; // legitimately in the air
    const [x, y] = v.at.map(Math.floor);
    let hit = false;
    for (let yy = y - 3; yy <= y + 3 && !hit; yy++) for (let xx = x - 3; xx <= x + 3 && !hit; xx++) if (xx >= 0 && yy >= 0 && xx < d.width && yy < d.height && art.data[(yy * d.width + xx) * 4 + 3] >= 128) hit = true;
    if (!hit && opaqueCount(art.data)) warnings.push({ anchor: n, issue: `${n} at [${v.at}] is not on the drawing (no opaque pixel within 3 px)` });
  }
  const layout = m.kind === 'design' ? layoutOf(full, m.class) : null;
  if (layout?.stock_like) warnings.push({ issue: layout.note });
  return { canvas: d.name, anchors: full, ...(layout ? { layout: layout.layout } : {}), ...(suggestions ? { suggestions } : {}), ...(warnings.length ? { warnings } : {}), ok: !warnings.length };
}
export { dirOf, angOf, sub, add, mul, dot, len, unit, perp };
