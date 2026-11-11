// Reference archetype 2 (A1): a modular equipment rack, a utility prop with REPEATABLE slots (a stack
// of 1-6 modules, each its own kind). Built only from existing parts through the form kit. Frame: metres,
// y up, +z = the front (module faces), the floor at y = 0.
//
// Slots: frame (posts and rails), base (what stands on the floor), top, modules (repeatable), handles,
// latches. Constraints: the modules fit the frame (each kind has a smallest height), the rack does not
// tip (centre of mass over the footprint), carry handles only on a rack that two people can lift, caster
// wheels big enough to roll.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** Module kinds: smallest and largest height (m), share of the free height, mass density (for the centre of mass). Height a stack does not use stays an open bay at the top. */
const KIND = {
  drawer: { min: 0.1, max: 0.3, w: 1, rho: 1 },
  box: { min: 0.2, max: 0.6, w: 2, rho: 1.6 },
  panel: { min: 0.08, max: 0.35, w: 0.8, rho: 1 },
  shelf: { min: 0.15, max: 0.5, w: 1.5, rho: 0.35 },
  screen: { min: 0.16, max: 0.45, w: 1.5, rho: 1.2 },
};

function layout(P, ch) {
  const H = P.height, W = P.width * H, D = P.depth * H, p = P.post;
  const bh = P.base_h, capT = ch.top === 'cap' ? clamp(0.018 * H, 0.012, 0.03) : 0;
  const yTop = H - capT, railT = clamp(0.8 * p, 0.02, 0.05), deckT = clamp(0.5 * p, 0.012, 0.03);
  const y1 = bh + deckT, y2 = yTop - railT, Hi = y2 - y1;
  const mods = ch.modules || [];
  const minSum = mods.reduce((s, k) => s + KIND[k].min, 0), wSum = mods.reduce((s, k) => s + KIND[k].w, 0) || 1;
  const spare = Math.max(0, Hi - minSum);
  let y = y1;
  const bays = mods.map((k) => { const h = Math.min(KIND[k].max, KIND[k].min + spare * KIND[k].w / wSum); const b = { kind: k, y0: y, h }; y += h; return b; });
  const wi = W / 2 - p, z0 = -D / 2 + 0.5 * p, z1 = D / 2 - 0.006;
  // centre of mass: modules by kind density, the frame as a light shell
  const m = [[W * D * H * 0.15, H / 2]];
  for (const b of bays) m.push([2 * wi * (z1 - z0) * b.h * KIND[b.kind].rho, b.y0 + b.h / 2]);
  const M = m.reduce((s, x) => s + x[0], 0);
  const com = [0, m.reduce((s, x) => s + x[0] * x[1], 0) / M, (z0 + z1) / 2 * 0.2];
  const sp = ch.base === 'plinth' ? -0.02 : P.foot_spread;
  const support = { min: [-W / 2 - sp, -D / 2 - sp], max: [W / 2 + sp, D / 2 + sp] };
  return { H, W, D, p, bh, capT, yTop, railT, deckT, y1, y2, Hi, minSum, bays, wi, z0, z1, com, support, sp, anchors: {}, boxes: {}, normals: {} };
}

