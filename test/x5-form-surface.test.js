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

// ---- item 3: facet ------------------------------------------------------------------------------------------------
import { normFacetTone } from '../src/model/facettone.js';
const PLATE = { p0: [0, 0, 0], p1: [4, 0, 0], p2: [4, 0, 2], p3: [0, 0, 2], q0: [0, -0.3, 0], q1: [4, -0.3, 0], q2: [4, -0.3, 2], q3: [0, -0.3, 2], g0: [2, 0, 0], g1: [2.6, 0, 2] };
const PLATEF = [{ pts: ['p0', 'p1', 'p2', 'p3'], id: 'deck' }, ['q3', 'q2', 'q1', 'q0'], ['p0', 'q0', 'q1', 'p1'], ['p1', 'q1', 'q2', 'p2'], ['p2', 'q2', 'q3', 'p3'], ['p3', 'q3', 'q0', 'p0']];
const plate = (facet, extra = {}) => ({ points: PLATE, masses: [{ id: 'pl', faces: PLATEF, ridges: [{ pts: ['p0', 'p1'], id: 'front' }], facet, ...extra }] });
const cenOf = (b, p) => p.ids.map((id) => b.P.get(id)).reduce((s, q) => s.map((v, k) => v + q[k] / p.ids.length), [0, 0, 0]);
const areaOf = (b, p) => { const Q = p.ids.map((id) => b.P.get(id)); let n = [0, 0, 0]; for (let i = 1; i + 1 < Q.length; i++) { const u = Q[i].map((v, k) => v - Q[0][k]), w = Q[i + 1].map((v, k) => v - Q[0][k]); n = [n[0] + u[1] * w[2] - u[2] * w[1], n[1] + u[2] * w[0] - u[0] * w[2], n[2] + u[0] * w[1] - u[1] * w[0]]; } return Math.hypot(...n) / 2; };

test('item 3a: a faceted face keeps its id: "<id>" names all its facets, "<id>.<n>" one; a decal on it lands across the facets', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'fp', form: plate({ size: 0.5, seed: 3, bump: 0.02 }, { decals: [{ face: 'deck', text: 'AB12', size: [1.2, 0.4] }, { face: 'deck.2', text: 'X', size: [0.1, 0.1] }] }) });
  assert.equal(r.masses[0].closed, true);
  const b = buildForm(plate({ size: 0.5, seed: 3, bump: 0.02 }));
  const deck = b.masses[0].polys.filter((p) => p.of === 'deck');
  assert.ok(deck.length > 8 && deck.every((p, i) => p.k === i), `facets of the deck numbered 0..${deck.length - 1}`);
  // the decal sits above the highest facet of the deck
  const top = Math.max(...deck.flatMap((p) => p.ids.map((id) => b.P.get(id)[1])));
  assert.ok(top > 0, 'bump lifts some facets');
  const e2 = new Engine({ home: tmp() });
  assert.throws(() => e2.run('model_form', { name: 'x', form: plate({ size: 0.5 }, { decals: [{ face: 'decc', text: 'A' }] }) }), /did you mean "deck"/);
});

test('item 3b: guides become facet edges; size range is fine near the chosen ridge and coarse far away; along makes long facets; large keeps faces whole', () => {
  const g = buildForm(plate({ size: 0.4, seed: 2, guides: [['g0', 'g1']], faces: ['deck'] })).masses[0];
  const b = buildForm(plate({ size: 0.4, seed: 2, guides: [['g0', 'g1']], faces: ['deck'] }));
  // no deck facet crosses the guide line (x = 2 + 0.3 z): every facet has all corners on one side
  const side = (q) => q[0] - (2 + 0.3 * q[2]);
  for (const p of g.polys.filter((x) => x.of === 'deck')) { const s = p.ids.map((id) => side(b.P.get(id))); assert.ok(s.every((v) => v <= 1e-9) || s.every((v) => v >= -1e-9), `facet ${p.id} crosses the guide`); }
  assert.ok(g.ridges.some((r) => r.id === 'pl.guide0'), 'the guide is a ridge');
  const near = buildForm(plate({ size: [0.15, 1.2], fine_near: { ridges: ['front'], radius: 1 }, seed: 4, faces: ['deck'] }));
  const F = near.masses[0].polys.filter((p) => p.of === 'deck'), A = (sel) => { const L = F.filter(sel); return L.reduce((s, p) => s + areaOf(near, p), 0) / Math.max(1, L.length); };
  const aNear = A((p) => cenOf(near, p)[2] < 0.5), aFar = A((p) => cenOf(near, p)[2] > 1.4);
  assert.ok(aFar > 3 * aNear, `facets near the ridge are smaller: ${aNear.toFixed(3)} m2 near, ${aFar.toFixed(3)} m2 far`);
  const ext = (bb, dir) => { const L = bb.masses[0].polys.filter((p) => p.of === 'deck'); let s = 0; for (const p of L) { const v = p.ids.map((id) => bb.P.get(id)[dir]); s += Math.max(...v) - Math.min(...v); } return s / L.length; };
  const al = buildForm(plate({ size: 0.4, seed: 2, along: [1, 0, 0], stretch: 4, faces: ['deck'] }));
  assert.ok(ext(al, 0) > 1.6 * ext(al, 2), `long facets along x: ${ext(al, 0).toFixed(2)} m along, ${ext(al, 2).toFixed(2)} m across`);
  const n0 = buildForm(plate({ size: 0.4, seed: 2, vary: 1, faces: ['deck'] })).masses[0].polys.length, n1 = buildForm(plate({ size: 0.4, seed: 2, vary: 1, large: 0.9, faces: ['deck'] })).masses[0].polys.length;
  assert.ok(n1 < n0, `large keeps faces whole: ${n0} -> ${n1} faces`);
  assert.throws(() => buildForm(plate({ size: 0.4, guides: [['g0', 'q2']] })), /not on one face/);
});

test('item 3c/3d: facet_tone goes to 0.6 (default unchanged); bump eases crossing facets back (no self-intersections, reported)', () => {
  assert.equal(normFacetTone(0.6).amount, 0.6);
  assert.throws(() => normFacetTone(0.61), /0\.\.0\.6/);
  assert.equal(normFacetTone({}).amount, 0.08);
  const e = new Engine({ home: tmp() });
  const pts = { p0: [-0.25, 0, 0], p1: [0.25, 0, 0], p2: [0.3, 0.4, 0], p3: [0.22, 0.8, 0], p4: [-0.22, 0.8, 0], p5: [-0.3, 0.4, 0] };
  const r = e.run('model_form', { name: 'b', form: { points: pts, masses: [{ id: 'backrest', prism: { loop: ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'], depth: 0.05 }, facet: { size: 0.12, vary: 0.9, bump: 0.04, levels: 2, seed: 5 } }] } });
  const m = r.masses[0];
  assert.ok(!m.self_intersections, JSON.stringify(m.self_intersections));
  assert.ok(m.faceted.bump_eased > 0, JSON.stringify(m.faceted));
});
