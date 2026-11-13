// Y3 item 4: a fitted camera view keeps its reference's aspect and framing at any size, in every tool that takes it.
// Neutral made-up shapes; the reference is a plain grey image.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { fitFrame } from '../src/preview3/fitframe.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'y3-fit-'));
const EV = process.env.Y3_EVIDENCE || '';
function grey(dir, w, h) { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) d.set([120, 124, 130, 255], i * 4); const f = path.join(dir, 'ref.png'); fs.writeFileSync(f, encodePNG(w, h, d)); return f; }
const P8 = (x0, y0, z0, x1, y1, z1) => ({ a: [x0, y0, z0], b: [x1, y0, z0], c: [x1, y0, z1], d: [x0, y0, z1], e: [x0, y1, z0], f: [x1, y1, z0], g: [x1, y1, z1], h: [x0, y1, z1] });
const BOXF = [['a', 'b', 'c', 'd'], ['h', 'g', 'f', 'e'], ['a', 'e', 'f', 'b'], ['b', 'f', 'g', 'c'], ['c', 'g', 'h', 'd'], ['d', 'h', 'e', 'a']];
// an off-centre camera with a shifted lens: a crop or a different aspect shows at once
const CAM = { pos: [3.2, 2.1, 3.6], look: [0.3, 0.2, -0.2], fov: 24, offset: [0.12, -0.08] };
function scene(w = 320, h = 180) {
  const dir = tmp(), e = new Engine({ home: dir }), image = grey(dir, w, h);
  e.run('model_form', { name: 'crate', form: { points: P8(-0.9, 0, -0.5, 0.2, 0.6, 0.7), cameras: { ref: { image, ...CAM } }, masses: [{ id: 'body', faces: BOXF, material: '#c8482c' }] } });
  return { e, dir };
}
/** The box of the crate's pixels, as fractions of the image (or of a crop [x0, y0, w, h]). */
function drawnBox(png, crop = null) {
  const im = decodePNG(Buffer.from(png)), [x0, y0, w, h] = crop ?? [0, 0, im.width, im.height];
  const at = (x, y) => (y * im.width + x) * 4;
  let lo = [1, 1], hi = [0, 0], n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = at(x0 + x, y0 + y);
    if (im.data[i] - im.data[i + 2] < 60) continue;   // the crate is orange-red; floors, bars and backdrops are not
    n++; lo = [Math.min(lo[0], x / w), Math.min(lo[1], y / h)]; hi = [Math.max(hi[0], (x + 1) / w), Math.max(hi[1], (y + 1) / h)];
  }
  return { box: [...lo, ...hi], n, size: [im.width, im.height] };
}
const near = (A, B, tol) => A.every((v, i) => Math.abs(v - B[i]) <= tol);

test('fitFrame: one number = the longer side at the reference shape; another aspect = the frame inside the box', () => {
  assert.deepEqual(fitFrame([1568, 875], { size: 784 }), { size: [784, 438] });
  assert.deepEqual(fitFrame([875, 1568], { size: 784 }), { size: [438, 784] });
  assert.deepEqual(fitFrame([1568, 875], { size: [1568, 875] }), { size: [1568, 875] });
  assert.deepEqual(fitFrame([320, 180], { size: [400, 400] }), { size: [400, 225], box: [400, 400] });
  assert.deepEqual(fitFrame([320, 180], { width: 200, height: 300 }), { size: [200, 113], box: [200, 300] });
  assert.equal(fitFrame([320, 180], {}), null);
});

test('preview {views:[{fit}], size:n} renders the reference shape, framed like the plain fitted preview (software)', () => {
  const { e } = scene();
  const plain = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], renderer: 'software' });
  const P = drawnBox(plain.image);
  assert.deepEqual(P.size, [320, 180]);
  assert.ok(P.n > 300, `the model is in the frame (${P.n} px)`);
  for (const size of [640, 160, 500]) {
    const r = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], size, renderer: 'software' });
    const B = drawnBox(r.image);
    assert.deepEqual(B.size, [size, Math.round((size * 180) / 320)], `size ${size}: not a square crop`);
    assert.ok(near(B.box, P.box, 0.015), `size ${size}: framed ${B.box} vs plain ${P.box}`);
  }
  // the same pixels as the camera typed with that size
  const typed = e.run('model_preview', { name: 'crate', view: CAM, size: [640, 360], renderer: 'software' });
  const big = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], size: 640, renderer: 'software' });
  const X = decodePNG(Buffer.from(big.image)), Y = decodePNG(Buffer.from(typed.image));
  let diff = 0; for (let i = 0; i < X.data.length; i += 4) if (X.data[i] !== Y.data[i] || X.data[i + 1] !== Y.data[i + 1]) diff++;
  assert.ok(X.width === Y.width && X.height === Y.height && diff < 20, `size:640 = the typed camera at 640 x 360 (${diff} px differ: the stored camera is rounded to 0.1 mm)`);
  // view:{fit} (one view) behaves the same
  const one = e.run('model_preview', { name: 'crate', view: { fit: 'ref' }, size: 640, renderer: 'software' });
  assert.deepEqual(drawnBox(one.image).size, [640, 360]);
});

