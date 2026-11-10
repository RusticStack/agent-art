// fp3 stylisation: G-buffer -> pixel art. Own material registry (3-5 step hue-shifted ramps whose
// darkest steps come from 3 shared darks), object-space texel detail with texel LOD (one texel ~ one
// screen px at any depth), wear in object space (edge wear, paint chips, recess / blotch rust,
// scratches, grime), family detail (grain, tape lines, knit, leather), banded light with
// non-uniform thresholds and a small-form cap, selective inside outlines, contact shadows and a
// cluster cleanup. Deterministic: a pure function of the G-buffer and the options.
import { makeRamp, parseColor, toHex, rgbToHsl } from './color.js';

export const INK = '#15110f';
/** The shared darks every ramp's darkest steps snap to: ink, a cool dark, a warm dark. */
export const DARKS = ['#15110f', '#23222b', '#2e2520'];
export const FAMILIES = ['metal', 'wood', 'polymer', 'tape', 'cloth', 'skin', 'glass', 'paint'];

const M = (hex, family, o = {}) => ({ hex, family, ...o });
const METAL = { metal: true, spec: 0.85, spread: 0.62, hue: 16 };
/** fp3 materials (name -> definition). Steps: metal 5 (+1 specular), most 4, tiny 3. */
export const MAT3_DEFS = {
  steel_bare: M('#7b8088', 'metal', { ...METAL, spec: 1, rusts: true }),
  steel_blued: M('#2f343c', 'metal', { ...METAL, spec: 0.8, rusts: true, spread: 0.5 }),
  steel_dark: M('#1f2227', 'metal', { ...METAL, spec: 0.7, rusts: true, spread: 0.42 }),
  steel_parkerized: M('#4b4f4a', 'metal', { ...METAL, spec: 0.7, rusts: true }),
  pipe_galv: M('#8a9096', 'metal', { ...METAL, spec: 0.9, rusts: true }),
  iron_rusty: M('#6a4a38', 'metal', { ...METAL, spec: 0.5, rusts: true, hue: 14 }),
  rust: M('#6e3a22', 'metal', { steps: 4, spread: 0.38, hue: 14, spec: 0.2, metal: true }),
  rust_dark: M('#5a2e1c', 'metal', { steps: 3, spread: 0.45, hue: 12, metal: true, spec: 0.1 }),
  weld: M('#5d5f62', 'metal', { ...METAL, steps: 4, spec: 0.6, rusts: true }),
  bore_dark: M('#121315', 'metal', { steps: 3, spread: 0.2, metal: true, spec: 0.3 }),
  brass: M('#b08a3a', 'metal', { ...METAL, steps: 4, spec: 1, hue: 10 }),
  copper_wire: M('#a8643a', 'metal', { ...METAL, steps: 4, spec: 0.9, hue: 12 }),
  wood_walnut: M('#5a3a26', 'wood', { spec: 0.15 }),
  wood_pale: M('#9a7a52', 'wood', { spec: 0.15 }),
  wood_raw: M('#b89a6c', 'wood', { spec: 0.05 }),
  wood_charred: M('#2e2520', 'wood', { steps: 3, spec: 0.05 }),
  polymer_black: M('#2a2b2a', 'polymer', { spec: 0.25, spread: 0.45 }),
  bakelite: M('#5a2a1c', 'polymer', { spec: 0.35 }),
  rubber: M('#242422', 'polymer', { steps: 3, spec: 0.1, spread: 0.4 }),
  duct_tape: M('#8c9096', 'tape', { soft: true, spec: 0.3 }),
  electrical_tape: M('#1c1c20', 'tape', { steps: 3, spec: 0.4 }),
  cloth_tape: M('#b9ab8a', 'tape', { soft: true }),
  rag_cloth: M('#7a6a52', 'cloth', { soft: true }),
  leather: M('#5a3f2b', 'cloth', { spec: 0.2 }),
  paint_od: M('#4b5a3c', 'paint', { wear_to: 'steel_bare', rusts: true, spec: 0.2, spread: 0.45 }),
  paint_red_oxide: M('#7a3a2c', 'paint', { wear_to: 'steel_bare', rusts: true, spec: 0.2, spread: 0.45 }),
  paint_hazard: M('#c9a227', 'paint', { wear_to: 'steel_bare', rusts: true, spec: 0.2 }),
  shell_red: M('#9c3226', 'polymer', { spec: 0.3 }),
  glass_lens: M('#2c5f7a', 'glass', { metal: true, spec: 1.2, spread: 0.6 }),
  reticle: M('#101010', 'paint', { flat: true }),
  skin_light: M('#d2a07c', 'skin', { soft: true }),
  skin_mid: M('#c48a66', 'skin', { soft: true }),
  skin_dark: M('#8a5a3e', 'skin', { soft: true }),
  skin_light_palm: M('#dcae8e', 'skin', { soft: true }),
  skin_mid_palm: M('#d29c7a', 'skin', { soft: true }),
  skin_dark_palm: M('#a87252', 'skin', { soft: true }),
  nail: M('#e0b89c', 'skin', { steps: 3, soft: true }),
  glove_leather: M('#4a382b', 'cloth', { spec: 0.25 }),
  glove_palm: M('#7d6248', 'cloth', { spec: 0.15 }),
  glove_strap: M('#2b2622', 'cloth', { steps: 3, spec: 0.3 }),
  glove_knit: M('#4a4a44', 'cloth', { soft: true }),
  glove_seam: M('#241f1c', 'cloth', { steps: 3 }),
  sleeve_canvas: M('#5b5a3e', 'cloth', { soft: true }),
  sleeve_wool: M('#4a4038', 'cloth', { soft: true }),
  cuff: M('#2d2824', 'cloth', { steps: 3, soft: true }),
  bandage: M('#b9ab8a', 'cloth', { soft: true }),
};
/** Kit (fppaint) albedo hexes -> fp3 materials, so kit guns render through fp3 too. */
const KIT_ALIAS = { '#4a4f58': 'steel_parkerized', '#6a7079': 'steel_bare', '#30343c': 'steel_blued', '#3f413a': 'polymer_black', '#8a7a5c': 'wood_pale', '#55603f': 'paint_od', '#46474a': 'steel_dark', '#262624': 'rubber', '#4b5a3c': 'paint_od', '#8d939b': 'steel_bare' };
const TINY = new Set(['nail', 'glove_seam', 'glove_strap', 'bore_dark', 'reticle', 'brass', 'rust_dark', 'cuff', 'rubber', 'electrical_tape', 'wood_charred']);

