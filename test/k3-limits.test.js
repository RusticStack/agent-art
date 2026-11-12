// K3: the last open tool limits, on neutral made-up shapes (figures, layered parts, places, replies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs, texResolver } from '../src/modelops.js';
import { buildModel } from '../src/model3d.js';
/** Edges used by one triangle only (welded at 1/1000 unit). */
export function openEdges(mesh) {
  const key = (g, v) => [0, 1, 2].map((k) => Math.round(g.pos[v * 3 + k] * 1000)).join(',');
  const E = new Map();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const t = [0, 1, 2].map((q) => key(g, g.idx[i + q]));
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], k = a < b ? `${a}|${b}` : `${b}|${a}`; E.set(k, (E.get(k) || 0) + 1); }
  }
  return [...E.values()].filter((n) => n === 1).length;
}
import { puppet } from './fixtures/figure-puppet.js';
import { resolveSkeleton, skelClipKeys, sampleSkelClip, solvePoseState } from '../src/skeleton3d.js';
import { skeletonLengths, skelClipLengths, UNITS_PER_METRE } from '../src/model/style.js';
import { quatOfMat } from '../src/modelrig.js';

const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'k3-'));
const engine = () => new Engine({ home: tmp() });
const K = UNITS_PER_METRE;
const rotOnly = (M) => { const s = [0, 1, 2].map((c) => Math.hypot(M[c], M[4 + c], M[8 + c]) || 1); return [M[0] / s[0], M[1] / s[1], M[2] / s[2], 0, M[4] / s[0], M[5] / s[1], M[6] / s[2], 0, M[8] / s[0], M[9] / s[1], M[10] / s[2], 0]; };
/** Angle in degrees between two rotations. */
const qAngle = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180) / Math.PI;

/** Wrist world rotation + position at time t of a stored clip. */
function wristAt(def, clip, bone, t) {
  const sk = skeletonLengths(def.skeleton, K);
  const S = resolveSkeleton(sk);
  const ck = skelClipKeys(S, skelClipLengths(def.skeleton.clips[clip], K));
  const W = solvePoseState(S, sampleSkelClip(S, ck, t)).world.get(bone);
  return { q: quatOfMat(rotOnly(W)), p: [W[3], W[7], W[11]].map((v) => v / K) };
}

test('K3 A (C9): a hand lock holds the wrist rotation as well as its position while the body turns and drops', () => {
  const e = engine();
  e.run('model_blueprint', { name: 'pup', blueprint: puppet(), sheet: false });
  e.run('model_figure', { name: 'pup' });
  e.run('model_pose', { name: 'pup', pose: 'turn', bones: { pelvis: { at: [0, -0.15, 0], rot: [0, 25, 10] } } });
  const keys = [{ t: 0, pose: 'rest' }, { t: 1, pose: 'turn' }];
  const an = e.run('model_animate', { name: 'pup', clip: 'hold', keys, lock: [{ hand: 'hand_r' }] });
  assert.equal(an.locks[0].rotate, true);
  const def = modelDefs(e).get('pup');
  const w = def.skeleton.clips.hold.keys[1].ik.arm_r;
  assert.equal(w.q.length, 4);
  const a = wristAt(def, 'hold', 'wrist_r', 0), b = wristAt(def, 'hold', 'wrist_r', 1), mid = wristAt(def, 'hold', 'wrist_r', 0.5);
  assert.ok(qAngle(a.q, b.q) < 0.5, `held rotation drifts ${qAngle(a.q, b.q)} deg`);
  assert.ok(qAngle(a.q, mid.q) < 0.5, 'held between keys too');
  assert.ok(Math.hypot(...a.p.map((v, i) => v - b.p[i])) < 0.01, 'position still held');
  // rotate:false keeps the old behaviour: the wrist turns with the arm
  e.run('model_animate', { name: 'pup', clip: 'free', keys, lock: [{ hand: 'hand_r', rotate: false }] });
  const d2 = modelDefs(e).get('pup');
  assert.equal(d2.skeleton.clips.free.keys[1].ik.arm_r.q, undefined);
  const f0 = wristAt(d2, 'free', 'wrist_r', 0), f1 = wristAt(d2, 'free', 'wrist_r', 1);
  assert.ok(qAngle(f0.q, f1.q) > 5, `free wrist turns (${qAngle(f0.q, f1.q)} deg)`);
  // a bad q on a key says the fix
  assert.throws(() => e.run('model_animate', { name: 'pup', clip: 'bad', keys: [{ t: 0, ik: { arm_r: { target: [0.3, 1, 0], q: [0, 0, 1] } } }] }), /q must be a rotation quaternion/);
});

