// Weapon core (A2): the layout and build every weapon family shares (pistol, smg, rifle, shotgun, sniper,
// lmg, energy). A family (weapons.js) is data: which slots and options it offers, its number ranges and
// its constraints; this file turns resolved choices into the anatomy of a weapon.
//
// Frame: metres, y up, +z = the muzzle, x right; the bore axis is y = 0, x = 0. Long guns: the receiver's
// rear face is z = 0 (the stock runs back from it to the butt; a bullpup's butt is z = 0); pistols: the
// slide's rear face is z = 0.
//
// Anatomy (part names; every one is ONE physical form): upper (receiver or slide), lower (receiver lower,
// magazine well, pistol frame), grip, trigger, trigger_guard, handguard (shroud or pump), barrel, stock,
// butt (pad), rail_top / rail_bottom / rail_l / rail_r, front_sight, selector, charging_handle, bolt_carrier,
// latch_mag, cover (a split receiver's top cover), handle (carry handle), tube (shotgun tube magazine),
// coils (energy), plus the attachments named <slot>_<part> (sight_tube, muzzle_body, magazine_body ...).
// Cut-ins are cutters named cut_<what> (ports, vents, serrations, wells, lightening cuts): consumed by the
// build, they leave real recesses with the dark role inside.
//
// Sockets (the same names on every family; look = the way out of the socket, up = the socket's up):
//   muzzle          the bore exit at the front of the muzzle device (or the barrel crown)   look +z, up +y
//   muzzle_mount    the barrel tip a muzzle device seats on                                    look +z, up +y
//   sight           the sight line at the rear of the sight (iron notch, optic centre)        look +z, up +y
//   optic_rail      the top rail crest where a sight mounts                                    look +y, up +z
//   underbarrel     the bottom rail crest where an underbarrel attachment mounts               look -y, up +z
//   magazine        the magazine well floor (the magazine's top sits here)                    look = out along the magazine, up = its front
//   grip_r          the trigger hand: the middle of the grip                                   look +z, up = up the grip
//   grip_l          the support hand: foregrip, handguard underside, or the pistol grip's left look +z, up +y
//   stock_shoulder  the centre of the butt pad (long guns with a stock or a bullpup butt)     look -z, up +y
//   eject           the middle of the ejection port (casings leave along look)                look out right and up
//   charging_handle the charging handle knob (pistol: the slide's grip serrations)           look = the way it is pulled (-z)
// Moving parts are separate parts with a pivot; the recipe lists them under rig.moves with how they move
// and how far: trigger (hinge, deg), selector (hinge, deg), charging_handle / bolt / slide / pump (slide
// along -z, metres), magazine (slide out along its socket look, metres), cover (hinge, deg).
import { LANGUAGES } from '../languages.js';
import { stationsOf, SINK, joinGapFor } from '../forms.js';
/** How deep a grip's flat top seats into the underside it rises into (m). */
const GRIP_SEAT = 0.0005;
import { easeProfile } from '../formsweapon.js';

const rad = (d) => d * Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const box = (min, max) => ({ min, max });
const R5 = (v) => Math.round(v * 1e5) / 1e5;
const P = (z, y, o = {}) => ({ p: [z, y], k: 'lang', ...o });
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const NONE = box([0, -9, 0], [0, -9, 0]);

/** Slot option tables shared by the families (a family offers a subset). */
export const OPT = {
  layout: { conventional: 'magazine ahead of the grip', bullpup: 'magazine behind the grip, the receiver is the stock', grip_feed: 'magazine inside the grip' },
  receiver: { slab: 'flat top, raked nose', stepped: 'raised rear deck', sloped: 'top falls toward the muzzle', split: 'thin upper with a separate top cover' },
  handguard: { shroud: 'vented heat shroud', railed: 'rails on the sides and below', slim: 'narrow tapered handguard' },
  barrel: { short: 'barely past the handguard', standard: 'a hand past the handguard', long: 'well past the handguard' },
  stock: { solid: 'solid stock with a recessed panel', skeletal: 'stock with a lightening cut through it', folding: 'folding frame stock', none: 'no stock' },
  grip: { raked: 'raked pistol grip', upright: 'steep grip', ergo: 'grip with a palm swell' },
  feed: { ballistic: 'cartridges: ejection port, bolt', energy: 'energy cell: glow strips, vents, coils' },
};

/** The line signature of resolved choices (design.js puts it in ch.sig). */
const sigOf = (ch) => ch.sig || {};

// ---------------------------------------------------------------- layout
export function weaponLayout(P0, ch, fam) {
  return fam.pistol ? pistolLayout(P0, ch, fam) : longLayout(P0, ch, fam);
}

/** The well and magazine frame: mouth centre M on the host's underside, axis a (down along the magazine). */
function magFrame(M, angle, ins) {
  const a = [0, -Math.cos(rad(angle)), Math.sin(rad(angle))], up = [0, Math.sin(rad(angle)), Math.cos(rad(angle))];
  const floor = M.map((v, k) => v - a[k] * ins);
  return { a, up, floor };
}

