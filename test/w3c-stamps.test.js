// W3c blueprint tools: stamps (library, user stamps with params, repeat), revolve, rounded rims, gap / steps /
// pocket, decals (anti-aliased raster, stroke font, both faces), material wear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { normBlueprint, validate, layerParts, lineParts } from '../src/model/blueprint.js';
import { expandStamps, STAMP_LIB } from '../src/model/stamps.js';
import { decalRaster, textStrokes } from '../src/model/bpdecal.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-w3c-')) });
const body = { id: 'body', pts: [[0, 0], [0.3, 0], [0.3, 0.1], [0, 0.1]], depth: 0.04, bevel: 0.002, material: 'core' };
const bp = (paths, extra = {}) => ({ units: 'm', views: { side: { paths: [body, ...paths] } }, ...extra });

test('every built-in stamp expands to valid plain paths with prefixed ids', () => {
  for (const name of Object.keys(STAMP_LIB)) {
    const B = bp([{ stamp: name, at: [0.1, 0.03], depth: [0.02, 0.023], id_prefix: `s_${name}` }]);
    const r = validate(B);
    assert.ok(r.ok, `${name}: ${r.problems.join('; ')}`);
    assert.ok(r.stamps.expanded > 1, name);
    const N = normBlueprint(B);
    assert.ok(N.views.side.filter((p) => p.id !== 'body').every((p) => p.id.startsWith(`s_${name}_`)), name);
    assert.ok(layerParts(N, 'side').parts.length >= 2, `${name} builds geometry`);
  }
  assert.equal(Object.keys(STAMP_LIB).length, 14);
});

test('stamp instances: at / rot / scale / mirror, repeat by step and along a path, user stamps with params', () => {
  const user = { stamps: { tab: { params: { len: 0.02 }, paths: [{ id: 'a', pts: [[0, 0], ['$len', 0], ['$len', '$len*0.5'], [0, '$len*0.5']], depth: ['$d0', '$d1'] }] } } };
  const N = normBlueprint(bp([
    { stamp: 'tab', at: [0.1, 0.02], params: { len: 0.04 }, depth: [0.02, 0.025], id_prefix: 't' },
    { stamp: 'tab', at: [0.2, 0.02], rot: 90, mirror: true, id_prefix: 'r' },
    { stamp: 'bolt', at: [0.02, 0.02], depth: [0.02, 0.023], repeat: { n: 5, step: [0.01, 0] }, id_prefix: 'b' },
    { stamp: 'bolt', depth: [0.02, 0.023], repeat: { along: 'body', n: 8 }, id_prefix: 'ring' },
    { id: 'slat', pts: [[0.05, 0.05], [0.06, 0.05], [0.06, 0.08], [0.05, 0.08]], depth: [0.02, 0.022], repeat: { n: 3, step: [0.02, 0] } },
  ], user));
  const t = N.views.side.find((p) => p.id === 't_a');
  assert.deepEqual(t.pts[2].map((x) => +x.toFixed(6)), [0.14, 0.04], 'params substituted, placed at at');
  assert.deepEqual(t.depth, [0.02, 0.025], '$d0 / $d1 from the instance depth');
  const r = N.views.side.find((p) => p.id === 'r_a');
  assert.ok(r.pts.every(([u]) => u <= 0.2 + 1e-9), 'turned 90 degrees and mirrored');
  assert.ok(N.views.side.some((p) => p.id === 'b_4_head') && !N.views.side.some((p) => p.id === 'b_5_head'), '5 copies');
  const ring = N.views.side.filter((p) => /^ring_\d+_head$/.test(p.id));
  assert.equal(ring.length, 8, 'repeat along the body outline');
  assert.ok(ring.every((p) => { const c = p.pts[0]; return c[0] > -0.01 && c[0] < 0.31 && c[1] > -0.01 && c[1] < 0.11; }));
  assert.deepEqual(N.views.side.filter((p) => p.id.startsWith('slat')).map((p) => p.id), ['slat', 'slat_1', 'slat_2']);
  assert.equal(N.stamps.instances, 2 + 5 + 8);
  assert.throws(() => normBlueprint(bp([{ stamp: 'nope', at: [0, 0] }])), /no stamp "nope".*bolt/);
  assert.throws(() => normBlueprint(bp([{ stamp: 'bolt', params: { radius: 1 } }])), /no param "radius".*r, sides/);
  assert.throws(() => normBlueprint(bp([{ stamp: 'tab', params: { len: 0.1 } }], { stamps: { tab: { paths: [{ id: 'a', pts: [[0, 0], ['$wid', 0], [0, 1]], depth: 1 }] } } })), /"\$wid" is not a param/);
  assert.throws(() => normBlueprint(bp([{ stamp: 'bolt', repeat: { n: 2 } }])), /repeat.step/);
});

