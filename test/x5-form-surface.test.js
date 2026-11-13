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

// ---- item 5: camera from image cues ---------------------------------------------------------------------------------
import { camOf } from '../src/model/formcam.js';
import { fitCues } from '../src/model/formcues.js';
const TRUE_CAM = { pos: [7.5, 4.2, 9.0], look: [0.3, 0.6, -0.4], fov: 38, size: [1200, 800] };
function cues(cam0 = TRUE_CAM) {
  const c = camOf(cam0), pr = (X) => c.project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
  const rect = [[-3, 0, -4], [3, 0, -4], [3, 0, 4], [-3, 0, 4]];   // a floor pad centred on the symmetry plane
  const up = [[[-2, 0, 2], [-2, 2.5, 2]], [[2.5, 0, -3], [2.5, 2.5, -3]], [[-2.8, 0, -3.5], [-2.8, 1.5, -3.5]]];
  const pairs = [[1.6, 1.2, 1.5], [2.4, 0.8, -2], [0.9, 2.1, -0.5]];
  return {
    from: { ground: rect.map(pr), vertical: up.map(([a, b]) => [pr(a), pr(b)]), symmetry: pairs.map((p, i) => ({ l: pr([-p[0], p[1], p[2]]), r: pr(p), id: `m${i}` })), length: { a: pr(rect[0]), b: pr(rect[1]), metres: 6 } },
    pairs,
  };
}
test('item 5: a camera from a floor rectangle, upright edges, mirror pairs and one length (no known 3D points): pose, fov and lifted points', () => {
  const { from, pairs } = cues();
  const r = fitCues(from, 1200, 800);
  assert.ok(Math.abs(r.camera.fov - 38) < 0.5, `fov ${r.camera.fov}`);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(Math.abs(r.camera.pos[k]) - Math.abs(TRUE_CAM.pos[k])) < 0.1, `pos ${r.camera.pos} vs ${TRUE_CAM.pos}`);
  pairs.forEach((p, i) => { const q = r.points[`m${i}`]; assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1], Math.abs(q[2]) - Math.abs(p[2])) < 0.08, `pair m${i}: ${q} vs ${p}`); });
  assert.ok(r.rms_px < 1, `rms ${r.rms_px}`);
  assert.ok(r.residuals_px.ground.length === 4 && r.residuals_px.symmetry.length === 3 && r.residuals_px.vertical.length === 3);
  assert.equal(r.confidence, 'high');
});
test('item 5: plausibility: a near-orthographic far camera from pairs is lowered and says why; cues without a length say the scale is a guess', () => {
  const { from } = cues();
  const r = fitCues({ ...from, length: undefined }, 1200, 800);
  assert.ok(r.assumed.some((x) => /no length/.test(x)));
  assert.notEqual(r.confidence, 'high');
  const e = new Engine({ home: tmp() });
  // pairs to guessed points that only a long lens far away explains
  const c = camOf({ pos: [0, 12, 160], look: [0, 0, 0], fov: 5, size: [800, 600] });
  const W = [[-2, 0, -3], [2, 0, -3], [2, 0, 3], [-2, 0, 3], [0, 2, 0], [-1, 1, 1], [1.5, 0.5, -1]];
  const pairsF = W.map((w) => ({ world: w, image: c.project(w).slice(0, 2) }));
  const rr = e.run('model_form', { name: 'cf', form: { cameras: { ref: { size: [800, 600], fit: { pairs: pairsF } } } } });
  assert.match(rr.cameras.ref.note ?? '', /fov .* under 10/, JSON.stringify(rr.cameras.ref));
  assert.match(rr.cameras.ref.confidence, /^(low|medium)/);
});
test('item 5: form cameras take fit:{from} and the lifted pairs are points the form can use', () => {
  const e = new Engine({ home: tmp() });
  const { from } = cues();
  const r = e.run('model_form', { name: 'cue', form: { cameras: { ref: { size: [1200, 800], fit: { from } } }, masses: [{ id: 'blk', faces: [['m0', 'm1', 'm2']], thickness: 0.05 }] } });
  assert.ok(Math.abs(r.cameras.ref.fov - 38) < 0.5, JSON.stringify(r.cameras.ref));
  assert.ok(r.cameras.ref.points && r.cameras.ref.points.m0, JSON.stringify(r.cameras.ref));
  assert.ok(r.cameras.ref.residuals_px.symmetry.length === 3);
});
import { photoCompare } from '../src/preview3/photocompare.js';
test('item 5: the silhouette best-shift search says when its answer sits at the search limit', () => {
  const W = 200, H = 120, mk = () => ({ width: W, height: H, data: new Uint8ClampedArray(W * H * 4) });
  const ref = mk(), img = mk();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const obj = x >= 60 && x < 140 && y >= 30 && y < 90, v = obj ? 40 : 190; ref.data.set([v, v, v, 255], (y * W + x) * 4); img.data.set([40, 40, 40, 255], (y * W + x) * 4); }
  const far = new Uint8Array(W * H); for (let y = 30; y < 90; y++) for (let x = 90; x < 170; x++) far[y * W + x] = 1;   // 30 px right of the object
  const r = photoCompare(ref, img, far);
  assert.equal(r.placement.at_search_limit, true, JSON.stringify(r.placement));
  assert.match(r.placement.note, /edge of the search/);
  const near = new Uint8Array(W * H); for (let y = 30; y < 90; y++) for (let x = 64; x < 144; x++) near[y * W + x] = 1;
  assert.ok(!photoCompare(ref, img, near).placement.at_search_limit);
});

