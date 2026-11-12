// F1 faceted 3D effects and atmosphere (Node side): the shared simulation (a byte-identical copy of the runtime's),
// its determinism and life rules, closed chunky shapes, the faceted sky data, the post options, the `fx` model part
// (geometry, materials, the runtime marker in metres) and the preview options (fx_time, post, facet_sky).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { helpText } from '../src/docs.js';
import { resolveFX, fxInstances, fxShapeTriangles, FX_STRIDE, FX_KIND_NAMES, resolveFacetSky, facetSkyData, FACET_SKY_NAMES, resolvePost, GRADE_NAMES } from '../src/fx3d/fxsim.js';
import { withFxPreview, withFxTime, fxJob, fxReply } from '../src/fx3d/preview.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-fx3d-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models here'); } });
const built = (parts, style = 'smooth') => buildModel({ name: 't', ...(style === 'smooth' ? { style: 'smooth', class: 'prop' } : {}), parts: [].concat(parts), unwrap: false }, ctx());
const bounds = (r) => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const g of r.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], g.pos[i + c] / 32); mx[c] = Math.max(mx[c], g.pos[i + c] / 32); } return { mn, mx }; };

test('fxsim: the Node copy is byte-identical to the runtime package', () => {
  const a = fs.readFileSync(path.join(ROOT, 'packages/three/src/fxsim.js'), 'utf8'), b = fs.readFileSync(path.join(ROOT, 'src/fx3d/fxsim.js'), 'utf8');
  assert.equal(b, a, 'copy packages/three/src/fxsim.js to src/fx3d/fxsim.js');
});

test('fxsim: every kind is deterministic, finite and alive inside its life', () => {
  for (const kind of FX_KIND_NAMES) {
    const fx = resolveFX({ kind, seed: 4 }), t = kind === 'flash' ? 0.03 : 0.4;
    const a = new Float32Array(fx.count * FX_STRIDE), b = new Float32Array(fx.count * FX_STRIDE);
    const live = fxInstances(fx, t, a);
    fxInstances(resolveFX({ kind, seed: 4 }), t, b);
    assert.ok(live > 0, kind);
    assert.deepEqual(a, b, `${kind} same seed same numbers`);
    assert.ok(a.every(Number.isFinite), `${kind} finite`);
    for (let i = 0; i < fx.count; i++) { const o = i * FX_STRIDE, q = Math.hypot(a[o + 6], a[o + 7], a[o + 8], a[o + 9]); if (a[o + 3] > 0) assert.ok(Math.abs(q - 1) < 1e-4, `${kind} unit quaternion`); }
  }
  // a burst is over after its life; a loop never is
  const flash = resolveFX({ kind: 'flash' });
  assert.equal(fxInstances(flash, 1), 0);
  assert.ok(fxInstances(resolveFX({ kind: 'smoke' }), 1000) > 0);
  // unit scales every default length (32 = Agent Art's internal units per metre)
  assert.equal(resolveFX({ kind: 'exhaust' }, 32).length, 1.6 * 32);
});

test('fxsim: smoke grows and turns from the hot core to grey; a path trail is oldest at its first point', () => {
  const fx = resolveFX({ kind: 'smoke', count: 1, loop: false, speed: 0 });
  const early = new Float32Array(FX_STRIDE); fxInstances(fx, 0.3, early);
  const late = new Float32Array(FX_STRIDE); fxInstances(fx, 2.5, late);
  assert.ok(late[3] > early[3], 'bigger later');
  assert.ok(early[10] > early[12] + 0.2, 'hot (warm) first');
  assert.ok(Math.abs(late[10] - late[12]) < 0.1, 'grey later');
  const trail = resolveFX({ kind: 'smoke', path: [[0, 0, 0], [0, 0, 10]], count: 10, speed: 0 }), o = new Float32Array(10 * FX_STRIDE);
  fxInstances(trail, 0, o);
  assert.ok(o[3] > o[9 * FX_STRIDE + 3], 'the piece at the start is older (bigger) than the one at the end');
});

