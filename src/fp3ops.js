// fp3 ops: art_fp gun / hold (and the fp3 overloads of animate / critique). See plan-fp.md.
import { encodePNG } from './png.js';
import { checkName } from './util.js';
import { modelDefs } from './modelops.js';
import { buildRig } from './fpsweep.js';
import { posedWorld } from './modelrig.js';
import { ypr, mv } from './fp.js';
import { FONT } from './fonts.js';
import { cam3, proj3, rasterG, drawableOfNodes, m34 } from './fp3raster.js';
import { stylize, autoTexel } from './fp3style.js';
import { handChecks } from './fp3check.js';
import { placeHip } from './fp3anim.js';
import { gunDef3, patchBlocks, realism3, archetypeBlocks, normBlocks } from './fp3gun.js';
import { gunCollider, solveGraspSafe, solveArm3, handMesh, armMesh, armsLook, xform, frameM, mFrame, mmul, GRASP3, handPose, frameMap, CUP0 } from './fp3hand.js';

const r1 = (v) => Math.round(v * 10) / 10;

// ---------- small image helpers ----------
export const img3 = (w, h, bg) => { const d = new Uint8ClampedArray(w * h * 4); if (bg) for (let i = 0; i < w * h; i++) d.set(bg, i * 4); return { width: w, height: h, data: d }; };
export function blit3(dst, src, X, Y, k = 1) {
  for (let y = 0; y < src.height * k; y++) for (let x = 0; x < src.width * k; x++) {
    const s = (((y / k) | 0) * src.width + ((x / k) | 0)) * 4, X2 = X + x, Y2 = Y + y;
    if (X2 < 0 || Y2 < 0 || X2 >= dst.width || Y2 >= dst.height || src.data[s + 3] < 128) continue;
    dst.data[(Y2 * dst.width + X2) * 4] = src.data[s]; dst.data[(Y2 * dst.width + X2) * 4 + 1] = src.data[s + 1]; dst.data[(Y2 * dst.width + X2) * 4 + 2] = src.data[s + 2]; dst.data[(Y2 * dst.width + X2) * 4 + 3] = 255;
  }
}
export function text3(dst, s, X, Y, col = [230, 230, 230, 255], k = 1) {
  let cx = X;
  for (const ch of String(s).toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    g.forEach((row, ry) => { for (let rx = 0; rx < row.length; rx++) if (row[rx] === '1') for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const x = cx + rx * k + a, y = Y + ry * k + b; if (x >= 0 && y >= 0 && x < dst.width && y < dst.height) dst.data.set(col, (y * dst.width + x) * 4); } });
    cx += (g[0].length + 1) * k;
  }
}
export function plot3(dst, x, y, col) { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < dst.width && y < dst.height) dst.data.set(col, (y * dst.width + x) * 4); }
export function cross3(dst, x, y, col, r = 2) { for (let i = -r; i <= r; i++) { plot3(dst, x + i, y, col); plot3(dst, x, y + i, col); } }
export const asImg = (W, H, rgba) => ({ width: W, height: H, data: rgba });

// ---------- gun lookup ----------
export function fp3Def(engine, name) {
  const def = modelDefs(engine).get(name);
  return def && def.fp?.v3 ? def : null;
}
const RIGS = new Map();
/** Build (cached by def JSON) the rig of an fp3 gun. */
export function rig3(engine, def) {
  const key = JSON.stringify(def.parts) + JSON.stringify(def.sockets) + JSON.stringify(def.poses);
  const hit = RIGS.get(def.name);
  if (hit && hit.key === key) return hit.rig;
  const rig = buildRig(engine, def);
  RIGS.set(def.name, { key, rig });
  return rig;
}

/** Fit an object of bbox (gun space) into a camera: P that centres it at depth D. */
function centred(R, bbox, D) { const c = [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2], t = mv(R, c); return [-t[0], -t[1], -D - t[2]]; }
function bboxOf(layout) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const l of layout) { if (l.virtual) continue; b[0] = Math.min(b[0], l.x[0]); b[3] = Math.max(b[3], l.x[1]); b[1] = Math.min(b[1], l.u[0]); b[4] = Math.max(b[4], l.u[1]); b[2] = Math.min(b[2], -l.f[1]); b[5] = Math.max(b[5], -l.f[0]); }
  return b;
}

