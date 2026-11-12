// Set dressing (E5): street lighting. Two archetypes:
//   street_lamp  tall lamps along paths and over plazas (3.5-8 m): one arm, two arms, an arching mast, a
//                lantern on the post top, a catenary (a sagging beam between two posts with hanging lights)
//   path_light   low lights (0.06-1.1 m): bollard light, mushroom path light, ground uplight, wall light,
//                a light strip for edges and steps
// Every luminaire is an emissive part (role emissive, found by the night presets) with an art_model light
// part at it (a light marker: the scene critique counts it as a light, the game gets a real light).
// Frame: metres, y up, the light falls on the +z side (the path a row of lamps faces), the floor at y = 0.
import { SINK, HUMAN, clamp, box, post, footing, glowStrength, warmGlow, WARM, bar, cap, hood, weight } from './common.js';

const LIGHT = WARM;

// ---------------------------------------------------------------- street_lamp
function lampLayout(P, ch) {
  const H = P.height, w8 = WEIGHTS[ch.language] || 1, p = clamp(P.pole * w8, 0.06, 0.24), hw = P.head_w;
  const reach = ch.type === 'post_top' ? 0 : P.reach * H;
  const bar = clamp(0.75 * p, 0.05, 0.14);
  const baseH = ch.base === 'plinth' ? clamp(0.09 * H, 0.32, 0.6) : ch.base === 'sleeve' ? clamp(0.05 * H, 0.2, 0.38) : 0.045;
  const headH = ch.type === 'post_top' || ch.head === 'lantern' ? clamp(0.9 * hw, 0.32, 0.6) : ch.head === 'disc' ? clamp(0.28 * hw, 0.1, 0.2) : ch.head === 'ring' ? clamp(0.16 * hw, 0.07, 0.12) : clamp(0.16 * hw, 0.06, 0.12);
  // the bar (arms) sits on the pole top; the luminaire hangs under its tip
  const top = ch.type === 'post_top' ? H - headH : H - bar;
  // where the luminaire's top meets the bar (the bar's underside, seated by SINK) and the head room under it
  const rise = ch.type === 'double_arm' ? 0.1 * reach : 0, sag = ch.type === 'catenary' ? 0.042 * H : 0;
  const yHead = ch.type === 'catenary' ? top - sag - 0.1 + 2 * SINK : top + rise + SINK;
  const clear = ch.type === 'post_top' ? H - headH : yHead - (ch.type === 'catenary' ? 0.8 : 1) * headH;
  const span = ch.type === 'catenary' ? P.span : 0;
  const halfW = Math.max(ch.type === 'double_arm' ? reach + hw / 2 : ch.type === 'catenary' ? span / 2 + p : Math.max(p, hw / 2), 0.3);
  const support = { min: [-halfW, -Math.max(reach, 0.3)], max: [halfW, Math.max(reach, 0.3)] };
  const zL = reach - 0.62 * hw - 0.04;
  return { H, p, hw, reach, bar, baseH, headH, top, rise, sag, yHead, clear, span, zL, anchors: { 'lamp.top': [0, H, 0] }, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support };
}
const WEIGHTS = { angular: 1, rounded: 1.15, industrial: 1.25, sleek: 0.85 };