function longLayout(P0, ch, fam) {
  const lang = LANGUAGES[ch.language];
  const L = P0.length, W = P0.width, Hu = P0.receiver_h, Hl = P0.lower_h;
  const bull = ch.layout === 'bullpup', gfeed = ch.layout === 'grip_feed', energy = ch.feed === 'energy', tube = ch.magazine === 'tube', nomag = !ch.magazine || ch.magazine === 'none';
  const uB = 0.4 * Hu, yU0 = -uB, yU1 = Hu - uB, yL0 = yU0 - Hl;
  const stock = bull ? 'butt' : ch.stock;
  const Ls = bull || stock === 'none' ? 0 : P0.stock_len;
  const ex = L * ({ short: 0.025, standard: 0.075, long: 0.15 }[ch.barrel] + 0.06 * P0.barrel_out);
  const tip = L - Ls;
  const Lr = P0.receiver_len * L + (bull ? fam.bullpupAdd ?? 0.2 : 0);
  // the handguard takes at most maxHand of the length: a longer gun shows more barrel (silhouette, not a lance)
  const Lh = Math.min(tip - Lr - ex, (fam.maxHand ?? 0.42) * L), exr = tip - Lr - Lh;
  // magazine
  const mag = ch.magazine, md0 = mag === 'drum' ? 0.034 : fam.magDepth * (mag === 'cell' ? 0.8 : 1), mw0 = clamp(0.5 * W, 0.017, 0.026);
  // grip
  const gl = P0.grip_len, ga = ch.grip === 'upright' ? P0.grip_angle * 0.55 : P0.grip_angle, gw = clamp(0.78 * W, 0.025, 0.032);
  const gd = gfeed ? md0 + 0.014 : ch.grip === 'ergo' ? 0.05 : 0.045;
  // (a grip-feed magazine rides inside the oval grip: its box stays inside the oval, 0.6 of the grip's sizes)
  const md = gfeed ? R5(0.6 * gd) : md0, mw = gfeed ? R5(Math.min(mw0, 0.6 * gw)) : mw0;
  // (the grip's top stays on the flat underside, clear of the lower's rounded rear end at z 0)
  const zg = bull ? Lr * (0.5 + 0.28 * P0.grip_at) : Math.max(Lr * (0.14 + 0.26 * P0.grip_at), 0.6 * gd + 0.016);
  const joinGap = joinGapFor(lang, [gw, gd]);
  const zt = zg + gd / 2 + P0.trigger_gap;
  const th = 0.022;
  // the grip's front at its top (the join flares it) and the room a trigger guard needs behind the blade
  const gripFront = zg + (gd / 2) * ({ blended: 1.18, stepped: 1.1, clamped: 1.12 }[lang.join] ?? 1.15) + 0.002, guardRoom = zt - 0.0045 - 0.006 - 0.005 - gripFront;
  // the magazine well
  const wall = 0.0045, Hw = tube || nomag ? 0 : P0.well_drop;
  const yWb = yL0 - Hw;
  const ins = nomag || tube ? 0 : gfeed ? 0.5 * gl : Math.min(0.028, Hl + Hw - 0.006);
  let zm;
  if (bull) zm = zg - gd / 2 - 0.02 - P0.mag_gap - md / 2;
  else if (gfeed) zm = zg;
  else zm = zt + 0.032 + P0.mag_gap + md / 2;
  const ma = gfeed ? -ga : mag === 'curved' ? 4 : P0.mag_angle;
  // the trigger guard's front post lands on the flat underside, behind the well's ramp
  const guardFront = zt + 0.0045 + 0.008 + 0.005;
  // the lower receiver's extent (it carries the grip, the trigger and the well)
  const zw0 = zm - md / 2 - wall - Math.sin(rad(Math.abs(ma))) * ins, zw1 = zm + md / 2 + wall + Math.sin(rad(Math.abs(ma))) * ins;
  const zl0 = bull ? Math.max(0.012, zw0 - 0.008) : Ls > 0 || stock === 'none' ? 0 : 0;
  const zl1 = bull && !nomag ? zt + 0.045 : gfeed || tube || nomag ? Math.min(Lr, zt + 0.05) : Math.min(Lr, zw1 + 0.006);
  // grip column
  const gTop = yL0 - joinGap, gBot = gTop - gl * Math.cos(rad(ga)), back = gl * Math.sin(rad(ga));
  // magazine socket (well floor) and the magazine sub's own sizes
  let mframe = null, mvis = P0.mag_len;
  if (!tube && !nomag) {
    const M = gfeed ? [0, gBot - 0.004, zg - back] : [0, yWb, zm];
    mframe = magFrame(M, ma, ins);
    mframe.M = M;
  }
  // the handguard
  const Hh = clamp(P0.hand_h * (Hu + 0.35 * Hl), 0.036, 0.09), Wh = clamp(P0.hand_w * W, 0.024, 0.06) * (ch.handguard === 'slim' ? 0.86 : 1);
  // (the handguard reaches down past the upper's underside: a deep front, not a thin beam)
  const hTop = Math.min(yU1 - 0.003, Math.max(0.5 * Hh, 0.016)), hBot = Math.min(hTop - Hh, yU0 - 0.25 * Hl);
  // barrel and tube
  const br = P0.barrel_r, zh0 = Lr, zh1 = Lr + Lh;
  const tubeR = tube ? clamp(0.85 * br, 0.008, 0.012) : 0, tubeY = tube ? -(1.28 * br + tubeR + 0.0015) : 0; // (clear of the barrel's collar)
  // rails: on the upper's flat deck (the rear deck of a stepped / sloped receiver)
  const deck = ch.receiver === 'stepped' ? [0.04 * Lr, 0.46 * Lr] : ch.receiver === 'sloped' ? [0.04 * Lr, 0.55 * Lr] : [0.05 * Lr, 0.93 * Lr];
  if (bull) { deck[0] = Math.max(deck[0], zg - 0.05); deck[1] = Math.max(deck[1], Math.min(Lr * 0.95, deck[0] + 0.16)); }
  const step = ch.receiver === 'stepped' ? clamp(0.25 * Hu, 0.008, 0.016) : 0;
  const deckY = yU1 + step + (ch.receiver === 'split' ? clamp(0.18 * Hu, 0.006, 0.01) : 0);
  const railH = 0.006, railW = clamp(0.55 * W, 0.016, 0.022);
  const zr0 = deck[0] + 0.012, zr1 = deck[1] - 0.012;
  const railLen = Math.max(0.04, zr1 - zr0);
  const sightZ = ch.sight === 'scope' ? zr0 + 0.5 * railLen : ch.sight === 'iron' ? zr0 + 0.02 : zr0 + 0.45 * railLen;
  // the stock and the butt
  const bp = 0.011, Hb = clamp(P0.butt_h, 0.09, 0.16), zB = -Ls;
  const butt = bull ? -bp : zB - bp;
  // sockets the subs plug into
  const sockets = {};
  if (ch.sight && ch.sight !== 'none') sockets.optic_rail = { at: [0, deckY + railH, sightZ], look: [0, 1, 0], up: [0, 0, 1], accepts: 'optic' };
  sockets.muzzle_mount = { at: [0, 0, tip], look: [0, 0, 1], up: [0, 1, 0], accepts: 'muzzle' };
  const under = ch.underbarrel && ch.underbarrel !== 'none';
  const ubLen = clamp(0.4 * Lh, 0.05, 0.12), ubZ = zh0 + clamp(0.55 * Lh, ubLen / 2 + 0.02, Lh - ubLen / 2 - 0.02);
  if (under && !tube) sockets.underbarrel = { at: [0, hBot - railH, ubZ], look: [0, -1, 0], up: [0, 0, 1], accepts: 'under' };
  if (mframe) sockets.magazine = { at: mframe.floor, look: mframe.a, up: mframe.up, accepts: 'mag' };
  // centre of mass by volume (one density): receiver, handguard, barrel, stock, magazine
  const parts = [[Lr * Hu * W, Lr / 2, 0], [Lh * Hh * Wh * 0.6, zh0 + Lh / 2, (hTop + hBot) / 2], [Math.PI * br * br * (exr + 0.05) * 3, tip - exr / 2, 0], [Ls * Hb * W * 0.5, zB / 2, yU0], [mw * md * mvis * 1.5, zm, yWb - mvis / 2]];
  const m = parts.reduce((s, x) => s + x[0], 0), com = [0, parts.reduce((s, x) => s + x[0] * x[2], 0) / m, parts.reduce((s, x) => s + x[0] * x[1], 0) / m];
  const support = ubZ;
  const anchors = {
    'grip.web': [0, gTop - 0.022 * Math.cos(rad(ga)), zg - gd / 2 - 0.022 * Math.sin(rad(ga))],
    'trigger.face': [0, yL0 - th * 0.6, zt],
    'butt.face': [0, (yU1 + yU1 - Hb) / 2, butt],
    'support.hand': [0, hBot - 0.015, support],
    'rail.crest': [0, deckY + railH, sightZ],
  };
  const boxes = {
    'grip.fingers': box([-gw / 2 - 0.004, gBot + 0.01, zg + gd / 2 - 0.012], [gw / 2 + 0.004, gTop, zg + gd / 2 + 0.024]),
    'grip.palm': box([-gw / 2 - 0.006, gBot, zg - gd / 2 - back - 0.018], [gw / 2 + 0.006, gTop, zg + gd / 2 + 0.024]),
    'well.pocket': mframe && !gfeed ? box([-mw / 2 - 0.0012, yWb - 0.0002, zm - md / 2 - 0.004], [mw / 2 + 0.0012, yWb + ins + 0.003, zm + md / 2 + 0.004]) : NONE,
  };
  const D = {
    family: fam.id, pistol: false, L, W, Hu, Hl, uB, yU0, yU1, yL0, Ls, ex: exr, tip, Lr, Lh, bull, gfeed, energy, tube, stock,
    mag, md, mw, mvis, ins, zm, ma, mframe, zw0, zw1, zl0, zl1, Hw, yWb, wall,
    gl, ga, gw, gd, zg, gTop, gBot, back, joinGap, zt, th, Hh, Wh, hTop, hBot, br, zh0, zh1, tubeR, tubeY,
    deck, step, deckY, railH, railW, zr0, zr1, railLen, sightZ, bp, Hb, zB, butt, ubLen, ubZ, under,
    sockets, anchors, boxes, com, normals: {},
    lop: zt - butt, support, gripFront, guardRoom, guardFront, guardFrontRoom: !bull && !gfeed && !tube && !nomag ? zw0 - Math.max(0.012, Hw / 0.45) - 0.006 - guardFront : undefined,
  };
  return D;
}

function pistolLayout(P0, ch, fam) {
  const lang = LANGUAGES[ch.language];
  const L = P0.length, Ws = P0.width, Hs = P0.receiver_h, Hf = P0.lower_h;
  const energy = ch.feed === 'energy';
  const crown = clamp(0.03 * L, 0.004, 0.008), Lsl = L - crown;
  const sB = 0.42 * Hs, yU0 = -sB, yU1 = Hs - sB, yL0 = yU0 - Hf;
  const md = energy ? 0.03 : fam.magDepth, mw = clamp(0.66 * Ws, 0.016, 0.022);
  const gl = P0.grip_len, ga = ch.grip === 'upright' ? P0.grip_angle * 0.6 : P0.grip_angle;
  const gw = mw + 0.011, gd = md + 0.014;
  const zg = Lsl * (0.16 + 0.12 * P0.grip_at);
  const joinGap = joinGapFor(lang, [gw, gd]);
  const zt = zg + gd / 2 + P0.trigger_gap, th = 0.02;
  const gripFront = zg + (gd / 2) * (lang.join === 'blended' ? 1.14 : 1.08) + 0.002, guardRoom = zt - 0.004 - 0.006 - 0.005 - gripFront;
  const gTop = yL0 - joinGap, gBot = gTop - gl * Math.cos(rad(ga)), back = gl * Math.sin(rad(ga));
  const ins = 0.62 * gl;
  const M = [0, gBot - 0.0045, zg - back];
  const mframe = magFrame(M, -ga, ins); mframe.M = M;
  const zf0 = -0.004, zf1 = Lsl - 0.012;
  const railH = 0.0045, railW = clamp(0.7 * Ws, 0.014, 0.02);
  const sightZ = clamp(0.16 * Lsl, 0.022, 0.05);
  const br = clamp(0.24 * Ws, 0.005, 0.0075);
  const ubLen = clamp(0.3 * Lsl, 0.035, 0.05), ubZ = clamp(zt + 0.045 + ubLen / 2, zt + 0.03, zf1 - ubLen / 2 - 0.006);
  const sockets = {};
  if (ch.sight && ch.sight !== 'none') sockets.optic_rail = { at: [0, yU1, sightZ], look: [0, 1, 0], up: [0, 0, 1], accepts: 'optic' };
  sockets.muzzle_mount = { at: [0, 0, L], look: [0, 0, 1], up: [0, 1, 0], accepts: 'muzzle' };
  const under = ch.underbarrel && ch.underbarrel !== 'none';
  if (under) sockets.underbarrel = { at: [0, yL0 - railH, ubZ], look: [0, -1, 0], up: [0, 0, 1], accepts: 'under' };
  sockets.magazine = { at: mframe.floor, look: mframe.a, up: mframe.up, accepts: 'mag' };
  const parts = [[Lsl * Hs * Ws, Lsl / 2, 0], [Lsl * Hf * Ws, Lsl / 2, yU0 - Hf / 2], [gl * gw * gd, zg - back / 2, (gTop + gBot) / 2]];
  const m = parts.reduce((s, x) => s + x[0], 0), com = [0, parts.reduce((s, x) => s + x[0] * x[2], 0) / m, parts.reduce((s, x) => s + x[0] * x[1], 0) / m];
  return {
    family: fam.id, pistol: true, L, W: Ws, Hu: Hs, Hl: Hf, yU0, yU1, yL0, Lsl, crown, tip: L, energy,
    // (the magazine hangs far enough below the level grip bottom that its base plate, square to the raked
    // magazine, clears it at the front and back)
    // (the magazine body rides inside the oval grip: its box stays inside the oval, 0.6 of the grip's sizes)
    mag: ch.magazine, md: R5(0.6 * gd), mw: R5(0.6 * gw), mvis: Math.max(P0.mag_len, (energy ? 0.012 : 0.006) + (md / 2 + 0.003) * Math.tan(rad(ga)) + 0.002), ins, zm: zg, ma: -ga, mframe, zf0, zf1,
    gl, ga, gw, gd, zg, gTop, gBot, back, joinGap, zt, th, gripFront, guardRoom, br, railH, railW, sightZ, ubLen, ubZ, under, gfeed: true,
    sockets, com, normals: {},
    anchors: { 'grip.web': [0, gTop - 0.02 * Math.cos(rad(ga)), zg - gd / 2 - 0.02 * Math.sin(rad(ga))], 'trigger.face': [0, yL0 - th * 0.6, zt] },
    boxes: { 'grip.fingers': box([-gw / 2, gBot, zg + gd / 2 - 0.01], [gw / 2, gTop, zg + gd / 2 + 0.02]) },
  };
}

