// O1 figure tools on neutral made-up shapes: a two-legged puppet and a four-legged creature drawn as turnaround sheets
// (joint markers, limbs, masses, hands, feet, shells, worn plates) -> closed meshes, skeleton, skin, poses, grips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { normFigure, figureSkeleton, sweepTube } from '../src/model/figure.js';
import { Mesh } from '../src/model/mesh.js';
import { modelDefs, texResolver } from '../src/modelops.js';
import { buildModel } from '../src/model3d.js';
import { validate } from '../src/model/blueprint.js';
import { parseGLB } from '../src/gltfcheck.js';
import { puppet } from './fixtures/figure-puppet.js';

const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'o1-fig-'));
const engine = () => new Engine({ home: tmp() });
/** Edges used by exactly one triangle (welded by position): 0 = closed. */
function openEdges(mesh) {
  const key = (g, v) => [0, 1, 2].map((k) => Math.round(g.pos[v * 3 + k] * 1000)).join(',');
  const E = new Map();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const t = [0, 1, 2].map((q) => key(g, g.idx[i + q]));
    if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], k = a < b ? `${a}|${b}` : `${b}|${a}`; E.set(k, (E.get(k) || 0) + 1); }
  }
  return [...E.values()].filter((n) => n === 1).length;
}

test('figure format: joints from two views, mirrored twins, generated finger and toe joints, problems', () => {
  const F = normFigure(puppet());
  assert.deepEqual(F.joints.get('elbow_r').pos, [-0.24, 1.1, -0.03], 'right elbow = left elbow mirrored across x');
  assert.equal(F.joints.get('elbow_r').parent, 'shoulder_r');
  for (const n of ['hand_l_index0', 'hand_l_index2', 'hand_l_thumb1', 'hand_r_pinky0', 'foot_l_toe', 'foot_r_toe']) assert.ok(F.joints.has(n), n);
  assert.deepEqual([...F.pieces.keys()].sort(), ['arm_l', 'arm_r', 'chest_plate', 'foot_l', 'foot_r', 'hand_l', 'hand_r', 'head', 'helmet', 'leg_l', 'leg_r', 'torso'].sort());
  assert.equal(F.pieces.get('chest_plate').kind, 'worn');
  assert.deepEqual(F.problems, []);
  // a joint drawn at two heights is a problem; a missing parent is an error with the fix
  const bad = puppet(); bad.figure.joints.knee_l.side = [0.03, 0.6];
  assert.match(normFigure(bad).problems.join(' '), /knee_l: y is 0.5 in the front view but 0.6/);
  const worse = puppet(); worse.figure.joints.knee_l.parent = 'hipp_l';
  assert.throws(() => normFigure(worse), /parent "hipp_l" is not a joint/);
  // the blueprint action validates the figure too
  assert.equal(validate(puppet()).ok, true);
  assert.equal(validate(bad).ok, false);
});

test('sweepTube: a bent three-joint tube with round caps is closed and stays near its line', () => {
  const m = sweepTube(new Mesh(), { key: 't', width: 1, height: 1, data: new Uint8ClampedArray([200, 200, 200, 255]) }, [[0, 0, 0], [0, -10, 0], [0, -10, 8], [0, -10, 12]], [2, 2, 1.5, 1], [2, 2, 1.5, 1], { sides: 8 });
  assert.equal(openEdges(m), 0);
  const b = m.bounds();
  assert.ok(b.min[1] > -12.1 && b.max[1] < 2.1 && b.max[2] < 13.1, JSON.stringify(b));
});

test('figure op: pieces, closed meshes, skeleton from joints, IK chains, heat + rigid skin, glTF skin export', () => {
  const e = engine();
  const r0 = e.run('model_blueprint', { name: 'pup', blueprint: puppet(), sheet: true });
  assert.equal(r0.stored, true);
  assert.ok(r0.image.length > 1000, 'sheet image with the joint overlay');
  const r = e.run('model_figure', { name: 'pup' });
  assert.equal(r.parts, 12);
  assert.ok(r.triangles > 2000, `triangles ${r.triangles}`);
  assert.equal(r.skeleton.bones, normFigure(puppet()).joints.size);
  assert.deepEqual(Object.keys(r.skeleton.ik).sort(), ['arm_l', 'arm_r', 'leg_l', 'leg_r']);
  assert.equal(r.skin.unweighted, 0);
  assert.ok(r.skin.max_influences <= 4);
  assert.equal(r.skin.rigid_parts, 2, 'the worn chest plate and the helmet shell are rigid');
  const def = modelDefs(e).get('pup');
  assert.equal(def.class, 'character');
  const plate = def.parts.find((p) => p.id === 'fig:chest_plate');
  assert.equal(plate.bone, 'chest', 'worn plate bound to the bone of the piece it lies on');
  // every body piece is a closed mesh; sizes in metres
  const tex = texResolver(e);
  for (const id of ['torso', 'head', 'arm_l', 'leg_r', 'hand_l', 'foot_r']) {
    const b = buildModel({ ...def, parts: [def.parts.find((p) => p.id === `fig:${id}`)] }, { tex, getModel: (n) => modelDefs(e).get(n) });
    assert.equal(openEdges(b.mesh), 0, `${id} closed`);
  }
  const info = e.run('model_info', { name: 'pup' });
  assert.ok(Math.abs(info.size_m[1] - 1.66) < 0.05, `height ${info.size_m}`);
  assert.ok(info.size_m[0] > 0.5 && info.size_m[0] < 0.7, `arm span ${info.size_m}`);
  // determinism
  const again = e.run('model_figure', { name: 'pup' });
  assert.equal(again.triangles, r.triangles);
  // glTF skin loads (structurally valid) with the joints
  const out = path.join(e.home, 'pup.glb');
  e.run('model_export', { name: 'pup', path: out });
  const g = parseGLB(fs.readFileSync(out));
  assert.equal(g.json.skins.length, 1);
  assert.equal(g.json.skins[0].joints.length, r.skeleton.bones);
});