test('fxsim: errors name the field and the fix', () => {
  assert.throws(() => resolveFX({ kind: 'fire' }), /kind must be one of smoke/);
  assert.throws(() => resolveFX({ kind: 'smoke', ramp: [] }), /ramp must be 1-8 colours/);
  assert.throws(() => resolveFX({ kind: 'smoke', ramp: ['red'] }), /#rrggbb/);
  assert.throws(() => resolveFX({ kind: 'smoke', dir: [0, 0, 0] }), /non-zero/);
  assert.throws(() => resolveFX({ kind: 'smoke', path: [[0, 0, 0]] }), /at least two points/);
  assert.throws(() => resolveFX({ kind: 'smoke', shape: 'blob' }), /shape must be one of/);
});

test('fxsim: chunky shapes are closed (every edge used twice) with outward normals', () => {
  for (const s of ['puff', 'rock', 'cone', 'spike', 'shard', 'streak']) {
    const { positions: P, normals: N } = fxShapeTriangles(s, 3), edges = new Map(), key = (i) => P.slice(i, i + 3).map((x) => x.toFixed(5)).join(',');
    for (let v = 0; v < P.length; v += 9) for (const [a, b] of [[0, 3], [3, 6], [6, 0]]) { const k = [key(v + a), key(v + b)].sort().join('|'); edges.set(k, (edges.get(k) ?? 0) + 1); }
    assert.ok([...edges.values()].every((n) => n === 2), `${s} closed`);
    const cz = s === 'puff' || s === 'rock' ? 0 : 0.5;
    for (let v = 0; v < P.length; v += 9) { const c = [0, 1, 2].map((k) => (P[v + k] + P[v + 3 + k] + P[v + 6 + k]) / 3 - (k === 2 ? cz : 0)); assert.ok(c[0] * N[v] + c[1] * N[v + 1] + c[2] * N[v + 2] > -1e-6, `${s} outward`); }
  }
});

test('faceted sky: presets resolve, overrides merge, data is deterministic and on the unit sphere', () => {
  for (const n of FACET_SKY_NAMES) {
    const d = facetSkyData(resolveFacetSky(n));
    assert.ok(d.dome.positions.length / 9 > 500 && d.clouds.positions.length > 0, n);
    assert.equal(d.dome.colors.length / 4, d.dome.positions.length / 3);
    for (let i = 0; i < d.dome.positions.length; i += 3) assert.ok(Math.abs(Math.hypot(d.dome.positions[i], d.dome.positions[i + 1], d.dome.positions[i + 2]) - 1) < 1e-9);
  }
  assert.deepEqual(facetSkyData(resolveFacetSky('dusk')), facetSkyData(resolveFacetSky('dusk')));
  const s = resolveFacetSky({ preset: 'dusk', clouds: { count: 5 } });
  assert.equal(s.clouds.count, 5);
  assert.equal(s.clouds.layers, 3);
  assert.ok(facetSkyData(resolveFacetSky('night')).stars.positions.length > 0);
  assert.throws(() => resolveFacetSky('sunset'), /dusk, golden, day, night, storm/);
});

test('post: off unless asked, grade presets, dof needs a focus, unknown keys named', () => {
  assert.equal(resolvePost(undefined), null);
  const p = resolvePost({ grade: 'dusk', vignette: 0.6, dof: { focus: 5 }, shafts: 0.5, streaks: 0.2 });
  assert.equal(p.grade.preset, 'dusk');
  assert.equal(p.grade.vignette, 0.6);
  assert.deepEqual(p.dof, { focus: 5, aperture: 0.002, max_blur: 0.01 });
  assert.equal(resolvePost('warm').grade.preset, 'warm');
  assert.ok(GRADE_NAMES.includes('none'));
  assert.throws(() => resolvePost({ dof: {} }), /focus: metres/);
  assert.throws(() => resolvePost({ bloom: 1 }), /does not know bloom/);
  assert.throws(() => resolvePost({ grade: 'sepia' }), /grade must be one of none/);
});

test('fx part: chunky geometry at t, one material per ramp colour, a marker in metres for the runtime', () => {
  const r = built({ type: 'fx', kind: 'smoke', t: 1, size: [0.2, 1], at: [0, 1, 0] });
  assert.ok(r.mesh.triangles > 100);
  assert.ok(r.mesh.groups.size <= 5);
  const mk = r.markers.find((m) => m.kind === 'fx');
  assert.deepEqual(mk.data.fx, { kind: 'smoke', size: [0.2, 1] });
  assert.deepEqual(mk.pos, [0, 32, 0]);
  const b = bounds(r);
  assert.ok(b.mn[1] > 0 && b.mx[1] < 4, `smoke around y 1 m: ${b.mn[1]}..${b.mx[1]}`);
  // exhaust: two glowing cones along -z, additive
  const ex = built({ type: 'fx', kind: 'exhaust', length: 2 });
  assert.ok([...ex.mesh.groups.values()].every((g) => g.tex.material?.additive));
  assert.ok(Math.abs(bounds(ex).mn[2] + 2) < 0.4);
  // pixel style: the same effect in px (32 per metre)
  const px = built({ type: 'fx', kind: 'flash', t: 0.03 }, 'pixel');
  assert.ok(px.mesh.triangles > 0);
  // deterministic
  assert.deepEqual([...built({ type: 'fx', kind: 'debris', t: 0.5 }).mesh.groups.values()].map((g) => g.pos), [...built({ type: 'fx', kind: 'debris', t: 0.5 }).mesh.groups.values()].map((g) => g.pos));
});

test('fx part: a dead moment and an unknown option are notes; no kind is smoke, a wrong kind an error', () => {
  const r = built({ type: 'fx', kind: 'flash', t: 3 });
  assert.equal(r.mesh.triangles, 0);
  assert.match(JSON.stringify(r.parts ?? r), /no live piece at t 3 s/);
  assert.ok(built({ type: 'fx' }).mesh.triangles > 0);
  assert.throws(() => built({ type: 'fx', kind: 'fire' }), /kind must be one of smoke/);
});

test('preview options: fx_time sets every fx part, facet_sky brings its env, post is checked', () => {
  const def = { name: 'x', parts: [{ type: 'box' }, { type: 'fx', kind: 'smoke', t: 1 }, { type: 'group', parts: [{ type: 'fx', kind: 'flash' }] }] };
  const d2 = withFxTime(def, 0.25);
  assert.equal(d2.parts[1].t, 0.25);
  assert.equal(d2.parts[2].parts[0].t, 0.25);
  assert.equal(def.parts[1].t, 1, 'the stored definition is not changed');
  assert.equal(withFxTime(def, undefined), def);
  assert.equal(withFxPreview({ name: 'x' }).env, undefined);
  assert.equal(withFxPreview({ facet_sky: 'dusk' }).env, 'pink_dusk');
  assert.equal(withFxPreview({ facet_sky: 'night', env: 'noon' }).env, 'noon');
  assert.throws(() => withFxPreview({ fx_time: -1 }), /fx_time must be seconds/);
  assert.throws(() => withFxPreview({ post: { focus: 3 } }), /does not know focus/);
  const job = fxJob({ post: 'warm', facet_sky: 'day' });
  assert.equal(job.post.grade.preset, 'warm');
  assert.equal(job.facet_sky.name, 'day');
  assert.deepEqual(fxJob({}), {});
  assert.match(fxReply({ fx_time: 0.2, post: { dof: { focus: 4 } }, facet_sky: 'storm' }), /t 0.2 s; post: dof focus 4 m; facet sky storm/);
});

test('help: the fx3d section lists the kinds, the runtime helpers and the preview options', () => {
  const h = helpText({ topic: '3d', section: 'fx3d' });
  for (const w of ['exhaust', 'facet_sky', 'fx_time', 'createFX', 'attachFX', 'createParticles', 'createFacetSky', 'attachGrade']) assert.match(h, new RegExp(w));
});
