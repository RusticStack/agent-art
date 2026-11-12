// Hands on figures (O2): a hand pose library (open, relaxed, fist, point, trigger, grip by radius) applied to the
// generated finger joints of a figure hand, and hand locks for animate (a hand held on a point or a bone-attached
// point across keys while the body moves: the arm chain's IK target is fixed on every locked key).
import { normFigure, FIGURE_K } from './model/figure.js';
import { resolveSkeleton, poseState, solvePoseState, qConj, qRot } from './skeleton3d.js';
import { qMul, quatOfMat } from './modelrig.js';
import { isSmooth, skeletonLengths } from './model/style.js';
import { viewFrame, handInFrame } from './figurefp.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const qN = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
const qAxisAngle = (ax, rad) => { const a = nrm(ax), s = Math.sin(rad / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)]; };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const rotOnly3 = (M) => { const sx = Math.hypot(M[0], M[4], M[8]) || 1, sy = Math.hypot(M[1], M[5], M[9]) || 1, sz = Math.hypot(M[2], M[6], M[10]) || 1; return [M[0] / sx, M[1] / sy, M[2] / sz, 0, M[4] / sx, M[5] / sy, M[6] / sz, 0, M[8] / sx, M[9] / sy, M[10] / sz, 0]; };
/** Key bone offsets typed in metres -> internal units (only at is a length). */
const lockBonesK = (bones, k) => Object.fromEntries(Object.entries(bones).map(([n, o]) => [n, o && Array.isArray(o.at) ? { ...o, at: o.at.map((v) => Number(v) * k) } : o && typeof o.at === 'number' ? { ...o, at: o.at * k } : o]));

/** Curl per finger segment (degrees toward the palm): index / other fingers [base, middle, tip], thumb [base, tip]. */
export const HAND_SHAPES = {
  open: { index: [0, 0, 0], rest: [0, 0, 0], thumb: [0, 0] },
  relaxed: { index: [14, 20, 14], rest: [20, 26, 18], thumb: [12, 14] },
  fist: { index: [86, 100, 70], rest: [88, 100, 70], thumb: [40, 55] },
  point: { index: [0, 0, 0], rest: [88, 100, 70], thumb: [40, 55] },
  trigger: { index: [30, 42, 26], rest: [84, 96, 66], thumb: [34, 40] },
};

/**
 * Shape a figure hand: shape = a library name | {grip: r (metres, a bar radius)} | {index?, rest?, thumb?} degrees.
 * Rotations are set from the rest pose of each finger joint (the arm and wrist are left as they are).
 */
export function shapeHand(S, F, local, handId, shape, k) {
  const pc = F.pieces.get(handId);
  if (!pc || pc.kind !== 'hand') throw new Error(`hands: "${handId}" is not a figure hand (hands: ${[...F.pieces.values()].filter((p) => p.kind === 'hand').map((p) => p.id).join(', ') || 'none'})`);
  const h = handInFrame(pc.spec, F.frame);
  let deg = null, radius = null;
  if (typeof shape === 'string') { deg = HAND_SHAPES[shape]; if (!deg) throw new Error(`hands.${handId}: "${shape}" is not a hand shape (${Object.keys(HAND_SHAPES).join(', ')}, or {grip:<bar radius m>}, or {index:[a,b,c], rest:[..], thumb:[a,b]} degrees)`); }
  else if (shape && typeof shape === 'object' && shape.grip !== undefined) { radius = Number(shape.grip) * k; if (!(radius > 0)) throw new Error(`hands.${handId}.grip must be a bar radius > 0 (metres)`); }
  else if (shape && typeof shape === 'object') deg = { ...HAND_SHAPES.relaxed, ...shape };
  else throw new Error(`hands.${handId} must be a shape name or {grip:r}`);
  const flex = nrm(cross(h.f, h.p));
  const set = (fg, n, i, th, isThumb, pts) => {
    const bb = S.byName.get(n);
    if (!bb) return;
    const ax = isThumb ? nrm(cross(nrm(sub(pts[1], pts[0])), h.p)) : flex;
    const axL = qRot(qConj(bb.restQ || [0, 0, 0, 1]), ax);
    local.set(n, { ...local.get(n), q: qN(qMul(bb.q, qAxisAngle(axL, th))) });
  };
  for (const fg of [...h.fingers, h.thumb]) {
    const isThumb = fg === h.thumb;
    const pts = [...fg.joints.map((n) => S.byName.get(n)?.head ?? [0, 0, 0]), fg.tip.map((v) => v * k)];
    fg.joints.forEach((n, i) => {
      let th;
      if (radius !== null) {
        const R = radius + fg.rd * k, l = len(sub(pts[i + 1], pts[i]));
        th = 2 * Math.asin(Math.min(1, l / (2 * R)));
        if (i === 0) th = th / 2 + Math.asin(Math.min(1, (0.22 * h.L * k) / R)) * 0.6;
        th = Math.min(th, (110 * Math.PI) / 180) * (isThumb ? 0.55 : 1);
      } else {
        const row = isThumb ? deg.thumb : fg.name === 'index' ? deg.index : deg.rest;
        th = ((row[Math.min(i, row.length - 1)] ?? 0) * Math.PI) / 180;
      }
      set(fg, n, i, th, isThumb, pts);
    });
  }
  return { hand: handId, shape: radius !== null ? `grip r ${r4(radius / k)} m` : typeof shape === 'string' ? shape : 'custom' };
}

