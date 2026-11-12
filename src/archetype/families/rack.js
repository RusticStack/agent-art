// Reference archetype 2 (A1): a modular equipment rack, a utility prop with REPEATABLE slots (a stack
// of 1-6 modules, each its own kind). Built only from existing parts through the form kit. Frame: metres,
// y up, +z = the front (module faces), the floor at y = 0.
//
// Slots: frame (posts and rails), base (what stands on the floor), top, modules (repeatable), handles,
// latches. Constraints: the modules fit the frame (each kind has a smallest height), the rack does not
// tip (centre of mass over the footprint), carry handles only on a rack that two people can lift, caster
// wheels big enough to roll; soft: a short stack gets a frame sized to it (no tall empty bay).
//
// The language shapes the furniture (languages.js profile): post sections (chamfered square, round tube,
// channel, lens), cap (chamfered slab, pillow, bolted plate, swept lid), feet (frustum, dome, levelling
// pad, blade runners) and the module front rhythm (grooved bands, one deep well, bolted plates, a reveal).

import { SINK } from '../forms.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** Module kinds: smallest and largest height (m), share of the free height, mass density (for the centre of mass). Height a stack does not use stays an open bay at the top. */
const KIND = {
  drawer: { min: 0.1, max: 0.3, w: 1, rho: 1 },
  box: { min: 0.2, max: 0.6, w: 2, rho: 1.6 },
  panel: { min: 0.08, max: 0.35, w: 0.8, rho: 1 },
  shelf: { min: 0.15, max: 0.5, w: 1.5, rho: 0.35 },
  screen: { min: 0.16, max: 0.45, w: 1.5, rho: 1.2 },
};
const CORNERS = [[-1, 1, 'fl'], [1, 1, 'fr'], [-1, -1, 'bl'], [1, -1, 'br']];

/** The language's frame weight: post section, lid and rail thickness (the frame reads heavy or light, not only its profile). */
const FRAME = { angular: { post: 1, cap: 1, rail: 1 }, rounded: { post: 1.15, cap: 1.6, rail: 1.2 }, industrial: { post: 1.3, cap: 1.25, rail: 1.45 }, sleek: { post: 0.75, cap: 0.6, rail: 0.7 } };

function layout(P, ch) {
  const fw = FRAME[ch.language] || FRAME.angular;
  const H = P.height, W = P.width * H, D = P.depth * H, p = P.post * fw.post;
  const bh = P.base_h, capT = ch.top === 'cap' ? clamp(0.018 * H * fw.cap, 0.008, 0.045) : 0;
  const yTop = H - capT, railT = clamp(0.8 * p * fw.rail, 0.014, 0.07), deckT = clamp(0.5 * p, 0.012, 0.03);
  const y1 = bh + deckT, y2 = yTop - railT, Hi = y2 - y1;
  const mods = ch.modules || [];
  // a short stack (one or two modules) may grow to twice a kind's usual height: the frame stays sized to it
  const grow = mods.length <= 2 ? 2 : 1;
  const minSum = mods.reduce((s, k) => s + KIND[k].min, 0), maxSum = mods.reduce((s, k) => s + grow * KIND[k].max, 0), wSum = mods.reduce((s, k) => s + KIND[k].w, 0) || 1;
  const spare = Math.max(0, Hi - minSum);
  let y = y1;
  const bays = mods.map((k) => { const h = Math.min(grow * KIND[k].max, KIND[k].min + spare * KIND[k].w / wSum); const b = { kind: k, y0: y, h }; y += h; return b; });
  const wi = W / 2 - p, z0 = -D / 2 + 0.5 * p, z1 = D / 2 - 0.006;
  // centre of mass: modules by kind density, the frame as a light shell
  const m = [[W * D * H * 0.15, H / 2]];
  for (const b of bays) m.push([2 * wi * (z1 - z0) * b.h * KIND[b.kind].rho, b.y0 + b.h / 2]);
  const M = m.reduce((s, x) => s + x[0], 0);
  const com = [0, m.reduce((s, x) => s + x[0] * x[1], 0) / M, (z0 + z1) / 2 * 0.2];
  const sp = ch.base === 'plinth' ? -0.02 : P.foot_spread;
  const support = { min: [-W / 2 - sp, -D / 2 - sp], max: [W / 2 + sp, D / 2 + sp] };
  return { H, W, D, p, bh, capT, yTop, railT, deckT, y1, y2, Hi, minSum, maxSum, bays, wi, z0, z1, com, support, sp, openBay: Math.max(0, Hi - (y - y1)), anchors: {}, boxes: {}, normals: {} };
}

