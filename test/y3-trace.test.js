// Y3 item 2: trace fixes. Neutral made-up shapes (a block, a twisted wedge, a banded box), synthetic cameras.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { camOf } from '../src/model/formcam.js';
import { buildForm } from '../src/model/form.js';
import { Engine } from '../src/engine.js';
import { modelDefs } from '../src/modelops.js';
import { encodePNG } from '../src/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y3t-'));
const TCAM = { pos: [3.2, 3, 5], look: [0, 0.4, 0], fov: 40, size: [800, 600] };
const tpx = (X) => camOf(TCAM).project(X).slice(0, 2).map((v) => Math.round(v * 100) / 100);
const stored = (e, name) => JSON.parse(JSON.stringify(modelDefs(e).get(name).blueprint.form));
/** A closed box lo..hi as form faces, ids <p>0..7. */
function box(p, lo, hi, extra = {}) {
  const pts = {}, c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  c.forEach((q, i) => { pts[`${p}${i}`] = q.map((t, k) => (t ? hi[k] : lo[k])); });
  const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].map((f) => f.map((i) => `${p}${i}`));
  return { points: pts, mass: { id: p, faces: F, ...extra } };
}
function formOf(...boxes) { return { points: Object.assign({}, ...boxes.map((b) => b.points)), masses: boxes.map((b) => b.mass), cameras: { ref: { ...TCAM } } }; }

test('2a: a corner drawn a few pixels off the mass is moved onto its outline and reported; the facet is made', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'a', form: formOf(box('blk', [-1, 0, -2], [1, 1, 2])) });
  // the top face, with two corners pushed 6 px outside the silhouette (beyond the far top edge x = -1)
  const top = [[-1, 1, -1.5], [0.6, 1, -1.2], [0.4, 1, 0.8], [-1, 1, 0.5]].map(tpx);
  const out = camOf(TCAM), a = out.project([-1, 1, 0]), b = out.project([-1.2, 1, 0]), dir = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...dir);
  const push = (q, d) => [q[0] + (dir[0] / l) * d, q[1] + (dir[1] / l) * d];
  const drawn = [push(top[0], 6), top[1], top[2], push(top[3], 6)];
  const r = e.run('model_form', { name: 'a', trace: { cam: 'ref', mass: 'blk', polys: [{ id: 'deck', pts: drawn }] } });
  assert.equal(r.trace.facets, 1, JSON.stringify(r.trace));
  assert.equal(r.trace.not_projected, undefined);
  assert.match(r.trace.clamped[0], /^deck: corner 0 [\d.]+ px, corner 3 [\d.]+ px$/);
  const moved = [...r.trace.clamped[0].matchAll(/([\d.]+) px/g)].map((x) => Number(x[1]));
  assert.ok(moved.every((d) => d >= 2.5 && d <= 8.5), `moved ${moved} px (drawn 6 px off along a slanted line)`);
  const m = r.masses.find((x) => x.mass === 'blk');
  assert.equal(m.closed, true);
  assert.ok(!m.self_intersections);
  // snap_px:0 keeps the old rule
  const e2 = new Engine({ home: tmp() });
  e2.run('model_form', { name: 'a', form: formOf(box('blk', [-1, 0, -2], [1, 1, 2])) });
  const r2 = e2.run('model_form', { name: 'a', trace: { cam: 'ref', mass: 'blk', snap_px: 0, polys: [{ id: 'deck', pts: drawn }] } });
  assert.equal(r2.trace.facets, 0);
  assert.match(r2.trace.not_projected[0], /deck \(a corner misses the mass\)/);
});

test('2a: a polygon mostly off the mass is dropped with the reason; one far corner of many reaches further', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'a', form: formOf(box('blk', [-1, 0, -2], [1, 1, 2])) });
  const top = [[-0.5, 1, -1.5], [0.6, 1, -1.2], [0.4, 1, 0.8], [-0.6, 1, 0.5]].map(tpx);
  const r = e.run('model_form', { name: 'a', trace: { cam: 'ref', mass: 'blk', polys: [{ id: 'air', pts: [top[0], [20, 20], [60, 20], [60, 60]] }, { id: 'deck', pts: top }] } });
  assert.equal(r.trace.facets, 1);
  assert.match(r.trace.not_projected[0], /^air \(most of it misses the mass \(3 of 4 corners\)\)$/);
});

