// T2 B: tracing. Inner edges as layer candidates and one silhouette split into masses (D3); perspective photos:
// camera from vanishing lines, rectified outlines with a confidence, refusal when unreliable (D2); the perspective
// compare uses inner edges so a symmetric model is not mirrored (D7). Synthetic images made in the test only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { traceImage } from '../src/model/blueprint.js';
import { splitMasses, innerEdges } from '../src/model/bpinner.js';
import { fitPerspective, rectify, vanishingPoint, detectLines } from '../src/model/bpperspective.js';
import { meshTris3, shadedImage, featureSegs, perspectiveFit } from '../src/model/compare2.js';
import { build_hull } from '../src/model/buildhull.js';
import { Engine } from '../src/engine.js';
import { encodePNG } from '../src/png.js';

const img = (W, H, paint) => { const data = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(paint(x, y), (y * W + x) * 4); return { width: W, height: H, data }; };
const BG = [20, 22, 26, 255];

test('D3: inner edges come back as layer candidates; split cuts one silhouette into masses at its neck', () => {
  // a body (light) with a dark inset panel and a dark seam line, and a fin joined by a thin neck
  const I = img(240, 140, (x, y) => {
    const body = x >= 20 && x < 160 && y >= 40 && y < 110, neck = x >= 160 && x < 172 && y >= 70 && y < 76, fin = x >= 172 && x < 225 && y >= 30 && y < 120;
    if (!(body || neck || fin)) return BG;
    if (x >= 40 && x < 90 && y >= 55 && y < 95) return [120, 125, 130, 255]; // panel
    if (x >= 120 && x < 123 && y >= 46 && y < 104) return [90, 92, 96, 255]; // seam
    return [210, 214, 220, 255];
  });
  const plain = traceImage(I, { width_m: 2.4 });
  assert.equal(plain.length, 1, 'one silhouette');
  const t = traceImage(I, { width_m: 2.4, inner: true, split: true });
  assert.equal(t.masses, 2);
  assert.deepEqual(t.map((p) => p.id), ['traced_mass0', 'traced_mass1']);
  const xs = t.map((p) => Math.max(...p.pts.map((q) => q[0])));
  assert.ok(xs[0] < 1.75 && xs[1] > 2.1, `body ends before the neck, the fin is its own mass: ${xs}`);
  assert.ok(t.inner.length >= 2, `candidates ${t.inner.length}`);
  assert.ok(t.inner.every((p) => p.op === 'groove' && p.id.startsWith('traced_edge')));
  const panel = t.inner.find((p) => !p.open), seam = t.inner.find((p) => p.open && Math.abs(p.pts[0][0] - 1.215) < 0.03 && Math.abs(p.pts[1][0] - 1.215) < 0.03);
  assert.ok(panel, 'the panel outline is a closed candidate');
  const pb = [Math.min(...panel.pts.map((q) => q[0])), Math.max(...panel.pts.map((q) => q[0]))];
  assert.ok(Math.abs(pb[0] - 0.4) < 0.04 && Math.abs(pb[1] - 0.9) < 0.04, `panel ${pb}`);
  assert.ok(seam, `the seam line is an open candidate: ${JSON.stringify(t.inner.map((p) => p.pts[0]))}`);
  // hint boxes: one mass per box
  const M = new Uint8Array(100 * 50); for (let y = 10; y < 40; y++) for (let x = 10; x < 90; x++) M[y * 100 + x] = 1;
  assert.equal(splitMasses(M, 100, 50, { boxes: [[0, 0, 50, 50], [50, 0, 100, 50]] }).length, 2);
  assert.equal(splitMasses(M, 100, 50).length, 1, 'a plain block is one mass');
  assert.throws(() => traceImage(I, { width_m: 2.4, split: { neck: -1 } }), /split must be true/);
  assert.deepEqual(innerEdges(img(20, 20, () => BG), new Uint8Array(400)), []);
});

