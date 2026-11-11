// Reference archetype 1 (A1): a handheld device or tool (scanner, multitool, meter, cutter). Built only
// from existing parts through the form kit. Frame: metres, +z = the working end (emitter), y up, the
// lowest point at y = 0.
//
// Slots: body (silhouette), grip (how the hand holds it), emitter (the working end), screen, trigger,
// cell (power cell), vents, lights. Constraints: a pistol grip fits a hand, the trigger is within a
// finger's reach of the web of the hand, a top handle leaves room for the hand, an inline body fits a
// fist, the emitter fits the flat nose face, the screen is in sight of the user's eye (and not under the
// handle), the mass sits over the hand, the fingers clear an under-slung cell.
import { LANGUAGES } from '../languages.js';
import { sliceY } from '../forms.js';

const rad = (d) => d * Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const box = (min, max) => ({ min, max });

/** How far the raked nose top leans back (nr) and the tail top (tr). */
function rakes(d) {
  const { H, fh, rake, L } = d;
  return { nr: clamp((H - fh) * Math.tan(rad(rake)) + 0.1 * H, 0.04 * L, 0.32 * L), tr: clamp(H * Math.tan(rad(rake * 0.35)) * 0.6, 0.01 * L, 0.12 * L) };
}
/** The straight top deck a screen can sit on: {za, ya, zb, yb} (before corner rounding). */
function bodyDeck(ch, d) {
  const { z0, z1, y0, H, fh, L } = d, { nr, tr } = rakes(d);
  switch (ch.body) {
    case 'wedge': return { za: z0, ya: y0 + H, zb: z0 + 0.32 * L, yb: y0 + H }; // the flat rear deck (the slope faces away from the eye)
    case 'hump': return { za: z0 + tr, ya: y0 + H, zb: z0 + 0.48 * L - 0.5 * tr - 0.08 * L, yb: y0 + H };
    case 'tube': return { za: z0 + 0.12 * L, ya: y0 + H, zb: z1 - 0.12 * L, yb: y0 + H };
    default: return { za: z0 + tr, ya: y0 + H, zb: z1 - nr, yb: y0 + H };
  }
}
/** Body side silhouette [{p:[z,y], k, size}] for a body option. */
function bodyPoly(ch, d) {
  const { z0, z1, y0, H, fh, L } = d;
  const { nr, tr } = rakes(d);
  const face = { k: 'lang', size: 0.3 }; // corners next to the emitter's flat face stay small
  const back = d.backMount ? { size: 0.3 } : {}; // a rear cell or screen keeps the back face flat
  const top = d.deckMount ? { size: 0.3 } : {}; // a top screen keeps the deck flat
  const P = (z, y, o = {}) => ({ p: [z, y], k: 'lang', ...o });
  switch (ch.body) {
    case 'wedge': {
      const hn = Math.max(fh, 0.5 * H);
      return [P(z0, y0, back), P(z1, y0, face), P(z1, y0 + hn, face), P(z0 + 0.32 * L, y0 + H, top), P(z0, y0 + H, d.backMount || d.deckMount ? { size: 0.3 } : { size: 0.6 })];
    }
    case 'hump': {
      const hf = Math.max(fh, 0.6 * H), zm = z0 + 0.48 * L;
      return [P(z0, y0), P(z1, y0, face), P(z1, y0 + fh, face), P(z1 - 0.6 * nr, y0 + hf), P(zm, y0 + hf, { size: 0.5 }), P(zm - 0.5 * tr - 0.08 * L, y0 + H, top), P(z0 + tr, y0 + H, d.backMount || d.deckMount ? { size: 0.3 } : {})].map((q, i) => (i === 0 ? { ...q, ...back } : q));
    }
    case 'tube': return [P(z0, y0, { k: 'sharp' }), P(z1, y0, { k: 'sharp' }), P(z1, y0 + H, { k: 'sharp' }), P(z0, y0 + H, { k: 'sharp' })];
    default: // slab
      return [P(z0, y0, back), P(z1, y0, face), P(z1, y0 + fh, face), P(z1 - nr, y0 + H, top), P(z0 + tr, y0 + H, d.backMount || d.deckMount ? { size: 0.3 } : {})];
  }
}