/**
 * animate lock:[{hand, at?:[x,y,z] | {bone, at}, t?:[t0, t1], chain?, rotate?}] -> the keys with the arm's IK target fixed on
 * every key inside t (all keys when t is left out). at defaults to where the wrist is on the first locked key.
 * rotate (default true, K3 C9): the wrist's world rotation on the first locked key is held too (ik goal q).
 */
export function withLocks(def, a) {
  const locks = Array.isArray(a.lock) ? a.lock : [a.lock];
  if (!Array.isArray(a.keys) || !a.keys.length) throw new Error('lock needs keys:[{t, pose|bones}, ..] (the motion the hand is held through)');
  const smooth = isSmooth(def), k = smooth ? FIGURE_K : 1;
  const S = resolveSkeleton(smooth ? skeletonLengths(def.skeleton, k) : def.skeleton);
  const F = def.blueprint?.figure ? normFigure(def.blueprint) : null;
  const keys = a.keys.map((x) => ({ ...x }));
  const report = [];
  for (const [i, L] of locks.entries()) {
    const where = `lock[${i}]`;
    if (!L || typeof L !== 'object') throw new Error(`${where} must be {hand:"<figure hand>"|wrist?:"<bone>", at?:[x,y,z] | {bone, at}, t?:[t0, t1], chain?}`);
    const wrist = L.wrist ?? (F && L.hand ? F.pieces.get(L.hand)?.spec?.joint : null);
    if (!wrist || !S.byName.has(wrist)) throw new Error(`${where}: hand "${L.hand}" is not a figure hand (or give wrist:"<bone>")`);
    const chain = L.chain ?? Object.keys(S.ik).find((c) => S.ik[c].bones[S.ik[c].bones.length - 1] === wrist);
    if (!chain || !S.ik[chain]) throw new Error(`${where}: no IK chain ends at ${wrist} (chains: ${Object.keys(S.ik).join(', ') || 'none'}); give chain`);
    const [t0, t1] = Array.isArray(L.t) ? L.t.map(Number) : [-Infinity, Infinity];
    const inside = keys.filter((x) => Number(x.t) >= t0 - 1e-9 && Number(x.t) <= t1 + 1e-9);
    if (!inside.length) throw new Error(`${where}: no key has t inside [${t0}, ${t1}]`);
    let target = L.at;
    const k0 = inside[0];
    const st = poseState(S, { ...(k0.pose !== undefined && k0.pose !== 'rest' ? { pose: k0.pose } : {}), ...(k0.bones ? { bones: smooth ? lockBonesK(k0.bones, k) : k0.bones } : {}) });
    const W0 = solvePoseState(S, st).world;
    if (target === undefined) { const W = W0.get(wrist); target = [W[3], W[7], W[11]].map((v) => r4(v / k)); }
    // K3 (C9): the wrist keeps its rotation from the first locked key too (world, or relative to target.bone)
    const rotate = L.rotate !== false;
    let q = null;
    if (rotate) {
      const wq = quatOfMat(rotOnly3(W0.get(wrist)));
      const tb = target && !Array.isArray(target) && typeof target === 'object' ? target.bone : null;
      if (tb && !S.byName.has(tb)) throw new Error(`${where}: at.bone "${tb}" is not a bone`);
      q = (tb ? qN(qMul(qConj(quatOfMat(rotOnly3(W0.get(tb)))), wq)) : qN(wq)).map((v) => Math.round(v * 1e6) / 1e6);
    }
    for (const x of inside) x.ik = { ...(x.ik || {}), [chain]: { target, weight: 1, ...(q ? { q } : {}) } };
    report.push({ hand: L.hand ?? wrist, chain, at: target, rotate, keys: inside.length });
  }
  return { args: { ...a, keys }, locks: report };
}
