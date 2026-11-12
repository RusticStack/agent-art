// Set dressing (E5): decor, landing-pad dressing and holograms. Three archetypes:
//   decor      sculpture on a plinth (abstract rings, a ribbon, a tilted stack), banner mast, flag, data pillar
//   pad_kit    landing and hangar dressing: pad edge light, pad marking set, cargo crate, service cart, wheel
//              chocks, a portable pad barrier
//   hologram   a floating panel on an emitter, a cylinder ad column, a projector with a volumetric cone, a ticker
//              ring on a post, a waypoint marker
// Hologram surfaces are see-through emissive parts marked for the runtime (common.js holoMark: material
// emissive.holo -> glTF extras.hologram, animated by @rusticstack/agent-art-three/holo); each one stands on a
// solid emitter or a glowing beam (seated by SINK), never floating. Original abstract content only.
// Frame: metres, y up, +z the front, the floor at y = 0.
import { SINK, clamp, post, footing, glowStrength, holoMark, bar, cap, hood, chamferRect, POST } from './common.js';

/** How much mass a language gives a form (widths): the languages read apart in silhouette and mass. */
const LW = { angular: 1, rounded: 1.14, industrial: 1.25, sleek: 0.8 };
const lw = (F) => LW[F.language] || 1;
const R4 = (v) => Math.round(v * 1e4) / 1e4;
/** Half the post's x extent (a lens post is slimmer across x). */
const halfX = (F, w) => (POST[F.language] === 'lens' ? 0.35 * w : w / 2);
const LIGHT = '#bff4ff';

/**
 * A flat-topped slab (plinth, body, base) w (x) by d (z), h tall from at: round -> a turned drum (fillet rim);
 * otherwise the language: rounded / sleek a rounded oval, angular a chamfered extrusion, industrial a box.
 */
function slab(F, name, { at = [0, 0, 0], w, d = w, h, round = false, kind = 'lower', tier = 'large' }) {
  if (round) { const R = w / 2; return F.head(name, { from: at, axis: 'y', profile: [[0, 0], [R, 0], [R, h], [0, h]], kind, tier, fillet: Math.min(0.012, 0.2 * h, 0.1 * R) }); }
  if (F.language === 'rounded' || F.language === 'sleek') return F.oval(name, { at, w, d, h, r: F.language === 'sleek' ? 0.48 : 0.36, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.22, Math.max(0.002, 0.03 * Math.min(w, d))), d: h, at }, { kind, tier, thin: Math.min(w, d, h) });
  return F.block(name, { w, h, d, at, kind, tier });
}
/** Flat front half-width of a slab (where a face detail stays on a plane). */
const flatHalf = (F, w, d) => (F.language === 'rounded' ? w / 2 - 0.36 * Math.min(w, d) : F.language === 'sleek' ? w / 2 - 0.48 * Math.min(w, d) : F.language === 'angular' ? w / 2 - 0.22 * Math.min(w, d) : w / 2) - 0.01;
const typeRange = (ranges, param = 'height') => Object.entries(ranges).map(([t, [lo, hi]]) => ({ id: `${t}_size`, kind: 'value', about: `a ${t.replace('_', ' ')} is ${lo}-${hi} m`, when: (ch) => ch.type === t, slots: ['type'], free: [param], min: lo, max: hi, unit: 'm', value: (X) => X.S }));

