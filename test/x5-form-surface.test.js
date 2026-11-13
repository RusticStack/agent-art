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

// ---- item 2: defs + use ------------------------------------------------------------------------------------------
import { buildForm } from '../src/model/form.js';
const SEAT = { a: [-1, 0, -1], b: [1, 0, -1], c: [1, 0, 1], d: [-1, 0, 1], e: [-1, 0.5, -1], f: [1, 0.5, -1], g: [1, 0.5, 1], h: [-1, 0.5, 1] };
const SEATF = [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['b', 'c', 'g', 'f'], ['c', 'd', 'h', 'g'], ['d', 'a', 'e', 'h']];
const bbOf = (P, pre) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const [id, p] of P) if (id.startsWith(pre)) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } return { lo, hi }; };

test('item 2: a numeric box inside a def follows use.at, rotate and scale (it used to stay at the origin)', () => {
  const form = {
    points: SEAT,
    defs: { stick: { masses: [{ id: 'grip', box: { at: [0, 0.27, 0], size: [0.07, 0.14, 0.4] } }] } },
    masses: [{ id: 'seat', faces: SEATF }, { use: 'stick', id: 'st_a', at: [0.4, 0.5, 0.2] }, { use: 'stick', id: 'st_b', at: [-0.4, 0.5, 0.2], rotate: [0, 90, 0], scale: 2 }],
  };
  const b = buildForm(form);
  const A = bbOf(b.P, 'st_a.'), B = bbOf(b.P, 'st_b.');
  assert.ok(Math.abs((A.lo[0] + A.hi[0]) / 2 - 0.4) < 1e-6 && Math.abs((A.lo[1] + A.hi[1]) / 2 - 0.77) < 1e-6, `copy a centred on its at + the def centre: ${JSON.stringify(A)}`);
  // rotated 90 deg about y and scaled 2: the 0.4 m long side now runs along x and is 0.8 m
  assert.ok(Math.abs(B.hi[0] - B.lo[0] - 0.8) < 1e-6 && Math.abs(B.hi[2] - B.lo[2] - 0.14) < 1e-6, `copy b turned and scaled: ${JSON.stringify(B)}`);
  for (const m of b.masses.filter((x) => x.id !== 'seat')) { assert.equal(m.topo.open.length + m.topo.nonManifold.length, 0, m.id); assert.ok(m.polys.some((p) => p.id === `${m.id}.box0_top`), 'box face ids kept'); }
});

test('item 2: def boxes in a mirrored form give closed copies on both sides; coincident and far-away uses are warned', () => {
  const e = new Engine({ home: tmp() });
  const form = {
    mirror: 'x', points: SEAT,
    defs: { slot: { masses: [{ id: 's', material: 'trim', box: { at: [0, 0, 0], size: [0.16, 0.08, 0.4] } }, { id: 't', box: { at: [0, 0.06, 0], size: [0.1, 0.04, 0.3] } }] } },
    masses: [{ id: 'hull', faces: SEATF }, { use: 'slot', id: 'sl1', at: [0.6, 0.55, 0.3], rotate: [0, 25, 0] }, { use: 'slot', id: 'sl2', at: [0.6, 0.55, 0.3], rotate: [0, 25, 0] }, { use: 'slot', id: 'sl3', at: [30, 0, 0] }],
  };
  const r = e.run('model_form', { name: 'slots', form });
  for (const m of r.masses.filter((x) => /^sl/.test(x.mass))) { assert.equal(m.closed, true, `${m.mass}: ${JSON.stringify(m)}`); assert.ok(!m.non_manifold && !m.self_intersections, JSON.stringify(m)); }
  assert.ok(r.masses.find((m) => m.mass === 'sl1_s').faces === 12, 'the copy and its mirror twin');
  assert.ok(r.use_warnings.some((w) => /"sl2" lands exactly on "sl1"/.test(w)), JSON.stringify(r.use_warnings));
  assert.ok(r.use_warnings.some((w) => /"sl3" sits outside the model/.test(w)), JSON.stringify(r.use_warnings));
});

// ---- item 4: the mirror plane ------------------------------------------------------------------------------------
/** An 8-point ring authored in full (both halves) at z, the -x half nudged by jit metres (hand-typed numbers). */
function fullRing(z, p, jit) {
  const R = [[0, 1], [0.6, 0.8], [0.9, 0.4], [0.7, 0], [0, -0.1], [-0.7, 0], [-0.9, 0.4], [-0.6, 0.8]], ids = ['top', 'sh', 'ch', 'lo', 'bot', 'lo_l', 'ch_l', 'sh_l'];
  const pts = {}; R.forEach(([x, y], i) => { pts[`${p}${ids[i]}`] = [x < 0 ? x - jit : x, y, z]; });
  return { pts, loop: ids.map((i) => `${p}${i}`) };
}
test('item 4: a full-ring loft with caps across the mirror plane builds closed (hand-typed -x halves welded or left unmirrored)', () => {
  const e = new Engine({ home: tmp() });
  for (const [jit, facet] of [[0, null], [0.0003, null], [0.004, null], [0.0003, { size: 0.3, seed: 2 }]]) {
    const a = fullRing(0, 'a', jit), b = fullRing(-2, 'b', jit);
    const r = e.run('model_form', { name: 'rear', form: { mirror: 'x', points: { ...a.pts, ...b.pts }, masses: [{ id: 'rear', loft: [{ loops: [a.loop, b.loop] }], faces: [{ pts: a.loop, id: 'rear_front' }, { pts: b.loop.slice().reverse(), id: 'rear_back' }], ...(facet ? { facet } : {}) }] } });
    const m = r.masses[0];
    assert.equal(m.closed, true, `jitter ${jit}: ${JSON.stringify(m).slice(0, 300)}`);
    assert.ok(!m.non_manifold && !m.self_intersections, JSON.stringify(m).slice(0, 300));
    if (jit === 0.0003) assert.ok(r.point_warnings.some((w) => /"ach_l" moved 0.3 mm onto the exact mirror of "ach"/.test(w)), JSON.stringify(r.point_warnings));
    if (jit === 0.004) assert.ok(r.point_warnings.some((w) => /mass "rear" is given on both sides/.test(w)), JSON.stringify(r.point_warnings));
  }
});
test('item 4: two given points on the same spot are named; a point a hair off the plane is snapped onto it', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'pts', form: { mirror: 'x', points: { ...SEAT, a: [-1, 0, -1], spare: [1, 0, 1], mid: [0.0012, 0.5, 0] }, masses: [{ id: 'hull', faces: SEATF }] } });
  assert.ok(r.point_warnings.some((w) => /"c" and "spare" are at the same place/.test(w)), JSON.stringify(r.point_warnings));
  assert.ok(r.point_warnings.some((w) => /"mid" x 0.0012 m snapped onto the mirror plane/.test(w)), JSON.stringify(r.point_warnings));
});
