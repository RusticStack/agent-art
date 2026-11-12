// Reference archetype 1 (A1): a handheld device or tool (scanner, multitool, meter, cutter). Built only
// from existing parts through the form kit. Frame: metres, +z = the working end (emitter), y up, the
// lowest point at y = 0.
//
// Slots: body (silhouette), grip (how the hand holds it), emitter (the working end), screen, trigger,
// cell (power cell: a power_cell sub-assembly plugged into a typed socket), vents, lights. Constraints:
// a pistol grip fits a hand, the trigger is within a finger's reach of the web of the hand, a top handle
// leaves room for the hand, an inline body fits a fist, the emitter fits the flat nose face, the screen
// is in sight of the user's eye (and not under the handle), the mass sits over the hand, the fingers
// clear an under-slung cell (the real cell body, across the sub-assembly boundary), the cell fits its bay.
import { LANGUAGES } from '../languages.js';
import { stationsOf, joinGapFor, SINK } from '../forms.js';

const rad = (d) => d * Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const box = (min, max) => ({ min, max });

/** How far the raked nose top leans back (nr): the language's rake, never steeper than SLOPE (a lofted shell's walls stay clean). The tail is square (its corner is the language's end corner). */
const SLOPE = 0.35;
function rakes(d) {
  const { H, fh, rake, L } = d;
  return { nr: clamp(Math.max((H - fh) * Math.tan(rad(rake)) + 0.1 * H, (H - fh) / SLOPE), 0.04 * L, 0.5 * L), tr: 0 };
}
/** The straight top deck a screen can sit on: {za, zb, y}. */
function bodyDeck(ch, d) {
  const { z0, z1, y0, H, L } = d, { nr, tr } = rakes(d);
  switch (ch.body) {
    case 'wedge': return { za: z0, zb: z0 + 0.32 * L, y: y0 + H };
    case 'hump': return { za: z0 + tr, zb: z0 + 0.48 * L - Math.max(0.08 * L, (d.H - Math.max(d.fh, 0.6 * d.H)) / SLOPE), y: y0 + H };
    case 'tube': return { za: z0 + 0.12 * L, zb: z1 - 0.12 * L, y: y0 + H };
    default: return { za: z0 + tr, zb: z1 - nr, y: y0 + H };
  }
}
/** Body side silhouette [{p:[z,y], k, size}] for a body option. */
function bodyPoly(ch, d) {
  const { z0, z1, y0, H, fh, L } = d;
  const { nr, tr } = rakes(d);
  const face = { size: 0.3 }; // the nose face keeps room for the emitter
  const back = d.backMount ? { size: 0.3 } : { size: 0.7 }; // a rear cell or screen keeps the back face big
  const P = (z, y, o = {}) => ({ p: [z, y], k: 'lang', ...o });
  switch (ch.body) {
    case 'wedge': {
      const hn = Math.max(fh, 0.5 * H);
      return [P(z0, y0, back), P(z1, y0, face), P(z1, y0 + hn, face), P(z0 + 0.32 * L, y0 + H), P(z0, y0 + H, back)];
    }
    case 'hump': {
      const hf = Math.max(fh, 0.6 * H), zm = z0 + 0.48 * L, rn = Math.min(Math.max(0.6 * nr, (hf - fh) / SLOPE), 0.3 * L), rh = Math.max(0.08 * L, (H - hf) / SLOPE);
      return [P(z0, y0, back), P(z1, y0, face), P(z1, y0 + fh, face), P(z1 - rn, y0 + hf), P(zm, y0 + hf), P(zm - rh, y0 + H), P(z0 + tr, y0 + H, back)];
    }
    case 'tube': return [P(z0, y0, { k: 'sharp' }), P(z1, y0, { k: 'sharp' }), P(z1, y0 + H, { k: 'sharp' }), P(z0, y0 + H, { k: 'sharp' })];
    default: // slab
      return [P(z0, y0, back), P(z1, y0, face), P(z1, y0 + fh, face), P(z1 - nr, y0 + H), P(z0 + tr, y0 + H, back)];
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
  const joinGap = joinGapFor(lang, [gw, gd]);
  const pommel = pistol && lang.detail.medium >= 2 ? 0.006 : 0;
  const cellH = 0.3 * H;
  const y0 = pistol ? pommel + gl * Math.cos(ga) + joinGap : ch.cell === 'under' ? cellH + 0.004 : 0;
  const z0 = -L / 2, z1 = L / 2;
  const fh = tube ? H : clamp(P.nose_h * H, 0.3 * H, H);
  const d = { z0, z1, y0, H, W, fh, rake: lang.rake, L, backMount: ch.cell === 'rear' || ch.screen === 'rear', deckMount: ch.screen === 'top' };
  const poly = bodyPoly(ch, d);
  const nose = tube ? 0.3 * L : clamp(0.28 * L, 0.03, 0.09);
  // the grip's seat on the underside: the tail's end corner stays out of it (it shrinks when the grip sits
  // near the tail), so the grip and its flare land on the flat bottom by construction; the shell's own end
  // round (endRound) is kept clear too
  const zg = z0 + P.grip_at * L, endRound = Math.min(0.012, 0.004 + 0.06 * Math.min(H, W));
  const hold = pistol && !tube ? [[zg - 0.65 * gd - 0.004 - endRound, zg + 0.65 * gd + 0.004]] : [];
  const S = tube ? null : stationsOf(poly, { w: W, plan: lang.plan, nose, lang, hold });
  // a tube is a straight barrel (mounts sit on it) and a nose cone over the last 30 %
  const top = (z) => (tube ? y0 + H : S.top(clamp(z, z0, z1)));
  // the flat nose face and the emitter
  const E = tube ? null : S.ends.nose;
  const faceR = tube ? H / 2 * Math.sqrt(lang.taper) - 0.004 : Math.min(E.hi - E.lo, E.w) / 2 - 0.002;
  const ye = tube ? y0 + H / 2 : (E.lo + E.hi) / 2;
  const er = P.emitter_size * Math.max(0.006, tube ? H / 2 : Math.min(E.hi - E.lo, E.w) / 2);
  const el = P.emitter_len * L;
  const mountR = ch.emitter === 'dish' ? 0.55 * er : ch.emitter === 'probe' ? 0.6 * er : er;
  const collarR = Math.min(1.16 * mountR, faceR);
  // grip (pistol): an oval section raked back, top at gTop (the join fills gTop..y0)
  // the grip's top and its flare stay on the flat underside, clear of the tail's end corner (held off
  // above) and the shell's own end round: gripSeat >= 0 (a constraint for what the hold cannot give: the
  // solver moves grip_at, never a hidden clamp)
  let zFlat = z0;
  if (S && pistol) {
    while (zFlat < z1 && S.at(zFlat).lo > y0 + 1e-4) zFlat += 0.001;
    // (then the exact crossing: a smooth value the solver can move along, not a 1 mm staircase)
    let a = Math.max(z0, zFlat - 0.001), b = zFlat;
    if (b > z0) for (let k = 0; k < 14; k++) { const c = (a + b) / 2; if (S.at(c).lo > y0 + 1e-4) a = c; else b = c; }
    zFlat = b;
  }
  const gripSeat = pistol ? zg - (zFlat + 0.65 * gd + 0.004 + endRound) : 0;
  const gTop = y0 - joinGap, gBot = gTop - gl * Math.cos(ga), back = gl * Math.sin(ga);
  const grip = pistol ? { top: [0, gTop, zg], bottom: [0, gBot, zg - back] } : null;
  // trigger
  const th = clamp(0.4 * (pistol ? gl : 0.06), 0.018, 0.03);
  // the blade keeps clear of the grip join (a band or collar wider than the grip)
  const collarHalf = gd * 1.06 / 2 * (lang.join === 'blended' ? 1.16 : 1) + (lang.join === 'clamped' ? Math.max(0.004, 0.12 * Math.min(gw, gd)) : lang.join === 'stepped' ? Math.max(0.0025, 0.06 * Math.min(gw, gd)) : 0);
  const zt = pistol ? Math.max(zg + gd / 2 + P.trigger_gap, zg + collarHalf + 0.0045 + 0.004) : handle ? 0 : zg;
  // top handle: two flared posts and an oval bar
  // (a post foot is the bar's section: it stays off the nose taper, and on a barrel off the taper's fillet)
  const footOver = Math.max(0, (clamp(0.09 * L, 0.016, 0.026) - clamp(0.1 * L, 0.014, 0.024)) / 2) + (tube ? 0.06 * H : 0);
  // (on a barrel the handle never runs onto the nose taper; elsewhere a post on a slope leans square to it)
  const hl = tube ? Math.min(P.handle_len * L, z1 - nose - z0 - 0.024 - 2 * footOver) : P.handle_len * L, hz0 = clamp(zg - hl / 2, z0 + 0.02 + footOver, z1 - nose - hl - 0.004 - footOver), hz1 = hz0 + hl;
  const post = clamp(0.1 * L, 0.014, 0.024);
  const barY = Math.max(top(hz0 + post / 2), top(hz1 - post / 2)) + P.handle_h;
  const barT = clamp(0.09 * L, 0.016, 0.026);
  const ztH = hz1 - post - 0.016;
  // screen: a pod on the straight top deck, clear of its ends
  const deck = bodyDeck(ch, d);
  if (!tube) { while (deck.za < deck.zb && Math.abs(top(deck.za) - deck.y) > 1e-4) deck.za += 0.001; while (deck.zb > deck.za && Math.abs(top(deck.zb) - deck.y) > 1e-4) deck.zb -= 0.001; }
  // a top handle's posts take their footprints out of the deck: the screen goes on the longest free stretch
  if (handle && !tube) {
    const pw = 1.3 * post + 0.008, cut = [[hz0 - 0.004, hz0 + pw], [hz1 - pw, hz1 + 0.004]];
    let runs = [[deck.za, deck.zb]];
    for (const [a, b] of cut) runs = runs.flatMap(([p, q]) => (b <= p || a >= q ? [[p, q]] : [[p, a], [b, q]].filter(([u, v]) => v - u > 1e-4)));
    const best = runs.sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0] || [deck.za, deck.za];
    deck.za = best[0]; deck.zb = best[1];
  }
  const cs = 0.006;
  const room = deck.zb - deck.za - 2 * cs;
  const sl = clamp(Math.min(0.32 * L, 0.9 * room), 0.02, 0.09);
  const ss = cs + sl / 2 + Math.max(0, room - sl) * P.screen_at;
  const zs = deck.za + ss;
  const flank = (za, zb) => { // the flat band of a flank (conservative: the middle third of the section)
    if (tube) return null;
    let lo = -Infinity, hi = Infinity;
    for (const z of [za, zb, ...S.stations.map((s) => s.z).filter((q) => q > za && q < zb)]) { const s = S.at(z), h = s.hi - s.lo; lo = Math.max(lo, s.lo + 0.34 * h); hi = Math.min(hi, s.hi - 0.34 * h - lang.section.crown * H); }
    return hi - lo > 0.004 ? { y0: lo, y1: hi } : null;
  };
  let screen = null;
  if (ch.screen === 'top') screen = { c: [0, deck.y, zs], n: [0, 1, 0], size: [Math.min(0.62 * W, 0.07), sl], face: 'top' };
  else if (ch.screen === 'rear') { const T = tube ? { lo: y0, hi: y0 + H, w: W } : S.ends.tail; screen = { c: [0, (T.lo + T.hi) / 2, z0], n: [0, 0, -1], size: [Math.min(0.66 * W, 0.8 * T.w), Math.min(0.5 * H, 0.8 * (T.hi - T.lo))], face: 'back' }; }
  const sideFl = ch.screen === 'side' ? flank(z0 + 0.23 * L, z0 + 0.53 * L) : null, sideRoom = tube ? H : sideFl ? sideFl.y1 - sideFl.y0 : 0;
  if (ch.screen === 'side') { const zc = z0 + 0.38 * L, fl = sideFl; screen = { c: [-W / 2, fl ? (fl.y0 + fl.y1) / 2 : y0 + 0.5 * H, zc], n: [-1, 0, 0], size: [0.3 * L, fl ? Math.min(0.42 * H, fl.y1 - fl.y0) : 0.3 * H], face: 'left' }; }
  // power cell bay (the sub-assembly's real body is placed at the socket and checked against it)
  const cl = P.cell_len * L;
  // (the bay is a pocket: it reaches BAY_IN into the body past the mating face, where the cell's plug face
  // sits flush, so the containment check (fit) measures the open sides, not a zero on the mating face)
  const BAY_IN = 0.001;
  const bay = ch.cell === 'under' ? box([-0.42 * W, y0 - cellH - 0.003, z1 - nose - cl], [0.42 * W, y0 + BAY_IN, z1 - nose]) : ch.cell === 'rear' ? box([-0.4 * W, y0 + 0.1 * H, z0 - 0.5 * cl], [0.4 * W, y0 + 0.9 * H, z0 + BAY_IN]) : null;
  const sockets = {};
  if (ch.cell === 'under') sockets.cell_under = { at: [0, y0, (bay.min[2] + bay.max[2]) / 2], look: [0, -1, 0], up: [0, 0, 1], accepts: 'cell' };
  if (ch.cell === 'rear') { const T = tube ? { lo: y0, hi: y0 + H } : S.ends.tail; sockets.cell_rear = { at: [0, (T.lo + T.hi) / 2, z0], look: [0, 0, -1], up: [0, -1, 0], accepts: 'cell' }; }
  // centre of mass: body, emitter, cell by volume (one density)
  const parts = [[L * H * W * 0.8, (z0 + z1) / 2, y0 + H / 2], [Math.PI * er * er * el, z1 + el / 2, ye]];
  if (bay) parts.push([(bay.max[0] - bay.min[0]) * (bay.max[1] - bay.min[1]) * (bay.max[2] - bay.min[2]) * 2, (bay.min[2] + bay.max[2]) / 2, (bay.min[1] + bay.max[1]) / 2]);
  const m = parts.reduce((s, x) => s + x[0], 0);
  const com = [0, parts.reduce((s, x) => s + x[0] * x[2], 0) / m, parts.reduce((s, x) => s + x[0] * x[1], 0) / m];
  const eye = ch.screen === 'side' ? [-0.4, y0 + H + 0.2, z0 - 0.2] : [0, y0 + H + 0.3, z0 - 0.38];
  const anchors = {
    'grip.web': pistol ? [0, gTop - 0.022 * Math.cos(ga), zg - gd / 2 - 0.022 * Math.sin(ga)] : [0, y0, zg],
    'trigger.face': [0, (pistol ? y0 : barY) - th * 0.6, handle ? ztH : zt],
    'user.eye': eye, 'screen.centre': screen ? screen.c : [0, y0 + H, 0],
  };
  const boxes = {
    'handle.bar': handle ? box([-post, barY, hz0], [post, barY + barT, hz1]) : box([0, -9, 0], [0, -9, 0]),
    'cell.bay': bay || box([0, -9, 0], [0, -9, 0]),
    'grip.fingers': box([-gw / 2, gTop - 0.75 * gl, zg + gd / 2], [gw / 2, gTop, zt + 0.012]),
  };
  // side zones: what sits on the flanks claims a z range; vents take the first free windows
  const gz = Math.min(0.42 * L, 0.11), lightZ = z1 - nose - 0.014;
  const side = [[z0, z0 + 0.06 * L + 0.008], [z1 - nose - 0.006, z1]]; // the tail corner and the tapering nose
  if (inline && !tube) side.push([z0, z0 + 0.03 + gz]);
  if ((ch.lights || []).length) side.push([lightZ - 0.014 * ch.lights.length - 0.008, lightZ + 0.008]);
  // the rocker needs a flat band of the flank: from its natural place, the nearest z that has one
  let rockerZ = inline ? z0 + 0.03 + gz + 0.022 : pistol ? zg + 0.01 : zg;
  if (ch.trigger === 'rocker' && !tube) for (let k = 0; k < 60; k++) { const z = rockerZ + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.004; if (z - 0.02 > z0 + 0.06 * L && z + 0.02 < z1 - nose && flank(z - 0.016, z + 0.016)) { rockerZ = z; break; } }
  if (ch.trigger === 'rocker') side.push([rockerZ - 0.022, rockerZ + 0.022]);
  if (ch.screen === 'side') side.push([z0 + 0.38 * L - 0.15 * L - 0.006, z0 + 0.38 * L + 0.15 * L + 0.006]);
  const ventPlan = [];
  const hits = (a, b) => side.some(([p, q]) => a < q && b > p);
  (ch.vents || []).forEach((kind, i) => {
    const vl = 0.2 * L;
    for (let za = z0 + 0.06 * L; za + vl <= z1 - nose - 0.008; za += 0.01 * L) {
      if (hits(za, za + vl)) continue;
      const fl = tube ? { y0: y0 + 0.3 * H, y1: y0 + 0.7 * H } : flank(za, za + vl);
      if (!fl) continue;
      ventPlan.push({ i, kind, za, zb: za + vl, y: fl.y0 + 0.08 * (fl.y1 - fl.y0), h: 0.84 * (fl.y1 - fl.y0) });
      side.push([za - 0.006, za + vl + 0.006]);
      break;
    }
  });
  // mounts: every z range where a form meets the body (bands of a segmented housing keep out of them)
  const mounts = [...side];
  if (pistol) mounts.push([zg - gd / 2 - gl * Math.sin(ga) - 0.01, Math.max(zg + gd / 2, zt + 0.012) + 0.01]);
  if (handle) mounts.push([hz0 - 0.008, hz0 + post + 0.008], [hz1 - post - 0.008, hz1 + 0.008]);
  if (screen && ch.screen === 'top') mounts.push([zs - screen.size[1] / 2 - 0.008, zs + screen.size[1] / 2 + 0.008]);
  if (bay && ch.cell === 'under') mounts.push([bay.min[2] - 0.008, bay.max[2] + 0.008]);
  const zb0 = handle ? hz1 - 0.02 : pistol ? zg + 0.004 : zg + 0.03;
  // on a tube the button keeps off the barrel joints (the rounded rims leave a groove there)
  // the top button sits on the flat deck (a slope would leave it half sunk, half floating)
  let zb = !tube && !handle && deck.zb - deck.za > 0.03 ? clamp(zb0, deck.za + 0.012, deck.zb - 0.012) : tube ? clamp(zb0, (inline ? z0 + Math.min(0.42 * L, 0.11) : z0) + 0.025, z1 - nose - 0.025) : zb0;
  if (screen && ch.screen === 'top' && ch.trigger === 'button' && !handle && Math.abs(zb - zs) < sl / 2 + 0.012) zb = zs - sl / 2 - 0.012 > z0 + 0.02 ? zs - sl / 2 - 0.012 : zs + sl / 2 + 0.012;
  if (ch.trigger === 'button' && !handle) mounts.push([zb - 0.012, zb + 0.012]);
  // decks whose top stays flat (no crown): screens, posts, the top button
  const hp = Math.max(post, clamp(0.09 * L, 0.016, 0.026)) / 2 + 0.004; // a handle foot: the bar section, centred on the post
  const flat = [...(handle ? [[hz0 + post / 2 - hp, hz0 + post / 2 + hp], [hz1 - post / 2 - hp, hz1 - post / 2 + hp]] : []), ...(screen && ch.screen === 'top' ? [[zs - sl / 2 - 0.004, zs + sl / 2 + 0.004]] : []), ...(ch.trigger === 'button' && !handle ? [[zb - 0.01, zb + 0.01]] : [])];
  return {
    gz, lightZ, ventPlan, mounts, rockerZ, nose, flank, flat, hold, zb, S,
    L, H, W, y0, z0, z1, fh, poly, top, tube, ye, er, el, faceR, mountR, collarR, gl, ga, gd, gw, joinGap, pommel, grip, gTop, gBot, zg, gripSeat, th, zt,
    hz0, hz1, hl, post, barY, barT, ztH, screen, room, sideRoom, bay, cl, cellH, com, inline, pistol, handle, sockets,
    anchors, boxes, normals: { 'screen.centre': screen ? screen.n : [0, 1, 0] },
  };
}

