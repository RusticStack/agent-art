// X13 item 3: chamfers on dark parts read as lit planes. The looks' broad softbox (softbox.broad, specular only) makes
// the key-side top chamfer of a dark polymer / gunmetal / dark_anodised bar at least 1.0 of a mid-grey card along its
// length, the dark front face stays below 0.35, and a white painted bar's lit faces change by less than 5 %.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x13c-'));
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
// a 1 m bar, 0.2 x 0.3 m section with 0.03 m chamfers, on its side along x
const h = 0.1, w = 0.15, c = 0.03;
const PTS = { a: [-0.5, -h, -w + c], b: [-0.5, -h + c, -w], c: [-0.5, h - c, -w], d: [-0.5, h, -w + c], e: [-0.5, h, w - c], f: [-0.5, h - c, w], g: [-0.5, -h + c, w], i: [-0.5, -h, w - c] };
const bar = (lib) => ({ points: Object.fromEntries(Object.entries(PTS).map(([k, p]) => [k, [p[0], p[1] + 0.2, p[2]]])), masses: [{ id: 'bar', prism: { loop: ['a', 'i', 'g', 'f', 'e', 'd', 'c', 'b'], depth: 1, dir: [1, 0, 0] }, material: { lib, wear: 0, edges: 0, cavity: 0 } }] });
const card = { masses: [{ id: 'c', box: { at: [0, 0.01, 0], size: [6, 0.02, 6] }, material: { color: '#808080', metal: 0, rough: 0.6 } }] };
// yaw 35, pitch 30, 2.4 m from the bar's centre
const T = [0, 0.2, 0], D = 2.4, yaw = (35 * Math.PI) / 180, pitch = (30 * Math.PI) / 180;
const VIEW = { pos: [T[0] + D * Math.sin(yaw) * Math.cos(pitch), T[1] + D * Math.sin(pitch), T[2] + D * Math.cos(yaw) * Math.cos(pitch)], look: T, fov: 30 };
const S = 320;

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());

test('X13 #3: under showroom, bay, hangar and dusk a dark bar\'s top chamfer reads >= 1.0 of a mid-grey card along its length (median), its front face < 0.35, a white bar changes < 5 %', { skip: skip || false, timeout: 400_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const cam = camOf({ ...VIEW, size: [S, S] });
    const at = (im, p3, r = 1) => { const q = cam.project(p3), v = [0, 0, 0]; let n = 0; for (let y = Math.round(q[1]) - r; y <= Math.round(q[1]) + r; y++) for (let x = Math.round(q[0]) - r; x <= Math.round(q[0]) + r; x++) { const i = (y * im.width + x) * 4; v[0] += im.data[i]; v[1] += im.data[i + 1]; v[2] += im.data[i + 2]; n++; } return lum(v.map((u) => u / n)); };
    const shot = async (name, form, look, env) => { e.run('model_form', { name, form }); return decodePNG(Buffer.from((await e.run('model_preview', { name, renderer: 'three', views: [VIEW], size: S, look, set: 'void', ...(env ? { env } : {}) })).image)); };
    const chamferPts = [-0.3, -0.1, 0.1, 0.3].map((x) => [x, 0.3 - c / 2, w - c / 2]);
    const front = [0, 0.2, w], top = [0, 0.3, 0];
    const rows = [], fails = [];
    for (const look of ['showroom', 'bay', 'hangar', 'dusk']) {
      const cardIm = await shot(`card_${look}`, card, look), C = at(cardIm, [0, 0.02, 0], 4);
      // the card under the same pixel (a vignette darkens the frame's edges): each chamfer point against its own card value
      const rel = (im, p) => at(im, p) / at(cardIm, p, 2);
      for (const lib of ['polymer', 'gunmetal', 'dark_anodised']) {
        const [im0, im1] = [await shot(`${look}_${lib}_0`, bar(lib), look, { softbox: { broad: 0 } }), await shot(`${look}_${lib}`, bar(lib), look)];
        // median of four points along the bevel (the quarter farthest from the camera fades; its minimum is checked loosely)
        const med = (im) => { const v = chamferPts.map((p) => rel(im, p)).sort((x, y) => x - y); return (v[1] + v[2]) / 2; };
        const ch0 = med(im0), ch1 = med(im1), lo1 = Math.min(...chamferPts.map((p) => rel(im1, p)));
        const f0 = at(im0, front, 3) / C, f1 = at(im1, front, 3) / C, t0 = at(im0, top, 3) / C, t1 = at(im1, top, 3) / C;
        rows.push(`${look} ${lib}: pts ${chamferPts.map((p) => rel(im1, p).toFixed(2)).join('/')} chamfer ${ch0.toFixed(2)} -> ${ch1.toFixed(2)}, front ${f0.toFixed(2)} -> ${f1.toFixed(2)}, top ${t0.toFixed(2)} -> ${t1.toFixed(2)} (card ${C.toFixed(0)})`);
        if (!(ch1 >= 1.0)) fails.push(`${look} ${lib} chamfer ${ch1.toFixed(2)} < 1.0`);
        if (!(lo1 >= 0.55)) fails.push(`${look} ${lib} chamfer far end ${lo1.toFixed(2)} < 0.55`);
        if (!(f1 < 0.35)) fails.push(`${look} ${lib} front face ${f1.toFixed(2)} >= 0.35`);
        if (!(Math.abs(t1 - t0) <= 0.1 * t0 + 0.02)) fails.push(`${look} ${lib} top face moved ${t0.toFixed(2)} -> ${t1.toFixed(2)}`);
      }
      const [w0, w1] = [await shot(`${look}_w0`, bar('painted_white'), look, { softbox: { broad: 0 } }), await shot(`${look}_w`, bar('painted_white'), look)];
      for (const [k, p] of [['top', top], ['front', front]]) {
        const a = at(w0, p, 3), b = at(w1, p, 3);
        rows.push(`${look} painted_white ${k}: ${(a / C).toFixed(3)} -> ${(b / C).toFixed(3)}`);
        if (!(Math.abs(b - a) <= 0.05 * a)) fails.push(`${look} painted_white ${k} changed ${a.toFixed(1)} -> ${b.toFixed(1)}`);
      }
    }
    console.log(rows.join('\n'));
    assert.deepEqual(fails, []);
  } finally { setPreviewService(old); await s.close(); }
});