// ---------------------------------------------------------------- build helpers
/** A housing whose inner profile corners are eased (no crease over the crease angle across a station). */
function housingE(F, name, o) { return F.housing(name, { ...o, poly: easeProfile(o.poly, o.ease ?? Math.min(0.01, 0.25 * (o.w ?? 0.03))) }); }
/** Repaint every part whose name matches with a kind's paint (the line's accent rule). */
function repaint(F, re, kind) { const pt = F.paint(kind); for (const p of F.parts) if (re.test(p.name)) { p.color = pt.color; p.material = pt.material; } }

/** A row of vents along a flat flank band of a shell (both sides), in the line's cut shape. */
function ventRow(F, target, { z0, z1, yc, h, x, depth, shape = null, sides = ['left', 'right'], pitchK = 1.9 }) {
  const sh = shape ?? F.cutShape('rect');
  const long = sh === 'tri' || sh === 'chevron' ? 1.6 : sh === 'round' ? 1 : 0.42;
  const b = sh === 'round' ? Math.min(0.75 * h, 0.012) : h, a = clamp(long * b, 0.004, 0.03);
  const pitch = pitchK * a, n = Math.floor((z1 - z0 - a) / pitch) + 1;
  if (n < 1 || !(b > 0.004)) return 0;
  const span = (n - 1) * pitch, za = (z0 + z1) / 2 - span / 2;
  for (const face of sides) F.cutFace(target, { face, c: [face === 'right' ? x : -x, yc, za], size: [a, b], depth, shape: sh, name: `cut_vents_${target}_${face === 'right' ? 'r' : 'l'}`, array: { count: n, step: [0, 0, pitch] } });
  return n;
}

// ---------------------------------------------------------------- build
export function weaponBuild(F, P0, ch, D, fam) {
  F.sig = sigOf(ch);
  if (D.pistol) return pistolBuild(F, P0, ch, D, fam);
  return longBuild(F, P0, ch, D, fam);
}

function receiverPoly(ch, D) {
  const { Lr, yU0, yU1, Hu, step, bull } = D, lang = D.lang;
  const rk = clamp(Math.tan(rad(lang.rake)) * 0.45 * Hu, 0.004, 0.4 * Hu);
  const front = [P(Lr, yU0), P(Lr, yU1 - 0.45 * Hu, { size: 0.6 }), P(Lr - rk, yU1, { size: 0.6 })];
  const rearTop = bull ? [P(0, yU1 - 0.2 * Hu, { size: 0.8 })] : [P(0, yU1)];
  switch (ch.receiver) {
    case 'stepped': {
      const zs = D.deck[1], ramp = Math.max(step / 0.4, 0.012);
      return [P(0, yU0), ...front, P(zs + ramp, yU1, { k: 'soft' }), P(zs, yU1 + step), P(bull ? 0.06 : 0, yU1 + step), ...(bull ? [P(0, yU1 + step - 0.25 * Hu)] : [])];
    }
    case 'sloped': {
      const zs = D.deck[1], drop = clamp(0.32 * Hu, 0.008, 0.02);
      return [P(0, yU0), P(Lr, yU0), P(Lr, yU1 - drop - 0.35 * Hu, { size: 0.6 }), P(Lr - rk, yU1 - drop, { size: 0.5 }), P(zs, yU1, { k: 'soft' }), ...rearTop];
    }
    default: return [P(0, yU0), ...front, ...rearTop];
  }
}

