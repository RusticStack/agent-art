// P1.1: the smooth-style normal pass. Weld by position, split by crease angle and at material
// boundaries, area-and-angle weighted normals, face_weighted / flat / source modes, bevel faces that
// never bend a flat face, runs after booleans; positions, UVs, indices, skins and morphs untouched;
// export writes the normals. The pixel style keeps every builder's own normals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel, Mesh } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { parseGLB } from '../src/gltfcheck.js';
import { normalPass, NORMAL_MODES } from '../src/model/normals.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-normals-'));
const E = new Engine({ home });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { style: 'smooth', class: 'prop' };
const built = (parts, st = SM) => buildModel({ name: 't', ...st, parts }, ctx());
const deg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))))) * 180) / Math.PI;
const nrm = (g, i) => [g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]];
const P = (g, i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
/** Distinct normals per position (rounded), all groups: Map key -> [normal]. */
function byPosition(mesh) {
  const m = new Map();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) {
    const k = P(g, i).map((v) => Math.round(v * 1e3)).join(',');
    if (!m.has(k)) m.set(k, []);
    const L = m.get(k), n = nrm(g, i);
    if (!L.some((x) => deg(x, n) < 1e-3)) L.push(n);
  }
  return m;
}
/** Shading seams: two different normals at one position closer than 30 deg (a visible kink, not a crease). */
function seams(mesh) { let n = 0; for (const L of byPosition(mesh).values()) for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) if (deg(L[a], L[b]) > 0.5 && deg(L[a], L[b]) < 30) n++; return n; }

test('bevelled box: the six big faces shade exactly flat, the bevel strips blend between them (soft edge)', () => {
  const b = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.03, segments: 3 } }]);
  assert.deepEqual(b.normals, { mode: 'smooth', crease_deg: 35, hard_split_points: 0 }, 'reply: no hard split anywhere on a fully bevelled box');
  let flat = 0, strip = new Set();
  for (const g of b.mesh.groups.values()) for (const f of g.faces) for (let i = f.v; i < f.v + f.vc; i++) {
    if (!f.soft) { assert.ok(deg(nrm(g, i), f.n) < 1e-6, 'big face vertex = the face normal'); flat++; } else strip.add(nrm(g, i).map((v) => v.toFixed(3)).join());
  }
  assert.equal(flat, 24);
  assert.ok(strip.size > 20, `strip vertices carry many in-between normals (${strip.size})`);
  assert.equal(seams(b.mesh), 0);
  // the number chamfer in smooth is soft too: its strips interpolate, the faces stay flat
  const n = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: 0.03 }]);
  assert.equal(n.normals.hard_split_points, 0);
});

test('booleans: the pass runs after the cut; flat cut faces stay flat, curved cut walls round, no shading seams', () => {
  const b = built([{ type: 'box', w: 0.4, h: 0.2, d: 0.3, color: '#888888' }, { type: 'cylinder', r: 0.07, h: 0.4, segments: 24, at: [0, -0.1, 0], boolean: 'subtract' }]);
  assert.ok(b.normals, 'normal pass ran');
  assert.equal(seams(b.mesh), 0);
  for (const g of b.mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) {
    const p = P(g, i), n = nrm(g, i);
    const onHole = Math.abs(Math.hypot(p[0], p[2]) - 0.07 * 32) < 1e-3 && p[1] > 1e-3 && p[1] < 0.2 * 32 - 1e-3;
    if (onHole) assert.ok(deg(n, [-p[0], 0, -p[2]]) < 7.6, 'hole wall: radial (inward), within half a facet');
  }
  // a cut through a dome left kinks in the builder normals; the pass removes them (failing before P1.1)
  const dome = [{ type: 'dome', r: 0.25, h: 0.25, color: '#888888' }, { type: 'box', w: 0.12, h: 0.6, d: 0.12, at: [0.1, 0, 0], boolean: 'subtract' }];
  assert.ok(seams(built(dome, {}).mesh) > 0, 'pixel (builder normals): kinks at the cut');
  assert.equal(seams(built(dome).mesh), 0, 'smooth: none');
});