/** The luminaire hanging from y = yTop (its top face) at [x, z]: blade | disc | lantern | ring. */
function luminaire(F, n, ch, X, x, z, yTop, scale = 1) {
  const hw = X.hw * scale, hh = X.headH * scale, y0 = yTop - hh;
  if (ch.head === 'lantern') {
    const capH = 0.22 * hh, lr = 0.3 * hw;
    hood(F, `${n}_cap`, { at: [x, yTop - capH, z], w: 0.8 * hw, h: capH, kind: 'control' }); // the head band (accent)
    const lens = F.round(`${n}_lens`, { from: [x, y0 + 0.12 * hh, z], axis: 'y', r: lr, len: hh - capH - 0.12 * hh, r_top: F.language === 'sleek' ? 0.8 * lr : null, kind: 'light', tier: 'medium' });
    warmGlow(F, lens, 2.6);
    hood(F, `${n}_foot`, { at: [x, y0, z], w: 0.7 * hw, h: 0.12 * hh, kind: 'trim', up: true });
  } else if (ch.head === 'disc') {
    const r = hw / 2;
    // the hood's rim is the head band (accent), the hood rising from it
    const rb = 0.22 * hh;
    F.head(`${n}_rim`, { from: [x, y0, z], axis: 'y', profile: [[0, 0], [r, 0], [r, rb], [0, rb]], kind: 'control', tier: 'small', fillet: 0.004 });
    F.head(`${n}_hood`, { from: [x, y0 + rb - SINK, z], axis: 'y', profile: [[0, 0], [r, 0], [0.42 * r, hh - rb + SINK], [0, hh - rb + SINK]], kind: 'shell', tier: 'medium', fillet: 0.004 });
    warmGlow(F, F.round(`${n}_lens`, { from: [x, y0, z], axis: '-y', r: 0.78 * r, len: Math.max(0.006, 2 * F.proud), kind: 'light', tier: 'small' }), 3);
  } else if (ch.head === 'ring') {
    // a hub with a halo: the hub hangs from the bar, a light ring stands proud under a wide flat saucer
    const r = hw / 2, t = 0.45 * hh;
    F.head(`${n}_saucer`, { from: [x, y0 + 0.5 * hh, z], axis: 'y', profile: [[0, 0], [r, 0], [r, t], [0.3 * r, hh * 0.5], [0, hh * 0.5]], kind: 'shell', tier: 'medium', fillet: 0.003 });
    F.oval(`${n}_hub`, { at: [x, y0 + 0.5 * hh - 0.5 * hh, z], w: 0.36 * r, d: 0.36 * r, h: 0.5 * hh + SINK, scale: 1, r: 0.48, kind: 'control', tier: 'small' });
    // the halo: a closed swept ring under the saucer (a revolve of an annulus does not close its mesh)
    const hr = 0.72 * r, yh = y0 + 0.5 * hh - 0.006 + SINK;
    const ring = Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return [Math.round((x + hr * Math.cos(a)) * 1e4) / 1e4, Math.round(yh * 1e4) / 1e4, Math.round((z + hr * Math.sin(a)) * 1e4) / 1e4]; });
    warmGlow(F, F.sweep(`${n}_halo`, { path: ring, closed: true, w: 0.012, h: 0.34 * r, side: [0, 1, 0], fr: 0.36 * hr, kind: 'light', tier: 'small' }), 3);
  } else { // blade: a flat luminaire, its lit lens the whole underside, the housing on top of it
    const d = 1.2 * hw, w = 0.42 * hw, lt = clamp(0.25 * hh, 0.012, 0.025);
    warmGlow(F, F.oval(`${n}_lens`, { at: [x, y0, z], w, d, h: lt, r: F.language === 'angular' || F.language === 'industrial' ? 0.2 : 0.48, kind: 'light', tier: 'small' }), 3);
    F.oval(`${n}_blade`, { at: [x, y0 + lt, z], w, d, h: hh - lt, scale: [0.84, 0.92], r: F.language === 'angular' || F.language === 'industrial' ? 0.2 : 0.48, kind: 'shell', tier: 'medium' });
  }
  F.part({ type: 'light', name: `${n}_light`, kind: 'point', at: [x, y0 - 0.05, z], color: LIGHT, intensity: 1.2, range: Math.round(2.6 * X.H * 10) / 10 }, { kind: 'light', tier: 'small' });
}

