// X13 (after the next/3d merge): a mass with styled grime plus streaks reports both in wear_drawn, on the 2 x 1 x 4 m
// block of the INT8 checks (top and sides in 4 bays), before and after a traced facet and a skin cut on it. INT8 noted
// "grime 0.5 on 0 faces (every face took another wear texture)" there; this pins that grime and streaks both land on faces.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { camOf } from '../src/model/formcam.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'x13-wear-'));
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
function block(wear) {
  const points = {}, faces = [], zs = [-2, -1, 0, 1, 2];
  zs.forEach((z, k) => { points[`a${k}`] = [-1, 0, z]; points[`b${k}`] = [1, 0, z]; points[`c${k}`] = [1, 1, z]; points[`d${k}`] = [-1, 1, z]; });
  for (let k = 0; k < 4; k++) {
    const j = k + 1;
    faces.push([`d${k}`, `c${k}`, `c${j}`, `d${j}`], [`b${k}`, `a${k}`, `a${j}`, `b${j}`], [`c${k}`, `b${k}`, `b${j}`, `c${j}`], [`a${k}`, `d${k}`, `d${j}`, `a${j}`]);
  }
  faces.push(['a0', 'b0', 'c0', 'd0'], ['d4', 'c4', 'b4', 'a4']);
  return { mirror: false, points, masses: [{ id: 'body', faces, material: { color: '#9aa0a6' }, wear }], cameras: { ref: { ...TCAM } } };
}
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
const DECK = [[-0.7, 1, -1.7], [0.7, 1, -1.7], [0.7, 1, 0.3], [-0.7, 1, 0.3]];
const body = (r) => r.masses.find((m) => m.mass === 'body').wear_drawn;

test('styled grime plus streaks: wear_drawn has grime and streaks on faces, for every style, after a trace and a skin cut', () => {
  const e = new Engine({ home: tmp() });
  for (const style of ['speckle', 'patchy', 'streak', 'cloud']) {
    const w = body(e.run('model_form', { name: `b_${style}`, form: block({ grime: { style, amount: 0.5 }, streaks: 0.3, seed: 1 }) }));
    assert.match(w, new RegExp(`^grime ${style} 0\\.5 on [1-9]\\d* faces, streaks 0\\.3 on [1-9]\\d* faces`), w);
  }
  const flat = body(e.run('model_form', { name: 'flat', form: block({ grime: 0.5, streaks: 0.3, seed: 1 }) }));
  assert.match(flat, /^grime 0\.5 on [1-9]\d* faces, streaks 0\.3 on [1-9]\d* faces/, flat);
  e.run('model_form', { name: 'b_patchy', trace: { cam: 'ref', mass: 'body', polys: [{ id: 'deck', pts: DECK.map(tpx) }] } });
  const p = e.run('model_form', { name: 'b_patchy', patch: { masses: { body: { detail: [{ skin: 'body.deck', op: 'cut', inset: 0.12, slats: { n: 6 }, sink: 0.1 }] } } } });
  const w = body(p);
  assert.match(w, /^grime patchy 0\.5 on [1-9]\d* faces, streaks 0\.3 on [1-9]\d* faces/, w);
  assert.doesNotMatch(w, /on 0 faces/, w);
});
