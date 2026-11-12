// Weapon attachments (A2): small archetypes that plug into a weapon's sockets as sub-assemblies (a host
// slot option {sub:{archetype, socket, choices:{kind}}}), designed in the host's language, or designed
// alone (art_asset design {archetype:"weapon_sight"}) to be attached in the game at the same socket.
//
// Each is authored in the HOST frame at its mount (metres, y up, +z = the muzzle): the plug anchor
// "mount" is the origin, so on a rail (look up out of the host) or at the barrel tip (look forward) the
// placement is a translation. Sockets they plug into (the weapon families name them the same way):
//   weapon_sight        plug "optic"  -> optic_rail   (mount = the centre of its base on the rail crest)
//   weapon_muzzle       plug "muzzle" -> muzzle_mount (mount = the centre of its rear face on the barrel tip)
//   weapon_underbarrel  plug "under"  -> underbarrel  (mount = the centre of its top on the bottom rail)
//   weapon_magazine     plug "mag"    -> magazine_well (mount = the centre of its top on the well floor)
// Anchors a host reads: sight "eye" (the sight line at the rear of the sight), underbarrel "hand" (where
// the support hand holds it), magazine "base" (the base plate, where a hand grips it on a reload).
import { SINK } from '../forms.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const box = (min, max) => ({ min, max });
const P = (z, y, o = {}) => ({ p: [z, y], k: 'lang', ...o });