test('2b: a facet takes the material of the face most of it was cut from, not of the first generator (a rim band)', () => {
  const e = new Engine({ home: tmp() });
  // one mass, two lofts: a thin band in its own material first, then the body under it (shared ring r)
  const ring = (y) => [[-1, y, -2], [1, y, -2], [1, y, 2], [-1, y, 2]], points = {};
  [['a', 0], ['r', 1], ['s', 1.04]].forEach(([p, y]) => ring(y).forEach((q, i) => { points[p + i] = q; }));
  const L = (p) => [0, 1, 2, 3].map((i) => p + i);
  const f = { points, masses: [{ id: 'pod', loft: [{ loops: [L('r'), L('s')], material: { color: '#c9a227', metal: 1 } }, { loops: [L('a'), L('r')] }], close: true }], cameras: { ref: { ...TCAM } } };
  e.run('model_form', { name: 'p', form: f });
  // the facet covers the body's side and runs up over the band
  const side = [[1, 0.2, -1.5], [1, 1.04, -1.5], [1, 1.04, 0.5], [1, 0.2, 0.5]].map(tpx);
  const r = e.run('model_form', { name: 'p', trace: { cam: 'ref', mass: 'pod', polys: [{ id: 'flank', pts: side }] } });
  assert.equal(r.trace.facets, 1, JSON.stringify(r.trace));
  const b = buildForm(stored(e, 'p'));
  const fl = b.masses[0].polys.filter((p) => p.id === 'pod.flank');
  assert.equal(fl.length, 1, b.masses[0].polys.map((p) => p.id).join(','));
  assert.equal(fl[0].mat, undefined, 'the facet keeps the body material (got ' + JSON.stringify(fl[0].mat) + ')');
});

/** A wedge whose slanted top is a quad 0.03 m off planar. */
function wedge() {
  const points = { a0: [-1, 0, 1], a1: [1, 0, 1], a2: [1, 0, -1], a3: [-1, 0, -1], t0: [-1, 0.5, 1], t1: [1, 0.5, 1], t2: [1, 1.0, -1], t3: [-1, 0.94, -1] };
  const faces = [['t0', 't1', 't2', 't3'], ['a3', 'a2', 'a1', 'a0'], ['a0', 'a1', 't1', 't0'], ['a1', 'a2', 't2', 't1'], ['a2', 'a3', 't3', 't2'], ['a3', 'a0', 't0', 't3']];
  return { points, masses: [{ id: 'nose', faces }], cameras: { ref: { ...TCAM } } };
}
const onTop = (x, z) => { const s = (1 - z) / 2, y = 0.5 + s * (0.5 - 0.06 * ((1 - x) / 2)); return [x, y + 0.2, z]; };   // above the top; the ray lands on it

test('2d: polygons drawn on a face that is not flat all become facets (was "no visible face inside"), mass closed, no crossing faces', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'w', form: wedge() });
  const P = (L) => L.map(([x, z]) => tpx(onTop(x, z)));
  const polys = [{ id: 'pa', pts: P([[-0.8, 0.8], [-0.1, 0.8], [-0.1, 0.1], [-0.8, 0.1]]) }, { id: 'pb', pts: P([[0.1, 0.8], [0.8, 0.8], [0.8, 0.1], [0.1, 0.1]]) }, { id: 'pc', pts: P([[-0.8, -0.1], [-0.1, -0.1], [-0.1, -0.8], [-0.8, -0.8]]) }, { id: 'pd', pts: P([[0.1, -0.1], [0.8, -0.1], [0.8, -0.8], [0.1, -0.8]]) }];
  const r = e.run('model_form', { name: 'w', trace: { cam: 'ref', mass: 'nose', polys } });
  assert.equal(r.trace.facets, 4, JSON.stringify(r.trace));
  assert.equal(r.trace.not_projected, undefined);
  assert.equal(r.trace.non_planar_split, 1);
  const m = r.masses.find((x) => x.mass === 'nose');
  assert.equal(m.closed, true);
  assert.ok(!m.self_intersections, JSON.stringify(m.self_intersections));
});