/** A post section in the language: points [x, z, {r}] (plane xz) for a post of side p; channel = open toward the inside (sx). */
function postSection(kind, p, sx, soft) {
  const h = p / 2;
  if (kind === 'chamfer') { const c = 0.22 * p; return [[-h + c, -h], [h - c, -h], [h, -h + c], [h, h - c], [h - c, h], [-h + c, h], [-h, h - c], [-h, -h + c]].map(([x, z]) => [x, z, { r: soft }]); }
  if (kind === 'channel') { // a U channel, the open side toward the rack's middle (x = -sx)
    const t = 0.24 * p, o = -sx;
    const xi = o * (h - (p - t)); // the web's inner face
    const U = o > 0
      ? [[-h, -h], [h, -h], [h, -h + t], [xi, -h + t], [xi, h - t], [h, h - t], [h, h], [-h, h]]
      : [[-h, -h], [h, -h], [h, h], [-h, h], [-h, h - t], [xi, h - t], [xi, -h + t], [-h, -h + t]];
    return U.map(([x, z]) => [x, z, { r: soft }]);
  }
  // lens: a slim ellipse longer front to back
  const n = 12, a = 0.36 * p, b = 0.5 * p;
  return Array.from({ length: n }, (_, i) => { const t = 2 * Math.PI * i / n; return [a * Math.cos(t), b * Math.sin(t), { r: soft }]; });
}