const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

test('K3 A (C8): a back view: paths drawn from behind land on the back, joint markers back:[u,y], the sheet has a back panel', async () => {
  const { normBlueprint } = await import('../src/model/blueprint.js');
  // plain blueprint: a back path is folded into the front view (x mirrored, depth flipped)
  const N = normBlueprint({ units: 'm', views: { front: { paths: [{ id: 'slab', pts: box(-0.2, 0, 0.2, 0.3), depth: [-0.05, 0.05] }] }, back: { paths: [{ id: 'patch', pts: box(0.05, 0.1, 0.15, 0.2), depth: [0.05, 0.07] }] } } });
  const f = N.views.front.find((p) => p.id === 'patch');
  assert.deepEqual(f.depth, [-0.07, -0.05]);
  const xs = f.pts.map((p) => p[0]);
  assert.ok(Math.max(...xs) <= -0.05 + 1e-9 && Math.min(...xs) >= -0.15 - 1e-9, 'x mirrored');
  assert.equal(N.back.length, 1);
  assert.throws(() => normBlueprint({ units: 'm', views: { front: { paths: [{ id: 'a', pts: box(0, 0, 1, 1), depth: 0.1 }] }, back: { paths: [{ id: 'a', pts: box(0, 0, 1, 1), depth: 0.1 }] } } }), /give it its own id/);
  // figure: a plate drawn on the back of the torso, on the figure's right side (u > 0 seen from behind = -x)
  const e = engine();
  const bp = puppet();
  bp.views.back = { paths: [{ id: 'back_plate', on: 'torso', pts: box(0.03, 1.05, 0.13, 1.25), t: 0.012 }] };
  bp.figure.joints.hip_l = { parent: 'pelvis', back: [-0.09, 0.9], side: [0, 0.9] };
  const r = e.run('model_blueprint', { name: 'bk', blueprint: bp });
  assert.ok(r.sheet.some((s) => s.view === 'back'), JSON.stringify(r.sheet));
  assert.ok(r.sheet.some((s) => s.view === 'front'));
  const out = e.run('model_figure', { name: 'bk', skin: false });
  assert.ok(out.parts > 0);
  const def = modelDefs(e).get('bk');
  assert.equal(def.skeleton.bones.hip_l.head[0], 0.09, 'back marker read as front x');
  const one = buildModel({ ...def, skeleton: undefined, skin: undefined, parts: [def.parts.find((p) => p.id === 'fig:back_plate')] }, { tex: texResolver(e), getModel: (n) => modelDefs(e).get(n) }).mesh;
  const b = one.bounds();
  assert.ok(b.max[2] < 0, `plate on the back (z ${b.min[2] / K}..${b.max[2] / K})`);
  assert.ok(b.max[0] < 0, `plate on the right side (x ${b.min[0] / K}..${b.max[0] / K})`);
  assert.equal(openEdges(one), 0);
});