test('2d: stored traces are listed and removed (one polygon, or the whole trace)', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'a', form: formOf(box('blk', [-1, 0, -2], [1, 1, 2])) });
  const top = [[-0.5, 1, -1.5], [0.6, 1, -1.2], [0.4, 1, 0.8], [-0.6, 1, 0.5]].map(tpx), side = [[1, 0.2, -1.5], [1, 0.8, -1.5], [1, 0.8, 0.5], [1, 0.2, 0.5]].map(tpx);
  e.run('model_form', { name: 'a', trace: { cam: 'ref', mass: 'blk', polys: [{ id: 'deck', pts: top }, { id: 'flank', pts: side }], ridges: [[tpx([-0.7, 1, 1.5]), tpx([0.7, 1, 1.4])]] } });
  const l = e.run('model_form', { name: 'a', trace: { list: true } });
  assert.deepEqual(l.traces, [{ id: 'blk', cam: 'ref', polys: ['blk.deck', 'blk.flank'], ridges: 1 }]);
  assert.match(l.next, /remove/);
  const r1 = e.run('model_form', { name: 'a', trace: { remove: 'blk.flank' } });
  assert.deepEqual(r1.trace_removed, ['blk.flank']);
  assert.deepEqual(stored(e, 'a').masses[0].trace.polys.map((p) => p.id), ['deck']);
  const r2 = e.run('model_form', { name: 'a', trace: { remove: 'blk' } });
  assert.deepEqual(r2.trace_removed, ['blk (1 polygon, 1 ridge line)']);
  assert.equal(stored(e, 'a').masses[0].trace, undefined);
  assert.throws(() => e.run('model_form', { name: 'a', trace: { remove: 'nope' } }), /no stored trace "nope".*trace:\{list:true\}/);
});

test('2c: tone_from:"ref" finds one light for the reference from every traced mass; retone re-tones all of them with one call or a given light', () => {
  const home = tmp(), e = new Engine({ home });
  const A = box('lft', [-1.6, 0, -1], [-0.2, 1, 1]), B = box('rgt', [0.2, 0, -1], [1.6, 0.6, 1]);
  const polyA = { top: [[-1.5, 1, -0.9], [-0.3, 1, -0.9], [-0.3, 1, 0.9], [-1.5, 1, 0.9]].map(tpx), front: [[-1.5, 0.1, 1], [-0.3, 0.1, 1], [-0.3, 0.9, 1], [-1.5, 0.9, 1]].map(tpx), side: [[-0.2, 0.1, -0.9], [-0.2, 0.9, -0.9], [-0.2, 0.9, 0.9], [-0.2, 0.1, 0.9]].map(tpx) };
  const polyB = { top: [[0.3, 0.6, -0.9], [1.5, 0.6, -0.9], [1.5, 0.6, 0.9], [0.3, 0.6, 0.9]].map(tpx), front: [[0.3, 0.1, 1], [1.5, 0.1, 1], [1.5, 0.5, 1], [0.3, 0.5, 1]].map(tpx), side: [[1.6, 0.1, -0.9], [1.6, 0.5, -0.9], [1.6, 0.5, 0.9], [1.6, 0.1, 0.9]].map(tpx) };
  // a made-up reference lit from one direction: value = 60 + 180 * max(0, n . l)
  const lit = [0.3, 0.8, 0.52], val = (n) => Math.round(60 + 180 * Math.max(0, n[0] * lit[0] + n[1] * lit[1] + n[2] * lit[2]));
  const W = 800, H = 600, data = new Uint8ClampedArray(W * H * 4).fill(255);
  const inside = (q, L) => { let s = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > q[1]) !== (L[j][1] > q[1]) && q[0] < ((L[j][0] - L[i][0]) * (q[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) s = !s; return s; };
  const regions = [...[polyA, polyB].flatMap((p) => [[p.top, val([0, 1, 0])], [p.front, val([0, 0, 1])], [p.side, val([1, 0, 0])]])];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = [x + 0.5, y + 0.5], hit = regions.find(([L]) => inside(q, L)), v = hit ? hit[1] : 30; data.set([v, v, v, 255], (y * W + x) * 4); }
  const file = path.join(home, 'ref.png');
  fs.writeFileSync(file, encodePNG(W, H, data));
  const f = formOf(A, B); f.cameras.ref = { ...TCAM, image: file };
  e.run('model_form', { name: 't', form: f });
  const pl = (p) => [{ id: 'top', pts: p.top }, { id: 'front', pts: p.front }, { id: 'side', pts: p.side }];
  const r1 = e.run('model_form', { name: 't', trace: { cam: 'ref', mass: 'lft', polys: pl(polyA), tone_from: 'ref' } });
  const r2 = e.run('model_form', { name: 't', trace: { cam: 'ref', mass: 'rgt', polys: pl(polyB), tone_from: 'ref' } });
  const k1 = r1.trace.tone_from_ref.light_dir, k2 = r2.trace.tone_from_ref.light_dir;
  assert.ok(Array.isArray(k1) && Array.isArray(k2));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  assert.ok(dot(k2, lit) / Math.hypot(...lit) > 0.9, `the joint light ${k2} is near the true one`);
  assert.deepEqual(r2.trace.tone_from_ref.masses, ['lft', 'rgt'], 'the second trace re-tones the first mass with the shared light');
  assert.deepEqual(r2.trace.tone_from_ref.key_dir, k2, 'key_dir kept as before');
  // one light: both masses' stored trace say the same light
  const F = stored(e, 't');
  assert.deepEqual(F.trace_light.ref.dir, k2);
  // retone with a given light: every auto tone recomputed, one call, reported once
  const r3 = e.run('model_form', { name: 't', trace: { retone: { cam: 'ref', light: [0.3, 0.8, 0.52] } } });
  assert.deepEqual(r3.trace_retoned.masses, ['lft', 'rgt']);
  assert.equal(r3.trace_retoned.facets, 6);
  assert.equal(r3.trace_retoned.light_from, 'given');
  const st = stored(e, 't').masses.flatMap((m) => m.trace.polys.map((p) => p.tone));
  // the reference is exactly that light on one albedo: every step is small
  assert.ok(st.every((t) => Math.abs(t) < 0.12), `steps under the true light: ${st}`);
});

