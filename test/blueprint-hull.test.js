// V3b blueprint hulls: build_hull (faceted views intersection, section loft with crease lines, blended skins),
// blueprint sections, the sculpt part and the compare action (silhouette IoU against the drawing or an image).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG } from '../src/png.js';
import { sampleSection } from '../src/model/hullsec.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bphull-'));
const engine = () => new Engine({ home: tmp() });
const BP = {
  units: 'm',
  views: {
    top: { paths: [{ id: 'hull', pts: [[-4, -1.2], [2, -1.0], [4, 0], [2, 1.0], [-4, 1.2]] }] },
    side: { paths: [{ id: 'hull', pts: [[-4, 0], [4, 0.4], [3, 0.9], [0, 1.4], [-4, 1.2]] }, { id: 'slot', op: 'cut', pts: [[-1, 1.0], [1, 1.0], [1, 1.6], [-1, 1.6]], depth: 0.8 }] },
    front: { paths: [{ id: 'hull', pts: [[-1.2, 0.5], [0, 0], [1.2, 0.5], [0, 1.4]] }] },
  },
};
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

test('build_hull faceted: the intersection of the views matches every drawing', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'f', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'hull' }] });
  assert.ok(r.triangles > 20 && r.triangles < 2000, `triangles ${r.triangles}`);
  assert.deepEqual(r.size_m.map((v) => +v.toFixed(2)), [2.4, 1.4, 8]);
  const c = e.run('model_compare', { name: 'f' });
  for (const [v, x] of Object.entries(ious(c))) assert.ok(x >= 0.98, `${v} iou ${x}`);
  assert.ok(fs.existsSync(c.overlay) && Buffer.isBuffer(c.image));
});

test('build_hull cuts: a cut path carves its depth and compare names the region', () => {
  const e = engine();
  e.run('model_create', { name: 'c', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'hull', cuts: ['slot'] }] });
  const c = e.run('model_compare', { name: 'c', views: ['side'] });
  const side = c.views[0];
  // the slot cuts through the narrow ridge, so the side silhouette loses a notch the drawing (hull) still has
  assert.ok(side.iou < 0.99 && side.iou > 0.85, `iou ${side.iou}`);
  assert.equal(side.regions[0].what, 'model missing here');
  assert.ok(side.regions[0].z[0] >= -1.2 && side.regions[0].z[1] <= 1.2, JSON.stringify(side.regions[0]));
});

test('build_hull smooth: sections loft inside the outlines, crease points become feature lines', () => {
  const e = engine();
  const r = e.run('model_create', { name: 's', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: SECTIONED, path: ['body', 'pod'], samples: 32, around: 32 }] });
  const notes = r.parts[0].notes.join(' ');
  assert.match(notes, /body: \d+ stations x 32 around, 2 crease lines/);
  const c = e.run('model_compare', { name: 's' });
  const x = ious(c);
  assert.ok(x.side >= 0.97 && x.top >= 0.97, JSON.stringify(x));
  // deterministic
  const r2 = e.run('model_create', { name: 's2', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: SECTIONED, path: ['body', 'pod'], samples: 32, around: 32 }] });
  assert.equal(r2.triangles, r.triangles);
});

test('sections: samples land on crease points, counter-clockwise from the top centre', () => {
  const s = sampleSection({ pts: [[0, 1], [-1, 0], [0, -1], [1, 0]], crease: [1, 3] }, 16);
  assert.equal(s.pts.length, 16);
  assert.equal(s.creases, 2);
  const idx = s.crease.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  for (const i of idx) assert.ok(Math.abs(Math.abs(s.pts[i][0]) - 1) < 1e-6, JSON.stringify(s.pts[i]));
  assert.ok(s.pts[0][1] > 0.99 && Math.abs(s.pts[0][0]) < 0.05);
  assert.throws(() => sampleSection({ pts: [[0, 1], [1, 0], [0, -1]], crease: [7] }), /not a point index/);
  assert.throws(() => sampleSection({ shape: 'blob' }), /ellipse, superellipse, rect or ngon/);
});

test('build_hull blend: one sculpted skin with fillets, within the drawing', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'b', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: SECTIONED, path: ['body', { id: 'pod', blend: 0.4 }], voxel: 0.1 }] });
  assert.match(r.parts[0].notes.join(' '), /sculpt: 2 shapes/);
  const x = ious(e.run('model_compare', { name: 'b' }));
  assert.ok(x.side >= 0.93 && x.top >= 0.9, JSON.stringify(x));
});

test('sculpt: smooth union, cut and custom normals; errors name the fix', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'k', style: 'smooth', unwrap: false, parts: [{ type: 'sculpt', voxel: 0.08, shapes: [{ kind: 'ellipsoid', r: [0.6, 0.4, 2] }, { kind: 'capsule', from: [0, 0, 0], to: [1.8, -0.2, -1], r: 0.2, mirror: 'x', blend: 0.3, color: '#c04040' }, { kind: 'box', size: [0.5, 0.5, 0.8], at: [0, 0.4, 0.6], op: 'cut', blend: 0.05 }] }] });
  assert.ok(r.triangles > 100 && r.triangles < 20000, `${r.triangles}`);
  assert.ok(r.size_m[0] > 3.5 && r.size_m[0] < 4.2, JSON.stringify(r.size_m));
  assert.throws(() => e.run('model_create', { name: 'k2', style: 'smooth', parts: [{ type: 'sculpt', shapes: [{ kind: 'box', op: 'cut' }] }] }), /shapes\[0\] must be op "add"/);
  assert.throws(() => e.run('model_create', { name: 'k3', style: 'smooth', parts: [{ type: 'sculpt', shapes: [{ kind: 'torus' }] }] }), /kind must be one of/);
  assert.throws(() => e.run('model_create', { name: 'k4', style: 'smooth', parts: [{ type: 'build_hull', blueprint: { units: 'm', views: { side: { paths: [{ id: 'h', pts: [[0, 0], [1, 0], [1, 1]] }] } } }, path: 'h' }] }), /at least two views/);
});