function build(F, P, ch, D) {
  const { L, H, W, y0, z0, z1, ye, er, el } = D;
  const lang = F.L;
  // --- large forms: the body
  if (D.tube) {
    const r = H / 2, rTop = r * Math.sqrt(lang.taper), zn = z1 - D.nose, sides = Math.max(16, lang.sides);
    let zb = z0;
    if (D.inline) { // a rubber grip section behind the shell
      const gLen = Math.min(0.42 * L, 0.11);
      F.round('body_grip', { from: [0, ye, z0], axis: 'z', r, len: gLen, kind: 'grip', tier: 'large', sides });
      zb = z0 + gLen;
    }
    // ONE turned part: the barrel and its nose taper (round 3: no separate nose can)
    const f = Math.max(0.0015, 0.12 * r);
    F.head('body', { from: [0, ye, zb], profile: [[0, 0], [r, 0], [r, zn - zb], [rTop, z1 - zb], [0, z1 - zb]], fillet: f, kind: 'shell', tier: 'large', sides: Math.max(32, sides) });
  } else {
    F.housing('body', { poly: D.poly, w: W, nose: D.nose, keep: D.mounts, flat: D.flat, hold: D.hold });
  }
  // --- functional plates first (they claim the flanks before decoration)
  if (D.screen) {
    const s = D.screen, [a, b] = s.size;
    F.pod('screen', { face: s.face, c: s.c, size: [a, b], t: 0.004, kind: 'frame', panel: 'light' });
  }
  if (D.inline && !D.tube) {
    const gz = D.gz, zc = z0 + 0.025 + gz / 2, fl = D.flank(zc - gz / 2, zc + gz / 2);
    if (fl) for (const side of ['left', 'right']) F.plate(`grip_${side === 'left' ? 'l' : 'r'}`, { face: side, c: [(side === 'left' ? -1 : 1) * W / 2, (fl.y0 + fl.y1) / 2, zc], size: [gz, fl.y1 - fl.y0], t: 0.003, kind: 'grip', tier: 'medium' });
  }
  if (ch.trigger === 'rocker') {
    const fl = D.tube ? null : D.flank(D.rockerZ - 0.016, D.rockerZ + 0.016), hh = fl ? Math.min(0.012, fl.y1 - fl.y0) : 0.012;
    const yc = fl ? (fl.y0 + fl.y1) / 2 : y0 + 0.6 * H;
    F.plate('trigger', { face: 'left', c: [D.tube ? -H / 2 : -W / 2, yc, D.rockerZ], size: [0.03, hh], t: 0.004, kind: 'control' });
  }
  // --- grip
  if (D.pistol) {
    // ONE part: the raked grip, its pommel flare and the language's join into the body (a fillet flare
    // when blended, a stepped collar, a clamped band) as one loft whose top rises square into the body
    const g = D.grip, back = g.top[2] - g.bottom[2], cap = 0.004;
    const yb = D.gBot - D.pommel + cap, h = y0 + SINK - yb, tTop = (D.gTop - yb) / h, tP = Math.min(0.2, (D.pommel + 0.004) / h);
    const J = lang.join === 'blended' ? [[tTop, 1.03], [1 - SINK / h, 1.2], [1, 1.2]] : lang.join === 'stepped' ? [[tTop, 1.03], [tTop + 0.25 * (1 - tTop), 1.1], [1, 1.1]] : [[tTop - 0.02, 1.03], [tTop + 0.3 * (1 - tTop), 1.13], [1, 1.13]];
    const prof = [...(D.pommel > 0 ? [[0, 1.12], [tP, 1.12], [tP + 0.06, 1.02]] : [[0, 1.02]]), ...J];
    // (the flare stays on the body's flat underside: inside its bottom corners)
    const cb = clamp(lang.section.size * Math.min(W, H), F.floor, 0.32 * Math.min(W, H));
    // (a barrel: the grip narrows to a neck its curve covers, over 1.5 x the width it loses, so it tapers, never steps)
    const rT = H / 2, nw = 2 * Math.sqrt(rT * rT - (rT - 0.5 * SINK) ** 2), neck = D.tube ? { from: Math.max(0.4, Math.min(tTop, 1 - (1.5 * Math.max(0, 1.2 * D.gw - nw)) / h)), w: nw } : null;
    F.column('grip', { base: [0, yb, g.bottom[2]], h, w: D.gw, d: D.gd, max_w: W - 2 * cb - 0.004, neck, lean: [0, back], lean_h: D.gTop - yb, profile: prof, cap, kind: 'grip', tier: 'large' });
    F.stats.joins[lang.join] = (F.stats.joins[lang.join] || 0) + 1;
  } else if (D.handle) {
    // ONE part: the bar and both posts swept along one path, the bends filleted; the post feet stand on
    // the flat decks, sunk SINK
    // (on a round barrel the feet stay as narrow as its curve still covers them)
    const rT = H / 2, bw = D.tube ? Math.min(Math.max(D.post, 0.022), 2 * Math.sqrt(rT * rT - (rT - 0.5 * SINK) ** 2)) : Math.max(D.post, 0.022);
    const bt = D.barT, zr = D.hz0 + D.post / 2, zf = D.hz1 - D.post / 2, yc = D.barY + bt / 2;
    // each post leaves the body square to its surface there (on a raked deck the post leans), so its foot
    // is sunk SINK all round: [foot, the top of the post]
    const post = (zc) => {
      const e = 0.004, s = (D.top(zc + e) - D.top(zc - e)) / (2 * e), n = [1 / Math.hypot(1, s), -s / Math.hypot(1, s)]; // (y, z)
      const fy = D.top(zc) - SINK * n[0], fz = zc - SINK * n[1], L = (yc - fy) / n[0];
      return [[0, fy, fz], [0, yc, fz + n[1] * L]];
    };
    const [r0, r1] = post(zr), [f0, f1] = post(zf);
    F.sweep('handle', { path: [r0, r1, f1, f0], w: bw, h: bt, fr: Math.min(0.018, 0.5 * (yc - r0[1]), 0.3 * (zf - zr)), kind: 'grip', tier: 'large' });
  }
  // --- emitter (the working end): a collar where it meets the nose (the language's join), then the head
  const zf = z1;
  const collarL = Math.max(0.003, Math.min(0.012, 0.12 * el));
  // one physical form, one part: the collar and the head are one turned part (prongs: the fork seats on the nose)
  const one = ch.emitter !== 'prongs';
  if (one) {
    const rest = Math.max(0.008, el - collarL), cR = D.collarR, m = D.mountR, z0h = zf - SINK;
    const c0 = [[0, 0], [cR, 0], [lang.join === 'blended' ? m : cR, collarL + SINK]];
    let prof, after = null;
    if (ch.emitter === 'probe') {
      const base = Math.max(0.008, 0.22 * rest), rod = Math.max(0.0035, 0.16 * er), rl = Math.max(0.01, rest - base - 0.012), b0 = collarL + SINK;
      prof = [...c0, [m, b0], [0.75 * m, b0 + base], [rod, b0 + base], [rod, b0 + base + rl], [1.5 * rod, b0 + base + rl], [0.6 * rod, b0 + base + rl + 0.012], [0, b0 + base + rl + 0.012]];
    } else if (ch.emitter === 'dish') {
      const dl = Math.max(0.012, 0.85 * rest), b0 = collarL + SINK; // one turned part: the full emitter length
      prof = [...c0, [m, b0], [0.9 * m, b0 + 0.35 * dl], [1.15 * er, b0 + dl], [0, b0 + dl]];
      after = () => F.round('emitter_core', { from: [0, ye, z0h + b0 + dl], axis: 'z', r: 0.55 * er, len: F.proud, kind: 'light', tier: 'small' });
    } else {
      const ll = Math.max(0.01, 0.9 * rest), b0 = collarL + SINK; // one turned part: the full emitter length, a shoulder ring
      prof = [...c0, [er, b0], [er, b0 + 0.72 * ll], [1.1 * er, b0 + 0.76 * ll], [1.1 * er, b0 + ll], [0, b0 + ll]];
      after = () => F.round('emitter_lens', { from: [0, ye, z0h + b0 + ll], axis: 'z', r: 0.72 * er, len: F.proud, kind: 'glass', tier: 'small' });
    }
    // (the collar's own top corner joins the head: drop a duplicate radius step)
    F.head('emitter', { from: [0, ye, z0h], profile: prof.filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-5), kind: 'trim' });
    if (after) after();
  } /* prongs: the block seats on the nose itself (no collar part) */
  const zh = ch.emitter === 'prongs' ? zf - SINK : zf + collarL, rest = Math.max(0.008, el - collarL);
  if (!one) { // prongs
    // prongs and core never touch: core 0.22, prongs 0.2 of the mount radius, a gap between
    const bl = Math.max(0.01, 0.3 * rest), m = D.mountR, cr = Math.max(0.002, 0.22 * m), pr = Math.max(0.003, Math.min(0.18 * er, 0.2 * m)), off = Math.max(Math.min(0.62 * er, 0.8 * m - pr), cr + pr + 0.0012);
    const bw = 2 * Math.max(0.8 * m, off + pr + 0.001), bh = Math.max(1.2 * m, 2 * pr + 0.004), pl = Math.max(0.012, rest - bl);
    if (F.style?.styled) {
      // in a styled project the block and its two tines are ONE fork (a top-view outline, 2 prongs thick):
      // one part, one name, and one detail where three would be
      const t = Math.max(2 * pr, 0.55 * bh), z0f = zh, z1f = zh + bl, z2f = z1f + pl, q = 0.6 * pr, rr = { r: Math.min(0.4 * pr, 0.002) };
      const pts = [[-bw / 2, z0f], [bw / 2, z0f], [bw / 2, z1f, rr], [off + pr, z1f], [off + q, z2f, rr], [off - q, z2f, rr], [off - pr, z1f, rr], [-(off - pr), z1f, rr], [-(off - q), z2f, rr], [-(off + q), z2f, rr], [-(off + pr), z1f], [-bw / 2, z1f, rr]];
      F.part({ type: 'shape', name: 'emitter', plane: 'xz', points: pts, d: t, at: [0, ye - t / 2, 0] }, { kind: 'trim', tier: 'large', thin: Math.min(t, 2 * pr) });
    } else {
      F.block('emitter', { w: bw, h: bh, d: bl, at: [0, ye - bh / 2, zh + bl / 2], kind: 'trim', tier: 'large' });
      // the two prongs are one part (mirrored: one name to edit or recolour)
      F.round('emitter_prongs', { from: [off, ye, zh + bl], axis: 'z', r: pr, r_top: 0.6 * pr, len: pl, kind: 'frame' });
      F.mirror('emitter_prongs');
    }
    F.round('emitter_core', { from: [0, ye, zh + bl], axis: 'z', r: cr, len: 0.006, kind: 'light', tier: 'small' });
  }
  F.socket('emit', [0, ye, zf + el], [0, 0, 1]);
  // --- trigger
  const ty = D.pistol ? y0 : D.barY; // a pistol blade hangs from the body (the grip join is behind it)
  if (ch.trigger === 'blade' && (D.pistol || D.handle)) {
    const td = 0.009, tz = D.handle ? D.ztH : D.zt;
    F.piece('trigger', [{ p: [tz - td / 2, ty], k: 'soft' }, { p: [tz + td / 2, ty], k: 'soft' }, { p: [tz + td / 2 - 0.004, ty - D.th], k: 'lang', size: 2 }, { p: [tz - td / 2 - 0.006, ty - D.th * 0.85], k: 'lang', size: 2 }], { w: 0.008, kind: 'control', tier: 'medium', extra: { pivot: [0, ty, tz] } });
    // a trigger guard (pistol, flat underside): ONE loop swept from the underside in front of the blade, down
    // under it and back up behind it; left out where the grip's flare or the cell leaves no room
    if (D.pistol && !D.tube) {
      const gt = 0.005, gw = 0.007, zf = tz + td / 2 + 0.007 + gt / 2, zb = tz - td / 2 - 0.009 - gt / 2, yb = ty - D.th - 0.007 - gt / 2;
      const gripFront = D.zg + 0.62 * D.gd + 0.003, clearCell = !D.bay || zf + gt < D.bay.min[2] - 0.004 || zb - gt > D.bay.max[2] + 0.004;
      if (zb - gt / 2 > gripFront && clearCell && D.top) F.sweep('trigger_guard', { path: [[0, y0 + SINK, zf], [0, yb, zf], [0, yb, zb], [0, y0 + SINK, zb]], w: gw, h: gt, fr: Math.min(0.006, 0.4 * (zf - zb)), kind: 'frame', tier: 'medium' });
    }
  } else if (ch.trigger !== 'rocker') {
    const zb = D.zb, yb = D.handle ? D.barY + D.barT : D.top(zb);
    F.round('trigger', { from: [0, yb - (D.handle ? SINK : 0), zb], axis: 'y', r: 0.0065, len: 0.004 + (D.handle ? SINK : 0), kind: 'control', tier: 'medium' });
  }
  F.socket('grip', D.pistol ? [0, (D.gTop + D.gBot) / 2, D.zg - Math.sin(D.ga) * D.gl / 2] : D.handle ? [0, D.barY + D.barT / 2, (D.hz0 + D.hz1) / 2] : [0, y0 + H / 2, D.zg], [0, 0, 1]);
  // --- vents (repeatable): sunk grilles (slats) or proud fins, in the side zones planned before the body
  for (const v of D.ventPlan) for (const side of ch.screen === 'side' ? ['right'] : ['left', 'right']) {
    const s = side === 'left' ? -1 : 1, x = s * (D.tube ? H / 2 * 0.98 : W / 2), tag = `vent${v.i + 1}_${side === 'left' ? 'l' : 'r'}`;
    if (v.kind === 'slats' && !D.tube) F.grille(tag, { face: side, c: [x, v.y + v.h / 2, (v.za + v.zb) / 2], size: [v.zb - v.za, v.h], slots: 3 + F.density('small', 1) });
    else F.ribs(tag, { face: side, x, y: v.y, z0: v.za, z1: v.zb, h: v.h, count: v.kind === 'fins' ? 6 : 4, t: v.kind === 'fins' ? 0.004 : 0.0025 });
  }
  // --- status lights (small tier) on the left flank behind the nose taper, claimed
  (ch.lights || []).forEach((_, i) => {
    const z = D.lightZ - i * 0.014;
    if (D.tube) { F.fasteners(`light${i + 1}`, { face: 'left', points: [[-H / 2, ye, z]], r: 0.0035, t: 0.0025, kind: 'light', all: true, tier: 'small' }); return; }
    const fl = D.flank(z - 0.004, z + 0.004);
    if (fl) F.fasteners(`light${i + 1}`, { face: 'left', points: [[-W / 2, (fl.y0 + fl.y1) / 2, z]], r: 0.0035, t: 0.0025, kind: 'light', all: true, tier: 'small' });
  });
  // --- fasteners: a row along the lower flank edge (the language's small detail decides how many)
  if (!D.tube) {
    const fl = D.flank(z0 + 0.06 * L + 0.01, z1 - D.nose - 0.01);
    if (fl) F.fastenerRow('bolt', { face: 'right', from: [W / 2, fl.y0 + 0.004, z0 + 0.06 * L + 0.012], to: [W / 2, fl.y0 + 0.004, z1 - D.nose - 0.012], count: 4 });
  }
  // --- a cable from the cell to the body (industrial: exposed services)
  if (D.bay && ch.cell === 'rear' && lang.detail.small >= 3 && !D.tube) {
    const cb = D.boxes['cell.body'], bx = cb.max[0], yc = (cb.min[1] + cb.max[1]) / 2, zc = (cb.min[2] + cb.max[2]) / 2;
    // from the tail face beside the cell (the flanks keep their details) into the cell's side
    const T = D.S.ends.tail, xa = Math.min(0.44 * W, W / 2 - 0.006);
    if (xa > bx + 0.008) F.cable('cell_cable', { a: [xa, (T.lo + T.hi) / 2, z0], na: [0, 0, -1], b: [bx, yc, zc], nb: [1, 0, 0], r: 0.0025, sag: 0.004 });
  }
}