function lampBuild(F, P, ch, X) {
  const { H, p, reach, bar: bt, baseH, top } = X;
  // base (one per post)
  const collarH = clamp(0.03 * H, 0.08, 0.2), poleBase = baseH + collarH - SINK; // an accent collar on the base: every lamp carries a small accent
  const posts = ch.type === 'catenary' ? [-X.span / 2, X.span / 2] : [0];
  for (const x of posts) {
    const n = posts.length > 1 ? `base_${x < 0 ? 'l' : 'r'}` : 'base';
    if (ch.base === 'flange') footing(F, n, { at: [x, 0, 0], w: 3.2 * p, h: baseH, kind: 'lower' });
    else if (ch.base === 'plinth') footing(F, n, { at: [x, 0, 0], w: 2.4 * p, h: baseH, kind: 'lower', tier: 'large' });
    else post(F, n, { base: [x, 0, 0], h: baseH, w: 1.7 * p, kind: 'lower', tier: 'large' });
    post(F, posts.length > 1 ? `collar_${x < 0 ? 'l' : 'r'}` : 'collar', { base: [x, baseH - SINK, 0], h: collarH, w: 1.22 * p, kind: 'control', tier: 'medium' });
  }
  // the pole(s): a band (an accent ring or a light ring) at about 2.4 m splits each pole in two
  const bandY = clamp(0.42 * H, 2.1, 2.8), bandH = ch.band === 'none' ? 0 : clamp(0.06 * H, 0.18, 0.4);
  const poleTop = ch.type === 'arc' ? null : top + SINK;
  for (const x of posts) {
    const sfx = posts.length > 1 ? (x < 0 ? '_l' : '_r') : '';
    if (ch.type === 'arc') continue;
    if (bandH) {
      post(F, `pole${sfx}`, { base: [x, poleBase, 0], h: bandY - poleBase, w: p, top: 0.92, kind: 'frame' });
      if (ch.band === 'glow') glowStrength(F, F.round(`band${sfx}`, { from: [x, bandY - SINK, 0], axis: 'y', r: 0.42 * p, len: bandH + 2 * SINK, kind: 'light', tier: 'small' }), 2.2);
      else post(F, `band${sfx}`, { base: [x, bandY - SINK, 0], h: bandH + 2 * SINK, w: 1.18 * p, kind: 'control', tier: 'medium' });
      post(F, `pole_upper${sfx}`, { base: [x, bandY + bandH, 0], h: poleTop - bandY - bandH, w: 0.92 * p, top: 0.9, kind: 'frame' });
    } else post(F, `pole${sfx}`, { base: [x, poleBase, 0], h: poleTop - poleBase, w: p, top: 0.82, kind: 'frame' });
  }
  const fr = Math.max(1.6 * bt, 0.12);
  // the arms: ONE swept bar resting on the pole top (its underside at `top`, the pole seated SINK into it);
  // the bar runs level where a luminaire hangs, so the luminaire's top meets a flat underside
  const end = reach + 0.62 * X.hw + 0.06, yb = top + bt / 2, zL = reach - 0.62 * X.hw - 0.04; // level from zL to the end: over the whole luminaire
  if (ch.type === 'single_arm') {
    bar(F, 'arm', { path: [[0, yb, -0.5 * p], [0, yb + 0.12 * reach, 0.5 * zL], [0, yb, zL], [0, yb, end]], w: bt, h: bt, fr, kind: 'frame' });
    luminaire(F, 'head', ch, X, 0, reach, X.yHead);
  } else if (ch.type === 'double_arm') {
    // a gull wing: level over the pole and over each luminaire, rising between
    const yr = yb + X.rise, zc = Math.max(0.5 * p + 0.05, 0.3 * zL);
    // the wing in the language: tips swept up past the heads (sleek), a crest fin over the pole (angular), a ball
    // finial over the pole (rounded), a saddle block over the pole (industrial)
    const L0 = F.language, kick = L0 === 'sleek' ? [[0, yr + 0.22 * reach, end + 0.18 * reach]] : [];
    bar(F, 'arm', { path: [...kick.map(([a, b, c]) => [a, b, -c]), [0, yr, -end], [0, yr, -zL], [0, yb, -zc], [0, yb, zc], [0, yr, zL], [0, yr, end], ...kick], w: bt, h: bt, fr, kind: 'frame' });
    const ya = yb + bt / 2 - SINK;
    if (L0 === 'angular') F.part({ type: 'shape', name: 'crest', plane: 'zy', points: [[-0.8 * zc, 0], [0.8 * zc, 0], [0, 0.5 * zc + 0.1]].map(([a, b]) => [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4, { r: 0.006 }]), d: 0.5 * bt, at: [0, ya, 0] }, { kind: 'frame', tier: 'small', thin: 0.5 * bt });
    else if (L0 === 'rounded') F.dome('finial', { at: [0, ya, 0], r: 0.3 * bt, h: 1.2 * bt + 0.05, kind: 'control', tier: 'small' });
    else if (L0 === 'industrial') F.block('saddle', { w: 0.8 * bt, h: 0.6 * bt + 0.06, d: 1.4 * zc, at: [0, ya, 0], kind: 'frame', tier: 'small' });
    for (const s of [-1, 1]) luminaire(F, `head_${s < 0 ? 'b' : 'f'}`, ch, X, 0, s * reach, X.yHead);
  } else if (ch.type === 'arc') {
    // ONE mast arching over toward +z from the base: the luminaire under its level tip
    const y0 = poleBase, w = 0.8 * p; // (narrower than the collar in every language: its flat start sits wholly on it)
    bar(F, 'mast', { capStart: 'flat', path: [[0, y0, 0], [0, y0 + 0.62 * (top - y0), 0], [0, top + w / 2, Math.max(0.6 * zL, 0.1)], [0, top + w / 2, end]], w, h: w, fr: Math.max(0.3 * reach, 2 * w), kind: 'frame', tier: 'large' });
    luminaire(F, 'head', ch, X, 0, reach, X.yHead);
  } else if (ch.type === 'catenary') {
    // level over each post, sagging to a level middle where the light hangs
    const s = X.span / 2, mid = Math.min(0.3, 0.2 * s), e = s + 0.6 * p, q = s - 1.2 * p;
    bar(F, 'beam', { path: [[-e, yb, 0], [-q, yb, 0], [-mid, yb - X.sag, 0], [mid, yb - X.sag, 0], [q, yb, 0], [e, yb, 0]], w: bt, h: bt, side: [0, 0, 1], fr: Math.max(0.5, 3 * bt), kind: 'frame' });
    const yl = top - X.sag; // the beam's underside at its level middle
    F.round('hanger', { from: [0, yl - 0.1 + SINK, 0], axis: 'y', r: clamp(0.18 * bt, 0.008, 0.02), len: 0.1, kind: 'trim', tier: 'small' });
    luminaire(F, 'head', ch, X, 0, 0, X.yHead, 0.8);
  } else { // post_top: the luminaire stands on the pole
    const hh = X.headH, hw = X.hw;
    if (ch.head === 'lantern' || ch.head === 'ring') {
      warmGlow(F, F.round('lens', { from: [0, top, 0], axis: 'y', r: 0.3 * hw, len: 0.78 * hh, r_top: F.language === 'sleek' ? 0.2 * hw : null, kind: 'light', tier: 'medium' }), 2.6);
      hood(F, 'cap', { at: [0, top + 0.78 * hh, 0], w: 0.82 * hw, h: 0.22 * hh, top: ch.head === 'ring' ? 0.8 : 0.5, kind: 'control' });
    } else if (ch.head === 'disc') {
      warmGlow(F, F.round('lens', { from: [0, top, 0], axis: 'y', r: 0.24 * hw, len: 0.6 * hh, kind: 'light', tier: 'medium' }), 2.6);
      hood(F, 'hood', { at: [0, top + 0.6 * hh, 0], w: hw, h: 0.4 * hh, top: 0.3 });
    } else {
      warmGlow(F, post(F, 'lens', { base: [0, top, 0], h: 0.75 * hh, w: 0.36 * hw, d: 0.36 * hw, kind: 'light', tier: 'medium' }), 2.6);
      hood(F, 'cap', { at: [0, top + 0.75 * hh, 0], w: 0.6 * hw, h: 0.25 * hh, top: 0.6, kind: 'control' });
    }
    F.part({ type: 'light', name: 'head_light', kind: 'point', at: [0, top + 0.4 * hh, 0], color: LIGHT, intensity: 1.2, range: Math.round(2.6 * H * 10) / 10 }, { kind: 'light', tier: 'small' });
  }
  F.socket('base', [0, 0, 0], [0, -1, 0]);
}

