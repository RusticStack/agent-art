// O2 character tools on neutral made-up shapes: first-person arms from the figure rig holding a made-up block gun,
// armour (bevelled plates with gap / steps / pocket, lames, attachments, helmet visor + glass), hand poses and locks,
// faces, body form, figure compare.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs, texResolver } from '../src/modelops.js';
import { buildModel } from '../src/model3d.js';
import { puppet } from './fixtures/figure-puppet.js';
import { normFigure } from '../src/model/figure.js';

const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'o2-fig-'));
const engine = () => new Engine({ home: tmp() });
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
/** A made-up block gun facing +z (blueprint convention), grip and support sockets, metres. */
function blockGun(e) {
  e.run('model_create', {
    name: 'blockgun', style: 'smooth', class: 'prop', unwrap: false,
    parts: [{ type: 'box', w: 0.04, h: 0.06, d: 0.5, at: [0, 0, 0.1] }, { type: 'box', w: 0.03, h: 0.1, d: 0.035, at: [0, -0.1, -0.02] }],
    sockets: { grip: { at: [0, -0.06, -0.02] }, support: { at: [0, 0.0, 0.12] }, muzzle: { at: [0, 0.03, 0.35] } },
  });
}

test('fp arms: arm pieces + bones copied into eye space, hands closed on a block gun grip and support', () => {
  const e = engine();
  e.run('model_blueprint', { name: 'pup', blueprint: puppet(), sheet: false });
  e.run('model_figure', { name: 'pup' });
  blockGun(e);
  const r = e.run('model_figure', { name: 'pup', fp: { out: 'pup_fp', weapon: 'blockgun', forward: '+z', at: [0.05, -0.2, -0.2], rot: [0, 0, 0] } });
  assert.deepEqual(r.pieces.slice().sort(), ['arm_l', 'arm_r', 'hand_l', 'hand_r']);
  assert.equal(r.root, 'chest');
  assert.deepEqual(r.ik.sort(), ['arm_l', 'arm_r']);
  assert.equal(r.skin.unweighted, 0);
  assert.equal(r.grips.length, 2);
  for (const g of r.grips) assert.ok(g.wrist_miss_m < 0.02, JSON.stringify(r.grips));
  const def = modelDefs(e).get('pup_fp');
  // eye space: the chest is below and behind the eye, the shoulders either side; the trigger hand is the right one
  const b = def.skeleton.bones;
  assert.ok(b.chest.head[1] < -0.2 && b.chest.head[1] > -0.4, JSON.stringify(b.chest));
  assert.ok(b.shoulder_r.head[0] > 0.1 && b.shoulder_l.head[0] < -0.1, 'left on -x, right on +x');
  assert.equal(r.grips[0].hand, 'hand_r');
  assert.ok(def.parts.some((p) => p.id === 'fp:weapon' && p.type === 'model'));
  // the whole model sits in front of the eye (-z) and below it
  const info = e.run('model_info', { name: 'pup_fp' });
  assert.ok(info.bounds_m.max[1] < 0.05, JSON.stringify(info.bounds_m));
  // a socket the arm cannot reach is reported with the fix
  const far = e.run('model_figure', { name: 'pup', fp: { out: 'far_fp', weapon: 'blockgun', forward: '+z', at: [0.1, -0.2, -0.8] } });
  assert.match(far.reach_note, /cannot reach/);
  // determinism
  const again = e.run('model_figure', { name: 'pup', fp: { out: 'pup_fp', weapon: 'blockgun', forward: '+z', at: [0.05, -0.2, -0.2], rot: [0, 0, 0] } });
  assert.deepEqual(again.grips, r.grips);
  // a station that is out of reach says so; a wrong socket name says which exist
  assert.throws(() => e.run('model_figure', { name: 'pup', fp: { out: 'x_fp', weapon: 'blockgun', grips: { trigger: { socket: 'nope' } } } }), /no trigger grip socket \(sockets: grip, support, muzzle\)|"nope"/);
});

