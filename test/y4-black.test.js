// Y4 item 1: the black frame. A bevelled plate in an anisotropic material (dark_anodised) rendered the whole frame
// black from a low camera: the preview .glb carries no tangents, three derives the tangent frame from the UV
// derivatives, a flat-colour face has none, and the anisotropic highlight divides by zero (NaN, spread by the bloom
// and AO passes). The guard did not fire either: it read the shot's base64 string as if it were bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { blackShots, blackReply } from '../src/preview3/renderguard.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y4b-'));
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());

const VIEW = { pos: [0.628, -0.2226, -0.4735], look: [-0.03, 0, 0], up: [0.5247, 0.7677, 0.3676], fov: 26.543 };
const PLATE = { id: 'plate', pts: [[0.12, -0.03], [0.12, 0.045], [-0.14, 0.045], [-0.14, -0.01], [-0.04, -0.012], [-0.02, -0.03]], x: [-0.02, 0.015], material: 'core', bevel: 0.002 };
function plate(e, name, material) {
  e.run('model_blueprint', { name, sheet: false, blueprint: { units: 'm', materials: { core: material }, views: { side: { paths: [PLATE] } } } });
  e.run('model_build_layers', { name, view: 'side' });
}
const meanOf = (r) => { const im = decodePNG(Buffer.from(r.image)); let s = 0; for (let i = 0; i < im.data.length; i += 4) s += im.data[i] + im.data[i + 1] + im.data[i + 2]; return s / (im.data.length / 4) / 3; };

test('Y4 #1: the guard reads a shot given as base64 (what the page sends), and a black subject on a lit backdrop', () => {
  const W = 40, H = 30, n = W * H;
  const black = Buffer.alloc(n * 4); for (let k = 3; k < black.length; k += 4) black[k] = 255;
  const lit = Buffer.alloc(n * 4, 120);
  assert.deepEqual(blackShots([{ rgba: lit.toString('base64') }, { rgba: black.toString('base64') }], W, H), [1], 'a base64 shot is decoded');
  assert.deepEqual(blackShots([{ rgba: lit }, { rgba: black }], W, H), [1], 'bytes still work');
  // the subject (400 px) is black although the backdrop is lit: the page counts the subject's dark pixels
  assert.deepEqual(blackShots([{ rgba: lit, drawn: 400, dark: 398 }, { rgba: lit, drawn: 400, dark: 40 }, { rgba: lit, drawn: 20, dark: 20 }], W, H), [0], 'subject black');
  const rep = blackReply([0], [{ label: 'camera' }], null, (p) => p, [{ drawn: 400, dark: 398 }]);
  assert.match(rep.render_black, /camera/);
  assert.match(rep.render_black, /subject/);
});

test('Y4 #1: a bevelled plate in dark_anodised is lit from a low camera (was a black frame), like the same plate without anisotropy', { skip: skip || false, timeout: 240_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    plate(e, 'aniso', { lib: 'dark_anodised', color: '#26282c' });
    plate(e, 'plain', { color: '#26282c', metal: 0.68, rough: 0.36 });
    const out = {};
    for (const name of ['aniso', 'plain']) for (const look of ['studio', 'showroom']) {
      const r = await e.run('model_preview', { name, renderer: 'three', look, set: false, views: [VIEW], size: [400, 300] });
      out[`${name}/${look}`] = meanOf(r);
      assert.equal(r.render_black, undefined, `${name} under ${look}: no black frame (${r.render_black})`);
      if (process.env.Y4_OUT) fs.writeFileSync(path.join(process.env.Y4_OUT, `black-${name}-${look}.png`), Buffer.from(r.image));
    }
    console.log('mean sheet level', Object.entries(out).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', '));
    for (const look of ['studio', 'showroom']) assert.ok(Math.abs(out[`aniso/${look}`] - out[`plain/${look}`]) < 0.25 * out[`plain/${look}`] + 2, `${look}: the anisotropic plate is as bright as the plain one (${out[`aniso/${look}`].toFixed(1)} vs ${out[`plain/${look}`].toFixed(1)})`);
  } finally { setPreviewService(old); await s.close(); }
});