test('a size of another aspect letterboxes the same frame; the reply says so (software)', () => {
  const { e } = scene();
  const inner = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], size: 400, renderer: 'software' });
  for (const [args, at] of [[{ size: [400, 400] }, [0, 87]], [{ width: 400, height: 400 }, [0, 87]], [{ size: [600, 225] }, [100, 0]]]) {
    const r = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], ...args, renderer: 'software' });
    const im = decodePNG(Buffer.from(r.image)), box = args.size ?? [args.width, args.height];
    assert.deepEqual([im.width, im.height], box);
    assert.deepEqual(r.letterbox.frame, [400, 225]);
    assert.deepEqual(r.letterbox.at, at);
    assert.match(r.letterbox.note, /keeps its reference's shape/);
    // the frame between the bars is the 400 x 225 render, pixel for pixel
    const I = decodePNG(Buffer.from(inner.image));
    let same = true;
    for (let y = 0; y < 225 && same; y += 7) for (let x = 0; x < 400; x += 5) { const i = ((at[1] + y) * im.width + at[0] + x) * 4, j = (y * 400 + x) * 4; if (im.data[i] !== I.data[j] || im.data[i + 1] !== I.data[j + 1]) { same = false; break; } }
    assert.ok(same, 'the letterboxed frame is the plain frame');
    assert.ok(near(drawnBox(r.image, [at[0], at[1], 400, 225]).box, drawnBox(inner.image).box, 0.01));
  }
  // the fitted camera's own size: no bars, no note
  const own = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }], size: [320, 180], renderer: 'software' });
  assert.equal(own.letterbox, undefined);
  // several views keep their cells (a contact sheet is not one frame)
  const two = e.run('model_preview', { name: 'crate', views: [{ fit: 'ref' }, 'side'], size: 128, renderer: 'software' });
  assert.ok(two.image && two.letterbox === undefined);
});

// ---- three.js: the plain preview, the sized preview and the match composite frame the model the same way -----------------
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !process.env.AGENT_ART_REQUIRE_BROWSER) skipB = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
after(() => closePreview());
test('three.js: preview at any size and the match composite frame the model like the plain fitted preview', { skip: skipB || false, timeout: 300_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const { e, dir } = scene(480, 270);
    const base = { name: 'crate', renderer: 'three', views: [{ fit: 'ref' }], env: { preset: 'studio', bloom: { strength: 0 } } };
    const plain = await e.run('model_preview', base), P = drawnBox(plain.image);
    assert.deepEqual(P.size, [480, 270]);
    assert.ok(P.n > 500, `the model is in the frame (${P.n} px)`);
    const big = await e.run('model_preview', { ...base, size: 720 }), B = drawnBox(big.image);
    assert.deepEqual(B.size, [720, 405], 'not a square crop');
    assert.ok(near(B.box, P.box, 0.02), `sized ${B.box} vs plain ${P.box}`);
    const lb = await e.run('model_preview', { ...base, size: [480, 480] }), L = decodePNG(Buffer.from(lb.image));
    assert.deepEqual([L.width, L.height], [480, 480]);
    assert.deepEqual(lb.letterbox.at, [0, 105]);
    assert.ok(near(drawnBox(lb.image, [0, 105, 480, 270]).box, P.box, 0.02), 'letterboxed frame = plain frame');
    // match: reference | before | after, each cell at the reference shape; the model sits where the plain preview has it
    const m = await e.run('model_preview', { ...base, match: path.join(dir, 'ref.png') }), M = decodePNG(Buffer.from(m.image));
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'fitview-plain.png'), Buffer.from(plain.image)); fs.writeFileSync(path.join(EV, 'fitview-size720.png'), Buffer.from(big.image)); fs.writeFileSync(path.join(EV, 'fitview-letterbox.png'), Buffer.from(lb.image)); fs.writeFileSync(path.join(EV, 'fitview-match.png'), Buffer.from(m.image)); }
    // three cells side by side, each the fitted frame with a small margin, the labels under them
    const cw = Math.round(M.width / 3), pad = Math.round((cw - 480) / 2);
    assert.ok(pad >= 0 && pad <= 8, `match cells are the fitted size (${M.width} x ${M.height})`);
    const before = drawnBox(m.image, [cw + pad, pad, 480, 270]), afterM = drawnBox(m.image, [2 * cw + pad, pad, 480, 270]);
    console.log(`Y3 fit view: plain ${P.box.map((v) => v.toFixed(3))} sized ${B.box.map((v) => v.toFixed(3))} match-before ${before.box.map((v) => v.toFixed(3))} sheet ${M.width}x${M.height}`);
    assert.ok(afterM.n > 500);
    assert.ok(near(before.box, P.box, 0.03), `match frames ${before.box} vs plain ${P.box}`);
  } finally { setPreviewService(old); await s.close(); }
});
