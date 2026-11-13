// X13 item 1: canopy glass you see through (tinted, the interior and a screen behind it visible) with a reflection
// streak of a strip light (reflect, tint, clarity); a flat tinted panel (an opened lid) works too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x13g-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}b`, `${p}c`, `${p}d`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
const RIM = { r0: [-1, 1, -1], r1: [1, 1, -1], r2: [1, 1, 1], r3: [-1, 1, 1] };
const CAN = { ca: [-0.95, 1, -0.95], cb: [0.95, 1, -0.95], cc: [0.6, 1.6, -0.6], cd: [-0.6, 1.6, -0.6], ce: [-0.95, 1, 0.95], cf: [0.95, 1, 0.95], cg: [0.6, 1.6, 0.6], ch: [-0.6, 1.6, 0.6] };
const CANF = [['cd', 'cc', 'cg', 'ch'], ['ca', 'cb', 'cc', 'cd'], ['cf', 'ce', 'ch', 'cg'], ['ce', 'ca', 'cd', 'ch'], ['cb', 'cf', 'cg', 'cc']];
/** A tub (a cavity), a pale seat block and an emissive screen inside, and optionally a canopy over it. */
function pit(e, name, canopy) {
  const masses = [
    { id: 'tub', tub: { rim: ['r0', 'r1', 'r2', 'r3'], depth: 0.9, wall: 0.06 }, material: { lib: 'painted_metal', color: '#8a9096' } },
    { id: 'seat', faces: BOXF('s'), material: { color: '#e0e0e0', metal: 0, rough: 0.6 } },
    { id: 'scr', faces: BOXF('k'), material: 'screen' },
  ];
  if (canopy) masses.push({ id: 'can', faces: CANF, ...canopy });
  return e.run('model_form', { name, form: { points: { ...RIM, ...CAN, ...P8(-0.3, 0.1, -0.3, 0.3, 0.7, 0.3, 's'), ...P8(0.55, 0.55, -0.93, 0.9, 0.85, -0.88, 'k') }, masses } });
}
const W = 320, H = 240, VIEW = { pos: [0, 3.2, 3.4], look: [0, 0.6, 0], fov: 40 };
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
function patch(img, at, s = 5) {
  const c = [0, 0, 0]; let n = 0;
  for (let y = Math.round(at[1]) - s; y <= Math.round(at[1]) + s; y++) for (let x = Math.round(at[0]) - s; x <= Math.round(at[0]) + s; x++) { const i = (y * img.width + x) * 4; c[0] += img.data[i]; c[1] += img.data[i + 1]; c[2] += img.data[i + 2]; n++; }
  return c.map((v) => v / n);
}
/** Pixels inside the canopy's screen box that are near white and brighter than the open pit there (a reflection streak, not the amber tint). */
function streakPixels(img, ref, box) {
  let n = 0;
  for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) {
    const i = (y * img.width + x) * 4, p = [img.data[i], img.data[i + 1], img.data[i + 2]];
    const q = [ref.data[i], ref.data[i + 1], ref.data[i + 2]];
    if (lum(p) > 190 && Math.max(...p) - Math.min(...p) < 60 && lum(p) - lum(q) > 50) n++;
  }
  return n;
}

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());