function longBuild(F, P0, ch, D, fam) {
  const lang = F.L; D.lang = lang;
  const sig = F.sig, { Lr, W, yU0, yU1, yL0, Hu, Hl } = D;
  const moves = [];
  // ---- the upper receiver: the main mass (base role), flat deck under the rail, the language's section
  const upoly = receiverPoly(ch, D);
  // (panel bands stay off the deck, the grip zone and the port / vent zone: a cut never crosses a band groove)
  const port = portZ(D);
  const keepU = [[D.deck[0], D.deck[1]], [D.zg - 0.03, D.zt + 0.03], [port.pz - 0.012, port.pz + port.pl + 0.012]];
  const upper = housingE(F, 'upper', { poly: upoly, w: W, kind: 'shell', flush: ['top'], keep: keepU, hold: [[D.zr0 - 0.004, D.zr1 + 0.004], [D.zl0 - 0.002, D.zl1 + 0.002]], plan: 1, nose: 0 });
  // ---- the lower receiver: narrower, the furniture role; the well hangs below its front
  // the well's cut (its flare 2 x 2.7 mm and 1 mm margins) stays on the flat of the lower's bottom: the lower is
  // wide enough for the magazine plus a corner, and its corner is capped (a magwell, not a cut through a curve)
  const wellFlat = D.mframe && !D.gfeed ? D.mw + 0.0092 : 0;
  const Wl = clamp(Math.max(0.9 * W, wellFlat + 0.008), 0.022, W - 0.001);
  const cmaxL = wellFlat ? Math.max(0.0012, (Wl - wellFlat) / 2) : Infinity;
  const lpoly = (() => {
    const { zl0, zl1, yWb, zw0, zw1 } = D;
    if (D.gfeed || D.tube || !D.mframe) return [P(zl0, yU0, { k: 'sharp' }), P(zl1, yU0, { k: 'sharp' }), P(zl1, yL0 + 0.35 * Hl, { size: 0.6 }), P(zl1 - 0.01, yL0), P(zl0, yL0, { size: 0.5 })];
    const ramp = Math.max(0.012, (D.Hw) / 0.45);
    if (D.bull) return [P(zl0, yU0, { k: 'sharp' }), P(zl1, yU0, { k: 'sharp' }), P(zl1, yL0, { size: 0.5 }), P(zw1 + ramp, yL0, { k: 'soft' }), P(zw1, yWb, { size: 0.5 }), P(zw0, yWb, { size: 0.5 }), P(zl0, yL0 + 0.2 * Hl, { size: 0.5 })];
    return [P(zl0, yU0, { k: 'sharp' }), P(zl1, yU0, { k: 'sharp' }), P(zl1, yWb, { size: 0.5 }), P(zw0, yWb, { size: 0.5 }), P(zw0 - ramp, yL0, { k: 'soft' }), P(zl0, yL0, { size: 0.5 })];
  })();
  // (the end corners stay off the grip's seat and off the well's mouth with its cutter flare)
  const holdL = [[D.zg - 0.7 * D.gd - 0.008, Math.max(D.zt + 0.024, D.guardFront + 0.004)], ...(D.mframe && !D.gfeed ? [[D.zw0 - 0.004, D.zw1 + 0.002]] : [])];
  const lower = housingE(F, 'lower', { poly: lpoly, w: Wl, kind: 'furniture', flush: ['top'], plain: true, cmax: cmaxL, hold: holdL, keep: [[D.zg - 0.04, D.zt + 0.04], [D.zw0 - 0.01, D.zw1 + 0.01]], plan: 1, nose: 0 });
  // ---- the split receiver's top cover: a thin shell on the upper deck (the secondary role)
  if (ch.receiver === 'split') {
    const ct = D.deckY - yU1, z0 = 0.02 * Lr, z1 = 0.95 * Lr;
    housingE(F, 'cover', { poly: [P(z0, yU1, { k: 'sharp' }), P(z1, yU1, { k: 'sharp' }), P(z1 - 0.01, yU1 + ct, { size: 0.7 }), P(z0, yU1 + ct, { size: 0.7 })], w: 0.86 * W, kind: 'frame', flush: ['top'], plan: 1, nose: 0, hold: [[D.zr0 - 0.004, D.zr1 + 0.004]] });
    moves.push({ part: 'cover', move: 'hinge', axis: [1, 0, 0], at: [0, yU1, z0], deg: 70, about: 'top cover opens up from the rear' });
  }
  // ---- top rail on the deck
  const rail = F.rail('rail_top', { face: 'top', at: [0, D.deckY, D.zr0], len: D.railLen, w: D.railW, h: D.railH, kind: 'rail' });
  // ---- handguard (or a shotgun's pump around its tube magazine)
  const Wh = D.Wh, hz0 = D.zh0, hz1 = D.zh1;
  let hand = null;
  if (!D.tube) {
    const nose = clamp((ch.handguard === 'slim' ? 0.4 : 0.22) * D.Lh, 0.02, 0.12);
    const rk = clamp(Math.tan(rad(lang.rake)) * 0.4 * D.Hh, 0.003, 0.3 * D.Hh);
    const hp = [P(hz0, D.hBot, { k: 'sharp' }), P(hz1, D.hBot, { size: 0.6 }), P(hz1, D.hTop - rk, { size: 0.6 }), P(hz1 - rk * 1.5, D.hTop, { size: 0.6 }), P(hz0, D.hTop, { k: 'sharp' })];
    const keepH = D.under ? [[D.ubZ - D.ubLen / 2 - 0.01, D.ubZ + D.ubLen / 2 + 0.01]] : [];
    const holdH = D.under ? [[D.ubZ - D.ubLen / 2 - 0.004, D.ubZ + D.ubLen / 2 + 0.004]] : [];
    const gz = hz0 + 0.3 * D.Lh, grooveOk = ch.handguard === 'shroud' && D.Lh > 0.18 && !keepH.some(([a, b]) => gz > a - 0.01 && gz < b + 0.01);
    hand = housingE(F, 'handguard', { poly: hp, w: Wh, kind: ch.handguard === 'slim' ? 'shell' : 'frame', nose, plan: ch.handguard === 'slim' ? Math.min(0.78, lang.plan) : Math.max(0.86, lang.plan), keep: [[hz0, hz1]], hold: holdH, flush: ch.handguard === 'railed' || ch.handle === 'carry' ? ['top'] : [], grooves: grooveOk ? [gz] : [] });
  }
  // ---- barrel (from the handguard's front face; a pump gun's barrel from the receiver's front)
  const bz0 = (D.tube ? Lr : hz1) - SINK, blen = D.tip - bz0;
  const bstyle = fam.heavy ? 'heavy' : ch.barrel === 'long' && blen > 0.12 ? 'stepped' : 'plain';
  const bar = F.barrel('barrel', { from: [0, 0, bz0], len: blen, r: D.br, kind: 'barrel', style: bstyle, collar: D.tube ? 0.06 : 0.12 });
  D.sockets.muzzle_mount.at = [0, 0, bar.tip];
  // ---- energy: coils round the exposed barrel (one part, arrayed), glowing
  if (D.energy && blen > 0.05) {
    // (past the barrel's collar; every ring's bore rests 0.2 mm off the barrel where that ring is: a glowing
    // part touches, it is not sunk, so no hidden overlap)
    const zc = Math.max(bz0 + Math.min(0.03, 0.2 * blen), bar.collar_end) + 0.004, len = 0.006;
    // (rings while the barrel keeps the first ring's radius within 0.6 mm: every ring rests on it)
    const rOf = (k) => Math.max(...[0, len / 2, len].map((dz) => bar.rAt(zc + k * 0.016 + dz))), minOf = (k) => Math.min(...[0, len / 2, len].map((dz) => bar.rAt(zc + k * 0.016 + dz)));
    let n = 0, rb = 0;
    while (n < 6 && zc + n * 0.016 + len < D.tip - 0.012 && (n === 0 || (Math.abs(rOf(n) - rb) < 0.0006 && minOf(n) > rb - 0.0006))) { rb = Math.max(rb, rOf(n)); n++; }
    const r = Math.max(bar.r_tip * 1.75, rb + 0.004);
    if (n >= 2) F.collar('coils', { at: [0, 0, zc], r, len, r_in: rb + 0.0002, kind: 'light', tier: 'medium', array: { count: n, step: [0, 0, 0.016] } });
  }
  // ---- shotgun: tube magazine under the barrel, the pump around it, a clamp at the front
  if (D.tube) {
    const tz0 = Lr - SINK, tz1 = D.tip - 0.035;
    F.barrel('tube', { from: [0, D.tubeY, tz0], len: tz1 - tz0, r: D.tubeR, kind: 'mag', style: 'plain', collar: 0.001 });
    // (the pump starts past the barrel's collar and its top meets the barrel's underside, 0.8 mm in: it hugs
    // the tube and touches the barrel, never crossing it)
    const pz0 = Math.max(Lr + 0.03, bar.collar_end + 0.004), pz1 = Math.min(tz1 - 0.04, pz0 + clamp(0.4 * (tz1 - Lr), 0.1, 0.2)), pb = D.tubeY - 1.25 * D.tubeR - 0.006, pt = -D.br + 0.0008, ph = pt - pb, pyc = (pt + pb) / 2;
    const pump = housingE(F, 'pump', { poly: [P(pz0, pb), P(pz1, pb), P(pz1, pt), P(pz0, pt)], w: 2 * D.tubeR + 0.014, kind: 'furniture', plan: 1, nose: 0 });
    F.parts.find((p) => p.name === 'pump').pivot = [0, R5(pyc), R5(pz0)];
    ventRow(F, 'pump', { z0: pz0 + 0.015, z1: pz1 - 0.015, yc: pyc - 0.15 * ph, h: 0.25 * ph, x: (2 * D.tubeR + 0.014) / 2, depth: 0.0018, shape: 'slot', pitchK: 2.2 });
    moves.push({ part: 'pump', move: 'slide', axis: [0, 0, -1], travel: 0.075, about: 'pump forend racks back and forward' });
    // (the clamp: a band round the tube, its bore 0.2 mm off the tube: it touches, it is not sunk)
    F.collar('clamp', { at: [0, D.tubeY, tz1 - 0.027], r: D.tubeR + 0.0035, len: 0.014, r_in: D.tubeR + 0.0002, kind: 'frame', tier: 'medium' });
    void pump;
  }
  // ---- grip: ONE raked column with the language's join into the lower's flat underside
  {
    // (the top seats 0.5 mm into the underside: the underside eases a little toward the well, so a deeper seat
    // would reach past the interpenetration tolerance at the grip's front)
    const yb = D.gBot - 0.004, h = yL0 + GRIP_SEAT - yb, tTop = (D.gTop - yb) / h;
    const J = lang.join === 'blended' ? [[tTop, 1.03], [1 - SINK / h, 1.18], [1, 1.18]] : lang.join === 'stepped' ? [[tTop, 1.03], [tTop + 0.25 * (1 - tTop), 1.1], [1, 1.1]] : [[tTop - 0.02, 1.03], [tTop + 0.3 * (1 - tTop), 1.12], [1, 1.12]];
    const swell = ch.grip === 'ergo' ? [[0.45, 1.1], [0.7, 1.0]] : [];
    // (a grip-feed grip ends flat with a 2 mm chamfer ring, the magazine riding inside it; else a domed pommel)
    const gf = D.gfeed && D.mframe;
    const prof = [...(gf ? [[0, 0.93], [0.002 / h, 1.04]] : [[0, 1.04]]), [0.08, 1.04], [0.2, 1.0], ...swell, ...J].sort((a, b) => a[0] - b[0]).filter((q, i, A) => i === 0 || q[0] - A[i - 1][0] > 1e-3);
    F.column('grip', { base: [0, yb, D.zg - D.back], h, w: D.gw, d: D.gd, max_w: 1.2 * D.gw, neck: { from: Math.max(0.5, tTop - 0.12), w: Math.max(0.6 * D.gw, Math.min(D.gw, Wl - 2 * Math.min(cmaxL, clamp(lang.section.size * Math.min(Wl, D.Hl), F.floor, 0.32 * Math.min(Wl, D.Hl))) * 1.05 - 0.003)) }, lean: [0, D.back], lean_h: D.gTop - yb, profile: prof, cap: 0.008, ...(gf ? { caps: { start: 'flat', end: 'flat' } } : {}), kind: 'grip', tier: 'large' });
    F.stats.joins[lang.join] = (F.stats.joins[lang.join] || 0) + 1;
  }
  // ---- magazine well (a real pocket the magazine sits in)
  if (!D.gfeed && D.mframe) wellCut(F, 'lower', D);
  // ---- trigger and guard
  const td = 0.009, ty = yL0;
  F.piece('trigger', [{ p: [D.zt - td / 2, ty + SINK], k: 'soft' }, { p: [D.zt + td / 2, ty + SINK], k: 'soft' }, { p: [D.zt + td / 2 - 0.004, ty - D.th], k: 'lang', size: 2 }, { p: [D.zt - td / 2 - 0.006, ty - D.th * 0.85], k: 'lang', size: 2 }], { w: 0.007, kind: 'switch', tier: 'medium', extra: { pivot: [0, R5(ty), R5(D.zt)] } });
  moves.push({ part: 'trigger', move: 'hinge', axis: [1, 0, 0], at: [0, ty, D.zt], deg: -14, about: 'pull: the blade swings back' });
  guard(F, D, ty);
  // ---- stock
  buildStock(F, P0, ch, D, fam);
  // ---- ejection port, bolt and charging handle (ballistic) or glowing vents (energy), right side
  const fl = upper.flank(0.42 * Lr, Math.min(0.78 * Lr, D.deck[1] - 0.004)) || upper.flank(0.42 * Lr, 0.7 * Lr);
  if (fl) {
    const { pz, pl } = portZ(D), ph = 0.82 * (fl.y1 - fl.y0), pc = [fl.x, (fl.y0 + fl.y1) / 2, pz + pl / 2];
    if (!D.energy) {
      const depth = clamp(0.3 * W, 0.006, 0.012);
      F.cutFace('upper', { face: 'right', c: pc, size: [pl, ph], depth, shape: 'rect', name: 'cut_port' });
      // the bolt face inside the port (metal), seated on the port floor: it moves
      const bx = fl.x - depth;
      F.block('bolt_carrier', { w: 0.004, h: 0.62 * ph, d: 0.55 * pl, at: [bx + 0.002, pc[1] - 0.31 * ph, pc[2] - 0.08 * pl], kind: 'barrel', tier: 'medium', pivot: [bx, pc[1], pc[2]] });
      moves.push({ part: 'bolt_carrier', move: 'slide', axis: [0, 0, -1], travel: R5(0.8 * pl), about: 'bolt cycles back on each shot' });
      F.socket('eject', [fl.x, pc[1], pc[2]], norm([1, 0.45, -0.15]), undefined, { up: [0, 1, 0] });
    } else {
      F.strip('glow_r', { target: 'upper', face: 'right', c: [fl.x, pc[1] + 0.2 * ph, pc[2]], len: pl * 1.4, w: clamp(0.22 * ph, 0.003, 0.006) });
      F.strip('glow_l', { target: 'upper', face: 'left', c: [-fl.x, pc[1] + 0.2 * ph, pc[2]], len: pl * 1.4, w: clamp(0.22 * ph, 0.003, 0.006) });
      F.cutFace('upper', { face: 'right', c: [fl.x, pc[1] - 0.25 * ph, pc[2] - 0.1 * pl], size: [0.7 * pl, 0.3 * ph], depth: 0.003, shape: 'slot', name: 'cut_vent_r' });
      F.socket('eject', [fl.x, pc[1], pc[2]], norm([1, 0.45, -0.15]), undefined, { up: [0, 1, 0] });
    }
    // the charging handle: a slot cut along the side above the port and a knob in its rear end
    const cfl = upper.flank(0.2 * Lr, 0.46 * Lr);
    if (cfl && !D.energy) {
      const cl = clamp(0.18 * Lr, 0.035, 0.06), cz0 = Math.max(0.12 * Lr, pz - cl - 0.008), cy = cfl.y1 - 0.0045, ch_ = 0.0055, dp = 0.0035;
      F.cutFace('upper', { face: 'right', c: [cfl.x, cy, cz0 + cl / 2], size: [cl, ch_], depth: dp, shape: 'slot', name: 'cut_charging' });
      const kx = cfl.x - dp + 0.0003;
      F.block('charging_handle', { w: 0.0095, h: 0.0042, d: 0.011, at: [kx + 0.00475, cy - 0.0021, cz0 + cl - 0.0085], kind: sig.accent === 'charging' ? 'control' : 'switch', tier: 'small', pivot: [kx, cy, cz0 + cl - 0.0085] });
      moves.push({ part: 'charging_handle', move: 'slide', axis: [0, 0, -1], travel: R5(cl - 0.016), about: 'pulled back to charge' });
      F.socket('charging_handle', [kx + 0.0095, cy, cz0 + cl - 0.0085], [0, 0, -1], undefined, { up: [0, 1, 0] });
    }
  }
  // ---- layered side plates on the upper behind the port (both sides; the frame role): the panel layering
  {
    // (behind a bolt handle's sweep zone on a bolt-action: the handle comes out of the bare flank)
    const z0 = (fam.boltAction ? 0.25 : 0.1) * Lr, z1 = Math.min(0.42 * Lr, D.zt - 0.005), sfl = z1 - z0 > 0.04 ? upper.flank(z0, z1) : null;
    if (sfl && sfl.y1 - sfl.y0 > 0.016) for (const face of ['left', 'right']) F.plate(`plate_${face === 'right' ? 'r' : 'l'}`, { face, c: [face === 'right' ? sfl.x : -sfl.x, sfl.y0 + 0.45 * (sfl.y1 - sfl.y0), (z0 + z1) / 2], size: [z1 - z0, 0.62 * (sfl.y1 - sfl.y0)], t: 0.0022, kind: 'frame', tier: 'medium', range: [z0, z1] });
  }
  // ---- side panel line on the upper (a groove following its flank; angular and industrial lines)
  if (lang.panels.split !== 'none' && lang.detail.medium >= 2) {
    const pfl = upper.flank(0.06 * Lr, 0.3 * Lr);
    if (pfl) for (const face of ['left', 'right']) F.cutFace('upper', { face, c: [face === 'right' ? pfl.x : -pfl.x, pfl.y0 + 0.004, 0.18 * Lr], size: [0.2 * Lr, 0.0014], depth: 0.0009, shape: 'rect', name: `cut_line_${face === 'right' ? 'r' : 'l'}`, claim: false });
  }
  // ---- handguard detail: vents, rails, front sight
  if (hand) {
    const hfl = hand.flank(hz0 + 0.02, hz1 - (ch.handguard === 'slim' ? 0.4 : 0.22) * D.Lh - 0.01);
    if (hfl) {
      const h = hfl.y1 - hfl.y0, yc = (hfl.y0 + hfl.y1) / 2;
      if (ch.handguard === 'shroud') ventRow(F, 'handguard', { z0: hz0 + 0.025, z1: hz0 + 0.025 + Math.min(D.Lh * 0.6, (hfl ? 1 : 0) * (hz1 - hz0) * 0.6), yc, h: 0.62 * h, x: hfl.x, depth: clamp(0.25 * Wh, 0.003, 0.007) });
      else if (ch.handguard === 'railed') {
        const rl = Math.min(0.5 * D.Lh, 0.14), z0 = hz0 + 0.02;
        if (h > 0.014) for (const face of ['left', 'right']) F.rail(`rail_${face === 'right' ? 'r' : 'l'}`, { face, at: [face === 'right' ? hfl.x : -hfl.x, yc, z0], len: rl, w: Math.min(0.016, 0.8 * h), h: 0.0055, kind: 'rail' });
        ventRow(F, 'handguard', { z0: z0 + rl + 0.01, z1: hz1 - 0.2 * D.Lh, yc, h: 0.5 * h, x: hfl.x, depth: 0.003, pitchK: 2.2 });
      } else if (D.energy || lang.panels.split === 'none') {
        for (const face of ['left', 'right']) F.strip(`glow_hand_${face === 'right' ? 'r' : 'l'}`, { target: 'handguard', face, c: [face === 'right' ? hfl.x : -hfl.x, yc + 0.15 * h, (hfl.z0 ?? hz0) + 0.5 * (hz1 - hz0) * 0.6], len: 0.45 * (hz1 - hz0), w: clamp(0.18 * h, 0.003, 0.006) });
      } else ventRow(F, 'handguard', { z0: hz0 + 0.02, z1: hz0 + 0.45 * D.Lh, yc, h: 0.45 * h, x: hfl.x, depth: 0.003, pitchK: 2.4 });
    }
    // bottom rail for an underbarrel attachment
    if (D.under) {
      const bt = D.hBot;
      F.rail('rail_bottom', { face: 'bottom', at: [0, bt, D.ubZ - D.ubLen / 2], len: D.ubLen, w: D.railW, h: D.railH, kind: 'rail' });
      D.sockets.underbarrel.at = [0, bt - D.railH, D.ubZ];
    }
    // iron sights: a front post near the handguard nose, on its top
    if (ch.sight === 'iron') {
      const fz = hz1 - Math.max(0.03, (ch.handguard === 'slim' ? 0.42 : 0.24) * D.Lh) - 0.012, ft = hand.top(fz) - SINK, eyeY = D.deckY + D.railH + 0.0175;
      const fh = eyeY - ft, fd = 0.012;
      if (fh > 0.006) F.piece('front_sight', [P(fz - fd / 2, ft, { k: 'sharp' }), P(fz + fd / 2, ft, { k: 'sharp' }), P(fz + fd * 0.2, ft + fh, { size: 0.3 }), P(fz - fd * 0.35, ft + fh, { size: 0.3 })], { w: 0.007, kind: 'frame', tier: 'medium' });
    }
  }
  // ---- fire selector (both sides) above the grip, mag release, pins
  const lfl = lower.flank(D.zg - 0.012, D.zg + 0.03);
  if (lfl) {
    const sy = lfl.y0 + 0.62 * (lfl.y1 - lfl.y0);
    const sel = F.lever('selector', { at: [-lfl.x, sy, D.zg + 0.008], len: 0.016, w: 0.007, t: 0.002, angle: 0, face: 'left', kind: sig.accent === 'selector' ? 'control' : 'switch' });
    F.mirror(sel);
    moves.push({ part: 'selector', move: 'hinge', axis: [1, 0, 0], at: [0, sy, D.zg + 0.008], deg: 90, about: 'safe / semi / auto in 45 degree steps' });
  }
  if (!D.gfeed && !D.tube && D.mframe) {
    // (on the well's side, measured where it sits: behind the well the underside ramps up)
    const mfl = lower.flank(D.zw0 + 0.002, D.zw0 + 0.014);
    if (mfl) F.fasteners('latch_mag', { face: 'right', points: [[mfl.x, mfl.y0 + 0.55 * (mfl.y1 - mfl.y0), D.zw0 + 0.008]], r: 0.0036, t: 0.0022, kind: 'switch', all: true, tier: 'small' });
  }
  const pfl = lower.flank(D.zl0 + 0.01, D.zl0 + 0.03);
  if (pfl && lang.detail.small >= 1) { const ns = F.fasteners('fastener_pin', { face: 'right', points: [[pfl.x, (pfl.y0 + pfl.y1) / 2, D.zl0 + 0.018]], r: 0.0028, t: 0.0014, kind: 'detail', all: true, tier: 'small' }); for (const n of ns) F.mirror(n); }
  // ---- carry handle (LMG option): ONE swept bar on two posts on the handguard top
  if (ch.handle === 'carry' && hand) {
    const z0 = hz0 + 0.03, z1 = Math.min(hz1 - 0.06, z0 + 0.12), y0 = hand.top(z0) - SINK, y1 = hand.top(z1) - SINK, yc = Math.max(y0, y1) + 0.032;
    if (z1 - z0 > 0.07) F.sweep('handle', { path: [[0, y0, z0], [0, yc, z0 + 0.004], [0, yc, z1 - 0.004], [0, y1, z1]], w: 0.016, h: 0.011, fr: 0.01, kind: 'furniture', tier: 'large' });
  }
  // ---- sniper bolt handle: a bent bar out of the right side at the rear, a ball knob (moves)
  if (fam.boltAction) {
    const bfl = upper.flank(0.08 * Lr, 0.22 * Lr);
    if (bfl) {
      // (its root seats 0.6 mm into the flank: a moving part, it only touches)
      const bz = 0.15 * Lr, by = (bfl.y0 + bfl.y1) / 2, x0 = bfl.x - 0.0006;
      F.sweep('bolt_handle', { path: [[x0, by, bz], [x0 + 0.008, by, bz], [x0 + 0.018, by - 0.006, bz - 0.004], [x0 + 0.03, by - 0.022, bz - 0.008]], w: 0.006, h: 0.006, side: [0, 0, 1], fr: 0.008, kind: 'barrel', tier: 'medium' });
      F.parts[F.parts.length - 1].pivot = [R5(x0), R5(by), R5(bz)];
      F.dome('bolt_knob', { at: [x0 + 0.03, by - 0.022 - 0.0075, bz - 0.008], r: 0.0075, h: 0.015, kind: 'switch', tier: 'medium' });
      F.parts[F.parts.length - 1].pivot = [R5(x0), R5(by), R5(bz)];
      moves.push({ part: 'bolt_handle', move: 'hinge+slide', axis: [0, 0, 1], at: [x0, by, bz], deg: 65, travel: 0.09, with: ['bolt_knob'], about: 'lift 65 degrees, pull back, push, close' });
    }
  }
  // ---- sockets every family carries
  F.socket('grip_r', [0, (D.gTop + D.gBot) / 2, D.zg - D.back / 2], [0, 0, 1], undefined, { up: norm([0, Math.cos(rad(D.ga)), Math.sin(rad(D.ga))]) });
  F.socket('grip_l', D.anchors['support.hand'], [0, 0, 1], undefined, { up: [0, 1, 0] });
  if (D.stock !== 'none') F.socket('stock_shoulder', [0, D.buttY ?? 0, D.butt], [0, 0, -1], undefined, { up: [0, 1, 0] });
  F.socket('muzzle', [0, 0, bar.tip], [0, 0, 1], undefined, { up: [0, 1, 0] });
  F.socket('sight', [0, D.deckY + D.railH + 0.0175, D.zr0], [0, 0, 1], undefined, { up: [0, 1, 0] });
  if (D.mframe) F.socket('magazine', D.mframe.floor, D.mframe.a, undefined, { up: D.mframe.up });
  if (D.sockets.optic_rail) F.socket('optic_rail', D.sockets.optic_rail.at, [0, 1, 0], undefined, { up: [0, 0, 1] });
  else F.socket('optic_rail', [0, rail.top, D.sightZ], [0, 1, 0], undefined, { up: [0, 0, 1] });
  F.socket('muzzle_mount', [0, 0, bar.tip], [0, 0, 1], undefined, { up: [0, 1, 0] });
  if (D.sockets.underbarrel) F.socket('underbarrel', D.sockets.underbarrel.at, [0, -1, 0], undefined, { up: [0, 0, 1] });
  if (D.mframe) moves.push({ part: 'magazine', move: 'slide', axis: D.mframe.a, travel: R5(D.ins + 0.02), about: 'drops out along the magazine socket look', parts: 'magazine_*' });
  F.rig = { handling: 'long', grips: { grip_main: 'grip_r', grip_support: 'grip_l', stock: 'stock_shoulder', muzzle: 'muzzle', optic: 'sight', mag: 'magazine' }, moves };
}

