// E4 vegetation: every plant kind builds closed, outward-wound shells with UVs in range; same input, same
// mesh; seeds give distinct trees of one species; budgets per detail; unknown options are errors; variants
// resolve by name; a scene of 200 scattered trees exports one instanced batch per variant; wind data on request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { parseGLB, validateGLB } from '../src/gltfcheck.js';
import { buildModel } from '../src/model3d.js';
import { manifoldStats } from '../src/csg.js';
import { PLANT_BUDGETS, TREE_KINDS, plantVariant } from '../src/plants/plants.js';
import { helpText } from '../src/docs.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-plants-'));
const engine = () => new Engine({ home: tmp() });
const ctx = () => ({ tex: (r) => ({ key: `c:${r}`, name: 'c', width: 1, height: 1, data: Uint8ClampedArray.from([128, 128, 128, 255]) }), getModel: () => { throw new Error('none'); } });
const build = (part, style = 'smooth') => buildModel({ name: 't', ...(style === 'smooth' ? { style: 'smooth' } : {}), parts: [part] }, ctx());

const KINDS = [
  ...TREE_KINDS.map((kind) => ({ type: 'tree', kind })),
  { type: 'shrub', blossom: 0.4 },
  { type: 'hedge', path: [[-2, 0], [0, 1], [2, 0]] },
  { type: 'hedge', path: [[-2, 0], [2, 0]], style: 'rounded', blossom: 0.3 },
  { type: 'flower_bed', w: 2, d: 1 },
  { type: 'flower_bed', r: 1.2, kerb: true },
  { type: 'grass' },
  { type: 'potted_plant', plant: 'shrub' },
  { type: 'potted_plant', plant: 'palm', pot: { shape: 'square' } },
];
const label = (p) => `${p.type}${p.kind ? `:${p.kind}` : ''}${p.style ? `:${p.style}` : ''}${p.plant ? `:${p.plant}` : ''}`;

/** Signed volume of the mesh (> 0 = outward winding overall). */
function volume(m) {
  let v = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [g.pos[g.idx[t + k] * 3], g.pos[g.idx[t + k] * 3 + 1], g.pos[g.idx[t + k] * 3 + 2]]);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

test('every plant kind builds closed, outward-wound shells with UVs in 0..1 and at most three plant materials', () => {
  for (const p of KINDS) {
    const r = build(p), m = r.mesh;
    const ms = manifoldStats(m);
    assert.equal(ms.open, 0, `${label(p)}: open edges ${ms.open}`);
    assert.equal(ms.flipped, 0, `${label(p)}: inconsistent winding on ${ms.flipped} edges`);
    assert.ok(volume(m) > 0, `${label(p)}: winding points inward`);
    for (const g of m.groups.values()) for (const u of g.uv) assert.ok(u >= 0 && u <= 1, `${label(p)}: uv ${u} out of 0..1`);
    const plantMats = [...m.groups.values()].filter((g) => g.tex.wind !== undefined);
    assert.ok(plantMats.length >= 1 && plantMats.length <= 3, `${label(p)}: ${plantMats.length} plant materials`);
    assert.ok(r.parts[0].plant && r.parts[0].plant.triangles === m.triangles, `${label(p)}: the part reply carries the plant record`);
  }
});

test('same input, same mesh (deterministic); the seed changes it', () => {
  const key = (m) => [...m.groups.values()].map((g) => `${g.tex.key}:${g.pos.map((x) => x.toFixed(5)).join(',')}`).join('|');
  for (const p of KINDS) assert.equal(key(build({ ...p, seed: 7 }).mesh), key(build({ ...p, seed: 7 }).mesh), `${label(p)} is not deterministic`);
  assert.notEqual(key(build({ type: 'tree', kind: 'blossom', seed: 1 }).mesh), key(build({ type: 'tree', kind: 'blossom', seed: 2 }).mesh));
});

/** Silhouette occupancy (side xy and top xz, 24 x 24 cells over a fixed frame) of the triangles' sample points. */
function silhouette(m, R, H) {
  const side = new Set(), top = new Set(), N = 24;
  const put = (s, a, b) => { const i = Math.floor(a * N), j = Math.floor(b * N); if (i >= 0 && i < N && j >= 0 && j < N) s.add(i * N + j); };
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const P = [0, 1, 2].map((k) => [g.pos[g.idx[t + k] * 3], g.pos[g.idx[t + k] * 3 + 1], g.pos[g.idx[t + k] * 3 + 2]]);
    for (const [wa, wb, wc] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
      const q = [0, 1, 2].map((c) => P[0][c] * wa + P[1][c] * wb + P[2][c] * wc);
      put(side, (q[0] + R) / (2 * R), q[1] / H);
      put(top, (q[0] + R) / (2 * R), (q[2] + R) / (2 * R));
    }
  }
  return { side, top };
}
const iou = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n); };