test('16-segment cylinder reads round in smooth and faceted with normals:"flat"; an explicit crease applies to round parts too', () => {
  const side = (mesh) => { const out = []; for (const g of mesh.groups.values()) for (const f of g.faces) if (Math.abs(f.n[1]) < 0.5) for (let i = f.v; i < f.v + f.vc; i++) out.push({ p: P(g, i), n: nrm(g, i), f }); return out; };
  const round = built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 16 }]);
  for (const v of side(round.mesh)) assert.ok(deg(v.n, [v.p[0], 0, v.p[2]]) < 1e-6, 'radial vertex normal');
  const flat = built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 16, normals: 'flat' }]);
  for (const v of side(flat.mesh)) assert.ok(deg(v.n, v.f.n) < 1e-6, 'facet normal');
  const creased = built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 16, crease: 10 }]);
  for (const v of side(creased.mesh)) assert.ok(deg(v.n, v.f.n) < 1e-6, 'crease 10 < 22.5 deg: faceted');
  // tops stay hard (90 deg > crease); flat:true (the builder flag) is honoured as normals:"flat"
  for (const g of round.mesh.groups.values()) for (const f of g.faces) if (f.n[1] > 0.9) for (let i = f.v; i < f.v + f.vc; i++) assert.ok(deg(nrm(g, i), [0, 1, 0]) < 1e-6);
  const fl = built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 16, flat: true }]);
  for (const v of side(fl.mesh)) assert.ok(deg(v.n, v.f.n) < 1e-6);
  // default class crease (35) on an 8-segment prism: 45 deg edges stay hard
  for (const v of side(built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 8 }]).mesh)) assert.ok(deg(v.n, v.f.n) < 1e-6);
});

/** Two quads folded by `fold` degrees along x = 0; big: width of the left one. */
function fold(foldDeg, opts = {}) {
  const m = new Mesh(), a = (foldDeg * Math.PI) / 180, W = opts.big ?? 1;
  const t1 = opts.t1 || { key: 'a', width: 1, height: 1 }, t2 = opts.t2 || t1;
  const L = [[-W, 0, 0], [0, 0, 0], [0, 0, 1], [-W, 0, 1]], R = [[0, 0, 0], [Math.cos(a), Math.sin(a), 0], [Math.cos(a), Math.sin(a), 1], [0, 0, 1]];
  const f1 = m.face(t1, L, [0, 1, 0], L.map(() => [0, 0]));
  const nR = [-Math.sin(a), Math.cos(a), 0], f2 = m.face(t2, R, nR, R.map(() => [0, 0]));
  Object.assign(f1, opts.f1 || {}); Object.assign(f2, opts.f2 || {});
  return { m, nL: [0, 1, 0], nR };
}
const at0 = (m) => { const out = []; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) if (Math.abs(g.pos[i * 3]) < 1e-9) out.push(nrm(g, i)); return out; };

test('crease angle, material boundaries, hard faces and modes on a folded pair of faces', () => {
  let { m } = fold(20); normalPass(m, { crease: 35 });
  for (const n of at0(m)) assert.ok(deg(n, [-Math.sin(Math.PI / 18), Math.cos(Math.PI / 18), 0]) < 1e-6, '20 deg < crease: one shared normal (equal faces: the bisector)');
  ({ m } = fold(50)); normalPass(m, { crease: 35 });
  assert.equal(new Set(at0(m).map((n) => n.map((v) => v.toFixed(4)).join())).size, 2, '50 deg > crease: split');
  // material boundary: same fold, different material (or texture) -> always split
  ({ m } = fold(10, { f1: { mat: 'paint' }, f2: { mat: 'rubber' } })); normalPass(m, { crease: 35 });
  assert.equal(new Set(at0(m).map((n) => n.map((v) => v.toFixed(4)).join())).size, 2);
  ({ m } = fold(10, { t2: { key: 'b', width: 1, height: 1 } })); normalPass(m, { crease: 35 });
  assert.equal(new Set(at0(m).map((n) => n.map((v) => v.toFixed(4)).join())).size, 2);
  // a face tagged hard keeps every edge hard
  ({ m } = fold(10, { f2: { hard: true } })); normalPass(m, { crease: 35 });
  assert.equal(new Set(at0(m).map((n) => n.map((v) => v.toFixed(4)).join())).size, 2);
  // area weighting: a big face pulls the shared normal toward itself; face_weighted keeps it exactly flat
  ({ m } = fold(20, { big: 10 })); normalPass(m, { crease: 35 });
  const sm = at0(m)[0];
  assert.ok(deg(sm, [0, 1, 0]) > 0.5 && deg(sm, [0, 1, 0]) < 10, `smooth: tilted a little (${deg(sm, [0, 1, 0])})`);
  let r = fold(20, { big: 10 }); normalPass(r.m, { crease: 35, mode: 'face_weighted' });
  for (const n of at0(r.m)) assert.ok(deg(n, [0, 1, 0]) < 1e-6, 'face_weighted: the big face stays flat');
  // a bevel face (soft) never bends the flat face, even at 50 deg over the crease
  r = fold(50, { f2: { soft: true } }); normalPass(r.m, { crease: 35 });
  for (const n of at0(r.m)) assert.ok(deg(n, [0, 1, 0]) < 1e-6);
  // flat and source modes
  r = fold(10, { f1: { nm: 'flat' }, f2: { nm: 'flat' } }); normalPass(r.m, { crease: 35 });
  assert.equal(new Set(at0(r.m).map((n) => n.map((v) => v.toFixed(4)).join())).size, 2);
  r = fold(10); const before = [...[...r.m.groups.values()][0].nrm]; normalPass(r.m, { crease: 35, mode: 'source' });
  assert.deepEqual([...[...r.m.groups.values()][0].nrm], before);
  assert.deepEqual(NORMAL_MODES, ['smooth', 'face_weighted', 'flat', 'source']);
});

