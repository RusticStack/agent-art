// Shared pieces of the set-dressing families (E5): human-scale numbers, language-shaped posts, caps and
// bases, emissive parts with a strength, and the hologram material marker. Frame as every archetype:
// metres, y up, +z the front (the side people use), the floor at y = 0.
//
// Human scale (the 1.8 m figure): a seat top 0.42-0.48 m, seat depth 0.4-0.5 m, a back 0.35-0.45 m above
// the seat, arm rests 0.2-0.25 m above it; a counter 0.95-1.1 m; a screen centre 1.2-1.6 m; eye height
// 1.6 m; clear head room under anything you walk beneath 2.3 m; a railing top 1.0-1.1 m; a bollard
// 0.8-1.1 m; a path light 0.4-1 m; a street lamp 3.5-8 m.
import { SINK } from '../../forms.js';

export { SINK };
export const HUMAN = {
  figure: 1.8, eye: 1.6, seat: [0.42, 0.48], seatDepth: [0.4, 0.5], back: [0.3, 0.45], arm: [0.18, 0.26],
  counter: [0.95, 1.1], screen: [1.15, 1.65], headroom: 2.3, railing: [1.0, 1.1], bollard: [0.8, 1.1],
};
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const box = (min, max) => ({ min, max });
const R4 = (v) => Math.round(v * 1e4) / 1e4;

/** The language's post section: round | chamfer | square | lens (an archetype may pass its own). */
export const POST = { angular: 'chamfer', rounded: 'round', industrial: 'square', sleek: 'lens' };
/** How heavy the language draws furniture: frame thickness scale, cap overhang share, base flare. */
export const WEIGHT = { angular: { frame: 1, cap: 1.1, flare: 1.25 }, rounded: { frame: 1.15, cap: 1.25, flare: 1.4 }, industrial: { frame: 1.3, cap: 1.05, flare: 1.15 }, sleek: { frame: 0.8, cap: 1, flare: 1.1 } };
export const weight = (F) => WEIGHT[F.language] || WEIGHT.angular;

/** Chamfered-square outline (xz) of side w x d, chamfer share c, corners softened by soft (m). */
export function chamferRect(w, d, c, soft) {
  const a = c * Math.min(w, d), x = w / 2, z = d / 2;
  return [[-x + a, -z], [x - a, -z], [x, -z + a], [x, z - a], [x - a, z], [-x + a, z], [-x, z - a], [-x, -z + a]].map(([u, v]) => [R4(u), R4(v), { r: soft }]);
}

/**
 * A vertical post in the language: base [x, y, z], h tall, section w (x) by d (z), the top scaled by top
 * (a taper). round -> a turned cylinder; chamfer -> a chamfered extrusion; square -> a box; lens -> a slim
 * oval. -> the part name.
 */
export function post(F, name, { base, h, w, d = w, top = 1, kind = 'frame', tier = 'large', section = null }) {
  const s = section ?? POST[F.language] ?? 'square';
  if (s === 'round') return F.round(name, { from: base, axis: 'y', r: w / 2, r_top: top !== 1 ? (w / 2) * top : null, len: h, kind, tier, sides: Math.max(14, F.L.sides) });
  if (s === 'lens') return F.oval(name, { at: base, w: 0.7 * w, d: 1.25 * d, h, scale: top, r: 0.48, kind, tier });
  if (s === 'chamfer') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.22, Math.max(0.002, 0.05 * Math.min(w, d))), d: h, at: base, ...(top !== 1 ? { scale_end: [top, top] } : {}) }, { kind, tier, thin: Math.min(w, d) });
  return F.block(name, { w, h, d, at: base, kind, tier, ...(top !== 1 ? {} : {}) });
}

/** A base plate / plinth in the language under a post: a flange (thin, wide) or a plinth (tall). */
export function footing(F, name, { at = [0, 0, 0], w, d = w, h, kind = 'lower', tier = 'medium' }) {
  if (F.language === 'rounded' || F.language === 'sleek') {
    // a turned base: a soft drum (rounded) or a low swept cone (sleek)
    const R = w / 2, top = F.language === 'sleek' ? 0.62 * R : 0.86 * R;
    return F.head(name, { from: at, axis: 'y', profile: [[0, 0], [R, 0], [R, (F.language === 'sleek' ? 0.25 : 0.55) * h], [top, h], [0, h]], kind, tier, fillet: Math.min(0.01, 0.3 * h) });
  }
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.25, Math.max(0.002, 0.04 * Math.min(w, d))), d: h, at }, { kind, tier, thin: h });
  return F.block(name, { w, h, d, at, kind, tier });
}

/**
 * A cap / hood / small housing in the language standing on [x, y, z]: w (x) by d (z), h tall. Round languages:
 * an elliptic loft with a domed top (top scaled by top); angular: a chamfered slab; industrial: a box.
 * (No two-section taper on small heights: its rim reads razor sharp.)
 */
export function cap(F, name, { at, w, d = w, h, top = 0.8, kind = 'shell', tier = 'medium' }) {
  if (F.language === 'rounded' || F.language === 'sleek') return F.column(name, { base: at, h, w, d, profile: [[0, 1], [1, top]], caps: { start: 'flat', end: 'round' }, cap: Math.min(0.45 * h, 0.35 * Math.min(w, d)), rings: 2, ease: false, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.24, Math.max(0.002, 0.04 * Math.min(w, d))), d: h, at }, { kind, tier, thin: Math.min(h, w, d) });
  return F.block(name, { w, h, d, at, kind, tier });
}