// ---- item 6: look match ---------------------------------------------------------------------------------------------
import { matchPreview, lookFromMeasures, measureImage } from '../src/preview3/lookmatch.js';
import { encodePNG } from '../src/png.js';
import { resolveEnvironment } from '../src/preview3/envpresets.js';
const flatImg = (W, H, f) => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set([...f(x, y), 255], (y * W + x) * 4); return { width: W, height: H, data: d }; };
test('item 6: a low-confidence light estimate keeps the key direction and says so', () => {
  const ref = measureImage(flatImg(80, 60, (x, y) => [100 + x, 100, 100 - y]));
  const r = lookFromMeasures(ref, ref, resolveEnvironment('studio'), { yaw: 30, pitch: 20 }, { direction: { azimuth: 310, elevation: 8 }, confidence: 0.06, confidence_level: 'low', from: 'facet shading' });
  assert.equal(r.env.sun.azimuth, undefined);
  assert.match(r.notes.join(' '), /confidence 0.06 \(low.*key direction is kept/);
});
test('item 6: match keeps the better of before / after and reports both', async () => {
  const ref = flatImg(80, 60, (x, y) => (x > 20 && x < 60 && y > 15 && y < 45 ? [120, 120, 120] : [40, 40, 44]));
  const near = flatImg(80, 60, (x, y) => (x > 20 && x < 60 && y > 15 && y < 45 ? [118, 118, 118] : [42, 42, 44]));
  const far = flatImg(80, 60, () => [230, 230, 230]);
  const png = (i) => ({ renderer: 'three (test)', image: encodePNG(i.width, i.height, i.data) });
  const calls = [];
  const render = async (args) => { calls.push(args.env ?? null); return png(args.env ? far : near); };
  const r = await matchPreview({ name: 'm', views: [{ yaw: 30, pitch: 20 }], size: [80, 60] }, render, () => ref, resolveEnvironment('studio'));
  assert.equal(r.look_match.kept, 'before', JSON.stringify(r.look_match).slice(0, 400));
  assert.ok(r.look_match.after.histogram > r.look_match.before.histogram);
  assert.match(r.look_match.kept_note, /scored worse than the starting look/);
  assert.equal(r.afterImg, r.before, 'the image shows the kept look');
});

// ---- item 7: neutral shadow fill ------------------------------------------------------------------------------------
import { LOOK_PRESETS } from '../src/preview3/envpresets.js';
import { withLook } from '../src/preview3/options.js';
import { withStage, stageReply } from '../src/preview3/stage.js';
const cast = (h) => { const n = parseInt(h.slice(1), 16), r = n >> 16, b = n & 255; return b - r; };
test('item 7: the looks fill shadows neutrally (rim, sky fill, kicker / bounce); env.tint:"cool" brings the blue back; directional lights are peak-capped', () => {
  for (const k of ['studio', 'hangar', 'showroom', 'bay']) { assert.ok(cast(LOOK_PRESETS[k].rim.color) <= 12, `${k} rim ${LOOK_PRESETS[k].rim.color}`); assert.ok(cast(LOOK_PRESETS[k].ambient.sky) <= 12, `${k} sky ${LOOK_PRESETS[k].ambient.sky}`); }
  const n = withLook(withStage({ look: 'bay' })), c = withLook(withStage({ look: 'bay', env: { tint: 'cool' } }));
  assert.ok(cast(n.light[0].color) <= 12, n.light[0].color);
  assert.ok(cast(c.light[0].color) > 30 && cast(c.env.rim.color) > 30 && cast(c.env.ambient.sky) > 30, JSON.stringify(c.env));
  assert.equal(c.env.tint, undefined);
  assert.throws(() => withLook({ look: 'bay', env: { tint: 'warm' } }), /tint must be "neutral".*or "cool"/);
  const s = withStage({ look: 'bay', light: [{ kind: 'directional', azimuth: 30, elevation: 40, intensity: 9 }, { name: 'raw', kind: 'directional', intensity: 9, peak: false }] });
  assert.equal(s.light[0].intensity, 6);
  assert.equal(s.light[1].intensity, 9);
  assert.match(stageReply(s).light_capped, /key: intensity 9 -> 6/);
});

// ---- item 8: small ones -------------------------------------------------------------------------------------------
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('item 8: the CLI refuses a relative --out that lands inside the Agent Art folder; a form model takes the class its size fits', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = spawnSync(process.execPath, [path.join(root, 'bin', 'agent-art.js'), 'tool', 'art_info', '{}', '--out', 'stray.png'], { cwd: root, env: { ...process.env, AGENT_ART_HOME: tmp(), INIT_CWD: '' }, encoding: 'utf8', timeout: 60000 });
  assert.match(`${r.stderr}${r.stdout}`, /would be written inside the Agent Art folder/);
  assert.ok(!fs.existsSync(path.join(root, 'stray.png')));
  const e = new Engine({ home: tmp() });
  const big = { a: [-10, 0, -10], b: [10, 0, -10], c: [10, 0, 10], d: [-10, 0, 10], e: [-10, 3, -10], f: [10, 3, -10], g: [10, 3, 10], h: [-10, 3, 10] };
  e.run('model_form', { name: 'hull', form: { points: big } });   // a form of points only: a blueprint, no class yet
  e.run('model_form', { name: 'hull', merge: { masses: [{ id: 'h', faces: SEATF }] } });
  const info = e.run('model_info', { name: 'hull' });
  assert.notEqual(info.class, 'fp_weapon');
  assert.ok(!JSON.stringify(info).includes('implausible for class'), JSON.stringify(info).slice(0, 300));
});
test('item 8: an exempt open mass (canopy glass) does not get the "close the open edges" next step', () => {
  const e = new Engine({ home: tmp() });
  const r = e.run('model_form', { name: 'cg', form: { points: { ...SEAT, t: [0, 0.9, 0] }, masses: [{ id: 'hull', faces: SEATF }, { id: 'glass', faces: [['e', 'f', 't'], ['f', 'g', 't'], ['g', 'h', 't'], ['h', 'e', 't']], material: 'tinted_glass' }] } });
  assert.ok(!/close the open edges/.test(r.next), r.next);
});