test('pose from a drawn key pose: joints fitted, stored as rotations, compared; IK target; grip closes the hand on a bar', () => {
  const e = engine();
  e.run('model_blueprint', { name: 'pup', blueprint: puppet(), sheet: false });
  e.run('model_figure', { name: 'pup' });
  // arms forward (drawn in the side view only: the front x stays the rest x)
  const p = e.run('model_pose', { name: 'pup', pose: 'reach', sheet: { joints: { elbow_l: { side: [0.26, 1.34] }, wrist_l: { side: [0.5, 1.32] }, elbow_r: { side: [0.26, 1.34] }, wrist_r: { side: [0.5, 1.32] } } } });
  assert.ok(p.joints.max_m < 0.02, `joint fit ${JSON.stringify(p.joints)}`);
  assert.ok(p.image.length > 1000);
  const sk = modelDefs(e).get('pup').skeleton;
  assert.ok(sk.poses.reach.bones.shoulder_l.rot.some((v) => Math.abs(v) > 45), JSON.stringify(sk.poses.reach.bones.shoulder_l));
  // IK: the left leg's ankle to a raised point
  const k = e.run('model_pose', { name: 'pup', pose: 'step', ik: { leg_l: [0.1, 0.35, 0.3] } });
  assert.ok(k.ik_miss_m.leg_l < 0.01, JSON.stringify(k));
  // grip: right hand on a vertical bar in front of the body
  const gr = e.run('model_pose', { name: 'pup', pose: 'hold', grip: [{ hand: 'hand_r', at: [-0.12, 1.1, 0.32], axis: [0, 1, 0], r: 0.02 }] });
  assert.ok(gr.grips[0].wrist_miss_m < 0.02, JSON.stringify(gr.grips));
  const hb = modelDefs(e).get('pup').skeleton.poses.hold.bones;
  assert.ok(hb.hand_r_index1 && hb.hand_r_index1.rot.some((v) => Math.abs(v) > 20), `fingers curl: ${JSON.stringify(hb.hand_r_index1)}`);
  // preview of a stored pose still works through the old path
  e.run('model_preview', { name: 'pup', pose: 'hold', views: ['front'] });
});

test('creature layout: four legs and a tail from the joint graph, horizontal body (axis z)', () => {
  const e = engine();
  const bp = {
    units: 'm',
    views: {
      top: { paths: [{ id: 'body', pts: [[-0.4, -0.12], [0.35, -0.13], [0.42, 0], [0.35, 0.13], [-0.4, 0.12]], depth: 0.3 }] },
      side: { paths: [{ id: 'body', pts: [[-0.42, 0.42], [0.38, 0.45], [0.4, 0.62], [-0.4, 0.6]], depth: 0.3 }] },
    },
    figure: {
      joints: {
        hips: { side: [-0.3, 0.52] }, shoulders: { parent: 'hips', side: [0.3, 0.54] }, skull: { parent: 'shoulders', side: [0.5, 0.7], tail: [0, 0.68, 0.7] },
        hip_l: { parent: 'hips', front: [0.1, 0.48], side: [-0.3, 0.48] }, hock_l: { parent: 'hip_l', front: [0.1, 0.22], side: [-0.36, 0.22] }, hpaw_l: { parent: 'hock_l', front: [0.1, 0.03], side: [-0.32, 0.03] },
        arm_l: { parent: 'shoulders', front: [0.1, 0.48], side: [0.3, 0.48] }, wrist_l: { parent: 'arm_l', front: [0.1, 0.22], side: [0.32, 0.22] }, paw_l: { parent: 'wrist_l', front: [0.1, 0.03], side: [0.3, 0.03] },
        tail0: { parent: 'hips', side: [-0.42, 0.55] }, tail1: { parent: 'tail0', side: [-0.62, 0.6] }, tail2: { parent: 'tail1', side: [-0.8, 0.72] },
      },
      limbs: [{ id: 'hind_l', chain: ['hip_l', 'hock_l', 'hpaw_l'], r: [0.05, 0.035, 0.03] }, { id: 'fore_l', chain: ['arm_l', 'wrist_l', 'paw_l'], r: 0.035 }, { id: 'tail', chain: ['tail0', 'tail1', 'tail2'], r: [0.04, 0.03, 0.015] }, { id: 'neck', chain: ['shoulders', 'skull'], r: 0.06 }],
      masses: [{ id: 'body', axis: 'z' }],
    },
  };
  e.run('model_blueprint', { name: 'beast', blueprint: bp, sheet: false });
  const r = e.run('model_figure', { name: 'beast' });
  assert.deepEqual(Object.keys(r.skeleton.ik).sort(), ['fore_l', 'fore_r', 'hind_l', 'hind_r', 'tail']);
  assert.equal(r.skin.unweighted, 0);
  const info = e.run('model_info', { name: 'beast' });
  assert.ok(info.size_m[2] > 1.2, `nose to tail ${info.size_m}`);
});
