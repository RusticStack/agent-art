// Set dressing (E5): street furniture that guards, serves and shelters. Three archetypes:
//   barrier  bollard (0.8-1.1 m), planter barrier with planting, queue rail (posts + belt), glass
//            balustrade infill (1.0-1.1 m) with a handrail
//   utility  bin (0.8-1.1 m), recycling trio, service post (hydrant-like), vent / intake cowl, access hatch
//   shelter  bus-stop-like canopy with a seat, pergola module, parasol over a small table (head room 2.3 m)
// Frame: metres, y up, +z the front (the side people use), the floor at y = 0. Each body is one part per
// physical form; lit accents are emissive parts (role emissive) the night presets find.
import { SINK, clamp, post, footing, glowStrength, warmGlow, WARM, bar, hood, chamferRect } from './common.js';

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
    // a long planter box in the language (a flared chamfered trough, a bellied tub, a box on feet with a gap under
    // it, a long low case on a shadow plinth), an accent band under the rim, the rim, a soil bed. The planting is
    // placed by the scene at the socket "planting" (real plants: plant parts in a prop read razor sharp)
    const L0 = F.language, legs = L0 === 'industrial', kick = legs ? clamp(0.14 * H, 0.08, 0.12) : plinth ? clamp(0.12 * H, 0.06, 0.1) : 0;
    if (legs) for (const sx of [-1, 1]) for (const sz of [-1, 1]) F.block(`foot_${sx < 0 ? 'l' : 'r'}${sz < 0 ? 'b' : 'f'}`, { w: 0.08, h: kick + SINK, d: 0.08, at: [sx * (L / 2 - 0.1), 0, sz * (D / 2 - 0.08)], kind: 'recess', tier: 'small' });
    else if (plinth) body(F, 'plinth', { at: [0, 0, 0], w: L - 0.12, d: D - 0.1, h: kick + SINK, kind: 'recess', tier: 'medium' });
    const rimH = clamp(0.08 * H, 0.04, 0.07), bandH = clamp(0.1 * H, 0.05, 0.08), bodyH = H - kick - rimH - bandH;
    const top = L0 === 'angular' ? 1.12 : L0 === 'rounded' ? 1.06 : 1;
    if (L0 === 'angular') F.part({ type: 'shape', name: 'body', plane: 'xz', points: chamferRect(L, D, 0.18, Math.max(0.002, 0.03 * D)), d: bodyH, at: [0, kick - (kick ? SINK : 0), 0], scale_end: [1 + (top - 1) * D / L, top] }, { kind: 'shell', tier: 'large', thin: Math.min(D, bodyH) });
    else if (L0 === 'rounded') F.oval('body', { at: [0, kick - (kick ? SINK : 0), 0], w: L, d: D, h: bodyH, scale: [1 + (top - 1) * D / L, top], r: 0.42, kind: 'shell', tier: 'large' });
    else body(F, 'body', { at: [0, kick - (kick ? SINK : 0), 0], w: L, d: D, h: bodyH, kind: 'shell', ...(legs ? { insets: [0.05, 0.53].map((f) => ({ face: 'front', rect: [f * L, 0.12 * bodyH, 0.42 * L, 0.76 * bodyH], depth: 0.01 })) } : {}) });
    const Lt = L + (top - 1) * D, Dt = top * D; // the top section
    if (L0 === 'sleek' && !plinth) glowStrength(F, F.plate('glow', { face: 'front', c: [0, kick + 0.18 * bodyH, D / 2], size: [2 * flatHalf(F, L, D) - 0.06, 0.03], t: 0.006, kind: 'light', tier: 'small' }), 2.2);
    // the band course under the rim carries the accent as a strip on each long face (a whole accent slab counts
    // its hidden top and underside too and goes over a project's accent share)
    body(F, 'band', { at: [0, H - rimH - bandH - SINK, 0], w: Lt + 0.02, d: Dt + 0.02, h: bandH + SINK, kind: 'trim', tier: 'medium' });
    for (const s of [-1, 1]) F.plate(`accent_${s < 0 ? 'b' : 'f'}`, { face: s < 0 ? 'back' : 'front', c: [0, H - rimH - bandH / 2, s * (Dt + 0.02) / 2], size: [2 * flatHalf(F, Lt + 0.02, Dt + 0.02) - 0.04, bandH - 0.016], t: 0.006, kind: 'control', tier: 'small' });
    body(F, 'rim', { at: [0, H - rimH - SINK, 0], w: Lt + 0.05, d: Dt + 0.05, h: rimH + SINK, kind: ch.top === 'band' ? 'frame' : 'trim', tier: 'medium' });
    F.plate('soil', { face: 'top', c: [0, H, 0], size: [Lt - 0.1, Dt - 0.1], t: 0.012, kind: 'recess', tier: 'medium' });
    F.socket('planting', [0, H + 0.012, 0], [0, 1, 0], undefined, { size: [Math.round((Lt - 0.1) * 1e4) / 1e4, Math.round((Dt - 0.1) * 1e4) / 1e4] });
    return;
  }
  // queue rail and glass infill: two end posts
  const pw = clamp(0.5 * w, 0.06, 0.1), xs = [-L / 2 + pw / 2, L / 2 - pw / 2], L0 = F.language;
  /** A post finial in the language standing on y: a pyramid point, a ball, a square cap, a lit tip. */
  const finial = (n, x, y, s) => {
    if (L0 === 'angular') return hood(F, n, { at: [x, y - SINK, 0], w: 1.3 * s, h: 0.5 * s, kind: 'trim', tier: 'small' });
    if (L0 === 'rounded') return F.dome(n, { at: [x, y - SINK, 0], r: 0.75 * s, h: 0.75 * s, kind: 'trim', tier: 'small' });
    if (L0 === 'industrial') return F.block(n, { w: 1.4 * s, h: 0.35 * s, d: 1.4 * s, at: [x, y - SINK, 0], kind: 'trim', tier: 'small' });
    return glowStrength(F, F.round(n, { from: [x, y - SINK, 0], axis: 'y', r: 0.4 * s, len: 0.5 * s, kind: 'light', tier: 'small' }), 2.2);
  };
  if (ch.type === 'queue_rail') {
    const rh = clamp(0.05 * H, 0.04, 0.05), pt = H - rh, fin = 0.9 * pw, rAt = (y) => (pw / 2) * (L0 === 'sleek' ? 1 - (0.3 * (y - 0.04)) / (H - 0.04) : 1), r0 = rAt(pt - 0.06); // (a sleek post tapers to 0.7)
    for (const [i, x] of xs.entries()) {
      // the foot: a turned weighted disc (round languages), a chamfered plate, a cross of two bars (industrial)
      if (L0 === 'industrial') for (const [j, a] of [0, 90].entries()) F.block(`foot_${i ? 'r' : 'l'}${j ? '_b' : ''}`, { w: 3.6 * pw, h: 0.035, d: 0.7 * pw, at: [x, j * 0.035 - (j ? SINK : 0), 0], kind: 'lower', tier: 'small', rotate: [0, a, 0] });
      else footing(F, `foot_${i ? 'r' : 'l'}`, { at: [x, 0, 0], w: (L0 === 'rounded' ? 4 : 3.4) * pw, h: L0 === 'rounded' ? 0.06 : 0.04, kind: 'lower' });
      const y0 = L0 === 'industrial' ? 0.07 : L0 === 'rounded' ? 0.06 : 0.04;
      post(F, `post_${i ? 'r' : 'l'}`, { base: [x, y0 - SINK, 0], h: H - y0 + 2 * SINK, w: pw, top: L0 === 'sleek' ? 0.7 : 1, section: L0 === 'industrial' ? 'square' : 'round', kind: 'frame' });
      finial(`finial_${i ? 'r' : 'l'}`, x, H, fin);
    }
    bar(F, 'rail', { path: [[xs[0] + r0 + rh / 2 - SINK, pt + rh / 2 - 0.06, 0], [xs[1] - r0 - rh / 2 + SINK, pt + rh / 2 - 0.06, 0]], w: rh, h: rh, side: [0, 0, 1], kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
    // the belt: a band between the posts below the rail (an accent strip, lit when domed); sleek: a sagging belt
    const bt = 0.012, bh = clamp(0.1 * H, 0.06, 0.1), yb = pt - 0.18 - bh, r = L0 === 'industrial' ? pw / 2 : rAt(yb + bh) - (0.5 * bt) ** 2 / pw;
    let belt;
    belt = F.block('belt', { w: xs[1] - xs[0] - 2 * r + 2 * SINK, h: bh, d: bt, at: [0, yb, 0], kind: ch.top === 'domed' ? 'light' : 'control', tier: 'medium' });
    if (ch.top === 'domed') glowStrength(F, belt, 2);
    F.plate('tag', { face: 'front', c: [0, yb + bh / 2, bt / 2], size: [Math.min(0.24, 0.25 * L), 0.7 * bh], t: 0.004, kind: ch.top === 'domed' ? 'control' : 'trim', tier: 'small' });
    return;
  }
  // glass infill: a kick shoe the whole length (its section in the language), posts on it (the ends with a plinth
  // base, a middle post too in the industrial language; sleek is always frameless), the glass between, a handrail
  const shoe = clamp(0.2 * H, 0.15, 0.24), hr = clamp(0.06 * H, 0.05, 0.07), gt = 0.016, sd = 0.1;
  const rw = L0 === 'sleek' ? 1.7 * hr : L0 === 'rounded' ? 1.15 * hr : hr, rh = L0 === 'sleek' ? 0.6 * hr : rw;
  const ends = plinth && L0 !== 'sleek';
  if (L0 === 'angular') F.part({ type: 'shape', name: 'shoe', plane: 'zy', points: pts([[-sd / 2, 0], [sd / 2, 0], [sd / 2, 0.6 * shoe], [0.15 * sd, shoe], [-sd / 2, shoe]].map(([a, b]) => [a, b, 0.004])), d: L, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: 0.5 * sd });
  else body(F, 'shoe', { at: [0, 0, 0], w: L, d: L0 === 'sleek' ? 1.6 * sd : sd, h: L0 === 'sleek' ? 0.6 * shoe : shoe, kind: 'lower' });
  const shoeTop = L0 === 'sleek' ? 0.6 * shoe : shoe;
  if (L0 !== 'angular') glowStrength(F, F.plate('glow', { face: 'front', c: [0, 0.55 * shoeTop, (L0 === 'sleek' ? 1.6 : 1) * sd / 2], size: [2 * flatHalf(F, L, (L0 === 'sleek' ? 1.6 : 1) * sd) - 0.08, 0.025], t: 0.005, kind: 'light', tier: 'small' }), 2.2);
  const top = H - rh;
  const postXs = ends ? (L0 === 'industrial' ? [xs[0], 0, xs[1]] : xs) : [];
  for (const [i, x] of postXs.entries()) post(F, `post_${['l', 'm', 'r'][postXs.length === 2 ? 2 * i : i]}`, { base: [x, shoeTop - SINK, 0], h: top - shoeTop + 2 * SINK + (L0 === 'rounded' || L0 === 'angular' ? rh : 0), w: pw, kind: 'frame' });
  if (ends && (L0 === 'rounded' || L0 === 'angular')) for (const [i, x] of xs.entries()) finial(`finial_${i ? 'r' : 'l'}`, x, H + SINK, 0.9 * pw);
  const r = ends ? (POST_HALF[L0] ?? 0.5) * pw : 0;
  const x0 = ends ? xs[0] + r - SINK : -L / 2 + 0.03, x1 = ends ? xs[1] - r + SINK : L / 2 - 0.03;
  const ym = shoeTop + 0.5 * (top - shoeTop), mr = 0.035;
  // (a middle post splits the panels: two runs)
  const runs = postXs.length === 3 ? [[x0, -r + SINK], [r - SINK, x1]] : [[x0, x1]];
  for (const [k, [a, b]] of runs.entries()) {
    const sfx = runs.length > 1 ? `_${k + 1}` : '';
    F.block(`panel${sfx}`, { w: b - a, h: ym - shoeTop + SINK, d: gt, at: [(a + b) / 2, shoeTop - SINK, 0], kind: 'lower', tier: 'large' });
    F.block(`mid_rail${sfx}`, { w: b - a, h: mr, d: 0.04, at: [(a + b) / 2, ym, 0], kind: 'control', tier: 'medium' });
    F.block(`glass${sfx}`, { w: b - a, h: top - ym - mr + SINK, d: gt, at: [(a + b) / 2, ym + mr - SINK, 0], kind: 'glass', tier: 'large' });
  }
  // the handrail: on the post tops (end to end), or between the posts below their finials (rounded, angular)
  const inner = ends && (L0 === 'rounded' || L0 === 'angular');
  const cl = 0.5 * Math.min(rw, rh), rx0 = inner ? xs[0] + r + cl - SINK : ends ? xs[0] : x0 + rw / 2, rx1 = inner ? xs[1] - r - cl + SINK : ends ? xs[1] : x1 - rw / 2;
  bar(F, 'handrail', { path: [[rx0, top + rh / 2, 0], [rx1, top + rh / 2, 0]], w: rw, h: rh, side: [0, 0, 1], kind: ch.top === 'band' ? 'control' : 'trim', tier: 'medium' });
}
/** Half-width (x pw) of a post section along x where a thin panel meets it (sleek lens posts are 0.7 wide). */
const POST_HALF = { sleek: 0.35, rounded: 0.5, angular: 0.5, industrial: 0.5 };
const barrier = {
  id: 'barrier',
  dress: 'barrier',
  version: 2,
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
/** A tapered upright body in the language (top: the scale of the top section): rounded / sleek an oval loft, angular a chamfered extrusion, industrial a straight box. */
function vbody(F, name, { at, w, d, h, top = 1, kind = 'shell', tier = 'large' }) {
  if (F.language === 'rounded' || F.language === 'sleek') return F.oval(name, { at, w, d, h, scale: top, r: F.language === 'sleek' ? 0.46 : 0.42, kind, tier });
  if (F.language === 'angular') return F.part({ type: 'shape', name, plane: 'xz', points: chamferRect(w, d, 0.22, Math.max(0.002, 0.03 * Math.min(w, d))), d: h, at, ...(top !== 1 ? { scale_end: [top, top] } : {}) }, { kind, tier, thin: Math.min(w, d, h) });
  return F.block(name, { w, h, d, at, kind, tier });
}
/** Per language: how a bin body tapers (top / bottom width), its lid and its foot. */
const BIN = { angular: { top: 1.12, lid: 'raked', foot: 'plinth' }, rounded: { top: 0.9, lid: 'dome', foot: 'plinth' }, industrial: { top: 1, lid: 'flap', foot: 'legs' }, sleek: { top: 0.84, lid: 'cut', foot: 'shadow' } };
/**
 * One bin: a foot (plinth, legs or a recessed shadow gap), the body, an accent ring, a lid in the language (a raked
 * hood with a letterbox mouth, a dome with a round mouth, a flat lid with a raised flap, a sloped cut with a slot)
 * and panel lines. mouth: slot | round | square (recycling sorts by its mouths).
 */
function oneBin(F, n, { x, y0 = 0, w, d, H, lid: top, mouth = null, kind = 'shell', ringKind = 'control' }) {
  const L = F.language, B = BIN[L] || BIN.angular;
  const fh = clamp(0.07 * H, 0.04, 0.07), lh = clamp(0.17 * H, 0.11, 0.19), rh = clamp(0.045 * H, 0.03, 0.05), bh = H - fh - lh - rh;
  // the foot (two runners, front and back, not four legs: a row of bins on legs reads noisy in the calm presets)
  if (B.foot === 'legs') for (const sz of [-1, 1]) F.block(`${n}_leg_${sz < 0 ? 'b' : 'f'}`, { w: 0.88 * w, h: fh + SINK, d: 0.08 * d, at: [x, y0, sz * 0.4 * d], kind: 'recess', tier: 'small' });
  else vbody(F, `${n}_plinth`, { at: [x, y0, 0], w: (B.foot === 'shadow' ? 0.72 : 1.06) * w, d: (B.foot === 'shadow' ? 0.72 : 1.06) * d, h: fh + SINK, kind: B.foot === 'shadow' ? 'recess' : 'lower', tier: 'medium' });
  // the body (tapered in the language) and its panel lines
  vbody(F, `${n}_body`, { at: [x, y0 + fh, 0], w, d, h: bh, top: B.top, kind });
  const tw = B.top * w, td = B.top * d; // the body's top section
  if (L === 'industrial') {
    for (const s of [-1, 1]) F.ribs(`${n}_ribs_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', x: x + s * w / 2, y: y0 + fh + 0.15 * bh, z0: -0.38 * d, z1: 0.38 * d, h: 0.7 * bh, count: 4, t: 0.012, kind: 'frame' });
    F.plate(`${n}_panel`, { face: 'front', c: [x, y0 + fh + 0.45 * bh, d / 2], size: [0.7 * w, 0.55 * bh], t: 0.008, kind: 'frame', tier: 'medium' });
  }
  // the accent ring under the lid
  const yr = y0 + fh + bh;
  vbody(F, `${n}_ring`, { at: [x, yr - SINK, 0], w: 1.03 * tw, d: 1.03 * td, h: rh + SINK, kind: ringKind, tier: 'medium' });
  const y = yr + rh, m = mouth ?? (top === 'domed' ? 'round' : top === 'band' ? 'square' : 'slot');
  // the mouth: a wide slot, a square chute or a narrower round-cornered opening (recycling sorts by them)
  const MS = { slot: [0.62, 0.55], square: [0.34, 0.95], round: [0.42, 0.75] }[m] ?? [0.6, 0.6];
  if (B.lid === 'dome') {
    // a soft truncated cone, a dark round mouth on its flat top
    F.head(`${n}_lid`, { from: [x, y - SINK, 0], axis: 'y', profile: [[0, 0], [0.51 * tw, 0], [0.51 * tw, 0.25 * lh], [0.34 * tw, lh + SINK], [0, lh + SINK]], kind: 'frame', tier: 'medium', fillet: 0.012 });
    F.round(`${n}_mouth`, { from: [x, y + lh - SINK, 0], axis: 'y', r: MS[0] * 0.6 * 0.34 * tw, len: 0.008 + SINK, kind: 'recess', tier: 'small' });
  } else if (B.lid === 'raked') {
    const prof = [[-td / 2 - 0.01, 0], [td / 2 + 0.01, 0], [td / 2 + 0.01, 0.45 * lh], [-td / 2 - 0.01, lh]].map(([zz, yy]) => [R4(zz), R4(yy), { r: 0.006 }]);
    F.part({ type: 'shape', name: `${n}_lid`, plane: 'zy', points: prof, d: tw + 0.02, at: [x, y - SINK, 0] }, { kind: 'frame', tier: 'medium', thin: 0.45 * lh });
    F.plate(`${n}_mouth`, { face: 'front', c: [x, y + 0.22 * lh, td / 2 + 0.01], size: [Math.min(MS[0] * tw, 0.3), MS[1] * 0.4 * lh], t: 0.006, kind: 'recess', tier: 'small' });
  } else if (B.lid === 'flap') {
    F.block(`${n}_lid`, { w: tw + 0.03, h: 0.4 * lh, d: td + 0.03, at: [x, y - SINK, 0], kind: 'frame', tier: 'medium' });
    F.block(`${n}_flap`, { w: 0.62 * tw, h: 0.35 * lh, d: 0.5 * td, at: [x, y + 0.4 * lh - 2 * SINK, 0.12 * td], kind: 'shell', tier: 'medium' });
    F.plate(`${n}_mouth`, { face: 'front', c: [x, y + 0.57 * lh, 0.37 * td], size: [Math.min(MS[0], 0.55) * tw, MS[1] * 0.25 * lh], t: 0.006, kind: 'recess', tier: 'small' });
    bar(F, `${n}_handle`, { capStart: 'flat', capEnd: 'flat', path: [[x - 0.25 * tw, y + 0.4 * lh - SINK, -0.36 * td], [x - 0.25 * tw, y + 0.4 * lh + 0.06, -0.36 * td], [x + 0.25 * tw, y + 0.4 * lh + 0.06, -0.36 * td], [x + 0.25 * tw, y + 0.4 * lh - SINK, -0.36 * td]], w: 0.02, h: 0.02, side: [0, 0, 1], fr: 0.02, kind: 'trim', tier: 'small' });
  } else { // cut: a slim lid sloping down to the front with a slot
    const prof = [[-td / 2, 0], [td / 2, 0], [td / 2, 0.25 * lh], [-td / 2, 0.85 * lh]].map(([zz, yy]) => [R4(zz), R4(yy), { r: 0.012 }]);
    F.part({ type: 'shape', name: `${n}_lid`, plane: 'zy', points: prof, d: 0.94 * tw, at: [x, y - SINK, 0] }, { kind: 'frame', tier: 'medium', thin: 0.25 * lh });
    F.plate(`${n}_mouth`, { face: 'front', c: [x, y + 0.12 * lh, td / 2], size: [Math.min(MS[0] * tw, 0.3), MS[1] * 0.18 * lh], t: 0.005, kind: 'recess', tier: 'small' });
  }
}
const R4 = (v) => Math.round(v * 1e4) / 1e4;
function utilityBuild(F, P, ch, X) {
  const { H, w, W, D } = X, L = F.language;
  if (ch.type === 'bin') return oneBin(F, 'bin', { x: 0, w, d: D, H, lid: ch.top });
  if (ch.type === 'recycling') {
    // three bins on one plinth, sorted by their mouths (round, slot, square) and ring colours, a sign board behind
    // them on two posts (the plinth runs under the posts)
    const ph = 0.05, zs = -D / 2 - 0.1, pz = 0.05;
    body(F, 'plinth', { at: [0, 0, -0.08], w: W, d: D + 0.22, h: ph, kind: 'lower', tier: 'large' });
    [-1, 0, 1].forEach((k, i) => oneBin(F, ['bin_a', 'bin_b', 'bin_c'][i], { x: k * (w + 0.06), y0: ph - SINK, w: 0.94 * w, d: 0.94 * D, H: H - ph, lid: ch.top, mouth: ['round', 'slot', 'square'][i], ringKind: ['control', 'trim', 'control'][i] }));
    const sh = clamp(0.32 * H, 0.22, 0.36), st = 0.04, xp = W / 2 - 0.08;
    for (const s of [-1, 1]) F.block(`sign_post_${s < 0 ? 'l' : 'r'}`, { w: pz, h: H + 0.04 + sh - ph + SINK, d: pz, at: [s * xp, ph - SINK, zs], kind: 'frame', tier: 'small' });
    F.block('sign', { w: 2 * xp - pz + 2 * SINK, h: sh, d: st, at: [0, H + 0.04, zs], kind: 'shell', tier: 'medium' });
    for (const [i, k] of [-1, 0, 1].entries()) F.plate(`sign_tab_${i + 1}`, { face: 'front', c: [k * Math.min(w + 0.06, xp - 0.3 * w), H + 0.04 + 0.5 * sh, zs + st / 2], size: [0.5 * w, 0.45 * sh], t: 0.006, kind: i === 1 ? 'trim' : 'control', tier: 'small' });
    return;
  }
  if (ch.type === 'service_post') {
    // a hydrant-like service post: a footing, the body (a bulging drum, a chamfered post, a box, a slim lens), an
    // accent collar, a head, a lit coupling panel on the front, two outlet caps on the sides
    const ph = clamp(0.08 * H, 0.05, 0.08), hh = clamp(0.18 * H, 0.1, 0.18), c2 = 0.05, bh = H - ph - hh - c2;
    footing(F, 'plinth', { w: 1.35 * w, h: ph, kind: 'lower' });
    const R = 0.5 * w, yo = ph + 0.62 * bh;
    if (L === 'rounded') F.head('body', { from: [0, ph - SINK, 0], axis: 'y', profile: [[0, 0], [R, 0], [1.12 * R, 0.45 * (bh + SINK)], [R, bh + SINK], [0, bh + SINK]], kind: 'shell', tier: 'large', fillet: 0.01 });
    else vbody(F, 'body', { at: [0, ph - SINK, 0], w, d: D, h: bh + SINK, kind: 'shell' });
    vbody(F, 'collar', { at: [0, ph + bh, 0], w: 1.12 * w, d: 1.12 * (L === 'rounded' ? w : D), h: c2, kind: 'control', tier: 'medium' });
    if (ch.top === 'domed') hood(F, 'head', { at: [0, ph + bh + c2, 0], w: 0.9 * Math.min(w, D), h: hh, top: 0.45, kind: 'frame' });
    else vbody(F, 'head', { at: [0, ph + bh + c2, 0], w: 0.9 * w, d: 0.9 * (L === 'rounded' ? w : D), h: hh, top: 0.8, kind: 'frame', tier: 'medium' });
    // (the side faces: flat at w / 2; the drum's radius at the outlet height)
    const sideX = L === 'rounded' ? R * (1.12 - 0.12 * ((yo - ph) / bh - 0.45) / 0.55) : w / 2;
    for (const s of [-1, 1]) F.round(`outlet_${s < 0 ? 'l' : 'r'}`, { from: [s * (sideX - SINK), yo, 0], axis: s < 0 ? '-x' : 'x', r: 0.12 * Math.min(w, D), len: 0.07, kind: 'trim', tier: 'small' });
    if (L !== 'rounded') { F.pod('panel', { face: 'front', c: [0, ph + 0.38 * bh, D / 2], size: [Math.min(1.6 * flatHalf(F, w, D), 0.6 * w), 0.26 * bh], t: 0.012, kind: 'frame', panel: 'light' }); glowStrength(F, 'panel', 2); }
    return;
  }
  if (ch.type === 'vent') {
    // an intake vent: a housing (louvred front, a side grille) and a rain cap standing clear on short stubs (the
    // air gap shows): a raked hood (angular), a mushroom dome on a neck (rounded), a ribbed square cap
    // (industrial), a soft pill cap (sleek) over a lit line
    const gap = clamp(0.1 * H, 0.06, 0.1), ch2 = clamp(0.14 * H, 0.08, 0.14), bh = H - gap - ch2;
    vbody(F, 'housing', { at: [0, 0, 0], w, d: D, h: bh, kind: 'shell' });
    const fh = flatHalf(F, w, D);
    F.grille('grille', { face: 'front', c: [0, 0.5 * bh, D / 2], size: [1.7 * fh, 0.6 * bh], slots: L === 'industrial' ? 7 : 5, t: 0.012 });
    F.plate('base_band', { face: 'front', c: [0, 0.08 * bh, D / 2], size: [1.7 * fh, 0.06 * bh], t: 0.006, kind: 'control', tier: 'small' });
    if (L === 'rounded') {
      F.round('neck', { from: [0, bh - SINK, 0], axis: 'y', r: 0.2 * Math.min(w, D), len: gap + 2 * SINK, kind: 'frame', tier: 'medium' });
      F.head('cap', { from: [0, bh + gap, 0], axis: 'y', profile: [[0, 0], [0.34 * Math.min(w, D) + 0.06, 0], [0.34 * Math.min(w, D) + 0.06, 0.15 * ch2], [0.12 * w, 1.4 * ch2], [0, 1.4 * ch2]], kind: 'frame', tier: 'medium', fillet: 0.01 });
    } else {
      const sx = 0.36 * w, sz = 0.3 * D;
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) F.block(`stub_${a < 0 ? 'l' : 'r'}${b < 0 ? 'b' : 'f'}`, { w: 0.04, h: gap + 2 * SINK, d: 0.04, at: [a * sx, bh - SINK, b * sz], kind: 'frame', tier: 'small' });
      if (L === 'angular') {
        const prof = [[-D / 2 - 0.03, 0], [D / 2 + 0.06, 0], [D / 2 + 0.06, 0.3 * ch2], [-D / 2 - 0.03, ch2]].map(([zz, yy]) => [R4(zz), R4(yy), { r: 0.006 }]);
        F.part({ type: 'shape', name: 'cap', plane: 'zy', points: prof, d: w + 0.06, at: [0, bh + gap, 0] }, { kind: 'frame', tier: 'medium', thin: 0.3 * ch2 });
      } else if (L === 'sleek') {
        F.oval('cap', { at: [0, bh + gap, 0], w: 1.04 * w, d: 1.1 * D, h: ch2, r: 0.46, kind: 'frame', tier: 'medium' });
        glowStrength(F, F.plate('slit', { face: 'front', c: [0, 0.9 * bh, D / 2], size: [1.5 * fh, 0.03], t: 0.005, kind: 'light', tier: 'small' }), 2);
      } else {
        F.block('cap', { w: w + 0.08, h: ch2, d: D + 0.08, at: [0, bh + gap, 0], kind: 'frame', tier: 'medium' });
        F.ribs('cap_ribs', { face: 'top', x: 0, y: bh + gap + ch2, z0: -0.35 * D, z1: 0.35 * D, h: 0.6 * w, count: 5, t: 0.01, kind: 'trim' });
      }
    }
    if (L !== 'rounded') F.grille('side_grille', { face: 'right', c: [w / 2, 0.55 * bh, 0], size: [0.6 * D, 0.4 * bh], slots: 3, t: 0.01 });
    return;
  }
  // hatch: a frame, the lid with grip grooves, a hazard corner, hinges at the back, a lift handle in the language
  // (a fold-down bar, a ring, two drop handles, a flush lit seam)
  const fh = 0.4 * H;
  body(F, 'frame', { at: [0, 0, 0], w, d: D, h: fh, kind: 'lower' });
  const lw = w - 0.12, ld = D - 0.14;
  F.block('lid', { w: lw, h: H - fh, d: ld, at: [0, fh, 0.02], kind: 'shell', tier: 'large', insets: [0.25, 0.65].map((t) => ({ face: 'top', rect: [0.2 * lw, t * ld, 0.6 * lw, 0.03], depth: 0.006 })) });
  F.plate('hazard', { face: 'top', c: [0.4 * lw, H, 0.02 + 0.4 * ld], size: [0.12 * lw, 0.12 * ld], t: 0.003, kind: 'hazard', tier: 'small' });
  for (const s of [-1, 1]) F.block(`hinge_${s < 0 ? 'l' : 'r'}`, { w: 0.1, h: H - fh + 0.03, d: 0.06, at: [s * 0.3 * lw, fh - SINK, 0.02 - ld / 2 - 0.03 + SINK], kind: 'control', tier: 'small' });
  const zh = 0.02 + 0.32 * ld;
  // (industrial: two solid pull bars; a thin swept loop read razor sharp)
  if (L === 'industrial') for (const s of [-1, 1]) F.block(`handle_${s < 0 ? 'l' : 'r'}`, { w: 0.16, h: 0.035, d: 0.03, at: [s * 0.3 * lw, H - SINK, zh], kind: 'trim', tier: 'small' });
  else if (L === 'rounded') { F.round('ring_handle', { from: [0, H - SINK, zh], axis: 'y', r: 0.09, len: 0.025 + SINK, kind: 'trim', tier: 'small' }); F.round('ring_well', { from: [0, H + 0.025, zh], axis: 'y', r: 0.06, len: 0.004, kind: 'recess', tier: 'small' }); }
  else if (L === 'angular') bar(F, 'handle', { path: [[-0.18 * lw, H + 0.0125 - SINK, zh], [-0.14 * lw, H + 0.04, zh], [0.14 * lw, H + 0.04, zh], [0.18 * lw, H + 0.0125 - SINK, zh]], w: 0.025, h: 0.025, side: [0, 0, 1], fr: 0.03, kind: 'trim', tier: 'small' });
  else glowStrength(F, F.plate('glow', { face: 'top', c: [0, H, 0.02 + 0.46 * ld], size: [0.7 * lw, 0.025], t: 0.004, kind: 'light', tier: 'small' }), 2);
}
const utility = {
  id: 'utility',
  dress: 'utility',
  version: 2,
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
  const beam = 0.26, slat = Math.max(0.06, 0.5 * roofT);
  const clear = ch.type === 'parasol' ? H - hc - t : ch.type === 'pergola' ? H - slat - beam : H - roofT * (1 + (FASCIA[ch.language] ?? 0));
  const hw = ch.type === 'parasol' ? R : L / 2, hd = ch.type === 'parasol' ? R : D / 2;
  return { H, L, D, roofT, p, R, hc, t, beam, slat, clear, anchors: {}, boxes: {}, normals: {}, com: [0, 0.5 * H, 0], support: { min: [-hw, -hd], max: [hw, hd] } };
}
const pts = (P) => P.map(([a, b, r]) => (r ? [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4, { r: Math.round(r * 1e4) / 1e4 }] : [Math.round(a * 1e4) / 1e4, Math.round(b * 1e4) / 1e4]));
function shelterBuild(F, P, ch, X) {
  const { H, L, D, roofT, p } = X, lang = F.language;
  if (ch.type === 'parasol') {
    // a weighted base, a pole broken by a small round table, a runner collar, a turned canopy (its facets and rise
    // in the language) on radial ribs running from the hub to the rim, a warm lit hub under it, an accent crown
    const { R, hc, t } = X, ph = H - hc - t, pr = Math.max(0.025, 0.4 * p);
    const sides = ch.roof === 'flat' ? 12 : ch.roof === 'swept' ? 16 : 28; // (12 facets: each turns 30 deg, under the crease angle: no razor ridges)
    footing(F, 'base', { w: 0.6, h: 0.08, kind: ch.back === 'open' ? 'control' : 'lower' });
    const ty = 0.72, tt = 0.035, ri = 0.12 * R, hu = hc - (hc / R) * ri; // the underside over the axis
    const yu = ph + hu, hubL = 0.12, hubR = Math.min(0.8 * ri, 2 * pr);
    F.round('pole', { from: [0, 0.08 - SINK, 0], axis: 'y', r: pr, len: ty - 0.08 + 2 * SINK, kind: 'frame', tier: 'large' });
    let y = ty;
    if (ch.back !== 'open') { F.head('table', { from: [0, ty, 0], axis: 'y', profile: [[0, 0], [0.4, 0], [0.4, tt], [0, tt]], kind: 'control', tier: 'large', fillet: 0.008 }); y = ty + tt; }
    F.round('pole_upper', { from: [0, y - SINK, 0], axis: 'y', r: pr, len: yu - hubL - y + 2 * SINK, kind: 'frame', tier: 'large' });
    warmGlow(F, F.round('hub', { from: [0, yu - hubL, 0], axis: 'y', r: hubR, len: hubL + SINK, kind: 'light', tier: 'small' }), 2.4);
    const mid = lang === 'rounded' ? [[0.55 * R, t + 0.62 * hc]] : lang === 'industrial' ? [[0.22 * R, hc + t]] : [];
    F.head('canopy', { from: [0, ph, 0], axis: 'y', profile: [[0, hc + t], ...mid, [R, t], [R, 0], [ri, hu], [0, hu]], kind: 'shell', tier: 'large', fillet: 0.012, sides });
    // the ribs: one radial bar under the canopy's underside, arrayed round the pole (the canopy rests on them)
    const rb = clamp(0.012 * R, 0.016, 0.024), under = (r) => ph + (hu * (R - r)) / (R - ri), n = sides === 28 ? 7 : sides / 2, gapR = 0.0012 + (sides < 16 ? 0.5 * rb * Math.tan(Math.PI / sides) * (hc / R) : 0); // (a rib under every other facet edge: the facets' corners lie on the turned profile)
    bar(F, 'rib', { path: [[ri + 0.06, under(ri + 0.06) - rb / 2 - gapR, 0], [0.94 * R, under(0.94 * R) - rb / 2 - gapR, 0]], w: rb, h: rb, side: [0, 0, 1], fr: 0.01, kind: 'frame', tier: 'small' });
    F.parts[F.parts.length - 1].array = { count: n, rotate: [0, Math.round((360 / n) * 1e4) / 1e4, 0], about: [0, 0, 0] };
    F.part({ type: 'light', name: 'canopy_light', kind: 'point', at: [0, yu - hubL - 0.08, 0], color: WARM, intensity: 0.7, range: 4 }, { kind: 'light', tier: 'small' });
    return;
  }
  if (ch.type === 'pergola') {
    // four stout posts, two beams along x (their section in the language: chamfered, rounded, an I-beam, a tall
    // lens), battens across on the beams, a warm light line under the front beam and a light hanging in the middle
    const bh = X.beam, sh = X.slat, pt = H - sh - bh, bd = 0.2, pp = Math.max(1.3 * p, 0.14);
    const xs = [-L / 2 + pp, L / 2 - pp], zs = [-D / 2 + pp, D / 2 - pp];
    for (const x of xs) for (const z of zs) {
      const n = `${x < 0 ? 'l' : 'r'}${z < 0 ? 'b' : 'f'}`;
      footing(F, `foot_${n}`, { at: [x, 0, z], w: 2 * pp, h: 0.1, kind: 'control' });
      post(F, `post_${n}`, { base: [x, 0.1 - SINK, z], h: pt - 0.1 + 2 * SINK, w: pp, kind: 'frame' });
    }
    const sec = lang === 'industrial'
      ? [[-bd / 2, 0], [bd / 2, 0], [bd / 2, 0.03], [0.02, 0.03], [0.02, bh - 0.03], [bd / 2, bh - 0.03], [bd / 2, bh], [-bd / 2, bh], [-bd / 2, bh - 0.03], [-0.02, bh - 0.03], [-0.02, 0.03], [-bd / 2, 0.03]]
      : lang === 'angular' ? [[-bd / 2 + 0.04, 0], [bd / 2 - 0.04, 0], [bd / 2, 0.05], [bd / 2, bh], [-bd / 2, bh], [-bd / 2, 0.05]]
        : lang === 'sleek' ? [[-0.05, 0, 0.025], [0.05, 0, 0.025], [0.05, bh, 0.04], [-0.05, bh, 0.04]]
          : [[-bd / 2, 0, 0.05], [bd / 2, 0, 0.05], [bd / 2, bh, 0.05], [-bd / 2, bh, 0.05]];
    const bw = lang === 'sleek' ? 0.1 : bd;
    for (const z of zs) F.part({ type: 'shape', name: `beam_${z < 0 ? 'b' : 'f'}`, plane: 'zy', points: pts(sec.map(([a, b, r]) => [a + z, b, r ?? (lang === 'industrial' ? 0.005 : 0.012)])), d: L, at: [0, pt, 0] }, { kind: 'frame', tier: 'large', thin: lang === 'industrial' ? 0.03 : bw });
    warmGlow(F, F.plate('glow', { face: 'bottom', c: [0, pt, zs[1]], size: [L - 2 * pp - 0.3, lang === 'industrial' ? 0.035 : 0.05], t: 0.006, kind: 'light', tier: 'small', claim: false }), 2.2);
    // battens: their count and section from the roof slot and the language
    const dense = { industrial: 1.4, angular: 1, rounded: 0.8, sleek: 1 }[lang] ?? 1;
    const n = Math.max(3, Math.round((L / (ch.roof === 'flat' ? 0.5 : 0.35)) * dense));
    const sw = lang === 'sleek' ? 0.06 : ch.roof === 'swept' ? 0.09 : 0.12, shh = lang === 'sleek' ? 1.6 * sh : sh, step = (L - 0.2) / (n - 1);
    const so = lang === 'rounded' ? [[-sw / 2, 0, 0.3 * sw], [sw / 2, 0, 0.3 * sw], [sw / 2, shh, 0.45 * sw], [-sw / 2, shh, 0.45 * sw]] : lang === 'angular' ? [[-sw / 2, 0], [sw / 2, 0], [sw / 2, 0.6 * shh], [0, shh], [-sw / 2, 0.6 * shh]] : [[-sw / 2, 0], [sw / 2, 0], [sw / 2, shh], [-sw / 2, shh]];
    F.part({ type: 'shape', name: 'battens', plane: 'xy', points: pts(so.map(([a, b, r]) => [a, b, r ?? 0.008])), d: D + 0.2, at: [-L / 2 + 0.1, pt + bh, 0] }, { kind: ch.roof === 'swept' ? 'shell' : 'trim', tier: 'medium', thin: Math.min(sw, shh) });
    F.parts[F.parts.length - 1].array = { count: n, step: [Math.round(step * 1e5) / 1e5, 0, 0] };
    F.part({ type: 'light', name: 'pergola_light', kind: 'point', at: [0, pt - 0.25, 0], color: WARM, intensity: 0.8, range: 5 }, { kind: 'light', tier: 'small' });
    return;
  }
  // canopy: back posts, a roof cantilevered to the front (its side profile in the language: a raked wedge, a
  // soft thick slab, a slab with a hanging fascia, a thin blade rising to its tip), a back screen and a seat (open:
  // a free-standing seat on legs), a warm light line under the roof
  const zb = -D / 2 + 0.2, pt = H - roofT;
  const xs = [-L / 2 + 0.3, L / 2 - 0.3];
  // the structure in the language: two back posts raked forward (angular), two stout round posts (rounded), a
  // four-post frame (industrial: front posts too), one central mast under a balanced roof (sleek)
  const posts = lang === 'sleek' ? [0] : xs;
  for (const x of posts) {
    const sfx = lang === 'sleek' ? '' : `_${x < 0 ? 'l' : 'r'}`, pw = lang === 'sleek' ? 1.7 * p : lang === 'rounded' ? 1.25 * p : p;
    if (lang === 'angular') {
      footing(F, `foot${sfx}`, { at: [x, 0, zb - 0.35], w: 2.4 * p, h: 0.08, kind: 'control' });
      bar(F, `post${sfx}`, { capStart: 'flat', capEnd: 'flat', path: [[x, 0.08 - SINK, zb - 0.35], [x, 0.3, zb - 0.35], [x, pt - 0.3, zb], [x, pt + SINK, zb]], fr: 0.2, w: p, h: p, side: [1, 0, 0], kind: 'frame', tier: 'large' });
    } else {
      footing(F, `foot${sfx}`, { at: [x, 0, zb], w: 2.4 * pw, h: 0.08, kind: 'control' });
      post(F, `post${sfx}`, { base: [x, 0.08 - SINK, zb], h: pt - 0.08 + 2 * SINK, w: pw, kind: 'frame' });
    }
  }
  if (lang === 'industrial') for (const x of xs) {
    const zf = D / 2 - 0.25;
    footing(F, `foot_front_${x < 0 ? 'l' : 'r'}`, { at: [x, 0, zf], w: 2 * p, h: 0.08, kind: 'lower' });
    post(F, `post_front_${x < 0 ? 'l' : 'r'}`, { base: [x, 0.08 - SINK, zf], h: pt - 0.08 + 2 * SINK, w: 0.8 * p, kind: 'frame' });
  }
  const z0 = -D / 2 - 0.02, z1 = D / 2, T = roofT, zm = zb + 0.7;
  const prof = lang === 'angular' ? [[z0, 0], [z1, 0], [z1, 0.4 * T], [z0, T]]
    : lang === 'rounded' ? [[z0, 0, 0.3 * T], [z1, 0, 0.45 * T], [z1, 1.2 * T, 0.5 * T], [z0, 1.2 * T, 0.3 * T]]
      : lang === 'industrial' ? [[z0, 0], [z1 - 0.08, 0], [z1 - 0.08, -FASCIA.industrial * T], [z1, -FASCIA.industrial * T], [z1, T], [z0, T]]
        : [[z0, 0], [zm, 0], [z1, 0.35 * T, 0.05], [z1 + 0.15, 0.6 * T, 0.04], [z0, 0.7 * T]];
  F.part({ type: 'shape', name: 'roof', plane: 'zy', points: pts(prof.map(([a, b, r]) => [a, b, r ?? 0.015])), d: L, at: [0, pt, 0] }, { kind: 'shell', tier: 'large', thin: 0.5 * T });
  warmGlow(F, F.plate('glow', { face: 'bottom', c: [0, pt, zb + 0.4], size: [L - 0.4, 0.06], t: 0.006, kind: 'light', tier: 'small' }), 2.4);
  F.part({ type: 'light', name: 'canopy_light', kind: 'point', at: [0, pt - 0.2, zb + 0.5], color: WARM, intensity: 0.8, range: 5 }, { kind: 'light', tier: 'small' });
  const sx = (xs[1] - xs[0]) - p - 0.1, sd = 0.36, sh2 = 0.05, sy2 = 0.45 - sh2;
  if (ch.back !== 'open') {
    // the screen stands behind the posts, touching them; its top meets the roof
    const st = 0.03, pd = (lang === 'sleek' ? 2.125 : lang === 'rounded' ? 1.25 : 1) * p, zs = lang === 'angular' ? zb + p / 2 + st / 2 - SINK : zb - pd / 2 - st / 2, sy = 0.25;
    if (ch.back === 'glass') {
      const g0 = 1.15, g1 = pt - 0.55;
      F.block('screen', { w: L - 0.2, h: g0 - sy, d: st, at: [0, sy, zs], kind: 'lower', tier: 'large' });
      F.block('glass', { w: L - 0.2, h: g1 - g0, d: st, at: [0, g0, zs], kind: 'glass', tier: 'large' });
      F.block('screen_head', { w: L - 0.2, h: pt - g1, d: st, at: [0, g1, zs], kind: 'lower', tier: 'large' });
    } else F.block('screen', { w: L - 0.2, h: pt - sy, d: st, at: [0, sy, zs], kind: 'lower', tier: 'large' });
    // the seat on the screen's front, on two brackets
    const zf = zs + st / 2;
    for (const x of [-0.3 * sx, 0.3 * sx]) F.block(`bracket_${x < 0 ? 'l' : 'r'}`, { w: 0.06, h: sy2, d: 0.08, at: [x, 0, zf + 0.04], kind: 'frame', tier: 'medium' });
    if (lang === 'sleek') { const g = 0.62 * 1.7 * p + 0.03, wS = sx / 2 - g; for (const s of [-1, 1]) F.block(`seat_${s < 0 ? 'l' : 'r'}`, { w: wS, h: sh2, d: sd, at: [s * (g + wS / 2), sy2, zf + sd / 2], kind: 'control', tier: 'medium' }); } // (either side of the mast)
    else F.block('seat', { w: sx, h: sh2, d: sd, at: [0, sy2, zf + sd / 2], kind: 'control', tier: 'medium' });
  } else {
    // open: a free-standing seat between the posts, on two legs
    const zpAt = (yy) => zb - 0.35 + (0.35 * clamp(yy - 0.3, 0, pt - 0.6)) / (pt - 0.6); // (an angular post leans forward between 0.3 m and 0.3 m under the roof)
    const zc = (lang === 'angular' ? zpAt(sy2 + sh2) + 0.5 * p : zb + 0.5 * (lang === 'sleek' ? 2.125 : lang === 'rounded' ? 1.25 : 1) * p) + sd / 2 - SINK; // (its back against the posts' front faces)
    for (const x of [-0.32 * sx, 0.32 * sx]) F.block(`leg_${x < 0 ? 'l' : 'r'}`, { w: 0.07, h: sy2 + SINK, d: 0.7 * sd, at: [x, 0, zc], kind: 'frame', tier: 'medium' });
    F.block('seat', { w: xs[1] - xs[0] + p, h: sh2, d: sd, at: [0, sy2, zc], kind: 'control', tier: 'medium' });
  }
}
const shelter = {
  id: 'shelter',
  dress: 'shelter',
  version: 2,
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
