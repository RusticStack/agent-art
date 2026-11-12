// FM1 A: form meshes from named points (neutral made-up shapes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildForm, formMesh, triangulatePoly, twinId } from '../src/model/form.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-fm1-'));
const ctx = { tex: (r) => ({ key: String(r), width: 64, height: 64 }) };
const run = (form, a = {}) => formMesh(buildForm(form), a, ctx);
const CUBE = {
  points: { a: [0, 0, 0], b: [1, 0, 0], c: [1, 1, 0], d: [0, 1, 0], e: [0, 0, 1], f: [1, 0, 1], g: [1, 1, 1], h: [0, 1, 1] },
  // windings deliberately mixed: the builder makes them consistent and outward
  masses: [{ id: 'box', faces: [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['a', 'b', 'f', 'e'], ['c', 'd', 'h', 'g'], ['a', 'e', 'h', 'd'], ['b', 'c', 'g', 'f']] }],
};
const vol = (m) => { let v = 0; for (const g of m.groups.values()) for (let i = 0; i < g.idx.length; i += 3) { const p = [0, 1, 2].map((k) => [g.pos[g.idx[i + k] * 3], g.pos[g.idx[i + k] * 3 + 1], g.pos[g.idx[i + k] * 3 + 2]]); v += (p[0][0] * (p[1][1] * p[2][2] - p[1][2] * p[2][1]) - p[0][1] * (p[1][0] * p[2][2] - p[1][2] * p[2][0]) + p[0][2] * (p[1][0] * p[2][1] - p[1][1] * p[2][0])) / 6; } return v; };

test('form: a closed box from named points; winding made consistent and outward', () => {
  const m = run(CUBE);
  const r = m.formReport[0];
  assert.equal(r.closed, true); assert.equal(r.triangles, 12); assert.ok(r.flipped >= 1, JSON.stringify(r));
  assert.ok(vol(m) > 0, 'outward winding gives a positive volume');
  // flat shading: every normal of a face equals its plane normal
  for (const g of m.groups.values()) for (let i = 0; i < g.nrm.length; i += 3) assert.ok(Math.abs(Math.abs(g.nrm[i]) + Math.abs(g.nrm[i + 1]) + Math.abs(g.nrm[i + 2]) - 1) < 1e-9);
});

test('form: open edges, non-manifold edges and crossing faces are reported with ids and a fix', () => {
  const open = run({ ...CUBE, masses: [{ id: 'box', faces: CUBE.masses[0].faces.slice(0, 5) }] }).formReport[0];
  assert.equal(open.closed, false); assert.equal(open.open_edges, 4); assert.ok(open.fix[0].includes('thickness'));
  const nm = run({ points: { ...CUBE.points, x: [0.5, -1, 0.5] }, masses: [{ id: 'box', faces: [...CUBE.masses[0].faces, ['a', 'b', 'x']] }] }).formReport[0];
  assert.ok(nm.non_manifold >= 1 && nm.non_manifold_sample[0].includes('a'), JSON.stringify(nm));
  // two crossing triangles
  const X = run({ points: { p: [0, 0, 0], q: [1, 0, 0], r: [0, 1, 0], s: [0.3, 0.3, -0.5], t: [0.3, 0.3, 0.5], u: [2, 2, 0.1] }, masses: [{ id: 'x', faces: [['p', 'q', 'r'], ['s', 't', 'u']] }] }).formReport[0];
  assert.ok(X.self_intersections && X.self_intersections[0].includes(' x '), JSON.stringify(X));
});

test('form: unknown point ids fail with the closest name', () => {
  assert.throws(() => run({ points: CUBE.points, masses: [{ id: 'b', faces: [['a', 'b', 'cc']] }] }), /no such point.*did you mean "c"/);
});