// ---------- sights ----------
function sightLayout(P0, ch) {
  const bw = P0.base_w, s = P0.size, k = ch.kind;
  const base = { h: 0.006 * s, w: bw + 0.004 };
  let L, H, eyeY, W;
  if (k === 'iron') { L = 0.028 * s; H = base.h + 0.016 * s * P0.height; W = bw + 0.006; eyeY = H - 0.0045 * s; }
  else if (k === 'reflex') { L = 0.055 * s; W = clamp(0.034 * s, bw + 0.006, 0.05); H = base.h + 0.032 * s * P0.height; eyeY = base.h + 0.5 * (H - base.h); }
  else if (k === 'holo') { L = 0.085 * s; W = clamp(0.038 * s, bw + 0.008, 0.052); H = base.h + 0.04 * s * P0.height; eyeY = base.h + 0.55 * (H - base.h); }
  else { L = 0.24 * s * P0.scope_len; const r = 0.0135 * s; W = 2 * r * 1.45; H = 0.016 * P0.height + 2 * r * 1.45; eyeY = H - r * 1.45; }
  return { L, H, W, eyeY, base, z0: -L / 2, z1: L / 2, anchors: { mount: [0, 0, 0], eye: [0, eyeY, -L / 2] }, boxes: { body: box([-W / 2, 0, -L / 2], [W / 2, H, L / 2]) } };
}
function sightBuild(F, P0, ch, D) {
  const { L, H, W, base } = D, k = ch.kind, bw = P0.base_w;
  if (k === 'iron') {
    // a clamp block on the rail and ONE upright: two ears and a notch between them, across x
    F.block('clamp', { w: bw + 0.004, h: base.h, d: L, at: [0, 0, 0], kind: 'frame', tier: 'medium' });
    const nw = 0.004, ear = (W - nw) / 2, top = H, yb = base.h - SINK, nb = top - 0.0045, t = Math.min(0.009, 0.4 * L);
    const q = { r: 0.0009, n: 3 }, pts = [[-W / 2, yb, q], [W / 2, yb, q], [W / 2, top - 0.002, q], [W / 2 - ear * 0.25, top, q], [nw / 2, top, q], [nw / 2, nb, q], [-nw / 2, nb, q], [-nw / 2, top, q], [-W / 2 + ear * 0.25, top, q], [-W / 2, top - 0.002, q]];
    F.part({ type: 'shape', name: 'aperture', plane: 'xy', points: pts, d: t, at: [0, 0, -L / 2 + t / 2 + 0.002] }, { kind: 'frame', tier: 'medium', thin: t });
    F.socket('sight', [0, nb + 0.0015, -L / 2], [0, 0, 1]);
    return;
  }
  if (k === 'scope') {
    const r = 0.0135 * P0.size, yc = D.eyeY, z0 = -L / 2, rb = 1.45 * r, rr = 1.32 * r;
    // the mount: a low base with two saddles the tube sits on (one part, a side profile across x)
    // (the saddles sit under the plain tube, clear of the bells and the turret ring)
    const sh = yc - r, a0 = z0 + 0.22 * L, a1 = z0 + 0.38 * L, b0 = z0 + 0.6 * L, b1 = z0 + 0.675 * L, rp = 0.004;
    const poly = [P(a0 - rp, 0), P(b1 + rp, 0), P(b1 + rp, base.h, { k: 'soft' }), P(b1, sh, { k: 'soft' }), P(b0, sh, { k: 'soft' }), P(b0 - rp, base.h + 0.0015, { k: 'soft' }), P(a1 + rp, base.h + 0.0015, { k: 'soft' }), P(a1, sh, { k: 'soft' }), P(a0, sh, { k: 'soft' }), P(a0 - rp, base.h, { k: 'soft' })];
    F.piece('mount', poly, { w: Math.min(bw + 0.004, 1.5 * r), kind: 'frame', tier: 'medium' });
    // ONE turned tube: eyepiece bell, tube, turret saddle, tube, objective bell; lenses recessed in both ends
    const din = 0.003, rl = 0.78 * rb;
    const prof = [[0, din], [rl, din], [rl, 0], [rb, 0], [rb, 0.14 * L], [r, 0.2 * L], [r, 0.4 * L], [rr, 0.42 * L], [rr, 0.58 * L], [r, 0.6 * L], [r, 0.68 * L], [rb, 0.8 * L], [rb, L], [rl, L], [rl, L - din], [0, L - din]];
    F.head('tube', { from: [0, yc, z0], profile: prof, kind: 'shell', tier: 'large', fillet: 0.0012 });
    F.collar('lens_rear', { at: [0, yc, z0 + din - 0.0012], r: rl - 0.0004, len: 0.0012, kind: 'glass', tier: 'small' });
    F.collar('lens_front', { at: [0, yc, z0 + L - din], r: rl - 0.0004, len: 0.0012, kind: 'glass', tier: 'small' });
    // turrets: elevation on top, windage on the right, on the saddle ring (seated by at most 1.3 mm)
    const rt = 0.0062 * P0.size, ht = 0.008 * P0.size, zc = z0 + 0.5 * L, sit = Math.sqrt(rr * rr - rt * rt) - 0.0003;
    F.round('turret_top', { from: [0, yc + sit, zc], axis: 'y', r: rt, len: ht, kind: 'control', tier: 'medium' });
    F.round('turret_side', { from: [sit, yc, zc], axis: 'x', r: rt, len: 0.8 * ht, kind: 'trim', tier: 'medium' });
    F.socket('sight', [0, yc, z0], [0, 0, 1]);
    return;
  }
  // reflex / holo: a clamp base and a hood around a glass pane
  const bh = base.h, z0 = -L / 2;
  if (k === 'reflex') {
    F.block('base', { w: Math.min(W, bw + 0.008), h: bh, d: L, at: [0, 0, 0], kind: 'frame', tier: 'medium' });
    // the hood: ONE block standing on the base with a window cut through it along the sight line, a pane in it
    // (the window's rim is wider than the hood's bevel plus the cutter's flare: the cut stays on the flat faces)
    const d = 0.4 * L, zc = z0 + 0.55 * L, hh = H - bh + SINK;
    const t = Math.max(clamp(0.1 * W, 0.0028, 0.0045), F.bevel(Math.min(W, hh, d), 'large').width + 0.0032);
    F.block('hood', { w: W, h: hh, d, at: [0, bh - SINK, zc], kind: 'shell', tier: 'large' });
    const ww = W - 2 * t, wh = hh - 2 * t, yc = bh - SINK + hh / 2;
    F.cut('hood', { at: [0, yc, zc - d / 2], dir: [0, 0, 1], up: [0, 1, 0], size: [ww, wh], depth: d, shape: 'rect', through: true, name: 'cut_window', kind: 'recess' });
    // the pane: a see-through holographic card in the window (not a solid: nothing to seat or float)
    F.parts.push({ type: 'holo', name: F.name('lens'), w: ww, h: wh, at: [0, yc - wh / 2, zc], color: F.colour('glass'), opacity: 0.35 });
    F.socket('sight', [0, D.eyeY, z0], [0, 0, 1]);
    return;
  }
  // holo: one block body with a window cut through it along z, a pane in the middle of the tunnel
  F.block('body', { w: W, h: H - bh + SINK, d: L, at: [0, bh - SINK, 0], kind: 'shell', tier: 'large' });
  F.block('base', { w: Math.min(W - 0.004, bw + 0.008), h: bh, d: 0.8 * L, at: [0, 0, 0], kind: 'frame', tier: 'medium' });
  const bvB = F.bevel(Math.min(W, H - bh + SINK, L), 'large').width + 0.0032;
  const ww = W - 2 * Math.max(bvB, clamp(0.14 * W, 0.0035, 0.006)), wh = (H - bh) - 2 * Math.max(bvB, clamp(0.14 * (H - bh), 0.0035, 0.006)), yc = bh + (H - bh) / 2 + 0.0008;
  F.cut('body', { at: [0, yc, z0], dir: [0, 0, 1], up: [0, 1, 0], size: [ww, wh], depth: L, shape: 'rect', through: true, name: 'cut_window', kind: 'recess' });
  F.parts.push({ type: 'holo', name: F.name('lens'), w: ww, h: wh, at: [0, yc - wh / 2, z0 + 0.62 * L], color: F.colour('glass'), opacity: 0.35 });
  // a control pad on the right side (the hand finds it in first person)
  F.plate('buttons', { face: 'right', c: [W / 2, bh + 0.35 * (H - bh), z0 + 0.25 * L], size: [0.16 * L, 0.012], t: 0.0016, kind: 'control', tier: 'small' });
  F.socket('sight', [0, D.eyeY, z0], [0, 0, 1]);
}
export const weaponSight = {
  id: 'weapon_sight', version: 1,
  about: 'weapon sight: iron rear sight, reflex hood, holographic box or scope; plugs onto a rail (optic_rail)',
  class: 'fp_weapon', drive: 'base_w',
  plug: { type: 'optic', anchor: 'mount', look: [0, -1, 0], up: [0, 0, 1] },
  slots: { kind: { decide: 'required', about: 'the sight', options: { iron: 'notched rear sight', reflex: 'open hood with a glass pane', holo: 'box body with a window', scope: 'magnified tube on a mount' } } },
  params: {
    base_w: { min: 0.014, max: 0.026, unit: 'm', about: 'rail width it clamps on' },
    size: { min: 0.85, max: 1.2, unit: 'ratio', about: 'overall scale' },
    height: { min: 0.85, max: 1.25, unit: 'ratio', about: 'height scale' },
    scope_len: { min: 0.85, max: 1.25, unit: 'ratio', about: 'scope tube length scale' },
  },
  constraints: [{ id: 'sight_room', kind: 'value', about: 'the sight body is taller than its base', free: ['height'], min: 0.004, unit: 'm', value: (D) => D.H - D.base.h }],
  example: { kind: 'reflex', language: 'angular' },
  layout: sightLayout, build: sightBuild,
};

