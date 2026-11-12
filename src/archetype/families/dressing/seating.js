// Set dressing (E5): seating. One archetype, bench: a straight bench with a back, a curved bench following
// an arc, a backless bench, a bench between planters, a lounge seat (one bent shell, reclined), a seat wall
// (a low wall with a seat cap). Frame: metres, y up, people sit facing +z, the floor at y = 0; a curved
// bench's arc centre lies at [0, 0, radius] (its middle at z = 0, its ends curving toward +z).
// Human scale (the 1.8 m figure): seat top 0.42-0.48 m, seat depth 0.4-0.5 m, back 0.3-0.45 m above the
// seat, arm rests about 0.22 m above it.
import { SINK, HUMAN, clamp, bar, glowStrength, weight } from './common.js';

const R4 = (v) => Math.round(v * 1e4) / 1e4;
/** How thick each language draws the seat (mass), and its frame. */
const MASS = { angular: 1, rounded: 1.25, industrial: 1.05, sleek: 0.72 };

function layout(P, ch) {
  const lang = ch.language, L = P.length, Ys = P.seat_h, D = P.depth;
  const t = clamp(P.thick * (MASS[lang] || 1), 0.035, 0.12), yu = Ys - t;
  const wb = clamp(P.frame * ((weightOf(lang)).frame), 0.03, 0.08);
  const backH = P.back_h;
  // planters at the ends (planter_end): one end on a short bench, both on a long one
  const PL = ch.type === 'planter_end' ? clamp(0.24 * L, 0.45, 0.7) : 0, ends = ch.type === 'planter_end' ? (L >= 2.4 ? 2 : 1) : 0;
  const x0 = -L / 2 + (ends === 2 ? PL : 0), x1 = L / 2 - (ends >= 1 ? PL : 0);
  const theta = ch.type === 'curved' ? L / P.radius : 0;
  const deep = ch.type === 'lounge' ? D + 0.05 : D;
  return {
    L, Ys, D, t, yu, wb, backH, PL, ends, x0, x1, seatLen: x1 - x0, theta, R: P.radius, a: lang === 'industrial' ? D / 2 - 0.5 * (ch.type === 'curved' ? (D - 0.028) / 3 : (D - 0.042) / 4) : 0.3 * D,
    anchors: { 'seat.top': [0, Ys, 0] }, boxes: {}, normals: {}, com: [0, 0.6 * Ys, 0],
    support: { min: [-L / 2, -deep / 2], max: [L / 2, deep / 2] },
  };
}
const weightOf = (lang) => ({ angular: { frame: 1 }, rounded: { frame: 1.15 }, industrial: { frame: 1.3 }, sleek: { frame: 0.8 } }[lang] || { frame: 1 });

/** Seat cross-section [z, y, r] (underside flat at yu) in the language. */
function seatSection(F, D, t, yu, z0 = -D / 2) {
  const z1 = z0 + D, y1 = yu + t, s = Math.max(0.002, 0.08 * t);
  if (F.language === 'angular') { const c = 0.45 * t; return [[z0, yu, s], [z1 - c, yu, s], [z1, yu + c, s], [z1, y1, s], [z0 + c, y1, s], [z0, y1 - 0.6 * c, s]]; }
  if (F.language === 'rounded') { const r = 0.45 * t; return [[z0, yu, r], [z1, yu, r], [z1, y1, r], [z0, y1, r]]; }
  if (F.language === 'sleek') { return [[z0, yu, s], [z1 - 0.3 * t, yu, 0.25 * t], [z1, yu + 0.5 * t, 0.4 * t], [z1 - 0.15 * t, y1, 0.5 * t], [z0 + 0.4 * t, y1, s], [z0, yu + 0.45 * t, s]]; }
  return [[z0, yu, s], [z1, yu, s], [z1, y1, s], [z0, y1, s]];
}