test('2d: an unchanged mass with crossing faces is not the next step of every later reply', () => {
  const e = new Engine({ home: tmp() });
  // a bow-tie mass (faces cross) and a clean box
  const bad = { points: { p0: [0, 0, 0], p1: [1, 0, 0], p2: [1, 1, 0], p3: [0, 1, 0], q0: [0.2, 0.5, -0.5], q1: [0.8, 0.5, -0.5], q2: [0.8, 0.5, 0.5], q3: [0.2, 0.5, 0.5] }, mass: { id: 'cross', faces: [['p0', 'p1', 'p2', 'p3'], ['q0', 'q1', 'q2', 'q3']] } };
  const r0 = e.run('model_form', { name: 'x', form: formOf(bad, box('ok', [2, 0, 0], [3, 1, 1])) });
  assert.match(r0.next, /^fix cross/);
  const r1 = e.run('model_form', { name: 'x', patch: { points: { ok6: [3, 1.2, 1] } } });
  assert.doesNotMatch(r1.next, /^fix cross/, r1.next);
  assert.match(JSON.stringify(r1.known_issues), /cross/);
  assert.ok(!(r1.masses || []).some((m) => m.mass === 'cross'), 'the unchanged mass is not listed again');
  // touching the bad mass brings its fix back
  const r2 = e.run('model_form', { name: 'x', patch: { points: { q0: [0.2, 0.5, -0.6] } } });
  assert.match(r2.next, /^fix cross/);
});

