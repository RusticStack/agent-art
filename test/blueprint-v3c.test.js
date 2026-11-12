// V3c: the target look tools: faceted sculpt (build_hull mode "facets"), per-surface shading, real recesses / plates /
// grooves on a skin, the blueprint design review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-v3c-'));
const engine = () => new Engine({ home: tmp() });
const SECTIONED = {
  units: 'm',
  views: {
    top: { paths: [{ id: 'body', pts: [[-4, -0.9], [-1, -1.1], [2, -0.8], [4.5, 0], [2, 0.8], [-1, 1.1], [-4, 0.9]] }, { id: 'pod', pts: [[-3, 2.2], [0.5, 2.2], [1, 2.6], [0.5, 3.0], [-3, 3.0]] }] },
    side: { paths: [{ id: 'body', pts: [[-4, 0.2], [4.5, 0.5], [3, 0.9], [0, 1.5], [-4, 1.3]] }, { id: 'pod', pts: [[-3, 0.3], [1, 0.6], [0.5, 1.2], [-3, 1.2]] }] },
  },
  sections: {
    body: [{ z: -4, pts: [[0, 1], [-0.8, 0.7], [-1, 0], [-0.7, -0.9], [0.7, -0.9], [1, 0], [0.8, 0.7]], crease: [2, 5] }, { z: 4, pts: [[0, 1], [-0.6, 0.6], [-1, 0], [-0.5, -1], [0.5, -1], [1, 0], [0.6, 0.6]], crease: [2, 5] }],
    pod: [{ z: -3, shape: 'ngon', n: 6 }, { z: 1, shape: 'ellipse' }],
  },
};
const ious = (r) => Object.fromEntries(r.views.filter((v) => v.iou !== undefined).map((v) => [v.view, v.iou]));

test('build_hull facets: the sculpted skin as big flat facets, inside the drawing, size by facet, deterministic', () => {
  const e = engine();
  const part = (facet) => ({ type: 'build_hull', blueprint: SECTIONED, path: ['body', { id: 'pod', blend: 0.4 }], voxel: 0.1, mode: 'facets', facet });
  const big = e.run('model_create', { name: 'fa', style: 'smooth', unwrap: false, parts: [part(1.2)] });
  const small = e.run('model_create', { name: 'fb', style: 'smooth', unwrap: false, parts: [part(0.5)] });
  assert.match(big.parts[0].notes.join(' '), /build_hull facets: body, pod.*facets about 1\.2 m; shade flat/);
  assert.ok(big.triangles < small.triangles, `${big.triangles} vs ${small.triangles}`);
  assert.ok(big.triangles >= 20 && big.triangles < 300, `facet 1.2 m: ${big.triangles} triangles`);
  const x = ious(e.run('model_compare', { name: 'fb' }));
  assert.ok(x.side >= 0.9 && x.top >= 0.88, JSON.stringify(x));
  const again = e.run('model_create', { name: 'fc', style: 'smooth', unwrap: false, parts: [part(1.2)] });
  assert.equal(again.triangles, big.triangles);
  // mode "facets" without facet: 1 m
  const dflt = e.run('model_create', { name: 'fd', style: 'smooth', unwrap: false, parts: [{ ...part(undefined), facet: undefined }] });
  assert.match(dflt.parts[0].notes.join(' '), /facets about 1 m/);
});

test('shade per part: flat | smooth | auto on sculpt and build_hull; a bad value names the three', () => {
  const e = engine();
  for (const shade of ['flat', 'smooth', 'auto']) {
    const r = e.run('model_create', { name: `s_${shade}`, style: 'smooth', unwrap: false, parts: [{ type: 'sculpt', voxel: 0.1, shade, crease: 35, shapes: [{ kind: 'ellipsoid', r: [0.6, 0.4, 2] }, { kind: 'box', size: [0.5, 0.5, 0.8], at: [0, 0.4, 0.6], op: 'cut' }] }] });
    assert.match(r.parts[0].notes.join(' '), new RegExp(`shade ${shade}`));
  }
  assert.throws(() => e.run('model_create', { name: 'sx', style: 'smooth', parts: [{ type: 'sculpt', shade: 'faceted', shapes: [{ kind: 'ellipsoid', r: [1, 1, 1] }] }] }), /shade must be "flat".*"smooth".*"auto"/);
  const h = e.run('model_create', { name: 'sh', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: SECTIONED, path: 'body', mode: 'smooth', shade: 'auto' }] });
  assert.match(h.parts[0].notes.join(' '), /shade auto/);
});

test('form "views": the visual hull of the drawing as a sculpted skin (facets), every silhouette close to its drawing', () => {
  const e = engine();
  const BP = { units: 'm', views: {
    top: { paths: [{ id: 'ship', pts: [[-4, -3], [-1, -3], [-1, -0.8], [4, 0], [-1, 0.8], [-1, 3], [-4, 3], [-3, 0]] }] },
    side: { paths: [{ id: 'ship', pts: [[-4, 0], [4, 0.3], [0, 1.2], [-4, 1]] }] },
    front: { paths: [{ id: 'ship', pts: [[-3, 0.1], [3, 0.1], [3, 0.6], [0.6, 1.2], [-0.6, 1.2], [-3, 0.6]] }] },
  } };
  const r = e.run('model_create', { name: 'v', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'ship', form: 'views', mode: 'facets', facet: 0.6, soften: 0.1, voxel: 0.08 }] });
  assert.match(r.parts[0].notes.join(' '), /sculpt: 1 shapes/); // V3d: the views mass is one compound shape
  const x = ious(e.run('model_compare', { name: 'v' }));
  for (const v of ['top', 'side', 'front']) assert.ok(x[v] >= 0.9, JSON.stringify(x));
  // V3d: a views mass on any path (it was first-path only)
  assert.ok(e.run('model_create', { name: 'v2', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: ['ship', { id: 'ship', form: 'views', blend: 0.1 }], mode: 'facets', voxel: 0.12 }] }).triangles > 0);
});

test('from_image: size_m scales the traced object to a known length, centred; flip mirrors; holes:false drops holes', async () => {
  const { traceImage } = await import('../src/model/blueprint.js');
  const W = 60, H = 30, data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, inObj = x >= 10 && x < 50 && y >= 10 && y < 20 && !(x >= 20 && x < 24 && y >= 13 && y < 17);
    data.set(inObj ? [220, 220, 220, 255] : [0, 0, 0, 255], o);
  }
  const [p] = traceImage({ width: W, height: H, data }, { size_m: 8, flip: 'u', min_area_px: 4, simplify_px: 0.5 });
  const us = p.pts.map((q) => q[0]), vs = p.pts.map((q) => q[1]);
  assert.ok(Math.abs(Math.max(...us) - Math.min(...us) - 8) < 1e-6 && Math.abs(Math.max(...us) + Math.min(...us)) < 1e-6, JSON.stringify([Math.min(...us), Math.max(...us)]));
  assert.ok(Math.abs(Math.max(...vs) + Math.min(...vs)) < 1e-6);
  assert.equal(p.holes.length, 1);
  assert.ok(p.holes[0].every(([u]) => u > 0), 'the hole near the left edge lands right after flip u');
  const [q] = traceImage({ width: W, height: H, data }, { size_m: 8, holes: false, min_area_px: 4 });
  assert.equal(q.holes, undefined);
});
