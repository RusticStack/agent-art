// Set dressing (E5): kiosks and stalls. One archetype, "kiosk":
//   info        an information kiosk: a raked console at counter height, a tower with a screen at eye reach
//   vending     a vending unit: a cabinet with a glass window, a key screen and a pick-up well
//   shop_front  a small shop front module: back wall, counter, two pillars, a roof or canopy and a lit header
//   terminal    a ticket / terminal pedestal with a screen head
// Human scale: counters 0.95-1.1 m, screen centres 1.15-1.65 m, head room under a roof at least 2.3 m.
// Frame: metres, y up, the user side toward +z, the floor at y = 0.
import { SINK, clamp, glowStrength, warmGlow, bar, hood } from './common.js';
import { slab, flatW, glyphs, topCap } from './signage.js';

const RANGE = { info: [2, 2.8], vending: [1.9, 2.3], shop_front: [2.6, 3.4], terminal: [1.1, 1.45] };

function layout(P, ch) {
  const H = P.height, a = P.aspect;
  const W = ch.type === 'info' ? 0.8 + 0.5 * a : ch.type === 'vending' ? 0.9 + 0.4 * a : ch.type === 'shop_front' ? 2.4 + 1.6 * a : 0.34 + 0.16 * a;
  const D = ch.type === 'info' ? 0.75 : ch.type === 'vending' ? 0.75 : ch.type === 'shop_front' ? 1.4 + 0.5 * a : 0.3;
  const counter = ch.type === 'info' ? 1.02 : ch.type === 'shop_front' ? 1.0 : ch.type === 'terminal' ? 0.98 : 0;
  const roofH = ch.roof === 'none' ? 0 : ch.roof === 'canopy' ? 0.12 : 0.1;
  const screenY = ch.type === 'info' ? clamp(0.5 * (counter + H - roofH) + 0.05, 1.3, 1.6) : ch.type === 'vending' ? 1.25 : ch.type === 'terminal' ? H - 0.2 : 0;
  const clear = ch.type === 'shop_front' ? H - roofH : Infinity;
  return { H, W, D, counter, roofH, screenY, clear, anchors: {}, boxes: {}, normals: {}, com: [0, 0.45 * H, 0], support: { min: [-W / 2, -D / 2], max: [W / 2, D / 2] } };
}

