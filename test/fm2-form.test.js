// FM2: surface on form masses, cheap edits (patch, defs + use), closed solids, facade check, faceting (neutral shapes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildForm, formMesh } from '../src/model/form.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-fm2-'));
const ctx = { tex: (r) => ({ key: String(r), width: 64, height: 64 }) };
/** The glTF JSON of an exported model. */
function gltf(e, name) {
  const r = e.run('model_export', { name });
  const buf = fs.readFileSync(r.path ?? r.file), n = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + n).toString('utf8'));
}
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}b`, `${p}c`, `${p}d`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];

test('FM2 A: form masses take library materials, glass, emissive and wear; the reply lists them and warns', () => {
  const e = new Engine({ home: tmp() });
  const form = {
    points: { ...P8(-0.5, 0, -0.5, 0.5, 0.4, 0.5), ...P8(-0.3, 0.4, -0.3, 0.3, 0.6, 0.3, 'g'), ...P8(0.6, 0, 0, 0.7, 0.1, 0.1, 'l') },
    masses: [
      { id: 'hull', faces: BOXF(), material: { lib: 'painted_metal', grime: 0.4, edges: 0.5 } },
      { id: 'dome', faces: BOXF('g'), material: 'tinted_glass' },
      { id: 'Lamp', faces: BOXF('l'), material: 'lamp', facet_tone: 0.1 },
    ],
  };
  const r = e.run('model_form', { name: 'pod', form });
  const by = Object.fromEntries(r.masses.map((m) => [m.mass, m]));
  assert.ok(by.lamp, 'an upper-case mass id is folded to lower case, not refused');
  assert.deepEqual(r.ids_lowered, ['Lamp -> lamp']);
  assert.match(by.hull.surface[0], /metal 0\.3.*grime 0\.4/);
  assert.match(by.dome.surface[0], /transmission/);
  assert.match(by.lamp.surface[0], /emissive/);
  const g = gltf(e, 'pod');
  const mats = g.materials;
  assert.ok(mats.some((m) => m.extensions && m.extensions.KHR_materials_transmission), 'tinted glass exports transmission');
  assert.ok(mats.some((m) => m.emissiveFactor && m.emissiveFactor.some((v) => v > 0)), 'the lamp glows');
  assert.ok(mats.length >= 3 && mats.some((m) => /grime/.test(m.name)), `wear makes texture variants (${mats.map((m) => m.name).join(', ')})`);
  // an unknown material is reported, not silently swapped
  const r2 = e.run('model_form', { name: 'pod', patch: { masses: { hull: { material: 'no_such_paint' } } } });
  assert.match(r2.masses.find((m) => m.mass === 'hull').surface_warnings[0], /no_such_paint.*used shell/);
  assert.deepEqual(r2.changed.masses, ['hull: material']);
});

test('FM2 A: generator material (strip / loft / fan / grid) is honoured, face_set reaches generated faces', () => {
  const pts = { a0: [0, 0, 0], a1: [1, 0, 0], a2: [2, 0, 0], b0: [0, 1, 0], b1: [1, 1, 0], b2: [2, 1, 0] };
  const b = buildForm({ points: pts, masses: [{ id: 's', strip: [{ a: ['a0', 'a1', 'a2'], b: ['b0', 'b1', 'b2'], material: 'dark' }], face_set: { 's.f1': { material: 'accent' } } }] });
  const mats = b.masses[0].polys.map((p) => p.mat);
  assert.equal(mats.filter((m) => m === 'dark').length, mats.length - 1);
  assert.equal(mats[1], 'accent');
  const m = formMesh(b, {}, ctx);
  assert.ok([...m.groups.values()].some((g) => g.tex.key === '#1e2227'), 'dark faces are built in dark');
});

test('FM2 A: model material on a colour texture (color__hex) reaches the form faces', () => {
  const e = new Engine({ home: tmp() });
  e.run('model_form', { name: 'cm', form: { points: P8(0, 0, 0, 1, 1, 1), masses: [{ id: 'b', faces: BOXF(), material: '#c4782c' }] } });
  const before = gltf(e, 'cm').materials;
  const names = before.map((m) => m.name);
  const nm = names.find((n) => /c4782c/.test(n));
  assert.ok(nm, names.join(', '));
  e.run('model_material', { name: 'cm', material: nm, set: { metal: 0.9, rough: 0.2 } });
  const after = gltf(e, 'cm').materials.find((m) => /c4782c/.test(m.name));
  assert.ok(after.pbrMetallicRoughness.metallicFactor > 0.8, JSON.stringify(after));
});

test('FM2 B: patch edits points, masses and faces by id; defs + use + repeat write a part once', () => {
  const e = new Engine({ home: tmp() });
  const big = { points: {}, masses: [] };
  for (let i = 0; i < 40; i++) { Object.assign(big.points, P8(i, 0, 0, i + 0.8, 1, 1, `m${i}_`)); big.masses.push({ id: `m${i}`, faces: BOXF(`m${i}_`) }); }
  const full = JSON.stringify(big).length;
  e.run('model_form', { name: 'row', form: big });
  // the tester's kind of edit: two faces darker, one point moved
  const r = e.run('model_form', { name: 'row', patch: { faces: { 'm3.f1': { material: 'dark' }, 'm7.f0': { material: 'accent' } }, points: { m3_g: [3.8, 1.1, 1] } } });
  assert.deepEqual(r.changed.faces, ['m3.f1: material', 'm7.f0: material']);
  assert.deepEqual(r.changed.points, ['m3_g']);
  assert.ok(r.sent_chars * 20 < full, `patch ${r.sent_chars} vs full ${full}`);
  // defs + use: one lamp written once, placed 5 times along a line, mirrored and scaled by a param
  const r2 = e.run('model_form', { name: 'lamps', form: {
    defs: { lamp: { params: { w: 0.1 }, points: { a: [0, 0, 0], b: ['$w', 0, 0], c: ['$w', '$w', 0], d: [0, '$w', 0], e: [0, 0, 0.05], f: ['$w', 0, 0.05], g: ['$w', '$w', 0.05], h: [0, '$w', 0.05] }, masses: [{ id: 'body', faces: BOXF(), material: 'lamp' }] } },
    points: { start: [0, 1, 0], end: [2, 1, 0] },
    masses: [{ use: 'lamp', id: 'row', at: 'start', repeat: { n: 5, to: 'end' }, params: { w: 0.2 } }],
  } });
  assert.equal(r2.masses.length, 5);
  assert.ok(r2.masses.every((m) => m.closed));
  const b = buildForm({ points: { o: [1, 0, 0], k: { from: 'o', by: [0, 2, 0] }, o2: { from: 'k', by: [1, 0, 0] } }, masses: [{ id: 'x', faces: [['o', 'k', 'o2']] }] });
  assert.deepEqual(b.P.get('o2'), [2, 2, 0], 'points relative to a named anchor (chained)');
});

test('FM2 C: box / prism / wedge / tub are closed; close caps an open mass; facade check flags panels', () => {
  const e = new Engine({ home: tmp() });
  const rim = { r0: [-0.6, 0.8, -1], r1: [0.6, 0.8, -1], r2: [0.7, 0.9, 0.8], r3: [-0.7, 0.9, 0.8] };
  const form = {
    points: { ...rim, f0: [-0.4, 0.1, -0.8], f1: [0.4, 0.1, -0.8], f2: [0.5, 0.1, 0.6], f3: [-0.5, 0.1, 0.6], s0: [0, 0, 1.2], s1: [0.3, 0, 1.2], s2: [0.3, 0.3, 1.2] },
    masses: [
      { id: 'tub', tub: { rim: ['r0', 'r1', 'r2', 'r3'], floor: ['f0', 'f1', 'f2', 'f3'], wall: 0.05 } },
      { id: 'blk', box: { at: [0, 1.2, 0], size: [0.3, 0.2, 0.4] } },
      { id: 'wdg', wedge: { loop: ['s0', 's1', 's2'], depth: 0.3 } },
    ],
  };
  const r = e.run('model_form', { name: 'tub', form });
  for (const m of r.masses) assert.equal(m.closed, true, JSON.stringify(m));
  assert.equal(r.facade.open_masses, 0);
  assert.ok(Object.values(r.facade.seen_from_behind).every((v) => v < 0.05), JSON.stringify(r.facade));
  // a facade: the same rim as one floating quad
  const r2 = e.run('model_form', { name: 'panel', form: { points: rim, masses: [{ id: 'p', faces: [['r0', 'r1', 'r2', 'r3']] }] } });
  assert.deepEqual(r2.facade.panels, ['p']);
  assert.match(r2.facade.warning, /facade/);
  // close:true caps it
  const r3 = e.run('model_form', { name: 'panel', patch: { masses: { p: { faces: [['r0', 'r1', 'r2', 'r3'], ['r0', 'r1', 'f1', 'f0'], ['r1', 'r2', 'f2', 'f1'], ['r2', 'r3', 'f3', 'f2'], ['r3', 'r0', 'f0', 'f3']], close: true } }, points: { f0: [-0.4, 0.1, -0.8], f1: [0.4, 0.1, -0.8], f2: [0.5, 0.1, 0.6], f3: [-0.5, 0.1, 0.6] } } });
  assert.equal(r3.masses[0].closed, true);
  assert.equal(r3.masses[0].capped_loops, 1);
});

test('FM2 ship (1): facet keeps ridges and the outline exact, mixes facet sizes, raises tone variance', () => {
  const pts = {}, A = [], B = [], C = [];
  for (let i = 0; i <= 4; i++) { pts[`a${i}`] = [0, 0, i]; pts[`b${i}`] = [1, 0.3, i]; pts[`c${i}`] = [2, 0, i]; A.push(`a${i}`); B.push(`b${i}`); C.push(`c${i}`); }
  const mass = { id: 'skin', strip: [{ a: A, b: B }, { a: B, b: C }], ridges: [B] };
  const plain = buildForm({ points: pts, masses: [mass] });
  const fac = buildForm({ points: pts, masses: [{ ...mass, facet: { size: 0.35, vary: 0.8, bump: 0.02, seed: 3 } }] });
  const m = fac.masses[0];
  assert.ok(m.faceted.faces_after > m.faceted.faces_before * 3, JSON.stringify(m.faceted));
  // the ridge chain stays a chain of edges (no point added on it) and the open boundary is the same
  const edges = new Set(); for (const p of m.polys) p.ids.forEach((x, k) => { const y = p.ids[(k + 1) % p.ids.length]; edges.add(x < y ? `${x}|${y}` : `${y}|${x}`); });
  for (let i = 0; i < 4; i++) assert.ok(edges.has(`b${i}|b${i + 1}`), `ridge b${i}-b${i + 1} kept`);
  assert.equal(m.topo.open.length, plain.masses[0].topo.open.length, 'no crack: the same open boundary');
  // mixed sizes: the largest triangle at least 3x the smallest
  const area = (p) => { const Q = p.ids.map((id) => fac.P.get(id)); const u = Q[1].map((v, k) => v - Q[0][k]), w = Q[2].map((v, k) => v - Q[0][k]); return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2; };
  const ar = m.polys.map(area).sort((x, y) => x - y);
  assert.ok(ar[ar.length - 1] > ar[0] * 3);
  // tone: neighbouring facet normals differ more than before
  const nvar = (M) => { const n = M.polys.map((p) => { const Q = p.ids.map((id) => (M === m ? fac : plain).P.get(id)); const u = Q[1].map((v, k) => v - Q[0][k]), w = Q[2].map((v, k) => v - Q[0][k]); const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...c); return c.map((v) => v / l); }); let s = 0; for (const x of n) s += (x[1] - n.reduce((t, y) => t + y[1], 0) / n.length) ** 2; return s / n.length; };
  assert.ok(nvar(m) > nvar(plain.masses[0]), 'facet normals vary more');
  // deterministic
  const again = buildForm({ points: pts, masses: [{ ...mass, facet: { size: 0.35, vary: 0.8, bump: 0.02, seed: 3 } }] });
  assert.deepEqual([...again.P.entries()], [...fac.P.entries()]);
});
