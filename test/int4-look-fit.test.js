// INT4: RL1 look match with FM1 cameras: key light from a fitted camera's shading, JPEG references, a set keeps the framing.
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

/** Lambert render of triangles through a camera: the reference a known light makes. */
function lambert(T, view, W, H, light) {
  const c = camOf({ ...view, size: [W, H] }), data = new Uint8ClampedArray(W * H * 4), zb = new Float64Array(W * H).fill(Infinity);
  for (let q = 0; q < W * H; q++) data.set([30, 32, 36, 255], q * 4);
  const l = Math.hypot(...light), Ld = light.map((x) => x / l);
  for (let t = 0; t < T.length; t += 9) {
    const A = [T[t], T[t + 1], T[t + 2]], B = [T[t + 3], T[t + 4], T[t + 5]], C = [T[t + 6], T[t + 7], T[t + 8]];
    const u = B.map((x, i) => x - A[i]), w = C.map((x, i) => x - A[i]);
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const nl = Math.hypot(...n); n = n.map((x) => x / nl);
    if (n[0] * (c.pos[0] - A[0]) + n[1] * (c.pos[1] - A[1]) + n[2] * (c.pos[2] - A[2]) < 0) n = n.map((x) => -x);
    const k = 40 + 200 * Math.max(0, n[0] * Ld[0] + n[1] * Ld[1] + n[2] * Ld[2]);
    const p = [c.project(A), c.project(B), c.project(C)];
    if (p.some((x) => !x)) continue;
    const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * p[0][2] + w1 * p[1][2] + w2 * p[2][2];
      if (z < zb[y * W + x]) { zb[y * W + x] = z; data.set([k, k, k, 255], (y * W + x) * 4); }
    }
  }
  return { width: W, height: H, data };
}

test('INT4 look match: the key light comes from the shading seen through a fitted camera', () => {
  const P = POD.points, T = [];
  const B = formOf({ form: POD });
  for (const f of B.faces) for (let i = 1; i + 1 < f.pts.length; i++) T.push(...f.pts[0], ...f.pts[i], ...f.pts[i + 1]);
  assert.ok(P.tip);
  const view = { pos: [4.5, 3.2, 4.0], look: [0, 1, 1.2], up: [0, 1, 0], fov: 35 };
  for (const [az, el] of [[60, 35], [300, 50], [140, 25]]) {
    const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180, dir = [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
    const ref = lambert(Float64Array.from(T), view, 320, 200, dir);
    const fit = lightFromShading(Float64Array.from(T), view, ref);
    assert.ok(fit, `a fit for azimuth ${az}`);
    const dAz = Math.abs(((fit.azimuth - az + 540) % 360) - 180);
    assert.ok(dAz < 25 && Math.abs(fit.elevation - el) < 25, `light ${az}/${el} -> ${fit.azimuth}/${fit.elevation} (r2 ${fit.r2})`);
  }
  // a flat grey image explains nothing: no fit (the gradients are used)
  const flat = { width: 64, height: 40, data: new Uint8ClampedArray(64 * 40 * 4).fill(128) };
  assert.equal(lightFromShading(Float64Array.from(T), view, flat), null);
});

test('INT4 look match: a JPEG reference is read through FM1 decoder (no "not a PNG" refusal)', async () => {
  const e = new Engine({ home: tmp() }), dir = tmp();
  e.run('model_create', { name: 'p', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: POD }] });
  // a 16 x 8 baseline greyscale JPEG (two flat blocks, DC only)
  const out = [], seg = (m, body) => out.push(0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  out.push(0xff, 0xd8); seg(0xdb, [0, ...new Array(64).fill(1)]); seg(0xc0, [8, 0, 8, 0, 16, 1, 1, 0x11, 0]);
  seg(0xc4, [0x00, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); seg(0xc4, [0x10, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00]); seg(0xda, [1, 1, 0x00, 0, 63, 0]);
  let bits = '', pred = 0;
  for (const v of [60, 200]) { const dc = (v - 128) * 8, diff = dc - pred, mag = Math.abs(diff), cat = mag ? Math.floor(Math.log2(mag)) + 1 : 0; pred = dc; bits += cat.toString(2).padStart(4, '0'); if (cat) bits += (diff > 0 ? diff : diff + (1 << cat) - 1).toString(2).padStart(cat, '0'); bits += '0'; }
  while (bits.length % 8) bits += '1';
  for (let i = 0; i < bits.length; i += 8) { const b = parseInt(bits.slice(i, i + 8), 2); out.push(b); if (b === 0xff) out.push(0); }
  out.push(0xff, 0xd9);
  const file = path.join(dir, 'ref.jpg');
  fs.writeFileSync(file, Uint8Array.from(out));
  const view = { pos: [4.5, 3.2, 4.0], look: [0, 1, 1.2], up: [0, 1, 0], fov: 35, perspective: true };
  try {
    const r = await e.run('model_preview', { name: 'p', views: [view], size: [160, 80], match: file });
    assert.ok(r.look_match && r.look_match.key_from, 'a browser here: the match ran');
  } catch (err) {
    assert.doesNotMatch(String(err.message), /not a PNG|must be a PNG/, err.message);
    assert.match(String(err.message), /three\.js preview/, 'without a browser the match stops at the renderer, after reading the JPEG');
  }
});

test('INT4 fitted camera + set: the software preview keeps the size and the framing', async () => {
  const e = new Engine({ home: tmp() });
  e.run('model_create', { name: 'p', style: 'smooth', unwrap: false, parts: [{ type: 'form', form: POD }] });
  const view = { pos: [4.5, 3.2, 4.0], look: [0, 1, 1.2], up: [0, 1, 0], fov: 35, offset: [0.05, -0.03], perspective: true };
  const plain = decodePNG(Buffer.from((await e.run('model_preview', { name: 'p', views: [view], size: [320, 180], renderer: 'software' })).image));
  const staged = decodePNG(Buffer.from((await e.run('model_preview', { name: 'p', views: [view], size: [320, 180], renderer: 'software', set: 'studio' })).image));
  assert.deepEqual([staged.width, staged.height], [320, 180]);
  // the object's box: pixels that differ from the corner (backdrop) colour
  const box = (img) => { const bg = [...img.data.slice(0, 3)]; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const i = (y * img.width + x) * 4; if (Math.abs(img.data[i] - bg[0]) + Math.abs(img.data[i + 1] - bg[1]) + Math.abs(img.data[i + 2] - bg[2]) > 40) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } } return [x0, y0, x1, y1]; };
  const a = box(plain), b = box(staged);
  // X5: the looks' shadow fill is neutral now: the pod's dark underside no longer stands out from the dark backdrop by colour,
  // so the bottom edge is read on the lit faces only (left, top and right still match to 3 px)
  assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= (i === 3 ? 20 : 3)), `same frame: ${a} vs ${b}`);
});