// ---- 2e: blueprint parts and placed models ---------------------------------------------------------------------------
const R = (z0, y0, z1, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
const SCAM = { pos: [1.2, 0.5, 0.9], look: [0, 0, 0], fov: 30, size: [640, 480] };
test("2e: form {visible} lists blueprint parts with their seen share and what covers them (was masses:[])", () => {
  const e = new Engine({ home: tmp() });
  e.run("model_blueprint", { name: "bp", sheet: false, blueprint: { units: "m", views: { side: { paths: [
    { id: "slab", pts: R(-0.25, -0.05, 0.25, 0.05), x: [-0.1, 0.1] },
    { id: "plate", pts: R(-0.3, -0.12, 0.3, 0.12), x: [0.15, 0.17] },   // a big plate between the camera and the slab
    { id: "knob", pts: R(-0.02, 0.2, 0.02, 0.24), x: [-0.02, 0.02] },   // above both, in the clear
  ] } } } });
  e.run("model_build_layers", { name: "bp" });
  const r = e.run("model_form", { name: "bp", merge: { cameras: { ref: { ...SCAM } } }, visible: { cam: "ref" } });
  const rows = Object.fromEntries(r.visible.masses.map((m) => [m.mass, m]));
  assert.deepEqual(Object.keys(rows).sort(), ["knob", "plate", "slab"]);
  assert.equal(rows.slab.kind, "part");
  assert.ok(rows.plate.visible > 0.95 && rows.knob.visible > 0.95, JSON.stringify(rows));
  assert.ok(rows.slab.visible < 0.6, "the slab is partly behind the plate: " + rows.slab.visible);
  assert.equal(rows.slab.covered_by[0].mass, "plate");
});
test("2e: form {visible} lists placed models; trace on a blueprint part names the one call that converts it", () => {
  const e = new Engine({ home: tmp() });
  e.run("model_create", { name: "crate", style: "smooth", unwrap: false, parts: [{ type: "box", w: 0.2, h: 0.2, d: 0.2 }] });
  e.run("model_create", { name: "yard", style: "smooth", unwrap: false, parts: [{ type: "model", model: "crate", id: "near", at: [0.3, 0, 0.225] }, { type: "model", model: "crate", id: "far", at: [0, 0, 0] }] });
  const r = e.run("model_form", { name: "yard", merge: { cameras: { ref: { pos: [2, 0.1, 1.5], look: [0, 0.1, 0], fov: 30, size: [640, 480] } } }, visible: true });
  const rows = Object.fromEntries(r.visible.masses.map((m) => [m.mass, m]));
  assert.equal(rows.near.kind, "model");
  assert.ok(rows.near.visible > 0.95, JSON.stringify(rows));
  assert.ok(rows.far.visible < 0.7 && rows.far.covered_by[0].mass === "near", JSON.stringify(rows));
  assert.throws(() => e.run("model_form", { name: "yard", trace: { cam: "ref", mass: "near", polys: [{ pts: [[1, 1], [9, 1], [9, 9]] }] } }), /"near" is a placed model \("crate"\): trace on that model.s own form/);
  const e2 = new Engine({ home: tmp() });
  e2.run("model_blueprint", { name: "bp", sheet: false, blueprint: { units: "m", views: { side: { paths: [{ id: "Slab", pts: R(-0.25, -0.05, 0.25, 0.05), x: [-0.1, 0.1] }] } } } });
  e2.run("model_build_layers", { name: "bp" });
  e2.run("model_form", { name: "bp", merge: { cameras: { ref: { ...SCAM } } } });
  let msg = "";
  try { e2.run("model_form", { name: "bp", trace: { cam: "ref", mass: "slab", polys: [{ pts: [[1, 1], [9, 1], [9, 9]] }] } }); } catch (err) { msg = err.message; }
  assert.match(msg, /is a blueprint part, not a form mass\. One call converts it and traces on it: form \{name:"bp", to_form:\{part:"slab", as:"slab_f"\}, trace:\{cam:"ref", mass:"slab_f", polys:\[\.\.\]\}\}/);
  // and that one call works: the top of the slab traced through the camera
  const cam = camOf(SCAM), px = (X) => cam.project(X).slice(0, 2);
  const ok = e2.run("model_form", { name: "bp", to_form: { part: "slab", as: "slab_f" }, trace: { cam: "ref", mass: "slab_f", polys: [{ id: "lid", pts: [[-0.05, 0.05, -0.15], [0.05, 0.05, -0.15], [0.05, 0.05, 0.15], [-0.05, 0.05, 0.15]].map(px) }] } });
  assert.equal(ok.trace.facets, 1, JSON.stringify(ok.trace));
});
