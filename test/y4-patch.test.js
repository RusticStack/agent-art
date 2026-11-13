// Y4 item 7: patch and errors. A presentation {patch} aims a light given from_view like a full presentation does; env
// errors come all at once; a rod with [u, v, d] ends and collars is a rod, not a refused cable; the glare warning names
// the part / mass id and the material, not only a mesh index.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

import { aimLights } from '../src/preview3/aimlight.js';
import { resolveEnvironment } from '../src/preview3/envpresets.js';
import { resolveLights } from '../src/preview3/stagepresets.js';
import { stageReply } from '../src/preview3/stage.js';
import { presentationOnUpdate } from '../src/model/prespatch.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y4p-'));

test('Y4 #7: presentation {patch} takes from_view on an added light, on a named light and on env.sun', () => {
  const ctx = { aimCamera: () => ({ pos: [0, 3, 4], look: [0, 0, 0], fov: 40, size: [800, 600] }), aimPlane: () => ({ n: [0, 1, 0], d: 0 }) };
  const fv = { from: 'upper left', elevation: 35 };
  const r = aimLights({ name: 'm', presentation: { patch: { light: { add: [{ name: 'k2', from_view: fv, intensity: 2 }], fill: { from_view: fv }, rim: null }, env: { sun: { from_view: fv }, exposure: 0.8 } } } }, ctx);
  const p = r.a.presentation.patch;
  assert.equal(p.light.add[0].from_view, undefined); assert.equal(p.light.add[0].dir.length, 3); assert.equal(p.light.add[0].intensity, 2);
  assert.equal(p.light.fill.dir.length, 3); assert.equal(p.light.rim, null);
  assert.equal(typeof p.env.sun.azimuth, 'number'); assert.equal(p.env.exposure, 0.8);
  assert.equal(r.aimed.length, 3, r.aimed.join(' | '));
  assert.match(r.aimed.join(' | '), /presentation\.patch\.light\.add\[0\] k2/);
  // the aimed patch merges and is checked like any other (it was refused: "light[0] has no from_view")
  const stored = { presentation: { look: 'showroom', light: [{ name: 'fill', azimuth: 200, elevation: 10, intensity: 0.5 }, { name: 'rim', azimuth: 10, elevation: 20 }] } };
  const u = presentationOnUpdate(r.a, stored);
  assert.deepEqual(u.a.presentation.light.map((l) => l.name), ['fill', 'k2']);
  assert.equal(resolveLights(u.a.presentation.light).length, 2);
  // a patch with nothing to aim is left as it is
  const same = { name: 'm', presentation: { patch: { env: { exposure: 0.7 } } } };
  assert.equal(aimLights(same, ctx).a, same);
});

test('Y4 #7: env errors come all at once', () => {
  assert.throws(() => resolveEnvironment({ preset: 'showroom', soft: 2, bloom: 0.2, sky: 1, exposure: 'high' }), (e) => {
    for (const part of ['has no "soft"', 'environment.bloom must be an object with strength, radius, threshold', 'environment.sky must be an object', 'environment.exposure must be a number', '4 problems']) assert.ok(e.message.includes(part), `${part} in: ${e.message}`);
    return true;
  });
  assert.throws(() => resolveEnvironment({ preset: 'showroom', bloom: 0.2 }), /^Error: environment\.bloom must be an object with strength, radius, threshold$/, 'one problem reads as before');
  assert.throws(() => resolveEnvironment({ preset: 'showroom', shadow: { soft: 3, tint: 'red' } }), /has no "soft" \(did you mean "softness"\?\).*shadow\.tint must be a colour/);
});

test('Y4 #7: a rod whose ends carry a depth takes collars (it was refused as a cable although it had no cable key)', () => {
  const e = new Engine({ home: tmp() });
  const rod = (extra) => ({ units: 'm', materials: { steel: { color: '#8f8d88', metal: 0.8, rough: 0.35 } }, views: { side: { paths: [{ id: 'bar', material: 'steel', rod: { from: [0, 0.05, 0.02], to: [0.3, 0.05, -0.02], r: 0.008, sides: 8, ...extra } }] } } });
  e.run('model_blueprint', { name: 'r', sheet: false, blueprint: rod({ collars: [{ at: 0.3, r: 0.012, len: 0.02 }, { at: 0.7, r: 0.012, len: 0.02 }] }) });
  const b = e.run('model_build_layers', { name: 'r', view: 'side' });
  e.run('model_blueprint', { name: 'plain', sheet: false, blueprint: rod({}) });
  const b0 = e.run('model_build_layers', { name: 'plain', view: 'side' });
  assert.ok(b.triangles > b0.triangles, `the collars are built (${b.triangles} triangles against ${b0.triangles} without)`);
  // a real cable still says how to do it
  assert.match(JSON.stringify(e.run('model_blueprint', { name: 'c', sheet: false, blueprint: rod({ sag: 0.02, collars: [{ at: 0.5, r: 0.012, len: 0.02 }] }) })), /takes clips, not collars/);
});

test('Y4 #7: the glare warning names the part and its material', () => {
  const shots = [{ glare: [{ mesh: 'cockpit_48', share: 0.41, pixels: 900, light: 'pool', kind: 'pool', near: 0.2, material: 'hull', at: [0.5, 0.4, 0.1] }] }];
  const parts = [{ id: 'seat', c: [-0.4, 0.3, 0] }, { id: 'sill', c: [0.52, 0.41, 0.08] }];
  const r = stageReply({ light: [] }, null, { capped: [], ranged: [] }, shots, parts);
  assert.match(r.glare_warning, /view 1: cockpit_48 41 % of 900 px clip to white; brightest light "pool" \(pool, 0\.2 m away\); cockpit_48 is part "sill", material hull/);
  assert.match(stageReply({ light: [] }, null, null, [{ glare: [{ mesh: 'm_3', share: 0.5, pixels: 400, light: null, kind: null, near: null }] }]).glare_warning, /view 1: m_3 50 %/, 'an old page reply still reads');
});