/** A path without its near-straight corners (under 4 degrees): a fillet there would fold the sweep. */
function straighten(path) {
  const out = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const a = out[out.length - 1], b = path[i], c = path[i + 1];
    const u = b.map((v, k) => v - a[k]), v = c.map((q, k) => q - b[k]), lu = Math.hypot(...u), lv = Math.hypot(...v);
    if (lu < 1e-9 || lv < 1e-9) continue;
    const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv);
    if (cos < Math.cos(rad(4))) out.push(b);
  }
  out.push(path[path.length - 1]);
  return out;
}

/** Where the ejection port (or an energy gun's vent and glow) sits along the upper: {pz (rear), pl (length)}. */
function portZ(D) { const Lr = D.Lr; return { pz: clamp(Math.max(D.zt + 0.02, 0.48 * Lr), 0.3 * Lr, 0.7 * Lr), pl: clamp(0.2 * Lr, 0.04, 0.075) }; }

function wellCut(F, target, D) {
  const { mframe, mw, md } = D, c = 0.0009;
  F.cut(target, { at: mframe.M, dir: mframe.a.map((v) => -v), up: mframe.up, size: [mw + 2 * c, md + 2 * c], depth: D.ins, shape: 'rect', name: 'cut_well', kind: 'recess' });
}