const rgbOf = (h) => parseColor(h).slice(0, 3);
const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
export const redmean = (a, b) => { const rm = (a[0] + b[0]) / 2; return (2 + rm / 256) * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + (2 + (255 - rm) / 256) * (a[2] - b[2]) ** 2; };
const DARK_RGB = DARKS.map(rgbOf);
/** Shared dark for a ramp step: the hue-matched dark (ink is kept for outlines and near-black materials). */
function sharedDark(c, warm) {
  if (lum(c) < 14) return DARK_RGB[0];
  return warm ? DARK_RGB[2] : DARK_RGB[1];
}

export const MATS = [];
const byName = new Map(), byHex = new Map();
/** Registry options that change how ramps are built (ablation / tests): {sharedDarks: 0|1|2}. */
export const STYLE3 = { sharedDarks: 2 };
function buildRamp(d) {
  if (d.flat) return [rgbOf(d.hex)];
  const steps = d.steps ?? (d.metal ? 5 : TINY.has(d.name) ? 3 : 4);
  const extra = d.metal && !d.steps ? 1 : 0; // metals: one specular step above the bands
  const hexes = makeRamp(d.hex, { steps: steps + extra, spread: d.spread ?? 0.55, hueShift: d.hue ?? 18 });
  const ramp = hexes.map(rgbOf);
  const [h, s] = rgbToHsl(...rgbOf(d.hex));
  const warm = s > 0.12 && (h < 70 || h > 330);
  const k = Math.min(STYLE3.sharedDarks, steps - 2);
  for (let i = 0; i < k; i++) {
    // step 0 always snaps; step 1 snaps only when it is already near-black: a light material keeps its own
    // shadow tone (OD paint in shadow must stay olive, not turn into the shared dark)
    if (i === 0 || lum(ramp[i]) < 45) ramp[i] = sharedDark(ramp[i], warm);
  }
  return { ramp, bands: steps };
}
/** Register a material; returns its id. */
export function defineMat3(name, d) {
  if (byName.has(name)) return byName.get(name);
  const dd = { ...d, name };
  const { ramp, bands } = d.flat ? { ramp: [rgbOf(d.hex)], bands: 1 } : buildRamp(dd);
  const id = MATS.length;
  let hex = d.hex.toLowerCase();
  // unique albedo per material: nudge blue on collision
  while (byHex.has(hex) && byHex.get(hex) !== id) { const c = rgbOf(hex); c[2] = (c[2] + 1) & 255; hex = toHex(c).toLowerCase(); }
  MATS.push({ id, name, hex, family: d.family || 'paint', ramp, bands, metal: !!d.metal, spec: d.spec ?? 0, soft: !!d.soft, flat: !!d.flat, rusts: !!d.rusts, wear_to: d.wear_to || null, decal: !!d.decal });
  byName.set(name, id); byHex.set(hex, id);
  return id;
}
function registerAll() { for (const [n, d] of Object.entries(MAT3_DEFS)) defineMat3(n, d); }
registerAll();
/** Rebuild every ramp (after changing STYLE3); ids stay. */
export function rebuildRamps() {
  for (const m of MATS) {
    if (m.flat) continue;
    const d = MAT3_DEFS[m.name] || { hex: m.hex, family: m.family, steps: m.decal ? 3 : 5, spread: m.decal ? 0.3 : 0.55 };
    const r = buildRamp({ ...d, name: m.name });
    m.ramp = r.ramp; m.bands = r.bands;
  }
}
/** Material id by name, kit alias or any hex (anonymous paint material, 5 steps). */
export function mat3(v) {
  if (typeof v === 'number') return v;
  if (byName.has(v)) return byName.get(v);
  const hex = String(v).toLowerCase();
  if (byHex.has(hex)) return byHex.get(hex);
  if (KIT_ALIAS[hex]) return byName.get(KIT_ALIAS[hex]);
  if (/^#[0-9a-f]{6}$/.test(hex)) return defineMat3(`c${hex.slice(1)}`, { hex, family: 'paint', steps: 5 });
  throw new Error(`unknown fp3 material "${v}" (names: ${Object.keys(MAT3_DEFS).join(', ')}, or any #rrggbb)`);
}
export const mat3OfRGB = (r, g, b) => mat3(toHex([r, g, b]).toLowerCase());
/** Albedo hex of a material name (what fp3 parts use as their colour texture). */
export const hex3 = (name) => MATS[mat3(name)].hex;
export const MAT3 = new Proxy({}, { get: (_, k) => (typeof k === 'string' && byName.has(k) ? MATS[byName.get(k)] : undefined), ownKeys: () => [...byName.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
const decals = new Map();
/** Flat-ish 3-step material from a decal texel colour (max 12 per process; extras snap to the nearest). */
export function decalMaterial(r, g, b) {
  const hex = toHex([r, g, b]).toLowerCase();
  if (decals.has(hex)) return decals.get(hex);
  if (decals.size >= 12) {
    let best = -1, bd = Infinity;
    for (const [h, id] of decals) { const d = redmean(rgbOf(h), [r, g, b]); if (d < bd) { bd = d; best = id; } }
    decals.set(hex, best); return best;
  }
  const id = defineMat3(`decal_${hex.slice(1)}`, { hex, family: 'paint', steps: 3, spread: 0.3, decal: true });
  MATS[id].decal = true;
  decals.set(hex, id);
  return id;
}

// ---------- hashing / noise (object space, integer lattice) ----------
function hash4(x, y, z, s) {
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f) ^ Math.imul(s | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, y, z, s) {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z), fx = x - x0, fy = y - y0, fz = z - z0;
  const L = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash4(x0 + i, y0 + j, z0 + k, s);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), fx), L(c(0, 1, 0), c(1, 1, 0), fx), fy), L(L(c(0, 0, 1), c(1, 0, 1), fx), L(c(0, 1, 1), c(1, 1, 1), fx), fy), fz);
}