test('weld tolerance: positions 0.05 mm apart weld, 1 mm apart do not (32 units per metre)', () => {
  const m = new Mesh(), t = { key: 'a', width: 1, height: 1 }, a = (20 * Math.PI) / 180;
  const gap = (d) => {
    const mm = new Mesh(), x = d * 32;
    mm.face(t, [[-1, 0, 0], [0, 0, 0], [0, 0, 1], [-1, 0, 1]], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]]);
    const R = [[x, 0, 0], [x + Math.cos(a), Math.sin(a), 0], [x + Math.cos(a), Math.sin(a), 1], [x, 0, 1]];
    mm.face(t, R, [-Math.sin(a), Math.cos(a), 0], R.map(() => [0, 0]));
    normalPass(mm, { crease: 35 });
    const g = [...mm.groups.values()][0];
    return deg(nrm(g, 1), [0, 1, 0]) > 1;
  };
  void m;
  assert.equal(gap(0.00005), true, 'welded: the shared normal tilts');
  assert.equal(gap(0.001), false, 'apart: each keeps its own');
});

test('positions, UVs, indices, skin and morph targets survive; export writes the normals', () => {
  const parts = [{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.02, segments: 2 }, texture: 'stone_n' }, { type: 'cylinder', r: 0.1, h: 0.3, segments: 16, at: [0.4, 0, 0] }];
  E.run('create', { name: 'stone_n', width: 16, height: 16 });
  E.run('draw', { canvas: 'stone_n', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#8a8478' }, { op: 'rect', x: 2, y: 2, w: 5, h: 5, color: '#5a5448' }] });
  const a = built(parts), b = built(parts.map((p) => ({ ...p, normals: 'source' })));
  const ga = [...a.mesh.groups.values()], gb = [...b.mesh.groups.values()];
  assert.equal(ga.length, gb.length);
  ga.forEach((g, i) => { assert.deepEqual(g.pos, gb[i].pos); assert.deepEqual(g.uv, gb[i].uv); assert.deepEqual(g.idx, gb[i].idx); });
  assert.ok(ga.some((g, i) => g.nrm.some((v, k) => Math.abs(v - gb[i].nrm[k]) > 1e-6)), 'only the normals changed');
  // morph targets, skinning and tangents through export
  E.run('model_create', { name: 'nm', ...SM, unwrap: false, parts: [{ type: 'box', name: 'body', w: 0.1, h: 0.6, d: 0.1, at: [0, 0, 0], bevel: { width: 0.01, segments: 2 }, color: '#888888' }], morphs: { wide: { set: { 0: { w: 0.2 } } } } });
  E.run('model_skeleton', { name: 'nm', skeleton: { template: 'chain', count: 2, from: [0, 0.6, 0], to: [0, 0, 0] } });
  E.run('model_skin', { name: 'nm', skin: { method: 'heat' } });
  const r = E.run('model_export', { name: 'nm' });
  const g = parseGLB(fs.readFileSync(r.file));
  const prim = g.json.meshes.flatMap((x) => x.primitives)[0];
  for (const k of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) assert.ok(prim.attributes[k] !== undefined, `${k} written`);
  assert.ok((prim.targets || []).length >= 1, 'morph target kept');
  const N = g.accessor(prim.attributes.NORMAL);
  for (let i = 0; i < N.length; i += 3) assert.ok(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 1) < 1e-4, 'unit normals');
});