function layout(P, ch) {
  const lang = LANGUAGES[ch.language];
  const L = P.length, tube = ch.body === 'tube';
  let H = P.height * L, W = P.width * L;
  if (tube) { const r = (H + W) / 4; H = W = 2 * r; }
  const gl = P.grip_len * L, ga = rad(P.grip_angle);
  const gd = clamp(0.17 * L, 0.03, 0.046), gw = clamp(0.65 * W, 0.024, 0.036);
  const pistol = ch.grip === 'pistol', handle = ch.grip === 'handle', inline = ch.grip === 'inline';
  const joinGap = lang.join === 'blended' ? 0 : lang.join === 'clamped' ? Math.max(0.006, 0.35 * Math.min(gw, gd)) : Math.max(0.003, 0.12 * Math.min(gw, gd));
  const pommel = pistol && lang.detail.medium >= 2 ? 0.006 : 0;
  const y0 = pistol ? pommel + gl * Math.cos(ga) + joinGap : ch.cell === 'under' ? 0.6 * H * 0.5 : 0;
  const z0 = -L / 2, z1 = L / 2;
  const fh = tube ? H : clamp(P.nose_h * H, 0.3 * H, H);
  const d = { z0, z1, y0, H, W, fh, rake: lang.rake, L, backMount: ch.cell === 'rear' || ch.screen === 'rear', deckMount: ch.screen === 'top' };
  const poly = bodyPoly(ch, d);
  const top = (z) => (tube ? y0 + H : sliceY(poly, clamp(z, z0 + 1e-6, z1 - 1e-6))?.[1] ?? y0 + H);
  // the flat nose face and the emitter
  const cornerNose = tube ? 0 : 0.3 * lang.corner.size * Math.min(L, H);
  const faceR = tube ? H / 2 * (lang.taper < 1 ? Math.sqrt(lang.taper) : 1) - 0.004 : (fh - 2 * cornerNose) / 2 - 0.002;
  const ye = tube ? y0 + H / 2 : y0 + fh / 2;
  const er = P.emitter_size * Math.max(0.006, tube ? H / 2 : fh / 2);
  const el = P.emitter_len * L;
  const mountR = ch.emitter === 'dish' ? 0.55 * er : ch.emitter === 'probe' ? 0.6 * er : er;
  // grip (pistol): parallelogram hanging from the body bottom, top at y0 - joinGap
  const zg = z0 + P.grip_at * L;
  const gTop = y0 - joinGap, gBot = gTop - gl * Math.cos(ga), back = gl * Math.sin(ga);
  const grip = pistol ? [[zg - gd / 2, gTop], [zg + gd / 2, gTop], [zg + gd / 2 - back, gBot], [zg - gd / 2 - back, gBot]] : null;
  // trigger
  const th = clamp(0.4 * (pistol ? gl : 0.06), 0.018, 0.03);
  const zt = pistol ? zg + gd / 2 + P.trigger_gap : handle ? 0 : zg;
  // top handle: two posts and a bar
  const hl = P.handle_len * L, hz0 = clamp(zg - hl / 2, z0 + 0.02, z1 - hl - 0.02), hz1 = hz0 + hl;
  const post = clamp(0.1 * L, 0.014, 0.024);
  const barY = Math.max(top(hz0), top(hz1)) + P.handle_h;
  const barT = clamp(0.09 * L, 0.016, 0.026);
  const ztH = hz1 - post - 0.016;
  // screen: on the straight top deck, clear of its rounded ends (tilted with a sloping deck)
  const deck = bodyDeck(ch, d), cs = tube ? 0 : 1.15 * (d.deckMount ? 0.3 : 1) * lang.corner.size * Math.min(L, H) + 0.004;
  const slope = Math.atan2(deck.ya - deck.yb, deck.zb - deck.za), dl = Math.hypot(deck.zb - deck.za, deck.yb - deck.ya);
  const room = dl - 2 * cs;
  const sl = clamp(Math.min(0.32 * L, 0.9 * room), 0.02, 0.09);
  const ss = cs + sl / 2 + Math.max(0, room - sl) * P.screen_at; // distance along the deck
  const zs = deck.za + Math.cos(slope) * ss, ysd = deck.ya - Math.sin(slope) * ss;
  let screen = null;
  if (ch.screen === 'top') screen = { c: [0, ysd, zs], n: [0, Math.cos(slope), Math.sin(slope)], tilt: slope * 180 / Math.PI, size: [Math.min(0.7 * W, 0.07), sl] };
  else if (ch.screen === 'rear') screen = { c: [0, y0 + 0.5 * (tube ? H : Math.min(H, top(z0 + 0.001) - y0)), z0], n: [0, 0, -1], size: [0.66 * W, 0.5 * H] };
  else if (ch.screen === 'side') screen = { c: [-W / 2, y0 + 0.52 * H, z0 + 0.38 * L], n: [-1, 0, 0], size: [0.3 * L, 0.42 * H] };
  // power cell
  const cl = P.cell_len * L, chH = 0.6 * H;
  const cell = ch.cell === 'under' ? box([-0.4 * W, y0 - chH * 0.5, z1 - cl - 0.01], [0.4 * W, y0, z1 - 0.01]) : ch.cell === 'rear' ? box([-0.35 * W, y0 + 0.2 * H, z0 - 0.45 * cl], [0.35 * W, y0 + 0.8 * H, z0]) : null;
  // centre of mass: body, emitter, cell by volume (one density)
  const parts = [[L * H * W * 0.8, (z0 + z1) / 2, y0 + H / 2], [Math.PI * er * er * el, z1 + el / 2, ye]];
  if (cell) parts.push([(cell.max[0] - cell.min[0]) * (cell.max[1] - cell.min[1]) * (cell.max[2] - cell.min[2]) * 2, (cell.min[2] + cell.max[2]) / 2, (cell.min[1] + cell.max[1]) / 2]);
  const m = parts.reduce((s, x) => s + x[0], 0);
  const com = [0, parts.reduce((s, x) => s + x[0] * x[2], 0) / m, parts.reduce((s, x) => s + x[0] * x[1], 0) / m];
  const eye = ch.screen === 'side' ? [-0.4, y0 + H + 0.2, z0 - 0.2] : [0, y0 + H + 0.3, z0 - 0.38];
  const anchors = {
    'grip.web': pistol ? [0, gTop - 0.022 * Math.cos(ga), zg - gd / 2 - 0.022 * Math.sin(ga)] : [0, y0, zg],
    'trigger.face': [0, (pistol ? gTop : barY) - th * 0.6, handle ? ztH : zt],
    'user.eye': eye, 'screen.centre': screen ? screen.c : [0, y0 + H, 0],
  };
  const boxes = {
    'handle.bar': handle ? box([-post, barY, hz0], [post, barY + barT, hz1]) : box([0, -9, 0], [0, -9, 0]),
    cell: cell || box([0, -9, 0], [0, -9, 0]),
    'grip.fingers': box([-gw / 2, gTop - 0.75 * gl, zg + gd / 2], [gw / 2, gTop, zt + 0.012]),
  };
  // side zones: what sits on the flanks claims a z range; vents take the first free windows
  const gz = Math.min(0.42 * L, 0.11), lightZ = z1 - 0.08 * L;
  const side = [[z0, z0 + 0.06 * L + 0.008], [z1 - 0.1 * L - 0.008, z1]]; // bolts and corners
  if (inline && !tube) side.push([z0, z0 + 0.03 + gz]);
  if ((ch.lights || []).length) side.push([lightZ - 0.014 * ch.lights.length - 0.01, lightZ + 0.01]);
  const rockerZ = inline ? z0 + 0.03 + gz + 0.022 : pistol ? zg + 0.01 : zg;
  if (ch.trigger === 'rocker') side.push([rockerZ - 0.022, rockerZ + 0.022]);
  if (ch.screen === 'side') side.push([z0 + 0.38 * L - 0.15 * L - 0.006, z0 + 0.38 * L + 0.15 * L + 0.006]);
  const ventPlan = [];
  const hits = (a, b) => side.some(([p, q]) => a < q && b > p);
  (ch.vents || []).forEach((kind, i) => {
    const vl = 0.2 * L;
    for (let za = z0 + 0.06 * L; za + vl <= z1 - 0.06 * L; za += 0.01 * L) {
      if (hits(za, za + vl)) continue;
      const s0 = tube ? [y0, y0 + H] : sliceY(poly, za), s1 = tube ? s0 : sliceY(poly, za + vl);
      const lo = Math.max(s0[0], s1[0]), hi = Math.min(s0[1], s1[1]), hh = hi - lo;
      if (hh < 0.02) continue;
      ventPlan.push({ i, kind, za, zb: za + vl, y: lo + (kind === 'fins' ? 0.5 : 0.2) * hh, h: (kind === 'fins' ? 0.32 : 0.4) * hh });
      side.push([za - 0.006, za + vl + 0.006]);
      break;
    }
  });
  // mounts: every z range where a form meets the body (bands of a segmented housing keep out of them)
  const mounts = [...side];
  if (pistol) mounts.push([zg - gd / 2 - gl * Math.sin(ga) - 0.01, Math.max(zg + gd / 2, zt + 0.012) + 0.01]);
  if (handle) mounts.push([hz0 - 0.008, hz0 + post + 0.008], [hz1 - post - 0.008, hz1 + 0.008]);
  if (screen && ch.screen === 'top') mounts.push([zs - screen.size[1] / 2 - 0.008, zs + screen.size[1] / 2 + 0.008]);
  if (cell && ch.cell === 'under') mounts.push([cell.min[2] - 0.008, cell.max[2] + 0.008]);
  if (ch.trigger === 'button' && !handle) { const zb = pistol ? zg + 0.004 : zg + 0.03; mounts.push([zb - 0.012, zb + 0.012]); }
  return {
    gz, lightZ, ventPlan, mounts, rockerZ,
    L, H, W, y0, z0, z1, fh, poly, top, tube, ye, er, el, faceR, mountR, gl, ga, gd, gw, joinGap, pommel, grip, gTop, gBot, zg, th, zt,
    hz0, hz1, hl, post, barY, barT, ztH, screen, room, cell, com, inline, pistol, handle,
    anchors, boxes, normals: { 'screen.centre': screen ? screen.n : [0, 1, 0] },
  };
}