test('revolve: a round part about the axis, extent from the radius; a revolved cut bores', () => {
  const N = normBlueprint(bp([
    { id: 'barrel', pts: [[0.3, 0.06], [0.45, 0.06], [0.45, 0.08], [0.3, 0.08]], revolve: true, bevel: 0.002, material: 'steel' },
    { id: 'bore', op: 'cut', pts: [[0.44, 0.065], [0.46, 0.065], [0.46, 0.075], [0.44, 0.075]], revolve: true, layer: 1 },
  ]));
  const b = N.views.side.find((p) => p.id === 'barrel');
  assert.deepEqual(b.depth.map((x) => +x.toFixed(6)), [-0.01, 0.01]);
  const { parts } = layerParts(N, 'side');
  const rv = parts.find((p) => p.id === 'barrel');
  assert.equal(rv.type, 'revolve');
  assert.deepEqual(rv.rotate, [90, 0, 0]);
  assert.equal(rv.profile[0][0], 0, 'the profile starts on the axis');
  assert.ok(rv.profile.some(([r]) => Math.abs(r - 0.01) < 1e-9) && rv.profile.length >= 5, 'bevelled corners');
  assert.equal(rv.normals, 'smooth');
  assert.ok(parts.some((p) => p.boolean === 'subtract' && p.target === 'barrel' && p.type === 'revolve'));
  E.run('model_blueprint', { name: 'rv', blueprint: bp([{ id: 'barrel', pts: [[0.3, 0.06], [0.45, 0.06], [0.45, 0.08], [0.3, 0.08]], revolve: { segments: 24 }, material: 'steel' }]), sheet: false });
  const r = E.run('model_build_layers', { name: 'rv' });
  assert.ok(r.size_m[2] > 0.44 && r.size_m[0] >= 0.04 - 1e-6, JSON.stringify(r.size_m));
});

test('round rims, gap, steps and pocket build real geometry', () => {
  const raw = [
    { id: 'grip', pts: [[0.02, 0.02], [0.1, 0.02], [0.1, 0.08], [0.02, 0.08]], depth: 0.05, round: 1, layer: 1 },
    { id: 'panel', pts: [[0.12, 0.02], [0.2, 0.02], [0.2, 0.08], [0.12, 0.08]], depth: 0.046, gap: 0.002, steps: [{ inset: 0.01, rise: 0.002 }], layer: 1 },
    { id: 'tray', pts: [[0.21, 0.02], [0.29, 0.02], [0.29, 0.08], [0.21, 0.08]], depth: 0.046, pocket: { inset: 0.008, depth: 0.003, material: 'core' }, layer: 1 },
  ];
  const N = normBlueprint(bp(raw));
  const { parts } = layerParts(N, 'side');
  const grip = parts.find((p) => p.id === 'grip');
  assert.ok(grip.rim_segments >= 2 && Math.abs(grip.chamfer.h - 0.025) < 1e-5, 'a full round rim');
  const panel = parts.find((p) => p.id === 'panel');
  assert.ok(Math.abs(panel.points[0][0] - 0.121) < 1e-9, 'gap shrinks the outline by gap/2');
  assert.equal(panel.layers.length, 1);
  assert.equal(parts.filter((p) => p.boolean === 'subtract' && p.target === 'tray').length, 2, 'pocket on both faces');
  assert.equal(parts.filter((p) => /^tray_floor/.test(p.id)).length, 2);
  E.run('model_blueprint', { name: 'shapes', blueprint: bp(raw), sheet: false });
  const r = E.run('model_build_layers', { name: 'shapes' });
  assert.ok(r.triangles > 200, `triangles ${r.triangles}`);
});

test('decals: anti-aliased raster, text on both faces reads the right way, wear re-textures a plate', () => {
  const { strokes, w } = textStrokes('AB-1');
  assert.ok(strokes.length >= 6 && w > 3);
  const d = decalRaster(64, 32, [{ pts: [[0, 0], [1, 0], [1, 1], [0, 1]], color: '#ffffff' }], [{ s: 'X', box: [0, 0, 1, 1], color: '#000000' }]);
  const vals = new Set(); for (let i = 0; i < 64 * 32; i++) vals.add(d[i * 4]);
  assert.ok(vals.size > 4, 'edge pixels blend (anti-aliased), not two flat colours');
  const B = bp([{ id: 'name', op: 'decal', pts: [[0.05, 0.03], [0.15, 0.03], [0.15, 0.05], [0.05, 0.05]], text: 'W3C', material: 'label' }, { id: 'stripe', op: 'decal', pts: [[0.2, 0.03], [0.28, 0.03], [0.28, 0.04], [0.2, 0.04]], pattern: 'hazard', material: 'warning' }], { materials: { core: { color: '#30353c', wear: 0.5 } } });
  const N = normBlueprint(B);
  const L = lineParts(N, 'side');
  const dec = L.parts.filter((p) => p.type === 'bp_decal');
  assert.equal(dec.length, 4, 'two decals, both faces of the centred body');
  const t = dec.filter((p) => p.tag === 'name');
  assert.deepEqual(t.map((p) => p.text[0].flip).sort(), [false, true], 'one face flips the text so it reads');
  assert.ok(t[0].px[0] >= 512 && t[0].px[0] <= 1024);
  E.run('model_blueprint', { name: 'dec', blueprint: B, sheet: false });
  E.run('model_build_layers', { name: 'dec' });
  const r = E.run('model_linework', { name: 'dec' });
  assert.equal(r.lines, 2);
  const def = modelDefs(E).get('dec');
  assert.ok(def.parts.some((p) => p.type === 'plate' && p.wear && p.wear.amount === 0.5), 'wear rides on the part');
  assert.ok(def.parts.some((p) => p.type === 'bp_decal'));
  const x = E.run('model_export', { name: 'dec' });
  assert.ok(x, 'exports');
});