const streetLamp = {
  id: 'street_lamp',
  dress: 'light', // E5: the set-dressing kind (seating, light, sign, kiosk, barrier, utility, shelter, decor, landing, hologram), stored on the model as archetype.dress
  version: 2,
  about: 'tall street lamp for paths and plazas (3.5-8 m): one arm, two arms, an arching mast, a lantern on the post, or a catenary beam between two posts; lit luminaire + light marker',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the lamp form', options: { single_arm: 'one arm out over the path (+z)', double_arm: 'two arms, both sides', arc: 'one mast arching over the path', post_top: 'the luminaire on top of the post', catenary: 'a sagging beam between two posts, a light hanging at its middle' } },
    head: { decide: 'free', about: 'the luminaire', options: { blade: 'flat swept blade, lit underneath', disc: 'domed disc, lit lens', lantern: 'glowing lantern under a cap', ring: 'saucer with a halo ring' } },
    base: { decide: 'free', about: 'the foot', options: { flange: 'bolted flange plate', plinth: 'tall plinth', sleeve: 'ground sleeve' } },
    band: { decide: 'free', about: 'the band at head height on the pole', options: { accent: 'an accent colour band', glow: 'a light ring', none: 'plain pole' } },
  },
  params: {
    height: { min: 3.5, max: 8, unit: 'm', about: 'overall height' },
    reach: { min: 0.12, max: 0.3, unit: 'x height', about: 'arm reach' },
    pole: { min: 0.08, max: 0.18, unit: 'm', about: 'pole section' },
    head_w: { min: 0.32, max: 0.7, unit: 'm', about: 'luminaire size' },
    span: { min: 3, max: 7, unit: 'm', about: 'catenary span between the posts' },
  },
  constraints: [
    { id: 'headroom', kind: 'value', about: 'a luminaire over the path leaves head room (its bottom above 2.6 m)', when: (ch) => ch.type !== 'post_top', slots: ['type', 'head'], free: ['height', 'head_w'], min: 2.6, unit: 'm', value: (X) => X.clear },
    { id: 'head_fit', kind: 'value', about: 'the arm reaches past the luminaire: the arm runs level over all of it, clear of the pole', when: (ch) => ['single_arm', 'double_arm', 'arc'].includes(ch.type), slots: ['type'], free: ['reach', 'head_w', 'height'], min: 0.15, unit: 'm', value: (X) => X.zL },
    { id: 'post_top_height', kind: 'value', about: 'a lantern on a post is a pedestrian lamp (3.5-5.5 m)', when: (ch) => ch.type === 'post_top', slots: ['type'], free: ['height'], max: 5.5, unit: 'm', value: (X) => X.H },
    { id: 'span_height', kind: 'value', about: 'a catenary spans at most 1.2 x its height', when: (ch) => ch.type === 'catenary', slots: ['type'], free: ['span', 'height'], max: 1.2, unit: 'x height', value: (X) => X.span / X.H },
  ],
  example: { language: 'sleek', type: 'single_arm', head: 'blade', base: 'flange', band: 'glow' },
  layout: lampLayout,
  build: lampBuild,
};