// ================================================================ decor
const DECOR_H = { sculpture: [1.6, 3.5], banner_mast: [3.5, 7], flag: [3, 6], data_pillar: [1.8, 3.2] };
function decorLayout(P, ch) {
  const H = P.height, S = H;
  const ws = clamp(P.width * H, 0.5, 1.6);
  const plinthH = ch.type === 'sculpture' ? clamp(0.22 * H, 0.35, 0.7) : clamp(0.06 * H, 0.08, 0.3);
  const half = ch.type === 'banner_mast' || ch.type === 'flag' ? Math.max(0.3, 0.4 * P.width * H) : ws / 2;
  return { H, S, ws, plinthH, anchors: { top: [0, H, 0] }, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support: { min: [-half, -half], max: [half, half] } };
}
function plinth(F, ch, X, w, h) {
  const round = ch.base === 'drum';
  if (ch.base === 'stepped') {
    slab(F, 'plinth_step', { w: 1.25 * w, d: 1.25 * w, h: 0.3 * h, kind: 'lower' });
    slab(F, 'plinth', { at: [0, 0.3 * h, 0], w, d: w, h: 0.7 * h, kind: 'shell' });
  } else slab(F, 'plinth', { w, d: w, h, round, kind: ch.base === 'drum' ? 'shell' : 'lower' });
  // a name plaque on the plinth front: the small accent every variant has
  { const y0 = ch.base === 'stepped' ? 0.3 * h : 0, ph = h - y0, pd = 0.012; F.block('plaque', { w: 0.42 * w, h: 0.4 * ph, d: pd, at: [0, y0 + 0.32 * ph, w / 2 + pd / 2 - SINK], kind: 'control', tier: 'small' }); }
  // the accent between plinth and piece: an accent band or a light ring (a thin disc the piece stands on)
  if (ch.accent === 'none') return h;
  const t = clamp(0.06 * h, 0.025, 0.05), r = 0.42 * w;
  const n = F.round('accent_band', { from: [0, h - SINK, 0], axis: 'y', r, len: t + SINK, kind: ch.accent === 'glow' ? 'light' : 'control', tier: 'medium', sides: Math.max(16, F.L.sides) });
  if (ch.accent === 'glow') glowStrength(F, n, 2.4);
  return h + t;
}
function sculpture(F, ch, X) {
  const { H, ws } = X, k = lw(F);
  const yT = plinth(F, ch, X, ws * 0.8 * lw(F), X.plinthH * (F.language === 'sleek' ? 0.7 : F.language === 'industrial' ? 1.3 : 1)), hs = H - yT, pw = 0.42 * ws * 0.8 * lw(F); // the piece stands within the accent disc
  if (ch.motif === 'ring') {
    // two upright rings side by side (front one larger): a gate-like abstract
    const t = clamp(0.05 * hs, 0.04, 0.09) * k, d = clamp(0.06 * hs, 0.05, 0.12);
    for (const [i, R0, z] of [[1, 0.46 * hs, 0.22 * pw], [2, 0.32 * hs, -0.3 * pw]]) {
      const R = R0 - t / 2, cy = yT + R + t / 2 - SINK;
      const pts = Array.from({ length: 24 }, (_, j) => { const a = (2 * Math.PI * j) / 24; return [R4(R * Math.sin(a)), R4(cy - R * Math.cos(a)), R4(z)]; });
      F.sweep(`ring_${i}`, { path: pts, closed: true, w: d, h: t, side: [0, 0, 1], fr: 0.01, kind: i === 1 ? 'shell' : 'frame', tier: 'large' });
    }
  } else if (ch.motif === 'ribbon') {
    // a ribbon rising in an S and curling over: wide across x, thin in its bending plane (it bends like a strip)
    const h = clamp(0.035 * hs, 0.03, 0.06) * k, w = Math.min(0.85 * pw, 0.3 * hs);
    bar(F, 'ribbon', { capStart: 'flat', path: [[0, yT - SINK, 0], [0, yT + 0.2 * hs, 0], [0, yT + 0.45 * hs, 0.32 * ws], [0, yT + 0.72 * hs, -0.25 * ws], [0, yT + 0.98 * hs, 0.3 * ws]], w, h, fr: 0.3 * hs, kind: 'shell', tier: 'large' });
  } else {
    // a stack of three tilted blocks, each turned on the one below and a little smaller
    let y = yT - SINK, s = 1.5 * pw;
    for (let i = 0; i < 3; i++) {
      const h = (hs / 3) * (i === 2 ? 1.1 : 0.9), yaw = [12, -28, 20][i] * (F.language === 'sleek' ? 1.6 : 1);
      const pts = F.language === 'rounded' || F.language === 'sleek'
        ? [[-s / 2, -s / 2], [s / 2, -s / 2], [s / 2, s / 2], [-s / 2, s / 2]].map(([u, v]) => [R4(u), R4(v), { r: R4(0.3 * s) }])
        : chamferRect(s, 0.7 * s, F.language === 'angular' ? 0.3 : 0.06, Math.max(0.002, 0.02 * s));
      F.part({ type: 'shape', name: `block_${i + 1}`, plane: 'xz', points: pts, d: h, at: [0, y, 0], rotate: [0, yaw, 0] }, { kind: i === 1 ? 'frame' : 'shell', tier: 'large', thin: Math.min(h, 0.7 * s) });
      y += h - SINK; s *= 0.68;
    }
  }
}
function mast(F, ch, X, flag) {
  const { H } = X, k = lw(F), p = clamp(0.028 * H, 0.08, 0.16) * k;
  footing(F, 'base', { w: 3.4 * p, h: 0.05, kind: 'lower' });
  const finH = clamp(0.03 * H, 0.1, 0.18);
  if (flag) {
    const top = H - finH;
    post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: top - 0.05 + 2 * SINK, w: p, kind: 'frame' });
    hood(F, 'finial', { at: [0, top + SINK, 0], w: 1.6 * p, h: finH, top: 0.3, kind: 'control' });
    // the flag on the pole's +x side, hanging from just under the finial (its back edge seated on the pole)
    const fw = clamp(0.32 * H, 1, 2) * (F.language === 'sleek' ? 1.15 : 1), fh = 0.62 * fw, t = 0.018, x0 = halfX(F, p) - SINK, y0 = top - 0.04 - fh;
    if (ch.motif === 'ribbon') { // a swallowtail
      const pts = [[0, 0], [fw, 0], [0.72 * fw, 0.5 * fh], [fw, fh], [0, fh]].map(([x, y]) => [R4(x), R4(y), { r: 0.01 }]);
      F.part({ type: 'shape', name: 'flag', plane: 'xy', points: pts, d: t, at: [x0, y0, 0] }, { kind: 'shell', tier: 'large', thin: t });
    } else {
      F.block('flag', { w: fw, h: fh, d: t, at: [x0 + fw / 2, y0, 0], kind: 'shell', tier: 'large' });
      if (ch.motif === 'stack') for (const s of [-1, 1]) F.plate(`stripe_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [x0 + 0.55 * fw, y0 + 0.5 * fh, s * t / 2], size: [0.8 * fw, 0.1 * fh], t: 0.004, kind: 'control', tier: 'medium' });
    }
    return;
  }
  // banner mast: an arm across the top (both ways for two banners), banners hanging under it
  const bt = clamp(0.8 * p, 0.06, 0.12), top = H - bt, reach = clamp(0.2 * H, 0.8, 1.4) * (F.language === 'sleek' ? 1.1 : 1);
  const bandY = 2.4, bandH = ch.motif === 'stack' ? 0.22 : 0;
  if (bandH) {
    post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: bandY - 0.05 + SINK, w: p, top: 0.95, kind: 'frame' });
    post(F, 'band', { base: [0, bandY, 0], h: bandH, w: 1.25 * p, kind: 'control', tier: 'medium' });
    post(F, 'pole_upper', { base: [0, bandY + bandH, 0], h: top - bandY - bandH + SINK, w: 0.95 * p, top: 0.85, kind: 'frame' });
  } else post(F, 'pole', { base: [0, 0.05 - SINK, 0], h: top - 0.05 + SINK, w: p, top: 0.8, kind: 'frame' });
  const two = ch.motif === 'ring', zs = two ? [-1, 1] : [1];
  const end = reach + 0.08, back = two ? -end : -0.5 * p;
  bar(F, 'arm', { path: [[0, top + bt / 2, back], [0, top + bt / 2, end]], w: bt, h: bt, kind: 'frame' });
  const bw = reach - 0.5 * p - 0.08, bh = clamp(0.42 * H, 1.4, 3), t = 0.02;
  for (const s of zs) {
    const zc = s * (0.5 * p + 0.06 + bw / 2), n = `banner${two ? (s < 0 ? '_b' : '_f') : ''}`;
    F.block(n, { w: t, h: bh, d: bw, at: [0, top + SINK - bh, zc], kind: 'shell', tier: 'large' });
    if (ch.motif === 'ribbon') F.block(`${n}_weight`, { w: 0.04, h: 0.03, d: bw, at: [0, top + SINK - bh - 0.03 + SINK, zc], kind: 'frame', tier: 'small' });
    for (const sx of [-1, 1]) F.plate(`${n}_mark_${sx < 0 ? 'l' : 'r'}`, { face: sx < 0 ? 'left' : 'right', c: [sx * t / 2, top - 0.3 * bh, zc], size: [0.6 * bw, 0.05 * bh], t: 0.004, kind: 'control', tier: 'small' });
  }
}
function dataPillar(F, ch, X) {
  const { H } = X, k = lw(F), w = clamp(0.2 * H, 0.38, 0.6) * k, d = 0.62 * w;
  const baseH = clamp(0.05 * H, 0.08, 0.14);
  slab(F, 'base', { w: 1.3 * w, d: 1.3 * d, h: baseH, kind: 'lower' });
  const capH = clamp(0.05 * H, 0.08, 0.14), bandH = 0.06, top = H - capH;
  const bands = ch.motif === 'stack' ? [0.42, 0.7] : [0.78];
  let y = baseH - SINK, i = 0;
  const cuts = [...bands.map((f) => baseH + f * (top - baseH)), top];
  for (const c of cuts) {
    const last = c === top, y1 = last ? top + SINK : c;
    slab(F, i ? `body_${i + 1}` : 'body', { at: [0, y, 0], w, d, h: y1 - y, kind: i % 2 ? 'frame' : 'shell' });
    if (!last) { glowStrength(F, slab(F, `glow_${i + 1}`, { at: [0, c, 0], w: w - 0.03, d: d - 0.03, h: bandH, kind: 'light', tier: 'medium' }), 2.6); y = c + bandH; }
    i++;
  }
  slab(F, 'cap', { at: [0, top, 0], w: 1.06 * w, d: 1.06 * d, h: capH, kind: 'frame', tier: 'medium' });
  slab(F, 'crest', { at: [0, H - SINK, 0], w: 0.5 * w, d: 0.5 * d, h: 0.6 * capH, kind: 'control', tier: 'small' });
  // the display on the flat front: a round clock face (ring), a tall data strip (ribbon) or a wide screen (stack)
  const fh = flatHalf(F, w, d), yc = clamp(1.55, baseH + 0.4, cuts[0] - 0.2);
  if (ch.motif === 'ring') {
    const r = Math.min(0.85 * fh, 0.22);
    F.round('dial_bezel', { from: [0, yc, d / 2 - SINK], axis: 'z', r, len: 0.02 + SINK, kind: 'trim', tier: 'medium', sides: 24 });
    glowStrength(F, F.round('dial', { from: [0, yc, d / 2 + 0.02], axis: 'z', r: 0.82 * r, len: 0.006, kind: 'light', tier: 'small', sides: 24 }), 2.2);
  } else {
    const a = 1.7 * fh, b = ch.motif === 'ribbon' ? Math.min(0.9, cuts[0] - baseH - 0.4) : 0.32;
    F.pod('screen', { face: 'front', c: [0, ch.motif === 'ribbon' ? baseH + 0.2 + b / 2 : yc, d / 2], size: [ch.motif === 'ribbon' ? 0.6 * a : a, b], t: 0.012, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2.2);
  }
  F.part({ type: 'light', name: 'pillar_glow', kind: 'point', at: [0, yc, d / 2 + 0.3], color: LIGHT, intensity: 0.4, range: 4 }, { kind: 'light', tier: 'small' });
}
const decor = {
  id: 'decor',
  dress: 'decor',
  version: 1,
  about: 'plaza decor: an abstract sculpture on a plinth, a banner mast, a flag, a clock / data pillar with light bands',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the piece', options: { sculpture: 'abstract sculpture on a plinth (1.6-3.5 m)', banner_mast: 'mast with hanging banners (3.5-7 m)', flag: 'flag pole (3-6 m)', data_pillar: 'clock / data pillar with light bands (1.8-3.2 m)' } },
    motif: { decide: 'free', about: 'the form: sculpture rings | ribbon | tilted stack; banners two | one weighted | one with a pole band; flag plain | swallowtail | striped; pillar dial | data strip | two bands and a screen', options: { ring: 'rings / two banners / plain flag / round dial', ribbon: 'ribbon / weighted banner / swallowtail / data strip', stack: 'tilted stack / banner and band / striped flag / two bands and a screen' } },
    base: { decide: 'free', about: 'the plinth (sculpture)', options: { block: 'a block in the language', drum: 'a turned drum', stepped: 'two steps' } },
    accent: { decide: 'free', about: 'between plinth and piece (sculpture)', options: { glow: 'a light ring', band: 'an accent band', none: 'nothing' } },
  },
  params: {
    height: { min: 1.6, max: 7, unit: 'm', about: 'overall height' },
    width: { min: 0.28, max: 0.5, unit: 'x height', about: 'plinth / footprint width' },
  },
  constraints: typeRange(DECOR_H),
  example: { language: 'sleek', type: 'sculpture', motif: 'ribbon', base: 'drum', accent: 'glow', height: 2.4 },
  layout: decorLayout,
  build(F, P, ch, X) {
    if (ch.type === 'sculpture') sculpture(F, ch, X);
    else if (ch.type === 'banner_mast') mast(F, ch, X, false);
    else if (ch.type === 'flag') mast(F, ch, X, true);
    else dataPillar(F, ch, X);
  },
};

// ================================================================ pad_kit
const LP = { angular: { h: 1, w: 1 }, rounded: { h: 0.82, w: 1.18 }, industrial: { h: 1.18, w: 1.3 }, sleek: { h: 0.68, w: 0.85 } };
const PAD_S = { pad_light: [0.24, 0.5], marking: [2, 6], crate: [0.6, 2.2], cart: [1, 2], chocks: [0.25, 0.5], pad_barrier: [1.2, 2.5] };
function padLayout(P, ch) {
  const S = P.size, W = clamp(P.width * S, 0.2, 2.4);
  const half = Math.max(S, W) / 2;
  return { S, W, Hr: P.height, anchors: {}, boxes: {}, normals: {}, com: [0, 0.3 * S, 0], support: { min: [-half, -half], max: [half, half] } };
}
function padBuild(F, P, ch, X) {
  const { S, W } = X, k = lw(F), pat = ch.pattern, lp = LP[F.language] || LP.angular;
  if (ch.type === 'pad_light') {
    // a flush edge light: a ring in the deck with a lens (dome, square, raised)
    const D = S * k, h = clamp(0.25 * S, 0.06, 0.1) * lp.h;
    footing(F, 'ring', { w: D, h: 0.45 * h, kind: 'lower' });
    let lens;
    if (pat === 'ribbed') lens = F.dome('lens', { at: [0, 0.45 * h - SINK, 0], r: 0.2 * D, h: 0.55 * h + SINK, kind: 'light', tier: 'medium' });
    else if (pat === 'panelled') lens = post(F, 'lens', { base: [0, 0.45 * h - SINK, 0], h: 0.3 * h + SINK, w: 0.3 * D, kind: 'light', tier: 'medium', section: 'square' });
    else lens = F.round('lens', { from: [0, 0.45 * h - SINK, 0], axis: 'y', r: 0.19 * D, r_top: 0.16 * D, len: h, kind: 'light', tier: 'medium' });
    glowStrength(F, lens, 3);
    for (const [i, a] of [90, 210, 330].entries()) F.round(`stud_${i + 1}`, { from: [R4(0.255 * D * Math.cos((a * Math.PI) / 180)), 0.45 * h - SINK, R4(0.255 * D * Math.sin((a * Math.PI) / 180))], axis: 'y', r: 0.035 * D, len: 0.004 + SINK, kind: 'control', tier: 'small', sides: 12 });
    F.part({ type: 'light', name: 'edge_glow', kind: 'point', at: [0, h + 0.05, 0], color: '#ffd9a0', intensity: 0.5, range: 3 }, { kind: 'light', tier: 'small' });
    return;
  }
  if (ch.type === 'marking') {
    // a marking set on a dark mat: chevrons (ribbed), dashes (panelled) or corner brackets (banded)
    const L = S, Wm = clamp(0.25 * S, 0.5, 1.4) * k * lp.w, mt = 0.012, t = 0.004;
    if (F.language === 'industrial') F.block('mat', { w: Wm, h: mt, d: L, at: [0, 0, 0], kind: 'recess', tier: 'large' });
    else F.part({ type: 'shape', name: 'mat', plane: 'xz', points: F.language === 'angular' ? chamferRect(Wm, L, 0.1, 0.004) : [[-Wm / 2, -L / 2], [Wm / 2, -L / 2], [Wm / 2, L / 2], [-Wm / 2, L / 2]].map(([x, z]) => [R4(x), R4(z), { r: R4((F.language === 'sleek' ? 0.2 : 0.1) * Wm) }]), d: mt, at: [0, 0, 0] }, { kind: 'recess', tier: 'large', thin: mt });
    const shape = (n, pts) => F.part({ type: 'shape', name: n, plane: 'xz', points: pts.map(([x, z]) => [R4(x), R4(z), { r: 0.004 }]), d: t, at: [0, mt, 0] }, { kind: 'hazard', tier: 'medium', thin: t });
    for (const s of [-1, 1]) F.block(`tick_${s < 0 ? 'l' : 'r'}`, { w: 0.04 * Wm, h: t, d: 0.3 * L, at: [s * 0.455 * Wm, mt, 0], kind: 'control', tier: 'small' });
    if (pat === 'ribbed') {
      const n = Math.max(2, Math.round(L / 1.1)), step = L / n, a = 0.18 * Wm;
      for (let i = 0; i < n; i++) { const z = -L / 2 + step * (i + 0.5), x = 0.38 * Wm; shape(`chevron_${i + 1}`, [[-x, z - 0.25 * step], [0, z + 0.15 * step], [x, z - 0.25 * step], [x, z - 0.25 * step + a], [0, z + 0.15 * step + a], [-x, z - 0.25 * step + a]]); }
    } else if (pat === 'panelled') {
      const n = Math.max(3, Math.round(L / 0.8)), step = L / n;
      for (let i = 0; i < n; i++) F.block(`dash_${i + 1}`, { w: 0.18 * Wm, h: t, d: 0.55 * step, at: [0, mt, -L / 2 + step * (i + 0.5)], kind: 'hazard', tier: 'medium' });
    } else {
      const x = Wm / 2 - 0.03 - 0.04 * Wm, z = L / 2 - 0.03 - 0.04 * Wm, a = Math.min(0.4 * Wm, 0.5, x - 0.08 * Wm), b = Math.min(0.08, 0.2 * Wm);
      for (const [sx, sz, n] of [[-1, -1, 'bl'], [1, -1, 'br'], [-1, 1, 'fl'], [1, 1, 'fr']]) shape(`corner_${n}`, [[sx * x, sz * z], [sx * (x - a), sz * z], [sx * (x - a), sz * (z - b)], [sx * (x - b), sz * (z - b)], [sx * (x - b), sz * (z - a)], [sx * x, sz * (z - a)]][sx * sz > 0 ? 'slice' : 'reverse']());
      F.block('centre_bar', { w: 0.1 * Wm, h: t, d: 0.6 * L, at: [0, mt, 0], kind: 'hazard', tier: 'medium' });
    }
    return;
  }
  if (ch.type === 'crate') {
    const L = S, Wd = Math.min(W, 1.2 * L) * k * lp.w, H = clamp(X.Hr * L, 0.4, 1.4) * lp.h;
    const m = clamp(0.08 * Math.min(Wd, H), 0.03, 0.08), dp = Math.max(0.006, 2 * F.proud);
    const ins = pat === 'panelled' ? ['front', 'back'].map((face) => ({ face, rect: [m, m, Wd - 2 * m, H - 2 * m], depth: dp })).concat(['left', 'right'].map((face) => ({ face, rect: [m, m, L - 2 * m, H - 2 * m], depth: dp }))) : [];
    F.block('body', { w: Wd, h: H, d: L, at: [0, 0, 0], kind: 'shell', tier: 'large', insets: ins });
    if (pat === 'banded') for (const z of [-0.3 * L, 0.3 * L]) for (const s of [-1, 1]) F.plate(`strap_${z < 0 ? 'b' : 'f'}_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', c: [s * Wd / 2, H / 2, z], size: [0.08 * L, H], t: 0.006, kind: 'frame', tier: 'medium' });
    if (pat === 'ribbed') for (const s of [-1, 1]) F.ribs(`rib_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', x: s * Wd / 2, y: 0.15 * H, z0: -0.4 * L, z1: 0.4 * L, h: 0.7 * H, count: 6, t: 0.01, kind: 'frame' });
    slab(F, 'lid', { at: [0, H - SINK, 0], w: Wd - 2 * m, d: L - 2 * m, h: F.language === 'sleek' ? 0.08 : F.language === 'rounded' ? 0.06 : 0.03, round: false, kind: 'frame', tier: 'medium' });
    F.plate('label', { face: 'front', c: [0, 0.62 * H, L / 2 + (pat === 'panelled' ? -dp : 0)], size: [0.4 * Wd, 0.14 * H], t: 0.004, kind: 'hazard', tier: 'small', claim: pat !== 'panelled' });
    for (const s of [-1, 1]) F.plate(`latch_${s < 0 ? 'l' : 'r'}`, { face: 'front', c: [s * 0.36 * Wd, 0.85 * H, L / 2 + (pat === 'panelled' ? -dp : 0)], size: [0.07, 0.08], t: 0.014, kind: 'control', tier: 'small', claim: pat !== 'panelled' });
    return;
  }
  if (ch.type === 'cart') {
    // a service cart: chassis on four wheels, a tank (ribbed), a tool box (panelled) or a flat bed with rails (banded)
    const L = S, Wd = clamp(0.5 * S, 0.6, 1) * k, r = clamp(0.12 * L, 0.1, 0.18) * lp.w, y0 = 0.8 * r, chH = clamp(0.15 * L, 0.14, 0.24) * lp.h, top = y0 + chH;
    F.block('chassis', { w: Wd, h: chH, d: L, at: [0, y0, 0], kind: 'frame', tier: 'large' });
    for (const [sx, sz, n] of [[-1, -1, 'bl'], [1, -1, 'br'], [-1, 1, 'fl'], [1, 1, 'fr']]) F.round(`wheel_${n}`, { from: [sx * (Wd / 2 - SINK), r, sz * 0.32 * L], axis: sx < 0 ? '-x' : 'x', r, len: 0.08, kind: 'recess', tier: 'medium', sides: Math.max(16, F.L.sides) });
    if (pat === 'ribbed') {
      F.oval('tank', { at: [0, top - SINK, -0.08 * L], w: 0.84 * Wd, d: 0.66 * L, h: clamp(0.4 * L, 0.45, 0.75), r: 0.48, kind: 'shell', tier: 'large' });
      F.plate('tank_band', { face: 'top', c: [0, top - SINK + clamp(0.4 * L, 0.45, 0.75), -0.08 * L], size: [0.3 * Wd, 0.3 * L], t: 0.008, kind: 'hazard', tier: 'small', claim: false });
    } else if (pat === 'panelled') {
      const bh = clamp(0.35 * L, 0.4, 0.6), m = 0.04;
      F.block('toolbox', { w: 0.9 * Wd, h: bh, d: 0.6 * L, at: [0, top - SINK, -0.12 * L], kind: 'shell', tier: 'large', insets: [{ face: 'front', rect: [m, m, 0.9 * Wd - 2 * m, 0.45 * bh - m], depth: 0.008 }, { face: 'front', rect: [m, 0.55 * bh, 0.9 * Wd - 2 * m, 0.45 * bh - m], depth: 0.008 }] });
    } else for (const s of [-1, 1]) bar(F, `rail_${s < 0 ? 'l' : 'r'}`, { capStart: 'flat', capEnd: 'flat', path: [[s * 0.42 * Wd, top - SINK, -0.4 * L], [s * 0.42 * Wd, top + 0.25, -0.4 * L], [s * 0.42 * Wd, top + 0.25, 0.2 * L], [s * 0.42 * Wd, top - SINK, 0.2 * L]], w: 0.035, h: 0.035, side: [1, 0, 0], fr: 0.06, kind: 'frame' });
    bar(F, 'handle', { capStart: 'flat', path: [[0, top - SINK, 0.45 * L], [0, top + 0.5, 0.5 * L], [0, top + 0.62, 0.62 * L]], w: 0.04, h: 0.04, fr: 0.12, kind: 'control' });
    return;
  }
  if (ch.type === 'chocks') {
    const L = S, h = 0.45 * L, w = clamp(0.6 * L, 0.15, 0.3) * k;
    // the side profile in the language: a straight wedge (angular), a soft hump (rounded), a stepped wedge
    // (industrial), a long low blade (sleek)
    const PR = {
      angular: [[-L / 2, 0], [L / 2, 0], [-L / 2 + 0.3 * L, h], [-L / 2, h]],
      rounded: [[-L / 2, 0], [L / 2, 0], [0.25 * L, 0.35 * h], [0, 0.78 * h], [-0.25 * L, h], [-L / 2, h]],
      industrial: [[-L / 2, 0], [L / 2, 0], [0.1 * L, 0.55 * h], [-0.1 * L, 0.55 * h], [-0.1 * L, h], [-L / 2, h]],
      sleek: [[-L / 2, 0], [L / 2, 0], [-0.2 * L, 0.8 * h], [-L / 2, 0.8 * h]],
    };
    const rr = F.language === 'rounded' ? 0.03 : F.language === 'sleek' ? 0.015 : 0.006;
    const prof = (PR[F.language] || PR.angular).map(([z, y]) => [R4(z), R4(y), { r: rr }]);
    const xs = pat === 'panelled' ? [-0.4 * L - w / 2, 0.4 * L + w / 2] : [0];
    xs.forEach((x, i) => {
      const n = xs.length > 1 ? `chock_${i + 1}` : 'chock';
      F.part({ type: 'shape', name: n, plane: 'zy', points: prof, d: w, at: [x, 0, 0] }, { kind: 'shell', tier: 'large', thin: w });
      if (pat === 'panelled') F.plate(`${n}_tag`, { face: 'back', c: [x, 0.36 * h, -L / 2], size: [0.45 * w, 0.2 * h], t: 0.004, kind: 'control', tier: 'small' });
      if (pat === 'banded') F.plate(`${n}_stripe`, { face: 'back', c: [x, 0.5 * h, -L / 2], size: [0.8 * w, 0.3 * h], t: 0.004, kind: 'hazard', tier: 'small' });
    });
    const zc = -L / 2 + 0.12 * L;
    const ht = F.language === 'sleek' ? 0.8 * h : h;
    if (pat === 'panelled') bar(F, 'handle', { capStart: 'flat', capEnd: 'flat', path: [[xs[0], ht - SINK, zc], [xs[0], ht + 0.12, zc], [xs[1], ht + 0.12, zc], [xs[1], ht - SINK, zc]], w: 0.022, h: 0.022, side: [0, 0, 1], fr: 0.05, kind: 'frame' });
    else F.plate('grip', { face: 'top', c: [0, F.language === 'sleek' ? 0.8 * h : h, -L / 2 + 0.15 * L], size: [0.5 * w, 0.12 * L], t: 0.008, kind: 'control', tier: 'small' });
    return;
  }
  // pad_barrier: a jersey barrier (banded), a solid panel on feet (ribbed), a frame with rails (panelled)
  const L = S, H = clamp(X.Hr * 1.3, 0.8, 1.15);
  if (pat === 'banded') {
    const d = 0.55 * k * lp.w, prof = [[-d / 2, 0], [d / 2, 0], [0.22 * d, 0.25 * H], [0.16 * d, H], [-0.16 * d, H], [-0.22 * d, 0.25 * H]].map(([z, y]) => [R4(z), R4(y), { r: 0.01 }]);
    F.part({ type: 'shape', name: 'barrier', plane: 'zy', points: prof, d: L, at: [0, 0, 0] }, { kind: 'shell', tier: 'large', thin: 0.3 * d });
    glowStrength(F, F.block('top_glow', { w: 0.6 * L, h: 0.02, d: 0.2 * d, at: [0, H - SINK, 0], kind: 'light', tier: 'small' }), 2.6);
    for (const s of [-1, 1]) F.block(`end_${s < 0 ? 'l' : 'r'}`, { w: 0.12 * L, h: 0.02, d: 0.26 * d, at: [s * 0.4 * L, H - SINK, 0], kind: 'control', tier: 'small' });
    return;
  }
  const fh = 0.08, t = 0.06 * k * lp.w;
  for (const s of [-1, 1]) F.block(`foot_${s < 0 ? 'l' : 'r'}`, { w: 0.12, h: fh, d: 0.5, at: [s * 0.38 * L, 0, 0], kind: 'recess', tier: 'medium' });
  if (pat === 'ribbed') {
    F.block('panel', { w: L, h: H - fh, d: t, at: [0, fh - SINK, 0], kind: 'shell', tier: 'large' });
    for (const [i, f] of [[1, 0.3], [2, 0.62]]) for (const s of [-1, 1]) F.plate(`hazard_${i}_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, fh + f * (H - fh), s * t / 2], size: [0.92 * L, 0.12 * (H - fh)], t: 0.004, kind: 'hazard', tier: 'medium' });
    glowStrength(F, F.block('top_glow', { w: 0.9 * L, h: 0.025, d: 0.6 * t, at: [0, H - SINK, 0], kind: 'light', tier: 'small' }), 2.6);
  } else {
    const p = 0.06 * k;
    for (const s of [-1, 1]) post(F, `post_${s < 0 ? 'l' : 'r'}`, { base: [s * 0.38 * L, fh - SINK, 0], h: H - fh + SINK, w: p, kind: 'frame' });
    for (const [i, f] of [[1, 0.45], [2, 0.92]]) F.block(`rail_${i}`, { w: 0.76 * L - 2 * halfX(F, p) + 2 * SINK, h: 0.08, d: 0.6 * p, at: [0, fh + f * (H - fh) - 0.08, 0], kind: i === 2 ? 'hazard' : 'shell', tier: 'medium' });
    for (const s of [-1, 1]) F.plate(`tag_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, fh + 0.45 * (H - fh) - 0.04, s * 0.3 * p], size: [0.16 * L, 0.06], t: 0.004, kind: 'control', tier: 'small' });
    for (const s of [-1, 1]) glowStrength(F, F.dome(`beacon_${s < 0 ? 'l' : 'r'}`, { at: [s * 0.38 * L, H - SINK, 0], r: 0.6 * p, h: 0.06, kind: 'light', tier: 'small' }), 2.8);
  }
}
const padKit = {
  id: 'pad_kit',
  dress: 'landing',
  version: 1,
  about: 'landing pad and hangar dressing: pad edge light, pad marking set, cargo crate, service cart, wheel chocks, portable pad barrier',
  class: 'prop',
  drive: 'size',
  slots: {
    type: { decide: 'required', about: 'the piece', options: { pad_light: 'flush pad edge light (0.24-0.5 m)', marking: 'pad marking set on a mat (2-6 m long)', crate: 'cargo crate (0.6-2.2 m)', cart: 'fuel / service cart (1-2 m)', chocks: 'wheel chocks (0.25-0.5 m)', pad_barrier: 'portable pad barrier (1.2-2.5 m)' } },
    pattern: { decide: 'free', about: 'the variant: light dome | square | raised; marking chevrons | dashes | corners; crate ribs | panels | straps; cart tank | tool box | bed rails; chocks single | pair with handle | striped; barrier panel | rails | jersey', options: { ribbed: 'first variant', panelled: 'second variant', banded: 'third variant' } },
  },
  params: {
    size: { min: 0.24, max: 6, unit: 'm', about: 'the main size (length or diameter)' },
    width: { min: 0.5, max: 1, unit: 'x size', about: 'width (crate)' },
    height: { min: 0.5, max: 0.9, unit: 'ratio', about: 'height share (crate, barrier)' },
  },
  constraints: typeRange(PAD_S, 'size'),
  example: { language: 'industrial', type: 'crate', pattern: 'banded', size: 1.2 },
  layout: padLayout,
  build: padBuild,
};

// ================================================================ hologram
const HOLO_H = { panel: [1.6, 2.6], ad_column: [2.2, 3.2], projector: [0.8, 2], ticker: [2.4, 3.2], waypoint: [1.2, 2.6] };
function holoLayout(P, ch) {
  const H = P.height, W = P.width;
  return { H, S: H, W, anchors: {}, boxes: {}, normals: {}, com: [0, 0.3 * H, 0], support: { min: [-W / 2, -W / 2], max: [W / 2, W / 2] } };
}
function emitter(F, ch, w, h, name = 'emitter') {
  if (ch.emitter === 'disc') return slab(F, name, { w, d: w, h, round: true, kind: 'lower', tier: 'large' });
  if (ch.emitter === 'ring') return footing(F, name, { w, h, kind: 'lower', tier: 'large' });
  return slab(F, name, { w, d: 0.7 * w, h, kind: 'lower', tier: 'large' });
}
function holoBuild(F, P, ch, X) {
  const { H, W } = X, k = lw(F), content = ch.content, seed = Math.round(1000 * (P.width % 0.1)) + 3;
  const light = (y) => F.part({ type: 'light', name: 'holo_glow', kind: 'point', at: [0, y, 0.3], color: LIGHT, intensity: 0.5, range: 5 }, { kind: 'light', tier: 'small' });
  if (ch.type === 'panel') {
    const bh = clamp(0.075 * H, 0.13, 0.2), pw = W * (F.language === 'sleek' ? 1.15 : 1), ph = clamp(0.32 * H, 0.45, 0.9), y1 = H - ph;
    emitter(F, ch, 0.62 * pw * Math.max(k, 0.9), bh);
    F.round('collar', { from: [0, bh - SINK, 0], axis: 'y', r: 0.2 * 0.62 * pw * Math.max(k, 0.9), len: 0.012 + SINK, kind: 'control', tier: 'small', sides: 20 });
    const rh = 0.035, yr = y1 - rh, beam = clamp(0.012 * k, 0.01, 0.018);
    glowStrength(F, F.round('beam', { from: [0, bh + 0.012 - SINK, 0], axis: 'y', r: beam, len: yr - bh - 0.012 + 2 * SINK, kind: 'light', tier: 'small', sides: 12 }), 2.4);
    glowStrength(F, F.block('rail', { w: 0.9 * pw, h: rh, d: 0.04, at: [0, yr, 0], kind: 'light', tier: 'small' }), 2.4);
    holoMark(F, F.block('screen', { w: pw, h: ph + SINK, d: 0.012, at: [0, y1 - SINK, 0], kind: 'light', tier: 'medium' }), { content, seed, scroll: content === 'bars' ? 0.2 : 0 });
    light(y1 + ph / 2);
    return;
  }
  if (ch.type === 'ad_column') {
    const D = clamp(W, 0.6, 1.4) * k, bh = clamp(0.08 * H, 0.15, 0.25), capH = clamp(0.06 * H, 0.1, 0.18), ch0 = H - bh - capH;
    emitter(F, { emitter: ch.emitter === 'block' ? 'disc' : ch.emitter }, 1.18 * D, bh);
    holoMark(F, F.round('column', { from: [0, bh - SINK, 0], axis: 'y', r: D / 2, len: ch0 + 2 * SINK, kind: 'light', tier: 'large', sides: 24 }), { content, seed, scroll: 0.25 });
    hood(F, 'crown', { at: [0, H - capH, 0], w: 1.12 * D, h: capH, top: 0.7, kind: 'shell' });
    F.round('crown_stud', { from: [0, H - SINK, 0], axis: 'y', r: 0.2 * D, len: 0.05 + SINK, kind: 'control', tier: 'small', sides: 20 });
    light(H / 2);
    return;
  }
  if (ch.type === 'projector') {
    const bw = clamp(0.6 * W, 0.45, 0.85) * k, ct = 0.012, bh0 = clamp(0.24 * H, 0.2, 0.42), bh = bh0 + ct, lr = 0.16 * bw, lh = 0.03;
    emitter(F, ch, bw, bh0);
    F.round('collar', { from: [0, bh0 - SINK, 0], axis: 'y', r: 0.21 * bw, len: ct + SINK, kind: 'control', tier: 'small', sides: 20 });
    glowStrength(F, F.round('lens', { from: [0, bh - SINK, 0], axis: 'y', r: lr, len: lh + SINK, kind: 'light', tier: 'small', sides: 20 }), 3);
    const cr = clamp(0.4 * W, 0.25, 0.5), clen = H - bh - lh - 0.012;
    holoMark(F, F.round('cone', { from: [0, bh + lh, 0], axis: 'y', r: 0.8 * lr, r_top: cr, len: clen, kind: 'light', tier: 'large', sides: 24 }), { content: content === 'glyphs' ? 'rings' : content, seed, scroll: 0.15 });
    light(bh + clen / 2);
    return;
  }
  if (ch.type === 'ticker') {
    const p = clamp(0.1 * H, 0.14, 0.24) * k, tr = clamp(0.5 * W, 0.3, 0.7), th = 0.3, yt = clamp(H - 0.6, 1.2, 2.4);
    emitter(F, ch, 2.4 * p, 0.06);
    post(F, 'post', { base: [0, 0.06 - SINK, 0], h: yt - 0.05 - 0.06 + SINK, w: p, kind: 'frame' });
    hood(F, 'ticker_base', { at: [0, yt - 0.05, 0], w: 2 * tr + 0.04, h: 0.05, top: 0.4, kind: 'shell', up: true });
    holoMark(F, F.round('ticker', { from: [0, yt - SINK, 0], axis: 'y', r: tr, len: th + 2 * SINK, kind: 'light', tier: 'medium', sides: 24 }), { content: 'ticker', seed, scroll: 0.6 });
    F.part({ type: 'shape', name: 'ticker_top', plane: 'xz', points: chamferRect(2 * tr + 0.04, 2 * tr + 0.04, 0.29, 0.02), d: 0.04, at: [0, yt + th, 0] }, { kind: 'shell', tier: 'medium', thin: 0.04 });
    post(F, 'post_upper', { base: [0, yt + th + 0.04 - SINK, 0], h: H - (yt + th + 0.04) + SINK, w: 0.8 * p, top: 0.8, kind: 'control', tier: 'small' });
    light(yt + th / 2);
    return;
  }
  // waypoint: a ground emitter, a light beam and a floating diamond marker turning to face the viewer
  const ew = clamp(0.6 * W, 0.35, 0.8) * k, eh = 0.08, mh = clamp(0.3 * H, 0.4, 0.8), mw = 0.62 * mh, y1 = H - mh;
  emitter(F, { emitter: ch.emitter === 'block' ? 'ring' : ch.emitter }, ew, eh);
  F.round('collar', { from: [0, eh - SINK, 0], axis: 'y', r: 0.12 * ew, len: 0.012 + SINK, kind: 'control', tier: 'small', sides: 20 });
  glowStrength(F, F.round('beam', { from: [0, eh + 0.012 - SINK, 0], axis: 'y', r: 0.018, len: y1 - eh - 0.012 + 2 * SINK, kind: 'light', tier: 'small', sides: 12 }), 2.4);
  const pts = [[-0.04, 0], [0.04, 0], [mw / 2, 0.45 * mh], [0.04, mh], [-0.04, mh], [-mw / 2, 0.45 * mh]].map(([x, y]) => [R4(x), R4(y), { r: 0.006 }]);
  holoMark(F, F.part({ type: 'shape', name: 'marker', plane: 'xy', points: pts, d: 0.014, at: [0, y1, 0] }, { kind: 'light', tier: 'medium', thin: 0.014 }), { content: 'arrow', seed, billboard: true });
  light(y1 + mh / 2);
}
const hologram = {
  id: 'hologram',
  dress: 'hologram',
  version: 1,
  about: 'hologram and screen: a floating panel on an emitter, a cylinder ad column, a projector with a light cone, a ticker ring on a post, a waypoint marker (see-through animated content via @rusticstack/agent-art-three/holo)',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the hologram', options: { panel: 'floating panel on an emitter (1.6-2.6 m)', ad_column: 'cylinder ad column (2.2-3.2 m)', projector: 'projector base and light cone (0.8-2 m)', ticker: 'ticker ring on a post (2.4-3.2 m)', waypoint: 'waypoint marker on a light beam (1.2-2.6 m)' } },
    emitter: { decide: 'free', about: 'the emitter base', options: { block: 'a block in the language', disc: 'a turned disc', ring: 'a low flared ring' } },
    content: { decide: 'free', about: 'what the surface shows (panel, column, cone)', options: { glyphs: 'rows of abstract glyphs', bars: 'moving bars', rings: 'rings', map: 'an abstract map' } },
  },
  params: {
    height: { min: 0.8, max: 3.2, unit: 'm', about: 'overall height' },
    width: { min: 0.5, max: 1.4, unit: 'm', about: 'panel / column / cone width' },
  },
  constraints: typeRange(HOLO_H),
  example: { language: 'sleek', type: 'panel', emitter: 'disc', content: 'glyphs', height: 2.1 },
  layout: holoLayout,
  build: holoBuild,
};

export default [decor, padKit, hologram];