export default {
  id: 'handheld',
  version: 2,
  about: 'handheld device or tool: scanner, multitool, meter, cutter (about 0.15-0.32 m long)',
  class: 'hero_prop',
  classes: ['hero_prop', 'fp_weapon'],
  drive: 'length',
  slots: {
    body: { decide: 'required', about: 'the housing silhouette', options: { slab: 'flat-sided block, raked nose', wedge: 'tall tail sloping to a low nose', hump: 'low nose deck, raised rear', tube: 'round barrel body' } },
    grip: { decide: 'required', about: 'how the hand holds it', options: { pistol: 'angled grip under the body', handle: 'carry handle on top', inline: 'the body is the grip (wand)' } },
    emitter: { decide: 'required', about: 'the working end', options: { lens: 'round lens in a collar', probe: 'thin rod with a tip', dish: 'flared cone', prongs: 'twin prongs with a core' } },
    screen: { decide: 'free', optional: true, about: 'display', options: { top: 'on the top deck', rear: 'on the back face', side: { about: 'on the left side', excludes: { grip: ['inline'] } } } },
    trigger: { decide: 'free', about: 'the control', options: { blade: { about: 'finger trigger', needs: { grip: ['pistol', 'handle'] } }, button: 'thumb button', rocker: { about: 'side rocker', excludes: { screen: ['side'] } } } },
    cell: {
      decide: 'free', optional: true, about: 'power cell (a power_cell sub-assembly)',
      options: {
        under: { about: 'slung under the nose', excludes: { body: ['tube'] }, sub: { archetype: 'power_cell', socket: 'cell_under', drive: (P, X) => ({ length: X.cl, width: 0.8 * X.W / X.cl, height: X.cellH / X.cl }) } },
        rear: { about: 'on the back', excludes: { screen: ['rear'] }, sub: { archetype: 'power_cell', socket: 'cell_rear', drive: (P, X) => ({ length: 0.7 * X.H, width: 0.72 * X.W / (0.7 * X.H), height: 0.45 * X.cl / (0.7 * X.H) }) } },
      },
    },
    vents: { decide: 'free', repeat: [0, 2], about: 'vent groups on both sides', options: { slats: 'sunk grille', fins: 'cooling fins' } },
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
    { id: 'screen_side_room', kind: 'value', about: 'the flank is tall enough for a side screen (flat band height)', when: (ch) => ch.screen === 'side', slots: ['screen', 'body'], free: ['height', 'nose_h', 'length'], min: 0.016, unit: 'm', value: (D) => D.sideRoom },
    { id: 'screen_room', kind: 'value', about: 'the top deck is long enough for a screen (straight deck length)', when: (ch) => ch.screen === 'top', slots: ['screen', 'body'], free: ['length', 'height'], min: 0.035, unit: 'm', value: (D) => D.room },
    { id: 'grip_seat', kind: 'value', about: 'the pistol grip rises into the flat underside, clear of the tail corner (spare m)', when: (ch) => ch.grip === 'pistol', slots: ['grip', 'body'], free: ['grip_at'], min: 0, unit: 'm', value: (D) => D.gripSeat },
    { id: 'balance', kind: 'value', about: 'the mass sits over the hand (centre of mass to grip, x length)', when: (ch) => ch.grip === 'pistol', slots: ['grip', 'emitter', 'cell'], free: ['grip_at', 'emitter_len'], min: 0, max: 0.3, unit: 'x length', value: (D) => Math.abs(D.com[2] - D.zg) / D.L },
    // across the sub-assembly boundary: the real cell body (cell.body, from power_cell) against the fingers
    { id: 'finger_room', kind: 'clearance', about: 'the fingers clear an under-slung cell', when: (ch) => ch.grip === 'pistol' && ch.cell === 'under', slots: ['cell', 'grip'], a: 'cell.body', b: 'grip.fingers', min: 0.012, free: ['cell_len', 'trigger_gap', 'grip_at'] },
    { id: 'cell_fit', kind: 'fit', about: 'the power cell fits its bay', when: (ch) => ch.cell === 'under' || ch.cell === 'rear', slots: ['cell'], a: 'cell.body', b: 'cell.bay', min: 0, free: ['cell_len', 'height', 'width'] },
  ],
  // in a styled project whose detail limit needs fewer, larger parts the fit may swap these SEED picks: a
  // side screen (long, one calm panel), the cell under the nose (bigger), a one-piece dish for a lens
  calm: { screen: { top: 'side', rear: 'side' }, cell: { rear: 'under' }, emitter: { lens: 'dish' } },
  example: { language: 'angular', body: 'slab', grip: 'pistol', emitter: 'lens' },
  layout,
  build,
};
