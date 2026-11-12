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
  assert.throws(() => build({ type: 'tree', kind: 'blossom', heigth: 5 }), /unknown option "heigth" on tree \(did you mean "height"\?\)/);
  assert.throws(() => build({ type: 'tree', hieght: 5 }), /did you mean "height"/);
  assert.throws(() => build({ type: 'tree', kind: 'oak' }), /tree kind must be blossom \| broadleaf \| conifer \| cypress \| palm/);
  assert.throws(() => build({ type: 'shrub', densty: 1 }), /unknown option "densty" on shrub \(did you mean "density"\?\)/);
  assert.throws(() => build({ type: 'tree', palette: 'neon' }), /palette must be one of orison, temperate, autumn, tropical/);
  assert.throws(() => build({ type: 'tree', colors: { stem: '#333333' } }), /colors.stem is not a colour role/);
  assert.throws(() => build({ type: 'tree', colors: { bark: '#333333', trunk: '#444444' } }), /both set/);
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

// ---------- E4 review fixes ----------
/** Vertices of the groups whose texture matches pick: [{p, n, uv, tex}] (internal units). */
function verts(m, pick = () => true) {
  const out = [];
  for (const g of m.groups.values()) if (pick(g.tex)) for (let i = 0; i < g.pos.length / 3; i++) out.push({ p: [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], n: [g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], uv: [g.uv[i * 2], g.uv[i * 2 + 1]], tex: g.tex });
  return out;
}
/** Degenerate triangles (area under 1e-8 m2) of a mesh. */
function degenerate(m) {
  let n = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [g.pos[g.idx[t + k] * 3], g.pos[g.idx[t + k] * 3 + 1], g.pos[g.idx[t + k] * 3 + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 < 1e-8 * 32 * 32) n++;
  }
  return n;
}