test('X13 #1: canopy glass shows the seat and the screen behind it, tinted, with a bright reflection streak', { skip: skip || false, timeout: 240_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const cam = camOf({ ...VIEW, size: [W, H] });
    const seatAt = cam.project([0, 0.7, 0]), scrAt = cam.project([0.72, 0.7, -0.88]);
    const corners = Object.values(CAN).map((p) => cam.project(p));
    const box = [Math.max(0, Math.floor(Math.min(...corners.map((q) => q[0])))), Math.max(0, Math.floor(Math.min(...corners.map((q) => q[1])))), Math.min(W, Math.ceil(Math.max(...corners.map((q) => q[0])))), Math.min(H, Math.ceil(Math.max(...corners.map((q) => q[1]))))];
    const shot = async (name) => decodePNG(Buffer.from((await e.run('model_preview', { name, renderer: 'three', views: [VIEW], size: [W, H], look: 'showroom' })).image));
    pit(e, 'open', null);
    const r = pit(e, 'glass', { canopy: true });
    assert.ok(r, 'the form builds');
    const pitA = pit(e, 'amber', { canopy: { tint: '#d9902c', reflect: 0.8, clarity: 0.8 } });
    assert.ok(pitA);
    const [open, glass, amber] = [await shot('open'), await shot('glass'), await shot('amber')];
    const seat0 = patch(open, seatAt), seat1 = patch(glass, seatAt), seat2 = patch(amber, seatAt);
    // the interior shows through: the seat keeps at least 45 % of its open brightness, and the glass tints it
    assert.ok(lum(seat1) > 0.45 * lum(seat0), `default canopy: seat seen through it ${seat1.map(Math.round)} vs open ${seat0.map(Math.round)}`);
    assert.ok(lum(seat2) > 0.45 * lum(seat0), `amber canopy: seat ${seat2.map(Math.round)} vs open ${seat0.map(Math.round)}`);
    assert.ok(seat2[0] > seat2[2] + 40, `amber tint on what is behind (${seat2.map(Math.round)})`);
    // the emissive screen behind the glass still glows (drawn after the glass, not hidden by its depth)
    const scr0 = patch(open, scrAt, 2), scr2 = patch(amber, scrAt, 2);
    assert.ok(lum(scr2) > 0.5 * lum(scr0) && scr2[1] > 90, `screen through the glass ${scr2.map(Math.round)} vs open ${scr0.map(Math.round)}`);
    // a reflection streak: near-white pixels on the glass that the open pit does not have there
    const st1 = streakPixels(glass, open, box), st2 = streakPixels(amber, open, box);
    assert.ok(st1 >= 40, `default canopy streak pixels ${st1}`);
    assert.ok(st2 >= 40, `amber canopy streak pixels ${st2}`);
    // reflect:0 = no streak (the opt-out)
    pit(e, 'plain', { canopy: { tint: '#d9902c', reflect: 0 } });
    const plain = await shot('plain');
    const st3 = streakPixels(plain, open, box);
    assert.ok(st3 < 10, `reflect 0 draws no streak (${st3})`);
    console.log(`streak pixels: default ${st1}, amber ${st2}, reflect 0 ${st3}; seat open ${seat0.map(Math.round)} default ${seat1.map(Math.round)} amber ${seat2.map(Math.round)}; screen open ${scr0.map(Math.round)} amber ${scr2.map(Math.round)}`);
  } finally { setPreviewService(old); await s.close(); }
});

test('X13 #1: a flat tinted panel (an opened canopy lid) is see-through and tinted', { skip: skip || false, timeout: 180_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const pts = { ...P8(-0.3, 0, -0.3, 0.3, 0.6, 0.3, 's'), p0: [-0.8, 0.1, 0.7], p1: [0.8, 0.1, 0.7], p2: [0.8, 1.1, 0.9], p3: [-0.8, 1.1, 0.9] };
    const mk = (name, panel) => e.run('model_form', { name, form: { points: pts, masses: [{ id: 'seat', faces: BOXF('s'), material: { color: '#e0e0e0', metal: 0, rough: 0.6 } }, ...(panel ? [{ id: 'lid', faces: [['p0', 'p1', 'p2', 'p3']], canopy: { tint: '#d9902c', frame: false } }] : [])] } });
    mk('nolid', false); mk('lid', true);
    const V = { pos: [0, 1.2, 3.2], look: [0, 0.4, 0], fov: 35 };
    const at = camOf({ ...V, size: [W, H] }).project([0, 0.45, 0.3]);
    const shot = async (name) => decodePNG(Buffer.from((await e.run('model_preview', { name, renderer: 'three', views: [V], size: [W, H], look: 'showroom' })).image));
    const a = patch(await shot('nolid'), at), b = patch(await shot('lid'), at);
    assert.ok(lum(b) > 0.4 * lum(a), `seat behind the lid ${b.map(Math.round)} vs no lid ${a.map(Math.round)}`);
    assert.ok(b[0] > b[2] + 30, `tinted (${b.map(Math.round)})`);
  } finally { setPreviewService(old); await s.close(); }
});