/** A seat (straight, along x from x0 to x1): one profile extruded, or slats in the industrial language. */
function straightSeat(F, X, name = 'seat') {
  const { D, t, yu, x0, x1 } = X, L = x1 - x0, cx = (x0 + x1) / 2;
  if (F.language === 'industrial') {
    const n = 4, g = 0.014, sw = (D - (n - 1) * g) / n;
    for (let i = 0; i < n; i++) {
      const z0 = -D / 2 + i * (sw + g);
      F.part({ type: 'shape', name: `${name}_plank_${i + 1}`, plane: 'zy', points: seatSection(F, sw, t, yu, z0).map(R), d: L, at: [cx, 0, 0] }, { kind: 'shell', tier: 'large', thin: Math.min(t, sw) });
    }
    return;
  }
  F.part({ type: 'shape', name, plane: 'zy', points: seatSection(F, D, t, yu).map(R), d: L, at: [cx, 0, 0] }, { kind: 'shell', tier: 'large', thin: t });
}
const R = (p) => (p.length === 3 && typeof p[2] === 'number' ? [R4(p[0]), R4(p[1]), { r: R4(p[2]) }] : p.map(R4));
/** Accent feet under the frame ends (one pad each, the frame's end seated SINK into it). */
const PAD_H = 0.02;
function pad(F, name, x, z, wb) { return F.round(name, { from: [R4(x), 0, R4(z)], axis: 'y', r: 1.3 * wb, len: PAD_H, kind: 'control', tier: 'small', sides: 16 }); }

/** Supports under a straight seat (from x0 to x1). */
function straightSupports(F, P, ch, X) {
  const { x0, x1, yu, wb, a } = X, len = x1 - x0, inset = clamp(0.12 * len, 0.12, 0.35);
  if (ch.support === 'plinth' || ch.type === 'seat_wall') {
    const w = len - 2 * inset, d = F.language === 'industrial' ? X.D - 0.04 : 1.2 * a * 2 * 0.85, h = yu + SINK, cx = (x0 + x1) / 2;
    if (F.language === 'rounded' || F.language === 'sleek') F.oval('plinth', { at: [cx, 0, 0], w, d, h, r: F.language === 'sleek' ? 0.3 : 0.48, kind: 'lower', tier: 'large' });
    else if (F.language === 'industrial') F.block('plinth', { w, h, d, at: [cx, 0, 0], kind: 'lower', tier: 'large', insets: [{ face: 'front', rect: [0.04, 0.05, w - 0.08, h - 0.1], depth: 0.012 }] });
    else F.part({ type: 'shape', name: 'plinth', plane: 'zy', points: [[-d / 2, 0, 0.004], [d / 2, 0, 0.004], [d / 2, 0.7 * h, 0.004], [d / 2 - 0.2 * d, h, 0.004], [-d / 2 + 0.2 * d, h, 0.004], [-d / 2, 0.7 * h, 0.004]].map(R), d: w, at: [cx, 0, 0] }, { kind: 'lower', tier: 'large', thin: 0.5 * d });
    // an accent badge on the plinth (its flat front; the industrial one on its end)
    if (F.language === 'industrial') F.plate('badge', { face: 'right', c: [cx + w / 2, 0.55 * h, 0], size: [0.4 * d, 0.05], t: 0.006, kind: 'control', tier: 'small' });
    else F.plate('badge', { face: 'front', c: [cx, 0.4 * h, d / 2], size: [Math.min(0.3, 0.25 * w), 0.04], t: 0.006, kind: 'control', tier: 'small' });
    return;
  }
  const n = len > 3.1 ? 3 : 2, xs = n === 3 ? [x0 + inset, (x0 + x1) / 2, x1 - inset] : [x0 + inset, x1 - inset];
  const yb = yu - wb / 2 + SINK, y0 = PAD_H + wb / 2 - SINK;
  xs.forEach((x, i) => {
    const n2 = `leg_${i + 1}`;
    for (const z of [-a, ch.support === 'cantilever' ? 1.15 * a : a]) pad(F, `foot_${i + 1}_${z < 0 ? 'b' : 'f'}`, x, z, wb);
    if (ch.support === 'legs') bar(F, n2, { path: [[x, y0, -a], [x, yb, -a], [x, yb, a], [x, y0, a]], w: wb, h: wb, fr: Math.max(wb, 0.03), kind: 'frame' });
    else if (ch.support === 'cantilever') bar(F, n2, { path: [[x, y0, 1.15 * a], [x, y0, -a], [x, yb, -a], [x, yb, a]], w: wb, h: wb, fr: Math.max(wb, 0.03), kind: 'frame' });
    else F.sweep(n2, { path: [[x, y0, -a], [x, y0, a], [x, yb, a], [x, yb, -a]], closed: true, w: wb, h: wb, fr: Math.max(wb, 0.03), kind: 'frame' });
  });
}