test('seeds are distinct trees of one species: silhouettes differ, proportions stay', () => {
  for (const kind of TREE_KINDS) {
    const ms = [1, 2, 3].map((seed) => build({ type: 'tree', kind, h: 6, seed }).mesh);
    const sz = ms.map((m) => { const b = m.bounds(); return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]; });
    const R = Math.max(...sz.flat()) * 0.75, H = 6 * 32 * 1.1;
    const sil = ms.map((m) => silhouette(m, R, H));
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      const d = 1 - (iou(sil[i].side, sil[j].side) + iou(sil[i].top, sil[j].top)) / 2;
      assert.ok(d > 0.06, `${kind} seeds ${i + 1} and ${j + 1} look the same (silhouette distance ${d.toFixed(3)})`);
    }
    // same species: height within 6 %, the crown width (largest horizontal size) within 20 %
    const hs = sz.map((s) => s[1]), ws = sz.map((s) => Math.max(s[0], s[2]));
    assert.ok(Math.max(...hs) / Math.min(...hs) < 1.06, `${kind}: heights ${hs.map((x) => (x / 32).toFixed(2))} m`);
    assert.ok(Math.max(...ws) / Math.min(...ws) < 1.2, `${kind}: crown widths ${ws.map((x) => (x / 32).toFixed(2))} m`);
  }
});

test('budgets: every kind at every detail stays within its budget; detail low < medium < high on the same seed', () => {
  for (const p of KINDS) for (const seed of [1, 2, 3]) {
    const tris = {};
    for (const detail of ['low', 'medium', 'high']) {
      const r = build({ ...p, seed, detail });
      const pl = r.parts[0].plant;
      assert.ok(pl.within_budget, `${label(p)} seed ${seed} ${detail}: ${pl.triangles} triangles over ${pl.budget}`);
      tris[detail] = pl.triangles;
    }
    assert.ok(tris.low < tris.medium && tris.medium < tris.high, `${label(p)} seed ${seed}: ${JSON.stringify(tris)}`);
  }
  // the class of numbers the plan asks for: a hero tree a few thousand, a scatter tree a few hundred, a tuft tens
  assert.ok(PLANT_BUDGETS.tree.high >= 2000 && PLANT_BUDGETS.tree.medium <= 1500 && PLANT_BUDGETS.grass.medium < 100);
  const t = build({ type: 'tree', kind: 'blossom', detail: 'high' }).parts[0].plant.triangles;
  assert.ok(t > 1500, `hero blossom tree only ${t} triangles`);
});

test('unknown options and bad values are errors that name the fix', () => {
  assert.throws(() => build({ type: 'tree', kind: 'blossom', heigth: 5 }), /unknown option "heigth" on tree/);
  assert.throws(() => build({ type: 'tree', kind: 'oak' }), /tree kind must be blossom \| broadleaf \| conifer \| cypress \| palm/);
  assert.throws(() => build({ type: 'shrub', densty: 1 }), /unknown option "densty" on shrub \(did you mean "density"\?\)/);
  assert.throws(() => build({ type: 'tree', palette: 'neon' }), /palette must be one of orison, temperate, autumn, tropical/);
  assert.throws(() => build({ type: 'tree', colors: { bark: '#333333' } }), /colors.bark is not a colour role/);
  assert.throws(() => build({ type: 'hedge', path: [[0, 0]] }), /hedge path must be/);
  assert.throws(() => build({ type: 'hedge', style: 'boxy' }), /hedge style must be "clipped"/);
  assert.throws(() => build({ type: 'flower_bed', kerb: { h: 0.4, width: 0.2 } }), /kerb.width is not a kerb option/);
  assert.throws(() => build({ type: 'flower_bed', r: 0.2, kerb: { w: 0.3 } }), /kerb.w .* too wide/);
  assert.throws(() => build({ type: 'potted_plant', plant: 'cactus' }), /plant must be shrub/);
  assert.throws(() => build({ type: 'tree', detail: 'ultra' }), /detail must be "low"/);
  // a key another part type uses (points, texture) does nothing on a plant: a note, not an error
  const e = engine();
  const r = e.run('model_create', { name: 'pts', style: 'smooth', parts: [{ type: 'tree', points: [[0, 0], [1, 0]] }] });
  assert.match(r.parts[0].notes.join(' '), /option "points" does nothing on tree/);
});

test('pixel style: plants build in px (32 px = 1 m by default), same shape as smooth', () => {
  const s = build({ type: 'tree', kind: 'conifer', h: 6, seed: 2 }).mesh, p = build({ type: 'tree', kind: 'conifer', h: 192, seed: 2 }, 'pixel').mesh;
  assert.equal(p.triangles, s.triangles);
  assert.deepEqual(p.bounds().max.map((v) => +v.toFixed(3)), s.bounds().max.map((v) => +v.toFixed(3)));
});