// ---------- muzzle devices ----------
function muzzleLayout(P0, ch) {
  const r = P0.bore_r, k = ch.kind;
  const R = r * ({ brake: 1.9, flash: 1.55, can: 2.5, comp: 1.8, cage: 2.1, emitter: 2.2 }[k]) * P0.size;
  const L = ({ brake: 0.055, flash: 0.045, can: 0.15, comp: 0.035, cage: 0.06, emitter: 0.04 }[k]) * P0.len * (k === 'can' ? 1 : P0.size);
  return { r, R, L, anchors: { mount: [0, 0, 0], tip: [0, 0, L] }, boxes: { body: box([-R, -R, 0], [R, R, L]) } };
}
function muzzleBuild(F, P0, ch, D) {
  const { r, R, L } = D, k = ch.kind, f = Math.max(0.001, 0.08 * R);
  const coll = Math.min(0.012, 0.22 * L);
  if (k === 'can') {
    // a suppressor: a coupling collar, the can with two grooves and a front cap with the bore
    const prof = [[0, 0], [1.25 * r, 0], [1.25 * r, coll], [R, coll + 0.004], [R, 0.3 * L], [0.94 * R, 0.31 * L], [0.94 * R, 0.33 * L], [R, 0.34 * L], [R, 0.66 * L], [0.94 * R, 0.67 * L], [0.94 * R, 0.69 * L], [R, 0.7 * L], [R, L - 0.004], [0.85 * R, L], [0, L]];
    F.head('body', { from: [0, 0, 0], profile: prof, kind: 'barrel', tier: 'large', fillet: f });
  } else if (k === 'cage' || k === 'emitter') {
    if (k === 'cage') {
      // rear collar, front ring and the bars between: one turned rear, one turned front, bars as one mirrored part
      F.head('collar', { from: [0, 0, 0], profile: [[0, 0], [R, 0], [R, 0.22 * L], [0, 0.22 * L]], kind: 'barrel', tier: 'large', fillet: f });
      F.head('ring', { from: [0, 0, 0.78 * L], profile: [[0.78 * R, 0], [R, 0], [R, 0.22 * L], [0.55 * R, 0.22 * L], [0.55 * R, 0], [0.78 * R, 0]], kind: 'barrel', tier: 'large', fillet: f });
      const br = Math.max(0.0018, 0.13 * R), off = 0.8 * R - br;
      F.round('bars', { from: [off, 0, 0.22 * L - SINK], axis: 'z', r: br, len: 0.56 * L + 2 * SINK, kind: 'frame', tier: 'medium' });
      F.mirror('bars');
      F.collar('core', { at: [0, 0, 0.22 * L], r: 0.45 * R, len: 0.0015, kind: 'light', tier: 'small' });
    } else {
      // a flared emitter bell with a glowing ring recessed in its face
      const prof = [[0, 0], [1.2 * r, 0], [1.2 * r, coll], [0.85 * R, 0.45 * L], [R, L - 0.003], [R, L], [0.72 * R, L], [0.72 * R, L - 0.005], [0, L - 0.005]];
      F.head('body', { from: [0, 0, 0], profile: prof, kind: 'barrel', tier: 'large', fillet: f });
      F.collar('core', { at: [0, 0, L - 0.005], r: 0.58 * R, len: 0.0015, kind: 'light', tier: 'small' });
    }
  } else {
    const span = L - coll - 0.008;
    if (k === 'flash') {
      // flash hider: a tapered turned body with slots cut round its front half (prongs between them)
      F.head('body', { from: [0, 0, 0], profile: [[0, 0], [1.2 * r, 0], [1.2 * r, coll], [0.9 * R, coll + 0.003], [R, L - 0.004], [0.9 * R, L], [0, L]], kind: 'barrel', tier: 'large', fillet: f });
      const sw = Math.max(0.0022, 0.24 * R), sl = 0.42 * L;
      for (const face of ['top', 'bottom', 'left', 'right']) F.cutFace('body', { face, c: face === 'top' ? [0, R, L - sl / 2 - 0.004] : face === 'bottom' ? [0, -R, L - sl / 2 - 0.004] : [face === 'right' ? R : -R, 0, L - sl / 2 - 0.004], size: face === 'top' || face === 'bottom' ? [sw, sl] : [sl, sw], depth: 0.4 * R, shape: 'slot', name: 'cut_slot_' + face, claim: false, sag: R * (1 - Math.cos(Math.max(Math.asin(Math.min(1, sw / (2 * R))), Math.PI / Math.max(16, F.L.sides)))) + 0.0003 });
    } else {
      // brake / compensator: a coupling collar and a block body with flat sides, ports cut through the flats
      F.head('collar', { from: [0, 0, 0], profile: [[0, 0], [1.2 * r, 0], [1.2 * r, coll + SINK], [0, coll + SINK]], kind: 'barrel', tier: 'medium', fillet: Math.min(0.001, 0.2 * r) });
      const bw = 2 * R * 0.92, bh = 2 * R * (k === 'comp' ? 0.85 : 0.95);
      F.block('body', { w: bw, h: bh, d: L - coll, at: [0, -bh / 2, coll + (L - coll) / 2], kind: 'barrel', tier: 'large' });
      const n = k === 'comp' ? 2 : 3, pl = span / (n + (n - 1) * 0.7), ph = 0.62 * bh;
      for (const face of ['left', 'right']) {
        const sx = face === 'right' ? 1 : -1;
        F.cutFace('body', { face, c: [sx * bw / 2, 0, coll + 0.004 + pl / 2], size: [pl, ph], depth: 0.3 * bw, shape: F.cutShape('rect'), name: 'cut_port_' + face, array: { count: n, step: [0, 0, 1.7 * pl] }, claim: false });
      }
      if (k === 'comp') F.cutFace('body', { face: 'top', c: [0, bh / 2, coll + 0.004 + 0.5 * span], size: [0.42 * bw, 0.6 * span], depth: 0.3 * bh, shape: 'slot', name: 'cut_top', claim: false });
    }
    // the bore at the front face
    F.cut('body', { at: [0, 0, L], dir: [0, 0, -1], up: [0, 1, 0], size: [1.4 * r, 1.4 * r], depth: Math.min(0.01, 0.3 * L), shape: 'round', name: 'cut_bore' });
  }
  F.socket('muzzle', [0, 0, L], [0, 0, 1]);
}
export const weaponMuzzle = {
  id: 'weapon_muzzle', version: 1,
  about: 'muzzle device: brake, flash hider, suppressor can, compensator, energy cage or emitter bell; plugs onto a barrel tip (muzzle_mount)',
  class: 'fp_weapon', drive: 'bore_r',
  plug: { type: 'muzzle', anchor: 'mount', look: [0, 0, -1], up: [0, 1, 0] },
  slots: { kind: { decide: 'required', about: 'the device', options: { brake: 'ported block', flash: 'slotted cone', can: 'suppressor', comp: 'short ported compensator', cage: 'energy cage of bars', emitter: 'energy bell with a glowing ring' } } },
  params: {
    bore_r: { min: 0.005, max: 0.016, unit: 'm', about: 'barrel tip radius it seats on' },
    size: { min: 0.9, max: 1.2, unit: 'ratio', about: 'radius scale' },
    len: { min: 0.85, max: 1.25, unit: 'ratio', about: 'length scale' },
  },
  constraints: [],
  example: { kind: 'brake', language: 'angular' },
  layout: muzzleLayout, build: muzzleBuild,
};

