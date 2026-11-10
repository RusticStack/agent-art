// fp3 critique (plan-fp.md section 9). This file starts with the still-image style metrics
// (S1-S5, S11-S14 basis) used by the step 2 look gate; the full rule table joins it in step 9.
import { MATS, DARKS } from './fp3style.js';
import { parseColor } from './color.js';
import { cupC, CUP0, minv } from './fp3hand.js';
import { unproj3 } from './fp3raster.js';

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const DARK_SET = new Set(DARKS.map((h) => { const c = parseColor(h); return (c[0] << 16) | (c[1] << 8) | c[2]; }));

/** Style metrics of one stylised still (S = stylize() result, G = its G-buffer). classes: gun = 3, 4. */
export function styleMetrics(G, S, o = {}) {
  const { W, H } = G, N = W * H, d = S.rgba, gun = o.gun || [3, 4];
  const col = (p) => (d[p * 4] << 16) | (d[p * 4 + 1] << 8) | d[p * 4 + 2];
  const isGun = (p) => S.mat[p] >= 0 && gun.includes(G.cls[p]);
  const colors = new Set();
  let gunN = 0, diff = 0, orphans = 0; const why = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < N; p++) {
    if (S.mat[p] < 0) continue;
    colors.add(col(p));
    if (!isGun(p)) continue;
    gunN++;
    const x = p % W, y = (p / W) | 0;
    if ((x < W - 1 && isGun(p + 1) && col(p + 1) !== col(p)) || (y < H - 1 && isGun(p + W) && col(p + W) !== col(p))) diff++;
    let same = false;
    for (const j of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) if (j >= 0 && S.mat[j] >= 0 && col(j) === col(p)) same = true;
    if (!same) { orphans++; why[S.flags[p] & 7]++; }
  }
  // S2 largest single-colour region / S12 small clusters (4-connected, gun)
  const seen = new Uint8Array(N);
  let largest = 0, crumbs = 0;
  for (let p = 0; p < N; p++) {
    if (seen[p] || !isGun(p)) continue;
    const c = col(p), st = [p]; seen[p] = 1; let n = 0, exempt = false;
    while (st.length) {
      const q = st.pop(); n++;
      if (S.flags[q] & 7) exempt = true;
      const x = q % W, y = (q / W) | 0;
      for (const j of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, y > 0 ? q - W : -1, y < H - 1 ? q + W : -1]) if (j >= 0 && !seen[j] && isGun(j) && col(j) === c) { seen[j] = 1; st.push(j); }
    }
    largest = Math.max(largest, n);
    if (n <= 2 && !exempt) crumbs += n;
  }
  // S5 shadow-side outline coverage, S8 value range
  const L = [];
  for (let p = 0; p < N; p++) if (S.mat[p] >= 0) L.push(lum(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]));
  L.sort((a, b) => a - b);
  const pct = (q) => L[Math.min(L.length - 1, Math.floor(q * L.length))] ?? 0;
  // S11 run lengths along rows inside parts wider than 12 px; colours per part
  const runs = [], partCols = new Map();
  for (let y = 0; y < H; y++) {
    let run = 0;
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (isGun(p)) { const k = G.part[p]; if (!partCols.has(k)) partCols.set(k, new Set()); if (!(S.flags[p] & 3)) partCols.get(k).add(col(p)); }
      const cont = x > 0 && isGun(p) && isGun(p - 1) && G.part[p] === G.part[p - 1] && col(p) === col(p - 1);
      if (cont) run++; else { if (run) runs.push(run); run = isGun(p) ? 1 : 0; }
    }
    if (run) runs.push(run);
  }
  runs.sort((a, b) => a - b);
  const maxPartCols = Math.max(0, ...[...partCols.values()].map((s) => s.size));
  // S14 texel footprint
  let tex = 0, texN = 0;
  for (let p = 0; p < N; p++) {
    if (S.mat[p] < 0 || MATS[S.mat[p]].flat) continue;
    const fp = (o.texel * 2 ** S.lod[p]) / (G.depth[p] / G.cam.f);
    texN++; if (fp >= 0.7 && fp <= 1.4) tex++;
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {
    colors: colors.size, darks_present: [...DARK_SET].filter((c) => colors.has(c)).length,
    S2_largest: r3(largest / Math.max(1, gunN)), S3_density: r3(diff / Math.max(1, gunN)), S4_orphans: r3(orphans / Math.max(1, gunN)), S4_by_flag: why.join('/'),
    S8_span: Math.round(pct(0.95) - pct(0.05)), S11_median_run: runs[Math.floor(runs.length / 2)] ?? 0, S11_max_part_colors: maxPartCols,
    S12_crumbs: r3(crumbs / Math.max(1, gunN)), S14_texel: o.texel ? r3(tex / Math.max(1, texN)) : null, gun_px: gunN,
  };
}

