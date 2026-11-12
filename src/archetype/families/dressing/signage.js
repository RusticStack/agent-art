// Set dressing (E5): wayfinding and signage. One archetype, "wayfinding":
//   totem    a free-standing sign slab with a lit screen at eye height (1.8-3 m)
//   hanging  a sign panel hanging from a ceiling mount (its top, y = height, meets the ceiling)
//   plaque   a wall plaque (its back at z = 0, the wall)
//   blade    directional blade signs (arrow blades) on a post (2.2-3.2 m)
//   board    a large display board on two legs (2-4.5 m)
// Content is abstract: lit glyph rows, bars and a screen (no real text or logos). Frame: metres, y up, the
// readable face toward +z, the floor at y = 0.
import { SINK, clamp, chamferRect, cap, footing, bar, glowStrength } from './common.js';

/**
 * A slab in the language: w (x) by d (z) standing h tall on at. angular: chamfered corners; industrial: a box;
 * rounded / sleek: a rounded rectangle (r = corner share of the shorter side, default 0.3 / 0.45). Flat front,
 * back and sides in the middle, so screens and plates sit flush. (Shared with kiosk.js.)
 */
export function slab(F, name, { at, w, d, h, kind = 'shell', tier = 'large', r = null }) {
  if (F.language === 'industrial') return F.block(name, { w, h, d, at, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.2, Math.max(0.002, 0.04 * Math.min(w, d))), d: h, at }, { kind, tier, thin: Math.min(w, d, h) });
  return F.oval(name, { at, w, d, h, r: r ?? (F.language === 'sleek' ? 0.45 : 0.3), kind, tier });
}
/** Width of the flat middle of a slab's front face (for screens and plates that must sit flush). */
export function flatW(F, w, d, r = null) {
  if (F.language === 'industrial') return w;
  if (F.language === 'angular') return w - 2 * 0.2 * Math.min(w, d);
  return w - 2 * (r ?? (F.language === 'sleek' ? 0.45 : 0.3)) * Math.min(w, d);
}
/** Lit glyph rows on a front face at z: n bars of varied length, centred at x, from y down by step. */
export function glyphs(F, name, { x = 0, y, z, w, n = 3, h = 0.03, step = 0.07, seed = 1, strength = 2.2 }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const k = [0.92, 0.64, 0.8, 0.5, 0.72][(i + seed) % 5], ww = k * w;
    const p = F.plate(`${name}_${i + 1}`, { face: 'front', c: [x - (w - ww) / 2, y - i * step, z], size: [ww, h], t: Math.max(0.003, F.proud), kind: 'light', tier: 'small' });
    if (p) out.push(glowStrength(F, p, strength));
  }
  return out;
}

/**
 * A flat sign face: an outline in the xy plane (w by h from its bottom centre at, d thick, centred on at z) in the
 * language: angular a chamfered octagon, rounded big round corners, sleek a leaning parallelogram, industrial a
 * plain rectangle. The front stays one flat plane (screens and glyph rows sit flush on it).
 */