// the same camera model as the compare fit (yaw / pitch around the centre, fov, distance)
const D2R = Math.PI / 180;
function camera({ yaw, pitch, fov, dist }, c, W, H) {
  const yr = yaw * D2R, pr = pitch * D2R, zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  let xc = [zc[2], 0, -zc[0]]; const l = Math.hypot(...xc); xc = xc.map((v) => v / l);
  const yc = [zc[1] * xc[2] - zc[2] * xc[1], zc[2] * xc[0] - zc[0] * xc[2], zc[0] * xc[1] - zc[1] * xc[0]];
  const eye = c.map((v, i) => v + zc[i] * dist), f = H / 2 / Math.tan((fov / 2) * D2R);
  return { f, p: (X) => { const q = X.map((v, i) => v - eye[i]), d = -(q[0] * zc[0] + q[1] * zc[1] + q[2] * zc[2]); return [W / 2 + (f * (q[0] * xc[0] + q[1] * xc[1] + q[2] * xc[2])) / d, H / 2 - (f * (q[0] * yc[0] + q[1] * yc[1] + q[2] * yc[2])) / d]; } };
}
const boxTris = (L, Hh, D) => {
  const v = (i) => [(i & 1 ? L : 0) - L / 2, (i & 2 ? Hh : 0), (i & 4 ? D : 0) - D / 2];
  const F = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return Float64Array.from(F.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap((i) => v(i))));
};

test('D2: a perspective photo of a box: focal length from marked lines, the side face rectified to its true shape, unreliable fits refused', () => {
  const W = 640, H = 480, cam = { yaw: 35, pitch: 18, fov: 50, dist: 7 };
  const L = 4, Hh = 1, D = 1.6, c = [0, Hh / 2, 0], K = camera(cam, c, W, H);
  const P = (x, y, z) => K.p([x, y, z]);
  const seg = (a, b) => [...P(...a), ...P(...b)];
  const xl = [seg([-2, 0, 0.8], [2, 0, 0.8]), seg([-2, 1, 0.8], [2, 1, 0.8]), seg([-2, 1, -0.8], [2, 1, -0.8])];
  const zl = [seg([2, 0, -0.8], [2, 0, 0.8]), seg([2, 1, -0.8], [2, 1, 0.8]), seg([-2, 1, -0.8], [-2, 1, 0.8])];
  const fit = fitPerspective({ x: xl, z: zl }, W, H);
  assert.deepEqual(fit.why, []);
  assert.ok(Math.abs(fit.f - K.f) / K.f < 0.03, `focal ${fit.f} vs ${K.f}`);
  assert.ok(Math.abs(fit.fov_deg - cam.fov) < 2);
  // the side face (z = +0.8) rectified: a 4 x 1 rectangle up to scale
  const face = [P(-2, 0, 0.8), P(2, 0, 0.8), P(2, 1, 0.8), P(-2, 1, 0.8)];
  const r = rectify(fit, face, 'side', W, H);
  assert.ok(r.ok);
  const len = Math.hypot(r.pts[1][0] - r.pts[0][0], r.pts[1][1] - r.pts[0][1]), ht = Math.hypot(r.pts[3][0] - r.pts[0][0], r.pts[3][1] - r.pts[0][1]);
  assert.ok(Math.abs(len / ht - 4) < 0.12, `aspect ${len / ht}`);
  assert.ok(Math.abs(r.pts[1][1] - r.pts[0][1]) < 0.02 * len, 'the bottom edge is level');
  assert.ok(r.pts[3][1] > r.pts[0][1], 'up is up');
  const top = rectify(fit, [P(-2, 1, -0.8), P(2, 1, -0.8), P(2, 1, 0.8), P(-2, 1, 0.8)], 'top', W, H);
  const tl = Math.hypot(top.pts[1][0] - top.pts[0][0], top.pts[1][1] - top.pts[0][1]), tw = Math.hypot(top.pts[3][0] - top.pts[0][0], top.pts[3][1] - top.pts[0][1]);
  assert.ok(Math.abs(tl / tw - L / D) < 0.1, `top aspect ${tl / tw}`);
  // refusals: lines parallel in the image; a family that does not meet in one point
  assert.match(fitPerspective({ x: [[0, 0, 10, 0], [0, 5, 10, 5]], z: [[0, 0, 0, 10], [5, 0, 5, 10]] }, W, H).why[0], /close to orthographic/);
  assert.ok(vanishingPoint(xl, W, H).residual_deg < 0.5);
  assert.throws(() => vanishingPoint([[0, 0, 1, 1]], W, H), /2 or more lines/);

  // from_image with perspective: the side outline is stored with its confidence; a bad fit is refused
  const T = boxTris(L, Hh, D), im = shadedImage(T, cam, W, H), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-t2-'));
  const file = path.join(dir, 'box.png');
  fs.writeFileSync(file, encodePNG(W, H, im.data));
  const e = new Engine({ home: dir });
  const ok = e.run('model_blueprint', { name: 'b', from_image: { path: file, view: 'side', size_m: 4, perspective: { lines: { x: xl, z: zl } } }, sheet: false });
  assert.equal(ok.stored, true, JSON.stringify(ok).slice(0, 400));
  assert.ok(ok.traced.perspective.confidence.side >= 0.5, JSON.stringify(ok.traced.perspective));
  assert.ok(ok.traced.perspective.candidates.top.pts.length >= 4);
  const bad = e.run('model_blueprint', { name: 'c', from_image: { path: file, view: 'side', perspective: { lines: { x: [xl[0], zl[0]], z: [zl[1], xl[1]] } } }, sheet: false });
  assert.equal(bad.stored, false);
  assert.ok(bad.problems.length >= 1);
  // detection: families need 3+ lines meeting in one point; too few found = a refusal, never a wrong camera
  const det = detectLines(im), df = fitPerspective(det, W, H);
  assert.ok(Object.values(det).every((F) => F.length >= 3));
  if (df.f && !df.why.length) assert.ok(Math.abs(df.f - K.f) / K.f < 0.1, `detected focal ${df.f}`); else assert.ok(df.why.length >= 1);
  const auto = e.run('model_blueprint', { name: 'd', from_image: { path: file, view: 'side', perspective: true }, sheet: false });
  assert.ok(auto.stored === false ? auto.problems.length >= 1 : auto.traced.perspective.detected === true);
});