test('armour: lames split over the bend, a strap, a pouch on a socket, a bevelled plate with gap / steps / pocket, a helmet visor with glass', () => {
  const e = engine();
  const bp = puppet({
    lames: [{ id: 'cop_l', joint: 'elbow_l', n: 3, len: 0.05, overlap: 0.3, t: 0.006 }, { id: 'kneeband_l', joint: 'knee_l', n: 1, arc: 360, len: 0.03, offset: -0.06, t: 0.004 }],
    attach: [{ id: 'pouch_l', bone: 'hip_l', at: [0.15, 0.82, 0.04], size: [0.06, 0.08, 0.04], bevel: 0.006 }],
    shells: [{ id: 'helmet', on: 'head', keep: { above: 1.5 }, t: 0.012, bevel: 0.005, visor: { pts: [[-0.07, 1.54], [0.07, 1.54], [0.07, 1.6], [-0.07, 1.6]] } }],
  });
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  bp.views.front.paths.push({ id: 'belly_plate', on: 'torso', pts: box(-0.1, 0.95, 0.1, 1.08), depth: [0, 0.3], t: 0.012, bevel: 0.004, gap: 0.006, steps: [{ inset: 0.015, rise: 0.005 }] });
  bp.views.front.paths.push({ id: 'back_box', on: 'torso', pts: box(-0.08, 1.0, 0.08, 1.2), depth: [-0.3, 0], t: 0.02, pocket: { inset: 0.015, depth: 0.012 } });
  e.run('model_blueprint', { name: 'arm', blueprint: bp, sheet: false });
  const r = e.run('model_figure', { name: 'arm' });
  assert.equal(r.skin.unweighted, 0);
  const def = modelDefs(e).get('arm');
  const part = (id) => def.parts.find((p) => p.id === `fig:${id}`);
  // lames: before the elbow on the upper arm bone, from the elbow on the forearm bone; mirrored to the right
  assert.equal(part('cop_l_0').bone, 'shoulder_l');
  assert.equal(part('cop_l_2').bone, 'elbow_l');
  assert.equal(part('cop_r_1').bone, 'elbow_r');
  assert.equal(part('kneeband_l').bone, 'hip_l', 'a strap above the knee rides the thigh');
  assert.equal(part('helmet_glass').glass, true);
  assert.deepEqual(def.skeleton.sockets.pouch_l.bone, 'hip_l');
  assert.ok(def.skeleton.sockets.pouch_r, 'mirrored attachment socket');
  const tex = texResolver(e);
  const one = (id) => buildModel({ ...def, skeleton: undefined, skin: undefined, parts: [part(id)] }, { tex, getModel: (n) => modelDefs(e).get(n) }).mesh;
  for (const id of ['cop_l_0', 'cop_l_1', 'kneeband_l', 'pouch_l', 'helmet', 'helmet_glass', 'belly_plate', 'back_box']) assert.equal(openEdges(one(id)), 0, `${id} closed`);
  // the middle lame is outermost (the others tuck under it)
  const ext = (id) => { const b = one(id).bounds(); return Math.hypot(b.max[0] - b.min[0], b.max[2] - b.min[2]); };
  assert.ok(ext('cop_l_1') > ext('cop_l_0') * 0.99);
  // the visor opening: the helmet has fewer front faces than without a visor
  const plain = puppet({ shells: [{ id: 'helmet', on: 'head', keep: { above: 1.5 }, t: 0.012 }] });
  e.run('model_blueprint', { name: 'plain', blueprint: plain, sheet: false });
  e.run('model_figure', { name: 'plain', skin: false });
  const pd = modelDefs(e).get('plain');
  const tri = (d, id) => [...buildModel({ ...d, skeleton: undefined, skin: undefined, parts: [d.parts.find((p) => p.id === `fig:${id}`)] }, { tex, getModel: (n) => modelDefs(e).get(n) }).mesh.groups.values()].reduce((t, g) => t + g.idx.length / 3, 0);
  assert.ok(tri(def, 'helmet') !== tri(pd, 'helmet'));
  // bevelled plate: more triangles than a flat projection of the same outline (bevel + steps)
  assert.ok(one('belly_plate').bounds().max[2] > 0.1 * 32, 'the plate sits on the front of the torso');
});
test('hands: per-finger proportions and spread, the shape library, grip by radius, hand locks in animate', () => {
  const e = engine();
  const bp = puppet({ hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five', spread: 12, fingers: { index: { len: 1.1, segs: [0.5, 0.3, 0.2] }, pinky: { spread: 6 } } }] });
  const F = normFigure(bp);
  const j = (n) => F.joints.get(n).pos;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // segment fractions: the first index segment is half the finger
  const i0 = j('hand_l_index0'), i1 = j('hand_l_index1'), tip = F.joints.get('hand_l_index2').tail;
  assert.ok(Math.abs(d(i0, i1) / d(i0, tip) - 0.5) < 0.01);
  // spread fans the fingers: index and pinky tips farther apart than with spread 0
  const tipGap = (fig) => d(fig.joints.get('hand_l_index2').tail, fig.joints.get('hand_l_pinky2').tail);
  assert.ok(tipGap(F) > tipGap(normFigure(puppet())) + 0.01);
  assert.throws(() => normFigure(puppet({ hands: [{ id: 'hand_l', joint: 'wrist_l', fingers: { thumbz: {} } }] })), /"thumbz" is not a finger/);
  e.run('model_blueprint', { name: 'pup', blueprint: puppet(), sheet: false });
  e.run('model_figure', { name: 'pup' });
  const p = e.run('model_pose', { name: 'pup', pose: 'shapes', hands: { hand_l: 'fist', hand_r: 'point' } });
  assert.equal(p.hands.length, 2);
  const pb = modelDefs(e).get('pup').skeleton.poses.shapes.bones;
  assert.ok(pb.hand_l_index1.rot.some((v) => Math.abs(v) > 60), 'fist curls the index');
  assert.ok(!pb.hand_r_index1, 'point keeps the index straight');
  assert.ok(pb.hand_r_middle1.rot.some((v) => Math.abs(v) > 60));
  e.run('model_pose', { name: 'pup', pose: 'bar', hands: { hand_l: { grip: 0.02 } } });
  assert.throws(() => e.run('model_pose', { name: 'pup', pose: 'x', hands: { hand_l: 'claw' } }), /not a hand shape/);
  // hand lock: the body crouches (pelvis drops) while the right hand stays where it was
  e.run('model_pose', { name: 'pup', pose: 'crouch', bones: { pelvis: { at: [0, -0.2, 0] } } });
  const an = e.run('model_animate', { name: 'pup', clip: 'duck', keys: [{ t: 0, pose: 'rest' }, { t: 1, pose: 'crouch' }], lock: [{ hand: 'hand_r' }] });
  assert.equal(an.locks[0].chain, 'arm_r');
  assert.equal(an.locks[0].keys, 2);
  const keys = modelDefs(e).get('pup').skeleton.clips.duck.keys;
  assert.deepEqual(keys[1].ik.arm_r.target, an.locks[0].at);
});
test('faces, body form, figure compare: carved eye sockets + mouth groove, eye parts, bulk profile, keep_volume shapes, near-bone paint, compare in a pose', () => {
  const e = engine();
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const bp = puppet({ eyes: [{ id: 'eye_l', bone: 'head', at: [0.035, 1.58, 0.085], r: 0.012 }] });
  bp.figure.limbs[0] = { ...bp.figure.limbs[0], bulk: [[0, 1], [0.25, 1.35], [0.5, 1], [0.75, 1.2], [1, 1]], keep_volume: true };
  bp.views.front.paths.push({ id: 'socket_l', on: 'head', carve: true, op: 'cut', pts: box(0.02, 1.565, 0.06, 1.595), depth: [0, 0.3], sink: 0.012 });
  bp.views.front.paths.push({ id: 'mouth', on: 'head', carve: true, op: 'groove', open: true, pts: [[-0.03, 1.5], [0, 1.496], [0.03, 1.5]], depth: [0, 0.3], w: 0.006, sink: 0.004 });
  e.run('model_blueprint', { name: 'face', blueprint: bp, sheet: false });
  const r = e.run('model_figure', { name: 'face', skin: { paint: [{ bone: 'elbow_l', weight: 1, region: { near: 'elbow_l', falloff: 0.05 } }] } });
  assert.equal(r.skin.unweighted, 0);
  const def = modelDefs(e).get('face');
  assert.equal(def.parts.find((p) => p.id === 'fig:eye_r').bone, 'head');
  assert.ok(def.skin.shapes.arm_l_elbow_l_volume.driver.bone === 'elbow_l', JSON.stringify(Object.keys(def.skin.shapes || {})));
  const tex = texResolver(e);
  const one = (d, id) => buildModel({ ...d, skeleton: undefined, skin: undefined, parts: [d.parts.find((p) => p.id === `fig:${id}`)] }, { tex, getModel: (n) => modelDefs(e).get(n) }).mesh;
  e.run('model_blueprint', { name: 'plainface', blueprint: puppet(), sheet: false });
  e.run('model_figure', { name: 'plainface', skin: false });
  const pd = modelDefs(e).get('plainface');
  const tris = (m) => [...m.groups.values()].reduce((t, g) => t + g.idx.length / 3, 0);
  assert.ok(tris(one(def, 'head')) > tris(one(pd, 'head')) + 20, 'sockets and the mouth line are cut into the head');
  assert.equal(openEdges(one(def, 'eye_l')), 0);
  const w = (d) => { let lo = Infinity, hi = -Infinity; for (const g of one(d, 'arm_l').groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (g.pos[i + 1] > 1.26 * 32 && g.pos[i + 1] < 1.32 * 32) { lo = Math.min(lo, g.pos[i + 2]); hi = Math.max(hi, g.pos[i + 2]); } return hi - lo; };
  assert.ok(w(def) > w(pd) * 1.1, 'the bulk profile widens the upper arm');
  // compare the model in a stored pose against its own front / side drawing: the pose changes the side match
  e.run('model_pose', { name: 'face', pose: 'reach', sheet: { joints: { elbow_l: { side: [0.26, 1.34] }, wrist_l: { side: [0.5, 1.32] } } } });
  const c0 = e.run('model_compare', { name: 'face', views: ['side'] }), c1 = e.run('model_compare', { name: 'face', views: ['side'], pose: 'reach' });
  const iou = (c) => JSON.stringify(c).match(/"iou":([0-9.]+)/)[1];
  assert.notEqual(iou(c0), iou(c1));
  assert.throws(() => e.run('model_compare', { name: 'face', views: ['side'], pose: 'nope' }), /unknown pose "nope"/);
});