/** Render a gun alone at (R, P) with fov, stylised. */
export function gunStill(rig, R, P, size, fov, style = {}) {
  const [W, H] = size, cam = cam3(W, H, fov);
  const G = rasterG(drawableOfNodes(rig.info, m34(R, P), style.pose, { hide: style.hide }), cam, { ss: style.ss ?? 2 });
  const S = stylize(G, { texel: style.texel ?? autoTexel(-P[2], cam.f), wear: style.wear, light: style.light });
  return { G, S, cam };
}

/** The gun preview sheet: side elevation (ruler + sockets), top elevation, 3/4 rear fp at the hip, 3/4 front. */
export function gunPreview(engine, g, rig, guide) {
  const W = 384, H = 216, def = g.def, wear = def.fp.v3.wear || undefined, bb = bboxOf(g.layout);
  const L = Math.max(bb[5] - bb[2], 10), out = img3(W * 2 + 6, H * 2 + 6, [24, 26, 32, 255]);
  const bg = [43, 47, 56, 255];
  for (let i = 0; i < 4; i++) { const X = (i % 2) * (W + 6), Y = Math.floor(i / 2) * (H + 6); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.data.set(bg, ((Y + y) * out.width + X + x) * 4); }
  const ortho = (R, span) => { const fov = 4, t = Math.tan((fov / 2) * Math.PI / 180), D = span / (2 * t * (W / H)); return { fov, D, P: centred(R, bb, D) }; };
  // side: we look at the left side, muzzle to the left
  const Rs = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]];
  const side = ortho(Rs, L * 1.12), s1 = gunStill(rig, Rs, side.P, [W, H], side.fov, { wear, texel: 0.2 });
  if (guide) ghost(out, guide, s1, side, bb, Rs);
  blit3(out, asImg(W, H, s1.S.rgba), 0, 0);
  const pxcm = s1.cam.f / side.D;
  for (let cm = 0; cm <= L; cm += 5) { const x = Math.round(W / 2 - (L / 2) * pxcm + cm * pxcm); for (let k = 0; k < (cm % 10 ? 3 : 6); k++) plot3(out, x, H - 2 - k, [200, 200, 120, 255]); }
  text3(out, `SIDE ${r1(L)} CM (TICK 5)`, 4, 4);
  const { sockets } = posedWorld(rig.info, new Map(), { pre: m34(Rs, side.P), mesh: false });
  const COL = { muzzle: [255, 80, 60, 255], eject: [255, 200, 40, 255], grip: [80, 255, 120, 255], support: [80, 200, 255, 255], pump: [80, 200, 255, 255], trigger: [255, 120, 255, 255], sight: [255, 255, 255, 255], front_sight: [255, 255, 255, 255], mag_well: [255, 160, 60, 255] };
  for (const [k, s] of sockets) { const n = k.replace(/^socket_/, ''); if (!COL[n]) continue; const p = proj3(s1.cam, s.pos); cross3(out, p[0], p[1], COL[n]); }
  // top
  const Rt = [[0, 0, 1], [1, 0, 0], [0, 1, 0]], top = ortho(Rt, L * 1.12), s2 = gunStill(rig, Rt, top.P, [W, H], top.fov, { wear, texel: 0.2 });
  blit3(out, asImg(W, H, s2.S.rgba), W + 6, 0); text3(out, 'TOP', W + 10, 4);
  // 3/4 rear at the hip (game camera)
  const hip = placeHip((M) => drawableOfNodes(rig.info, M, undefined, { hide: def.fp.sweep_hide }), [W, H], def.fp.view3?.place || {}, { muzzle: def.sockets.muzzle.at });
  const s3 = gunStill(rig, hip.R, hip.P, [W, H], hip.fov, { wear });
  blit3(out, asImg(W, H, s3.S.rgba), 0, H + 6); text3(out, 'HIP (FP CAMERA)', 4, H + 10);
  // 3/4 front
  const Rf = ypr(150, -12, -8), Df = L * 0.95 + 8, s4 = gunStill(rig, Rf, centred(Rf, bb, Df), [W, H], 40, { wear });
  blit3(out, asImg(W, H, s4.S.rgba), W + 6, H + 6); text3(out, '3/4 FRONT', W + 10, H + 10);
  return { image: out, hip, still: s3 };
}
function ghost(out, guide, s1, side, bb, Rs) {
  // the guide canvas (side view, muzzle left) stretched over the gun's side bbox, drawn dim behind
  const W = 384, H = 216, pxcm = s1.cam.f / side.D, L = bb[5] - bb[2], h = bb[4] - bb[1];
  const x0 = W / 2 - (L / 2) * pxcm, y0 = H / 2 - (h / 2) * pxcm, gw = L * pxcm, gh = h * pxcm;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const u = Math.floor((x / gw) * guide.width), v = Math.floor((y / gh) * guide.height), s = (v * guide.width + u) * 4;
    if (guide.data[s + 3] < 128) continue;
    plot3(out, x0 + x, y0 + y, [guide.data[s] * 0.35 + 30, guide.data[s + 1] * 0.35 + 32, guide.data[s + 2] * 0.35 + 38, 255]);
  }
}