test('pixel style: builder normals untouched, no normals reply; model and part options validated with a fix', () => {
  const p = built([{ type: 'box', w: 16, h: 16, d: 16, bevel: 2 }, { type: 'cylinder', r: 8, h: 16, segments: 16, at: [30, 0, 0] }], {});
  assert.equal(p.normals, undefined);
  assert.throws(() => built([{ type: 'box', normals: 'soft' }]), /normals must be "smooth".*"face_weighted".*"flat".*"source"/);
  assert.throws(() => built([{ type: 'box', crease: 200 }]), /crease must be an angle 0\.\.180 degrees/);
  assert.throws(() => buildModel({ name: 't', ...SM, normals: 'x', parts: [{ type: 'box' }] }, ctx()), /normals must be/);
  // model-level settings
  const fw = buildModel({ name: 't', ...SM, normals: 'face_weighted', crease: 50, parts: [{ type: 'box', w: 0.2, h: 0.2, d: 0.2 }] }, ctx());
  assert.deepEqual(fw.normals, { mode: 'face_weighted', crease_deg: 50, hard_split_points: 8 });
  const ch = buildModel({ name: 't', style: 'smooth', class: 'character', parts: [{ type: 'box', w: 0.2, h: 0.2, d: 0.2 }] }, ctx());
  assert.equal(ch.normals.crease_deg, 40, 'default crease from the class');
});

/** Flat (non-bevel, planar) faces bent away from their face normal, max degrees. */
function bentFlats(mesh) {
  let worst = 0;
  for (const g of mesh.groups.values()) for (const f of g.faces || []) {
    if (f.soft || g.overlay) continue;
    const p0 = P(g, f.v);
    let planar = true;
    for (let i = f.v; i < f.v + f.vc; i++) { const p = P(g, i); if (Math.abs((p[0] - p0[0]) * f.n[0] + (p[1] - p0[1]) * f.n[1] + (p[2] - p0[2]) * f.n[2]) > 1e-6) planar = false; }
    if (!planar) continue;
    for (let i = f.v; i < f.v + f.vc; i++) worst = Math.max(worst, deg(nrm(g, i), f.n));
  }
  return worst;
}

test('booleans of bevelled parts: flat faces stay exactly flat, no seams (union, difference, three-box union)', () => {
  const A = { type: 'box', w: 0.4, h: 0.2, d: 0.3, bevel: { width: 0.02, segments: 3 } }, B = { type: 'box', w: 0.2, h: 0.3, d: 0.1, at: [0.1, 0.05, 0.05], bevel: { width: 0.01, segments: 2 } };
  const cases = {
    union: [A, { ...B, boolean: 'union' }],
    difference: [A, { ...B, boolean: 'subtract' }],
    three: [A, { ...B, boolean: 'union', target: 0 }, { type: 'box', w: 0.1, h: 0.1, d: 0.5, at: [-0.1, 0.12, 0], bevel: { width: 0.01, segments: 3 }, boolean: 'union', target: 0 }],
  };
  for (const [k, parts] of Object.entries(cases)) {
    const b = built(parts);
    assert.ok(bentFlats(b.mesh) < 1e-3, `${k}: flat faces flat (bent ${bentFlats(b.mesh)})`);
    assert.equal(seams(b.mesh), 0, `${k}: no seams`);
  }
});

test('crease 0 makes every edge hard, bevel strips included; hard:true does it for one part', () => {
  const b = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.03, segments: 3 }, crease: 0 }]);
  const geo = (g, f) => { const a = P(g, f.v), b2 = P(g, f.v + 1), c = P(g, f.v + 2), u = b2.map((x, k) => x - a[k]), v = c.map((x, k) => x - a[k]); return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; };
  for (const g of b.mesh.groups.values()) for (const f of g.faces) { const n = geo(g, f); for (let i = f.v; i < f.v + f.vc; i++) assert.ok(Math.min(deg(nrm(g, i), n), deg(nrm(g, i), n.map((x) => -x))) < 1e-4, 'every face flat (its own plane)'); }
  const h = built([{ type: 'cylinder', r: 0.12, h: 0.3, segments: 16, hard: true }]);
  for (const g of h.mesh.groups.values()) for (const f of g.faces) for (let i = f.v; i < f.v + f.vc; i++) assert.ok(deg(nrm(g, i), f.n) < 1e-6, 'hard part: flat facets');
});