/**
 * A round-plan hood or collar of diameter w, h tall, standing on at (its underside may show): round languages a
 * turned dome-ish hood (soft rim), angular a chamfered slab, industrial a box. up: the narrow end down (a foot).
 */
export function hood(F, name, { at, w, h, top = 0.55, kind = 'shell', tier = 'medium', up = false }) {
  if (F.language === 'rounded' || F.language === 'sleek') {
    const R = w / 2, t = (F.language === 'sleek' ? 0.7 : 1) * top * R;
    const prof = up ? [[0, 0], [t, 0], [R, 0.75 * h], [R, h], [0, h]] : [[0, 0], [R, 0], [R, 0.25 * h], [t, h], [0, h]];
    return F.head(name, { from: at, axis: 'y', profile: prof, kind, tier, fillet: Math.min(0.006, 0.25 * h) });
  }
  return cap(F, name, { at, w, d: w, h, kind, tier });
}

/** A swept bar (F.sweep) with rounded end caps: arms, rails, frames whose ends are seen. */
export function bar(F, name, opts) {
  const n = F.sweep(name, opts);
  const p = F.parts.find((q) => q.name === n);
  p.caps = { start: opts.capStart ?? 'round', end: opts.capEnd ?? 'round' };
  p.cap_length = Math.round(0.5 * Math.min(opts.w, opts.h) * 1e5) / 1e5;
  return n;
}

/** Emissive strength of a part already pushed (a lamp lens, a strip): material emissive_panel at that strength. */
export function glowStrength(F, name, strength) {
  const p = F.parts.find((q) => q.name === name);
  if (p) p.material = { preset: 'emissive_panel', emissive: { strength } };
  return name;
}

/**
 * The hologram marker on a part: an additive, double-sided, see-through emissive surface whose glTF material
 * carries extras.hologram {content, seed, tint, scan, flicker, scroll, billboard} for the runtime helper
 * (@rusticstack/agent-art-three/holo). content: glyphs | bars | rings | map | arrow | ticker.
 */
export function holoMark(F, name, { content = 'glyphs', seed = 1, strength = 2.2, opacity = 0.62, scroll = 0, billboard = false, flicker = 0.08 } = {}) {
  const p = F.parts.find((q) => q.name === name);
  if (!p) return name;
  p.material = { preset: 'emissive_panel', emissive: { strength, holo: { content, seed, scroll, flicker, ...(billboard ? { billboard: true } : {}) } } };
  p.opacity = opacity;
  p.double_sided = true;
  return name;
}

/** Warm white (about 3000 K): luminaires that light people and paving (cyan stays for holograms and accent strips). */
export const WARM = '#ffdcaa';
/**
 * A lamp lens or a light under a roof: glowStrength with the emission tinted warm white (material
 * emissive.color). The part keeps its role colour by day (the project palette); at night it glows warm.
 */
export function warmGlow(F, name, strength) {
  const p = F.parts.find((q) => q.name === name);
  if (p) p.material = { preset: 'emissive_panel', emissive: { strength, color: WARM } };
  return name;
}

/** A thin glowing strip (a light line along an edge): a block of kind light at a strength. */
export function strip(F, name, { w, h, d, at, strength = 2.5, tier = 'small' }) {
  const n = F.block(name, { w, h, d, at, kind: 'light', tier });
  return glowStrength(F, n, strength);
}

/**
 * The tag a set-dressing design carries (model.archetype.tag): a word the place critique reads as its scale class
 * (src/scene/critique/context.js SCALE_CLASSES), chosen only where the type always sits in that class's size range, so
 * a designed piece counts as what it is whatever it is called. Other types get their own word (no class: it counts by
 * its size and glow). -> string | null
 */
const TAGS = {
  street_lamp: () => 'lamp',
  path_light: (t) => (t === 'bollard' ? 'bollard' : 'path_light'),
  bench: () => 'bench',
  wayfinding: (t) => (t === 'totem' || t === 'blade' || t === 'board' ? 'sign' : t === 'hanging' ? 'hanging_panel' : 'plaque'),
  kiosk: (t) => (t === 'info' || t === 'shop_front' ? 'kiosk' : t === 'vending' ? 'vending_unit' : 'terminal'),
  barrier: (t) => (t === 'bollard' ? 'bollard' : t === 'planter' ? 'planter' : t === 'queue_rail' ? 'queue_rail' : 'glass_barrier'),
  utility: (t) => (t === 'bin' || t === 'recycling' ? 'bin' : t),
  shelter: () => 'shelter',
  decor: (t) => t,
  pad_kit: (t) => (t === 'crate' ? 'crate' : t === 'cart' ? 'service_trolley' : t),
  hologram: () => 'hologram',
};
export const dressTag = (id, type) => (TAGS[id] ? TAGS[id](type) ?? null : null);

/** An arc of n + 1 points [x, z] of radius r from angle a0 to a1 (degrees, 0 = +z, 90 = +x) around [cx, cz]. */
export function arcPts(r, a0, a1, n, cx = 0, cz = 0) {
  return Array.from({ length: n + 1 }, (_, i) => { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; return [R4(cx + r * Math.sin(a)), R4(cz + r * Math.cos(a))]; });
}