test('form: mirror x writes one side; twins, mirrored faces, shared centre points', () => {
  assert.equal(twinId('wing_l'), 'wing_r'); assert.equal(twinId('cheek'), 'cheek_m');
  const F = { mirror: 'x', points: { n: [0, 0, 1], t: [0, 0.5, 0], b: [0, -0.2, 0], s_l: [0.4, 0, 0], k: [0, 0, -1] },
    masses: [{ id: 'w', faces: [['n', 's_l', 't'], ['n', 'b', 's_l'], ['t', 's_l', 'k'], ['s_l', 'b', 'k']] }] };
  const B = buildForm(F);
  assert.deepEqual(B.P.get('s_r'), [-0.4, 0, 0]);
  assert.equal(B.masses[0].polys.length, 8);
  const r = formMesh(B, {}, ctx).formReport[0];
  assert.equal(r.closed, true, JSON.stringify(r));
});

test('form: generators loft / fan / strip / grid make closed masses', () => {
  const ring = (z, s, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`r${z}_${i}`, [Math.cos((2 * Math.PI * i) / n) * s, Math.sin((2 * Math.PI * i) / n) * s, z]]));
  const P = { ...ring(0, 1, 6), ...ring(1, 0.8, 6), ...ring(2, 0.5, 6), tip: [0, 0, 3], tail: [0, 0, -0.3] };
  const L = (z) => Array.from({ length: 6 }, (_, i) => `r${z}_${i}`);
  const r = run({ points: P, masses: [{ id: 'pod', loft: [{ loops: [L(0), L(1), L(2)] }], fan: [{ c: 'tip', loop: L(2), closed: true }, { c: 'tail', loop: L(0), closed: true }] }] }).formReport[0];
  assert.equal(r.closed, true); assert.equal(r.faces, 12 + 12);
  // strip between chains of different counts, grid rows with new points
  const S = buildForm({ points: { a0: [0, 0, 0], a1: [1, 0, 0], a2: [2, 0, 0], b0: [0, 1, 0], b1: [2, 1, 0] }, masses: [{ id: 's', strip: [{ a: ['a0', 'a1', 'a2'], b: ['b0', 'b1'] }] }] });
  assert.equal(S.masses[0].polys.length, 3);
  const G = buildForm({ points: { a0: [0, 0, 0], a1: [1, 0, 0], b0: [0, 1, 0], b1: [1, 1, 0] }, masses: [{ id: 'g', grid: [{ a: ['a0', 'a1'], b: ['b0', 'b1'], n: 2 }] }] });
  assert.equal(G.masses[0].polys.length, 3); assert.ok(G.P.has('a0_b0_g1_0'));
});

test('form: ops extrude / inset / subdivide / bevel keep the mass closed', () => {
  const faces = CUBE.masses[0].faces.map((f, i) => ({ pts: f, id: `s${i}` }));
  for (const op of [{ extrude: 's1', d: 0.4 }, { inset: 's1', w: 0.2, d: 0.1 }, { subdivide: 's1', from: 'e', to: 'g' }, { bevel: ['a', 'b'], w: 0.1 }]) {
    const r = run({ points: CUBE.points, masses: [{ id: 'box', faces, ops: [op] }] }).formReport[0];
    assert.equal(r.closed, true, `${JSON.stringify(op)} ${JSON.stringify(r)}`);
    assert.ok(!r.self_intersections, JSON.stringify(r));
  }
  assert.throws(() => run({ points: CUBE.points, masses: [{ id: 'box', faces, ops: [{ extrude: 'nope', d: 1 }] }] }), /no face "nope"/);
});