/** Non-uniform band thresholds: I = 0.22 / 0.42 / 0.62 / 0.86 -> 0.125 / 0.375 / 0.625 / 0.875. */
const TX = [0, 0.22, 0.42, 0.62, 0.86, 1], TY = [0, 0.125, 0.375, 0.625, 0.875, 1];
export function Tband(I) {
  if (I <= 0) return 0; if (I >= 1) return 1;
  for (let i = 1; i < TX.length; i++) if (I <= TX[i]) return TY[i - 1] + ((I - TX[i - 1]) / (TX[i] - TX[i - 1])) * (TY[i] - TY[i - 1]);
  return 1;
}
/** Default light (eye space, toward the light) and ambient. */
// Tuned for the light contract (plan section 2): at the hip the top, near side and rear of a box land on
// three different ramp steps, top brightest ([-0.5, 0.8, 0.25] put side and rear on one step).
export const LIGHT3 = norm3([-0.62, 0.62, 0.48]);
function norm3(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
/** Auto texel (cm): hip grip depth / f, rounded to 0.05, clamped [0.15, 0.35]. */
export const autoTexel = (depth, f) => Math.min(0.35, Math.max(0.15, Math.round((depth / f) * 20) / 20));

const F_OUTLINE = 1, F_DETAIL = 2, F_HIGHLIGHT = 4;
const CLS_HAND = (c) => c === 1 || c === 2;

/**
 * Stylise a G-buffer. opts: {light, wear:{level, rust, edge, grime, scratches, seed}, texel (cm),
 * dither:'texel'|'bayer'|false, outline:'selective'|'full'|false, flash:{pos, k}, edgeDepth,
 * remap (Map rgbInt -> rgbInt), off:{lod, cleanup, cap} (ablation / test switches)}.
 * Returns {rgba, mat (Int16, final material, -1 empty), idx (Int8), flags (Uint8), lod}.
 */
export function stylize(G, opts = {}) {
  const { W, H, cam } = G, N = W * H, f = cam.f;
  const L = opts.light ? norm3(opts.light) : LIGHT3, Hh = norm3([L[0], L[1], L[2] + 1]);
  const wear = { level: 0, rust: 0, edge: 0, grime: 0, scratches: 0, seed: 1, ...(opts.wear || {}) };
  const lv = wear.level, seed = wear.seed | 0;
  const texel = opts.texel ?? 0.2, edgeDepth = opts.edgeDepth ?? 1.2, off = opts.off || {};
  const dither = opts.dither ?? 'texel', outline = opts.outline ?? 'selective';
  const mat = new Int16Array(N).fill(-1), idx = new Int8Array(N), flags = new Uint8Array(N), lodBuf = new Int8Array(N);
  const nb4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const P = (p) => { const x = p % W, y = (p / W) | 0, d = G.depth[p]; return [((x + 0.5 - cam.cx) * d) / f, (-(y + 0.5 - cam.cy) * d) / f, -d]; };
  const RUST = mat3('rust'), RUST_D = mat3('rust_dark'), INKM = inkId();
  for (let p = 0; p < N; p++) {
    const m0 = G.mat[p];
    if (m0 < 0) continue;
    const x = p % W, y = (p / W) | 0, d = G.depth[p], part = G.parts[G.part[p]] || { minor: 99 };
    let Mx = MATS[m0];
    if (Mx.flat) { mat[p] = m0; idx[p] = 0; continue; }
    // 1. texel + LOD
    const lod = off.lod ? 0 : Math.max(-2, Math.min(3, Math.round(Math.log2(d / f / texel))));
    lodBuf[p] = lod;
    const tq = texel * 2 ** lod, rx = G.rest[p * 3], ry = G.rest[p * 3 + 1], rz = G.rest[p * 3 + 2];
    const qx = Math.floor(rx / tq), qy = Math.floor(ry / tq), qz = Math.floor(rz / tq);
    const cxq = (qx + 0.5) * tq, cyq = (qy + 0.5) * tq, czq = (qz + 0.5) * tq; // texel centre (cm)
    const h = (s) => hash4(qx, qy, qz, s * 7919 + seed);
    const vn = (k, s) => vnoise(cxq / (k * texel), cyq / (k * texel), czq / (k * texel), s * 104729 + seed);
    // 2. geometry cues
    const nx = G.nrm[p * 3], ny = G.nrm[p * 3 + 1], nz = G.nrm[p * 3 + 2];
    let sil = false, litEdge = 0, convex = false, concave = false, emptyNb = false, convexLit = false;
    const pi = P(p);
    const ndl = nx * L[0] + ny * L[1] + nz * L[2];
    for (const [dx, dy] of nb4) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue; // the frame cuts the shape: no edge
      const j = Y * W + X;
      if (G.mat[j] < 0) { sil = true; emptyNb = true; litEdge += dx * L[0] - dy * L[1]; continue; }
      const dz = G.depth[j] - d;
      if (dz > edgeDepth) { sil = true; litEdge += dx * L[0] - dy * L[1]; continue; }
      if (dz < -edgeDepth || G.cls[j] !== G.cls[p]) continue;
      const samePart = G.part[j] === G.part[p];
      if (samePart && !(G.flat[p] && G.flat[j])) continue; // smooth surface: no crease
      const mx = G.nrm[j * 3], my = G.nrm[j * 3 + 1], mz = G.nrm[j * 3 + 2];
      if (nx * mx + ny * my + nz * mz >= 0.82) continue;
      const pj = P(j), s = (mx - nx) * (pj[0] - pi[0]) + (my - ny) * (pj[1] - pi[1]) + (mz - nz) * (pj[2] - pi[2]);
      if (s > 0) { convex = true; if (ndl > mx * L[0] + my * L[1] + mz * L[2]) convexLit = true; } else if (s < 0) concave = true;
    }
    let o = 0;
    for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const dz = d - G.depth[Y * W + X];
      if (dz > 0.3 && dz < 3) o++;
    }
    // 3. wear + family detail (object space)
    let ds = 0, detail = false;
    const fam = Mx.family;
    const worn = lv > 0 && !CLS_HAND(G.cls[p]); // gun wear never lands on hands / arms
    if (worn) {
      if ((fam === 'metal' || fam === 'paint') && (convex || (sil && litEdge > 0.15)) && 0.75 * vn(1.6, 1) + 0.25 * h(1) < 0.8 * wear.edge * lv) { // chips of 2-4 texels, not single specks
        if (Mx.wear_to) { Mx = MATS[mat3(Mx.wear_to)]; detail = true; } else { ds += 1; detail = true; }
      }
      if (fam === 'paint' && Mx.family === 'paint' && vn(5, 2) + 0.3 * h(2) > 1.25 - 0.45 * lv) { Mx = MATS[mat3(Mx.wear_to || 'steel_bare')]; detail = true; }
      if (Mx.rusts || MATS[m0].rusts) {
        const r = wear.rust * lv;
        const recess = (concave || o >= 3) && vn(6, 3) + 0.12 * h(3) > 1.0 - 0.6 * r;
        const blotch = vn(14, 8) > 1 - 0.38 * r;
        if (r > 0 && (recess || blotch)) { Mx = MATS[vn(4, 9) > 0.6 ? RUST_D : RUST]; detail = true; }
      }
      if ((fam === 'metal' || fam === 'paint') && wear.scratches > 0) {
        const ax = part.axis ?? 2, u = [cxq, cyq, czq][ax];
        const on = [0, 1, 2].filter((k) => k !== ax), rn = [G.rn ? Math.abs(G.rn[p * 3 + on[0]]) : 0, G.rn ? Math.abs(G.rn[p * 3 + on[1]]) : 0];
        const vAx = rn[0] < rn[1] ? on[0] : on[1], row = [qx, qy, qz][vAx];
        if (hash4(row, ax, vAx, 4 + seed) < 0.07 * wear.scratches * lv * 1.4) {
          const len = 1.5 + 4 * hash4(row, 1, 2, 11 + seed), st = (hash4(row, 3, 4, 12 + seed) - 0.5) * 30;
          if (u > st && u < st + len) { ds += 1; detail = true; }
        }
      }
      if (wear.grime > 0 && ((G.rn && G.rn[p * 3 + 1] < -0.3) || o >= 4) && h(5) < 0.6 * wear.grime * lv) ds -= 1;
    }
    if (fam === 'wood' && Mx.family === 'wood') {
      const ax = part.axis ?? 2, on = [0, 1, 2].filter((k) => k !== ax), q3 = [qx, qy, qz];
      ds += [-1, 0, 0, 1][Math.floor(4 * hash4(Math.floor(q3[on[0]] / 3), Math.floor(q3[on[1]] / 3), ax, 6 + seed))];
      if (vn(9, 10) > 0.93) { ds -= 2; detail = true; }
    } else if (fam === 'tape' && Mx.family === 'tape') {
      const ax = part.axis ?? 2, u = [rx, ry, rz][ax];
      if (((u % 1.8) + 1.8) % 1.8 < tq) { ds -= 1; detail = true; }
    } else if (fam === 'cloth' || fam === 'skin') {
      // hands / arms: no per-texel cloth speckle (it reads as dirt at sleeve scale); a few large worn patches only
      if (CLS_HAND(G.cls[p])) { if (Mx.name !== 'bandage' && vn(5, 13) > 0.8) ds -= 1; }
      else if (Mx.name === 'leather' || Mx.name === 'glove_leather') { if (vn(3, 13) > 0.72) ds -= 1; } else if (fam === 'cloth' && ((qx + qy + qz) & 1) && h(7) < 0.5) ds -= 1;
    }
    // hand sides (G.seg: low 6 bits = segment, 64 = palm side): palm creases + finger pad creases on the
    // palm side, knuckle highlights + tendons on the back; stable in the bone's rest frame
    let knuckle = 0;
    if (CLS_HAND(G.cls[p]) && G.cls[p] === 2 && G.seg) {
      const sg = G.seg[p] & 63, palmS = G.seg[p] & 64, bone = Math.round(cxq / 1000), a = cxq - bone * 1000, b = cyq, w = 0.55 * tq;
      if (sg === 1 && palmS && bone === 0) {
        const heart = a >= -4.2 && a <= 1.6 && Math.abs(b - (2.2 + (a + 4.2) * 0.245)) < w;
        const head = a >= -3.4 && a <= 3.6 && Math.abs(b - (1.4 - (3.6 - a) * 0.11)) < w;
        const life = a < 3.3 && b > -4.6 && b < 1.6 && Math.abs(Math.hypot(a - 3.7, b + 2.6) - 3.3) < w;
        if (heart || head || life) { ds -= 1; detail = true; }
      } else if (sg >= 2 && sg <= 16) {
        const k = sg >= 14 ? sg - 13 : ((sg - 2) % 3) + 1;
        if (palmS && b < 0.45 * tq + 0.05 && k > 1) { ds -= 1; detail = true; } // joint crease on the pad side
        if (!palmS && k === 1 && b < 1.1) knuckle = 1;
        if (!palmS && k === 2 && b < 0.6 && Mx.family === 'skin') { ds -= 1; detail = true; } // PIP wrinkle
      } else if (sg === 1 && !palmS && Mx.family === 'skin') {
        const t = (b + 3.5) / 7.5;
        if (t > 0 && t < 1) for (const ax of [3.0, 1.0, -1.0, -2.9]) if (Math.abs(a - ax * (0.55 + 0.45 * t)) < w * 0.8) { ds += 1; detail = true; break; }
      }
    }
    ds = Math.max(-2, Math.min(2, ds));
    // 4. light
    let I;
    const ndh = Math.max(0, nx * Hh[0] + ny * Hh[1] + nz * Hh[2]);
    let hi = 0;
    if (Mx.metal) { I = 0.12 + 0.7 * Math.max(0, ndl) + 0.18 * ny; hi += Mx.spec * 0.75 * Math.pow(ndh, 28); }
    else if (Mx.soft) I = 0.18 + 0.82 * Math.pow(Math.max(0, 0.6 * ndl + 0.4), 1.3);
    else { I = 0.12 + 0.95 * Math.max(0, ndl) + 0.08 * ny; hi += Mx.spec * 0.45 * Math.pow(ndh, 16); }
    if (convexLit) hi += Mx.metal ? 0.16 : 0.1;
    if (knuckle && ndl > 0.15) hi += 0.16;
    if (opts.flash) {
      const fp = opts.flash.pos, vx = fp[0] - pi[0], vy = fp[1] - pi[1], vz = fp[2] - pi[2], dl = Math.hypot(vx, vy, vz) || 1;
      I += (opts.flash.k ?? 1) * 0.55 * Math.max(0, (nx * vx + ny * vy + nz * vz) / dl) / (1 + (dl / 14) ** 2);
    }
    if (o >= 4) I -= 0.1;
    // 5. band
    const nb = Mx.bands, top = Mx.ramp.length - 1;
    let fb = (off.T ? Math.max(0, Math.min(1, I)) : Tband(I)) * (nb - 1) + 0.9 * ds;
    // object-space checker only where light really changes across the surface (curved parts): a flat
    // face has one value, and a checker over a whole face is noise, not a transition
    // (skin / gloves: clean bands, no checker)
    if (dither === 'texel' && !G.flat[p] && !CLS_HAND(G.cls[p])) { const fr = fb - Math.floor(fb); if (Math.abs(fr - 0.5) < 0.12) fb += (qx + qy + qz) & 1 ? 0.15 : -0.15; }
    else if (dither === 'bayer') fb += ((BAYER4[y & 3][x & 3] + 0.5) / 16 - 0.5) * 0.55;
    let k = Math.max(0, Math.min(nb - 1, Math.round(fb)));
    const small = part.minor < 2 && !off.cap;
    if (small) { const base = Math.floor((nb - 1) / 2); k = Math.max(base - 1, Math.min(base + 1, k)); }
    if (hi >= 0.14 && !detail) { k = Math.min(nb - 1, k + 1); flags[p] |= F_HIGHLIGHT; if (Mx.metal && top >= nb && hi >= 0.3 && k >= nb - 1) k = top; }
    if (convexLit && Mx.metal && top >= nb && k >= nb - 2) { k = Math.min(top, k + 1); flags[p] |= F_HIGHLIGHT; }
    // 6. outline (inside the shape)
    const narrow = (part.minor * f) / d < 4;
    if (sil && outline) {
      if (litEdge > 0.15) { if (outline === 'selective') k = Math.min(nb - 1, k + 1); }
      else if (outline === 'full' || outline === 'selective') {
        if (narrow) k = Math.max(0, k - 1);
        else if (emptyNb) { mat[p] = INKM; idx[p] = 0; flags[p] |= F_OUTLINE; continue; }
        else if (outline === 'selective') k = Math.max(0, k - 2);
        flags[p] |= F_OUTLINE;
      }
    }
    if (detail) flags[p] |= F_DETAIL;
    mat[p] = Mx.id; idx[p] = k;
  }
  // 7. contact shadow between hand and gun
  const idx2 = idx.slice();
  for (let p = 0; p < N; p++) {
    if (mat[p] < 0 || flags[p] & F_OUTLINE || MATS[mat[p]].flat) continue;
    const x = p % W, y = (p / W) | 0, hand = CLS_HAND(G.cls[p]);
    let hit = false;
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if ((!dx && !dy) || X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const j = Y * W + X;
      if (G.mat[j] < 0 || CLS_HAND(G.cls[j]) === hand) continue;
      const dz = G.depth[p] - G.depth[j];
      if (dz > 0 && dz < 3) { hit = true; break; }
    }
    if (hit) idx2[p] = Math.max(0, idx[p] - 1);
  }
  let I2 = idx2;
  // 8. cluster cleanup
  if (!off.cleanup) I2 = cleanup(G, mat, I2, flags);
  // 9. colour
  const rgba = new Uint8ClampedArray(N * 4), remap = opts.remap;
  for (let p = 0; p < N; p++) {
    if (mat[p] < 0) continue;
    const c = MATS[mat[p]].ramp[Math.min(MATS[mat[p]].ramp.length - 1, I2[p])];
    let r = c[0], g = c[1], b = c[2];
    if (remap) { const v = remap.get((r << 16) | (g << 8) | b); if (v !== undefined) { r = v >> 16; g = (v >> 8) & 255; b = v & 255; } }
    rgba[p * 4] = r; rgba[p * 4 + 1] = g; rgba[p * 4 + 2] = b; rgba[p * 4 + 3] = 255;
  }
  return { rgba, mat, idx: I2, flags, lod: lodBuf, W, H };
}
const BAYER4 = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
let INK_ID = -1;
function inkId() { if (INK_ID < 0) INK_ID = defineMat3('ink', { hex: INK, family: 'paint', flat: true }); return INK_ID; }