function guard(F, D, ty) {
  const gt = 0.005, gw = 0.0075, td = 0.009;
  const zf = D.zt + td / 2 + 0.008 + gt / 2, zb = D.zt - td / 2 - 0.006 - gt / 2, yb = ty - D.th - 0.008 - gt / 2;
  const gripFront = D.gripFront;
  const wellOk = D.guardFrontRoom === undefined || D.guardFrontRoom >= -1e-6;
  if (zb - gt / 2 > gripFront && wellOk) F.sweep('trigger_guard', { path: [[0, ty + SINK, zf], [0, yb, zf], [0, yb, zb], [0, ty + SINK, zb]], w: gw, h: gt, fr: Math.min(0.006, 0.4 * (zf - zb)), kind: 'frame', tier: 'medium' });
  else if (false) F.sweep('trigger_guard', { path: [[0, ty + SINK, zf], [0, yb, zf], [0, yb, gripFront + gt]], w: gw, h: gt, fr: Math.min(0.006, 0.4 * (zf - zb)), kind: 'frame', tier: 'medium' });
}

function buildStock(F, P0, ch, D, fam) {
  const { yU0, yU1, Hb, bp, W } = D, sig = F.sig;
  if (D.stock === 'none') return;
  if (D.bull) {
    // the bullpup's butt pad on the receiver's rear face, a cheek panel recessed in its flank
    const T = { lo: yU0 - D.Hl * 0.5, hi: yU1 };
    F.plate('butt', { face: 'back', c: [0, (T.lo + T.hi) / 2 + (T.hi - T.lo) * 0.42, 0], size: [0.92 * W, 0.84 * (T.hi - T.lo)], t: bp, kind: 'grip', tier: 'medium', claim: false });
    D.buttY = (T.lo + T.hi) / 2;
    return;
  }
  const zB = D.zB, drop = clamp(0.012 * P0.butt_h / 0.12, 0.004, 0.02);
  const topF = yU1 - 0.003, topB = yU1 - drop, botB = topB - Hb, botF = yU0 - 0.3 * D.Hl;
  const Ws = clamp(0.88 * W, 0.024, 0.042);
  D.buttY = (topB + botB) / 2;
  if (D.stock === 'folding') {
    // a hinge block on the receiver's rear face and ONE swept frame loop folded straight back
    const hz = -0.014;
    F.block('hinge', { w: 0.7 * W, h: 0.75 * D.Hu, d: 0.014 + SINK, at: [0, yU0 + 0.1 * D.Hu, hz / 2 + SINK / 2], kind: 'frame', tier: 'medium' });
    const t = 0.007, zf = hz - 0.001, yt = yU1 - 0.01 - t / 2, yb = yU0 + 0.012 + t / 2, z1 = zB + t / 2;
    // (both ends leave the hinge straight back for 2 cm: the end caps lie flat in the hinge's rear face)
    F.sweep('stock', { path: straighten([[0, yt, zf + SINK], [0, yt, zf - 0.03], [0, topB - t / 2, z1], [0, botB + t / 2, z1], [0, yb, zf - 0.04], [0, yb, zf + SINK]]), w: Math.min(0.014, 0.5 * Ws), h: t, fr: 0.012, kind: 'furniture', tier: 'large', closed: false });
    F.block('butt', { w: 0.7 * Ws, h: Hb, d: bp, at: [0, botB, zB - bp / 2 + SINK], kind: 'grip', tier: 'medium' });
    return;
  }
  const poly = [P(0, topF, { k: 'sharp' }), P(zB + 0.03, topB, { size: 0.4 }), P(zB, topB - 0.006, { size: 0.5 }), P(zB, botB, { size: 0.5 }), P(zB + 0.35 * -zB, botF - 0.012, { k: 'soft' }), P(0, botF, { k: 'sharp' })];
  const stock = housingE(F, 'stock', { poly, w: Ws, kind: 'furniture', plan: 1, nose: 0, plain: true, keep: [[zB, zB + 0.03]] });
  // the butt pad: on the stock's rear face, the grip (rubber) role
  const T = { lo: botB, hi: topB - 0.006 };
  // (a recoil pad over the whole rear face, 1 mm proud all round: the stock's end rim sits against it)
  F.block('butt', { w: Ws + 0.002, h: T.hi - T.lo + 0.002, d: bp, at: [0, T.lo - 0.001, zB - bp / 2 + SINK], kind: 'grip', tier: 'medium' });
  // a cheek riser (marksman families): a raised comb on the stock top
  if (fam.cheek) {
    const z0 = zB + 0.06, z1 = Math.min(-0.06, z0 + 0.12);
    // (its ends ramp at about 25 degrees: each station turn stays under the crease angle)
    if (z1 - z0 > 0.06) housingE(F, 'cheek', { poly: [P(z0, stock.top(z0) - SINK, { k: 'sharp' }), P(z1, stock.top(z1) - SINK, { k: 'sharp' }), P(z1 - 0.026, Math.max(stock.top(z0), stock.top(z1)) + 0.012), P(z0 + 0.026, Math.max(stock.top(z0), stock.top(z1)) + 0.012)], w: 0.7 * Ws, kind: 'frame', plan: 1, nose: 0 });
  }
  // the stock side: a lightening cut through (skeletal) or a recessed panel (solid), the line's cut shape
  const za = zB + 0.045, zb = -0.035;
  const fl = stock.flank(za, zb);
  if (!fl || zb - za < 0.04) return;
  const sh = F.cutShape('rect'), h = fl.y1 - fl.y0, yc = (fl.y0 + fl.y1) / 2;
  if (D.stock === 'skeletal') F.cut('stock', { at: [fl.x, yc, (za + zb) / 2], dir: [-1, 0, 0], up: [0, 1, 0], size: [(zb - za) * 0.86, 0.72 * h], depth: 2 * fl.x, shape: sh === 'round' ? 'slot' : sh, through: true, name: 'cut_stock' });
  else for (const face of ['left', 'right']) F.cutFace('stock', { face, c: [face === 'right' ? fl.x : -fl.x, yc, (za + zb) / 2], size: [(zb - za) * 0.8, 0.6 * h], depth: 0.0018, shape: sh === 'round' ? 'slot' : sh, name: `cut_panel_${face === 'right' ? 'r' : 'l'}` });
  void sig;
}