function roof(F, ch, { y, w, d, z = 0, over = 0.25 }) {
  if (ch.roof === 'canopy') {
    // a canopy swept forward over the user, thicker at the back
    const prof = [[-d / 2, 0], [d / 2 + over, 0], [d / 2 + over, 0.05], [-d / 2, 0.16]].map(([zz, yy]) => [Math.round((zz + z) * 1e4) / 1e4, Math.round(yy * 1e4) / 1e4, { r: 0.008 }]);
    F.part({ type: 'shape', name: 'canopy', plane: 'zy', points: prof, d: w + 0.1, at: [0, y, 0] }, { kind: 'shell', tier: 'large', thin: 0.06 });
    const c = F.plate('canopy_glow', { face: 'bottom', c: [0, y, z + d / 2 + over - 0.08], size: [0.8 * w, 0.06], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small', claim: false });
    if (c) warmGlow(F, c, 2.4);
  } else if (ch.roof === 'flat') {
    if (F.language === 'rounded') slab(F, 'roof', { at: [0, y, z + 0.06], w: w + 0.08, d: d + 0.12, h: 0.14, kind: 'frame', tier: 'large' });
    else topCap(F, 'roof', { at: [0, y, z + 0.06], w: w + 0.08, d: d + 0.12, h: F.language === 'industrial' ? 0.1 : F.language === 'angular' ? 0.26 : 0.18, kind: 'frame' });
  }
}

function build(F, P, ch, X) {
  const { H, W, D } = X;
  if (ch.type === 'info') {
    const Dt = 0.26, zt = -D / 2 + Dt / 2, top = H - X.roofH;
    slab(F, 'plinth', { at: [0, 0, 0], w: W + 0.06, d: D + 0.06, h: 0.06, kind: 'lower', tier: 'medium' });
    slab(F, 'tower', { at: [0, 0.06 - SINK, zt], w: W, d: Dt, h: top - 0.06 + SINK, kind: 'shell' });
    // the console: a raked desk in front of the tower (side profile), touching the tower's front face
    const zb = -D / 2 + Dt, zf = D / 2, k = F.language === 'industrial' ? 0.04 : 0.12;
    F.part({ type: 'shape', name: 'console', plane: 'zy', points: [[zb, 0], [zf - k, 0], [zf, 0.25], [zf, X.counter - 0.2], [zb, X.counter - 0.06]].map(([z, y]) => [Math.round(z * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, { r: F.language === 'rounded' || F.language === 'sleek' ? 0.04 : 0.008 }]), d: 0.86 * W, at: [0, 0.06, 0] }, { kind: 'lower', tier: 'large', thin: 0.3 });
    const fw = flatW(F, W, Dt) - 0.04, sh = Math.min(0.5, 0.6 * fw);
    F.pod('screen', { face: 'front', c: [0, X.screenY, zt + Dt / 2], size: [fw, sh], t: 0.02, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2);
    glyphs(F, 'glyph', { y: Math.min(top - 0.12, X.screenY + sh / 2 + 0.12), z: zt + Dt / 2, w: 0.6 * fw, n: 1, step: 0.07, seed: 3 });
    F.plate('marker', { face: 'front', c: [0.3 * fw, Math.max(X.counter + 0.1, X.screenY - sh / 2 - 0.06), zt + Dt / 2], size: [0.22 * fw, 0.04], t: Math.max(0.003, F.proud), kind: 'control', tier: 'small' });
    if (ch.roof === 'none') topCap(F, 'cap', { at: [0, top, zt], w: W, d: Dt, h: 0.1, kind: 'control' });
    else roof(F, ch, { y: top, w: W, d: Dt, z: zt, over: 0.4 });
    // the tower's silhouette in the language: two side fins (industrial), a beacon dome on top (rounded), a slim lit
    // mast (sleek), a raked crest (angular)
    if (F.language === 'industrial') for (const s of [-1, 1]) F.block(`fin_${s < 0 ? 'l' : 'r'}`, { w: 0.06, h: top - 0.06 + SINK, d: Dt + 0.06, at: [s * (W / 2 + 0.03 - SINK), 0.06 - SINK, zt - 0.03], kind: 'frame', tier: 'medium' });
    else if (F.language === 'rounded') { if (ch.roof !== 'canopy') hood(F, 'beacon', { at: [0, top + (ch.roof === 'none' ? 0.1 : 0.14) - SINK, zt + (ch.roof === 'none' ? 0 : 0.06)], w: 0.32 * Math.min(W, 0.9), h: 0.16, top: 0.5, kind: 'control', tier: 'small' }); }
    else if (F.language === 'sleek') glowStrength(F, F.round('mast', { from: [0, 0.06 - SINK, -D / 2 - 0.025 + SINK], axis: 'y', r: 0.025, len: top + 0.5, kind: 'light', tier: 'small' }), 2.2);
    else F.part({ type: 'shape', name: 'wing', plane: 'zy', points: [[-D / 2, 0.06], [-D / 2 + Dt, 0.06], [-D / 2, top - 0.1]].map(([z, y]) => [Math.round(z * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, { r: 0.006 }]), d: 0.05, at: [W / 2 + 0.025 - SINK, 0, 0] }, { kind: 'frame', tier: 'medium', thin: 0.05 });
  } else if (ch.type === 'vending') {
    const top = H - (ch.roof === 'flat' ? 0.1 : 0), bodyH = ch.roof === 'flat' ? top : top - 0.14;
    slab(F, 'body', { at: [0, 0, 0], w: W, d: D, h: bodyH, kind: 'shell' });
    const fw = flatW(F, W, D), z = D / 2;
    F.pod('window', { face: 'front', c: [-0.12 * fw, 0.66 * bodyH + 0.12, z], size: [0.66 * fw, 0.5 * bodyH - 0.1], t: 0.025, kind: 'frame', panel: 'glass' });
    F.pod('keys', { face: 'front', c: [0.34 * fw, X.screenY, z], size: [0.2 * fw, 0.26], t: 0.02, kind: 'frame', panel: 'light' });
    glowStrength(F, 'keys', 2);
    F.pod('pickup', { face: 'front', c: [-0.12 * fw, 0.32, z], size: [0.5 * fw, 0.2], t: 0.03, kind: 'frame', panel: 'recess' });
    const s = F.plate('side_strip', { face: 'left', c: [-W / 2, 0.5 * bodyH, 0], size: [0.04, 0.8 * bodyH], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small' });
    if (s && F.language === 'industrial') glowStrength(F, s, 2.2); else if (s) F.parts.splice(F.parts.findIndex((q) => q.name === s), 1);
    if (ch.roof === 'flat') slab(F, 'header', { at: [0, top, 0], w: W + 0.06, d: D + 0.06, h: 0.1, kind: 'control', tier: 'medium' });
    else topCap(F, 'crown', { at: [0, top - 0.14, 0], w: W, d: D, h: 0.14, kind: 'frame' });
    if (F.language !== 'industrial') { const c = F.plate('accent', { face: 'front', c: [0.34 * fw, 0.6 * bodyH + 0.3, z], size: [0.2 * fw, 0.05], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small' }); if (c) glowStrength(F, c, 2.4); }
  } else if (ch.type === 'shop_front') {
    // the frame in the language: square pillars and gussets under the header (industrial), round columns carrying an
    // arch (rounded), a column-free front under a cantilevered roof (sleek), chamfered pillars (angular)
    const top = H - X.roofH, wt = 0.22, pw = 0.16, zf = D / 2 - pw / 2, L = F.language, free = L === 'sleek';
    slab(F, 'back_wall', { at: [0, 0, -D / 2 + wt / 2], w: W, d: wt, h: top, kind: 'lower' });
    if (!free) for (const s of [-1, 1]) slab(F, `pillar_${s < 0 ? 'l' : 'r'}`, { at: [s * (W / 2 - pw / 2), 0, zf], w: pw, d: pw, h: top, kind: 'frame', r: L === 'rounded' ? 0.5 : 0.25 });
    // the counter between the pillars (touching their inner faces) or the whole width, its top a trim slab
    const cw = free ? W : W - 2 * pw, cd = 0.5, cz = D / 2 - cd / 2;
    // the counter's side profile in the language: raked (angular), rolled (rounded), square (industrial), swept (sleek)
    const lean = { angular: 0.24, rounded: 0, industrial: 0, sleek: 0.3 }[L], rc = L === 'rounded' ? 0.18 : 0.01, ch0 = X.counter - 0.05;
    const prof = [[cz - cd / 2, 0], [cz + cd / 2 - lean, 0], [cz + cd / 2, ch0, { r: rc }], [cz - cd / 2, ch0]];
    F.part({ type: 'shape', name: 'counter', plane: 'zy', points: prof.map(([a, b, o]) => [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4, o ?? { r: 0.008 }]), d: cw + (free ? 0 : 2 * SINK), at: [0, 0, 0] }, { kind: 'shell', tier: 'large', thin: 0.3 });
    F.block('counter_top', { w: cw + (free ? 0 : 2 * SINK), h: 0.05, d: cd + 0.06, at: [0, X.counter - 0.05, cz + 0.03], kind: 'trim', tier: 'medium' });
    const g = F.plate('counter_glow', { face: 'bottom', c: [0, X.counter - 0.05, cz + cd / 2 + 0.035], size: [0.8 * cw, 0.03], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small', claim: false });
    if (g) warmGlow(F, g, 2.4);
    // with no pillars the counter wraps back to the wall at both ends (side cheeks)
    if (free) for (const s of [-1, 1]) { const z0 = -D / 2 + wt - SINK, z1 = cz - cd / 2 + SINK; F.block(`cheek_${s < 0 ? 'l' : 'r'}`, { w: 0.08, h: ch0, d: z1 - z0, at: [s * (W / 2 - 0.04), 0, (z0 + z1) / 2], kind: 'lower', tier: 'medium' }); }
    // the back wall: a lit menu panel and shelves
    F.pod('menu', { face: 'front', c: [0, 0.72 * top, -D / 2 + wt], size: [0.5 * W, 0.42], t: 0.02, kind: 'frame', panel: 'light' });
    glowStrength(F, 'menu', 1.8);
    for (const [i, y] of [[1, 1.25], [2, 1.55]]) F.plate(`shelf_${i}`, { face: 'front', c: [i === 1 ? -0.34 * W : 0.34 * W, y, -D / 2 + wt], size: [0.24 * W, 0.04], t: 0.2, kind: 'trim', tier: 'small' });
    roof(F, ch, { y: top, w: W, d: D, z: 0, over: 0.35 });
    // the side view in the language, both ends, in the pillar line (clear of the counter, which runs between the
    // pillars): a raked screen from the roof down to the floor (angular), a low cheek rolling up to the wall
    // (rounded), a diagonal brace from the pillar back to the wall (industrial); sleek keeps its wrap-round cheeks
    const zw = -D / 2 + wt - SINK, ze = D / 2 - pw - 0.05, rd = (a, b, o) => [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4, o ?? { r: 0.006 }];
    const side = L === 'angular' ? [[zw, 0], [ze, 0], [zw, top + SINK]]
      : L === 'rounded' ? [[zw, 0], [ze, 0], [ze, 0.62 * ch0, { r: 0.12 }], [zw + 0.3 * (ze - zw), 1.45, { r: 0.45 }], [zw, 1.62]]
        : L === 'industrial' ? [[zf - pw / 2 + SINK, X.counter + 0.25], [zf - pw / 2 + SINK, X.counter + 0.4], [zw, top - 0.2], [zw, top - 0.35]] : null;
    if (side) for (const s of [-1, 1]) F.part({ type: 'shape', name: `side_${s < 0 ? 'l' : 'r'}`, plane: 'zy', points: side.map(([a, b, o]) => rd(a, b, o)), d: L === 'industrial' ? 0.06 : 0.05, at: [s * (W / 2 - pw / 2), 0, 0] }, { kind: L === 'industrial' ? 'frame' : 'lower', tier: 'medium', thin: 0.05 });
    if (L === 'rounded') {
      // an arch between the columns, its crown under the roof (the accent)
      // springing straight up from the column faces, so it bears on them, then curving to a crown under the roof
      const ah = 0.12, ad = 0.1, x1 = cw / 2 - ah / 2 + SINK, yc = top - ah / 2 + SINK;
      bar(F, 'header', { path: [[-x1, top - 0.62, zf], [-x1, top - 0.36, zf], [-0.55 * x1, yc, zf], [0.55 * x1, yc, zf], [x1, top - 0.36, zf], [x1, top - 0.62, zf]], w: ad, h: ah, side: [0, 0, 1], fr: 0.35, kind: 'control', tier: 'medium' });
    } else {
      // the header beam under the roof (between the pillars; across the open front when sleek), a lit glyph row on it
      F.block('header', { w: cw + (free ? 0 : 2 * SINK), h: 0.22, d: pw, at: [0, top - 0.22 + SINK, zf], kind: 'control', tier: 'medium' });
      const k = F.plate('header_glyph', { face: 'front', c: [0, top - 0.11, zf + pw / 2], size: [0.5 * cw, 0.06], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small' }); if (k) glowStrength(F, k, 2.4);
      if (L === 'industrial') for (const s of [-1, 1]) F.part({ type: 'shape', name: `gusset_${s < 0 ? 'l' : 'r'}`, plane: 'xy', points: [[s * (cw / 2 + SINK), top - 0.5], [s * (cw / 2 + SINK), top - 0.22 + SINK], [s * (cw / 2 - 0.28), top - 0.22 + SINK]].map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4, { r: 0.004 }])[s < 0 ? 'reverse' : 'slice'](), d: 0.04, at: [0, 0, zf] }, { kind: 'frame', tier: 'small', thin: 0.04 });
    }
  } else { // terminal
    const ph = 0.06, head = 0.36, top = H - head, hw = W, hd = 0.24;
    slab(F, 'foot', { at: [0, 0, 0], w: hw + 0.1, d: 0.4, h: ph, kind: 'lower', tier: 'medium' });
    slab(F, 'stem', { at: [0, ph - SINK, 0], w: 0.6 * hw, d: 0.18, h: top - ph + SINK, kind: 'frame' });
    slab(F, 'head', { at: [0, top, 0], w: hw, d: hd, h: head - 0.08, kind: 'shell', tier: 'large' });
    topCap(F, 'visor', { at: [0, H - 0.08, 0], w: hw, d: hd, h: 0.08, kind: 'frame' });
    const fw = flatW(F, hw, hd) - 0.03;
    F.pod('screen', { face: 'front', c: [0, top + (head - 0.08) * 0.58, hd / 2], size: [fw, 0.16], t: 0.016, kind: 'frame', panel: 'light' });
    glowStrength(F, 'screen', 2);
    if (ch.screen === 'split') glyphs(F, 'slot', { y: top + 0.05, z: hd / 2, w: 0.5 * fw, n: 1, h: 0.02 });
    const p = F.plate('panel', { face: 'front', c: [0, 0.55 * top, 0.09], size: [0.3 * hw, 0.08], t: 0.012, kind: 'control', tier: 'small' });
    if (!p) { /* no room */ }
  }
  if (ch.type === 'info' && ch.screen === 'split') glyphs(F, 'keys', { y: X.counter + 0.07, z: -D / 2 + 0.26, w: 0.3 * W, n: 1, h: 0.03 });
}

const kiosk = {
  id: 'kiosk',
  dress: 'kiosk',
  version: 2,
  about: 'kiosk or stall: info kiosk (console + screen tower), vending unit, small shop front module (counter, pillars, roof, lit header), ticket / terminal pedestal',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the kiosk', options: { info: 'information kiosk (2-2.8 m)', vending: 'vending unit (1.9-2.3 m)', shop_front: 'shop front module with a counter (2.6-3.4 m)', terminal: 'ticket / terminal pedestal (1.1-1.45 m)' } },
    roof: { decide: 'free', about: 'the top', options: { none: { about: 'no roof', excludes: { type: ['shop_front'] } }, flat: { about: 'a flat roof / header', excludes: { type: ['terminal'] } }, canopy: { about: 'a canopy swept over the user', excludes: { type: ['terminal', 'vending'] } } } },
    screen: { decide: 'free', about: 'the controls', options: { screen: 'a screen', split: 'a screen and a key strip' } },
  },
  params: {
    height: { min: 1.1, max: 3.4, unit: 'm', about: 'overall height' },
    aspect: { min: 0, max: 1, unit: 'ratio', about: 'narrow (0) to wide (1)' },
  },
  constraints: [
    ...Object.entries(RANGE).map(([t, [lo, hi]]) => ({ id: `${t}_height`, kind: 'value', about: `a ${t} kiosk is ${lo}-${hi} m tall`, when: (ch) => ch.type === t, slots: ['type'], free: ['height'], min: lo, max: hi, unit: 'm', value: (X) => X.H })),
    { id: 'screen_reach', kind: 'value', about: 'a screen centre within reach (1.15-1.65 m)', when: (ch) => ch.type !== 'shop_front', slots: ['type'], free: ['height'], min: 1.0, max: 1.65, unit: 'm', value: (X) => X.screenY },
    { id: 'headroom', kind: 'value', about: 'head room under the shop roof (at least 2.3 m)', when: (ch) => ch.type === 'shop_front', slots: ['type', 'roof'], free: ['height'], min: 2.3, unit: 'm', value: (X) => X.clear },
  ],
  example: { language: 'rounded', type: 'info', roof: 'canopy', screen: 'screen', height: 2.4 },
  layout,
  build,
};

export default [kiosk];