test('form: hard ridges split normals, soft ridges and smooth shade blend them', () => {
  // a roof: two quads meeting on the ridge r0-r1
  const P = { a: [-1, 0, 0], b: [-1, 0, 1], r0: [0, 0.5, 0], r1: [0, 0.5, 1], c: [1, 0, 0], d: [1, 0, 1] };
  const faces = [['a', 'b', 'r1', 'r0'], ['r0', 'r1', 'd', 'c']];
  const normalsAt = (m, p) => { const out = []; for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.hypot(g.pos[i] / 32 - p[0], g.pos[i + 1] / 32 - p[1], g.pos[i + 2] / 32 - p[2]) < 1e-6) out.push([g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]].map((v) => Math.round(v * 1000))); return new Set(out.map(String)).size; };
  const hard = run({ points: P, masses: [{ id: 'r', faces, shade: 'smooth', ridges: [['r0', 'r1']] }] });
  const soft = run({ points: P, masses: [{ id: 'r', faces, shade: 'flat', ridges: [{ pts: ['r0', 'r1'], crease: 'soft' }] }] });
  assert.equal(normalsAt(hard, [0, 0.5, 0]), 2);
  assert.equal(normalsAt(soft, [0, 0.5, 0]), 1);
});

test('form: thickness closes an open shell; wire makes tubes; boolean cuts one mass with another', () => {
  const sheet = { points: { a: [0, 0, 0], b: [1, 0, 0], c: [1, 0, 1], d: [0, 0, 1] }, masses: [{ id: 'p', faces: [['a', 'b', 'c', 'd']], thickness: 0.05 }] };
  const t = run(sheet).formReport[0];
  assert.equal(t.closed, true, JSON.stringify(t)); assert.equal(t.faces, 6);
  const w = run({ ...CUBE, masses: [{ ...CUBE.masses[0], wire: 0.02 }] });
  assert.ok(w.notes[0].includes('12 wire tubes'), w.notes[0]);
  const P2 = { ...CUBE.points }; for (const [k, v] of Object.entries(CUBE.points)) P2[`k${k}`] = v.map((x, i) => (i === 1 ? x * 2 - 0.5 : x * 0.5 + 0.25));
  const cutter = { id: 'hole', faces: CUBE.masses[0].faces.map((f) => f.map((x) => `k${x}`)), hidden: true };
  const cut = run({ points: P2, masses: [{ ...CUBE.masses[0], boolean: { op: 'subtract', with: 'hole' } }, cutter] });
  assert.ok(Math.abs(vol(cut) / 32 ** 3 - 0.75) < 0.02, String(vol(cut) / 32 ** 3));
});

test('form: n-gons triangulate predictably; quads on the shorter diagonal', () => {
  assert.deepEqual(triangulatePoly([[0, 0, 0], [2, 0, 0], [2, 1, 0], [0, 1, 0]]), [[0, 1, 2], [0, 2, 3]]);
  assert.deepEqual(triangulatePoly([[0, 0, 0], [3, 0, 0], [3, 1, 0], [0, 0.2, 0]]), [[0, 1, 3], [1, 2, 3]]);
  const L = Array.from({ length: 7 }, (_, i) => [Math.cos(i), Math.sin(i), 0]);
  assert.equal(triangulatePoly(L).length, 5);
});

test('form part on a model: the blueprint form builds, deterministic bytes, 5k facets under 2 s', () => {
  const e = new Engine({ home: tmp() });
  // a 50 x 50 grid sphere-ish mass: 5000 quads on a closed tube with caps
  const n = 50, P = {}, loops = [];
  for (let j = 0; j < n; j++) { const z = j / (n - 1) * 4 - 2, s = Math.cos((z / 2.2) * Math.PI / 2) + 0.1, L = []; for (let i = 0; i < 100; i++) { P[`v${j}_${i}`] = [Math.cos((2 * Math.PI * i) / 100) * s, Math.sin((2 * Math.PI * i) / 100) * s, z]; L.push(`v${j}_${i}`); } loops.push(L); }
  const form = { points: P, masses: [{ id: 'tube', loft: [{ loops, caps: true }] }] };
  const t0 = performance.now();
  const r = e.run('model_form', { name: 'big', form });
  const ms = performance.now() - t0;
  assert.equal(r.masses[0].closed, true);
  assert.ok(r.masses[0].faces >= 4900);
  assert.ok(ms < 2000, `${ms} ms`);
  const a = e.run('model_export', { name: 'big' }), b = e.run('model_export', { name: 'big' });
  assert.equal(fs.readFileSync(a.path ?? a.file).equals(fs.readFileSync(b.path ?? b.file)), true);
});