export function face(F, name, { at, w, h, d, kind = 'shell', tier = 'large' }) {
  const m = Math.min(w, h), x = w / 2;
  let pts;
  if (F.language === 'angular') { const c = 0.16 * m; pts = [[-x + c, 0], [x - c, 0], [x, c], [x, h - c], [x - c, h], [-x + c, h], [-x, h - c], [-x, c]].map(([u, v]) => [u, v, { r: 0.004 }]); }
  else if (F.language === 'rounded') { const r = 0.2 * m; pts = [[-x, 0, { r }], [x, 0, { r }], [x, h, { r }], [-x, h, { r }]]; }
  else if (F.language === 'sleek') { const k = 0.1 * h, r = 0.08 * m; pts = [[-x, 0, { r }], [x - k, 0, { r }], [x, h, { r }], [-x + k, h, { r }]]; }
  else pts = [[-x, 0, { r: 0.006 }], [x, 0, { r: 0.006 }], [x, h, { r: 0.006 }], [-x, h, { r: 0.006 }]];
  pts = pts.map(([u, v, o]) => [Math.round(u * 1e4) / 1e4, Math.round(v * 1e4) / 1e4, o]);
  return F.part({ type: 'shape', name, plane: 'xy', points: pts, d, at }, { kind, tier, thin: d });
}
/** A totem's top in the language: angular a raked wedge, sleek a forward-swept visor, rounded a domed top, industrial an overhanging slab. */
export function topCap(F, name, { at, w, d, h, kind }) {
  if (F.language === 'rounded') return F.oval(name, { at, w, d, h, scale: 0.9, r: 0.3, kind, tier: 'medium' });
  if (F.language === 'industrial') return F.block(name, { w: w + 0.04, h, d: d + 0.04, at, kind, tier: 'medium' });
  const prof = F.language === 'angular' ? [[-d / 2, 0], [d / 2, 0], [d / 2, 0.3 * h], [-d / 2, h]] : [[-d / 2, 0], [d / 2 + 0.08, 0], [d / 2 + 0.08, 0.2 * h], [-d / 2, h]];
  return F.part({ type: 'shape', name, plane: 'zy', points: prof.map(([z, y]) => [Math.round(z * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, { r: 0.005 }]), d: w, at }, { kind, tier: 'medium', thin: Math.min(h, d) });
}

const RANGE = { totem: [1.8, 3], hanging: [0.6, 1.4], plaque: [0.3, 0.7], blade: [2.2, 3.2], board: [2, 4.5] };

function layout(P, ch) {
  const H = P.height, a = P.aspect;
  const W = ch.type === 'totem' ? 0.5 + 0.4 * a : ch.type === 'hanging' ? 0.7 + 0.8 * a : ch.type === 'plaque' ? (0.6 + 0.6 * a) * H : ch.type === 'blade' ? 0.5 + 0.4 * a : (0.7 + 0.5 * a) * H;
  const D = ch.type === 'totem' ? clamp(0.28 * W, 0.14, 0.26) : ch.type === 'plaque' ? 0.035 : ch.type === 'hanging' ? 0.07 : ch.type === 'board' ? 0.14 : 0.04;
  const yc = ch.type === 'totem' ? clamp(0.6 * H, 1.2, 1.6) : ch.type === 'board' ? 0.62 * H : 0;
  const half = ch.type === 'board' ? W / 2 + 0.2 : ch.type === 'blade' ? W + 0.1 : W / 2;
  return { H, W, D, yc, anchors: {}, boxes: {}, normals: {}, com: [0, 0.45 * H, 0], support: { min: [-half, -Math.max(D, 0.2)], max: [half, Math.max(D, 0.2)] } };
}

function build(F, P, ch, X) {
  const { H, W, D } = X;
  if (ch.type === 'totem') {
    const ph = 0.08, capH = clamp(0.06 * H, 0.11, 0.18);
    slab(F, 'plinth', { at: [0, 0, 0], w: W + 0.1, d: D + 0.1, h: ph, kind: 'lower', tier: 'medium' });
    let y = ph;
    if (ch.edge === 'band') {
      const yb = 0.22 * H, bh = 0.05;
      slab(F, 'body_low', { at: [0, y - SINK, 0], w: W, d: D, h: yb - y + SINK, kind: 'lower' });
      slab(F, 'band', { at: [0, yb, 0], w: W + 0.02, d: D + 0.02, h: bh, kind: 'control', tier: 'medium' });
      y = yb + bh;
    }
    const top = H - capH;
    slab(F, 'body', { at: [0, y, 0], w: W, d: D, h: top - y, kind: 'shell' });
    topCap(F, 'cap', { at: [0, top, 0], w: W, d: D, h: capH, kind: ch.edge === 'band' ? 'frame' : 'control' });
    if (ch.edge === 'crown') { const c = F.plate('crown', { face: 'front', c: [0, top - 0.05, D / 2], size: [flatW(F, W, D) - 0.03, 0.035], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small' }); if (c) glowStrength(F, c, 2.6); }
    const fw = flatW(F, W, D) - 0.03, sh = Math.min(0.42 * W, 0.5);
    F.pod('screen', { face: 'front', c: [0, X.yc, D / 2], size: [fw, sh], t: 0.018, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2.2);
    glyphs(F, 'glyph', { y: X.yc - sh / 2 - 0.08, z: D / 2, w: 0.8 * fw, n: ch.screen === 'glyphs' ? 4 : 2, step: 0.09, seed: 2 });
    F.plate('marker', { face: 'front', c: [0, X.yc + sh / 2 + 0.1, D / 2], size: [0.3 * fw, 0.05], t: Math.max(0.003, F.proud), kind: 'control', tier: 'small' });
  } else if (ch.type === 'hanging') {
    const ph = clamp(0.45 * H, 0.28, 0.55), mt = 0.035;
    face(F, 'panel', { at: [0, 0, 0], w: W, d: D, h: ph, kind: 'shell' });
    slab(F, 'mount', { at: [0, H - mt, 0], w: (F.language === 'angular' ? 0.75 : 0.4) * W, d: 0.12, h: mt, kind: 'frame', tier: 'medium' });
    // the hangers in the language: one central stem (sleek), wide-set rods under a long mount (angular), two rods
    if (F.language === 'sleek') F.round('rod', { from: [0, ph - SINK, 0], axis: 'y', r: 0.018, len: H - mt - ph + 2 * SINK, kind: 'frame', tier: 'small', sides: 12 });
    else for (const s of [-1, 1]) F.round(`rod_${s < 0 ? 'l' : 'r'}`, { from: [s * (F.language === 'angular' ? 0.32 : 0.16) * W, ph - SINK, 0], axis: 'y', r: 0.012, len: H - mt - ph + 2 * SINK, kind: 'frame', tier: 'small', sides: 12 });
    const fw = flatW(F, W, D) - 0.03;
    if (ch.screen === 'screen') { F.pod('screen', { face: 'front', c: [0.12 * fw, ph / 2, D / 2], size: [0.62 * fw, 0.7 * ph], t: 0.014, kind: 'frame', panel: 'light' }); glowStrength(F, 'screen', 2.2); }
    glyphs(F, 'glyph', { x: ch.screen === 'screen' ? -0.32 * fw : 0, y: 0.72 * ph, z: D / 2, w: ch.screen === 'screen' ? 0.28 * fw : 0.8 * fw, n: 3, step: 0.22 * ph, h: 0.1 * ph, seed: 1 });
    F.plate('marker', { face: 'front', c: [0.36 * fw, 0.86 * ph, D / 2], size: [0.14 * fw, 0.05 * ph + 0.01], t: Math.max(0.003, F.proud), kind: 'control', tier: 'small' });
    if (ch.edge === 'band') F.plate('stripe', { face: 'bottom', c: [0, 0, 0], size: [0.9 * flatW(F, W, D), 0.5 * D], t: 0.01, kind: 'control', tier: 'small' });
    F.socket('ceiling', [0, H, 0], [0, 1, 0]);
  } else if (ch.type === 'plaque') {
    face(F, 'plate', { at: [0, 0, D / 2], w: W, d: D, h: H, kind: ch.edge === 'band' ? 'lower' : 'shell', tier: 'medium' });
    const fw = flatW(F, W, D) - 0.03;
    if (ch.screen === 'screen') { F.pod('screen', { face: 'front', c: [0, 0.62 * H, D], size: [fw, 0.42 * H], t: 0.012, kind: 'frame', panel: 'light' }); glowStrength(F, 'screen', 2); }
    glyphs(F, 'glyph', { y: ch.screen === 'screen' ? 0.3 * H : 0.75 * H, z: D, w: 0.8 * fw, n: ch.screen === 'screen' ? 2 : 4, step: 0.14 * H, h: 0.06 * H, seed: 3 });
    F.plate('marker', { face: 'front', c: [-0.3 * fw, 0.08 * H + 0.01, D], size: [0.25 * fw, 0.04 * H], t: Math.max(0.003, F.proud), kind: 'control', tier: 'small' });
    if (ch.edge === 'crown') F.plate('tab', { face: 'top', c: [0, H, D / 2], size: [0.4 * fw, 0.6 * D], t: 0.012, kind: 'control', tier: 'small' });
    F.socket('wall', [0, H / 2, 0], [0, 0, -1]);
  } else if (ch.type === 'blade') {
    // the post in the language: a footing (pyramid, drum, square plate or low cone), an accent collar under a
    // language top (raked wedge, dome, overhanging slab, forward visor)
    const Lg = F.language, pw = Lg === 'sleek' ? 0.1 : 0.12, ph = { angular: 0.1, rounded: 0.1, industrial: 0.05, sleek: 0.05 }[Lg];
    const capH = Lg === 'industrial' ? 0.06 : 0.12, colH = 0.05, yc = H - capH - colH;
    footing(F, 'foot', { at: [0, 0, 0], w: Lg === 'sleek' ? 0.26 : 0.32, h: ph });
    slab(F, 'post', { at: [0, ph - SINK, 0], w: pw, d: pw, h: yc - ph + 2 * SINK, kind: 'frame', r: Lg === 'sleek' ? 0.5 : 0.2 });
    slab(F, 'collar', { at: [0, yc, 0], w: pw + 0.03, d: pw + 0.03, h: colH, kind: 'control', tier: 'small', r: Lg === 'sleek' ? 0.5 : 0.2 });
    topCap(F, 'cap', { at: [0, H - capH - SINK, 0], w: pw + 0.03, d: pw + 0.03, h: capH + SINK, kind: 'frame' });
    // the blades in the language: a raked point (angular), a pill end (rounded), a square end under a flange
    // (industrial), a long swept point (sleek)
    const n = ch.screen === 'glyphs' ? 3 : 2, bh = Lg === 'sleek' ? 0.2 : 0.22, t = 0.04, L = W;
    const tip = { angular: 0.3 * L, rounded: bh / 2, industrial: 0.04 * L, sleek: 0.4 * L }[Lg];
    for (let i = 0; i < n; i++) {
      const s = i % 2 ? -1 : 1, y0 = yc - 0.12 - (i + 1) * (bh + 0.1), x0 = s * (pw / 2 - SINK), q = { r: 0.006 };
      const base = Lg === 'angular' ? [[0, 0, q], [L - tip, 0, q], [L, bh, q], [0, bh, q]]
        : Lg === 'rounded' ? [[0, 0, { r: 0.03 }], [L, 0, { r: bh / 2 - 0.01 }], [L, bh, { r: bh / 2 - 0.01 }], [0, bh, { r: 0.03 }]]
          : Lg === 'industrial' ? [[0, 0, q], [L - tip, 0, q], [L, tip, q], [L, bh, q], [0, bh, q]]
            : [[0, 0, q], [L - tip, 0, q], [L, 0.6 * bh, q], [L - tip + 0.06, bh, q], [0, bh, q]];
      let pts = base.map(([x, y, o]) => [Math.round(s * x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, o]);
      if (s < 0) pts = pts.reverse();
      F.part({ type: 'shape', name: `blade_${i + 1}`, plane: 'xy', points: pts, d: t, at: [x0, y0, 0] }, { kind: i === 0 ? 'shell' : 'lower', tier: 'medium', thin: t });
      if (Lg === 'industrial') F.block(`flange_${i + 1}`, { w: L - SINK, h: 0.03, d: t + 0.02, at: [x0 + s * (L / 2 - SINK), y0 + bh - SINK, 0], kind: 'frame', tier: 'small' });
      const g = F.plate(`glyph_${i + 1}`, { face: 'front', c: [x0 + s * 0.42 * (L - tip), y0 + bh / 2, t / 2], size: [0.6 * (L - tip), 0.3 * bh], t: Math.max(0.003, F.proud), kind: 'light', tier: 'small' });
      if (g) glowStrength(F, g, 2.2);
    }
  } else { // board
    // the stand in the language: A-frame legs (angular), one central pedestal (rounded), braced square legs
    // (industrial), one tube looped over the top (sleek)
    const Lg = F.language, lw = { angular: 0.14, rounded: 0, industrial: 0.18, sleek: 0.08 }[Lg], ph = clamp(0.5 * H, 1.1, 2.2), capH = 0.08;
    const top = Lg === 'sleek' ? H - lw : H - capH, pb = top - ph, band = ch.edge === 'band';
    if (Lg === 'angular') for (const s of [-1, 1]) {
      const a = 0.24, b = D / 2 + 0.02, rd = (z, y) => [Math.round(z * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, { r: 0.006 }];
      F.part({ type: 'shape', name: `leg_${s < 0 ? 'l' : 'r'}`, plane: 'zy', points: [rd(-a, 0), rd(a, 0), rd(b, top), rd(-b, top)], d: lw, at: [s * (W / 2 + lw / 2), 0, 0] }, { kind: 'frame', tier: 'medium', thin: lw });
    } else if (Lg === 'rounded') {
      footing(F, 'foot', { at: [0, 0, 0], w: 0.56, d: 0.56, h: 0.08 });
      F.oval('pedestal', { at: [0, 0.08 - SINK, 0], w: 0.26, d: 0.18, h: pb - 0.08 + 2 * SINK, r: 0.5, kind: 'frame', tier: 'medium' });
    } else if (Lg === 'industrial') {
      for (const s of [-1, 1]) {
        const x = s * (W / 2 + lw / 2), n = s < 0 ? 'l' : 'r';
        F.block(`foot_${n}`, { w: lw + 0.12, d: 0.42, h: 0.06, at: [x, 0, 0], kind: 'lower', tier: 'medium' });
        F.block(`leg_${n}`, { w: lw, d: D + 0.06, h: top - 0.06 + SINK, at: [x, 0.06 - SINK, 0], kind: 'frame', tier: 'medium' });
      }
      F.block('stretcher', { w: W + 2 * SINK, h: 0.08, d: 0.08, at: [0, 0.4 * pb, 0], kind: 'frame', tier: 'small' });
    } else {
      // a round tube up from each foot and over the top, behind the board (the board's back rests on it)
      const x = W / 2, zt = -(D / 2 + lw / 2) + SINK, fh = 0.05, y0 = fh + lw / 2 - SINK;
      for (const s of [-1, 1]) footing(F, `foot_${s < 0 ? 'l' : 'r'}`, { at: [s * x, 0, zt], w: 0.2, h: fh });
      bar(F, 'loop', { path: [[-x, y0, zt], [-x, top, zt], [x, top, zt], [x, y0, zt]], w: lw, h: lw, side: [0, 0, 1], fr: 0.15, kind: 'frame', tier: 'medium' });
      if (band) F.plate('header', { face: 'front', c: [0, top - 0.06, D / 2], size: [0.9 * W, 0.07], t: 0.012, kind: 'control', tier: 'small' });
    }
    F.block('panel', { w: W + (Lg === 'rounded' ? 0 : 2 * SINK), h: ph, d: D, at: [0, pb, 0], kind: 'shell', tier: 'large' });
    if (Lg !== 'sleek') {
      // the header cap over the board (and the legs), the accent when the edge is a band
      const cw = Lg === 'rounded' ? W + 0.06 : W + 2 * lw + 0.04;
      if (Lg === 'angular') topCap(F, 'cap', { at: [0, top, 0], w: cw, d: D + 0.1, h: 1.6 * capH, kind: band ? 'control' : 'frame' });
      else slab(F, 'cap', { at: [0, top, 0], w: cw, d: D + 0.1, h: capH, kind: band ? 'control' : 'frame', tier: 'medium', r: 0.3 });
    }
    const sw = 0.86 * W, sh = 0.7 * ph;
    F.pod('screen', { face: 'front', c: [0, pb + 0.55 * ph, D / 2], size: [sw, sh], t: 0.02, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2.2);
    glyphs(F, 'glyph', { x: -0.1 * sw, y: pb + 0.12 * ph, z: D / 2, w: 0.6 * sw, n: 1, h: 0.05, seed: 0 });
    F.plate('marker', { face: 'front', c: [0.38 * sw, pb + 0.12 * ph, D / 2], size: [0.12 * sw, 0.06], t: Math.max(0.003, F.proud), kind: 'control', tier: 'small' });
    if (ch.edge === 'crown') { const c = F.plate('crown', { face: 'front', c: [0, top - 0.06, D / 2], size: [0.9 * W, 0.035], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small' }); if (c) glowStrength(F, c, 2.6); }
  }
}

const wayfinding = {
  id: 'wayfinding',
  dress: 'sign',
  version: 2,
  about: 'wayfinding and signage: totem with a lit screen, hanging sign, wall plaque, directional blade sign on a post, large display board; abstract lit glyph rows, no text',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the sign', options: { totem: 'free-standing totem, screen at eye height (1.8-3 m)', hanging: 'panel hanging from a ceiling mount (0.6-1.4 m)', plaque: 'wall plaque, back at z = 0 (0.3-0.7 m)', blade: 'arrow blades on a post (2.2-3.2 m)', board: 'large display board on two legs (2-4.5 m)' } },
    edge: { decide: 'free', about: 'the accent', options: { band: 'an accent band', crown: 'a lit crown or tab on top', plain: 'plain' } },
    screen: { decide: 'free', about: 'the face', options: { screen: 'a lit screen with glyph rows', glyphs: 'more glyph rows (and a third blade)' } },
  },
  params: {
    height: { min: 0.3, max: 4.5, unit: 'm', about: 'overall height' },
    aspect: { min: 0, max: 1, unit: 'ratio', about: 'narrow (0) to wide (1)' },
  },
  constraints: [
    ...Object.entries(RANGE).map(([t, [lo, hi]]) => ({ id: `${t}_height`, kind: 'value', about: `a ${t} sign is ${lo}-${hi} m tall`, when: (ch) => ch.type === t, slots: ['type'], free: ['height'], min: lo, max: hi, unit: 'm', value: (X) => X.H })),
    { id: 'screen_height', kind: 'value', about: 'a totem screen centre at eye reach (1.15-1.65 m)', when: (ch) => ch.type === 'totem', slots: ['type'], free: ['height'], min: 1.15, max: 1.65, unit: 'm', value: (X) => X.yc },
  ],
  example: { language: 'sleek', type: 'totem', edge: 'crown', screen: 'screen', height: 2.4 },
  layout,
  build,
};

export default [wayfinding];
export { cap };