function build(F, P, ch, D) {
  const { L, H, W, y0, z0, z1, ye, er, el } = D;
  const lang = F.L;
  // --- large forms: the body
  if (D.tube) {
    const r = H / 2, rTop = r * Math.sqrt(lang.taper);
    if (D.inline) { // a rubber grip section behind the shell
      const gLen = Math.min(0.42 * L, 0.11);
      F.round('body_grip', { from: [0, ye, z0], axis: 'z', r, len: gLen, kind: 'grip', tier: 'large', sides: Math.max(12, lang.sides) });
      F.round('body', { from: [0, ye, z0 + gLen], axis: 'z', r, r_top: rTop, len: L - gLen, kind: 'shell', tier: 'large', sides: Math.max(12, lang.sides) });
    } else F.round('body', { from: [0, ye, z0], axis: 'z', r, r_top: rTop, len: L, kind: 'shell', tier: 'large', sides: Math.max(12, lang.sides) });
  } else {
    F.housing('body', { poly: D.poly, w: W, stripe: lang.panels.split === 'none' && !D.ventPlan.length, keep: D.mounts });
  }
  // --- grip
  if (D.pistol) {
    F.piece('grip', D.grip.map(([z, y]) => ({ p: [z, y], k: 'lang', size: 0.6 })), { w: D.gw, kind: 'grip', tier: 'large' });
    if (D.joinGap > 0) F.join('grip_collar', { at: [0, D.gTop, D.zg], axis: 'y', size: [D.gw, D.gd] });
    if (D.pommel > 0) {
      const zb = D.zg - Math.sin(D.ga) * D.gl;
      F.block('grip_pommel', { w: D.gw + 0.004, h: D.pommel, d: D.gd + 0.006, at: [0, D.gBot - D.pommel, zb], kind: 'trim' });
    }
  } else if (D.handle) {
    const ph0 = D.barY - D.top(D.hz0 + D.post / 2), ph1 = D.barY - D.top(D.hz1 - D.post / 2);
    F.block('handle_post_rear', { w: D.post, h: ph0, d: D.post, at: [0, D.top(D.hz0 + D.post / 2), D.hz0 + D.post / 2], kind: 'frame' });
    F.block('handle_post_front', { w: D.post, h: ph1, d: D.post, at: [0, D.top(D.hz1 - D.post / 2), D.hz1 - D.post / 2], kind: 'frame' });
    F.block('handle', { w: Math.max(D.post, 0.022), h: D.barT, d: D.hl, at: [0, D.barY, D.hz0 + D.hl / 2], kind: 'grip', tier: 'large' });
  } else if (!D.tube) {
    // inline: grip panels on both sides of the rear half
    const gz = D.gz, gh = 0.5 * Math.min(H, D.fh), zc = z0 + 0.025 + gz / 2;
    for (const side of ['left', 'right']) F.plate(`grip_${side === 'left' ? 'l' : 'r'}`, { face: side, c: [(side === 'left' ? -1 : 1) * W / 2, y0 + 0.45 * Math.min(H, D.fh), zc], size: [gz, gh], t: 0.003, kind: 'grip' });
  }
  // --- emitter (the working end)
  const zf = z1, mount = { from: [0, ye, zf], axis: 'z' };
  switch (ch.emitter) {
    case 'probe': {
      const base = Math.max(0.01, 0.22 * el), rod = Math.max(0.0035, 0.16 * er);
      F.round('emitter', { ...mount, r: D.mountR, r_top: 0.75 * D.mountR, len: base, kind: 'trim', tier: 'large' });
      const rl = Math.max(0.01, el - base - 0.012); // the tip always sits after the rod
      F.round('emitter_probe', { from: [0, ye, zf + base], axis: 'z', r: rod, len: rl, kind: 'frame' });
      F.round('emitter_tip', { from: [0, ye, zf + base + rl], axis: 'z', r: 1.5 * rod, r_top: 0.6 * rod, len: 0.012, kind: 'control', tier: 'small' });
      break;
    }
    case 'dish': {
      const dl = Math.max(0.012, 0.55 * el);
      F.round('emitter', { ...mount, r: D.mountR, r_top: 1.15 * er, len: dl, kind: 'trim', tier: 'large' });
      F.round('emitter_core', { from: [0, ye, zf + dl], axis: 'z', r: 0.55 * er, len: 0.003, kind: 'light', tier: 'small' });
      break;
    }
    case 'prongs': {
      const bl = Math.max(0.01, 0.3 * el), off = 0.62 * er, pr = Math.max(0.003, 0.18 * er);
      F.block('emitter', { w: 2 * er, h: 1.3 * er, d: bl, at: [0, ye - 0.65 * er, zf + bl / 2], kind: 'trim', tier: 'large' });
      for (const s of [-1, 1]) F.round(`emitter_prong_${s < 0 ? 'l' : 'r'}`, { from: [s * off, ye, zf + bl], axis: 'z', r: pr, r_top: 0.6 * pr, len: Math.max(0.012, el - bl), kind: 'frame' });
      F.round('emitter_core', { from: [0, ye, zf + bl], axis: 'z', r: 0.3 * er, len: 0.006, kind: 'light', tier: 'small' });
      break;
    }
    default: { // lens
      const ll = Math.max(0.01, 0.6 * el), ring = lang.detail.medium >= 2 ? Math.max(0.004, 0.22 * ll) : 0;
      F.round('emitter', { ...mount, r: er, len: ll - ring, kind: 'trim', tier: 'large' });
      if (ring) F.round('emitter_ring', { from: [0, ye, zf + ll - ring], axis: 'z', r: er * 1.1, len: ring, kind: 'control', tier: 'medium' });
      F.round('emitter_lens', { from: [0, ye, zf + ll], axis: 'z', r: 0.72 * er, len: 0.003, kind: 'glass', tier: 'small' });
    }
  }
  F.socket('emit', [0, ye, zf + el], [0, 0, 1]);
  // --- trigger
  const ty = D.pistol ? D.gTop : D.barY;
  if (ch.trigger === 'blade' && (D.pistol || D.handle)) {
    const td = 0.009, tz = D.handle ? D.ztH : D.zt;
    F.piece('trigger', [{ p: [tz - td / 2, ty], k: 'soft' }, { p: [tz + td / 2, ty], k: 'soft' }, { p: [tz + td / 2 - 0.004, ty - D.th], k: 'lang', size: 2 }, { p: [tz - td / 2 - 0.006, ty - D.th * 0.85], k: 'lang', size: 2 }], { w: 0.008, kind: 'control', tier: 'medium', extra: { pivot: [0, ty, tz] } });
  } else if (ch.trigger === 'rocker') {
    const side = D.tube ? -H / 2 : -W / 2, zc = D.rockerZ;
    F.plate('trigger', { face: 'left', c: [side, y0 + 0.6 * H, zc], size: [0.03, 0.012], t: 0.004, kind: 'control' });
  } else {
    const zb = D.handle ? D.hz1 - 0.02 : D.pistol ? D.zg + 0.004 : D.zg + 0.03;
    const yb = D.handle ? D.barY + D.barT : D.top(zb);
    F.round('trigger', { from: [0, yb, zb], axis: 'y', r: 0.0065, len: 0.004, kind: 'control', tier: 'medium' });
  }
  F.socket('grip', D.pistol ? [0, (D.gTop + D.gBot) / 2, D.zg - Math.sin(D.ga) * D.gl / 2] : D.handle ? [0, D.barY + D.barT / 2, (D.hz0 + D.hz1) / 2] : [0, y0 + H / 2, D.zg], [0, 0, 1]);
  // --- screen
  if (D.screen) {
    const s = D.screen, [a, b] = s.size, bt = 0.003;
    const face = s.n[1] > 0.5 ? 'top' : s.n[2] < -0.5 ? 'back' : 'left';
    const tilt = s.tilt || 0;
    F.plate('screen_bezel', { face, c: s.c, size: [a, b], t: bt, kind: 'frame', tilt });
    const c2 = face === 'top' ? [s.c[0], s.c[1] + bt * s.n[1], s.c[2] + bt * s.n[2]] : face === 'back' ? [s.c[0], s.c[1], s.c[2] - bt] : [s.c[0] - bt, s.c[1], s.c[2]];
    F.plate('screen', { face, c: c2, size: [a - 0.008, b - 0.008], t: 0.0015, kind: 'light', tilt });
  }
  // --- power cell
  if (D.cell) {
    const c = D.cell, w = c.max[0] - c.min[0], h = c.max[1] - c.min[1], d = c.max[2] - c.min[2];
    F.block('cell', { w, h, d, at: [0, c.min[1], c.min[2] + d / 2], kind: 'secondary', tier: 'large' });
    F.ribs('cell_band', { face: 'right', x: w / 2, y: c.min[1] + 0.2 * h, z0: c.min[2] + 0.15 * d, z1: c.max[2] - 0.15 * d, h: 0.6 * h, count: 2, kind: 'control' });
  }
  // --- vents (repeatable) and lights (small tier), in the side zones planned before the body
  for (const v of D.ventPlan) for (const side of ch.screen === 'side' ? ['right'] : ['left', 'right']) {
    const x = (side === 'left' ? -1 : 1) * (D.tube ? H / 2 * 0.98 : W / 2);
    F.ribs(`vent${v.i + 1}_${side === 'left' ? 'l' : 'r'}`, { face: side, x, y: v.y, z0: v.za, z1: v.zb, h: v.h, count: v.kind === 'fins' ? 6 : 4, t: v.kind === 'fins' ? 0.004 : 0.0025 });
  }
  (ch.lights || []).forEach((_, i) => {
    // on the left flank near the nose, at mid-height of the body there (flat on every body)
    const z = D.lightZ - i * 0.014, s = D.tube ? null : sliceY(D.poly, z), yl = D.tube ? ye : (s[0] + s[1]) / 2;
    const xl = D.tube ? -((H / 2) * (1 - (1 - Math.sqrt(lang.taper)) * (z - z0) / L) - 0.0008) : -W / 2;
    F.round(`light${i + 1}`, { from: [xl, yl, z], axis: '-x', r: 0.0035, len: 0.0025, kind: 'light', tier: 'small', sides: 8 });
  });  // --- fasteners on the body side (industrial / angular)
  if (!D.tube) F.fasteners('bolt', { face: 'right', points: [[W / 2, y0 + 0.2 * H, z0 + 0.06 * L], [W / 2, y0 + 0.2 * H, z1 - 0.1 * L], [W / 2, y0 + 0.75 * Math.min(H, D.fh), z1 - 0.1 * L], [W / 2, y0 + 0.75 * H, z0 + 0.06 * L]] });
}