function build(F, P, ch, X) {
  const { W, D, p, bh, yTop, railT, deckT, wi, z0, z1 } = X;
  const tube = ch.frame === 'tube';
  const px = W / 2 - p / 2, pz = D / 2 - p / 2, ph = yTop - bh;
  // --- frame: four posts, a deck, top rails
  for (const [sx, sz, n] of [[-1, 1, 'fl'], [1, 1, 'fr'], [-1, -1, 'bl'], [1, -1, 'br']]) {
    if (tube) F.round(`post_${n}`, { from: [sx * px, bh, sz * pz], axis: 'y', r: p / 2, len: ph, kind: 'frame', tier: 'large' });
    else F.block(`post_${n}`, { w: p, h: ph, d: p, at: [sx * px, bh, sz * pz], kind: 'frame', tier: 'large' });
  }
  F.block('deck', { w: 2 * wi, h: deckT, d: D, at: [0, bh, 0], kind: 'frame', tier: 'large' });
  for (const [sz, n] of [[1, 'front'], [-1, 'back']]) F.block(`rail_top_${n}`, { w: 2 * wi, h: railT, d: p, at: [0, yTop - railT, sz * pz], kind: 'frame' });
  for (const [sx, n] of [[-1, 'l'], [1, 'r']]) F.block(`rail_top_${n}`, { w: p, h: railT, d: D - 2 * p, at: [sx * px, yTop - railT, 0], kind: 'frame' });
  if (ch.frame === 'cage') X.bays.slice(0, -1).forEach((b, i) => { for (const [sx, n] of [[-1, 'l'], [1, 'r']]) F.block(`rail_${i + 1}_${n}`, { w: p, h: 0.6 * p, d: D - 2 * p, at: [sx * px, b.y0 + b.h - 0.3 * p, 0], kind: 'frame' }); });
  if (ch.frame === 'shell') for (const [sx, n] of [[-1, 'l'], [1, 'r']]) {
    F.block(`side_${n}`, { w: 0.4 * p, h: X.y2 - X.y1, d: D - 2 * p, at: [sx * (W / 2 - 0.3 * p), X.y1, 0], kind: 'shell', tier: 'large' });
    F.ribs(`side_vent_${n}`, { face: sx < 0 ? 'left' : 'right', x: sx * (W / 2 - 0.1 * p), y: X.y1 + 0.7 * (X.y2 - X.y1), z0: -D / 4, z1: D / 4, h: 0.12 * (X.y2 - X.y1), count: 4 });
  }
  // --- modules (repeatable): carcass + front, the kind's own features
  const d = z1 - z0;
  X.bays.forEach((b, i) => {
    const n = `module${i + 1}`, h = b.h, yc = b.y0 + h / 2, fz = z1;
    const frontH = h - Math.min(0.012, 0.08 * h), frontW = 2 * wi - 0.012;
    if (b.kind === 'shelf') {
      const t = clamp(0.1 * h, 0.012, 0.025);
      F.block(`${n}_shelf`, { w: 2 * wi, h: t, d, at: [0, b.y0, z0 + d / 2], kind: 'lower', tier: 'large' });
      // the back stands in from the rear edge, under the flat of the module above (its bevel rounds the edge)
      const bd = clamp(0.06 * d, 0.012, 0.03), bz = z0 + Math.max(0.03, 0.12 * d);
      F.block(`${n}_back`, { w: 2 * wi, h: h - t, d: bd, at: [0, b.y0 + t, bz + bd / 2], kind: 'lower' });
      F.block(`${n}_lip`, { w: 2 * wi, h: 0.025, d: 0.012, at: [0, b.y0 + t, fz - 0.006], kind: 'trim' });
      const cw = Math.min(0.5 * wi, 0.3), chh = Math.min(0.6 * (h - t), 0.25);
      const cd = Math.min(0.6 * d, z1 - 0.04 - (bz + bd + 0.01), 0.35); // in front of the back, behind the lip
      F.block(`${n}_cargo`, { w: cw, h: chh, d: cd, at: [-0.35 * wi, b.y0 + t, bz + bd + 0.01 + cd / 2], kind: 'accent' });
      return;
    }
    F.block(`${n}`, { w: 2 * wi, h, d: d - 0.004, at: [0, b.y0, z0 + (d - 0.004) / 2], kind: b.kind === 'box' ? 'shell' : 'lower', tier: 'large' });
    const front = { face: 'front', c: [0, yc, fz - 0.004], size: [frontW, frontH], t: 0.004 };
    if (b.kind === 'screen') {
      F.plate(`${n}_bezel`, { ...front, kind: 'frame' });
      F.plate(`${n}_screen`, { face: 'front', c: [-0.1 * wi, yc, fz], size: [1.4 * wi, 0.7 * frontH], t: 0.002, kind: 'light' });
      F.fasteners(`${n}_key`, { face: 'front', points: [0, 1, 2].map((k) => [0.75 * wi, yc + (k - 1) * 0.22 * frontH, fz]), r: Math.min(0.012, 0.06 * frontH), t: 0.004 });
      return;
    }
    F.plate(`${n}_front`, { ...front, kind: b.kind === 'box' ? 'lower' : 'shell' });
    const ff = fz; // front face of the front plate
    if (b.kind === 'panel') {
      F.fasteners(`${n}_screw`, { face: 'front', points: [[-0.9 * wi, yc + 0.32 * frontH, ff], [0.9 * wi, yc + 0.32 * frontH, ff], [0.9 * wi, yc - 0.32 * frontH, ff], [-0.9 * wi, yc - 0.32 * frontH, ff]], r: Math.min(0.006, 0.05 * frontH) });
      F.plate(`${n}_label`, { face: 'front', c: [-0.45 * wi, yc, ff], size: [0.5 * wi, 0.3 * frontH], t: 0.0015, kind: 'detail' });
    }
    // handles on drawer / box fronts
    if ((b.kind === 'drawer' || b.kind === 'box') && ch.handles !== 'none') {
      const hw = Math.min(0.8 * wi, 0.22), hy = b.kind === 'drawer' ? yc : yc + 0.25 * frontH;
      if (ch.handles === 'recessed') F.plate(`${n}_handle`, { face: 'front', c: [0, hy, ff], size: [hw, Math.min(0.035, 0.3 * frontH)], t: 0.0015, kind: 'trim' });
      else if (ch.handles === 'pull') F.block(`${n}_handle`, { w: 0.05, h: Math.min(0.03, 0.25 * frontH), d: 0.022, at: [0, hy - Math.min(0.015, 0.125 * frontH), ff + 0.011], kind: 'control' });
      else F.block(`${n}_handle`, { w: hw, h: Math.min(0.022, 0.2 * frontH), d: 0.02, at: [0, hy - Math.min(0.011, 0.1 * frontH), ff + 0.01], kind: 'control' });
    }
    if (ch.latches !== 'none' && (b.kind === 'box' || b.kind === 'drawer')) {
      const lx = ch.latches === 'toggle' ? [0] : [-0.82 * wi, 0.82 * wi];
      const ly = b.kind === 'box' ? yc - 0.18 * frontH : yc + 0.3 * frontH;
      if (!(ch.latches === 'toggle' && b.kind === 'drawer')) lx.forEach((x, k) => F.block(`${n}_latch${k + 1}`, { w: 0.034, h: Math.min(0.04, 0.3 * frontH), d: 0.012, at: [x, ly - Math.min(0.02, 0.15 * frontH), ff + 0.006], kind: 'trim', tier: 'small' }));
    }
  });
  // --- base
  const sp = X.sp;
  if (ch.base === 'casters') {
    const plateT = clamp(0.25 * bh, 0.008, 0.02), r = (bh - plateT) / 2;
    for (const [sx, sz, n] of [[-1, 1, 'fl'], [1, 1, 'fr'], [-1, -1, 'bl'], [1, -1, 'br']]) {
      const cx = sx * (px + sp / 2), cz = sz * (pz + sp / 2), mw = Math.max(1.3 * p, 2.4 * r * 0.6) + sp;
      F.block(`caster_${n}_mount`, { w: mw, h: plateT, d: Math.max(1.3 * p, 1.2 * r) + sp, at: [cx, bh - plateT, cz], kind: 'trim' });
      F.round(`caster_${n}`, { from: [cx - 0.35 * r, r, cz], axis: 'x', r, len: 0.7 * r, kind: 'trim', sides: Math.max(12, F.L.sides) });
    }
  } else if (ch.base === 'skids') {
    for (const [sx, n] of [[-1, 'l'], [1, 'r']]) F.block(`skid_${n}`, { w: 1.3 * p + sp, h: bh, d: D + 2 * sp, at: [sx * (px + sp / 2), 0, 0], kind: 'trim', tier: 'large' });
  } else if (ch.base === 'plinth') {
    F.block('plinth', { w: W - 0.04, h: bh, d: D - 0.04, at: [0, 0, 0], kind: 'trim', tier: 'large' });
  } else {
    for (const [sx, sz, n] of [[-1, 1, 'fl'], [1, 1, 'fr'], [-1, -1, 'bl'], [1, -1, 'br']]) F.block(`foot_${n}`, { w: 1.4 * p + sp, h: bh, d: 1.4 * p + sp, at: [sx * (px + sp / 2), 0, sz * (pz + sp / 2)], kind: 'trim' });
  }
  // --- top
  if (ch.top === 'cap') {
    const over = P.cap_over;
    F.block('cap', { w: W + 2 * over, h: X.capT, d: D + 2 * over, at: [0, yTop, 0], kind: 'shell', tier: 'large' });
    F.socket('top', [0, X.H, 0], [0, 1, 0]);
  } else if (ch.top === 'handles') {
    const ht = clamp(0.6 * p, 0.018, 0.03), hh = 0.05;
    for (const [sx, n] of [[-1, 'l'], [1, 'r']]) {
      for (const [sz, m] of [[1, 'f'], [-1, 'b']]) F.block(`carry_${n}_post_${m}`, { w: ht, h: hh, d: ht, at: [sx * px, yTop, sz * D / 5], kind: 'trim' });
      F.block(`carry_${n}`, { w: ht, h: ht, d: 2 * D / 5 + ht, at: [sx * px, yTop + hh, 0], kind: 'control' });
    }
  }
  F.socket('floor', [0, 0, 0], [0, -1, 0]);
}

