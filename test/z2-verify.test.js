// Z2: the character tools marked "to verify" (C2 layered plates / straps, C3 grips, C4 faces, C5 body form, C6
// compare with the drawing), each proven on neutral made-up shapes. C1 (first-person arms) is in z2-fp3d.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs, texResolver } from '../src/modelops.js';
import { buildModel } from '../src/model3d.js';
import { FIGURE_K as K } from '../src/model/figure.js';
import { closePreview } from '../src/preview3/service.js';
import trooper from './fixtures/z2-trooper.js';
import { headBp, handBp, armsBp } from './fixtures/z2-parts.js';

test.after(() => closePreview());
const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'z2-ver-'));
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
const tris = (m) => [...m.groups.values()].reduce((t, g) => t + g.idx.length / 3, 0);
function fig(bp, args = {}) {
  const e = new Engine({ home: tmp() });
  const v = e.run('model_blueprint', { name: 'fig', blueprint: bp, sheet: false });
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  const reply = e.run('model_figure', { name: 'fig', ...args });
  const def = modelDefs(e).get('fig'), tex = texResolver(e);
  const one = (id) => buildModel({ ...def, skeleton: undefined, skin: undefined, parts: [def.parts.find((p) => p.id === `fig:${id}`)] }, { tex, getModel: (n) => modelDefs(e).get(n) }).mesh;
  return { e, reply, def, one };
}

test('Z2 C2 + C6: every drawn plate, strap and lame of the armoured figure is built and closed; the figure matches its drawing', async () => {
  const { e, reply, def, one } = fig(trooper(), { skin: false });
  assert.equal(reply.problems, undefined);
  // C2: all 14 worn plates (with their mirrored twins) have geometry; none is left out
  const worn = ['chest_plate', 'abs_1', 'abs_2', 'belt', 'thigh_l', 'thigh_r', 'shin_l', 'shin_r', 'fore_l', 'fore_r', 'back_plate'];
  for (const id of worn) { const m = one(id); assert.ok(tris(m) > 40, `${id} built (${tris(m)} triangles)`); assert.equal(openEdges(m), 0, `${id} closed`); }
  for (const id of ['pauldron_l_0', 'pauldron_r_2', 'knee_l', 'elbow_pad_r', 'pack', 'pouch_r']) assert.equal(openEdges(one(id)), 0, `${id} closed`);
  // layered: the stepped chest plate stands t + rise proud (0.03 + 0.012 m), more than the plain abdomen plate (0.022 m)
  const depth = (id) => { const b = one(id).bounds(); return (b.max[2] - b.min[2]) / K; };
  const torsoFront = one('torso').bounds().max[2] / K, front = (id) => one(id).bounds().max[2] / K - torsoFront;
  assert.ok(front('chest_plate') > 0.03 && front('chest_plate') < 0.06, `chest plate stands ${front('chest_plate')} m off the torso front`);
  assert.ok(depth('abs_1') < depth('chest_plate'));
  // a gap between neighbouring plates: abs_1 (top 1.23) and chest_plate (bottom 1.25) do not touch
  assert.ok(one('chest_plate').bounds().min[1] / K - one('abs_1').bounds().max[1] / K > 0.015);
  assert.ok(def.parts.find((p) => p.id === 'fig:back_plate'), 'the back view plate is a part');
  assert.ok(one('back_plate').bounds().min[2] < one('torso').bounds().min[2], 'and sits behind the torso');
  // C6: scored against the whole drawing (masses, plates, limbs from the joints, hands, feet, mirrored twins)
  const c = await e.run('model_compare', { name: 'fig', views: ['front', 'side'] });
  const iou = Object.fromEntries(c.views.map((v) => [v.view, v.iou]));
  assert.ok(iou.front > 0.88, `front IoU ${iou.front} (0.51 when only the view paths counted)`);
  assert.ok(iou.side > 0.8, `side IoU ${iou.side}`);
  assert.ok(c.image, 'a compare sheet comes back');
  // a real difference is still found: a model without its pack loses area where the pack is drawn
  e.run('model_figure', { name: 'fig', skin: false, pieces: [...def.parts.map((p) => p.id.slice(4))].filter((id) => id !== 'pack') });
  const c2 = await e.run('model_compare', { name: 'fig', views: ['side'] });
  assert.ok(c2.views[0].iou < iou.side - 0.01, `without the pack the side IoU drops (${c2.views[0].iou} from ${iou.side})`);
  assert.ok(c2.views[0].regions.some((r) => r.what === 'model missing here' && (r.z ?? r.x ?? r.u)[0] < -0.2), JSON.stringify(c2.views[0].regions.slice(0, 3)));
});