test('D7: the perspective fit uses inner edges, so a symmetric mass with detail on one side is not mirrored', () => {
  const tex = (ref) => ({ key: String(ref), name: String(ref), width: 1, height: 1, data: Uint8ClampedArray.from([1, 1, 1, 255]) });
  const BP = { units: 'm', views: {
    top: { paths: [{ id: 'body', pts: [[-3, -1], [3, -1], [3, 1], [-3, 1]] }] },
    side: { paths: [{ id: 'body', pts: [[-3, 0], [3, 0], [3, 1.2], [-3, 1.2]] },
      { id: 'hatch_a', op: 'cut', pts: [[-2.5, 0.2], [-0.5, 0.2], [-0.5, 1.0], [-2.5, 1.0]], depth: [0, 2], sink: 0.25 },
      { id: 'hatch_b', op: 'cut', pts: [[0.5, 0.3], [1.0, 0.3], [1.0, 0.9], [0.5, 0.9]], depth: [0, 2], sink: 0.25 }] },
  } };
  const T = meshTris3(build_hull({ blueprint: BP, path: 'body', layers: { step: 0.2 } }, { tex, getModel: () => null }), 32);
  const truth = { yaw: 70, pitch: 12, fov: 35, dist: 12 };
  const im = shadedImage(T, truth, 320, 200);
  const r = perspectiveFit(T, featureSegs(T), im, { fov: 35 });
  const dy = Math.abs(((r.camera.yaw - truth.yaw + 540) % 360) - 180);
  assert.ok(dy <= 20, `yaw ${r.camera.yaw} vs ${truth.yaw} (iou ${r.iou}, edges ${JSON.stringify(r.edges)})`);
  // the silhouette alone (edge_weight:0, the older fit) lands on the far side here
  const old = perspectiveFit(T, featureSegs(T), im, { fov: 35, edge_weight: 0 });
  assert.ok(Math.abs(((old.camera.yaw - truth.yaw + 540) % 360) - 180) > 90, `old yaw ${old.camera.yaw}`);
});