// ---------------------------------------------------------------- pistol
function pistolBuild(F, P0, ch, D, fam) {
  const lang = F.L; D.lang = lang;
  const sig = F.sig, { Lsl, W, yU0, yU1, yL0 } = D;
  const moves = [];
  // ---- slide: the top mass, flat top (sights), raked front, cocking serrations, a port
  const rk = clamp(Math.tan(rad(lang.rake)) * 0.5 * D.Hu, 0.003, 0.45 * D.Hu);
  const spoly = [P(0, yU0, { size: 0.4 }), P(Lsl, yU0, { size: 0.5 }), P(Lsl, yU1 - 0.5 * D.Hu, { size: 0.5 }), P(Lsl - rk, yU1, { size: 0.6 }), P(0, yU1, { size: 0.6 })];
  const slide = housingE(F, 'slide', { poly: spoly, w: W, kind: 'shell', flush: ['top'], plan: 1, nose: 0, hold: [[0.08 * Lsl, 0.8 * Lsl]], keep: [[0, 0.3 * Lsl]] });
  F.parts.find((p) => p.name === 'slide').pivot = [0, 0, 0];
  moves.push({ part: 'slide', move: 'slide', axis: [0, 0, -1], travel: R5(clamp(0.18 * Lsl, 0.025, 0.04)), about: 'recoils back on each shot, locks back on empty' });
  // ---- frame: under the slide, the furniture role, a dust cover with a rail at the front
  const Wf = clamp(0.92 * W, 0.018, W - 0.0015);
  const zf0 = D.zf0, zf1 = D.zf1;
  // (square ends: the language's end corner rounds them; a rear point below the top would make the tail
  // corner swallow the bottom station and slope the whole underside)
  const fpoly = [P(zf0, yU0, { k: 'sharp' }), P(zf1, yU0, { k: 'sharp' }), P(zf1, yL0, { size: 0.5 }), P(zf0, yL0, { size: 0.6 })];
  const frame = housingE(F, 'frame', { poly: fpoly, w: Wf, kind: 'furniture', flush: ['top'], plan: 1, nose: 0, hold: [[D.zg - 0.7 * D.gd - 0.006, Math.min(zf1 - 0.005, D.zt + 0.024)]] });
  // ---- grip with the magazine inside it
  {
    const yb = D.gBot - 0.0045, h = yL0 + SINK - yb, tTop = (D.gTop - yb) / h;
    const J = lang.join === 'blended' ? [[tTop, 1.03], [1 - SINK / h, 1.14], [1, 1.14]] : [[tTop, 1.03], [tTop + 0.3 * (1 - tTop), 1.08], [1, 1.08]];
    // (the flat bottom, where the magazine enters, gets a 2 mm chamfer ring: a bevel, not a razor rim)
    const cb = 0.002 / h;
    const prof = [[0, 0.93], [cb, 1.04], [0.08, 1.0], ...(ch.grip === 'ergo' ? [[0.5, 1.07], [0.75, 1.0]] : []), ...J].sort((a, b) => a[0] - b[0]).filter((q, i, A) => i === 0 || q[0] - A[i - 1][0] > 1e-3);
    F.column('grip', { base: [0, yb, D.zg - D.back], h, w: D.gw, d: D.gd, max_w: 1.2 * D.gw, neck: { from: Math.max(0.5, tTop - 0.12), w: Math.min(D.gw, Wf - 2 * clamp(lang.section.size * Math.min(Wf, D.Hl), F.floor, 0.32 * Math.min(Wf, D.Hl)) * 1.05 - 0.003) }, lean: [0, D.back], lean_h: D.gTop - yb, profile: prof, cap: 0.0035, caps: { start: 'flat', end: 'flat' }, kind: 'grip', tier: 'large' });
    // (no well cut: the magazine rides inside the grip, a moving part, only its base plate shows below)
  }
  // ---- barrel crown out of the slide's front face
  const bz0 = Lsl - SINK, bar = F.barrel('barrel', { from: [0, 0, bz0], len: D.L - bz0, r: D.br, kind: 'barrel', style: 'plain', collar: 0.001 });
  // ---- trigger and its guard
  const td = 0.008, ty = yL0;
  F.piece('trigger', [{ p: [D.zt - td / 2, ty + SINK], k: 'soft' }, { p: [D.zt + td / 2, ty + SINK], k: 'soft' }, { p: [D.zt + td / 2 - 0.003, ty - D.th], k: 'lang', size: 2 }, { p: [D.zt - td / 2 - 0.005, ty - D.th * 0.85], k: 'lang', size: 2 }], { w: 0.006, kind: 'switch', tier: 'medium', extra: { pivot: [0, R5(ty), R5(D.zt)] } });
  moves.push({ part: 'trigger', move: 'hinge', axis: [1, 0, 0], at: [0, ty, D.zt], deg: -12, about: 'pull' });
  guard(F, D, ty);
  // ---- cocking serrations at the slide's rear, both sides (the line's cut shape, as slots)
  const sfl = slide.flank(0.04 * Lsl, 0.26 * Lsl);
  if (sfl) {
    const h = 0.7 * (sfl.y1 - sfl.y0), yc = (sfl.y0 + sfl.y1) / 2, sh = F.cutShape('rect');
    const a = sh === 'tri' || sh === 'chevron' ? 0.006 : 0.0025, pitch = sh === 'tri' || sh === 'chevron' ? 0.009 : 0.0055, n = clamp(Math.floor((0.2 * Lsl) / pitch), 3, 9);
    for (const face of ['left', 'right']) F.cutFace('slide', { face, c: [face === 'right' ? sfl.x : -sfl.x, yc, 0.05 * Lsl + a / 2], size: [a, h], depth: 0.0012, shape: sh === 'round' || sh === 'hex' ? 'slot' : sh, name: `cut_serrations_${face === 'right' ? 'r' : 'l'}`, array: { count: n, step: [0, 0, pitch] } });
    F.socket('charging_handle', [sfl.x, yc, 0.12 * Lsl], [0, 0, -1], undefined, { up: [0, 1, 0] });
  }
  // ---- ejection port on the slide top (ballistic) or glow strips (energy)
  const pz = clamp(D.zt + 0.012, 0.35 * Lsl, 0.6 * Lsl), pl = clamp(0.2 * Lsl, 0.022, 0.036);
  if (!D.energy) {
    F.cutFace('slide', { face: 'top', c: [0.12 * W, yU1, pz + pl / 2], size: [0.5 * W, pl], depth: clamp(0.3 * D.Hu, 0.004, 0.008), shape: 'rect', name: 'cut_port' });
    F.socket('eject', [0.12 * W, yU1, pz + pl / 2], norm([1, 0.6, -0.1]), undefined, { up: [0, 1, 0] });
  } else {
    const efl = slide.flank(0.32 * Lsl, 0.9 * Lsl - rk);
    if (efl) for (const face of ['left', 'right']) F.strip(`glow_${face === 'right' ? 'r' : 'l'}`, { target: 'slide', face, c: [face === 'right' ? efl.x : -efl.x, efl.y0 + 0.62 * (efl.y1 - efl.y0), 0.58 * Lsl], len: 0.42 * Lsl, w: clamp(0.25 * (efl.y1 - efl.y0), 0.0025, 0.005) });
    F.socket('eject', [W / 2, 0, pz], norm([1, 0.6, -0.1]), undefined, { up: [0, 1, 0] });
  }
  // ---- front sight post (iron)
  if (ch.sight === 'iron') {
    const fz = Lsl - rk * 1.5 - 0.012, ft = yU1 - SINK, fh = 0.006;
    F.piece('front_sight', [P(fz - 0.004, ft, { k: 'sharp' }), P(fz + 0.004, ft, { k: 'sharp' }), P(fz + 0.002, ft + fh, { size: 0.3 }), P(fz - 0.003, ft + fh, { size: 0.3 })], { w: 0.0045, kind: 'frame', tier: 'small' });
  }
  // ---- dust cover rail (light) and the slide stop lever
  if (D.under) {
    F.rail('rail_bottom', { face: 'bottom', at: [0, yL0, D.ubZ - D.ubLen / 2], len: D.ubLen, w: D.railW, h: D.railH, kind: 'rail' });
    D.sockets.underbarrel.at = [0, yL0 - D.railH, D.ubZ];
    F.socket('underbarrel', D.sockets.underbarrel.at, [0, -1, 0], undefined, { up: [0, 0, 1] });
  }
  const ffl = frame.flank(D.zt - 0.004, D.zt + 0.03);
  if (ffl) {
    F.lever('latch_slide', { at: [-ffl.x, ffl.y0 + 0.6 * (ffl.y1 - ffl.y0), D.zt + 0.012], len: 0.016, w: 0.0055, t: 0.0018, angle: 180, face: 'left', kind: sig.accent === 'selector' ? 'control' : 'switch' });
    moves.push({ part: 'latch_slide', move: 'hinge', axis: [1, 0, 0], at: [0, 0, D.zt + 0.012], deg: 8, about: 'slide stop: pushed down to release the slide' });
  }
  // ---- sockets
  F.socket('grip_r', [0, (D.gTop + D.gBot) / 2, D.zg - D.back / 2], [0, 0, 1], undefined, { up: norm([0, Math.cos(rad(D.ga)), Math.sin(rad(D.ga))]) });
  F.socket('grip_l', [-(D.gw / 2 + 0.012), (D.gTop + D.gBot) / 2 - 0.01, D.zg - D.back / 2 + 0.006], [0, 0, 1], undefined, { up: [0, 1, 0] });
  F.socket('muzzle', [0, 0, bar.tip], [0, 0, 1], undefined, { up: [0, 1, 0] });
  F.socket('muzzle_mount', [0, 0, bar.tip], [0, 0, 1], undefined, { up: [0, 1, 0] });
  F.socket('sight', [0, yU1 + 0.006, D.sightZ], [0, 0, 1], undefined, { up: [0, 1, 0] });
  F.socket('optic_rail', [0, yU1, D.sightZ], [0, 1, 0], undefined, { up: [0, 0, 1] });
  F.socket('magazine', D.mframe.floor, D.mframe.a, undefined, { up: D.mframe.up });
  moves.push({ part: 'magazine', move: 'slide', axis: D.mframe.a, travel: R5(D.ins + 0.02), about: 'drops out of the grip along the magazine socket look', parts: 'magazine_*' });
  F.rig = { handling: 'pistol', grips: { grip_main: 'grip_r', grip_support: 'grip_l', muzzle: 'muzzle', optic: 'sight', mag: 'magazine' }, moves };
  void fam;
}