test('decal overlays take the normal of the surface under them; a cone tip keeps slanted normals', () => {
  E.run('create', { name: 'grime_n', width: 16, height: 16 });
  E.run('draw', { canvas: 'grime_n', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#30302880' }] });
  const b = built([{ type: 'box', w: 0.4, h: 0.3, d: 0.3, bevel: { width: 0.03, segments: 3 }, overlays: [{ texture: 'grime_n', where: 'all', falloff: 3 }] }]);
  const base = [], ov = [];
  for (const g of b.mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) (g.overlay ? ov : base).push([P(g, i), nrm(g, i)]);
  assert.ok(ov.length > 0);
  let worst = 0;
  for (const [p, n] of ov) {
    let bd = Infinity, best = 180;
    for (const [q, m] of base) { const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d < bd - 1e-9) { bd = d; best = deg(n, m); } else if (Math.abs(d - bd) <= 1e-9) best = Math.min(best, deg(n, m)); }
    worst = Math.max(worst, best);
  }
  assert.ok(worst < 1, `overlay vs surface normal (${worst} deg)`);
  const c = built([{ type: 'cone', r: 0.05, h: 0.2, segments: 12 }]);
  for (const g of c.mesh.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) { const p = P(g, i); if (Math.hypot(p[0], p[2]) < 1e-6 && p[1] > 0) assert.ok(deg(nrm(g, i), [0, 1, 0]) > 60, 'tip: side normal, not straight up'); }
});

test('model settings: pixel model-level normals / crease get a note; model_boolean keeps them on the result', () => {
  const r = E.run('model_create', { name: 'px_nm', normals: 'flat', crease: 20, parts: [{ type: 'box', w: 16, h: 16, d: 16 }] });
  assert.ok(r.style_notes.some((s) => /normals applies to style:"smooth" only/.test(s)));
  assert.ok(r.style_notes.some((s) => /crease applies to style:"smooth" only/.test(s)));
  E.run('model_create', { name: 'sm_bool', style: 'smooth', normals: 'face_weighted', crease: 50, unwrap: false, parts: [{ type: 'box', w: 0.4, h: 0.4, d: 0.4, color: '#888888' }, { type: 'box', w: 0.2, h: 0.6, d: 0.2, at: [0.1, 0, 0], color: '#888888' }] });
  E.run('model_boolean', { name: 'sm_bool', out: 'sm_bool_u' });
  const info = E.run('model_info', { name: 'sm_bool_u' });
  assert.deepEqual([info.options.normals, info.options.crease], ['face_weighted', 50]);
  assert.equal(info.normals.mode, 'face_weighted');
});

test('performance: near-linear in triangles (typed arrays, integer grid)', () => {
  const parts = (n) => { const out = []; const side = Math.ceil(Math.sqrt(n)); for (let i = 0; i < n; i++) { const x = (i % side) * 0.3, z = Math.floor(i / side) * 0.3; out.push({ type: 'box', w: 0.2, h: 0.15, d: 0.1, at: [x, 0, z], bevel: { width: 0.01, segments: 3 } }, { type: 'cylinder', r: 0.05, h: 0.2, segments: 32, at: [x, 0.3, z], bevel: { width: 0.01, segments: 3 } }); } return out; };
  // best of a few runs: other processes load the machine (the minimum is the pass's own cost)
  const time = (n, runs = 3) => { const b = built(parts(n), { ...SM, normals: 'source' }); let best = Infinity; for (let r = 0; r < runs; r++) { const t0 = performance.now(); normalPass(b.mesh, { crease: 35 }); best = Math.min(best, performance.now() - t0); } return [b.mesh.triangles, best]; };
  time(20); // warm up
  const [t1, ms1] = time(120), [t2, ms2] = time(480);
  assert.ok(t2 > 3.5 * t1);
  // 4x the triangles: well under quadratic (16x); a generous bound for loaded machines
  assert.ok(ms2 < 12 * Math.max(ms1, 20), `${t1} tris ${ms1.toFixed(0)} ms, ${t2} tris ${ms2.toFixed(0)} ms`);
  assert.ok(ms2 < 20000, `${t2} triangles in ${ms2.toFixed(0)} ms`);
});