/** Count layout details that project to >= 3 px in the hip still (R14). */
function details3px(g, hip) {
  const cam = hip.cam; let n = 0;
  for (const l of g.layout) {
    if (!['detail', 'port', 'trigger', 'sights'].includes(l.kind) && !(l.kind === 'receiver' && l.pins)) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const f of l.f) for (const u of l.u) for (const x of l.x) { const p = proj3(cam, mv(hip.R, [x, u, -f]).map((v, i) => v + hip.P[i])); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    if (Math.max(x1 - x0, y1 - y0) >= 3) n++;
  }
  return n;
}

export const FP3_OPS = {
  /** art_fp gun: create (blocks | archetype) or patch (set / add / remove) an original 3D gun. */
  fp_gun(a, source) {
    const name = checkName(a.name, 'gun name');
    const old = modelDefs(this).get(name);
    if (old && !old.fp?.v3 && (a.blocks || a.archetype)) throw new Error(`model "${name}" exists and is not an fp3 gun: pick another name`);
    let blocks, cls = a.class, wear = a.wear, decals = a.decals, archetype = a.archetype, seed = a.seed;
    if (a.blocks || a.archetype) {
      if (a.archetype) { const A = archetypeBlocks(a.archetype, seed ?? 1); blocks = A.blocks; cls = cls ?? A.class; }
      if (a.blocks) blocks = normBlocks(a.blocks);
      if (a.set || a.add || a.remove) blocks = patchBlocks(blocks, a);
    } else {
      if (!old?.fp?.v3) throw new Error(`no fp3 gun "${name}": create it with art_fp gun {name, class, blocks:[...]} or {archetype:"pipe_pump"} (see art_help {topic:"fp", section:"blocks"})`);
      const v = old.fp.v3;
      blocks = patchBlocks(v.blocks, a);
      cls = cls ?? old.fp.class; wear = wear === undefined ? v.wear : wear; decals = decals === undefined ? v.decals : decals;
      archetype = archetype ?? v.archetype; seed = seed ?? v.seed;
    }
    const view3 = old?.fp?.view3 ? { ...old.fp.view3 } : null;
    if (view3) delete view3.solved;
    const g = gunDef3({ name, class: cls ?? 'rifle', blocks, wear, decals, archetype, seed, view3 });
    this.run('model_create', { ...g.def, overwrite: true }, source);
    const rig = rig3(this, g.def);
    let guide = null;
    if (a.guide) { const d = this.get(a.guide); guide = { width: d.width, height: d.height, data: d.composite() }; }
    const pv = a.preview === false ? null : gunPreview(this, g, rig, guide);
    const real = realism3(g, rig, pv ? { details3px: details3px(g, pv.hip) } : {});
    const failing = real.rules.filter((r) => !r.ok).map((r) => ({ id: r.id, ...(r.level === 'warn' ? { warn: true } : {}), measured: r.measured, fix: r.fix }));
    const S = g.def.sockets;
    return {
      gun: name, class: g.def.fp.class, model: name, parts: g.def.parts.length,
      ...(archetype && a.archetype ? { blocks } : {}),
      sockets: Object.keys(S), moving: g.def.fp.v3.moving, dims: g.def.fp.v3.dims,
      realism: { pass: real.pass, passed: real.passed, ...(failing.length ? { rules: failing } : {}) },
      ...(g.thickened.length ? { thickened: g.thickened.slice(0, 6) } : {}), ...(g.added.length ? { added: g.added } : {}), ...(g.auto.length ? { auto_sockets: g.auto } : {}),
      ...(pv ? { image: encodePNG(pv.image.width, pv.image.height, pv.image.data) } : {}),
      next: real.pass ? `art_fp hold {name:"${name}"} puts the hands on it (or art_fp animate {name:"${name}"})` : `fix the listed rules with art_fp gun {name:"${name}", set:{<block id>:{...}}} (see art_help {topic:"fp", section:"realism"})`,
    };
  },
};

