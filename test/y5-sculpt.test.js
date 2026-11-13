// Y5 item 4 (the part that is done): to_form {style:"sculpt"} keeps the path's material, and a sculpted mass can be a
// member of a form body. Not done here: concave outlines, front / top outlines, width_at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelstore.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y5e-'));
// a convex pad outline in the side view [z, y]
const PAD = [[0, 0], [0.05, 0.005], [0.06, 0.06], [0.05, 0.115], [0, 0.12]];
const bp = (material) => ({ units: 'm', sides: 'near', materials: { grippy: '#a5552e' }, views: { side: { paths: [{ id: 'pad', pts: PAD, depth: [-0.016, 0.016], ...(material ? { material } : {}) }] } } });

test('to_form sculpt keeps the path material; to_form.material still wins', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_blueprint', { name: 'p', blueprint: bp('grippy'), sheet: false });
  const r = e.run('model_form', { name: 'p', to_form: { part: 'pad', style: 'sculpt', crown: 0.4, facets: 3 } });
  assert.equal(r.to_form.mass, 'pad_sculpt');
  const mass = () => modelDefs(e).get('p').blueprint.form.masses.find((m) => m.id === 'pad_sculpt');
  assert.equal(mass().material, 'grippy', 'the path material is on the sculpted mass');
  e.run('model_form', { name: 'p', to_form: { part: 'pad', style: 'sculpt', material: 'steel' } });
  assert.equal(mass().material, 'steel');
  const e2 = new Engine({ home: tmp() });
  e2.run('model_blueprint', { name: 'q', blueprint: bp(), sheet: false });
  e2.run('model_form', { name: 'q', to_form: { part: 'pad', style: 'sculpt' } });
  assert.equal(modelDefs(e2).get('q').blueprint.form.masses.find((m) => m.id === 'pad_sculpt').material, undefined, 'no material on the path: none on the mass, as before');
});