function build(F, P, ch, X) {
  const { W, D, p, bh, yTop, railT, deckT, wi, z0, z1 } = X;
  const prof = F.L.profile;
  const px = W / 2 - p / 2, pz = D / 2 - p / 2, ph = yTop - railT - bh; // posts stop under the top rail ring (its filleted corners leave the post heads' outer corners showing)
  const soft = Math.max(0.002, 0.06 * p);
  // --- frame: four posts in the language's section, a deck, top rails
  for (const [sx, sz, n] of CORNERS) {
    const kind = ch.frame === 'tube' ? 'round' : prof.post;
    if (kind === 'round') F.round(`post_${n}`, { from: [sx * px, bh, sz * pz], axis: 'y', r: p / 2, len: ph, kind: 'frame', tier: 'large', sides: Math.max(16, F.L.sides) });
    else F.part({ type: 'shape', name: `post_${n}`, plane: 'xz', points: postSection(kind, p, sx, soft), d: ph, at: [sx * px, bh, sz * pz] }, { kind: 'frame', tier: 'large', thin: p });
  }
  const postIn = ch.frame !== 'tube' && prof.post === 'lens' ? 0.36 * p : p / 2; // the post's inner half-width
  F.block('deck', { w: 2 * (px - postIn + SINK), h: deckT, d: D, at: [0, bh, 0], kind: 'frame', tier: 'large' });
  // the top rails: ONE closed ring over the post heads (its corners filleted), not four bars
  const ry = yTop - railT / 2;
  F.sweep('rail_top', { path: [[-px, ry, -pz], [px, ry, -pz], [px, ry, pz], [-px, ry, pz]], closed: true, w: railT, h: p, side: [0, 1, 0], fr: 0.6 * p, kind: 'frame', tier: 'large' });
  if (ch.frame === 'cage') X.bays.slice(0, -1).forEach((b, i) => { for (const [sx, n] of [[-1, 'l'], [1, 'r']]) F.block(`rail_${i + 1}_${n}`, { w: p, h: 0.6 * p, d: D - 2 * p, at: [sx * px, b.y0 + b.h - 0.3 * p, 0], kind: 'frame' }); });
  if (ch.frame === 'shell') for (const [sx, n] of [[-1, 'l'], [1, 'r']]) {
    const sh = X.y2 - X.y1;
    F.block(`side_${n}`, { w: 0.4 * p, h: sh, d: D - 2 * p, at: [sx * (W / 2 - 0.3 * p), X.y1, 0], kind: 'shell', tier: 'large' });
    F.grille(`side_vent_${n}`, { face: sx < 0 ? 'left' : 'right', c: [sx * (W / 2 - 0.1 * p), X.y1 + 0.76 * sh, 0], size: [Math.min(D / 2, D - 2 * p - 0.02), Math.min(0.12 * sh, 0.12)], slots: 3 + F.density('small', 1) });
  }
  // --- modules (repeatable): the carcass carries its front in the language's rhythm (recessed insets)
  const d = z1 - z0, ff = z1;
  X.bays.forEach((b, i) => {
    const n = `module${i + 1}`, h = b.h, yc = b.y0 + h / 2, w = 2 * wi;
    if (b.kind === 'shelf') {
      const t = clamp(0.1 * h, 0.012, 0.025);
      F.block(`${n}_shelf`, { w, h: t, d, at: [0, b.y0, z0 + d / 2], kind: 'lower', tier: 'large' });
      const bd = clamp(0.06 * d, 0.012, 0.03), bz = z0 + Math.max(0.03, 0.12 * d);
      F.block(`${n}_back`, { w, h: h - t, d: bd, at: [0, b.y0 + t, bz + bd / 2], kind: 'lower' });
      F.block(`${n}_lip`, { w, h: 0.025, d: 0.012, at: [0, b.y0 + t, ff - 0.006], kind: 'trim' });
      const cw = F.style?.styled ? Math.min(1.2 * wi, Math.max(Math.min(0.5 * wi, 0.3), 0.16 * X.H)) : Math.min(0.5 * wi, 0.3), chh = Math.min(0.6 * (h - t), 0.25);
      const cd = Math.min(0.6 * d, z1 - 0.04 - (bz + bd + 0.01), 0.35);
      const m = clamp(0.12 * Math.min(cw, chh), 0.01, 0.03);
      F.block(`${n}_cargo`, { w: cw, h: chh, d: cd, at: [-0.35 * wi, b.y0 + t, bz + bd + 0.01 + cd / 2], kind: 'accent', insets: [{ face: 'front', rect: [m, m, cw - 2 * m, chh - 2 * m], depth: Math.max(F.proud, 0.006) }] });
      return;
    }
    // the front rhythm: grooved bands, one deep well, bolted (a recessed label), a single reveal
    const dp = Math.max(F.proud, clamp(0.03 * h, 0.004, 0.012)), mg = clamp(0.08 * Math.min(w, h), 0.015, 0.05);
    const insets = [];
    if (b.kind !== 'screen') {
      if (prof.front === 'well') insets.push({ face: 'front', rect: [mg, mg, w - 2 * mg, h - 2 * mg], depth: dp });
      else if (prof.front === 'bands') { const g = Math.max(0.006, 0.04 * h); for (const v of [0.1 * h, 0.9 * h - g]) insets.push({ face: 'front', rect: [mg, v, w - 2 * mg, g], depth: dp }); }
      else if (prof.front === 'reveal') { const g = Math.max(0.005, 0.03 * h); insets.push({ face: 'front', rect: [mg, 0.88 * h - g, w - 2 * mg, g], depth: dp }); }
      else if (b.kind === 'panel') insets.push({ face: 'front', rect: [0.12 * w, 0.32 * h, 0.4 * w, 0.36 * h], depth: dp }); // bolted: a recessed label
    }
    F.block(n, { w, h, d, at: [0, b.y0, z0 + d / 2], kind: b.kind === 'box' ? 'shell' : 'lower', tier: 'large', insets });
    const fh = h - 2 * mg;
    const inWell = prof.front === 'well' && b.kind !== 'screen'; // handles and latches stand on the well floor
    const on = (c, t) => (inWell ? { c: [c[0], c[1], ff - dp], t: t + dp } : { c, t });
    if (b.kind === 'screen') {
      F.pod(`${n}_screen`, { face: 'front', c: [-0.15 * wi, yc, ff], size: [1.4 * wi, 0.72 * fh], t: Math.max(0.006, 2.5 * F.proud), kind: 'frame', panel: 'light' });
      F.fasteners(`${n}_key`, { face: 'front', points: [0, 1, 2].map((k) => [0.78 * wi, yc + (k - 1) * 0.24 * fh, ff]), r: Math.min(0.012, 0.06 * fh), t: Math.max(0.004, F.proud), all: true, kind: 'control', tier: 'small' });
    }
    if (prof.front === 'bolted' || b.kind === 'panel') { // fastener rows along the top and bottom edges
      for (const yy of [b.y0 + 0.5 * mg, b.y0 + h - 0.5 * mg]) F.fastenerRow(`${n}_bolt`, { face: 'front', from: [-wi + mg, yy, ff], to: [wi - mg, yy, ff], count: 4, r: Math.min(0.006, 0.25 * mg) });
    }
    // handles on drawer / box fronts (proud, at least the kit's proud distance)
    if ((b.kind === 'drawer' || b.kind === 'box') && ch.handles !== 'none') {
      // (in a styled project a bar handle reads as one calm form: at least 0.16 of the rack's height, within the front)
      const hw = F.style?.styled ? Math.min(1.6 * wi - 2 * mg, Math.max(Math.min(0.8 * wi, 0.22), 0.16 * X.H)) : Math.min(0.8 * wi, 0.22), hy = b.kind === 'drawer' ? yc : yc + 0.25 * fh;
      if (ch.handles === 'recessed') F.plate(`${n}_handle`, { face: 'front', ...on([0, hy, ff], F.proud), size: [hw, Math.min(0.035, 0.3 * fh)], kind: 'recess', insets: [{ face: 'front', rect: [0.006, 0.006, hw - 0.012, Math.min(0.035, 0.3 * fh) - 0.012], depth: Math.max(0.8 * F.proud, 0.001) }].filter((q) => q.rect[2] > 0.004 && q.rect[3] > 0.004) });
      else if (ch.handles === 'pull') F.plate(`${n}_handle`, { face: 'front', ...on([0, hy, ff], 0.022), size: [0.05, Math.min(0.03, 0.25 * fh)], kind: 'control' });
      else F.plate(`${n}_handle`, { face: 'front', ...on([0, hy, ff], 0.02), size: [hw, Math.min(0.022, 0.2 * fh)], kind: 'control' });
    }
    if (ch.latches !== 'none' && (b.kind === 'box' || b.kind === 'drawer') && !(ch.latches === 'toggle' && b.kind === 'drawer')) {
      const lxe = inWell ? Math.min(0.82 * wi, wi - mg - 0.017 - 0.003) : 0.82 * wi; // in a well: inside its floor
      const lx = ch.latches === 'toggle' ? [0] : [-lxe, lxe];
      const ly = b.kind === 'box' ? yc - 0.18 * fh : yc + 0.3 * fh;
      lx.forEach((x, k) => F.plate(`${n}_latch${k + 1}`, { face: 'front', ...on([x, ly, ff], 0.012), size: [0.034, Math.min(0.04, 0.3 * fh)], kind: 'trim', tier: 'small' }));
    }
  });
  // a service cable (industrial): from the lowest module's front down to the right front post
  if (F.L.detail.small >= 3 && X.bays.length && X.bays[0].kind !== 'shelf') {
    const b0 = X.bays[0];
    F.cable('cable', { a: [0.9 * wi, b0.y0 + 0.12 * b0.h, ff], na: [0, 0, 1], b: [px, bh + 0.5 * (b0.y0 - bh) + 0.03, D / 2], nb: [0, 0, 1], r: clamp(0.15 * p, 0.004, 0.008), sag: 0.05 });
  }
  // --- base in the language
  const sp = X.sp;
  if (ch.base === 'casters') {
    const plateT = clamp(0.25 * bh, 0.008, 0.02), r = (bh - plateT) / 2;
    for (const [sx, sz, n] of CORNERS) {
      const cx = sx * (px + sp / 2), cz = sz * (pz + sp / 2), mw = Math.max(1.3 * p, 2.4 * r * 0.6) + sp;
      // ONE part per caster: the mount plate and the wheel in its yoke as one side profile (z, y), as wide as
      // the mount (it reaches under its post)
      const md = Math.max(1.3 * p, 1.2 * r) + sp, yk = 0.62 * r, out = [[-md / 2, bh, { r: 0.004 }], [-md / 2, 2 * r, { r: 0.003 }], [-yk, 2 * r]];
      for (let k = 0; k <= 12; k++) { const a = (-0.75 + 1.5 * k / 12) * Math.PI; out.push([r * Math.sin(a), r - r * Math.cos(a)]); } // the wheel, from the left of the yoke under and round to its right
      out.push([yk, 2 * r], [md / 2, 2 * r, { r: 0.003 }], [md / 2, bh, { r: 0.004 }]);
      F.part({ type: 'shape', name: `caster_${n}`, plane: 'zy', points: out.map(([z, y, o]) => (o ? [z + cz, y, o] : [z + cz, y])), d: Math.max(0.7 * r, mw), at: [cx, 0, 0] }, { kind: 'recess', tier: 'medium', thin: Math.min(0.7 * r, mw) });
    }
  } else if (ch.base === 'skids') {
    for (const [sx, n] of [[-1, 'l'], [1, 'r']]) F.block(`skid_${n}`, { w: 1.3 * p + sp, h: bh, d: D + 2 * sp, at: [sx * (px + sp / 2), 0, 0], kind: 'trim', tier: 'large' });
  } else if (ch.base === 'plinth') {
    F.block('plinth', { w: W - 0.04, h: bh, d: D - 0.04, at: [0, 0, 0], kind: 'recess', tier: 'large' });
  } else {
    // ONE part per foot. A wide spread stands it on an outrigger: one leaning foot from a wide pad out at
    // the corner up to under its post
    const out = sp > 0.15 * p;
    const fw = out ? 1.4 * p : 1.4 * p + sp;
    for (const [sx, sz, n] of CORNERS) {
      const at = [sx * (px + sp / 2), 0, sz * (pz + sp / 2)];
      if (out) {
        const pw = 1.4 * p + sp + 0.02;
        // (a level loft: every section flat, the bottom and top edges quarter rounds in 3 steps)
        const bw = Math.min(0.006, 0.1 * pw, 0.25 * X.bh), prof3 = [0, 1, 2, 3].map((k) => { const th = (k / 3) * Math.PI / 2; return [bw * (1 - Math.cos(th)) / X.bh, 1 - 2 * bw * (1 - Math.sin(th)) / pw]; });
        F.column(`foot_${n}`, { base: at, h: X.bh, w: pw, d: pw, lean: [-sx * sp / 2, -sz * sp / 2], rings: 1, ease: false, profile: [...prof3, ...[3, 2, 1, 0].map((k) => { const th = (k / 3) * Math.PI / 2; return [1 - bw * (1 - Math.cos(th)) / X.bh, fw / pw - 2 * bw * (1 - Math.sin(th)) / pw]; })], caps: 'flat', kind: prof.foot === 'pad' ? 'recess' : 'trim', tier: 'medium' });
        continue;
      }
      const bh = X.bh - at[1];
      if (prof.foot === 'dome') F.round(`foot_${n}`, { from: at, axis: 'y', r: fw / 2, r_top: 0.62 * fw / 2, len: bh, kind: 'trim', sides: Math.max(16, F.L.sides) });
      else if (prof.foot === 'pad') { // a levelling foot: the pad and its stem turned as one part
        const pt = clamp(0.3 * bh, 0.008, 0.02), sr = Math.max(0.006, 0.18 * fw);
        F.head(`foot_${n}`, { from: at, axis: 'y', profile: [[0, 0], [fw / 2, 0], [fw / 2, pt], [sr, pt + Math.min(0.006, 0.3 * (bh - pt))], [sr, bh], [0, bh]], kind: 'recess', tier: 'medium' });
      } else if (prof.foot === 'blade') F.oval(`foot_${n}`, { at, w: 0.6 * fw, d: 1.6 * fw, h: bh, scale: [1, 0.8], shift: [0, -sz * 0.1 * fw], r: 0.48, kind: 'trim', tier: 'medium' });
      else F.oval(`foot_${n}`, { at, w: fw, d: fw, h: bh, scale: 0.72, r: 0.18, kind: 'trim', tier: 'medium' }); // frustum
    }
  }
  // --- top in the language
  if (ch.top === 'cap') {
    const over = P.cap_over, cw = W + 2 * over, cd = D + 2 * over, t = X.capT;
    const ease = 0.4 * t; // how far the lid's top edge comes in per side
    if (prof.cap === 'pillow') F.oval('cap', { at: [0, yTop, 0], w: cw, d: cd, h: t, scale: [1 - 2 * ease / cw, 1 - 2 * ease / cd], r: 0.1, kind: 'shell', tier: 'large' });
    else if (prof.cap === 'swept') F.oval('cap', { at: [0, yTop, 0], w: cw, d: cd, h: t, scale: [1 - ease / cw, 1 - ease / cd], shift: [0, -ease / 2], r: 0.16, kind: 'shell', tier: 'large' });
    else if (prof.cap === 'chamfer') F.part({ type: 'shape', name: 'cap', plane: 'xz', points: postSection('chamfer', 1, 1, 0.02).map(([x, z, o]) => [x * cw, z * cd, { r: Math.max(0.003, 0.02 * Math.min(cw, cd)) }]), d: t, at: [0, yTop, 0] }, { kind: 'shell', tier: 'large', thin: t });
    else { // plate: a bolted lid
      F.block('cap', { w: cw, h: t, d: cd, at: [0, yTop, 0], kind: 'shell', tier: 'large' });
      for (const sz of [-1, 1]) F.fastenerRow(`cap_bolt_${sz < 0 ? 'b' : 'f'}`, { face: 'top', from: [-cw / 2 + 0.03, X.H, sz * (cd / 2 - 0.02)], to: [cw / 2 - 0.03, X.H, sz * (cd / 2 - 0.02)], count: 5, r: 0.005 });
    }
    F.socket('top', [0, X.H, 0], [0, 1, 0]);
  } else if (ch.top === 'handles') {
    const ht = clamp(0.6 * p, 0.018, 0.03), hh = 0.05;
    for (const [sx, n] of [[-1, 'l'], [1, 'r']]) {
      // ONE part per handle: both posts and the bar swept along one path, the bends filleted
      const yb = yTop - SINK, yc = yTop + hh + ht / 2, hz = Math.max(D / 5, Math.min(0.36 * D, pz - p / 2 - ht)); // (a long grip: two hands, and one calm form)
      F.sweep(`carry_${n}`, { path: [[sx * px, yb, hz], [sx * px, yc, hz], [sx * px, yc, -hz], [sx * px, yb, -hz]], w: ht, h: ht, fr: Math.min(0.5 * hh, 0.02), kind: 'control', tier: 'medium' });
    }
  }
  F.socket('floor', [0, 0, 0], [0, -1, 0]);
}

