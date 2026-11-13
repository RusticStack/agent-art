// Y5 item 2: a NEW weapon-class blueprint builds both sides by default (stored as sides:"both") unless a part carries
// an explicit x span on one side only; a blueprint that is already stored without a sides rule keeps building as
// drawn. The reply names the rule and how to get the other one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelstore.js';
import { sidesDefault, oneSided } from '../src/model/bpsides.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y5b-')) });
const rect = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];
/** A core with two ribs and a lever on its +x side; span = the key the one-sided parts use ("depth" or "x"). */
const BP = (span = 'depth') => ({ units: 'm', views: { side: { paths: [
  { id: 'core', pts: rect(0, 0, 0.4, 0.1), depth: 0.04 },
  { id: 'rib_a', pts: rect(0.05, 0.02, 0.10, 0.08), [span]: [0.02, 0.026] },
  { id: 'rib_b', pts: rect(0.15, 0.02, 0.20, 0.08), [span]: [0.02, 0.026] },
  { id: 'lever', pts: rect(0.32, 0.03, 0.36, 0.05), [span]: [0.02, 0.03], side: 'near' },
] } } });

test('a new weapon-class blueprint stores sides:"both": one-sided parts are on both sides, the reply says so', () => {
  const r = E.run('model_blueprint', { name: 'y5new', blueprint: BP(), sheet: false });
  assert.equal(r.stored, true);
  assert.match(r.sides_rule, /^both \(default for a new fp_weapon blueprint, stored as sides:"both"\): 3 one-sided parts are mirrored.*sides:"near" on the blueprint builds one side as drawn, side:"near" on a path/);
  assert.equal(modelDefs(E).get('y5new').blueprint.sides, 'both');
  const b = E.run('model_build_layers', { name: 'y5new' });
  assert.equal(b.sides.minus_x, 2, 'both ribs are on the far side too');
  assert.equal(b.sides.plus_x, 3, 'the side:"near" lever stays on its side');
  // a patch keeps the stored rule
  const again = E.run('model_blueprint', { name: 'y5new', patch: { set: { 'side:rib_a': { depth: [0.02, 0.028] } } }, sheet: false });
  assert.match(again.sides_rule, /^both \(asked\)/);
});

test('an explicit one-sided x span, sides:"near" or another class: built as drawn, the reply names the call that mirrors', () => {
  const x = E.run('model_blueprint', { name: 'y5x', blueprint: BP('x'), sheet: false });
  assert.match(x.sides_rule, /^near \(3 parts carry an x span on one side only, so the blueprint is built as drawn\): blueprint \{name, patch:\{put:\{sides:"both"\}\}\} mirrors/);
  assert.equal(modelDefs(E).get('y5x').blueprint.sides, undefined);
  assert.equal(E.run('model_build_layers', { name: 'y5x' }).sides.minus_x, 0);
  const r = E.run('model_blueprint', { name: 'y5near', blueprint: { ...BP(), sides: 'near' }, sheet: false });
  assert.match(r.sides_rule, /^near \(asked\): 3 one-sided parts stay.*sides:"both" mirrors them/);
  assert.equal(E.run('model_build_layers', { name: 'y5near' }).sides.minus_x, 0);
  const p = E.run('model_blueprint', { name: 'y5prop', class: 'prop', blueprint: BP(), sheet: false });
  assert.match(p.sides_rule, /^near \(class prop\)/);
  assert.equal(modelDefs(E).get('y5prop').blueprint.sides, undefined);
});

test('a stored blueprint with no sides rule keeps building as drawn, whatever is sent later', () => {
  // an older model: its blueprint was stored without a rule (written straight into the definition)
  E.run('model_blueprint', { name: 'y5old', blueprint: { ...BP(), sides: 'near' }, sheet: false });
  const { sides: _s, ...old } = modelDefs(E).get('y5old').blueprint;
  E.run('model_update', { name: 'y5old', blueprint: old });
  assert.equal(modelDefs(E).get('y5old').blueprint.sides, undefined);
  const before = E.run('model_build_layers', { name: 'y5old' });
  const r = E.run('model_blueprint', { name: 'y5old', blueprint: BP(), sheet: false });
  assert.match(r.sides_rule, /^near \(the stored blueprint has no sides rule and keeps building as before\).*patch:\{put:\{sides:"both"\}\}/);
  assert.equal(modelDefs(E).get('y5old').blueprint.sides, undefined);
  const after = E.run('model_build_layers', { name: 'y5old' });
  assert.deepEqual(after.sides, before.sides);
  assert.deepEqual(after.built, before.built);
  assert.equal(after.sides.minus_x, 0);
});

test('sidesDefault: no one-sided part and no default = no reply line; counts read x spans, depth pairs and side', () => {
  assert.deepEqual(sidesDefault({ units: 'm', views: { side: { paths: [{ id: 'a', pts: rect(0, 0, 1, 1), depth: 0.1 }] } } }, { blueprint: {} }, 'fp_weapon').rule, undefined);
  assert.equal(oneSided({ views: { side: [{ id: 'a', x: [0.01, 0.02] }, { id: 'b', depth: [-0.03, -0.01] }, { id: 'c', depth: 0.02, side: 'left' }, { id: 'd', depth: [-0.01, 0.01] }, { id: 'e', x: [0.01, 0.02], mirror: true }] } }), 3);
});
