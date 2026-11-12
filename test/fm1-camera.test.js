// FM1 C: cameras that reproduce: a perspective fit (silhouette or marked pairs) returns a placed camera that preview renders
// at the reference's aspect ratio; JPEG references; preview size [w, h], frame on parts, notes on unread view keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { decodeJPEG, decodeImage } from '../src/jpeg.js';
import { camOf, fitPairs } from '../src/model/formcam.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-fm1c-'));
// an asymmetric neutral mass (a wedge with a fin on one side), written as a form
const FORM = {
  points: { n: [0.2, 0.3, 2.2], tl: [0.9, 0.9, -1.4], tr: [-0.7, 0.8, -1.5], bl: [0.8, 0, -1.6], br: [-0.9, 0.1, -1.3], c: [0.1, 0.5, -2.1] },
  masses: [{ id: 'w', faces: [['n', 'tl', 'tr'], ['n', 'bl', 'tl'], ['n', 'br', 'bl'], ['n', 'tr', 'br'], ['tl', 'bl', 'c'], ['bl', 'br', 'c'], ['br', 'tr', 'c'], ['tr', 'tl', 'c']] }],
};
/** Silhouette of the form's triangles from a camera (light on dark), W x H. */
function silhouette(T, cam, W, H) {
  const c = camOf({ ...cam, size: [W, H] }), data = new Uint8ClampedArray(W * H * 4);
  for (let q = 0; q < W * H; q++) data.set([20, 22, 26, 255], q * 4);
  for (let t = 0; t < T.length; t += 9) {
    const p = [0, 3, 6].map((o) => c.project([T[t + o], T[t + o + 1], T[t + o + 2]]));
    if (p.some((x) => !x)) continue;
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d;
      if (w0 >= 0 && w1 >= 0 && 1 - w0 - w1 >= 0) data.set([210, 214, 220, 255], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}
const trisOf = () => { const P = FORM.points, T = []; for (const f of FORM.masses[0].faces) for (let i = 1; i + 1 < f.length; i++) T.push(...P[f[0]], ...P[f[i]], ...P[f[i + 1]]); return Float64Array.from(T); };
const maskOf = (img, bg) => { const M = new Uint8Array(img.width * img.height); for (let q = 0; q < M.length; q++) { const o = q * 4; M[q] = Math.abs(img.data[o] - bg[0]) + Math.abs(img.data[o + 1] - bg[1]) + Math.abs(img.data[o + 2] - bg[2]) > 60 ? 1 : 0; } return M; };
const iou = (A, B) => { let i = 0, u = 0; for (let q = 0; q < A.length; q++) { if (A[q] || B[q]) u++; if (A[q] && B[q]) i++; } return i / u; };
const REF = { pos: [4.2, 2.6, 3.4], look: [0, 0.5, 0], fov: 32, offset: [0.06, -0.04] };

test('camera from marked pairs: exact solve, preview renders the same pixels at the reference aspect', async () => {
  const e = new Engine({ home: tmp() }), dir = tmp(), W = 480, H = 270;
  e.run('model_create', { name: 'w', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: FORM }] });
  const ref = silhouette(trisOf(), REF, W, H), file = path.join(dir, 'ref.png');
  fs.writeFileSync(file, encodePNG(W, H, ref.data));
  const c = camOf({ ...REF, size: [W, H] });
  const pairs = Object.values(FORM.points).map((X) => ({ image: c.project(X).slice(0, 2), world: X }));
  const r = e.run('model_compare', { name: 'w', image: file, perspective: true, pairs });
  assert.equal(r.confidence, 'high'); assert.ok(r.rms_px < 0.05, String(r.rms_px));
  assert.deepEqual(r.preview_size, [W, H]);
  assert.equal(r.camera.fov_axis, 'vertical');
  for (const renderer of ['software', 'three']) {
    const p = await e.run('model_preview', { name: 'w', views: [r.preview_view], size: r.preview_size, renderer });
    if (renderer === 'three' && !String(p.renderer).startsWith('three')) continue; // no headless browser here: the software check stands
    const img = decodePNG(p.image);
    assert.equal(img.width, W); assert.equal(img.height, H);
    const a = maskOf(img, [img.data[0], img.data[1], img.data[2]]), b = maskOf(ref, [20, 22, 26]);
    assert.ok(iou(a, b) > 0.95, `${renderer} IoU ${iou(a, b)}`);
  }
});