// ---------- hold: hands on the gun ----------
/** Default grips: R = trigger hand on `grip`; L = pump / support / pistol cup. */
export function defaultGrips(def) {
  const S = def.sockets || {}, cls = def.fp?.class;
  const L = S.pump ? { at: 'pump', grasp: 'pump' } : cls === 'pistol' ? { at: 'grip', grasp: 'support_pistol' } : { at: S.support ? 'support' : 'grip', grasp: 'support' };
  return { R: { at: 'grip', grasp: 'grip' }, L };
}
/** Solve both hands for a rig at a pose (gun space). grips: {R, L} merged over the defaults. */
export function solveHands(rig, def, grips, arms, pose = new Map(), trigger = 'indexed') {
  const g = { ...defaultGrips(def) };
  for (const k of ['R', 'L']) if (grips?.[k] === null) g[k] = null; else if (grips?.[k]) g[k] = { ...g[k], ...grips[k] };
  const col = gunCollider(rig.info, pose), { sockets } = posedWorld(rig.info, pose, { mesh: false });
  const sk = (n) => { const s = sockets.get('socket_' + n); if (!s) throw new Error(`grips: no socket "${n}" (sockets: ${[...sockets.keys()].map((k) => k.slice(7)).join(', ')})`); return s.pos; };
  if (sockets.has('socket_trigger')) col.trigger = sockets.get('socket_trigger').pos;
  const out = {}, scale = arms?.scale ?? 1, gloved = (arms?.glove ?? 'fingerless_leather') !== 'none';
  for (const side of ['R', 'L']) {
    const gr = g[side];
    if (!gr) continue;
    if (!GRASP3[gr.grasp || 'grip']) throw new Error(`grips.${side}.grasp: unknown "${gr.grasp}" (grasps: ${Object.keys(GRASP3).join(', ')})`);
    // the trigger grasp seats on the grip block's middle (grip_mid), not on the gun origin above it
    const at = (gr.at || 'grip') === 'grip' && (gr.grasp || 'grip') === 'grip' && sockets.has('socket_grip_mid') ? 'grip_mid' : gr.at || 'grip';
    const r = solveGraspSafe(col, sk(at), { ...gr, gloved }, side, scale);
    if (r.trigger_on && (gr.trigger ?? trigger) === 'on') r.joints = { ...r.joints, index: r.trigger_on };
    out[side] = { ...r, side, at: gr.at || 'grip', grip: gr, graspDef: GRASP3[gr.grasp || 'grip'] };
  }
  out.col = col;
  return out;
}

/** Drawables of the hands (cls 2) + arms (cls 1) for a gun -> eye matrix. */
/** cam (optional): the solver then keeps elbows off-frame when the wrist allows it (G6). */
export function handDrawables(hands, eyeM, look, cam = null) {
  const out = [], arms = {};
  for (const side of ['R', 'L']) {
    const h = hands[side];
    if (!h) continue;
    const M = mmul(eyeM, frameM(h.H)), He = mFrame(M);
    h.eyeFrame = M; h.scale = look.scale; h.bones = handPose(h.joints, side, look.scale);
    out.push({ ...xform(handMesh(h.joints, look, side), M), cls: 2, side });
    const off = cam && ((E) => { const z = -E[2]; if (z <= cam.near) return true; const x = cam.cx + (cam.f * E[0]) / z, y = cam.cy - (cam.f * E[1]) / z; return x < 0 || x >= cam.W || y < 0 || y >= cam.H; });
    const arm = solveArm3(He, side, look.scale, look.clavicle?.[side], h.joints.cup ?? CUP0, off);
    arms[side] = arm;
    out.push({ ...armMesh(arm, He, look, side), cls: 1, side });
  }
  return { list: out, arms };
}

