// Set dressing (E5): street furniture that guards, serves and shelters. Three archetypes:
//   barrier  bollard (0.8-1.1 m), planter barrier with planting, queue rail (posts + belt), glass
//            balustrade infill (1.0-1.1 m) with a handrail
//   utility  bin (0.8-1.1 m), recycling trio, service post (hydrant-like), vent / intake cowl, access hatch
//   shelter  bus-stop-like canopy with a seat, pergola module, parasol over a small table (head room 2.3 m)
// Frame: metres, y up, +z the front (the side people use), the floor at y = 0. Each body is one part per
// physical form; lit accents are emissive parts (role emissive) the night presets find.
import { SINK, clamp, post, footing, glowStrength, bar, hood, chamferRect } from './common.js';

/**
 * A box-like body with flat faces in the language (no taper): rounded / sleek a rounded-rect extrusion (its
 * flanks stay flat, so plates sit on them), angular a chamfered extrusion, industrial a box.
 */
function body(F, name, { at, w, d, h, kind = 'shell', tier = 'large', insets = null }) {
  if (F.language === 'rounded' || F.language === 'sleek') return F.oval(name, { at, w, d, h, r: F.language === 'sleek' ? 0.22 : 0.3, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.18, Math.max(0.002, 0.03 * Math.min(w, d))), d: h, at }, { kind, tier, thin: Math.min(w, d, h) });
  return F.block(name, { w, h, d, at, kind, tier, ...(insets ? { insets } : {}) });
}
/** Half the flat width of a body's front face (plates and screens stay inside it). */
const flatHalf = (F, w, d) => (F.language === 'rounded' ? w / 2 - 0.3 * Math.min(w, d) : F.language === 'sleek' ? w / 2 - 0.22 * Math.min(w, d) : F.language === 'angular' ? w / 2 - 0.18 * Math.min(w, d) : w / 2) - 0.01;
const heightRule = (id, ranges) => Object.entries(ranges).map(([t, [lo, hi]]) => ({ id: `${t}_height`, kind: 'value', about: `a ${t.replace('_', ' ')} is ${lo}-${hi} m tall`, when: (ch) => ch.type === t, slots: ['type'], free: ['height'], min: lo, max: hi, unit: 'm', value: (X) => X.H }));