/**
 * After the attachments are adopted (design.js calls the family's finish): the sockets that depend on them
 * (the muzzle at the device's front, the sight line at the sight, the support hand on a foregrip) and the
 * line's accent rule on attachment parts (an accent magazine or muzzle).
 */
export function weaponFinish(F, P0, ch, D) {
  const S = D.subs || {};
  if (S.muzzle?.box) F.socket('muzzle', [0, 0, S.muzzle.box.max[2]], [0, 0, 1], undefined, { up: [0, 1, 0] });
  const eye = D.anchors?.['sight.eye'];
  if (eye && S.sight) F.socket('sight', eye, [0, 0, 1], undefined, { up: [0, 1, 0] });
  const hand = D.anchors?.['underbarrel.hand'];
  if (hand && S.underbarrel && ['grip', 'angled'].includes(S.underbarrel.ch.kind)) F.socket('grip_l', hand, [0, 0, 1], undefined, { up: [0, 1, 0] });
  // the magazine is a moving part (it drops out along its socket, rig.moves): each of its parts is a joint
  // of its own (pivot = its local origin, so a rotated part stays exactly where it was built)
  if (D.mframe) for (const p of F.parts) if (/^magazine_/.test(p.name) && !p.boolean && !p.pivot) p.pivot = [0, 0, 0];
  const sig = F.sig || {};
  if (sig.accent === 'mag') repaint(F, /^magazine_base$/, 'control');
  if (sig.accent === 'muzzle') repaint(F, /^muzzle_(body|collar|ring)$/, 'control');
  if (sig.accent === 'stripe') {
    const up = F.shells.find((s) => s.names.includes('upper') || s.names.includes('slide'));
    if (up) {
      // (on the receiver itself, z >= 0: a shell eased past the receiver's rear has no flat flank there)
      const a0 = Math.max(up.z0, 0.01), z0 = a0 + 0.06 * (up.z1 - a0), z1 = a0 + 0.42 * (up.z1 - a0), fl = up.flank(z0, z1);
      if (fl) for (const face of ['left', 'right']) F.plate(`stripe_${face === 'right' ? 'r' : 'l'}`, { face, c: [face === 'right' ? fl.x : -fl.x, fl.y1 - 0.003, (z0 + z1) / 2], size: [z1 - z0, 0.0028], t: 0.0012, kind: 'control', tier: 'small', range: [z0, z1] });
    }
  }
}

export { stationsOf };