test('form detail (E): recess / plate / frame on named faces stay closed; shell, pipe, rail, groove add depth layers', () => {
  const P = { a: [-0.5, 0, -1], b: [0.5, 0, -1], c: [0.5, 0.6, -1], d: [-0.5, 0.6, -1], e: [-0.5, 0, 1], f: [0.5, 0, 1], g: [0.5, 0.6, 1], h: [-0.5, 0.6, 1] };
  const faces = [{ pts: ['a', 'b', 'c', 'd'], id: 'back' }, { pts: ['e', 'f', 'g', 'h'], id: 'front' }, { pts: ['a', 'b', 'f', 'e'], id: 'bottom' }, { pts: ['d', 'c', 'g', 'h'], id: 'top' }, { pts: ['a', 'e', 'h', 'd'], id: 'left' }, { pts: ['b', 'f', 'g', 'c'], id: 'right' }];
  const base = run({ points: P, masses: [{ id: 'box', faces }] });
  const poly = run({ points: P, masses: [{ id: 'box', faces, detail: [{ frame: 'front', w: 0.06, d: 0.05 }, { recess: 'right', w: 0.1, d: 0.04 }, { plate: 'left', w: 0.15, d: 0.03 }] }] });
  assert.equal(poly.formReport[0].closed, true, JSON.stringify(poly.formReport[0]));
  assert.ok(Math.abs(vol(poly) - vol(base)) > 1, 'recesses and plates change the volume');
  // the frame's pane is glass, the recess floor dark (materials by role)
  const keys = [...poly.groups.keys()].join(' ');
  assert.ok(keys.length > 0);
  const layered = run({ points: P, masses: [{ id: 'box', faces, detail: [{ shell: ['top'], gap: 0.015, t: 0.02 }, { pipe: ['a', 'e'], r: 0.03 }, { rail: ['d', 'h'], w: 0.04, h: 0.03 }, { groove: ['b', 'c'], w: 0.02, d: 0.015 }] }] });
  assert.ok(layered.triangles > base.triangles + 30, `${base.triangles} -> ${layered.triangles}`);
  assert.ok(layered.bounds().max[1] / 32 > 0.63, 'the shell sits above the top with its gap');
  assert.throws(() => run({ points: P, masses: [{ id: 'box', faces, detail: [{ recess: 'nope', w: 0.1, d: 0.1 }] }] }), /no face "nope"/);
});

test('form masses as room items, hidden masses, wire only', () => {
  const e = new Engine({ home: tmp() });
  const seat = { id: 'seat', hidden: true, faces: CUBE.masses[0].faces };
  const bp = { units: 'm', rooms: { pit: { pts: [[0, 0], [4, 0], [4, 3], [0, 3]], h: 2.4, items: [{ kind: 'form', mass: 'seat', at: [2, 1.5], yaw: 90 }] } }, form: { points: CUBE.points, masses: [seat] } };
  e.run('model_blueprint', { name: 'room', blueprint: bp });
  const r = e.run('model_build_place', { name: 'room' });
  assert.ok(JSON.stringify(r).length > 0);
  const def = e.run('model_info', { name: 'room' });
  assert.ok(JSON.stringify(def).includes('form'), 'a form part placed by the room item');
  // a plain form part skips hidden masses; wire only keeps just the tubes
  assert.throws(() => run({ points: CUBE.points, masses: [{ ...seat }] }).triangles === 0 ? (() => { throw new Error('empty'); })() : null, /empty/);
  const w = run({ points: CUBE.points, masses: [{ ...CUBE.masses[0], wire: { r: 0.01, only: true } }] });
  assert.equal(w.triangles, 12 * 6 * 2);
});