// ---------------------------------------------------------------- barrier
const BARRIER_H = { bollard: [0.8, 1.1], planter: [0.45, 0.9], queue_rail: [0.9, 1.05], glass_infill: [1.0, 1.1] };
function barrierLayout(P, ch) {
  const H = P.height, L = ch.type === 'bollard' ? 0 : P.length, w = clamp(P.width * H, 0.16, 0.3);
  const D = ch.type === 'planter' ? clamp(0.6 * H, 0.4, 0.7) : w;
  const half = Math.max(L / 2, w / 2);
  return { H, L, w, D, anchors: {}, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support: { min: [-half, -D / 2], max: [half, D / 2] } };
}
function barrierBuild(F, P, ch, X) {
  const { H, L, w, D } = X;
  const plinth = ch.base === 'plinth';
  if (ch.type === 'bollard') {
    // a post with a lit band under its top; the top in the language
    const bh = plinth ? clamp(0.1 * H, 0.06, 0.1) : 0;
    if (plinth) footing(F, 'base', { w: 1.6 * w, h: bh, kind: 'lower' });
    const capH = clamp(0.1 * H, 0.06, 0.1), gh = clamp(0.08 * H, 0.05, 0.08), cb = 0, y1 = H - capH - gh - cb;
    const y0 = plinth ? bh - SINK : 0;
    post(F, 'post', { base: [0, y0, 0], h: y1 - y0, w, kind: 'shell' });
    glowStrength(F, post(F, 'glow', { base: [0, y1 + cb, 0], h: gh, w: 0.84 * w, kind: 'light', tier: 'medium' }), 2.4);
    // the accent: a slim vertical stripe on the post's front (seated into a curved front by its sag over the stripe's half width)
    const sec = { angular: 'chamfer', rounded: 'round', industrial: 'square', sleek: 'lens' }[F.language] ?? 'square', sw = ch.top === 'band' ? 0.05 : 0.03;
    const rc = sec === 'round' ? w / 2 : sec === 'lens' ? 0.336 * w : Infinity, zf = (sec === 'lens' ? 0.625 * w : w / 2) - (Number.isFinite(rc) ? (sw / 2) ** 2 / (2 * rc) : 0);
    F.plate('stripe', { face: 'front', c: [0, y0 + 0.55 * (y1 - y0), zf], size: [sw, 0.3 * (y1 - y0)], t: 0.006, kind: 'control', tier: 'small', claim: false });
    let y = y1 + cb + gh;

    const ck = 'trim';
    if (ch.top === 'domed') hood(F, 'cap', { at: [0, y, 0], w: 1.06 * w, h: capH, top: 0.5, kind: ck });
    else post(F, 'cap', { base: [0, y, 0], h: capH, w: 1.06 * w, kind: ck, tier: 'medium' });
    return;
  }
  if (ch.type === 'planter') {
    // a long planter box: a recessed plinth or a lit kick line, the body, an overhanging rim, planting
    const kick = plinth ? clamp(0.12 * H, 0.06, 0.1) : 0;
    if (plinth) body(F, 'plinth', { at: [0, 0, 0], w: L - 0.12, d: D - 0.1, h: kick, kind: 'recess', tier: 'medium' });
    const rimH = clamp(0.08 * H, 0.04, 0.07), bodyH = H - kick - rimH;
    body(F, 'body', { at: [0, kick, 0], w: L, d: D, h: bodyH, kind: 'shell' });
    if (!plinth) glowStrength(F, F.plate('glow', { face: 'front', c: [0, kick + 0.18 * bodyH, D / 2], size: [2 * flatHalf(F, L, D) - 0.06, 0.03], t: 0.006, kind: 'light', tier: 'small' }), 2.2);
    body(F, 'rim', { at: [0, H - rimH, 0], w: L + 0.05, d: D + 0.05, h: rimH, kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
    F.plate('badge', { face: 'front', c: [0.62 * flatHalf(F, L, D), kick + 0.62 * bodyH, D / 2], size: [Math.min(0.22, 0.3 * L), 0.07], t: 0.006, kind: 'control', tier: 'small' });
    // the planting: a soil bed and clipped topiary domes (stylised, one part each; real plants are scattered on
    // it by the scene: scatter {on:"<planter>"})
    F.plate('soil', { face: 'top', c: [0, H, 0], size: [L - 0.1, D - 0.1], t: 0.012, kind: 'recess', tier: 'medium' });
    const n = Math.max(2, Math.round(L / (ch.top === 'domed' ? 0.55 : 0.8))), r = Math.min(0.42 * (D - 0.1), 0.45 * (L - 0.1) / n);
    const green = ch.top === 'band' ? '#8fb85a' : '#5f9a4c';
    // (in a styled project the bed stays bare: plant it from the scene, scatter {on:"<planter>"}; a raw green on a
    // prop is off the project palette there)
    for (let i = 0; i < (F.style?.styled ? 0 : n); i++) {
      const x = -L / 2 + 0.05 + (L - 0.1) * (i + 0.5) / n;
      const nm = F.dome(`shrub_${i + 1}`, { at: [x, H + 0.012 - SINK, 0], r: r * (i % 2 ? 0.86 : 1), h: r * (ch.top === 'domed' ? 1.1 : 0.8), kind: 'shell', tier: 'medium' });
      const p = F.parts.find((q) => q.name === nm);
      p.color = green; p.material = 'plastic';
    }
    return;
  }
  // queue rail and glass infill: two end posts
  const pw = clamp(0.5 * w, 0.06, 0.1), xs = [-L / 2 + pw / 2, L / 2 - pw / 2];
  if (ch.type === 'queue_rail') {
    const rh = clamp(0.05 * H, 0.04, 0.05), pt = H - rh;
    for (const [i, x] of xs.entries()) {
      footing(F, `foot_${i ? 'r' : 'l'}`, { at: [x, 0, 0], w: 3.4 * pw, h: 0.04, kind: 'lower' });
      post(F, `post_${i ? 'r' : 'l'}`, { base: [x, 0.04 - SINK, 0], h: pt - 0.04 + 2 * SINK, w: pw, section: F.language === 'industrial' ? 'square' : 'round', kind: 'frame' });
    }
    bar(F, 'rail', { path: [[xs[0], pt + rh / 2, 0], [xs[1], pt + rh / 2, 0]], w: rh, h: rh, side: [0, 0, 1], kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
    // the belt: a band between the posts below the rail (an accent strip, lit in a sleek or rounded language)
    const bt = 0.012, bh = clamp(0.1 * H, 0.06, 0.1), r = F.language === 'industrial' ? pw / 2 : pw / 2 - (0.5 * bt) ** 2 / pw;
    const belt = F.block('belt', { w: xs[1] - xs[0] - 2 * r + 2 * SINK, h: bh, d: bt, at: [0, pt - 0.12 - bh, 0], kind: ch.top === 'domed' ? 'light' : 'control', tier: 'medium' });
    if (ch.top === 'domed') glowStrength(F, belt, 2);
    F.plate('tag', { face: 'front', c: [0, pt - 0.12 - bh / 2, bt / 2], size: [Math.min(0.24, 0.25 * L), 0.7 * bh], t: 0.004, kind: ch.top === 'domed' ? 'control' : 'trim', tier: 'small' });
    return;
  }
  // glass infill: a kick shoe the whole length (its section in the language), posts on it at the ends (with a
  // plinth base; else a frameless run), the glass between, a handrail on the posts / on the glass
  const shoe = clamp(0.2 * H, 0.15, 0.24), hr = clamp(0.06 * H, 0.05, 0.07), gt = 0.016, sd = 0.1;
  const rw = F.language === 'sleek' ? 1.7 * hr : F.language === 'rounded' ? 1.15 * hr : hr, rh = F.language === 'sleek' ? 0.6 * hr : rw;
  const ends = plinth;
  body(F, 'shoe', { at: [0, 0, 0], w: L, d: sd, h: shoe, kind: 'lower' });
  glowStrength(F, F.plate('glow', { face: 'front', c: [0, 0.55 * shoe, sd / 2], size: [2 * flatHalf(F, L, sd) - 0.08, 0.025], t: 0.005, kind: 'light', tier: 'small' }), 2.2);
  const top = H - rh;
  if (ends) for (const [i, x] of xs.entries()) post(F, `post_${i ? 'r' : 'l'}`, { base: [x, shoe - SINK, 0], h: top - shoe + 2 * SINK, w: pw, kind: 'frame' });
  const r = ends ? (POST_HALF[F.language] ?? 0.5) * pw : 0;
  const x0 = ends ? xs[0] + r - SINK : -L / 2 + 0.03, x1 = ends ? xs[1] - r + SINK : L / 2 - 0.03;
  const ym = shoe + 0.5 * (top - shoe), mr = 0.035;
  F.block('panel', { w: x1 - x0, h: ym - shoe + SINK, d: gt, at: [(x0 + x1) / 2, shoe - SINK, 0], kind: 'lower', tier: 'large' });
  F.block('mid_rail', { w: x1 - x0, h: mr, d: 0.04, at: [(x0 + x1) / 2, ym, 0], kind: 'control', tier: 'medium' });
  F.block('glass', { w: x1 - x0, h: top - ym - mr + SINK, d: gt, at: [(x0 + x1) / 2, ym + mr - SINK, 0], kind: 'glass', tier: 'large' });
  const rx0 = ends ? xs[0] : x0 + rw / 2, rx1 = ends ? xs[1] : x1 - rw / 2;
  bar(F, 'handrail', { path: [[rx0, top + rh / 2, 0], [rx1, top + rh / 2, 0]], w: rw, h: rh, side: [0, 0, 1], kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
}
/** Half-width (x pw) of a post section along x where a thin panel meets it (sleek lens posts are 0.7 wide). */
const POST_HALF = { sleek: 0.35, rounded: 0.5, angular: 0.5, industrial: 0.5 };
const barrier = {
  id: 'barrier',
  dress: 'barrier',
  version: 1,
  about: 'barrier: bollard, planter barrier with planting, queue rail with a belt, or a glass balustrade infill with a handrail (0.45-1.1 m)',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the barrier', options: { bollard: 'bollard with a lit band (0.8-1.1 m)', planter: 'planter box with planting (0.45-0.9 m)', queue_rail: 'two posts, a rail and a belt', glass_infill: 'glass balustrade panel with a handrail (1.0-1.1 m)' } },
    top: { decide: 'free', about: 'the top / accent', options: { domed: 'a domed top (a lit belt, fuller planting)', flat: 'a flat top', band: 'an accent band or rail' } },
    base: { decide: 'free', about: 'the foot', options: { plinth: 'a plinth (end posts on glass)', flush: 'straight to the floor (a lit kick line)' } },
  },
  params: {
    height: { min: 0.45, max: 1.1, unit: 'm', about: 'height' },
    width: { min: 0.18, max: 0.3, unit: 'x height', about: 'post section' },
    length: { min: 0.9, max: 2.4, unit: 'm', about: 'run length (planter, rail, glass)' },
  },
  constraints: heightRule('barrier', BARRIER_H),
  example: { language: 'rounded', type: 'bollard', top: 'domed', base: 'plinth', height: 0.95 },
  layout: barrierLayout,
  build: barrierBuild,
};

// ---------------------------------------------------------------- utility
const UTILITY_H = { bin: [0.8, 1.1], recycling: [0.8, 1.05], service_post: [0.6, 1.0], vent: [0.5, 1.2], hatch: [0.08, 0.2] };
function utilityLayout(P, ch) {
  const H = P.height, w = ch.type === 'hatch' ? P.size : ch.type === 'vent' ? clamp(P.size, 0.5, 1.2) : clamp(P.width * H, 0.3, 0.6);
  const W = ch.type === 'recycling' ? 3 * w + 0.12 : w, D = ch.type === 'hatch' ? P.size : ch.type === 'vent' ? 0.7 * w : ch.type === 'service_post' ? 0.75 * w : 0.85 * w;
  return { H, w, W, D, anchors: {}, boxes: {}, normals: {}, com: [0, 0.4 * H, 0], support: { min: [-W / 2, -D / 2], max: [W / 2, D / 2] } };
}
/** One bin: a plinth, the body, a lit ring, a lid in the slot's shape with a dark mouth on the front. */
function oneBin(F, n, { x, w, d, H, lid, kind = 'shell', lidKind = 'trim' }) {
  const ph = clamp(0.07 * H, 0.04, 0.07), lh = clamp(0.16 * H, 0.1, 0.18), gh = 0.035, bh = H - ph - lh - gh;
  body(F, `${n}_plinth`, { at: [x, 0, 0], w: 0.9 * w, d: 0.9 * d, h: ph, kind: 'recess', tier: 'medium' });
  body(F, `${n}_body`, { at: [x, ph, 0], w, d, h: bh, kind });
  glowStrength(F, body(F, `${n}_glow`, { at: [x, ph + bh, 0], w: (lid === 'domed' ? 1.04 : 0.94) * w, d: (lid === 'domed' ? 1.04 : 0.94) * d, h: gh, kind: 'light', tier: 'small' }), 2);
  const y = ph + bh + gh;
  if (lid === 'domed') F.column(`${n}_lid`, { base: [x, y, 0], h: lh, w: 0.95 * w, d: 0.95 * d, profile: [[0, 1], [1, 0.7]], caps: { start: 'flat', end: 'round' }, cap: 0.5 * lh, rings: 2, ease: false, kind: lidKind, tier: 'medium' });
  else body(F, `${n}_lid`, { at: [x, y, 0], w: 1.04 * w, d: 1.04 * d, h: lh, kind: lidKind, tier: 'medium' });
  // the mouth: a dark recess plate on the lid's flat front
  const fh = flatHalf(F, 1.04 * w, 1.04 * d);
  if (lid !== 'domed') F.plate(`${n}_mouth`, { face: 'front', c: [x, y + 0.55 * lh, 0.52 * d], size: [Math.min(1.2 * fh, 0.7 * w), 0.4 * lh], t: 0.006, kind: 'recess', tier: 'small' });
  else F.plate(`${n}_mouth`, { face: 'front', c: [x, ph + 0.82 * bh, d / 2], size: [Math.min(1.2 * flatHalf(F, w, d), 0.6 * w), 0.12 * bh], t: 0.006, kind: 'recess', tier: 'small' });
}
function utilityBuild(F, P, ch, X) {
  const { H, w, W, D } = X;
  if (ch.type === 'bin') return oneBin(F, 'bin', { x: 0, w, d: D, H, lid: ch.top });
  if (ch.type === 'recycling') {
    // three bins on one plinth, their lids in three roles (sorted by colour)
    const ph = 0.05;
    body(F, 'plinth', { at: [0, 0, 0], w: W, d: D + 0.06, h: ph, kind: 'lower', tier: 'large' });
    [-1, 0, 1].forEach((k, i) => {
      const n = ['bin_a', 'bin_b', 'bin_c'][i], x = k * (w + 0.06);
      const ww = w, H1 = H - ph;
      const lh = clamp(0.16 * H1, 0.1, 0.18), gh = 0.03, bh = H1 - lh - gh;
      body(F, `${n}_body`, { at: [x, ph, 0], w: ww, d: D, h: bh, kind: 'shell' });
      glowStrength(F, body(F, `${n}_glow`, { at: [x, ph + bh, 0], w: 0.94 * ww, d: 0.94 * D, h: gh, kind: 'light', tier: 'small' }), 2);
      const y = ph + bh + gh;
      body(F, `${n}_lid`, { at: [x, y, 0], w: 1.02 * ww, d: 1.02 * D, h: lh, kind: ['control', 'frame', 'trim'][i], tier: 'medium' });
      F.plate(`${n}_mouth`, { face: 'top', c: [x, y + lh, 0.1 * D], size: [Math.min(0.5 * ww, 1.4 * flatHalf(F, ww, D)), 0.3 * D], t: 0.005, kind: 'recess', tier: 'small' });
    });
    return;
  }
  if (ch.type === 'service_post') {
    // a hydrant-like service post: a plinth, the body, a collar, a domed or flat head, a lit coupling panel
    const ph = clamp(0.08 * H, 0.05, 0.08), hh = clamp(0.18 * H, 0.1, 0.18), ch2 = 0.05, bh = H - ph - hh - ch2;
    footing(F, 'plinth', { w: 1.35 * w, h: ph, kind: 'lower' });
    body(F, 'body', { at: [0, ph - SINK, 0], w, d: D, h: bh + SINK, kind: 'shell' });
    body(F, 'collar', { at: [0, ph + bh, 0], w: 1.1 * w, d: 1.1 * D, h: ch2, kind: 'control', tier: 'medium' });
    if (ch.top === 'domed') hood(F, 'head', { at: [0, ph + bh + ch2, 0], w: 0.9 * Math.min(w, D), h: hh, top: 0.45, kind: 'shell' });
    else body(F, 'head', { at: [0, ph + bh + ch2, 0], w: 0.9 * w, d: 0.9 * D, h: hh, kind: 'shell', tier: 'medium' });
    const fh = flatHalf(F, w, D);
    F.pod('panel', { face: 'front', c: [0, ph + 0.62 * bh, D / 2], size: [Math.min(1.6 * fh, 0.6 * w), 0.3 * bh], t: 0.012, kind: 'frame', panel: 'light' });
    glowStrength(F, 'panel', 2);
    F.plate('hazard', { face: 'front', c: [0, ph + 0.2 * bh, D / 2], size: [Math.min(1.6 * fh, 0.6 * w), 0.06], t: 0.004, kind: 'hazard', tier: 'small' });
    return;
  }
  if (ch.type === 'vent') {
    // an intake cowl: a housing with a grille front and a hood leaning out over it
    const hh = clamp(0.2 * H, 0.1, 0.2), bh = H - hh;
    body(F, 'housing', { at: [0, 0, 0], w, d: D, h: bh, kind: 'shell' });
    const fh = flatHalf(F, w, D);
    F.grille('grille', { face: 'front', c: [0, 0.5 * bh, D / 2], size: [1.7 * fh, 0.55 * bh], slots: 5, t: 0.012 });
    glowStrength(F, F.plate('glow', { face: 'front', c: [0, 0.12 * bh, D / 2], size: [1.5 * fh, 0.025], t: 0.005, kind: 'light', tier: 'small' }), 2);
    F.plate('tag', { face: 'right', c: [w / 2, 0.7 * bh, 0], size: [Math.min(0.2, 0.5 * D - 0.06), 0.08], t: 0.005, kind: 'control', tier: 'small' });
    if (ch.top === 'domed') F.column('cowl', { base: [0, bh, 0], h: hh, w: 0.92 * w, d: 0.92 * D, profile: [[0, 1], [1, 0.6]], caps: { start: 'flat', end: 'round' }, cap: 0.5 * hh, rings: 2, ease: false, kind: 'trim', tier: 'medium' });
    else body(F, 'cowl', { at: [0, bh, 0], w: 1.06 * w, d: 1.06 * D, h: hh, kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
    return;
  }
  // hatch: a low frame, the lid on it with grip grooves, a lit rim, a hazard corner
  const fh = 0.4 * H;
  body(F, 'frame', { at: [0, 0, 0], w, d: D, h: fh, kind: 'lower' });
  glowStrength(F, F.plate('glow', { face: 'top', c: [0, fh, -0.5 * D + 0.04], size: [0.7 * w, 0.025], t: 0.004, kind: 'light', tier: 'small' }), 2);
  const lw = w - 0.12, ld = D - 0.14;
  F.block('lid', { w: lw, h: H - fh, d: ld, at: [0, fh, 0.02], kind: 'shell', tier: 'large', insets: [0.25, 0.65].map((t) => ({ face: 'top', rect: [0.2 * lw, t * ld, 0.6 * lw, 0.03], depth: 0.006 })) });
  F.plate('hazard', { face: 'top', c: [0.4 * lw, H, 0.02 + 0.4 * ld], size: [0.12 * lw, 0.12 * ld], t: 0.003, kind: 'hazard', tier: 'small' });
}
const utility = {
  id: 'utility',
  dress: 'utility',
  version: 1,
  about: 'street utility: litter bin, recycling trio, hydrant-like service post, vent / intake cowl, or a floor access hatch',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the piece', options: { bin: 'litter bin (0.8-1.1 m)', recycling: 'three bins on one plinth', service_post: 'hydrant-like service post (0.6-1 m)', vent: 'intake cowl with a grille', hatch: 'floor access hatch (0.08-0.2 m)' } },
    top: { decide: 'free', about: 'the lid / head', options: { domed: 'a domed lid', flat: 'a flat lid with a mouth', band: 'a flat accent lid' } },
  },
  params: {
    height: { min: 0.08, max: 1.2, unit: 'm', about: 'height' },
    width: { min: 0.42, max: 0.6, unit: 'x height', about: 'body width' },
    size: { min: 0.5, max: 1.2, unit: 'm', about: 'hatch / vent size' },
  },
  constraints: heightRule('utility', UTILITY_H),
  example: { language: 'industrial', type: 'bin', top: 'flat', height: 0.95 },
  layout: utilityLayout,
  build: utilityBuild,
};

// ---------------------------------------------------------------- shelter
/** Parasol canopy rise (share of its radius) per language: a steep cone, a soft dome, a low drum, a flat disc. */
const PARASOL_RISE = { angular: 0.42, rounded: 0.32, industrial: 0.24, sleek: 0.15 };
/** Canopy roof: how far an industrial fascia hangs under the front edge (x roof thickness). */
const FASCIA = { industrial: 0.6 };
function shelterLayout(P, ch) {
  const H = P.height, L = P.length, D = clamp(P.depth * L, 1.2, 3.2), roofT = clamp(0.06 * H, 0.12, 0.22), p = P.post;
  const R = ch.type === 'parasol' ? clamp(0.5 * Math.min(L, 3.2), 1, 1.6) : 0;
  const hc = (PARASOL_RISE[ch.language] ?? 0.3) * R * (ch.roof === 'swept' ? 0.7 : 1), t = 0.03;
  const beam = 0.2, slat = Math.max(0.06, 0.5 * roofT);
  const clear = ch.type === 'parasol' ? H - hc - t : ch.type === 'pergola' ? H - slat - beam : H - roofT * (1 + (FASCIA[ch.language] ?? 0));
  const hw = ch.type === 'parasol' ? R : L / 2, hd = ch.type === 'parasol' ? R : D / 2;
  return { H, L, D, roofT, p, R, hc, t, beam, slat, clear, anchors: {}, boxes: {}, normals: {}, com: [0, 0.5 * H, 0], support: { min: [-hw, -hd], max: [hw, hd] } };
}
const pts = (P) => P.map(([a, b, r]) => (r ? [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4, { r: Math.round(r * 1e4) / 1e4 }] : [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4]));
function shelterBuild(F, P, ch, X) {
  const { H, L, D, roofT, p } = X, lang = F.language;
  if (ch.type === 'parasol') {
    // a weighted base, a pole broken by a small round table, a turned canopy (4, 6 or many sides; its rise in
    // the language), a lit hub under it and a finial on top
    const { R, hc, t } = X, ph = H - hc - t, pr = Math.max(0.025, 0.4 * p);
    const sides = ch.roof === 'flat' ? 12 : ch.roof === 'swept' ? 16 : 28; // (12 facets: each turns 30 deg, under the crease angle: no razor ridges)
    footing(F, 'base', { w: 0.6, h: 0.08, kind: 'control' });
    const ty = 0.72, tt = 0.035, ri = 0.12 * R, hu = hc - (hc / R) * ri; // the underside over the axis
    const yu = ph + hu, hubL = 0.12, hubR = Math.min(0.8 * ri, 2 * pr);
    F.round('pole', { from: [0, 0.08 - SINK, 0], axis: 'y', r: pr, len: ty - 0.08 + 2 * SINK, kind: 'frame', tier: 'large' });
    let y = ty;
    if (ch.back !== 'open') { F.head('table', { from: [0, ty, 0], axis: 'y', profile: [[0, 0], [0.4, 0], [0.4, tt], [0, tt]], kind: 'shell', tier: 'large', fillet: 0.008 }); y = ty + tt; }
    F.round('pole_upper', { from: [0, y - SINK, 0], axis: 'y', r: pr, len: yu - hubL - y + 2 * SINK, kind: 'frame', tier: 'large' });
    glowStrength(F, F.round('hub', { from: [0, yu - hubL, 0], axis: 'y', r: hubR, len: hubL + SINK, kind: 'light', tier: 'small' }), 2.4);
    const mid = lang === 'rounded' ? [[0.55 * R, t + 0.62 * hc]] : lang === 'industrial' ? [[0.22 * R, hc + t]] : [];
    F.head('canopy', { from: [0, ph, 0], axis: 'y', profile: [[0, hc + t], ...mid, [R, t], [R, 0], [ri, hu], [0, hu]], kind: 'shell', tier: 'large', fillet: 0.012, sides });
    hood(F, 'finial', { at: [0, ph + hc + t - SINK, 0], w: 0.1, h: 0.08, top: 0.4, kind: 'control', tier: 'small' });
    return;
  }
  if (ch.type === 'pergola') {
    // four posts, two beams along x (their section in the language: chamfered, rounded, an I-beam, a tall
    // lens), slats across on the beams, a lit line on the front beam
    const bh = X.beam, sh = X.slat, pt = H - sh - bh, bd = 0.14;
    const xs = [-L / 2 + p, L / 2 - p], zs = [-D / 2 + p, D / 2 - p];
    for (const x of xs) for (const z of zs) {
      const n = `${x < 0 ? 'l' : 'r'}${z < 0 ? 'b' : 'f'}`;
      footing(F, `foot_${n}`, { at: [x, 0, z], w: 2.4 * p, h: 0.08, kind: 'control' });
      post(F, `post_${n}`, { base: [x, 0.08 - SINK, z], h: pt - 0.08 + 2 * SINK, w: p, kind: 'frame' });
    }
    const sec = lang === 'industrial'
      ? [[-bd / 2, 0], [bd / 2, 0], [bd / 2, 0.025], [0.015, 0.025], [0.015, bh - 0.025], [bd / 2, bh - 0.025], [bd / 2, bh], [-bd / 2, bh], [-bd / 2, bh - 0.025], [-0.015, bh - 0.025], [-0.015, 0.025], [-bd / 2, 0.025]]
      : lang === 'angular' ? [[-bd / 2 + 0.03, 0], [bd / 2 - 0.03, 0], [bd / 2, 0.04], [bd / 2, bh], [-bd / 2, bh], [-bd / 2, 0.04]]
        : lang === 'sleek' ? [[-0.035, 0, 0.02], [0.035, 0, 0.02], [0.035, bh, 0.03], [-0.035, bh, 0.03]]
          : [[-bd / 2, 0, 0.04], [bd / 2, 0, 0.04], [bd / 2, bh, 0.04], [-bd / 2, bh, 0.04]];
    const bw = lang === 'sleek' ? 0.07 : bd;
    for (const z of zs) F.part({ type: 'shape', name: `beam_${z < 0 ? 'b' : 'f'}`, plane: 'zy', points: pts(sec.map(([a, b, r]) => [a + z, b, r ?? (lang === 'industrial' ? 0.004 : 0.01)])), d: L, at: [0, pt, 0] }, { kind: 'frame', tier: 'large', thin: lang === 'industrial' ? 0.025 : bw });
    if (lang === 'industrial') glowStrength(F, F.plate('glow', { face: 'bottom', c: [0, pt, zs[1]], size: [L - 2 * p - 0.3, 0.035], t: 0.006, kind: 'light', tier: 'small' }), 2.2);
    else glowStrength(F, F.plate('glow', { face: 'front', c: [0, pt + 0.5 * bh, zs[1] + bw / 2], size: [L - 2 * p - 0.3, 0.035], t: 0.006, kind: 'light', tier: 'small' }), 2.2);
    // slats: their count and section from the roof slot and the language
    const dense = { industrial: 1.4, angular: 1, rounded: 0.8, sleek: 1 }[lang] ?? 1;
    const n = Math.max(3, Math.round((L / (ch.roof === 'flat' ? 0.5 : 0.35)) * dense));
    const sw = lang === 'sleek' ? 0.04 : ch.roof === 'swept' ? 0.07 : 0.1, shh = lang === 'sleek' ? 1.6 * sh : sh, step = (L - 0.2) / (n - 1);
    const so = lang === 'rounded' ? [[-sw / 2, 0, 0.3 * sw], [sw / 2, 0, 0.3 * sw], [sw / 2, shh, 0.45 * sw], [-sw / 2, shh, 0.45 * sw]] : lang === 'angular' ? [[-sw / 2, 0], [sw / 2, 0], [sw / 2, 0.6 * shh], [0, shh], [-sw / 2, 0.6 * shh]] : [[-sw / 2, 0], [sw / 2, 0], [sw / 2, shh], [-sw / 2, shh]];
    F.part({ type: 'shape', name: 'battens', plane: 'xy', points: pts(so.map(([a, b, r]) => [a, b, r ?? 0.008])), d: D + 0.2, at: [-L / 2 + 0.1, pt + bh, 0] }, { kind: ch.roof === 'swept' ? 'shell' : 'trim', tier: 'medium', thin: Math.min(sw, shh) });
    F.parts[F.parts.length - 1].array = { count: n, step: [Math.round(step * 1e5) / 1e5, 0, 0] };
    return;
  }
  // canopy: back posts, a roof cantilevered to the front (its side profile in the language: a raked wedge, a
  // soft thick slab, a slab with a hanging fascia, a thin blade rising to its tip), a back screen and a seat
  const zb = -D / 2 + 0.2, pt = H - roofT;
  const xs = [-L / 2 + 0.3, L / 2 - 0.3];
  for (const x of xs) {
    footing(F, `foot_${x < 0 ? 'l' : 'r'}`, { at: [x, 0, zb], w: 2.4 * p, h: 0.08, kind: 'control' });
    post(F, `post_${x < 0 ? 'l' : 'r'}`, { base: [x, 0.08 - SINK, zb], h: pt - 0.08 + 2 * SINK, w: p, kind: 'frame' });
  }
  const z0 = -D / 2 - 0.02, z1 = D / 2, T = roofT, zm = zb + 0.7;
  const prof = lang === 'angular' ? [[z0, 0], [z1, 0], [z1, 0.4 * T], [z0, T]]
    : lang === 'rounded' ? [[z0, 0, 0.3 * T], [z1, 0, 0.45 * T], [z1, 1.2 * T, 0.5 * T], [z0, 1.2 * T, 0.3 * T]]
      : lang === 'industrial' ? [[z0, 0], [z1 - 0.08, 0], [z1 - 0.08, -FASCIA.industrial * T], [z1, -FASCIA.industrial * T], [z1, T], [z0, T]]
        : [[z0, 0], [zm, 0], [z1, 0.35 * T, 0.05], [z1 + 0.15, 0.6 * T, 0.04], [z0, 0.7 * T]];
  F.part({ type: 'shape', name: 'roof', plane: 'zy', points: pts(prof.map(([a, b, r]) => [a, b, r ?? 0.015])), d: L, at: [0, pt, 0] }, { kind: 'shell', tier: 'large', thin: 0.5 * T });
  glowStrength(F, F.plate('glow', { face: 'bottom', c: [0, pt, zb + 0.4], size: [L - 0.4, 0.05], t: 0.006, kind: 'light', tier: 'small' }), 2.4);
  if (ch.back !== 'open') {
    // the screen stands behind the posts, touching them; its top meets the roof
    const st = 0.03, pd = (lang === 'sleek' ? 1.25 : 1) * p, zs = zb - pd / 2 - st / 2, sy = 0.25;
    if (ch.back === 'glass') {
      const g0 = 1.15, g1 = pt - 0.55;
      F.block('screen', { w: L - 0.2, h: g0 - sy, d: st, at: [0, sy, zs], kind: 'lower', tier: 'large' });
      F.block('glass', { w: L - 0.2, h: g1 - g0, d: st, at: [0, g0, zs], kind: 'glass', tier: 'large' });
      F.block('screen_head', { w: L - 0.2, h: pt - g1, d: st, at: [0, g1, zs], kind: 'lower', tier: 'large' });
    } else F.block('screen', { w: L - 0.2, h: pt - sy, d: st, at: [0, sy, zs], kind: 'lower', tier: 'large' });
    // the seat on the screen's front, on two brackets
    const sd = 0.36, sh2 = 0.05, sy2 = 0.45 - sh2, zf = zs + st / 2;
    const sx = (xs[1] - xs[0]) - p - 0.1;
    for (const x of [-0.3 * sx, 0.3 * sx]) F.block(`bracket_${x < 0 ? 'l' : 'r'}`, { w: 0.06, h: sy2, d: 0.08, at: [x, 0, zf + 0.04], kind: 'frame', tier: 'medium' });
    F.block('seat', { w: sx, h: sh2, d: sd, at: [0, sy2, zf + sd / 2], kind: 'control', tier: 'medium' });
  }
}
const shelter = {
  id: 'shelter',
  dress: 'shelter',
  version: 1,
  about: 'shelter: bus-stop-like canopy with a back screen and a seat, pergola module, or parasol over a small table (2.3 m head room)',
  class: 'prop',
  drive: 'height',
  slots: {
    type: { decide: 'required', about: 'the shelter', options: { canopy: 'cantilevered roof on back posts, screen and seat', pergola: 'four posts, beams and slats', parasol: 'parasol over a small table' } },
    roof: { decide: 'free', about: 'the roof character', options: { flat: 'flat / square (four-sided parasol, wide slats)', swept: 'swept / hexagonal (six-sided parasol, fine slats)', round: 'soft / round (round parasol)' } },
    back: { decide: 'free', about: 'the back / the table', options: { glass: 'glass back screen', solid: 'solid back screen', open: 'open (no screen, no parasol table)' } },
  },
  params: {
    height: { min: 2.6, max: 3.6, unit: 'm', about: 'overall height' },
    length: { min: 2.4, max: 5, unit: 'm', about: 'length (parasol: span)' },
    depth: { min: 0.35, max: 0.7, unit: 'ratio', about: 'depth (x length)' },
    post: { min: 0.08, max: 0.16, unit: 'm', about: 'post section' },
  },
  constraints: [
    { id: 'headroom', kind: 'value', about: 'head room under the roof (at least 2.3 m clear)', slots: ['type'], free: ['height'], min: 2.3, unit: 'm', value: (X) => X.clear },
  ],
  example: { language: 'sleek', type: 'canopy', roof: 'swept', back: 'solid', height: 2.9 },
  layout: shelterLayout,
  build: shelterBuild,
};

export default [barrier, utility, shelter];