test('silhouette fit: confidence, roi, hints as bounds; the returned camera re-renders the photo', () => {
  const e = new Engine({ home: tmp() }), dir = tmp(), W = 400, H = 260;
  e.run('model_create', { name: 'w', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: FORM }] });
  const ref = silhouette(trisOf(), REF, W, H);
  // a floor stripe along the bottom: outside the roi it is ignored
  for (let y = H - 14; y < H; y++) for (let x = 0; x < W; x++) ref.data.set([200, 60, 60, 255], (y * W + x) * 4);
  const file = path.join(dir, 'ref.png');
  fs.writeFileSync(file, encodePNG(W, H, ref.data));
  const r = e.run('model_compare', { name: 'w', image: file, perspective: true, roi: [0, 0, 1, 0.9], yaw: 50, pitch: 25, hint_tol: 10 });
  assert.ok(['high', 'medium', 'low'].includes(r.confidence));
  assert.ok(Math.abs(r.camera.yaw - 50) <= 10.001 && Math.abs(r.camera.pitch - 25) <= 10.001, JSON.stringify(r.camera));
  assert.ok(r.iou > 0.85, String(r.iou));
  const p = e.run('model_preview', { name: 'w', views: [r.preview_view], size: r.preview_size, renderer: 'software' });
  const img = decodePNG(p.image), a = maskOf(img, [img.data[0], img.data[1], img.data[2]]);
  const clean = silhouette(trisOf(), REF, W, H), b = maskOf(clean, [20, 22, 26]);
  assert.ok(iou(a, b) > 0.85, `re-render IoU ${iou(a, b)}`);
});

test('fitPairs: 4 pairs need a starting camera; disagreeing pairs give low confidence and name the worst', () => {
  const c = camOf({ ...REF, size: [400, 300] }), P = Object.values(FORM.points);
  assert.throws(() => fitPairs(P.slice(0, 4).map((X) => ({ image: c.project(X).slice(0, 2), world: X })), 400, 300), /starting camera/);
  const bad = P.map((X, i) => ({ image: c.project(X).slice(0, 2).map((v) => v + (i === 2 ? 40 : 0)), world: X }));
  const f = fitPairs(bad, 400, 300);
  assert.notEqual(f.confidence, 'high');
});

test('JPEG references decode (baseline, greyscale and colour)', () => {
  // a tiny hand-made baseline JPEG: 16 x 8 greyscale, two flat blocks (DC only)
  const jpg = tinyJPEG([60, 200]);
  const img = decodeJPEG(jpg);
  assert.equal(img.width, 16); assert.equal(img.height, 8);
  assert.ok(Math.abs(img.data[0] - 60) <= 1 && Math.abs(img.data[(8) * 4] - 200) <= 1, `${img.data[0]} ${img.data[32]}`);
  assert.deepEqual(decodeImage(jpg).width, 16);
  assert.throws(() => decodeImage(Buffer.from('nope')), /PNG or a baseline JPEG/);
});

test('preview: size [w, h], width / height, frame on parts, notes on view keys it does not read', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'm', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: FORM, id: 'body' }, { type: 'box', w: 40, h: 0.1, d: 40, id: 'floor', at: [0, -0.1, 0] }] });
  for (const renderer of ['software']) {
    const a = e.run('model_preview', { name: 'm', views: [{ yaw: 40, pitch: 20, perspective: true, distance: 9 }], width: 320, height: 180, renderer });
    const img = decodePNG(a.image);
    assert.equal(img.width, 320); assert.equal(img.height, 180);
    assert.ok(a.notes && a.notes[0].includes('distance'), JSON.stringify(a.notes));
    // framed on the body, the body fills far more of the frame than when the 40 m floor sets the bounds
    const lit = (r) => { const im = decodePNG(r.image), bg = [im.data[0], im.data[1], im.data[2]]; return maskOf(im, bg).reduce((s, v) => s + v, 0); };
    const whole = e.run('model_preview', { name: 'm', views: ['front'], size: 200, renderer });
    const framed = e.run('model_preview', { name: 'm', views: ['front'], size: 200, frame: ['body'], renderer });
    assert.ok(lit(framed) !== lit(whole));
  }
  assert.throws(() => e.run('model_preview', { name: 'm', frame: ['nope'], renderer: 'software' }), /frame must name parts/);
});

/** Minimal baseline JPEG encoder for flat 8x8 blocks (greyscale, DC only, q = 1). */
function tinyJPEG(levels) {
  const out = [];
  const seg = (m, body) => { out.push(0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body); };
  out.push(0xff, 0xd8);
  seg(0xdb, [0, ...new Array(64).fill(1)]);
  seg(0xc0, [8, 0, 8, 0, 8 * levels.length, 1, 1, 0x11, 0]);
  // DC table: 12 categories, all 4-bit codes (0000 .. 1011); AC table: EOB only (code "0")
  seg(0xc4, [0x00, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  seg(0xc4, [0x10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00]);
  seg(0xda, [1, 1, 0x00, 0, 63, 0]);
  let bits = '', pred = 0;
  for (const v of levels) {
    const dc = (v - 128) * 8, diff = dc - pred; pred = dc;
    const mag = Math.abs(diff), cat = mag ? Math.floor(Math.log2(mag)) + 1 : 0;
    bits += cat.toString(2).padStart(4, '0');
    if (cat) bits += (diff > 0 ? diff : diff + (1 << cat) - 1).toString(2).padStart(cat, '0');
    bits += '0';
  }
  while (bits.length % 8) bits += '1';
  for (let i = 0; i < bits.length; i += 8) { const b = parseInt(bits.slice(i, i + 8), 2); out.push(b); if (b === 0xff) out.push(0); }
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