export default {
  id: 'equipment_rack',
  version: 1,
  about: 'modular equipment rack: a frame holding a stack of modules (drawers, boxes, panels, shelves, screens), 0.7-2 m tall',
  class: 'prop',
  drive: 'height',
  slots: {
    frame: { decide: 'required', about: 'the structure', options: { posts: 'square posts and rails', cage: 'posts with side rails at every module', shell: 'closed vented side panels', tube: 'round tube posts' } },
    base: { decide: 'required', about: 'what stands on the floor', options: { feet: 'four feet', casters: 'four wheels', skids: 'two runners', plinth: 'a recessed plinth' } },
    top: { decide: 'free', about: 'the top', options: { cap: 'overhanging lid', handles: 'two carry handles', open: 'bare rails' } },
    modules: { decide: 'free', repeat: [1, 6], about: 'the stack, bottom to top', options: { drawer: 'drawer with a handle', box: 'deep latched unit', panel: 'bolted blank panel', shelf: 'open shelf with cargo', screen: 'unit with a display' } },
    handles: { decide: 'free', optional: true, about: 'module handles', options: { bar: 'pull bar', pull: 'small pull', recessed: 'flush grip strip' } },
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
  ],
  example: { language: 'industrial', frame: 'posts', base: 'casters', modules: ['box', 'drawer', 'drawer', 'screen'] },
  layout,
  build,
};