test('review 1: plant faces are never a guessed floor: the help garden preview stands the figure on the ground, not on a canopy', async () => {
  const t = helpText({ topic: '3d', section: 'plants' });
  const calls = t.split('\n').filter((l) => /^ \{"action"/.test(l)).map((l) => JSON.parse(l.trim()));
  const e = engine();
  for (const c of calls.slice(0, 4)) { const { action, ...args } = c; e.run(`model_${action}`, args); }
  const { action, ...pv } = calls[4];
  const r = await e.run(`model_${action}`, { ...pv, renderer: 'software', size: 128 });
  assert.ok(!r.place || r.place.floor_level === undefined || r.place.floor_level < 1, `floor guessed at ${r.place?.floor_level} m: ${r.floor_choice}`);
  for (const f of r.figures || []) assert.ok(f[1] < 1, `figure stands at ${f[1]} m (on a canopy)`);
  for (const a of r.walkable?.areas || []) assert.ok(a.level < 1, `walkable area at ${a.level} m`);
  // the same garden without its lawn: no floor is guessed on a canopy, a hedge top, a kerb or the soil of the bed
  const e2 = engine();
  for (const c of calls.slice(0, 4)) { const { action: act, ...args } = c; e2.run(`model_${act}`, act === 'create' && args.name === 'garden' ? { ...args, parts: args.parts.filter((p) => p.type !== 'box') } : args); }
  const r2 = await e2.run(`model_${action}`, { ...pv, renderer: 'software', size: 128 });
  assert.ok(!r2.place || r2.place.floor_level === undefined || r2.place.floor_level < 0.1, `floor guessed at ${r2.place?.floor_level} m: ${r2.floor_choice}`);
  for (const f of r2.figures || []) assert.ok(f[1] < 0.1, `figure stands at ${f[1]} m`);
});

test('review 4: a hedge up a slope sways and shades by its height above the ground line (stiff at the foot all along)', () => {
  for (const style of ['clipped', 'rounded']) {
    const m = build({ type: 'hedge', style, path: [[0, 0, 5], [0, 2, -5]], blossom: 0.3 }).mesh;
    const groundY = (z) => (2 * 32 * (5 * 32 - z)) / (10 * 32);
    let n = 0;
    for (const v of verts(m, (t) => t.wind !== undefined)) {
      const h = v.p[1] - groundY(Math.max(-5 * 32, Math.min(5 * 32, v.p[2])));
      // the weight follows the height above the slope (hedge: 0.25 at its top; a rounded blob sways as one with the ground at its centre), never the absolute height
      assert.ok(v.uv[1] <= Math.max(0, h / (1.1 * 32)) * 0.25 + 0.03, `${style}: a vertex ${(h / 32).toFixed(3)} m above the slope has sway weight ${v.uv[1].toFixed(3)}`);
      if (h < 0.05 * 32) { n++; if (style === 'rounded') continue; assert.ok(v.uv[1] < 0.02, `${style}: a foot vertex has sway weight ${v.uv[1].toFixed(3)}`); }
    }
    if (style === 'clipped') assert.ok(n > 4, `${style}: ${n} foot vertices`);
  }
});

test('review 5: plant parts in mixed models keep their ramps (out of the atlas), wind works on them, advice skips them', () => {
  const e = engine(), dir = tmp();
  // pixel: the atlas covers the box; the tree keeps its two ramp materials and gets _WIND
  const pb = e.run('model_create', { name: 'pbt', parts: [{ type: 'box', w: 64, h: 8, d: 64, color: '#f2f2ee' }, { type: 'tree', at: [0, 8, 0] }] });
  assert.ok(pb.materials.includes('plant_trunk_6e4c3c') && pb.materials.some((x) => /^plant_blossom/.test(x)), JSON.stringify(pb.materials));
  assert.ok(pb.materials.includes('pbt_uv'), 'the box is still unwrapped');
  const x = e.run('model_export', { name: 'pbt', wind: true, path: path.join(dir, 'pbt.glb') });
  assert.equal(x.wind.primitives, 2);
  // smooth planter (box + shrub): the atlas fits (the shrub's area is not in it), no atlas advice
  const pl = e.run('model_create', { name: 'pl', style: 'smooth', parts: [{ type: 'box', w: 0.8, h: 0.4, d: 0.8, color: '#eceae4' }, { type: 'shrub', at: [0, 0.4, 0] }] });
  assert.equal(pl.unwrap_note, undefined, pl.unwrap_note);
  assert.ok(pl.materials.includes('plant_leaf_5aa85a'), JSON.stringify(pl.materials));
  assert.match(pl.budget.verdict, /plant parts \(\d+ triangles\) not counted/);
  // a light (no geometry) does not make a tree a mixed model
  const tl = e.run('model_create', { name: 'tl', style: 'smooth', parts: [{ type: 'tree' }, { type: 'light', at: [0, 3, 0] }] });
  assert.equal(tl.cohesion, undefined); assert.equal(tl.unwrap_note, undefined);
  assert.match(tl.budget.verdict, /^plant: detail/);
  assert.doesNotMatch(tl.next, /origin:"bottom"/);
});

test('review 6: no silent options: blossom on a leafy tree works, shared options a plant ignores are notes, fullness (density = alias)', () => {
  const e = engine();
  const plain = e.run('model_create', { name: 'a', style: 'smooth', parts: [{ type: 'tree', kind: 'broadleaf' }] });
  const fl = e.run('model_create', { name: 'b', style: 'smooth', parts: [{ type: 'tree', kind: 'broadleaf', blossom: 0.6 }] });
  assert.ok(fl.triangles > plain.triangles && fl.materials.some((x) => /^plant_blossom/.test(x)), JSON.stringify(fl.materials));
  const n = e.run('model_create', { name: 'c', style: 'smooth', parts: [{ type: 'tree', texture: 'stone', segments: 12 }] }).parts[0].notes.join(' ');
  assert.match(n, /"texture" does nothing on tree/); assert.match(n, /"segments" does nothing on tree/);
  const d = e.run('model_create', { name: 'd', style: 'smooth', parts: [{ type: 'shrub', density: 0.5 }] });
  assert.match(d.parts[0].notes.join(' '), /density on a plant is read as fullness/);
  assert.deepEqual(build({ type: 'shrub', density: 0.5 }).mesh.bounds(), build({ type: 'shrub', fullness: 0.5 }).mesh.bounds());
  assert.throws(() => build({ type: 'tree', density: 0 }), /fullness \(density on a plant\) must be 0.2..1.6/);
  assert.throws(() => build({ type: 'tree', fullness: 0 }), /fullness must be 0.2..1.6/);
  // grass and potted plants honour it
  assert.ok(build({ type: 'grass', fullness: 1.5 }).parts[0].plant.blades > build({ type: 'grass' }).parts[0].plant.blades);
  assert.notEqual(build({ type: 'potted_plant', fullness: 0.3 }).mesh.triangles, build({ type: 'potted_plant' }).mesh.triangles);
  // height / width are h / w
  assert.equal(build({ type: 'tree', height: 4 }).parts[0].plant.h_m, 4);
  assert.throws(() => build({ type: 'tree', h: 4, height: 5 }), /height and h are the same option/);
});

test('review 7: flowers stand on stems (no head floats above the bed)', () => {
  const m = build({ type: 'flower_bed', w: 2, d: 1, kerb: true }).mesh;
  const leaf = verts(m, (t) => t.plant === 'leaf'), heads = verts(m, (t) => t.plant === 'blossom' || t.plant === 'accent');
  const bottoms = heads.filter((v) => v.n[0] === 0 && v.n[2] === 0 && v.n[1] === -1);
  assert.ok(bottoms.length > 20, `${bottoms.length} head bottoms`);
  for (const b of bottoms) assert.ok(leaf.some((v) => Math.hypot(v.p[0] - b.p[0], v.p[2] - b.p[2]) < 0.03 * 32 && v.p[1] > b.p[1] - 0.06 * 32 && v.p[1] < b.p[1] + 0.06 * 32), `a head at ${b.p.map((x) => (x / 32).toFixed(2))} has no stem under it`);
});

test('review 8: palm fronds without degenerate triangles; trunk bases on the ground; ramps clamp; class by built size; variant names; hedge hairpins', () => {
  for (const p of KINDS) assert.equal(degenerate(build(p).mesh), 0, `${label(p)}: degenerate triangles`);
  for (const detail of ['low', 'medium', 'high']) assert.equal(degenerate(build({ type: 'tree', kind: 'palm', detail }).mesh), 0, `palm ${detail}`);
  // a leaning trunk stands on the ground (a flare may dip 2 cm at most)
  for (const kind of TREE_KINDS) for (const lean of [-30, 30]) {
    const lo = Math.min(...verts(build({ type: 'tree', kind, lean }).mesh, (t) => t.plant === 'trunk').map((v) => v.p[1]));
    assert.ok(lo >= -0.02 * 32, `${kind} lean ${lean}: trunk base ${(lo / 32).toFixed(3)} m below the ground`);
  }
  const e = engine(), dir = tmp();
  e.run('model_create', { name: 'sak', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', variants: 3 }] });
  // ramp textures clamp at their ends (a simplified LOD that pushes u past 1 keeps the light end)
  const x = e.run('model_export', { name: 'sak', lods: [1, 0.5, 0.2], path: path.join(dir, 'sak.glb') });
  const J = parseGLB(fs.readFileSync(x.file)).json;
  for (const t of J.textures) assert.equal(J.samplers[t.sampler].wrapS, 33071, 'plant ramp sampler clamps');
  // variants
  assert.throws(() => e.run('model_info', { name: 'sak.v4' }), /sak has 3 variants \(sak, sak.v2, sak.v3\)/);
  assert.throws(() => e.run('model_info', { name: 'sak.v02' }), /No model "sak.v02"/);
  assert.throws(() => e.run('model_update', { name: 'sak.v2', set: { 0: { h: 4 } } }), /variant 2 of plant model "sak".*art_model update \{name:"sak"\}/);
  assert.throws(() => e.run('model_delete', { name: 'sak.v2' }), /art_model delete \{name:"sak"\}/);
  assert.ok(e.run('model_info', { name: 'sak' }).triangles > 0, 'the base model is untouched');
  // class: the built size counts (scale included)
  assert.equal(e.run('model_create', { name: 'big', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', h: 5, scale: 2 }] }).class, 'structure');
  assert.notEqual(e.run('model_create', { name: 'small', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', h: 5 }] }).class, 'structure');
  const longHedge = e.run('model_create', { name: 'hl', style: 'smooth', parts: [{ type: 'hedge', path: [[-5, 0], [5, 0]] }] });
  assert.equal(longHedge.class, 'structure');
  assert.ok(!(longHedge.warnings || []).some((w) => /implausible/.test(w)), JSON.stringify(longHedge.warnings));
  // hedge paths that double back are an error with the fix
  assert.throws(() => build({ type: 'hedge', path: [[0, 0], [4, 0], [0, 0.3]] }), /turns back at point 1/);
  assert.throws(() => build({ type: 'hedge', path: [[0, 0], [4, 0], [4, 0.5], [0, 0.5]] }), /runs back within/);
  assert.ok(build({ type: 'hedge', style: 'rounded', path: [[0, 0], [4, 0], [0, 0.3]] }).mesh.triangles > 0, 'a rounded hedge (blobs) takes any path');
  // flower bed fullness stays in the budget and says so
  const fb = build({ type: 'flower_bed', w: 6, d: 4, fullness: 2, detail: 'high' }).parts[0];
  assert.ok(fb.plant.within_budget, `${fb.plant.triangles} > ${fb.plant.budget}`);
  assert.ok(fb.plant.clamped && /kept to stay within the high budget/.test(fb.notes.join(' ')), JSON.stringify(fb.notes));
});

test('review 8: species of one garden share materials where their colour roles match (5 plant materials at most)', () => {
  const e = engine();
  const kinds = [...TREE_KINDS.map((kind) => ({ type: 'tree', kind })), { type: 'shrub', blossom: 0.3 }, { type: 'hedge' }, { type: 'flower_bed', r: 1, kerb: true }, { type: 'grass' }, { type: 'potted_plant', plant: 'palm' }];
  const r = e.run('model_create', { name: 'all', style: 'smooth', parts: kinds.map((p, i) => ({ ...p, at: [i * 8, 0, 0] })) });
  const plantMats = r.materials.filter((x) => /^plant_(trunk|leaf|blossom|accent)_/.test(x));   // colour ramps (kerb, soil and pot are plain colours)
  assert.ok(plantMats.length <= 5, JSON.stringify(plantMats));
  assert.ok(r.materials.length <= 8, `${r.materials.length} materials: ${r.materials.join(', ')}`);
});

test('review 9: the sway weight is zero at the base of a plant (exported _WIND)', () => {
  const e = engine(), dir = tmp();
  e.run('model_create', { name: 't', style: 'smooth', parts: [{ type: 'tree', kind: 'broadleaf' }, { type: 'grass', at: [3, 0, 0] }] });
  const x = e.run('model_export', { name: 't', wind: true, path: path.join(dir, 't.glb') });
  const { json: J, bin } = parseGLB(fs.readFileSync(x.file));
  const read = (i) => { const a = J.accessors[i], v = J.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]; const b = bin.subarray((v.byteOffset || 0) + (a.byteOffset || 0)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + a.count * n * 4)); };
  let base = 0;
  for (const m of J.meshes) for (const p of m.primitives) {
    const P = read(p.attributes.POSITION), Wd = read(p.attributes._WIND);
    for (let i = 0; i < P.length / 3; i++) if (P[i * 3 + 1] < 0.05) { base++; assert.ok(Wd[i * 2] <= 0.02, `${J.materials[p.material].name}: weight ${Wd[i * 2]} at y ${P[i * 3 + 1]}`); }
  }
  assert.ok(base >= 6, `${base} base vertices`);
});
