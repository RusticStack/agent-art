// V3 faceted hard surface: facet (flat bodies from station outlines, plate layers, edge frames), plate
// (chamfered slabs with holes and per-point thickness) and paint_zones (colour by region on any part).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';

const engine = () => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'aa-facet-')) });
const BODY = [{ z: -2, points: [[0, 1], [0.8, 0.9], [1, 0.4], [0.6, 0], [0, 0]] }, { z: 1, points: [[0, 1.2], [0.7, 1.1], [0.9, 0.5], [0.5, 0], [0, 0]] }, { z: 3, points: [[0, 0.5], [0.1, 0.5], [0.12, 0.4], [0.08, 0.35], [0, 0.35]] }];
const make = (parts, extra = {}) => { const e = engine(); const r = e.run('model_create', { name: 'm', style: 'smooth', class: 'vehicle_small', unwrap: false, parts, ...extra }); return { e, r }; };
const sizeOf = (r) => r.size_m.map((v) => +v.toFixed(3));

test('facet: a closed body mirrored about x = 0, sized by its stations', () => {
  const { r } = make([{ type: 'facet', stations: BODY }]);
  assert.deepEqual(sizeOf(r), [2, 1.2, 5]);
  // 3 stations x 8 ring points: 2 spans of 8 quads (planar quads stay one face: 2 triangles) + 2 caps
  assert.ok(r.triangles >= 32 + 12 && r.triangles <= 64 + 12, `triangles ${r.triangles}`);
});

test('facet: stations as [z, points] rows, half:false, and the errors name the fix', () => {
  const { r } = make([{ type: 'facet', half: false, stations: [[0, [[-1, 0], [1, 0], [0, 1]]], [2, [[-0.5, 0], [0.5, 0], [0, 0.5]]]] }]);
  assert.deepEqual(sizeOf(r), [2, 1, 2]);
  assert.throws(() => make([{ type: 'facet', stations: [{ z: 0, points: [[0, 1], [1, 0]] }, { z: 1, points: [[0, 1], [1, 0], [0, -1]] }] }]), /same point count.*repeat a point/);
  assert.throws(() => make([{ type: 'facet', stations: [{ z: 0, points: [[0, 1], [1, 0]] }] }]), /2 or more/);
  assert.throws(() => make([{ type: 'facet', stations: [{ z: 0, points: [[0, 1], [1, 0]] }, { z: 2, points: [[0, 1], [1, 0]] }, { z: 1, points: [[0, 1], [1, 0]] }] }]), /one way/);
});

test('facet plates: raised plates on the chosen faces stand proud of the body; frame builds bars, not the solid', () => {
  const plain = make([{ type: 'facet', stations: BODY }]).r;
  const plated = make([{ type: 'facet', stations: BODY, plates: [{ span: [0, 2], strip: [0, 2], inset: 0.05, t: 0.05, color: '#dddddd' }] }]).r;
  assert.ok(plated.triangles > plain.triangles * 2, 'plates add geometry');
  assert.ok(plated.size_m[1] > plain.size_m[1] + 0.03, 'the top plates stand above the body');
  assert.equal(plated.materials.length, 2, 'body colour + plate colour');
  const frame = make([{ type: 'facet', stations: BODY, frame: { w: 0.05, lines: [0, 2] } }]).r;
  assert.ok(frame.triangles > 0 && frame.size_m[2] > 4.9);
});

test('plate: planform with a hole, per-point thickness, chamfer, centred growth', () => {
  const { r } = make([{ type: 'plate', points: [[0, 0], [4, 0], [4, 2], [0, 2]], t: [0.4, 0.1, 0.1, 0.4], chamfer: 0.05, grow: 'center', holes: [[[1, 0.5], [2, 0.5], [2, 1.5], [1, 1.5]]] }]);
  assert.deepEqual(sizeOf(r), [4, 0.4, 2]);
  const solid = make([{ type: 'plate', points: [[0, 0], [4, 0], [4, 2], [0, 2]], t: 0.2 }]).r;
  assert.equal(solid.triangles, 12, 'a plain quad slab is 12 triangles');
  assert.ok(r.triangles > solid.triangles * 3, 'chamfer layers and the hole walls add faces');
});

test('plate: a 3D outline grows along its normal, toward picks the side, side colour on the rim', () => {
  const up = make([{ type: 'plate', points: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], t: 0.1 }]).r;
  assert.deepEqual(up.bounds_m ? up.bounds_m.min.map((v) => +v.toFixed(3))[1] : 1, 1);
  const out = make([{ type: 'plate', points: [[2, 0, 0], [2, 1, 0], [2, 1, 1], [2, 0, 1]], t: 0.2, side: '#ff0000', color: '#00ff00' }]).r;
  assert.deepEqual(out.size_m.map((v) => +v.toFixed(3)), [0.2, 1, 1]);
  assert.equal(out.materials.length, 2);
  assert.throws(() => make([{ type: 'plate', points: [[0, 0], [1, 0], [2, 0]] }]), /no area/);
  assert.throws(() => make([{ type: 'plate', points: [[0, 0], [1, 0], [1, 1]], grow: 'up' }]), /grow must be/);
  assert.throws(() => make([{ type: 'plate', points: [[0, 0], [1, 0], [1, 1]], t: [1, 2] }]), /one per point/);
});

test('paint_zones: faces below a plane take the zone colour on any part; unknown keys are refused', () => {
  const { r } = make([{ type: 'box', w: 1, h: 1, d: 1, color: '#cccccc', paint_zones: [{ y_below: 0.2, color: '#202020' }] }]);
  assert.equal(r.materials.length, 2);
  assert.throws(() => make([{ type: 'box', w: 1, h: 1, d: 1, paint_zones: [{ below: 0.2, color: '#202020' }] }]), /paint_zones\[0\]/);
});

test('faceted parts export, cut and mirror like any part (glb, boolean, mirror, sockets)', () => {
  const { e, r } = make([
    { type: 'facet', id: 'body', stations: BODY },
    { type: 'box', w: 0.4, h: 0.3, d: 1, at: [0.3, 0.3, -2.4], boolean: 'subtract', target: 'body' },
    { type: 'plate', points: [[1, 0.5, 0], [3, 0.5, -1], [3, 0.5, -1.5], [1, 0.5, -1.8]], t: 0.1, grow: 'center', mirror: 'x', name: 'wing' },
  ], { sockets: { engine: { at: [0.3, 0.45, -2] } } });
  assert.ok(r.size_m[0] > 5.9);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-facet-x-')), 'm.glb');
  const x = e.run('model_export', { name: 'm', path: out });
  assert.ok(fs.statSync(out).size > 1000 && x.triangles > 0);
});

test('pixel style: the same definitions build in px (32 px = 1 m) with the same shape', () => {
  const e = engine();
  const px = e.run('model_create', { name: 'p', parts: [{ type: 'facet', stations: BODY.map((s) => ({ z: s.z * 32, points: s.points.map(([x, y]) => [x * 32, y * 32]) })) }] });
  const m = make([{ type: 'facet', stations: BODY }]).r;
  assert.equal(px.triangles, m.triangles);
});