/** (a) orphans, (b) enclosed 2-px clusters, (c) band-edge spikes; one pass each from the previous result. */
export function cleanup(G, mat, idx, flags) {
  const { W, H } = G, N = W * H;
  const key = (p, I) => mat[p] * 64 + I[p];
  const ok = (p) => mat[p] >= 0 && !(flags[p] & F_OUTLINE);
  const nbs = (p) => { const x = p % W, y = (p / W) | 0, r = []; if (x > 0) r.push(p - 1); if (x < W - 1) r.push(p + 1); if (y > 0) r.push(p - W); if (y < H - 1) r.push(p + W); return r; };
  // (a) orphans
  let A = idx, B = A.slice();
  for (let p = 0; p < N; p++) {
    if (!ok(p)) continue;
    const n = nbs(p);
    if (n.length < 4) continue;
    const k0 = key(n[0], A);
    if (n.every((j) => key(j, A) === k0 && ok(j) && G.cls[j] === G.cls[p] && mat[j] === mat[p]) && k0 !== key(p, A)) B[p] = A[n[0]];
  }
  // (b) 2-pixel clusters enclosed by one other value (same material)
  A = B; B = A.slice();
  for (let p = 0; p < N; p++) {
    if (!ok(p) || flags[p] & (F_DETAIL | F_HIGHLIGHT)) continue;
    const kp = key(p, A), n = nbs(p);
    if (n.length < 4) continue;
    const same = n.filter((j) => key(j, A) === kp);
    if (same.length !== 1) continue;
    const q = same[0], nq = nbs(q);
    if (nq.length < 4 || nq.filter((j) => key(j, A) === kp).length !== 1) continue;
    const ring = [...n.filter((j) => j !== q), ...nq.filter((j) => j !== p)];
    const k1 = key(ring[0], A);
    if (ring.every((j) => key(j, A) === k1 && ok(j) && mat[j] === mat[p] && G.part[j] === G.part[p])) { B[p] = A[ring[0]]; B[q] = A[ring[0]]; }
  }
  // (c) band-edge spikes: exactly one neighbour of its own value, the others one other idx of the same material + part
  A = B; B = A.slice();
  for (let p = 0; p < N; p++) {
    if (!ok(p) || flags[p] & (F_DETAIL | F_HIGHLIGHT)) continue;
    const n = nbs(p);
    if (n.length < 4) continue;
    const kp = key(p, A);
    let own = 0, other = -1, otherN = 0, foreign = 0;
    for (const j of n) {
      if (key(j, A) === kp) own++;
      else if (mat[j] === mat[p] && G.part[j] === G.part[p] && ok(j)) { if (other < 0 || A[j] === other) { other = A[j]; otherN++; } else foreign++; }
      else foreign++;
    }
    if (own === 1 && otherN >= 2 && foreign === 0 && Math.abs(other - A[p]) === 1) B[p] = other;
  }
  return B;
}

