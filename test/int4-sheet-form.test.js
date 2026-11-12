// INT4: DS1 design sheets draw FM1 forms as FM1 builds them (generators, ops, edits). Neutral made-up shapes.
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

test('INT4 sheet: faces made by FM1 generators, ops and edits are drawn (DS1 formOf uses FM1 buildForm)', () => {
  const F = formOf({ form: POD });
  assert.equal(F.faces.length, 24, 'loft 12 + two fans 6 each');
  assert.ok(F.faces.every((f) => f.pts.length >= 3 && f.pts.every((p) => p.length === 3)));
  // ops: an extrude adds side faces; the lenient reader saw none of them
  const CUBE = { a: [0, 0, 0], b: [1, 0, 0], c: [1, 1, 0], d: [0, 1, 0], e: [0, 0, 1], f: [1, 0, 1], g: [1, 1, 1], h: [0, 1, 1] };
  const faces = [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['c', 'd', 'h', 'g'], ['a', 'e', 'h', 'd'], ['b', 'c', 'g', 'f']].map((pts, i) => ({ pts, id: `s${i}` }));
  const ex = formOf({ form: { points: CUBE, masses: [{ id: 'box', faces, ops: [{ extrude: 's1', d: 0.4 }] }] } });
  assert.ok(ex.faces.length >= 10, `extrude adds faces: ${ex.faces.length}`);
  assert.ok(ex.faces.some((f) => f.pts.some((p) => p[2] > 1.3)), 'the extruded cap sits 0.4 m out');
  // a stored edit replays (move a point)
  const moved = formOf({ form: { points: CUBE, masses: [{ id: 'box', faces }], edits: [{ op: 'move', pt: 'g', to: [1.5, 1.5, 1.5] }] } });
  assert.ok(moved.points.some((p) => p[0] === 1.5) || moved.faces.some((f) => f.pts.some((p) => p[0] === 1.5)), 'the edit moved g');
  // the lenient reader still serves forms FM1 refuses (a missing point is counted, not thrown)
  const loose = formOf({ form: { points: { a: [0, 0, 0], b: [1, 0, 0], c: [0, 1, 0] }, faces: [['a', 'b', 'c'], ['a', 'zz', 'b']] } });
  assert.deepEqual([loose.faces.length, loose.missing], [1, 1]);
  // drawn: a loft-only form paints the front view
  const r = renderSheet({ units: 'm', views: {}, form: POD, sheet: { views: { front: { cam: 'front' } } } }, { width: 1024 });
  const c = r.L.cells[0], v = r.rendered.get('front');
  let painted = 0; for (let i = 0; i < c.W * c.H; i++) if (v.rgba[i * 4] > 120) painted++;
  assert.ok(painted > 200, `the lofted faces are drawn: ${painted} px`);
});

