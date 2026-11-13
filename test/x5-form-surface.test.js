// X5: round-three tester items on form surfaces (neutral made-up shapes only: slabs, a chamfered block).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x5-'));
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/** A chamfered block (2 x 0.3 x 2 m) as form faces: a long 0.14 m chamfer strip on its +x top edge. */
const PROFILE = [[-1, 0], [1, 0], [1, 0.2], [0.9, 0.3], [-1, 0.3]];
function block(material) {
  const points = {};
  PROFILE.forEach(([x, y], i) => { points[`f${i}`] = [x, y, 1]; points[`b${i}`] = [x, y, -1]; });
  const n = PROFILE.length, faces = [PROFILE.map((_, i) => `f${i}`), PROFILE.map((_, i) => `b${n - 1 - i}`)];
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; faces.push([`f${i}`, `b${i}`, `b${j}`, `f${j}`]); }
  return { points, masses: [{ id: 'blk', faces, material }] };
}
const shot = (e, name) => decodePNG(Buffer.from(e.run('model_preview', { name, renderer: 'software', views: [{ yaw: 20, pitch: 50 }], size: 192 }).image));
/** Mean local standard deviation (5 x 5 windows) of luminance inside the image's central window (the block's top face). */
function localStd(img) {
  let s = 0, n = 0;
  const cx = img.width >> 1, cy = Math.round(img.height * 0.42);
  for (let y = cy - 14; y <= cy + 14; y++) for (let x = cx - 30; x <= cx + 30; x++) {
    let a = 0, a2 = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const l = lum(img.data, ((y + dy) * img.width + x + dx) * 4); a += l; a2 += l * l; }
    s += Math.sqrt(Math.max(0, a2 / 25 - (a / 25) ** 2)); n++;
  }
  return s / n;
}

test('item 1: grime on a form mass renders (local variance on the top face), as the reply says; grime 0 stays clean', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'clean', form: block({ lib: 'satin_white', grime: 0, scuffs: 0, edges: 0, cavity: 0 }) });
  const r = e.run('model_form', { name: 'dirty', form: block({ lib: 'satin_white', grime: 1, scuffs: 0.5, scale: 0.5 }) });
  const m = r.masses[0];
  assert.match(m.wear_drawn, /grime 1 on \d+ faces/);
  assert.match(m.wear_drawn, /0\.5 m tiles/, m.wear_drawn);
  assert.ok(!(m.surface_warnings || []).some((w) => /tiled at the wrong size/.test(w)), JSON.stringify(m.surface_warnings));
  const a = localStd(shot(e, 'clean')), b = localStd(shot(e, 'dirty'));
  assert.ok(b > a + 1.5 && b > 2 * a, `grime mottles the face: local std ${a.toFixed(2)} clean -> ${b.toFixed(2)} grime 1`);
});

test('item 1: edge wear on a form mass brightens the chamfer strip along the ridge', () => {
  const e = new Engine({ home: tmp() });
  const base = { color: '#6a6e74', metal: 0.3, rough: 0.5 };
  e.run('model_form', { name: 'e0', form: block({ ...base }) });
  const r = e.run('model_form', { name: 'e1', form: block({ ...base, edges: 1 }) });
  assert.match(r.masses[0].wear_drawn, /edges 1 on [1-9]\d* faces/, r.masses[0].wear_drawn);
  const A = shot(e, 'e0'), B = shot(e, 'e1');
  let up = 0, down = 0;
  for (let i = 0; i < A.data.length; i += 4) { const d = lum(B.data, i) - lum(A.data, i); if (d > 6) up++; else if (d < -6) down++; }
  assert.ok(up > 60 && up > 4 * down, `edge pixels get lighter: ${up} lighter, ${down} darker`);
});

test('item 1: the reply lists only what was drawn: a key with no faces to land on says so', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'c', form: block({ color: '#808080', cavity: 0.8 }) });
  assert.match(r.masses[0].wear_drawn, /cavity 0\.8 on 0 faces \(no concave creases/);
});