test('variants: <model>.v<k> is the plant model reseeded; create replies the scatter set; non-plant models have none', () => {
  const e = engine();
  const c = e.run('model_create', { name: 'sakura', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', h: 5, seed: 3, variants: 3 }] });
  assert.deepEqual(c.plant_variants.names, ['sakura', 'sakura.v2', 'sakura.v3']);
  assert.deepEqual(c.plant_variants.scatter.models, { sakura: 1, 'sakura.v2': 1, 'sakura.v3': 1 });
  assert.match(c.next, /wind:true/);
  assert.equal(c.unwrap_note, undefined);
  const get = (n) => e.models?.get(n);
  e.run('model_info', { name: 'sakura' });
  const v2 = plantVariant('sakura.v2', get);
  assert.equal(v2.parts[0].seed, 3 + 101);
  assert.equal(plantVariant('sakura.v1', get).parts[0].seed, 3);
  e.run('model_create', { name: 'crate', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#888888' }] });
  assert.equal(plantVariant('crate.v2', get), null);
  assert.ok(e.run('model_info', { name: 'sakura.v2' }).triangles > 0);
  assert.throws(() => e.run('model_info', { name: 'crate.v2' }), /No model "crate.v2"/);
  // a 9 m conifer is created as a structure (no "implausible for a prop" warning)
  const tall = e.run('model_create', { name: 'pine', style: 'smooth', parts: [{ type: 'tree', kind: 'conifer' }] });
  assert.equal(tall.class, 'structure');
  assert.ok(!(tall.warnings || []).some((w) => /implausible/.test(w)), JSON.stringify(tall.warnings));
  // plant replies give plant advice: no "room for detail (greebles)" and no atlas cohesion nag on a multi-plant model
  const group = e.run('model_create', { name: 'trio', style: 'smooth', parts: [1, 2, 3].map((s) => ({ type: 'tree', kind: 'blossom', seed: s, at: [s * 6, 0, 0] })) });
  assert.match(c.budget.verdict, /^plant: detail/);
  assert.match(e.run('model_info', { name: 'sakura' }).budget.verdict, /^plant: detail/);
  assert.equal(group.cohesion, undefined);
  assert.equal(e.run('model_info', { name: 'trio' }).cohesion, undefined);
});

test('a scene scattering 200 trees of 3 variants exports one instanced batch per variant (one draw call per material), wind on request', () => {
  const e = engine();
  e.run('model_create', { name: 'sakura', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', h: 5, seed: 3, variants: 3 }] });
  e.run('model_create', { name: 'grove', style: 'smooth', scene: { seed: 1 }, parts: [{ type: 'scatter', models: { sakura: 1, 'sakura.v2': 1, 'sakura.v3': 1 }, within: [[-60, -60], [60, -60], [60, 60], [-60, 60]], count: 200, min_distance: 4, seed: 4 }] });
  const dir = tmp();
  const r = e.run('model_export', { name: 'grove', path: path.join(dir, 'grove.glb') });
  const g = parseGLB(fs.readFileSync(r.file)), J = g.json;
  const sets = J.nodes.filter((n) => n.extensions?.EXT_mesh_gpu_instancing);
  assert.equal(sets.length, 3, `instanced sets: ${sets.map((n) => n.name).join(', ')}`);
  const counts = sets.map((n) => J.accessors[n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION].count);
  assert.equal(counts.reduce((a, b) => a + b, 0), 200);
  const draws = sets.reduce((s, n) => s + J.meshes[n.mesh].primitives.length, 0);
  assert.equal(draws, 6, 'trunk + blossom per variant = 6 draw calls for 200 trees');
  assert.equal(r.draw_calls.instanced, 6);
  assert.equal(J.materials.length, 2, 'the three variants share the two materials');
  assert.ok(!J.meshes.some((m) => m.primitives.some((p) => p.attributes._WIND !== undefined)), 'no wind data unless asked');
  const w = e.run('model_export', { name: 'grove', path: path.join(dir, 'grove_wind.glb'), wind: true });
  assert.equal(w.wind.primitives, 6);
  const gw = parseGLB(fs.readFileSync(w.file)), Jw = gw.json;
  for (const m of Jw.meshes) for (const p of m.primitives) {
    const a = Jw.accessors[p.attributes._WIND];
    assert.ok(a && a.type === 'VEC2' && a.count === Jw.accessors[p.attributes.POSITION].count, `${m.name}: _WIND VEC2 per vertex`);
  }
  assert.ok(w.bytes > r.bytes);
  const v = validateGLB(fs.readFileSync(w.file));
  assert.ok(v.ok, JSON.stringify(v.errors));
});

test('help: the plants section has a complete garden example in at most 6 calls, and it runs', async () => {
  const t = helpText({ topic: '3d', section: 'plants' });
  const calls = t.split('\n').filter((l) => /^ \{"action"/.test(l)).map((l) => JSON.parse(l.trim()));
  assert.ok(calls.length >= 4 && calls.length <= 6, `${calls.length} calls`);
  assert.match(helpText({ topic: '3d' }), /- plants \(/);
  const e = engine();
  let last;
  for (const c of calls) {
    const { action, ...args } = c;
    if (action === 'preview') { args.renderer = 'software'; args.size = 128; }
    if (action === 'export') args.path = path.join(tmp(), 'garden.glb');
    last = await e.run(`model_${action}`, args);
  }
  assert.ok(last.wind && last.wind.primitives >= 3, JSON.stringify(last.wind));
  const sc = e.run('model_info', { name: 'garden' });
  assert.ok(sc.scene ? true : sc.triangles > 0);
});