/** The hip still with hands: combined, gun-only and hands-only G-buffers; the combined frame stylised. */
export function holdStill(rig, def, hands, look, size, place, style = {}) {
  const [W, H] = size, hide = def.fp.sweep_hide;
  const pl = placeHip((M) => drawableOfNodes(rig.info, M, undefined, { hide }), size, place || {}, { muzzle: def.sockets.muzzle.at });
  const eyeM = m34(pl.R, pl.P), cam = cam3(W, H, pl.fov);
  const gunD = drawableOfNodes(rig.info, eyeM, style.pose, { hide });
  const hd = handDrawables(hands, eyeM, look, cam);
  const ss = style.ss ?? 2;
  const Gc = rasterG([...gunD, ...hd.list], cam, { ss }), Gg = rasterG(gunD, cam, { ss }), Gh = rasterG(hd.list, cam, { ss });
  const texel = style.texel ?? autoTexel(pl.depth, cam.f);
  const S = stylize(Gc, { texel, wear: def.fp.v3.wear || undefined, light: style.light });
  return { pl, eyeM, cam, Gc, Gg, Gh, S, arms: hd.arms, texel, hands, hd: hd.list, gunD };
}

const DBG = { contact: [60, 230, 90, 255], pen: [255, 60, 60, 255], joint: [255, 220, 60, 255], cross: [255, 255, 255, 255], bore: [255, 120, 60, 255], box: [120, 200, 255, 255], socket: [200, 120, 255, 255] };
/** Debug overlay: crosshair, bore line to its vanishing point, sockets, joints, contacts / penetrations, extent box. */
export function debugOverlay(img, st, rig, hands, k) {
  const { cam, eyeM } = st;
  const E = (p) => [eyeM[0] * p[0] + eyeM[1] * p[1] + eyeM[2] * p[2] + eyeM[3], eyeM[4] * p[0] + eyeM[5] * p[1] + eyeM[6] * p[2] + eyeM[7], eyeM[8] * p[0] + eyeM[9] * p[1] + eyeM[10] * p[2] + eyeM[11]];
  const P = (p) => proj3(cam, E(p)).map((v) => v * k);
  cross3(img, cam.cx * k, cam.cy * k, DBG.cross, 4);
  const { sockets } = posedWorld(rig.info, new Map(), { mesh: false });
  const mz = sockets.get('socket_muzzle')?.pos;
  if (mz) {
    const a = P([0, mz[1], 0]), d = [-eyeM[2], -eyeM[6], -eyeM[10]];
    if (d[2] < -1e-3) { const vp = [(cam.cx + (cam.f * d[0]) / -d[2]) * k, (cam.cy - (cam.f * d[1]) / -d[2]) * k]; for (let t = 0; t <= 1; t += 0.003) plot3(img, a[0] + (vp[0] - a[0]) * t, a[1] + (vp[1] - a[1]) * t, DBG.bore); }
  }
  for (const s of sockets.values()) { const p = P(s.pos); cross3(img, p[0], p[1], DBG.socket, 2); }
  for (const side of ['R', 'L']) {
    const h = hands[side]; if (!h) continue;
    const F = frameMap(h.H);
    for (const b of handPose(h.joints, side, 1)) {
      const q = F(b.p1), p = P(q), d = hands.col.dist(q, b.r1 + 1.2);
      if (d < b.r1 - 0.1) cross3(img, p[0], p[1], DBG.pen, 2); else if (d <= b.r1 + 0.15) cross3(img, p[0], p[1], DBG.contact, 2); else { plot3(img, p[0], p[1], DBG.joint); plot3(img, p[0] + 1, p[1], DBG.joint); }
    }
  }
  const G = st.Gc; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let p = 0; p < G.W * G.H; p++) { if (G.mat[p] < 0 || G.cls[p] === 1) continue; const x = p % G.W, y = (p / G.W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let x = x0; x <= x1; x++) { plot3(img, x * k, y0 * k, DBG.box); plot3(img, x * k, y1 * k + k - 1, DBG.box); }
  for (let y = y0; y <= y1; y++) { plot3(img, x0 * k, y * k, DBG.box); plot3(img, x1 * k + k - 1, y * k, DBG.box); }
}