// ---------- underbarrel ----------
function underLayout(P0, ch) {
  const k = ch.kind, s = P0.size, bw = P0.base_w;
  const H = { grip: 0.085, angled: 0.04, light: 0.032, bipod: 0.03 }[k] * s, L = { grip: 0.045, angled: 0.075, light: 0.09, bipod: 0.11 }[k] * s;
  const hand = k === 'grip' ? [0, -0.6 * H, 0] : k === 'angled' ? [0, -0.5 * H, 0.1 * L] : [0, -0.012, 0];
  return { H, L, bw, anchors: { mount: [0, 0, 0], hand }, boxes: { body: box([-0.025, -H, -L / 2], [0.025, 0, L / 2]) } };
}
function underBuild(F, P0, ch, D) {
  const { H, L, bw } = D, k = ch.kind, ch_ = 0.007;
  // every kind clamps to the rail with one block (its top on the rail crest)
  // (a light's clamp sits behind its bezel; a bipod's over its hinge)
  const cl = k === 'light' ? 0.5 * L : k === 'bipod' ? 0.03 : Math.min(L, k === 'grip' ? 0.045 : 0.05), cz = k === 'light' ? -L / 2 + cl / 2 + 0.004 : k === 'bipod' ? -L / 2 + 0.02 : 0;
  // (a vertical grip's clamp covers the grip's flat top all round: no bare cap rim beside it)
  const gripTop = k === 'grip' ? [1.04 * 0.026 * P0.size + 0.004, 1.04 * 0.03 * P0.size + 0.004] : [0, 0];
  F.block('clamp', { w: Math.max(bw + 0.006, gripTop[0]), h: ch_, d: Math.max(cl, gripTop[1]), at: [0, -ch_, cz], kind: 'frame', tier: 'medium' });
  if (k === 'grip') {
    const w = 0.026 * P0.size, d = 0.03 * P0.size, h = H - ch_ + SINK, rake = Math.tan(8 * Math.PI / 180) * h;
    F.column('grip', { base: [0, -H, rake], h, w, d, lean: [0, -rake], profile: [[0, 1.12], [0.08, 1.1], [0.16, 1], [0.85, 1], [1, 1.04]], cap: 0.004, kind: 'grip', tier: 'large' });
  } else if (k === 'angled') {
    const h = H - ch_ + SINK, z0 = -L / 2, z1 = L / 2;
    F.piece('grip', [P(z0, -ch_ + SINK), P(z1, -ch_ + SINK), P(z1 - 0.15 * L, -ch_ - h * 0.4, { size: 0.5 }), P(z0 + 0.3 * L, -ch_ - h), P(z0, -ch_ - 0.35 * h, { size: 0.5 })], { w: 0.024 * P0.size, kind: 'grip', tier: 'large' });
  } else if (k === 'light') {
    const r = 0.012 * P0.size, yc = -ch_ - r + SINK, z0 = -L / 2;
    F.head('body', { from: [0, yc, z0], profile: [[0, 0], [0.8 * r, 0], [r, 0.08 * L], [r, 0.7 * L], [1.25 * r, 0.78 * L], [1.25 * r, L], [0.9 * r, L], [0.9 * r, L - 0.003], [0, L - 0.003]], kind: 'shell', tier: 'large', fillet: 0.001 });
    F.collar('lens', { at: [0, yc, z0 + L - 0.003], r: 0.8 * r, len: 0.0015, kind: 'light', tier: 'small' });
    F.plate('switch', { face: 'right', c: [r * 0.98, yc, z0 + 0.25 * L], size: [0.012, 0.007], t: 0.002, kind: 'control', tier: 'small', claim: false });
  } else {
    // bipod: a hinge block and two legs folded forward along the barrel (one mirrored part)
    const hy = -ch_ - 0.011 + SINK, legW = 0.008, legL = L - 0.016;
    F.block('hinge', { w: 0.034, h: 0.011, d: 0.018, at: [0, hy, -L / 2 + 0.02], kind: 'frame', tier: 'medium' });
    F.block('leg', { w: legW, h: legW, d: legL, at: [0.0105, hy - legW + SINK, -L / 2 + 0.012 + legL / 2], kind: 'furniture', tier: 'medium' });
    F.mirror('leg');
    F.block('foot', { w: 0.012, h: 0.006, d: 0.012, at: [0.0105, hy - legW - 0.006 + 2 * SINK, L / 2 - 0.008], kind: 'grip', tier: 'small' });
    F.mirror('foot');
  }
}
export const weaponUnderbarrel = {
  id: 'weapon_underbarrel', version: 1,
  about: 'underbarrel attachment: vertical or angled foregrip, light or folded bipod; plugs onto a bottom rail (underbarrel)',
  class: 'fp_weapon', drive: 'base_w',
  plug: { type: 'under', anchor: 'mount', look: [0, 1, 0], up: [0, 0, 1] },
  slots: { kind: { decide: 'required', about: 'the attachment', options: { grip: 'vertical foregrip', angled: 'angled foregrip', light: 'weapon light', bipod: 'folded bipod' } } },
  params: {
    base_w: { min: 0.014, max: 0.026, unit: 'm', about: 'rail width it clamps on' },
    size: { min: 0.9, max: 1.15, unit: 'ratio', about: 'overall scale' },
  },
  constraints: [],
  example: { kind: 'grip', language: 'rounded' },
  layout: underLayout, build: underBuild,
};