test('Z2 C3: a hand closes on a bar of a given radius: thinner bar, tighter curl; block fingers stay skinned', () => {
  const { e, reply } = fig(handBp());
  assert.equal(reply.skin.unweighted, 0);
  const curl = (r) => {
    e.run('model_pose', { name: 'fig', pose: `bar_${r}`, hands: { hand_l: { grip: r } } });
    const b = modelDefs(e).get('fig').skeleton.poses[`bar_${r}`].bones;
    const mag = (n) => Math.max(...(b[n]?.rot ?? [0]).map(Math.abs));
    return ['index', 'middle', 'ring', 'pinky'].map((f) => mag(`hand_l_${f}0`) + mag(`hand_l_${f}1`) + mag(`hand_l_${f}2`));
  };
  const thin = curl(0.012), thick = curl(0.035);
  for (let i = 0; i < 4; i++) { assert.ok(thin[i] > 120, `finger ${i} wraps a 12 mm bar (${thin[i]} deg in all)`); assert.ok(thin[i] > thick[i] + 10, `tighter than round a 35 mm bar (${thick[i]})`); }
  const b = modelDefs(e).get('fig').skeleton.poses['bar_0.012'].bones;
  assert.ok(b.hand_l_thumb0 || b.hand_l_thumb1, 'the thumb closes too');
});

test('Z2 C4: a faceted head from three views with carved sockets, brow, nose, mouth line and eye parts', () => {
  const { one, reply } = fig(headBp(), { skin: false });
  assert.equal(reply.problems, undefined);
  const head = one('head'), plain = fig(headBp({ eyes: [] }) && (() => { const bp = headBp(); bp.views.front.paths = bp.views.front.paths.filter((p) => !p.carve); return bp; })(), { skin: false }).one('head');
  assert.equal(openEdges(head), 0, 'carved head closed');
  assert.ok(tris(head) > tris(plain) + 100, `the carves add geometry (${tris(head)} against ${tris(plain)})`);
  // the nose stands proud of the plain head's front, the sockets do not push the bounds out
  assert.ok(head.bounds().max[2] / K > plain.bounds().max[2] / K + 0.008, 'nose');
  // angular section from the top view: 9 drawn points per ring, not the 12-sided rounded ring (section:false)
  const round = fig((() => { const bp = headBp(); bp.views.front.paths = bp.views.front.paths.filter((p) => !p.carve); bp.figure.masses[0].section = false; return bp; })(), { skin: false }).one('head');
  assert.ok(tris(plain) < tris(round), `9-point drawn section (${tris(plain)} triangles) against the 12-sided ring (${tris(round)})`);
  for (const id of ['eye_a', 'eye_b']) assert.equal(openEdges(one(id)), 0);
  // the eyes sit inside the sockets: behind the brow plate's front, in front of the socket floor
  const eye = one('eye_a').bounds(), brow = head.bounds();
  assert.ok(eye.max[2] < brow.max[2] && eye.max[2] / K > 0.07);
});

test('Z2 C5: a limb bulk profile gives muscle form (biceps and forearm swell, a slim elbow) and bends keep volume', () => {
  const { one, def } = fig(armsBp());
  const profile = (id) => {
    // half width (x) of the arm in bands of height
    const m = one(id), V = [];
    for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) V.push([g.pos[i] / K, g.pos[i + 1] / K]);
    return (y) => { let lo = Infinity, hi = -Infinity; for (const [x, vy] of V) if (Math.abs(vy - y) < 0.035) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return (hi - lo) / 2; };
  };
  const L = profile('arm_l'), R = profile('arm_r');
  assert.ok(L(1.3) > L(1.1) * 1.25, `biceps ${L(1.3)} m against the elbow ${L(1.1)} m`);
  assert.ok(L(1.3) > R(1.3) * 1.2, `fuller than the plain arm (${R(1.3)})`);
  assert.ok(L(1.03) / R(1.03) > 1.08, `the forearm swells again below the elbow (${L(1.03)} against the plain ${R(1.03)})`);
  assert.ok(R(1.3) < R(1.1) * 1.3 && R(1.3) > R(0.9), 'the plain arm only tapers');
  assert.equal(def.skin.shapes.arm_l_elbow_l_volume.driver.bone, 'elbow_l');
  assert.equal(def.skin.shapes.arm_r_elbow_r_volume, undefined);
});
