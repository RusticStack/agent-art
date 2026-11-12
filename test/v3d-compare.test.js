// V3d: compare extensions: inner-edge agreement, robust photo fit, perspective camera fit. Neutral made-up shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG } from '../src/png.js';
import { build_hull } from '../src/model/buildhull.js';
import { meshTris3, silhouetteImage, featureSegs, cleanMask } from '../src/model/compare2.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-v3d-'));
const engine = () => new Engine({ home: tmp() });
// an asymmetric neutral mass: a wedge with a fin on one side (no mirror ambiguity in a perspective fit)
const BP = { units: 'm', views: {
  top: { paths: [{ id: 'body', pts: [[-3, -1.2], [2.5, -0.6], [3.2, 0], [2.5, 0.6], [-3, 1.6], [-2, 0.4]] },
    { id: 'hatch', op: 'cut', pts: [[-2.2, -0.4], [-1.2, -0.4], [-1.2, 0.3], [-2.2, 0.3]], depth: [0, 2], sink: 0.1 },
    { id: 'seam', op: 'groove', pts: [[0.6, -0.6], [0.6, 0.6]], open: true, depth: [0, 2], w: 0.05 }] },
  side: { paths: [{ id: 'body', pts: [[-3, 0], [3.2, 0.2], [1, 0.9], [-1, 1.6], [-3, 1.1]] }] },
} };

test('compare: inner-edge agreement per view; real recesses and grooves raise the recall against the drawing', () => {
  const e = engine();
  const mk = (name, layers) => e.run('model_create', { name, style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'body', ...(layers ? { layers: { step: 0.15 } } : {}) }] });
  mk('plain', false); mk('detail', true);
  const top = (n) => e.run('model_compare', { name: n, blueprint: BP }).views.find((v) => v.view === 'top');
  const a = top('plain'), b = top('detail');
  for (const r of [a, b]) for (const k of ['f1', 'precision', 'recall']) assert.ok(r.edges[k] >= 0 && r.edges[k] <= 1, JSON.stringify(r.edges));
  assert.ok(b.edges.recall > a.edges.recall + 0.2, `${a.edges.recall} -> ${b.edges.recall}`);
  assert.ok(typeof b.edges.hint === 'string');
  assert.ok(!('_frame' in b) && !('_A' in b));
  // edges:false skips it
  assert.equal(e.run('model_compare', { name: 'detail', blueprint: BP, edges: false }).views[0].edges, undefined);
});

test('compare image: specks dropped, scale and offset searched by IoU', () => {
  const e = engine(), dir = tmp();
  e.run('model_create', { name: 'w', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'body' }] });
  // the side silhouette drawn off-centre with a speck and a margin: the box fit alone is thrown off by the speck
  const W = 320, H = 200, data = new Uint8ClampedArray(W * H * 4);
  const side = BP.views.side.paths[0].pts, inside = (u, v) => { let c = false; for (let i = 0, j = side.length - 1; i < side.length; j = i++) if ((side[i][1] > v) !== (side[j][1] > v) && u < ((side[j][0] - side[i][0]) * (v - side[i][1])) / (side[j][1] - side[i][1]) + side[i][0]) c = !c; return c; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x - 150) / 40, v = (150 - y) / 40, speck = x >= 300 && x < 306 && y >= 10 && y < 16;
    data.set(inside(u, v) || speck ? [200, 205, 210, 255] : [30, 32, 36, 255], (y * W + x) * 4);
  }
  const file = path.join(dir, 'side.png');
  fs.writeFileSync(file, encodePNG(W, H, data));
  const r = e.run('model_compare', { name: 'w', image: file, views: ['side'] }).views[0];
  assert.ok(r.iou >= 0.93, JSON.stringify(r));
  assert.match(r.fit.method, /box/);
  const M = new Uint8Array(100); for (let q = 0; q < 50; q++) M[q] = 1; M[99] = 1; // a big region and a 1-px speck
  assert.equal(cleanMask(M, 10, 10)[99], 0);
});

test('compare perspective: fits yaw / pitch / fov to a perspective silhouette, reports regions and a preview view', () => {
  const e = engine(), dir = tmp();
  e.run('model_create', { name: 'p', style: 'smooth', unwrap: false, parts: [{ type: 'build_hull', blueprint: BP, path: 'body' }] });
  const tex = (ref) => ({ key: String(ref), name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([1, 1, 1, 255]) });
  const T = meshTris3(build_hull({ blueprint: BP, path: 'body' }, { tex, getModel: () => null }), 32);
  assert.ok(featureSegs(T).length > 0);
  const truth = { yaw: 40, pitch: 25, fov: 35, dist: 9 };
  const img = silhouetteImage(T, truth, 360, 240);
  const file = path.join(dir, 'persp.png');
  fs.writeFileSync(file, encodePNG(img.width, img.height, img.data));
  const r = e.run('model_compare', { name: 'p', image: file, perspective: true });
  assert.ok(r.iou >= 0.88, JSON.stringify({ iou: r.iou, camera: r.camera }));
  const dy = Math.abs(((r.camera.yaw - truth.yaw + 540) % 360) - 180);
  assert.ok(dy <= 15 && Math.abs(r.camera.pitch - truth.pitch) <= 15, JSON.stringify(r.camera));
  assert.equal(r.preview_view.perspective, true);
  assert.ok(Array.isArray(r.regions) && fs.existsSync(r.overlay));
  assert.throws(() => e.run('model_compare', { name: 'p', perspective: true, image: { side: file } }), /perspective:true needs image:"<png path>"/);
});
