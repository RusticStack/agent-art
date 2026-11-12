// INT4: FM1 to_form converts an HS1 bp_loft part (a sectioned blueprint path) into an editable form mass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { formOf, renderSheet } from '../src/model/dsheet.js';
import { lightFromShading } from '../src/preview3/lookmatch.js';
import { camOf } from '../src/model/formcam.js';
import { modelDefs } from '../src/modelops.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-int4-'));
const ring = (z, s, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`r${z}_${i}`, [Math.cos((2 * Math.PI * i) / n) * s, Math.sin((2 * Math.PI * i) / n) * s + 1, z]]));
const L = (z) => Array.from({ length: 6 }, (_, i) => `r${z}_${i}`);
const POD = { points: { ...ring(0, 1, 6), ...ring(1, 0.8, 6), ...ring(2, 0.5, 6), tip: [0, 1, 3], tail: [0, 1, -0.3] }, masses: [{ id: 'pod', loft: [{ loops: [L(0), L(1), L(2)] }], fan: [{ c: 'tip', loop: L(2), closed: true }, { c: 'tail', loop: L(0), closed: true }] }] };

test('INT4 to_form on an HS1 bp_loft part: a closed editable mass of the same size', () => {
  const e = new Engine({ home: tmp() });
  const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  e.run('model_blueprint', { name: 'lf', sheet: false, blueprint: { units: 'm', views: { side: { paths: [{ id: 'nose', pts: rect(0, 0, 0.4, 0.06), x: [-0.03, 0.03], sections: [{ at: 0, shape: 'rect' }, { at: 1, shape: 'wedge', top: 0.01 }] }] } } } });
  e.run('model_build_layers', { name: 'lf' });
  const def = e.run('model_info', { name: 'lf' });
  const before = def.size_m;
  const part = modelDefs(e).get('lf').parts.findIndex((p) => p.type === 'bp_loft');
  assert.ok(part >= 0, 'build_layers wrote a bp_loft part');
  const r = e.run('model_form', { name: 'lf', to_form: { part, as: 'nose_f' } });
  assert.equal(r.to_form.mass, 'nose_f');
  assert.ok(r.to_form.faces >= 5 && r.to_form.ridges >= 1, JSON.stringify(r.to_form));
  assert.equal(r.masses[0].closed, true, JSON.stringify(r.masses[0]));
  const after = e.run('model_info', { name: 'lf' }).size_m;
  assert.ok(after.every((v, i) => Math.abs(v - before[i]) < 0.01), `${before} -> ${after}`);
});

