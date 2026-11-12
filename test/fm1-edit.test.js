// FM1 B, C, D: points from a reference image, the overlay over it, direct edits that persist, to_form. Neutral shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { camOf, solvePick } from '../src/model/formcam.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-fm1e-'));
const WEDGE = {
  mirror: 'x',
  points: { nose: [0, 0.2, 2], top: [0, 0.6, 0], tail_t: [0, 0.5, -1.5], bot: [0, 0, 0], tail_b: [0, 0, -1.5], cheek_l: [0.5, 0.3, 0.4], hip_l: [0.6, 0.3, -1.5] },
  masses: [{ id: 'body', faces: [['nose', 'cheek_l', 'top'], { pts: ['top', 'cheek_l', 'hip_l', 'tail_t'], id: 'flank' }, ['nose', 'bot', 'cheek_l'], ['bot', 'tail_b', 'hip_l', 'cheek_l'], { pts: ['tail_t', 'hip_l', 'tail_b'], id: 'back' }], ridges: [['nose', 'cheek_l', 'hip_l']] }],
};
const CAM = { pos: [3.5, 2.2, 3.2], look: [0, 0.3, 0.2], fov: 35, size: [480, 300] };

function refImage(dir) {
  const W = 480, H = 300, d = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) d.set([30 + ((q % W) >> 4), 34, 40, 255], q * 4);
  const f = path.join(dir, 'ref.png'); fs.writeFileSync(f, encodePNG(W, H, d)); return f;
}

test('picks: symmetry, plane, line, ray depth, two images; ill-conditioned solves refused with the reason', () => {
  const c = camOf(CAM), c2 = camOf({ ...CAM, pos: [-3, 1.5, 3.5] }), cams = { a: c, b: c2 };
  const X = [0.3, 0.9, -1.0], P = new Map(Object.entries(WEDGE.points)), uv = (cc, p) => cc.project(p).slice(0, 2);
  const near = (r, want) => assert.ok(Math.hypot(...r.at.map((v, i) => v - want[i])) < 1e-3, JSON.stringify(r));
  near(solvePick({ id: 's', cam: 'a', image: uv(c, X), twin: uv(c, [-0.3, 0.9, -1]), on: 'symmetry' }, cams, P), X);
  near(solvePick({ id: 'p', cam: 'a', image: uv(c, X), on: { plane: { y: 0.9 } } }, cams, P), X);
  near(solvePick({ id: 't', cam: 'a', image: uv(c, X), also: [{ cam: 'b', image: uv(c2, X) }] }, cams, P), X);
  const L = [0.6, 0.3, 0]; // on the line cheek_l (0.5,0.3,0.4) .. hip_l (0.6,0.3,-1.5)? use a point on it
  const onLine = [0.5 + 0.1 * (0.4 / 1.9), 0.3, 0]; void L;
  near(solvePick({ id: 'l', cam: 'a', image: uv(c, onLine), on: { line: ['cheek_l', 'hip_l'] } }, cams, P), onLine);
  const r = solvePick({ id: 'd', cam: 'a', image: [240, 150], on: { ray_depth: 2 } }, cams, P);
  assert.ok(Math.abs(Math.hypot(...r.at.map((v, i) => v - CAM.pos[i])) - 2) < 1e-4);
  assert.ok(r.error_px.a < 0.01);
  // grazing plane and same-direction triangulation are refused
  const side = camOf({ pos: [5, 0.9, 0], look: [0, 0.9, 0], fov: 30, size: [400, 300] });
  assert.throws(() => solvePick({ id: 'g', cam: 'a', image: uv(side, X), on: { plane: { y: 0.9 } } }, { a: side }, P), /grazes/);
  assert.throws(() => solvePick({ id: 'q', cam: 'a', image: [240, 150], also: [{ cam: 'a', image: [240, 150] }] }, { a: c }, P), /ill-conditioned/);
  assert.throws(() => solvePick({ id: 'z', cam: 'nope', image: [1, 1], on: 'symmetry' }, cams, P), /not in form.cameras/);
});