// ---------- palette ----------
/** Distinct opaque colours (+ counts) of RGBA frames. */
export function paletteOf(frames) {
  const m = new Map();
  for (const d of frames) for (let i = 0; i < d.length; i += 4) if (d[i + 3] >= 128) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
/**
 * Merge nearest colours (redmean, smallest first) until at most `max` remain. colours: Map int ->
 * count (or array of ints). The more used colour of a pair survives; the shared darks never vanish.
 * Returns Map int -> int (identity entries omitted).
 */
export function mergePalette(colours, max = 40) {
  const cnt = colours instanceof Map ? new Map(colours) : new Map(colours.map((c) => [c, 1]));
  const fixed = new Set(DARKS.map((h) => { const c = rgbOf(h); return (c[0] << 16) | (c[1] << 8) | c[2]; }));
  const rgb = (k) => [k >> 16, (k >> 8) & 255, k & 255];
  const into = new Map();
  while (cnt.size > max) {
    const keys = [...cnt.keys()];
    let ba = -1, bb = -1, bd = Infinity;
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) { const d = redmean(rgb(keys[i]), rgb(keys[j])); if (d < bd) { bd = d; ba = keys[i]; bb = keys[j]; } }
    let keep = cnt.get(ba) >= cnt.get(bb) ? ba : bb;
    if (fixed.has(ba)) keep = ba; else if (fixed.has(bb)) keep = bb;
    const drop = keep === ba ? bb : ba;
    cnt.set(keep, cnt.get(keep) + cnt.get(drop)); cnt.delete(drop);
    into.set(drop, keep);
  }
  const out = new Map();
  for (const k of into.keys()) { let v = into.get(k); while (into.has(v)) v = into.get(v); out.set(k, v); }
  return out;
}
export const hexOfInt = (k) => '#' + k.toString(16).padStart(6, '0');