export default {
  id: 'equipment_rack',
  version: 2,
  about: 'modular equipment rack: a frame holding a stack of modules (drawers, boxes, panels, shelves, screens), 0.7-2 m tall',
  class: 'prop',
  classes: ['prop', 'interior'],
  drive: 'height',
  stack: 'modules',
  slots: {
    frame: { decide: 'required', about: 'the structure', options: { posts: 'posts and rails (the language shapes the post section)', cage: 'posts with side rails at every module', shell: 'closed side panels with vent grilles', tube: 'round tube posts' } },
    base: { decide: 'required', about: 'what stands on the floor', options: { feet: 'four feet (the language shapes them)', casters: 'four wheels', skids: 'two runners', plinth: 'a recessed plinth' } },
    top: { decide: 'free', about: 'the top', options: { cap: 'overhanging lid (the language shapes it)', handles: 'two carry handles', open: 'bare rails' } },
    modules: { decide: 'free', repeat: [1, 6], about: 'the stack, bottom to top', options: { drawer: 'drawer with a handle', box: 'deep latched unit', panel: 'bolted blank panel with a label well', shelf: 'open shelf with cargo', screen: 'unit with a display pod and keys' } },
    handles: { decide: 'free', optional: true, about: 'module handles', options: { bar: 'pull bar', pull: 'small pull', recessed: 'grip strip with a well' } },
    latches: { decide: 'free', optional: true, about: 'module latches', options: { clamp: 'two clamps per module', toggle: 'one centre toggle' } },
  },
  params: {
    height: { min: 0.7, max: 2, unit: 'm', about: 'overall height' },
    width: { min: 0.3, max: 0.8, unit: 'x height', about: 'width' },
    depth: { min: 0.22, max: 0.6, unit: 'x height', about: 'depth' },
    post: { min: 0.025, max: 0.06, unit: 'm', about: 'post section' },
    base_h: { min: 0.04, max: 0.14, unit: 'm', about: 'base height' },
    foot_spread: { min: 0, max: 0.14, unit: 'm', about: 'feet / runners reach out past the frame' },
    cap_over: { min: 0, max: 0.03, unit: 'm', about: 'lid overhang' },
  },
  constraints: [
    { id: 'bay_fit', kind: 'value', about: 'the modules fit the frame (spare height after each module kind\'s smallest height)', slots: ['modules', 'top'], free: ['height', 'base_h'], min: 0, unit: 'm', value: (X) => X.Hi - X.minSum },
    { id: 'tip_over', kind: 'support', about: 'the rack does not tip (centre of mass over the footprint, inside distance / height)', slots: ['base', 'modules'], min: 0.2, free: ['depth', 'foot_spread', 'width'] },
    { id: 'carry', kind: 'value', about: 'carry handles only on a rack two people can lift (height)', when: (ch) => ch.top === 'handles', slots: ['top'], free: ['height'], max: 1.3, unit: 'm', value: (X) => X.H },
    { id: 'wheel_size', kind: 'value', about: 'caster wheels big enough to roll (radius)', when: (ch) => ch.base === 'casters', slots: ['base'], free: ['base_h'], min: 0.025, unit: 'm', value: (X) => (X.bh - clamp(0.25 * X.bh, 0.008, 0.02)) / 2 },
    // soft: tried, never a failure (a seed's tall frame shrinks to a short stack; the agent's height stays)
    { id: 'bay_fill', soft: true, kind: 'value', about: 'a short stack gets a frame sized to it (empty bay at the top)', slots: ['modules'], free: ['height'], max: 0.12, unit: 'm', value: (X) => X.openBay },
  ],
  // in a styled project whose detail limit needs fewer, larger parts the fit may swap these SEED picks
  calm: { base: { feet: 'skids', casters: 'skids' }, handles: { pull: 'bar' } },
  example: { language: 'industrial', frame: 'posts', base: 'casters', modules: ['box', 'drawer', 'drawer', 'screen'] },
  layout,
  build,
};