// ---------- magazines ----------
function magLayout(P0, ch) {
  const k = ch.kind, L = P0.length, w = P0.width, d = P0.depth, ins = P0.insert;
  const drumR = k === 'drum' ? clamp(0.55 * L, 0.035, 0.06) : 0;
  const curve = k === 'curved' ? P0.curve : 0;
  const lean = Math.tan(curve * Math.PI / 180) * L; // the bottom moves forward by this (a curved mag)
  const bp = k === 'cell' ? 0.012 : 0.006;
  // (partsOf top: none: the inserted top is a layout box, not the parts: the parts run on below the well)
  return { L, w, d, ins, drumR, lean, bp, partsOf: { top: [] }, anchors: { mount: [0, 0, 0], base: [0, -L, lean] }, boxes: { body: box([-Math.max(w, k === 'drum' ? 0.06 : w) / 2, -L - (k === 'drum' ? drumR : 0), -d / 2 - 0.002], [Math.max(w, 0.0) / 2, 0, d / 2 + lean + 0.002]), top: box([-w / 2, -ins, -d / 2], [w / 2, 0, d / 2]) } };
}
function magBuild(F, P0, ch, D) {
  const { L, w, d, ins, lean, bp } = D, k = ch.kind;
  if (k === 'drum') {
    // a feed tower into the well and a drum across it, the drum seated on the tower by SINK
    // (the drum hugs the well: the tower is the inserted part plus a short neck)
    const th = Math.min(0.6 * L, ins + 0.014), R = D.drumR;
    F.piece('tower', [P(-d / 2, 0, { k: 'soft' }), P(d / 2, 0, { k: 'soft' }), P(d / 2, -th), P(-d / 2, -th)], { w, kind: 'mag', tier: 'large' });
    const dw = Math.max(1.8 * w, 0.05);
    // (a big round form: 20+ sides whatever the language, so its facets stay under the crease angle)
    F.round('drum', { from: [-dw / 2, -th - R + SINK, 0.15 * R], axis: 'x', r: R, len: dw, kind: 'mag', tier: 'large', sides: Math.max(20, F.L.sides) });
// a raised cover disc on each face (the winding cap), seated SINK into the face
    for (const sd of [-1, 1]) F.round(sd < 0 ? 'cap_l' : 'cap_r', { from: [sd < 0 ? -dw / 2 - 0.003 + SINK : dw / 2 - SINK, -th - R + SINK, 0.15 * R], axis: 'x', r: 0.55 * R, len: 0.003, kind: 'frame', tier: 'medium' });
    return;
  }
  // a box or curved body (one side profile across x), a base plate below it
  const z0 = -d / 2, z1 = d / 2, yb = -(L - bp);
  const mid = k === 'curved' ? 0.45 : 0;
  // (the foot's corners stay under 3 mm: a chamfer that size still reads as a bevel)
  const fs = Math.min(0.4, 0.003 / Math.max(1e-6, F.L.corner.size * Math.min(d, L)));
  const poly = [P(z0, 0, { k: 'soft' }), P(z1, 0, { k: 'soft' }), P(z1 + mid * lean * 0.5, yb * 0.5, { k: 'soft' }), P(z1 + lean, yb, { size: fs }), P(z0 + lean, yb, { size: fs }), P(z0 + mid * lean * 0.5, yb * 0.5, { k: 'soft' })];
  F.piece('body', poly, { w, kind: 'mag', tier: 'large' });
  // (its big corner arcs in 4 segments: each turn under the crease angle, so the foot below a grip reads round)
  { const B = F.parts[F.parts.length - 1]; B.points = B.points.map((q) => (q[2]?.r >= 0.002 ? [q[0], q[1], { ...q[2], n: 4 }] : q)); }
  // the base plate: wider and longer than the body, its top seated SINK into the body's bottom
  F.block('base', { w: w + 0.004, h: bp, d: d + 0.006, at: [0, yb - bp + SINK, (z0 + z1) / 2 + lean], kind: k === 'cell' ? 'frame' : 'grip', tier: 'medium', rotate: null });
  // a witness window or a glowing charge window on the right side (the side the player sees)
  // (on the part below the well, centred on it: never across the well's mouth)
  const vis = L - ins - bp, wz = (z0 + z1) / 2 + lean * 0.5, wy = -(ins + 0.5 * vis), ww = Math.min(0.5 * d, 0.02), wh = Math.min(0.6 * vis, 0.05);
  // (a magazine riding mostly inside a grip shows only its foot: no strip or label on it)
  const deco = wh > 0.008 && ins <= 0.25 * L;
  if (deco && k === 'cell') { F.strip('charge', { target: 'body', face: 'right', c: [w / 2, wy, wz], len: wh, w: Math.min(0.4 * d, 0.01), axis: 'y' }); }
  // (a box or curved magazine: a thin label plate on the side, the marking role; a window cut that narrow
  // left razor rims on the bent body)
  else if (deco && k !== 'pistol') F.plate('label', { face: 'right', c: [w / 2, wy, wz], size: [Math.min(0.6 * d, 0.02), Math.min(wh, 0.03)], t: 0.0008, kind: 'marking', tier: 'small' });
}
export const weaponMagazine = {
  id: 'weapon_magazine', version: 1,
  about: 'magazine: straight box, curved box, drum, energy cell or pistol magazine; plugs into a well (magazine_well)',
  class: 'fp_weapon', drive: 'length',
  plug: { type: 'mag', anchor: 'mount', look: [0, 1, 0], up: [0, 0, 1] },
  slots: { kind: { decide: 'required', about: 'the magazine', options: { box: 'straight box', curved: 'curved box', drum: 'drum', cell: 'energy cell with a charge window', pistol: 'slim pistol magazine' } } },
  params: {
    length: { min: 0.05, max: 0.26, unit: 'm', about: 'length below its top' },
    width: { min: 0.016, max: 0.04, unit: 'm', about: 'width (x)' },
    depth: { min: 0.022, max: 0.075, unit: 'm', about: 'front to back (z)' },
    insert: { min: 0.006, max: 0.04, unit: 'm', about: 'how far it goes up into its well' },
    curve: { min: 4, max: 22, unit: 'deg', about: 'forward curve of a curved magazine' },
  },
  constraints: [{ id: 'mag_out', kind: 'value', about: 'the magazine shows below its well', free: ['length'], min: 0.01, unit: 'm', value: (D) => D.L - D.ins }],
  example: { kind: 'box', language: 'industrial', length: 0.14, width: 0.024, depth: 0.06, insert: 0.02 },
  layout: magLayout, build: magBuild,
};

export const ATTACHMENTS = [weaponSight, weaponMuzzle, weaponUnderbarrel, weaponMagazine];