test('K3 A (C8): facial expressions on a carved face are skin shapes around the mouth and eyes', async () => {
  const { faceShapes, EXPRESSIONS } = await import('../src/figureface.js');
  const { normFigure } = await import('../src/model/figure.js');
  const bp = puppet({ eyes: [{ id: 'eye_l', bone: 'head', at: [0.035, 1.58, 0.085], r: 0.012 }], expressions: true });
  bp.views.front.paths.push({ id: 'mouth', on: 'head', carve: true, op: 'groove', open: true, pts: [[-0.03, 1.5], [0, 1.496], [0.03, 1.5]], depth: [0, 0.3], w: 0.006, sink: 0.004 });
  const F = normFigure(bp);
  const fx = faceShapes(bp, F);
  assert.deepEqual(fx.names.slice().sort(), EXPRESSIONS.slice().sort());
  // mouth corners at the carved line's ends, eye depth; a blink sphere stops short of the eye ball
  const sm = fx.shapes.smile.sculpt;
  assert.deepEqual(sm.map((o) => o.sphere[0]).sort((a, b) => a - b), [-0.03, 0.03]);
  assert.ok(sm.every((o) => o.move[1] > 0), 'smile lifts the corners');
  for (const n of ['blink_l', 'blink_r']) {
    const o = fx.shapes[n].sculpt[0], eye = F.pieces.get(n === 'blink_l' ? 'eye_l' : 'eye_r').spec.at;
    assert.ok(Math.hypot(o.sphere[0] - eye[0], o.sphere[1] - eye[1], o.sphere[2] - eye[2]) >= o.sphere[3] + 0.012 - 1e-6, `${n} leaves the eye alone`);
    assert.ok(o.move[1] < 0);
  }
  assert.throws(() => faceShapes(puppet({ expressions: true }), normFigure(puppet({ expressions: true }))), /needs face landmarks/);
  assert.throws(() => faceShapes({ ...bp, figure: { ...bp.figure, expressions: { only: ['wink'] } } }, F), /"wink" is not an expression/);
  // built: the skin carries the shapes; a key can set them
  const e = engine();
  e.run('model_blueprint', { name: 'face', blueprint: bp, sheet: false });
  const r = e.run('model_figure', { name: 'face' });
  assert.equal(r.expressions.length, 7);
  const def = modelDefs(e).get('face');
  assert.ok(def.skin.shapes.smile && def.skin.shapes.blink_r);
  e.run('model_animate', { name: 'face', clip: 'grin', keys: [{ t: 0 }, { t: 0.5, morphs: { smile: 1, blink_l: 1 } }] });
});

test('K3 A (C9): fingers drawn point by point in the hand sheet, beside the numeric form', async () => {
  const { normFigure } = await import('../src/model/figure.js');
  const index = [[0.03, 0.09], [0.035, 0.13], [0.04, 0.155], [0.045, 0.175]];
  const bp = puppet({ hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five', fingers: { index: { pts: index }, thumb: { pts: [[0.03, 0.03], [0.06, 0.06], [0.08, 0.08]] }, pinky: { len: 0.8 } } }] });
  const F = normFigure(bp);
  const W = F.joints.get('wrist_l').pos;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // distances from the wrist and between joints follow the drawing (the hand frame is a rotation)
  const i0 = F.joints.get('hand_l_index0').pos, i1 = F.joints.get('hand_l_index1').pos, tip = F.joints.get('hand_l_index2').tail;
  assert.ok(Math.abs(d(W, i0) - Math.hypot(0.03, 0.09)) < 1e-9);
  assert.ok(Math.abs(d(i0, i1) - Math.hypot(0.005, 0.04)) < 1e-9);
  assert.ok(Math.abs(d(W, tip) - Math.hypot(0.045, 0.175)) < 1e-9);
  assert.ok(Math.abs(d(F.joints.get('hand_l_thumb1').pos, F.joints.get('hand_l_thumb0').pos) - Math.hypot(0.03, 0.03)) < 1e-9);
  // the mirrored hand gets the drawn finger too; the numeric form still works next to it
  assert.ok(Math.abs(d(F.joints.get('wrist_r').pos, F.joints.get('hand_r_index2').tail) - Math.hypot(0.045, 0.175)) < 1e-9);
  assert.ok(F.joints.has('hand_l_pinky2'));
  assert.throws(() => normFigure(puppet({ hands: [{ id: 'hand_l', joint: 'wrist_l', fingers: { index: { pts: index.slice(0, 3) } } }] })), /must be 4 points/);
  const e = engine();
  e.run('model_blueprint', { name: 'hd', blueprint: bp, sheet: false });
  e.run('model_figure', { name: 'hd', skin: false });
  const def = modelDefs(e).get('hd');
  const hand = buildModel({ ...def, skeleton: undefined, skin: undefined, parts: [def.parts.find((p) => p.id === 'fig:hand_l')] }, { tex: texResolver(e), getModel: (n) => modelDefs(e).get(n) }).mesh;
  assert.ok(hand.groups.size > 0);
});