/** Back rest on the seat top (straight / planter types): a leaning panel, or posts and rails (industrial). */
function back(F, X) {
  const { Ys, D, backH, x0, x1 } = X, L = x1 - x0, cx = (x0 + x1) / 2, z0 = -D / 2, bt = F.language === 'sleek' ? 0.035 : 0.05;
  if (F.language === 'industrial') {
    const pw = 0.05, pz = z0 + 0.03 + pw / 2;
    for (const s of [-1, 1]) F.block(`back_post_${s < 0 ? 'l' : 'r'}`, { w: pw, h: backH, d: pw, at: [cx + s * (L / 2 - 0.15), Ys - SINK, pz], kind: 'frame', tier: 'medium' });
    for (const [i, y] of [[1, Ys + 0.12], [2, Ys + backH - 0.09]]) F.block(`back_rail_${i}`, { w: L - 0.06, h: 0.08, d: 0.03, at: [cx, y, pz + pw / 2 + 0.015], kind: 'shell', tier: 'medium' });
    return;
  }
  const lean = backH * Math.tan(((F.language === 'sleek' ? 16 : F.language === 'rounded' ? 10 : 12) * Math.PI) / 180);
  const rt = F.language === 'rounded' ? 0.45 * bt : F.language === 'sleek' ? 0.45 * bt : 0.002;
  const yb = Ys - SINK, yt = Ys + backH;
  F.part({ type: 'shape', name: 'back', plane: 'zy', points: [[z0, yb, 0.002], [z0 + bt, yb, 0.002], [z0 + bt - lean, yt, rt], [z0 - lean, yt, rt]].map(R), d: L - (F.language === 'rounded' ? 0.04 : 0), at: [cx, 0, 0] }, { kind: F.language === 'sleek' ? 'shell' : 'lower', tier: 'large', thin: bt });
}

/**
 * Arm rests at both ends: two uprights standing on the seat top and a broad arm pad across them (the pad is the
 * accent: a hand-sized surface people rest on). The pad in the language: a rounded / lens pill, a chamfered bar, a
 * square bar.
 */