test('compare against an image: auto-fit, mirrored when that fits better', () => {
  const e = engine(), dir = tmp();
  e.run('model_create', { name: 'w', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'hull' }] });
  // the side silhouette drawn into a PNG at 40 px per metre, nose to the LEFT (mirrored), on a white backdrop
  const W = 400, H = 120, d = new Uint8ClampedArray(W * H * 4).fill(255);
  const P = BP.views.side.paths[0].pts.map(([u, v]) => [200 - u * 40, 100 - v * 40]);
  const inside = (x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(x + 0.5, y + 0.5)) d.set([30, 30, 30, 255], (y * W + x) * 4);
  const file = path.join(dir, 'side.png');
  fs.writeFileSync(file, encodePNG(W, H, d));
  const c = e.run('model_compare', { name: 'w', image: file, views: ['side'] });
  assert.ok(c.views[0].iou >= 0.95, JSON.stringify(c.views[0]));
  assert.equal(c.views[0].fit.flipped, true);
  assert.ok(Math.abs(c.views[0].fit.m_per_px - 0.025) < 0.002, JSON.stringify(c.views[0].fit));
  assert.throws(() => e.run('model_compare', { name: 'w', image: path.join(dir, 'x.gif'), views: ['side'] }), /must be a PNG or JPEG/); // FM1: JPEG references are read now
});

test('build_hull layers: plates, recesses and lines laid onto the skin; mirror; no bridge between masses; misses named', () => {
  const e = engine();
  const bp = JSON.parse(JSON.stringify(SECTIONED));
  bp.views.top.paths.push(
    { id: 'plate', pts: [[-2, -0.4], [1, -0.4], [1, 0.4], [-2, 0.4]], depth: [1, 3], t: 0.03 },
    { id: 'step', pts: [[-1.5, -0.2], [0.5, -0.2], [0.5, 0.2], [-1.5, 0.2]], depth: [1, 3], t: 0.03, layer: 1 },
    { id: 'bay', op: 'cut', pts: [[2, -0.2], [3, -0.2], [3, 0.2], [2, 0.2]], depth: [1, 3] },
    { id: 'seam', op: 'line', pts: [[-3, -0.01], [3, -0.01], [3, 0.01], [-3, 0.01]], depth: [1, 3], material: 'emissive' },
    // spans the body and the pod: it must not bridge the gap between them
    { id: 'bridge', pts: [[-2, 0.3], [0, 0.3], [0, 2.8], [-2, 2.8]], depth: [1, 3] },
    { id: 'nowhere', pts: [[10, 0], [11, 0], [11, 1]], depth: [1, 3] },
  );
  bp.views.side.paths.push({ id: 'flank', pts: [[-2, 0.6], [1, 0.6], [1, 1.0], [-2, 1.0]], depth: [0.2, 1.5], mirror: true });
  const plain = e.run('model_create', { name: 'p0', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: bp, path: 'body', samples: 24, around: 24 }] });
  const r = e.run('model_create', { name: 'p1', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: bp, path: 'body', samples: 24, around: 24, layers: { step: 0.3 } }] });
  const note = r.parts[0].notes.join(' ');
  assert.match(note, /layers: 6 of 7 paths placed \(tried per view: side 1, top 6\)/, note);
  assert.match(note, /nowhere: nothing of the skin under it/);
  assert.ok(r.triangles > plain.triangles + 100, `${plain.triangles} -> ${r.triangles}`);
  // plates stand on the skin: the model grows by about t + lift on top, not by the 2 m gap to the pod
  assert.ok(r.size_m[1] - plain.size_m[1] < 0.12 && r.size_m[1] - plain.size_m[1] > 0.01, `${plain.size_m} -> ${r.size_m}`);
  assert.ok(Math.abs(r.size_m[0] - plain.size_m[0]) < 0.12, `${plain.size_m} -> ${r.size_m}`);
});

test('compare reads a blueprint file and says what to fix', () => {
  const e = engine(), file = path.join(tmp(), 'bp.json');
  fs.writeFileSync(file, JSON.stringify(BP));
  e.run('model_create', { name: 'g', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: file, path: 'hull', mode: 'smooth', section: 'round', round: 1 }] });
  const c = e.run('model_compare', { name: 'g' });
  const x = ious(c);
  // a round section is not the drawn diamond front: compare points at the front view
  assert.ok(x.side > 0.97 && x.top > 0.97 && x.front < 0.9, JSON.stringify(x));
  assert.match(c.next, /front view/);
  assert.throws(() => e.run('model_create', { name: 'g2', style: 'smooth', parts: [{ type: 'build_hull', blueprint: path.join(path.dirname(file), 'none.json'), path: 'hull' }] }), /blueprint not found/);
});