export default {
  id: 'handheld',
  version: 1,
  about: 'handheld device or tool: scanner, multitool, meter, cutter (about 0.15-0.32 m long)',
  class: 'hero_prop',
  drive: 'length',
  slots: {
    body: { decide: 'required', about: 'the housing silhouette', options: { slab: 'flat-sided block, raked nose', wedge: 'tall tail sloping to a low nose', hump: 'low nose deck, raised rear', tube: 'round barrel body' } },
    grip: { decide: 'required', about: 'how the hand holds it', options: { pistol: 'angled grip under the body', handle: 'carry handle on top', inline: 'the body is the grip (wand)' } },
    emitter: { decide: 'required', about: 'the working end', options: { lens: 'round lens in a collar', probe: 'thin rod with a tip', dish: 'flared cone', prongs: 'twin prongs with a core' } },
    screen: { decide: 'free', optional: true, about: 'display', options: { top: 'on the top deck', rear: 'on the back face', side: { about: 'on the left side', excludes: { grip: ['inline'] } } } },
    trigger: { decide: 'free', about: 'the control', options: { blade: { about: 'finger trigger', needs: { grip: ['pistol', 'handle'] } }, button: 'thumb button', rocker: { about: 'side rocker', excludes: { screen: ['side'] } } } },
    cell: { decide: 'free', optional: true, about: 'power cell', options: { under: { about: 'slung under the nose', excludes: { body: ['tube'] } }, rear: { about: 'on the back', excludes: { screen: ['rear'] } } } },
    vents: { decide: 'free', repeat: [0, 2], about: 'vent groups on both sides', options: { slats: 'low slots', fins: 'cooling fins' } },
    lights: { decide: 'free', repeat: [0, 3], about: 'status lights', options: { led: 'small glowing dot' } },
  },
  params: {
    length: { min: 0.16, max: 0.32, unit: 'm', about: 'body length, tail to nose' },
    height: { min: 0.2, max: 0.4, unit: 'x length', about: 'body height' },
    width: { min: 0.16, max: 0.3, unit: 'x length', about: 'body width' },
    nose_h: { min: 0.45, max: 0.9, unit: 'ratio', about: 'flat nose face height / body height' },
    grip_len: { min: 0.3, max: 0.72, unit: 'x length', about: 'pistol grip length' },
    grip_angle: { min: 4, max: 26, unit: 'deg', about: 'pistol grip rake' },
    grip_at: { min: 0.18, max: 0.55, unit: 'ratio', about: 'where the hand sits, tail 0 to nose 1' },
    trigger_gap: { min: 0.006, max: 0.04, unit: 'm', about: 'grip front to trigger' },
    handle_len: { min: 0.35, max: 0.8, unit: 'x length', about: 'top handle length' },
    handle_h: { min: 0.025, max: 0.06, unit: 'm', about: 'room under the top handle' },
    emitter_size: { min: 0.35, max: 0.95, unit: 'ratio', about: 'emitter radius / half the nose face' },
    emitter_len: { min: 0.06, max: 0.35, unit: 'x length', about: 'emitter length' },
    screen_at: { min: 0, max: 1, unit: 'ratio', about: 'screen position along the free deck, rear 0 to front 1' },
    cell_len: { min: 0.2, max: 0.45, unit: 'x length', about: 'power cell length' },
  },
  constraints: [
    { id: 'grip_hand', kind: 'value', about: 'the pistol grip fits a hand (length)', when: (ch) => ch.grip === 'pistol', slots: ['grip'], free: ['grip_len', 'length'], min: 0.085, max: 0.125, unit: 'm', value: (D) => D.gl },
    { id: 'trigger_reach', kind: 'reach', about: 'the trigger is within a finger of the web of the hand', when: (ch) => ch.grip === 'pistol' && ch.trigger === 'blade', slots: ['grip', 'trigger'], a: 'grip.web', b: 'trigger.face', min: 0.05, max: 0.082, free: ['trigger_gap', 'grip_angle'] },
    { id: 'hand_room', kind: 'value', about: 'the top handle leaves room for a hand (length between posts)', when: (ch) => ch.grip === 'handle', slots: ['grip'], free: ['handle_len', 'length'], min: 0.09, max: 0.16, unit: 'm', value: (D) => D.hl - 2 * D.post },
    { id: 'fist', kind: 'value', about: 'an inline body fits a fist (largest section side)', when: (ch) => ch.grip === 'inline', slots: ['grip', 'body'], free: ['height', 'width', 'length'], min: 0.02, max: 0.07, unit: 'm', value: (D) => Math.max(D.H, D.W) },
    { id: 'emitter_fit', kind: 'value', about: 'the emitter mount fits the flat nose face (spare radius)', slots: ['emitter', 'body'], free: ['emitter_size', 'nose_h', 'height'], min: 0, unit: 'm', value: (D) => D.faceR - D.mountR },
    { id: 'screen_sight', kind: 'sight', about: 'the screen faces the eye and nothing blocks it', when: (ch) => ch.screen !== 'none', slots: ['screen', 'grip'], eye: 'user.eye', target: 'screen.centre', block: ['handle.bar'], max: 65, free: ['screen_at', 'handle_len'] },
    { id: 'screen_room', kind: 'value', about: 'the top deck is long enough for a screen (straight deck length)', when: (ch) => ch.screen === 'top', slots: ['screen', 'body'], free: ['length', 'height'], min: 0.035, unit: 'm', value: (D) => D.room },
    { id: 'balance', kind: 'value', about: 'the mass sits over the hand (centre of mass to grip, x length)', when: (ch) => ch.grip === 'pistol', slots: ['grip', 'emitter', 'cell'], free: ['grip_at', 'emitter_len'], min: 0, max: 0.3, unit: 'x length', value: (D) => Math.abs(D.com[2] - D.zg) / D.L },
    { id: 'finger_room', kind: 'clearance', about: 'the fingers clear an under-slung cell', when: (ch) => ch.grip === 'pistol' && ch.cell === 'under', slots: ['cell', 'grip'], a: 'cell', b: 'grip.fingers', min: 0.012, free: ['cell_len', 'trigger_gap'] },
  ],
  example: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' },
  layout,
  build,
};