/** Solve + render the hip hold of an fp3 gun from its stored view3 (+ overrides). */
export function holdScene(engine, def, view3, size = [384, 216]) {
  const rig = rig3(engine, def), look = armsLook(view3.arms || {});
  const hands = solveHands(rig, def, view3.grips, view3.arms);
  const st = holdStill(rig, def, hands, look, size, view3.place);
  return { rig, look, hands, st, checks: handChecks(st, hands, def) };
}

FP3_OPS.fp_hold = function (a, source) {
  const name = checkName(a.name, 'gun name');
  const def = fp3Def(this, name);
  if (!def) throw new Error(`no fp3 gun "${name}": create it with art_fp gun {name, class, blocks:[...]} or {archetype:"pipe_pump"}`);
  const pose = a.pose ?? 'hip';
  if (pose !== 'hip') throw new Error(`hold pose "${pose}": only "hip" so far`);
  const v0 = def.fp.view3 || {};
  const merge = (o, n) => (n === undefined ? o : n === null ? undefined : { ...(o || {}), ...n });
  const view3 = { arms: merge(v0.arms, a.arms), grips: merge(v0.grips, a.grips), place: merge(v0.place, a.place) };
  for (const k of Object.keys(view3)) if (view3[k] === undefined) delete view3[k];
  const size = a.size || [384, 216];
  const { rig, hands, st, checks } = holdScene(this, def, view3, size);
  view3.solved = { hip: { depth: r1(st.pl.depth), toe_in: st.pl.toe_in, pitch: st.pl.pitch } };
  for (const s of ['R', 'L']) if (hands[s]) view3.solved[s] = { node: hands[s].node, at: hands[s].at, grasp: hands[s].grasp, palm: frameM(hands[s].H).map((v) => +v.toFixed(3)), joints: hands[s].joints };
  this.run('model_update', { name, fp: { ...def.fp, view3 } }, source);
  const k = 2, out = img3(size[0] * k, size[1] * k, [43, 47, 56, 255]);
  blit3(out, asImg(size[0], size[1], st.S.rgba), 0, 0, k);
  if (a.debug) debugOverlay(out, st, rig, hands, k);
  const gr = {};
  for (const s of ['R', 'L']) {
    const h = hands[s]; if (!h) continue;
    const rp = h.report, arm = st.arms[s];
    gr[s] = { grasp: h.grasp, contacts: rp.contacts.length, ...(rp.air.length ? { air: rp.air } : {}), ...(rp.blocked?.length ? { blocked: rp.blocked } : {}), palm_gap: rp.palm_gap, penetration: rp.penetration, wrist: [Math.round(arm.flexion), Math.round(arm.deviation)], visible: checks.visible[s], ...(rp.trigger !== undefined ? { trigger: rp.trigger } : {}), ...(rp.retry ? { retry: rp.retry } : {}) };
  }
  const failing = checks.rules.filter((r) => !r.ok);
  return {
    gun: name, pose, grips: gr, placement: checks.placement,
    checks: failing.map((r) => ({ id: r.id, ...(r.level === 'warn' ? { warn: true } : {}), measured: r.measured, fix: r.fix })),
    image: encodePNG(out.width, out.height, out.data),
    next: failing.some((r) => r.level !== 'warn') ? `fix with art_fp hold {name:"${name}", grips:{R:{off:[fwd,up,right], roll, lean}}} or place:{...}` : `art_fp animate {name:"${name}"}`,
  };
};

/** Overload animate / critique: an fp3 gun name runs the fp3 op, anything else the original. */
export function wrapFp3(OPS) {
  const orig = { animate: OPS.fp_animate, critique: OPS.fp_critique };
  OPS.fp_animate = function (a, source) { if (a && OPS.fp3_animate && fp3Def(this, a.name)) return OPS.fp3_animate.call(this, a, source); return orig.animate.call(this, a, source); };
  OPS.fp_critique = function (a, source) { if (a && OPS.fp3_critique && fp3Def(this, a.name)) return OPS.fp3_critique.call(this, a, source); return orig.critique.call(this, a, source); };
}