// ---------- hold checks (G1-G4, G6, H1-H4) + hand sides / handedness (HS1-HS4) ----------
const D2R = Math.PI / 180;
const r2 = (v) => Math.round(v * 100) / 100;
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SEGN = { palm: 1, index1: 2, index2: 3, index3: 4, middle1: 5, middle2: 6, middle3: 7, ring1: 8, ring2: 9, ring3: 10, pinky1: 11, pinky2: 12, pinky3: 13, thumb1: 14, thumb2: 15, thumb3: 16, fore: 17, upper: 18 };
const SIDE_BIT = { R: 0, L: 128 }, PALM_BIT = 64;
const rule = (id, ok, measured, want, fix, level = 'fail') => ({ id, ok, measured, want, fix, level });
const eyeOf = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
const dirOf = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[4] * v[0] + M[5] * v[1] + M[6] * v[2], M[8] * v[0] + M[9] * v[1] + M[10] * v[2]];
const projE = (cam, e) => { const z = -e[2]; return [cam.cx + (cam.f * e[0]) / z, cam.cy - (cam.f * e[1]) / z]; };
const isHandOf = (G, p, side) => G.cls[p] === 2 && (G.seg[p] & 128) === SIDE_BIT[side];
const segOf = (G, p) => G.seg[p] & 63;

/** Visible side of each hand in a combined G-buffer: {R:{back, palm, px}} fractions of visible hand pixels. */
export function visibleSides(G) {
  const out = {};
  for (const side of ['R', 'L']) {
    let n = 0, palm = 0;
    for (let p = 0; p < G.W * G.H; p++) if (G.mat[p] >= 0 && isHandOf(G, p, side)) { n++; if (G.seg[p] & PALM_BIT) palm++; }
    if (n) out[side] = { back: r2(1 - palm / n), palm: r2(palm / n), px: n };
  }
  return out;
}

/**
 * Hand-side rules. hands: {R|L: {H (frame, gun space), grasp, graspDef, bones, eyeFrame}}, hd: hand
 * drawables (eye space, .side), eyeM: gun -> eye, G: combined G-buffer, col: gun collider (gun space).
 * HS1 wrong hand on the trigger grip, HS2 thumb on the wrong side (mirrored hand), HS3 palm facing
 * away from the held surface, HS4 rendered palm / back side does not match the hand's orientation.
 */
