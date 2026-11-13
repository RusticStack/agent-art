// Z2 (C7): the first-person tool renders 3D arms from a built figure holding a drawing-built weapon (metres) or a
// pixel-style weapon (centimetres), on neutral made-up shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { decodePNG } from '../src/png.js';
import { closePreview } from '../src/preview3/service.js';
import trooper from './fixtures/z2-trooper.js';
import { carbine } from './fixtures/z2-carbine.js';

test.after(() => closePreview());
const tmp = () => fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'z2-fp-'));
/** The figure with only its arms and hands built (the rest is not needed here), and the two weapons. */
function scene() {
  const e = new Engine({ home: tmp() });
  const bp = trooper({ lames: [], attach: [], shells: [] });
  bp.views.front.paths = bp.views.front.paths.filter((p) => !p.on || p.on === 'arm_l');
  bp.views.back.paths = [];
  e.run('model_blueprint', { name: 'fig', blueprint: bp, sheet: false });
  e.run('model_figure', { name: 'fig' });
  // a drawing-built weapon: side-view paths -> layered faceted parts, metres, muzzle toward +z
  e.run('model_blueprint', { name: 'carbine', blueprint: carbine(), sheet: false });
  e.run('model_build_layers', { name: 'carbine' });
  e.run('model_update', { name: 'carbine', sockets: { grip: { at: [0, -0.06, -0.02] }, support: { at: [0, -0.02, 0.15] }, muzzle: { at: [0, 0.03, 0.48] } } });
  // a pixel-style weapon in centimetres (the first-person kit's convention: grip at the origin, muzzle toward -z)
  e.run('model_create', { name: 'cmgun', scale: 100, parts: [{ type: 'box', w: 5, h: 7, d: 56, at: [0, 5, -12], color: '#b0b4ba' }, { type: 'box', w: 4, h: 12, d: 4, at: [0, -5, 1], color: '#2b2e33' }], sockets: { grip: { at: [0, -5, 1] }, support: { at: [0, 1, -20] } } });
  return e;
}

test('Z2 C7: art_fp arms3d renders the 3D arms holding a drawing-built weapon', async () => {
  const e = scene();
  const r = await e.run('fp_arms3d', { figure: 'fig', weapon: 'carbine', at: [0.14, -0.17, -0.3], rot: [8, 2, -6], size: [480, 270] });
  assert.equal(r.model, 'fig_fp');
  assert.equal(r.weapon.forward, '+z');
  assert.equal(r.grips.length, 2);
  assert.ok(r.grips[0].wrist_miss_m < 0.02, JSON.stringify(r.grips));
  const img = decodePNG(Buffer.from(r.image));
  assert.deepEqual([img.width, img.height], [480, 270]);
  let clear = 0, drawn = 0;
  for (let i = 3; i < img.data.length; i += 4) { if (img.data[i] === 0) clear++; else if (img.data[i] > 200) drawn++; }
  const n = img.width * img.height;
  assert.ok(drawn / n > 0.05 && drawn / n < 0.85, `arms and weapon cover ${drawn / n} of the frame`);
  assert.ok(clear / n > 0.1, `transparent outside them (${clear / n})`);
  // the weapon is in the lower half and reaches toward the middle: its pixels' centre of mass is below the centre line
  let sy = 0, c = 0; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3] > 200) { sy += y; c++; }
  assert.ok(sy / c > img.height * 0.5, `content sits low in the frame (${sy / c} of ${img.height})`);
  // the arms model: the weapon is a model part, elbows point down (the IK pole), the old bend is kept on request
  const def = modelDefs(e).get('fig_fp');
  assert.ok(def.parts.some((p) => p.id === 'fp:weapon' && p.model === 'carbine'));
  assert.ok(def.skeleton.ik.arm_r.pole[1] < -0.7 && def.skeleton.ik.arm_r.pole[0] > 0.2, JSON.stringify(def.skeleton.ik.arm_r.pole));
  assert.ok(def.skeleton.ik.arm_l.pole[0] < -0.2, 'mirrored for the left arm');
  e.run('model_figure', { name: 'fig', fp: { out: 'rest_fp', weapon: 'carbine', elbows: 'rest' } });
  assert.ok(modelDefs(e).get('rest_fp').skeleton.ik.arm_r.pole[1] > -0.7, 'elbows:"rest" keeps the drawn bend');
  // an existing arms model renders as it is; a missing input says what to give
  const again = await e.run('fp_arms3d', { arms: 'fig_fp', pose: 'hold', size: [320, 180] });
  assert.deepEqual(again.size_px, [320, 180]);
  await assert.rejects(async () => e.run('fp_arms3d', {}), /needs figure/);
});

test('Z2 C7: a pixel-style weapon (centimetres) is held too, read through its scale', () => {
  const e = scene();
  const r = e.run('model_figure', { name: 'fig', fp: { out: 'cm_fp', weapon: 'cmgun', at: [0.14, -0.17, -0.3], rot: [8, 2, -6] } });
  assert.match(r.weapon_units, /pixel-style model \(100 units per metre\)/);
  assert.equal(r.weapon.forward, '-z');
  assert.ok(r.grips[0].wrist_miss_m < 0.02, JSON.stringify(r.grips));
  // the whole arms model stays arm-sized: the 56 cm gun is 0.56 m, not 56 m and not 1.75 m (32 units per metre)
  const size = e.run('model_info', { name: 'cm_fp' }).size_m;
  assert.ok(Math.max(...size) < 1.6, JSON.stringify(size));
  const gun = modelDefs(e).get('cm_fp').parts.find((p) => p.id === 'fp:weapon');
  assert.equal(gun.model, 'cmgun');
});