function arms(F, X) {
  const { Ys, D, x0, x1, wb } = X, h = 0.22, w = Math.max(0.03, 0.75 * wb), pw = 0.075, ph = 0.035;
  // (on a slatted seat the uprights stand on the middle of slats 2 and 4, never over a gap)
  const sw = (D - 3 * 0.014) / 4, zs = F.language === 'industrial' ? [-D / 2 + 1 * (sw + 0.014) + sw / 2, -D / 2 + 3 * (sw + 0.014) + sw / 2] : [-0.22 * D, 0.36 * D];
  const pz0 = zs[0] - 0.05, pz1 = zs[1] + 0.07, pl = pz1 - pz0, pc = (pz0 + pz1) / 2;
  for (const [s, x] of [[-1, x0 + 0.04 + pw / 2], [1, x1 - 0.04 - pw / 2]]) {
    const n = `arm_${s < 0 ? 'l' : 'r'}`;
    // one upright per arm (two each made the bench read noisy in the calm presets): under the pad's middle, or on
    // slat 4 of a slatted seat
    F.round(`${n}_post`, { from: [x, Ys - SINK, F.language === 'industrial' ? zs[1] : pc], axis: 'y', r: Math.max(w / 2, 0.022), len: h - ph + 2 * SINK, kind: 'frame', tier: 'small' });
    if (F.language === 'rounded' || F.language === 'sleek') F.oval(n, { at: [x, Ys + h - ph, pc], w: pw, d: pl, h: ph, r: 0.48, kind: 'control', tier: 'medium' });
    else if (F.language === 'angular') F.part({ type: 'shape', name: n, plane: 'zy', points: [[pz0, 0], [pz1, 0], [pz1, 0.6 * ph], [pz1 - 0.04, ph], [pz0, ph]].map(([zz, yy]) => [R4(zz), R4(yy), { r: 0.004 }]), d: pw, at: [x, Ys + h - ph, 0] }, { kind: 'control', tier: 'medium', thin: ph });
    else F.block(n, { w: pw, h: ph, d: pl, at: [x, Ys + h - ph, pc], kind: 'control', tier: 'medium' });
  }
}
/** Accent end caps on a straight seat's two ends (a plate over each end face of the seat section). */
function endCaps(F, X) {
  const { D, t, yu, x0, x1 } = X;
  for (const [s, x] of [[-1, x0], [1, x1]]) F.plate(`end_cap_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', c: [x, yu + t / 2, 0], size: [0.8 * D, 0.7 * t], t: 0.008, kind: 'control', tier: 'small', claim: false });
}

/** The glowing strip under the seat's front edge (night: the bench floats on light). */
function underGlow(F, X, x0 = X.x0, x1 = X.x1, z = X.D / 2 - 0.025, y = X.yu) {
  const L = x1 - x0;
  if (F.language === 'industrial' && y === X.yu && F.parts.some((q) => q.name === 'seat_plank_1')) {
    // slats: a lit seam in the gap between the front two slats, below the seat top (the legs stay clear under it)
    const g = 0.014, sw = (X.D - 3 * g) / 4, zc = -X.D / 2 + 3 * sw + 2.5 * g;
    glowStrength(F, F.block('glow_strip', { w: 0.86 * L, h: 0.6 * X.t, d: g, at: [(x0 + x1) / 2, X.yu + 0.3 * X.t, zc], kind: 'light', tier: 'small' }), 2.4);
    return;
  }
  const n = F.plate('glow_strip', { face: 'bottom', c: [(x0 + x1) / 2, y, z], size: [0.86 * L, 0.024], t: Math.max(0.006, F.proud), kind: 'light', tier: 'small', claim: false });
  if (n) glowStrength(F, n, 2.4);
}

/** Planter boxes at the ends: the box, an accent band round it under the rim, the rim, a low soil mound and a socket for real planting. */
function planters(F, X) {
  // the box's height over the seat is the language: a tall tub (rounded), a mid box (industrial), a low box (angular, sleek)
  const { L, PL, ends, Ys } = X, h = Ys + ({ angular: 0.14, rounded: 0.36, industrial: 0.28, sleek: 0.16 }[F.language] ?? 0.14), d = Math.max(X.D + 0.08, PL * 0.9), bandH = 0.06, rimH = 0.04, hb = h - bandH - rimH;
  const at = ends === 2 ? [-1, 1] : [1];
  const box = (n, cx, y0, hh, grow, kind, tier) => {
    const w = PL + grow, dd = d + grow;
    if (F.language === 'rounded') return F.oval(n, { at: [cx, y0, 0], w, d: dd, h: hh, r: 0.42, kind, tier });
    if (F.language === 'sleek') return F.oval(n, { at: [cx, y0, 0], w, d: dd, h: hh, r: 0.22, kind, tier });
    // (a thin chamfered extrusion reads razor sharp: the angular band and rim are bevelled blocks)
    if (F.language === 'industrial' || hh < 0.12) return F.block(n, { w, h: hh, d: dd, at: [cx, y0, 0], kind, tier });
    return F.part({ type: 'shape', name: n, plane: 'xz', points: [[-w / 2, -dd / 2], [w / 2, -dd / 2], [w / 2, dd / 2], [-w / 2, dd / 2]].map(([x, z]) => [R4(x), R4(z), { chamfer: 0.06 }]), d: hh, at: [cx, y0, 0] }, { kind, tier, thin: Math.min(w, hh) });
  };
  for (const s of at) {
    const cx = s * (L / 2 - PL / 2), n = `planter_${s < 0 ? 'l' : 'r'}`;
    // the box, the accent band (the planting's frame), the rim; the planting itself is placed by the scene at the
    // socket "planting" (art_asset dress puts real potted plants or shrubs there: plant parts inside a prop read
    // razor sharp and off palette), a low soil mound shows meanwhile
    box(n, cx, 0, hb, 0, 'shell', 'large');
    box(`${n}_band`, cx, hb - SINK, bandH + SINK, 0.02, 'control', 'small');
    box(`${n}_rim`, cx, hb + bandH - SINK, rimH + SINK, 0.03, 'shell', 'small');
    const r = 0.44 * Math.min(PL, d);
    F.dome(`soil_${s < 0 ? 'l' : 'r'}`, { at: [cx, h - SINK, 0], r, h: 0.16 * r, kind: 'recess', tier: 'medium' });
    F.socket(s > 0 ? 'planting' : 'planting_l', [R4(cx), R4(h + 0.16 * r - 0.02), 0], [0, 1, 0]);
  }
}
/** A curved (annular sector) outline in xz: radius rIn..rOut, angle -th/2..th/2, arc centre at [0, R]. */
function sector(R0, rIn, rOut, th, n = 16) {
  const p = (phi, r) => [R4(r * Math.sin(phi)), R4(R0 - r * Math.cos(phi))];
  const out = [];
  for (let i = 0; i <= n; i++) out.push(p(-th / 2 + (th * i) / n, rOut));
  for (let i = n; i >= 0; i--) out.push(p(-th / 2 + (th * i) / n, rIn));
  return out;
}

function curved(F, P, ch, X) {
  const { R: R0, D, t, yu, theta, wb, a } = X, rIn = R0 - D / 2, rOut = R0 + D / 2;
  const corner = F.language === 'rounded' ? 0.4 * t : F.language === 'sleek' ? 0.06 : 0.02;
  // (the arc's facets: an angular bench is a few straight runs, the others a smooth arc)
  const NF = F.language === 'angular' ? 4 : Math.round(clamp(theta / 0.16, 5, 10));
  const mk = (name, r0, r1, kind = 'shell') => {
    const pts = sector(R0, r0, r1, theta, NF).map(([x, z], i, A) => (i === 0 || i === A.length / 2 - 1 || i === A.length / 2 || i === A.length - 1 ? [x, z, { r: corner }] : [x, z]));
    return F.part({ type: 'shape', name, plane: 'xz', points: pts, d: t, at: [0, yu, 0] }, { kind, tier: 'large', thin: Math.min(t, r1 - r0) });
  };
  if (F.language === 'industrial') { const g = 0.014, n = 3, sw = (D - (n - 1) * g) / n; for (let i = 0; i < n; i++) mk(`seat_plank_${i + 1}`, rIn + i * (sw + g), rIn + i * (sw + g) + sw); }
  else mk('seat', rIn, rOut);
  // supports: radial frames
  const n = theta * R0 > 4.2 ? 3 : 2, phis = n === 3 ? [-0.36 * theta, 0, 0.36 * theta] : [-0.3 * theta, 0.3 * theta];
  const yb = yu - wb / 2 + SINK, y0 = PAD_H + wb / 2 - SINK;
  if (ch.support !== 'plinth') phis.forEach((phi, i) => { for (const k of [-1, ch.support === 'cantilever' ? 1.15 : 1]) { const r = R0 + k * a; pad(F, `foot_${i + 1}_${k < 0 ? 'b' : 'f'}`, r * Math.sin(phi), R0 - r * Math.cos(phi), wb); } });
  if (ch.support === 'plinth') {
    const pts = sector(R0, R0 - a, R0 + a, 0.72 * theta, 12).map(([x, z], i, A) => (i === 0 || i === A.length / 2 - 1 || i === A.length / 2 || i === A.length - 1 ? [x, z, { r: 0.03 }] : [x, z]));
    F.part({ type: 'shape', name: 'plinth', plane: 'xz', points: pts, d: yu + SINK, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: 2 * a });
    // an accent badge in the middle of its (inner, front) face, seated a hair into the curve
    F.plate('badge', { face: 'front', c: [0, 0.4 * yu, R4(a - 0.0015)], size: [0.16, 0.04], t: 0.006, kind: 'control', tier: 'small', claim: false });
  } else phis.forEach((phi, i) => {
    const P2 = (r, y) => [R4(r * Math.sin(phi)), y, R4(R0 - r * Math.cos(phi))], side = [Math.cos(phi), 0, Math.sin(phi)];
    const path = ch.support === 'legs' ? [P2(R0 - a, y0), P2(R0 - a, yb), P2(R0 + a, yb), P2(R0 + a, y0)]
      : ch.support === 'cantilever' ? [P2(R0 + 1.15 * a, y0), P2(R0 - a, y0), P2(R0 - a, yb), P2(R0 + a, yb)]
        : [P2(R0 - a, y0), P2(R0 + a, y0), P2(R0 + a, yb), P2(R0 - a, yb)];
    if (ch.support === 'sled') F.sweep(`leg_${i + 1}`, { path, closed: true, w: wb, h: wb, side, fr: Math.max(wb, 0.03), kind: 'frame' });
    else bar(F, `leg_${i + 1}`, { path, w: wb, h: wb, side, fr: Math.max(wb, 0.03), kind: 'frame' });
  });
  if (ch.glow === 'underlight') {
    // a round glowing rod along the arc under the outer edge (its top touching the seat underside)
    const rr = rOut * Math.cos(theta / (2 * NF)) - 0.03, h = 0.014, th = 0.86 * theta;
    const path = Array.from({ length: 9 }, (_, i) => { const phi = -th / 2 + (th * i) / 8; return [R4(rr * Math.sin(phi)), R4(yu - h / 2 + SINK), R4(R0 - rr * Math.cos(phi))]; });
    glowStrength(F, bar(F, 'glow_strip', { path, w: h, h: 0.022, side: [0, 1, 0], fr: 0.5, kind: 'light', tier: 'small' }), 2.4);
  }
}

function lounge(F, P, ch, X) {
  // ONE bent shell: a level seat, then a back reclined 22 degrees; the frame under its level part
  // (a side profile extruded along x: the top line front -> bend -> reclined back, offset down / back by t)
  const { Ys, D, t, backH, L } = X, lean = (F.language === 'sleek' ? 28 : 22) * Math.PI / 180, bh = backH * 1.35, zb = -D / 2 - 0.05;
  const tn = Math.tan(lean), sn = Math.sin(lean), cs = Math.cos(lean);
  const zi = zb - t * cs + tn * t * (1 - sn), zTop = zb - bh * tn, zTopI = zb - t * cs - tn * (bh + t * sn);
  const rb = F.language === 'angular' || F.language === 'industrial' ? 0.05 : 0.14, re = F.language === 'rounded' ? 0.45 * t : F.language === 'sleek' ? 0.4 * t : 0.004;
  const pts = [[D / 2, Ys - t, re], [D / 2, Ys, re], [zb, Ys, rb], [zTop, Ys + bh, re], [zTopI, Ys + bh, re], [zi, Ys - t, rb + t]];
  F.part({ type: 'shape', name: 'shell', plane: 'zy', points: pts.map(R), d: L, at: [0, 0, 0] }, { kind: 'shell', tier: 'large', thin: t });
}

function seatWall(F, P, ch, X) {
  const { L, D, t, Ys } = X, Dw = D, yw = Ys - t, s = 0.004;
  let prof;
  if (F.language === 'angular') prof = [[-Dw / 2, 0, s], [Dw / 2, 0, s], [Dw / 2 - 0.06, yw, s], [-Dw / 2 + 0.06, yw, s]];
  else if (F.language === 'rounded') prof = [[-Dw / 2, 0, s], [Dw / 2, 0, s], [Dw / 2, yw, 0.05], [-Dw / 2, yw, 0.05]];
  else if (F.language === 'sleek') prof = [[-Dw / 2, 0, s], [Dw / 2 - 0.09, 0, s], [Dw / 2, 0.55 * yw, 0.08], [Dw / 2, yw, s], [-Dw / 2, yw, s]];
  else prof = null;
  if (prof) F.part({ type: 'shape', name: 'wall', plane: 'zy', points: prof.map(R), d: L - 0.04, at: [0, 0, 0] }, { kind: 'lower', tier: 'large', thin: Math.min(Dw, yw) });
  else F.block('wall', { w: L - 0.04, h: yw, d: Dw, at: [0, 0, 0], kind: 'lower', tier: 'large', insets: [{ face: 'front', rect: [0.05, 0.06, L / 2 - 0.09, yw - 0.12], depth: 0.012 }, { face: 'front', rect: [L / 2 + 0.01, 0.06, L / 2 - 0.1, yw - 0.12], depth: 0.012 }] });
  // an accent badge on the wall's end face (flat in every language)
  F.plate('badge', { face: 'right', c: [(L - 0.04) / 2, 0.45 * yw, -0.1 * Dw], size: [0.3 * Dw, 0.05], t: 0.006, kind: 'control', tier: 'small' });
  // the seat cap overhangs the front by 0.06 m (its underside lit along the overhang)
  const Dc = Dw + 0.08;
  F.part({ type: 'shape', name: 'seat', plane: 'zy', points: seatSection(F, Dc, t, yw - SINK, -Dw / 2 - 0.02).map(R), d: L, at: [0, 0, 0] }, { kind: 'shell', tier: 'large', thin: t });
  if (ch.glow === 'underlight') underGlow(F, { ...X, x0: -L / 2, x1: L / 2 }, -L / 2, L / 2, Dw / 2 + 0.032, yw - SINK);
}

function build(F, P, ch, X) {
  if (ch.type === 'curved') return curved(F, P, ch, X);
  if (ch.type === 'seat_wall') return seatWall(F, P, ch, X);
  if (ch.type === 'lounge') lounge(F, P, ch, X);
  else straightSeat(F, X);
  if (ch.type === 'planter_end') planters(F, X);
  straightSupports(F, P, ch, X);
  if (ch.type === 'straight') back(F, X);
  if (ch.arms === 'ends' && ['straight', 'backless', 'lounge'].includes(ch.type)) arms(F, X);
  else if (ch.type === 'straight' || ch.type === 'backless') endCaps(F, X);
  if (ch.glow === 'underlight') underGlow(F, X);
  F.socket('seat', [0, X.Ys, 0], [0, 1, 0]);
}

const NOT_WALL = { type: ['seat_wall'] };
export default [{
  id: 'bench',
  dress: 'seating',
  version: 2,
  about: 'bench and seating: straight with a back, curved along an arc, backless, between planters, a reclined lounge seat or a seat wall; seat 0.42-0.48 m, people face +z',
  class: 'prop',
  drive: 'length',
  slots: {
    type: { decide: 'required', about: 'the seat form', options: { straight: 'bench with a back', curved: 'backless bench following an arc (radius)', backless: 'backless bench', planter_end: 'backless bench between planter boxes (sockets "planting" and "planting_l" on the soil tops for plants)', lounge: 'one bent shell reclined 22 degrees', seat_wall: 'low wall with a seat cap' } },
    support: { decide: 'free', about: 'what holds the seat', options: { legs: { about: 'leg frames', excludes: NOT_WALL }, plinth: 'a solid plinth (the wall of a seat wall)', cantilever: { about: 'C frames', excludes: NOT_WALL }, sled: { about: 'closed sled loops', excludes: NOT_WALL } } },
    arms: { decide: 'free', about: 'arm rests', options: { none: 'no arms', ends: { about: 'arm rests at both ends', excludes: { type: ['curved', 'planter_end', 'seat_wall'] } } } },
    glow: { decide: 'free', about: 'light under the seat', options: { underlight: 'a glowing strip under the front edge', none: 'unlit' } },
  },
  params: {
    length: { min: 1.2, max: 4, unit: 'm', about: 'overall length (a curved bench: along the arc)' },
    seat_h: { min: 0.42, max: 0.48, unit: 'm', about: 'seat top height' },
    depth: { min: 0.4, max: 0.5, unit: 'm', about: 'seat depth' },
    back_h: { min: 0.3, max: 0.45, unit: 'm', about: 'back height above the seat' },
    thick: { min: 0.05, max: 0.09, unit: 'm', about: 'seat thickness' },
    frame: { min: 0.035, max: 0.06, unit: 'm', about: 'frame bar section' },
    radius: { min: 2, max: 8, unit: 'm', about: 'arc radius (curved)' },
  },
  constraints: [
    { id: 'seat_height', kind: 'value', about: `a seat top is ${HUMAN.seat[0]}-${HUMAN.seat[1]} m (the 1.8 m figure sits)`, slots: ['type'], free: ['seat_h'], min: HUMAN.seat[0], max: HUMAN.seat[1], unit: 'm', value: (X) => X.Ys },
    { id: 'seat_depth', kind: 'value', about: `a seat is ${HUMAN.seatDepth[0]}-${HUMAN.seatDepth[1]} m deep`, slots: ['type'], free: ['depth'], min: HUMAN.seatDepth[0], max: HUMAN.seatDepth[1], unit: 'm', value: (X) => X.D },
    { id: 'back_height', kind: 'value', about: `a back rises ${HUMAN.back[0]}-${HUMAN.back[1]} m above the seat`, when: (ch) => ch.type === 'straight', slots: ['type'], free: ['back_h'], min: HUMAN.back[0], max: HUMAN.back[1], unit: 'm', value: (X) => X.backH },
    { id: 'arc_angle', kind: 'value', about: 'a curved bench turns 0.3-1.75 rad (17-100 degrees) along its arc', when: (ch) => ch.type === 'curved', slots: ['type'], free: ['radius', 'length'], min: 0.3, max: 1.75, unit: 'rad', value: (X) => X.theta },
    { id: 'seat_between', kind: 'value', about: 'between the planters at least 0.9 m of seat (one person and a half)', when: (ch) => ch.type === 'planter_end', slots: ['type'], free: ['length'], min: 0.9, unit: 'm', value: (X) => X.seatLen },
  ],
  example: { language: 'rounded', type: 'straight', support: 'legs', arms: 'none', glow: 'underlight' },
  layout,
  build,
}];
export { weight };