export function handSideRules(hands, hd, eyeM, G, col, opts = {}) {
  const rules = [], trig = opts.left_handed ? 'L' : 'R';
  for (const side of ['R', 'L']) {
    const h = hands[side]; if (!h) continue;
    const Gd = h.graspDef || {};
    const wantSide = Gd.index === 'trigger' ? trig : Gd.side && !opts.left_handed ? Gd.side : side;
    rules.push(rule(`HS1_hand_on_grip.${side}`, wantSide === side, `${side} hand on "${h.grasp}"`, `${wantSide} hand`, `put the ${wantSide === 'R' ? 'right' : 'left'} hand on "${h.grasp}" (grips.${wantSide}); the trigger hand holds the grip`));
    const d = hd.find((x) => x.cls === 2 && x.side === side);
    if (d) {
      const cen = (want) => { const c = [0, 0, 0]; let n = 0; for (let t = 0; t < d.seg.length; t++) { if (!want(d.seg[t] & 63)) continue; for (let k = 0; k < 3; k++) { const v = d.idx[t * 3 + k] * 3; c[0] += d.pos[v]; c[1] += d.pos[v + 1]; c[2] += d.pos[v + 2]; n++; } } return c.map((v) => v / Math.max(1, n)); };
      const th = cen((s) => s >= 14 && s <= 16), pk = cen((s) => s >= 11 && s <= 13);
      const sE = dirOf(eyeM, h.H.s), want = side === 'R' ? 1 : -1;
      const m = dot3([th[0] - pk[0], th[1] - pk[1], th[2] - pk[2]], sE) * want;
      rules.push(rule(`HS2_thumb_side.${side}`, m > 1, `thumb ${r2(m)} cm to the ${side} thumb side of the pinky`, '> 1 cm', `the ${side} hand is mirrored: build it with side "${side}" (thumb on ${side === 'R' ? '+s' : '-s'})`));
    }
    // HS3: palm-surface samples touch the held part, back-surface samples do not (more than the palm's)
    const F = (a, b, c) => [h.H.O[0] + a * h.H.s[0] + b * h.H.f[0] + c * h.H.n[0], h.H.O[1] + a * h.H.s[1] + b * h.H.f[1] + c * h.H.n[1], h.H.O[2] + a * h.H.s[2] + b * h.H.f[2] + c * h.H.n[2]];
    const th = (h.thickness ?? 3.2) / 2;
    let pt = 0, bt = 0;
    const cup = h.joints?.cup ?? CUP0;
    for (const a of [-2.75, 0, 2.75]) for (const b of [-3.25, 0, 3.25]) { const cc = cupC(b, cup); if (col.dist(F(a, b, th + cc), 0.8) <= 0.6) pt++; if (col.dist(F(a, b, -th + cc), 0.8) <= 0.6) bt++; }
    rules.push(rule(`HS3_palm_faces_grip.${side}`, pt >= 1 && pt > bt, `${pt} palm / ${bt} back samples on "${h.grasp}"`, 'palm samples touch, more than back samples', `the ${side} palm faces away from "${h.grasp}": roll the hand (grips.${side}.roll) or use the matching grasp`));
  }
  for (const side of ['R', 'L']) {
    const h = hands[side]; if (!h || !h.bones) continue;
    const pal = new Map();
    for (const b of h.bones) pal.set(b.seg, dirOf(h.eyeFrame, b.palmar));
    // the palm is cupped: its palmar direction tilts toward the wrist on the heel (b < 1 cm)
    const Mi = minv(h.eyeFrame), sc = h.scale ?? 1, cup = h.joints?.cup ?? CUP0;
    const palmDir = (p) => {
      const e = unproj3(G.cam, (p % G.W) + 0.5, ((p / G.W) | 0) + 0.5, G.depth[p]);
      const bu = (Mi[4] * e[0] + Mi[5] * e[1] + Mi[6] * e[2] + Mi[7]) / sc, dc = bu < 1 ? -2 * cup * (1 - bu) : 0;
      return dirOf(h.eyeFrame, [0, -dc, 1].map((v) => v / Math.hypot(1, dc)));
    };
    let n = 0, bad = 0;
    for (let p = 0; p < G.W * G.H; p++) {
      if (G.mat[p] < 0 || !isHandOf(G, p, side)) continue;
      const sg = segOf(G, p), pv = sg === 1 ? palmDir(p) : pal.get(sg); if (!pv) continue;
      const c = G.nrm[p * 3] * pv[0] + G.nrm[p * 3 + 1] * pv[1] + G.nrm[p * 3 + 2] * pv[2];
      if (Math.abs(c) < 0.6) continue;
      n++;
      if ((c > 0) !== !!(G.seg[p] & PALM_BIT)) bad++;
    }
    const f = n ? bad / n : 0;
    rules.push(rule(`HS4_side_matches.${side}`, f <= 0.1, `${Math.round(f * 100)}% of ${n} px show the wrong side`, '<= 10%', `palm / back materials of the ${side} hand do not follow its orientation (side mask or mirrored mesh)`));
  }
  return rules;
}