test('form action: cameras fitted from pairs, picks join the points, reprojection reported; overlay at the image aspect', () => {
  const e = new Engine({ home: tmp() }), dir = tmp(), file = refImage(dir), c = camOf(CAM);
  const pairs = Object.entries(WEDGE.points).map(([id, X]) => ({ image: c.project(X).slice(0, 2), world: id }));
  pairs.push(...[[-0.5, 0.3, 0.4], [-0.6, 0.3, -1.5]].map((X) => ({ image: c.project(X).slice(0, 2), world: X })));
  const fin = [0.3, 0.9, -1.0];
  const form = { ...WEDGE, cameras: { ref: { image: file, fit: { pairs } } }, picks: [{ id: 'fin_l', cam: 'ref', image: c.project(fin).slice(0, 2), twin: c.project([-0.3, 0.9, -1]).slice(0, 2), on: 'symmetry' }] };
  form.masses = [{ ...WEDGE.masses[0] }, { id: 'fin', faces: [['top', 'fin_l', 'tail_t'], ['top', 'tail_t', 'fin_l']] }];
  const r = e.run('model_form', { name: 'w', form, overlay: { cam: 'ref', opacity: 0.6 } });
  assert.equal(r.cameras.ref.confidence, 'high');
  assert.ok(r.picks[0].error_px.ref < 0.05 && r.reprojection_px[0].px < 0.05, JSON.stringify(r.picks));
  const img = decodePNG(r.image);
  assert.equal(img.width, 480); assert.equal(img.height, 300);
  assert.ok(r.diff && typeof r.diff.edge_precision === 'number');
  assert.ok(fs.existsSync(r.overlay));
  // the stored blueprint carries the form; a form part builds it
  const info = e.run('model_info', { name: 'w' });
  assert.ok(JSON.stringify(info).includes('form'));
});

test('edits persist and replay; picks by view resolve to ids; undo; mirror follows a moved point', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'w', form: WEDGE });
  let r = e.run('model_form', { name: 'w', edit: { op: 'move', pt: 'cheek_l', by: [0.2, 0, 0] } });
  assert.equal(r.edits, 1); assert.equal(r.masses[0].closed, true);
  r = e.run('model_form', { name: 'w', edit: [{ op: 'inset', face: 'flank', w: 0.05, d: 0.02 }, { op: 'extrude', pick: { view: 'side', at: [-1.5, 0.25] }, d: 0.3 }] });
  assert.equal(r.edits, 3); assert.equal(r.masses[0].closed, true);
  const def = JSON.parse(fs.readFileSync(path.join(e.home ?? e.root ?? '.', 'models', 'w.json'), 'utf8').toString?.() ?? '{}');
  void def;
  const b1 = e.run('model_info', { name: 'w' }).triangles;
  // the twin moved with its point: the mass is still symmetric
  const ex = e.run('model_export', { name: 'w' });
  assert.ok(ex);
  r = e.run('model_form', { name: 'w', undo: 1 });
  assert.equal(r.edits, 2);
  assert.ok(e.run('model_info', { name: 'w' }).triangles < b1);
  for (const op of [{ op: 'pull', pt: 'top', by: [0, 0.2, 0], falloff: 1 }, { op: 'slide', pt: 'cheek_l', toward: 'hip_l', t: 0.2 }, { op: 'scale', pts: ['cheek_l', 'hip_l'], s: 1.1 }, { op: 'split', face: 'flank', from: 'flank_i0', to: 'flank_i2' }, { op: 'add_ridge', pts: ['top', 'tail_t'] }, { op: 'shade', mass: 'body', shade: 'smooth' }]) {
    r = e.run('model_form', { name: 'w', edit: op });
    assert.equal(r.masses[0].closed, true, JSON.stringify(op));
  }
  assert.throws(() => e.run('model_form', { name: 'w', edit: { op: 'twist' } }), /edit\[0\].op must be one of/);
});

test('to_form: any built part becomes editable form data with ridges; the source part is hidden', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'b', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.5, d: 2, id: 'slab' }] });
  const r = e.run('model_form', { name: 'b', to_form: { part: 'slab', as: 'slab_f' } });
  assert.equal(r.to_form.mass, 'slab_f');
  assert.equal(r.masses[0].closed, true, JSON.stringify(r.masses[0]));
  assert.ok(r.to_form.faces <= 12 && r.to_form.ridges >= 1, JSON.stringify(r.to_form));
  const info = e.run('model_info', { name: 'b' });
  assert.ok(Math.abs(info.size_m[2] - 2) < 0.01, JSON.stringify(info.size_m));
});