// ---------------------------------------------------------------- path_light
const PATH_H = { bollard: [0.8, 1.1], mushroom: [0.4, 0.9], uplight: [0.08, 0.3], wall: [0.22, 0.5], strip: [0.05, 0.12] };
function pathLayout(P, ch) {
  const H = P.height, w = ch.type === 'strip' ? P.length : clamp(P.width * H, 0.1, 0.36);
  return { H, w, len: P.length, anchors: {}, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support: { min: [-w / 2, -w / 2], max: [w / 2, w / 2] } };
}
function pathBuild(F, P, ch, X) {
  const { H, w } = X, wt = weight(F);
  if (ch.type === 'strip') {
    // a light strip for an edge or a step nose: a low housing with a lit face toward +z (or up)
    const d = clamp(0.6 * H, 0.04, 0.08), L = X.len, dep = Math.max(0.004, F.proud * 2), tl = Math.max(0.003, F.proud), s = 0.002;
    const lensFront = (y, h, w) => warmGlow(F, F.plate('lens', { face: 'front', c: [0, y, d / 2], size: [w, h], t: Math.max(0.003, F.proud), kind: 'light', tier: 'small' }), 2.4);
    if (F.language === 'angular') {
      // a chamfered nosing: the top slopes back, the lit band on the vertical front
      F.part({ type: 'shape', name: 'housing', plane: 'zy', points: [[-d / 2, 0, s], [d / 2, 0, s], [d / 2, 0.6 * H, s], [-d / 2 + 0.25 * d, H, s], [-d / 2, H, s]], d: L, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: Math.min(d, H) });
      lensFront(0.3 * H, 0.34 * H, 0.94 * L);
    } else if (F.language === 'rounded') {
      // a pill-ended rail
      F.oval('housing', { at: [0, 0, 0], w: L, d, h: H, r: 0.48, kind: 'lower', tier: 'large' });
      lensFront(0.5 * H, 0.42 * H, L - 2.2 * d);
      F.plate('tag', { face: 'front', c: [L / 2 - 0.8 * d, 0.5 * H, d / 2], size: [0.3 * d, 0.42 * H], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    } else if (F.language === 'sleek') {
      // a long fairing: deep at the floor, its top sweeping down to the back, lit along the front
      const z0 = -1.6 * d, z1 = 0.5 * d;
      F.part({ type: 'shape', name: 'housing', plane: 'zy', points: [[z0, 0, s], [z1, 0, s], [z1, H, 0.3 * H], [z0, 0.3 * H, s]], d: L, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: 0.3 * H });
      lensFront(0.32 * H, 0.38 * H, 0.96 * L);
    } else {
      F.block('housing', { w: L, h: H, d, at: [0, 0, 0], kind: 'lower', tier: 'large', insets: [{ face: 'front', rect: [0.02, 0.25 * H, L - 0.04, 0.5 * H], depth: dep }] });
      warmGlow(F, F.block('lens', { w: L - 0.05, h: 0.5 * H - 0.006, d: tl, at: [0, 0.25 * H + 0.003, d / 2 - dep + tl / 2], kind: 'light', tier: 'small' }), 2.4);
      if (ch.cap !== 'flat') for (const s2 of [-1, 1]) F.block(`end_${s2 < 0 ? 'l' : 'r'}`, { w: 0.02, h: H, d: d + 0.006, at: [s2 * (L / 2 + 0.01), 0, 0], kind: 'control', tier: 'small' });
    }
    // an accent tag on the right end face (flat in these languages)
    if (F.language !== 'rounded' && !(F.language === 'industrial' && ch.cap !== 'flat')) F.plate('tag', { face: 'right', c: [L / 2, 0.35 * H, 0], size: [0.5 * d, 0.3 * H], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    F.part({ type: 'light', name: 'strip_light', kind: 'area', at: [0, 0.5 * H, d / 2 + 0.02], size: [L, 0.5 * H], dir: [0, 0, 1], color: LIGHT, intensity: 0.6 }, { kind: 'light', tier: 'small' });
    return;
  }
  if (ch.type === 'wall') {
    // a wall light: a back plate on the wall (z = 0 is the wall), a hood throwing light down and out
    const bw = w, bd = clamp(0.35 * H, 0.06, 0.16), s = 0.002;
    if (F.language === 'rounded') {
      // a round puck on the wall, its domed face ringed by a lit disc
      const R = Math.min(bw, H) / 2, dd = 0.8 * bd, yc = H / 2;
      F.head('puck', { from: [0, yc, 0], profile: [[0, 0], [R, 0], [R, 0.5 * dd], [0.8 * R, dd], [0, dd]], kind: 'shell', tier: 'medium', fillet: Math.min(0.01, 0.2 * dd) });
      warmGlow(F, F.round('lens', { from: [0, yc, dd - SINK], axis: 'z', r: 0.6 * R, len: Math.max(0.006, 2 * F.proud), kind: 'light', tier: 'small' }), 2.8);
      F.plate('tag', { face: 'front', c: [0, yc + 0.7 * R, dd], size: [0.22 * R, 0.08 * R], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    } else if (F.language === 'sleek') {
      // a slim vertical blade, lit through a band across its middle
      const bwS = 0.42 * bw, y1 = 0.36 * H, y2 = 0.66 * H;
      F.oval('blade', { at: [0, 0, bd / 2], w: bwS, d: bd, h: y1, r: 0.48, kind: 'shell', tier: 'medium' });
      warmGlow(F, F.oval('lens', { at: [0, y1, bd / 2], w: 0.92 * bwS, d: 0.92 * bd, h: y2 - y1, r: 0.48, kind: 'light', tier: 'medium' }), 2.8);
      F.oval('blade_top', { at: [0, y2, bd / 2], w: bwS, d: bd, h: H - y2, r: 0.48, kind: 'shell', tier: 'medium' });
      F.plate('tag', { face: 'top', c: [0, H, bd / 2], size: [0.4 * bwS, 0.3 * bd], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    } else if (F.language === 'angular') {
      // a chamfered back plate with a raked wedge hood, lit underneath
      const zw = 0.025, y0 = 0.35 * H;
      F.part({ type: 'shape', name: 'plate', plane: 'xy', points: [[-bw / 2, 0, s], [bw / 2, 0, s], [bw / 2, 0.82 * H, s], [0.3 * bw, H, s], [-0.3 * bw, H, s], [-bw / 2, 0.82 * H, s]], d: zw, at: [0, 0, zw / 2] }, { kind: 'lower', tier: 'medium', thin: zw });
      F.part({ type: 'shape', name: 'hood', plane: 'zy', points: [[zw - SINK, y0, s], [zw + bd, y0, s], [zw + 0.3 * bd, 0.78 * H, s], [zw - SINK, 0.78 * H, s]], d: 0.8 * bw, at: [0, 0, 0] }, { kind: 'shell', tier: 'medium', thin: Math.min(bd, 0.4 * H) });
      warmGlow(F, F.plate('lens', { face: 'bottom', c: [0, y0, zw + bd / 2], size: [0.6 * bw, 0.7 * bd], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small', claim: false }), 2.8);
      F.plate('tag', { face: 'front', c: [0, 0.88 * H, zw], size: [0.3 * bw, 0.025], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    } else {
      // industrial: a bolted plate and a box hood, lit underneath
      F.block('plate', { w: bw, h: H, d: 0.025, at: [0, 0, 0.0125], kind: 'lower', tier: 'medium' });
      F.block('hood', { w: 0.86 * bw, h: 0.65 * H - 0.02, d: bd, at: [0, 0.35 * H, 0.025 + bd / 2 - SINK], kind: 'shell', tier: 'medium' });
      warmGlow(F, F.plate('lens', { face: 'bottom', c: [0, 0.35 * H, 0.025 + bd / 2 - SINK], size: [0.66 * bw, 0.7 * bd], t: Math.max(0.004, F.proud), kind: 'light', tier: 'small', claim: false }), 2.8);
      F.plate('tag', { face: 'front', c: [0, 0.35 * H + 0.7 * (0.65 * H - 0.02), 0.025 + bd - SINK], size: [0.34 * bw, 0.02], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    }
    // the stub pier it is mounted on (behind z = 0): it stands alone at a step or a bed edge; set against a real wall
    // the pier reads as the wall's own pilaster
    const pw = Math.max(1.3 * bw, 0.22), pd = 0.12, ph = H + clamp(0.25 * H, 0.06, 0.12);
    F.block('pier', { w: pw, h: ph, d: pd, at: [0, 0, -pd / 2 + SINK], kind: 'lower', tier: 'large' });
    F.block('pier_cap', { w: pw + 0.04, h: 0.04, d: pd + 0.04, at: [0, ph - SINK, -pd / 2 + SINK], kind: 'trim', tier: 'medium' });
    F.part({ type: 'light', name: 'wall_light', kind: 'spot', at: [0, 0.3 * H, 0.1 + bd], dir: [0, -1, 0.4], color: LIGHT, intensity: 0.8, range: 6 }, { kind: 'light', tier: 'small' });
    F.socket('wall', [0, H / 2, 0], [0, 0, -1]);
    return;
  }
  if (ch.type === 'uplight') {
    // a ground uplight: a flush ring with a lens looking up (lights a tree, a wall, a sculpture)
    // the body is the ring; the lens sits nearly flush inside a raised glare collar (it never reads as a cone)
    const rh = 0.75 * H;
    footing(F, 'ring', { w: 2.2 * w, h: rh, kind: 'shell' });
    F.round('collar', { from: [0, rh - SINK, 0], axis: 'y', r: 0.58 * w, len: 0.25 * H + SINK, kind: 'trim', tier: 'small' });
    warmGlow(F, F.round('lens', { from: [0, H, 0], axis: 'y', r: 0.46 * w, len: Math.max(0.004, F.proud), kind: 'light', tier: 'small' }), 3);
    // an accent tab on the ring's flat top, in front of the collar
    const tz = F.language === 'sleek' ? 0.64 * w : 0.78 * w, tw = F.language === 'sleek' ? 0.05 * w : 0.1 * w;
    F.plate('tag', { face: 'top', c: [0, rh, tz], size: [0.3 * w, tw], t: Math.max(0.004, F.proud), kind: 'control', tier: 'small' });
    F.part({ type: 'light', name: 'up_light', kind: 'spot', at: [0, H + 0.05, 0], dir: [0, 1, 0], color: LIGHT, intensity: 1, range: 8 }, { kind: 'light', tier: 'small' });
    return;
  }
  // bollard / mushroom: a post with a lit band or a hood
  const baseH = clamp(0.06 * H, 0.025, 0.06);
  footing(F, 'base', { w: 1.5 * w * wt.flare, h: baseH, kind: 'lower' });
  if (ch.type === 'mushroom') {
    const stem = 0.45 * w, hoodH = clamp(0.18 * H, 0.05, 0.12), lensH = clamp(0.1 * H, 0.03, 0.07);
    post(F, 'stem', { base: [0, baseH - SINK, 0], h: H - hoodH - lensH - baseH + SINK - 0.016, w: stem, top: 0.85, kind: 'frame' });
    F.round('collar', { from: [0, H - hoodH - lensH - 0.016, 0], axis: 'y', r: 0.3 * w, len: 0.016, kind: 'control', tier: 'small' });
    warmGlow(F, F.round('lens', { from: [0, H - hoodH - lensH, 0], axis: 'y', r: 0.6 * w, len: lensH, r_top: 0.7 * w, kind: 'light', tier: 'medium' }), 2.6);
    F.head('hood', { from: [0, H - hoodH, 0], axis: 'y', profile: [[0, 0], [ch.cap === 'flat' ? 0.95 * w : 1.1 * w, 0], [ch.cap === 'flat' ? 0.95 * w : 1.1 * w, 0.25 * hoodH], [0.4 * w, hoodH], [0, hoodH]], kind: 'shell', tier: 'medium', fillet: 0.003 });
  } else {
    const lensH = clamp(0.14 * H, 0.08, 0.16), capH = clamp(0.07 * H, 0.03, 0.08), y1 = H - capH - lensH;
    post(F, 'post', { base: [0, baseH - SINK, 0], h: y1 - baseH + SINK, w, kind: 'shell' });
    post(F, 'band', { base: [0, y1, 0], h: 0.014, w: 0.95 * w, kind: 'control', tier: 'small' });
    warmGlow(F, post(F, 'lens', { base: [0, y1 + 0.014, 0], h: lensH - 0.014, w: 0.86 * w, kind: 'light', tier: 'medium' }), 2.6);
    if (ch.cap === 'flat') post(F, 'cap', { base: [0, H - capH, 0], h: capH, w: 1.04 * w, kind: 'frame', tier: 'medium' });
    else F.oval('cap', { at: [0, H - capH, 0], w: 1.04 * w, d: 1.04 * w, h: capH, scale: 0.7, r: F.language === 'industrial' ? 0.12 : 0.48, kind: 'frame', tier: 'medium' });
  }
  F.part({ type: 'light', name: 'post_light', kind: 'point', at: [0, H * 0.8, 0], color: LIGHT, intensity: 0.5, range: 4 }, { kind: 'light', tier: 'small' });
}
const pathLight = {
  id: 'path_light',
  dress: 'light',
  version: 2,
  about: 'low light: bollard light, mushroom path light, ground uplight, wall light or a light strip for edges and steps (0.05-1.1 m)',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the light', options: { bollard: 'bollard with a lit band (0.8-1.1 m)', mushroom: 'path light under a hood (0.4-0.9 m)', uplight: 'ground uplight looking up', wall: 'wall light (its back at z = 0)', strip: 'light strip for an edge or a step' } },
    cap: { decide: 'free', about: 'the top', options: { domed: 'a soft domed top', flat: 'a flat top' } },
  },
  params: {
    height: { min: 0.05, max: 1.1, unit: 'm', about: 'height' },
    width: { min: 0.14, max: 0.3, unit: 'x height', about: 'section' },
    length: { min: 0.6, max: 3, unit: 'm', about: 'strip length' },
  },
  constraints: [
    ...Object.entries(PATH_H).map(([t, [lo, hi]]) => ({ id: `${t}_height`, kind: 'value', about: `a ${t} light is ${lo}-${hi} m tall`, when: (ch) => ch.type === t, slots: ['type'], free: ['height'], min: lo, max: hi, unit: 'm', value: (X) => X.H })),
  ],
  example: { language: 'rounded', type: 'bollard', cap: 'domed', height: 0.95 },
  layout: pathLayout,
  build: pathBuild,
};

export default [streetLamp, pathLight];
export { HUMAN, box };