/** All hold checks for a hip still. st = holdStill() result, hands = solveHands() result. -> {rules, placement, visible} */
export function handChecks(st, hands, def) {
  const { Gc, Gg, Gh, cam, eyeM } = st, W = Gc.W, H = Gc.H, N = W * H, rules = [];
  const gripE = eyeOf(eyeM, [0, 0, 0]), mz = def.sockets.muzzle.at, muzE = eyeOf(eyeM, mz);
  const gp = projE(cam, gripE), mp = projE(cam, muzE);
  const bore = dirOf(eyeM, [0, 0, -1]), boreDeg = Math.acos(Math.max(-1, Math.min(1, -bore[2]))) / D2R;
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, cov = 0, centre = 0;
  for (let p = 0; p < N; p++) {
    if (Gc.mat[p] < 0) continue;
    cov++;
    const x = p % W, y = (p / W) | 0;
    if (Math.abs(x + 0.5 - W / 2) <= W * 0.1 && Math.abs(y + 0.5 - H / 2) <= H * 0.1) centre++;
    if (Gc.cls[p] === 1 || Gc.cls[p] === 2) continue; // extent = the gun's box: hands and arms run off-frame by design
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const extent = Math.max((x1 - x0 + 1) / W, (y1 - y0 + 1) / H), coverage = cov / N, centreF = centre / (0.04 * N);
  const placement = { grip_px: gp.map(Math.round), muzzle_px: mp.map(Math.round), extent: r2(extent), coverage: r2(coverage), bore_deg: Math.round(boreDeg) };
  const pistol = def.fp?.class === 'pistol', depthGap = gripE[2] - muzE[2];
  rules.push(rule('G1_bore_into_screen', boreDeg <= 25 && depthGap >= (pistol ? 8 : 15), `${Math.round(boreDeg)} deg, muzzle ${r2(depthGap)} cm deeper`, `<= 25 deg (fail > 35), >= ${pistol ? 8 : 15} cm`, 'raise place.toe_in / lower place.cant so the bore points into the screen', boreDeg <= 35 && depthGap >= (pistol ? 8 : 15) ? 'warn' : 'fail'));
  const br = projE(cam, eyeOf(eyeM, [0, mz[1], 0])), blen = Math.hypot(mp[0] - br[0], mp[1] - br[1]);
  rules.push(rule('G2_not_sideways', Math.abs(bore[0]) <= 0.45 && blen <= 0.45 * W, `bore.x ${r2(bore[0])}, barrel ${Math.round(blen)} px`, '|bore.x| <= 0.45, <= 0.45 W', 'the gun is drawn side-on; a first-person gun points away from the eye'));
  const cnt = { top: 0, bottom: 0, left: 0, right: 0, rear: 0, front: 0 }; let gn = 0;
  for (let p = 0; p < N; p++) {
    if (Gc.mat[p] < 0 || Gc.cls[p] < 3 || !Gc.rn) continue;
    gn++;
    const nx = Gc.rn[p * 3], ny = Gc.rn[p * 3 + 1], nz = Gc.rn[p * 3 + 2];
    if (ny > 0.7) cnt.top++; else if (ny < -0.7) cnt.bottom++; else if (nx > 0.7) cnt.right++; else if (nx < -0.7) cnt.left++; else if (nz > 0.7) cnt.rear++; else if (nz < -0.7) cnt.front++;
  }
  const fr = (k) => (gn ? cnt[k] / gn : 0), classes = Object.keys(cnt).filter((k) => fr(k) >= 0.04).length;
  rules.push(rule('G3_reads_3d', fr('top') >= 0.06 && fr('left') + fr('right') >= 0.15 && classes >= 3, `top ${Math.round(fr('top') * 100)}%, side ${Math.round((fr('left') + fr('right')) * 100)}%, ${classes} classes`, 'top >= 6%, side >= 15%, >= 3 classes >= 4%', 'reads as a flat card: raise place.cant / pitch so the top shows'));
  const gx = gp[0] / W, gy = gp[1] / H, left = !!def.fp.view3?.place?.left_handed, gxo = left ? 1 - gx : gx;
  const g4fail = gxo < 0.55 || gxo > 0.92 || gy < 0.62 || gy > 1.08 || extent < 0.30 || extent > 0.52 || coverage < 0.09 || coverage > 0.30 || centreF > 0.25;
  const g4warn = extent < 0.35 || extent > 0.45 || centreF > 0.02; // centre box: warn > 2% (a long barrel toed in reaches it), fail > 25%
  rules.push(rule('G4_placement', !g4fail && !g4warn, `grip ${r2(gx)},${r2(gy)}, extent ${r2(extent)}, coverage ${r2(coverage)}, centre ${r2(centreF)}`, 'grip x 0.55-0.92 y 0.62-1.08, extent 0.35-0.45, coverage 0.09-0.30, centre <= 0.02', 'adjust place.grip / place.depth', g4fail ? 'fail' : 'warn'));
  for (const side of ['R', 'L']) {
    if (!hands[side]) continue;
    const armAt = (x, y) => { const p = y * W + x; return Gc.mat[p] >= 0 && Gc.cls[p] === 1 && (Gc.seg[p] & 128) === SIDE_BIT[side]; };
    let edge = false;
    for (let x = 0; x < W && !edge; x++) edge = armAt(x, 0) || armAt(x, H - 1);
    for (let y = 0; y < H && !edge; y++) edge = armAt(0, y) || armAt(W - 1, y);
    const E = st.arms?.[side]?.E, ep = E && -E[2] > cam.near ? projE(cam, E) : null;
    const elbowIn = !!ep && ep[0] >= 0 && ep[0] < W && ep[1] >= 0 && ep[1] < H;
    rules.push(rule(`G6_arm_ends.${side}`, edge && !elbowIn, `${edge ? 'reaches an edge' : 'ends inside the frame'}${elbowIn ? `, elbow in frame at ${ep.map(Math.round)}` : ''}`, 'forearm touches a frame edge, elbow off-frame', 'move place.grip toward the frame edge or lower place.depth'));
  }
  for (const side of ['R', 'L']) {
    const h = hands[side]; if (!h) continue;
    const ex = h.graspDef?.expect || {}, front = new Map(), vis = new Map();
    // a hand pixel is "in front" when gun geometry lies behind it, or (a fingertip wrapping the far edge)
    // when a gun pixel within 3 px is not nearer than the hand there
    for (let p = 0; p < N; p++) {
      if (Gc.mat[p] < 0 || !isHandOf(Gc, p, side)) continue;
      let fr = Gg.mat[p] >= 0 && Gg.depth[p] > Gc.depth[p];
      if (!fr) {
        const x = p % W, y = (p / W) | 0;
        for (let dy = -3; dy <= 3 && !fr; dy++) for (let dx = -3; dx <= 3 && !fr; dx++) {
          const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const q = Y * W + X; if (Gg.mat[q] >= 0 && Gc.cls[q] >= 3 && Gg.depth[q] > Gc.depth[p] - 0.5) fr = true;
        }
      }
      const sg = segOf(Gc, p);
      vis.set(sg, (vis.get(sg) || 0) + 1);
      if (fr) front.set(sg, (front.get(sg) || 0) + 1);
    }
    let palmN = 0, palmHid = 0;
    // palm SURFACE (palm-side pixels of the palm segment) seen in the hands-only buffer, and how much of it the gun hides
    for (let p = 0; p < N; p++) { if (Gh.mat[p] < 0 || !isHandOf(Gh, p, side) || segOf(Gh, p) !== 1 || !(Gh.seg[p] & PALM_BIT)) continue; palmN++; if (Gc.mat[p] >= 0 && Gc.cls[p] >= 3) palmHid++; }
    // listed front segments must lie over (or wrap tight round) the gun; the frontAny fingertips wrap the
    // far edge, which from behind the grip puts them beside it: visible is enough for those
    const occ = palmN ? palmHid / palmN : 0, fr3 = (n) => (front.get(SEGN[n]) || 0) >= 3, vis3 = (n) => (vis.get(SEGN[n]) || 0) >= 3;
    const okFront = (ex.front || []).every(fr3), okAny = (!ex.frontAny || ex.frontAny[0].filter(fr3).length >= ex.frontAny[1]) && (!ex.visibleAny || ex.visibleAny[0].filter(vis3).length >= ex.visibleAny[1]);
    const po = ex.palm_occluded || [0, 1], okOcc = occ >= po[0] && occ <= po[1];
    const listed = [...(ex.front || []), ...(ex.frontAny ? ex.frontAny[0] : [])].filter(fr3).concat(ex.visibleAny ? ex.visibleAny[0].filter(vis3).map((n) => n + '(visible)') : []);
    rules.push(rule(`H1_layering.${side}`, okFront && okAny && okOcc, `palm occluded ${Math.round(occ * 100)}%, in front: ${listed.join(' ') || 'none'}`, `palm occluded ${po.map((v) => Math.round(v * 100)).join('-')}%${ex.front ? `, front ${ex.front.join(' ')}` : ''}${ex.frontAny ? `, ${ex.frontAny[1]} of ${ex.frontAny[0].join(' ')} over the gun` : ''}${ex.visibleAny ? `, ${ex.visibleAny[1]} of ${ex.visibleAny[0].join(' ')} visible` : ''}`, `palm must sit behind the grip with the fingers wrapping in front: adjust grips.${side}.off / roll`));
    const rp = h.report;
    rules.push(rule(`H2_no_penetration.${side}`, rp.penetration <= 0.35, `${rp.penetration} cm`, '<= 0.35 cm (fail > 0.6)', `move grips.${side}.off outward or set joints`, rp.penetration > 0.6 ? 'fail' : 'warn'));
    const fingerSegs = rp.contacts.filter((c) => !c.startsWith('thumb')).length, pinch = h.graspDef?.thumb === 'pinch';
    const okC = rp.palm_gap <= 0.6 && (pinch ? rp.contacts.some((c) => c.startsWith('thumb')) && fingerSegs >= 1 : fingerSegs >= 3);
    rules.push(rule(`H3_contact.${side}`, okC && !rp.air.length, `palm gap ${rp.palm_gap} cm, ${fingerSegs} finger segments${rp.air.length ? `, air ${rp.air.join(' ')}` : ''}`, 'palm gap <= 0.6, >= 3 finger segments, no finger in the air', `seat the ${side} hand: grips.${side}.off toward the gun`, okC ? 'warn' : 'fail'));
    const arm = st.arms?.[side];
    if (arm) {
      const bad = arm.flexion > 45 || arm.deviation > 25 || arm.reach > 0.97, warn = arm.flexion > 30 || arm.deviation > 18;
      rules.push(rule(`H4_joints.${side}`, !bad && !warn, `wrist flex ${Math.round(arm.flexion)}, dev ${Math.round(arm.deviation)}, reach ${r2(arm.reach)}`, 'flex <= 45 (warn 30), dev <= 25 (warn 18), reach <= 0.97', `roll / lean grips.${side} so the wrist is straighter`, bad ? 'fail' : 'warn'));
    }
  }
  rules.push(...handSideRules(hands, st.hd || [], eyeM, Gc, hands.col, { left_handed: left }));
  return { rules, placement, visible: visibleSides(Gc) };
}
