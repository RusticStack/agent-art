// E3 ground and water: paving, deck, planter_bed, pool, channel, fountain. Every element builds closed and wound
// outward at its defaults (pixel and smooth) and at extreme settings, inside its triangle budget and without
// coplanar overlaps of different materials; paving follows ring / rounded-rectangle / path outlines; walk areas
// stay intact and the basins are not walkable; the water is its own marked material with a depth attribute;
// unknown options name the nearest one; a project style fills the role colours and scores clean; the help
// example (a terrace with a pool and planters) builds in the calls it promises.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { helpText } from '../src/docs.js';
import { parseGLB } from '../src/gltfcheck.js';
import { coplanarOverlaps } from '../src/ground/geom.js';

const engineAt = (tag) => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), `agent-art-ground-${tag}-`)) });
const E = engineAt('b');
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models here'); } });
const LEN = new Set(['r', 'w', 'd', 'h', 'inner', 'pitch', 'joint', 'border', 'inset', 'slab_t', 'plank_w', 'gap', 'board_len', 'plank_h', 'kerb_w', 'soil_drop', 'bench_w', 'seat_h', 'depth', 'freeboard', 'rim_w', 'rim_h', 'floor_t', 'length', 'jet_h', 'corner_radius']);
/** Pixel twin of a smooth part in metres: every length x 32. */
function toPx(p) {
  const o = {};
  for (const [k, v] of Object.entries(p)) {
    if (LEN.has(k) && typeof v === 'number') o[k] = v * 32;
    else if ((k === 'path' || k === 'bands') && Array.isArray(v)) o[k] = v.map((q) => q.map((x) => x * 32));
    else if (k === 'at' && Array.isArray(v)) o[k] = v.map((x) => x * 32);
    else if (k === 'points') o[k] = v.map((q) => q.map((x, i) => (i < 3 && typeof x === 'number' ? x * 32 : x)));
    else o[k] = v;
  }
  return o;
}
const built = (part, { style = 'smooth', cls = 'structure', extra = {} } = {}) => buildModel(style === 'smooth' ? { name: 't', style: 'smooth', class: cls, parts: [part], unwrap: false, ...extra } : { name: 't', class: cls, parts: [toPx(part)], unwrap: false, ...extra }, ctx());
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tri = (g, i) => [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
const crossv = (u, w) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
const volume = (mesh) => { let v = 0; for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) { const p = tri(g, i); v += dot(p[0], crossv(p[1], p[2])) / 6; } return v; };
function inward(mesh) {
  let bad = 0;
  for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
    const p = tri(g, i), n = crossv(p[1].map((x, c) => x - p[0][c]), p[2].map((x, c) => x - p[0][c]));
    for (let k = 0; k < 3; k++) { const j = g.idx[i + k]; if (dot([g.nrm[j * 3], g.nrm[j * 3 + 1], g.nrm[j * 3 + 2]], n) <= 0) { bad++; break; } }
  }
  return bad;
}
function closedOutward(mesh, what) {
  const s = manifoldStats(mesh);
  assert.deepEqual([s.open, s.nonManifold, s.flipped], [0, 0, 0], `${what}: closed, manifold, consistent winding ${JSON.stringify(s)}`);
  assert.ok(volume(mesh) > 0, `${what}: outward winding (positive volume)`);
  assert.equal(inward(mesh), 0, `${what}: every vertex normal agrees with its triangle`);
  for (const g of mesh.groups.values()) for (const v of g.uv) assert.ok(Number.isFinite(v), `${what}: finite UVs`);
}
const noFlicker = (mesh, what) => { const h = coplanarOverlaps(mesh); assert.equal(h.length, 0, `${what}: no coplanar overlap of different materials ${JSON.stringify(h.slice(0, 2).map((x) => ({ a: x.area, g: x.groups, y: x.y })))}`); };
// paving and deck budgets grow with the area (their body says which); the others are fixed
const BUDGET = { paving: 36000, deck: 40000, planter_bed: 3000, pool: 4000, channel: 4000, fountain: 12500 };
const capOf = (type, b) => (b && b.budget) || BUDGET[type];

const DEFAULTS = ['paving', 'deck', 'planter_bed', 'pool', 'channel', 'fountain'].map((type) => ({ type }));
const EXTREMES = [
  { type: 'paving', shape: 'ring', r: 12, inner: 6, pattern: 'fan', pitch: 0.4 },
  { type: 'paving', shape: 'arc', r: 10, inner: 4, arc: [20, 200], pattern: 'radial' },
  { type: 'paving', points: [[-8, -4, 2], [8, -4, 2], [8, 4], [0, 1, 1.5], [-8, 4, 2]], pattern: 'herringbone', angle: 30 },
  { type: 'paving', path: [[0, 0, 0], [6, 0, 3], [12, 0, 0]], w: 3, pattern: 'runs' },
  { type: 'paving', path: [[0, 0, 0], [6, 0, 3], [12, 0, 0]], w: 3, pattern: 'rings' },
  { type: 'paving', shape: 'oval', w: 60, d: 6, pattern: 'rings', pitch: 0.3 },
  { type: 'paving', w: 2, d: 2, pattern: 'grid' },
  { type: 'paving', w: 6, d: 4, slab: true, pattern: 'rungs', bands: [[1, 0.2]] },
  { type: 'paving', shape: 'circle', r: 6, pattern: 'fan', slab: true },
  { type: 'paving', w: 40, d: 30, pattern: 'runs', pitch: 0.2 },
  { type: 'deck', dir: 35, w: 9, d: 6, board_len: 0 },
  { type: 'deck', shape: 'ring', r: 9, inner: 4, dir: 'follow' },
  { type: 'deck', path: [[0, 0, 0], [8, 0, 5], [16, 0, 0]], w: 2, dir: 'along' },
  { type: 'deck', path: [[0, 0, 0], [8, 0, 0]], w: 1.4, plank_w: 0.1 },
  { type: 'deck', w: 40, d: 30 },
  { type: 'deck', shape: 'circle', r: 3, dir: 90, slab: true, border: 0 },
  { type: 'planter_bed', shape: 'ring', r: 3, inner: 1.8, bench: true },
  { type: 'planter_bed', shape: 'circle', r: 0.6, h: 0.3 },
  { type: 'planter_bed', path: [[0, 0, 0], [4, 0, 2], [8, 0, 0]], w: 1, bench: true },
  { type: 'planter_bed', shape: 'arc', r: 4, inner: 2.8, arc: 120 },
  { type: 'planter_bed', w: 0.7, d: 0.7, bevel: false },
  { type: 'pool', shape: 'ring', r: 5, inner: 2 },
  { type: 'pool', shape: 'arc', r: 6, inner: 3, arc: 140, sunk: true },
  { type: 'pool', shape: 'oval', w: 12, d: 5, depth: 1.5, freeboard: 0.3 },
  { type: 'pool', w: 0.9, d: 0.9, depth: 0.1 },
  { type: 'pool', w: 30, d: 20, depth: 3, rim_w: 1 },
  { type: 'pool', points: [[-4, -3, 1], [4, -3, 1], [5, 0], [0, 3, 1.5], [-5, 1]], sunk: true },
  { type: 'channel', path: [[0, 0, 0], [4, 0, 3], [8, 0, 0], [12, 0, -3]], w: 1.4 },
  { type: 'channel', r: 6, arc: 200, w: 1.2, sunk: true },
  { type: 'channel', length: 2, w: 0.3, depth: 0.15 },
  { type: 'paving', points: [[0, 0], [0.25, 0], [0.12, 0.25]] },   // too small for a border: a plain slab (the builder coverage test builds every type on a tiny triangle)
  { type: 'deck', points: [[0, 0], [0.25, 0], [0.12, 0.25]] },
  { type: 'fountain', r: 1, tiers: 1, jets: 0 },
  { type: 'fountain', r: 8, tiers: 4, jets: 16, h: 4 },
  { type: 'fountain', r: 2.5, sunk: true, tiers: 3 },
];

test('every ground part at its defaults: closed, outward, no coplanar flicker, in budget, pixel and smooth', () => {
  for (const p of DEFAULTS) for (const style of ['pixel', 'smooth']) {
    const r = built(p, { style });
    closedOutward(r.mesh, `${p.type} ${style}`);
    noFlicker(r.mesh, `${p.type} ${style}`);
    const b = r.parts[0].body;
    assert.ok(b && b.triangles > 0 && b.triangles <= capOf(p.type, b), `${p.type}: ${b?.triangles} triangles within ${capOf(p.type, b)}`);
    assert.equal(b.triangles, r.parts[0].triangles);
  }
});

test('every ground part at extreme settings: closed, outward, no flicker, in budget (structure and prop classes)', () => {
  for (const p of EXTREMES) for (const cls of ['structure', 'prop']) {
    let r;
    assert.doesNotThrow(() => { r = built(p, { cls }); }, `${JSON.stringify(p)} ${cls} builds`);
    closedOutward(r.mesh, `${JSON.stringify(p)} ${cls}`);
    noFlicker(r.mesh, `${JSON.stringify(p)} ${cls}`);
    assert.ok(r.parts[0].body.triangles <= capOf(p.type, r.parts[0].body), `${JSON.stringify(p)}: ${r.parts[0].body.triangles} triangles`);
  }
});

test('a fine pitch or wide plank is held within the area-scaled triangle budget: widened with a note, never an error', () => {
  const a = built({ type: 'paving', w: 40, d: 30, pattern: 'runs', pitch: 0.2 }).parts[0];
  assert.ok(a.body.pitch_m > 0.2 && (a.notes || []).some((n) => /pitch widened from 0.2 m/.test(n)), JSON.stringify(a.notes));
  assert.ok(a.body.budget > 15000 && a.body.triangles <= a.body.budget, `the budget grows with the area (${a.body.budget}) and holds (${a.body.triangles})`);
  const d = built({ type: 'deck', w: 40, d: 30 }).parts[0];
  assert.ok(d.body.triangles <= d.body.budget && (d.notes || []).some((n) => /board_len|plank_w widened/.test(n)), JSON.stringify(d.notes));
});

test('same input, same bytes: two builds and two exports are identical', () => {
  const run = () => { const e = engineAt('det'); e.run('model_create', { name: 'p', style: 'smooth', class: 'structure', unwrap: false, parts: [...DEFAULTS, ...EXTREMES.slice(0, 8)].map((q, i) => ({ ...q, at: [i * 70, 0, 0] })) }); return fs.readFileSync(e.run('model_export', { name: 'p' }).file); };
  assert.ok(run().equals(run()), 'byte-identical glb');
});

test('paving follows the outline: a ring, a rounded rectangle and a path keep every line inside', () => {
  const pts = (r) => { const out = []; for (const g of r.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] / 32, g.pos[i + 1] / 32, g.pos[i + 2] / 32]); return out; };
  // ring r 12 / inner 6: no vertex outside the ring, joints and bands run all the way round (both edges get a border band)
  const ring = pts(built({ type: 'paving', shape: 'ring', r: 12, inner: 6 }));
  assert.ok(ring.every((p) => { const d = Math.hypot(p[0], p[2]); return d >= 6 - 1e-3 && d <= 12 + 1e-3; }), 'inside the ring');
  assert.ok(Math.min(...ring.map((p) => Math.hypot(p[0], p[2]))) < 6.4 && Math.max(...ring.map((p) => Math.hypot(p[0], p[2]))) > 11.6, 'bands follow both the inner and the outer edge');
  // rounded rectangle 16 x 10 corner 3: inside the rectangle, and the corners are cut (no vertex in the square corner)
  const rr = pts(built({ type: 'paving', w: 16, d: 10, corner_radius: 3 }));
  assert.ok(rr.every((p) => Math.abs(p[0]) <= 8 + 1e-3 && Math.abs(p[2]) <= 5 + 1e-3), 'inside the rectangle');
  assert.ok(rr.every((p) => !(Math.abs(p[0]) > 7.2 && Math.abs(p[2]) > 4.2)), 'the corner is rounded');
  // a path: every vertex within half the width of the path polyline
  const path = [[0, 0, 0], [6, 0, 3], [12, 0, 0]], w = 3, seg = (p, a, b) => { const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[2] - a[2]) * (b[2] - a[2])) / ((b[0] - a[0]) ** 2 + (b[2] - a[2]) ** 2))); return Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[2] - a[2] - t * (b[2] - a[2])); };
  const pp = pts(built({ type: 'paving', path, w, curve: 'linear' }));
  assert.ok(pp.every((p) => Math.min(seg(p, path[0], path[1]), seg(p, path[1], path[2])) <= w / 2 * 1.12 + 0.05), 'inside the strip (a mitred corner reaches 1 / cos(half the turn) of the half width)');
  // every pattern builds on every outline kind it supports
  for (const pattern of ['grid', 'runs', 'herringbone', 'rings', 'radial', 'fan', 'rungs', 'none']) for (const o of [{ shape: 'ring', r: 10, inner: 5 }, { w: 12, d: 8 }, { shape: 'circle', r: 6 }]) {
    const r = built({ type: 'paving', pattern, ...o });
    closedOutward(r.mesh, `paving ${pattern} ${JSON.stringify(o)}`);
  }
  assert.throws(() => built({ type: 'paving', path, pattern: 'fan' }), /needs an outline/);
});

test('paving and deck lie over a platform without hiding its walk areas or flickering against its deck', async () => {
  const e = engineAt('walk');
  const parts = [
    { type: 'platform', name: 'base', shape: 'rounded_rect', w: 16, d: 10, corner_radius: 3 },
    { type: 'paving', name: 'paving', w: 16, d: 10, corner_radius: 3, inset: 0.4 },
    { type: 'deck', name: 'patio', w: 5, d: 4, slab: true, at: [4, 0, 1] },
  ];
  const c = await e.run('model_create', { name: 'pw', style: 'smooth', class: 'structure', unwrap: false, parts });
  const bare = await e.run('model_create', { name: 'pw0', style: 'smooth', class: 'structure', unwrap: false, parts: parts.slice(0, 1) });
  assert.equal(c.parts[0].body.walk_areas, bare.parts[0].body.walk_areas, 'the platform keeps its walk areas');
  assert.equal(c.parts[1].body.walk_areas, 0, 'a paving over a platform adds no walk area of its own');
  assert.ok(c.parts[2].body.walk_areas > 0, 'a deck with its own frame is walkable');
  const wc = await e.run('model_walk_check', { name: 'pw' });
  assert.equal(wc.ok, true, JSON.stringify({ headroom: wc.headroom, unreachable: (wc.unreachable || []).length, gaps: wc.floor_gaps }));
  const cr = await e.run('asset_critique', { name: 'pw' });
  assert.ok(!cr.issues.some((i) => i.id === 'z_fighting' && i.severity !== 'info'), JSON.stringify(cr.issues.filter((i) => i.id === 'z_fighting')));
  // a stand-alone paving slab (path) is walkable at its own height
  const s = built({ type: 'paving', path: [[0, 0, 0], [8, 0, 4]], w: 2 }).parts[0].body;
  assert.ok(s.slab && s.walk_areas > 0);
});

test('pools, channels, fountains and planters are not walkable: collider boxes, and a place preview keeps the floor out', async () => {
  for (const p of [{ type: 'pool' }, { type: 'channel' }, { type: 'fountain' }, { type: 'planter_bed' }]) {
    const r = built(p), markers = r.markers || [];
    assert.ok(markers.length > 0 && markers.every((m) => m.kind === 'collider' && m.data.w > 0 && m.data.d > 0 && m.data.h > 0), `${p.type}: colliders only`);
    assert.equal(built({ ...p, collider: false }).markers?.length ?? 0, 0, `${p.type}: collider:false`);
  }
  assert.equal(built({ type: 'pool', sunk: true }).markers?.length ?? 0, 0, 'a sunk pool sits in a hole: no collider above the deck');
  const e = engineAt('place');
  const mk = (pool) => e.run('model_create', { name: pool ? 'withpool' : 'nopool', style: 'smooth', class: 'structure', unwrap: false, parts: [{ type: 'platform', shape: 'rounded_rect', w: 18, d: 12, corner_radius: 3 }, ...(pool ? [{ type: 'pool', w: 6.6, d: 3.4, corner_radius: 1.6, at: [-3, 0, 0] }] : [])] });
  await mk(false); await mk(true);
  const area = async (name) => (await e.run('model_preview', { name, renderer: 'software', size: 64, shots: ['plan'] })).walkable.areas.reduce((s, x) => s + x.area_m2, 0);
  const a0 = await area('nopool'), a1 = await area('withpool');
  assert.ok(a0 - a1 > 15 && a0 - a1 < 30, `the pool (about 20 m2) is out of the walkable floor: ${a0} -> ${a1}`);
});

test('water is its own material: glTF extras.water, a depth attribute on every water primitive (basin, jets, splash, curtains); the rest is plain', async () => {
  const e = engineAt('water');
  await e.run('model_create', { name: 'w', style: 'smooth', class: 'structure', unwrap: false, parts: [{ type: 'pool', w: 6, d: 4, corner_radius: 1.5 }, { type: 'fountain', r: 2, at: [10, 0, 0] }] });
  const glb = parseGLB(fs.readFileSync(e.run('model_export', { name: 'w' }).file)), j = glb.json;
  const water = j.materials.map((m, i) => [m, i]).filter(([m]) => m.extras?.water);
  assert.ok(water.length >= 1, `a water material: ${JSON.stringify(j.materials.map((m) => m.extras))}`);
  assert.ok(water.every(([m]) => m.alphaMode === 'BLEND' && m.extras.transparent && !m.extras.glass && m.extras.opacity > 0 && m.extras.opacity < 1), 'blended, not glass');
  assert.ok(j.materials.filter((m) => !m.extras?.water).every((m) => m.alphaMode !== 'BLEND'), 'only the water is translucent');
  let depth = 0, flat = 0;
  for (const mesh of j.meshes) for (const pr of mesh.primitives) {
    if (!j.materials[pr.material]?.extras?.water) { assert.equal(pr.attributes._WATER, undefined, 'no _WATER outside water'); continue; }
    if (pr.attributes._WATER === undefined) { flat++; continue; }
    depth++;
    const v = glb.accessor(pr.attributes._WATER);
    assert.ok(v.every((x) => x >= 0 && x <= 1), '_WATER within 0..1');
    assert.ok(Math.min(...v) >= 0 && Math.max(...v) > 0.15, `a depth factor: ${Math.min(...v)} .. ${Math.max(...v)}`);
  }
  assert.ok(depth >= 1 && flat === 0, `every water primitive carries _WATER: depth water ${depth}, flat water ${flat}`);
});

test('planter soil is a plant material (never a floor), its top is reported, a bench adds a seat, a ring gets two kerbs', () => {
  const r = built({ type: 'planter_bed', w: 3, d: 1.2, h: 0.5, soil_drop: 0.1 }), b = r.parts[0].body;
  assert.ok([...r.mesh.groups.values()].some((g) => g.tex.plant === 'soil'), 'soil group tagged plant:soil');
  assert.equal(b.soil.y_m, 0.4);
  assert.ok(b.soil.area_m2 > 2.5 && b.soil.area_m2 < 3.6, `soil area ${b.soil.area_m2}`);
  const topY = Math.max(...[...r.mesh.groups.values()].filter((g) => g.tex.plant === 'soil').flatMap((g) => g.pos.filter((_, i) => i % 3 === 1))) / 32;
  assert.ok(Math.abs(topY - 0.4) < 1e-6, `soil top at ${topY}`);
  const bench = built({ type: 'planter_bed', w: 3, d: 1.2, bench: true }), plain = built({ type: 'planter_bed', w: 3, d: 1.2 });
  assert.ok(bench.parts[0].triangles > plain.parts[0].triangles && bench.parts[0].body.bench.seat_h_m > 0, 'bench');
  const ring = built({ type: 'planter_bed', shape: 'ring', r: 3, inner: 1.5 }), disc = built({ type: 'planter_bed', shape: 'circle', r: 3 });
  assert.ok(ring.parts[0].triangles > disc.parts[0].triangles, 'a ring has an inner kerb too');
  assert.throws(() => built({ type: 'planter_bed', h: 0.3, soil_drop: 0.3 }), /soil_drop/);
});

test('basins: water sits freeboard below the rim, above the floor; sunk goes below the deck; a pool too small for its rim says so', () => {
  const b = built({ type: 'pool', depth: 0.5, freeboard: 0.15, rim_w: 0.3 }).parts[0].body;
  assert.ok(Math.abs(b.rim_y_m - b.water_y_m - 0.15) < 1e-9, `rim ${b.rim_y_m} water ${b.water_y_m}`);
  assert.ok(Math.abs(b.water_y_m - b.floor_y_m - 0.5) < 1e-3, 'depth above the floor');
  const s = built({ type: 'pool', sunk: true, rim_h: 0.06, freeboard: 0.1, depth: 0.4 }).parts[0].body;
  assert.equal(s.rim_y_m, 0.06);
  assert.ok(s.water_y_m < 0 && s.floor_y_m < s.water_y_m, 'the water and the floor lie below the deck');
  assert.throws(() => built({ type: 'pool', w: 1, d: 1, rim_w: 0.6 }), /rim_w .* too wide/);
  assert.ok((built({ type: 'pool', w: 1, d: 1 }).parts[0].notes || []).some((n) => /rim_w: the default/.test(n)), 'a default rim shrinks and says so');
  assert.throws(() => built({ type: 'pool', path: [[0, 0, 0], [3, 0, 0]] }), /channel/);
  assert.throws(() => built({ type: 'channel', path: [[0, 0, 0], [3, 0, 0], [3, 0, 3], [0, 0, 3]], closed: true }), /closed/);
});

test('unknown options are errors naming the nearest one; another part type\'s option is a note', () => {
  assert.throws(() => built({ type: 'pool', dept: 0.5 }), /did you mean "depth"/);
  assert.throws(() => built({ type: 'paving', pich: 1 }), /did you mean "pitch"/);
  assert.throws(() => built({ type: 'deck', plank_wd: 0.2 }), /did you mean "plank_w"/);
  assert.throws(() => built({ type: 'planter_bed', colour: '#f00' }), /did you mean "color"/);
  assert.throws(() => built({ type: 'fountain', tier: 2 }), /did you mean "tiers"/);
  assert.throws(() => built({ type: 'channel', rim_ww: 1 }), /did you mean "rim_w"/);
  assert.throws(() => built({ type: 'pool', depth: 'deep' }), /depth must be a length/);
  assert.throws(() => built({ type: 'paving', pattern: 'zigzag' }), /pattern must be/);
  assert.throws(() => built({ type: 'deck', dir: 'across' }), /path/);
  assert.ok((built({ type: 'pool', tiers: 2 }).parts[0].notes || []).some((n) => /does nothing on pool/.test(n)), 'tiers on a pool is a note');
});

test('G1 project style: the terrace re-skins in clean_frontier and corporate_orbital and passes the style check; outside a project nothing changes', async () => {
  const t = helpText({ topic: '3d', section: 'ground' });
  const lines = t.split('\n'), i = lines.findIndex((l) => l.startsWith('{"action":"create"')), j = lines.findIndex((l) => l.startsWith('{"action":"preview"'));
  const create = JSON.parse(lines.slice(i, j).join('\n'));
  const e = engineAt('style');
  const plain = await e.run('model_create', { ...create, name: 'tz_plain', unwrap: false });
  const mats = {};
  for (const preset of ['clean_frontier', 'corporate_orbital']) {
    await e.run('project_create', { name: `p_${preset}`, style: preset });
    // the E2 platform's default accent (a lip line) alone is over corporate_orbital's accent range: this terrace asks for the base colour there
    const styled = { ...create, parts: create.parts.map((q) => (q.type === 'platform' ? { ...q, accent: '@base' } : q)) };
    const c = await e.run('model_create', { ...styled, name: `tz_${preset}`, project: `p_${preset}`, unwrap: false });
    mats[preset] = c.materials;
    assert.equal(c.triangles, plain.triangles, `${preset}: same shapes`);
    assert.notDeepEqual(c.materials, plain.materials, `${preset}: re-skinned`);
    assert.ok(c.materials.some((m) => /^water_/.test(m)), 'the water stays its own material');
    const cr = await e.run('asset_critique', { name: `tz_${preset}` });
    assert.equal(cr.verdict, 'pass', JSON.stringify(cr.issues.filter((x) => x.severity !== 'info')));
    assert.ok(!cr.issues.some((x) => x.id === 'style' && x.severity !== 'info'), `clean on the style check: ${JSON.stringify(cr.issues.filter((x) => x.id === 'style'))}`);
  }
  assert.notDeepEqual(mats.clean_frontier, mats.corporate_orbital, 'the two presets differ');
  // a colour of the part wins over its role
  const own = await e.run('model_create', { name: 'own', style: 'smooth', class: 'structure', project: 'p_clean_frontier', unwrap: false, parts: [{ type: 'pool', color: '#123456', band: '#654321', water_color: '#00aa66' }] });
  assert.ok(['color__123456', 'color__654321'].every((m) => own.materials.includes(m)) && own.materials.some((m) => /^water_00aa66/.test(m)), `explicit colours win: ${own.materials}`);
});

test('help: the ground section exists and its example builds, walks and critiques within the calls it promises', async () => {
  const t = helpText({ topic: '3d', section: 'ground' });
  assert.match(t, /^GROUND AND WATER/);
  for (const ty of ['paving', 'deck', 'planter_bed', 'pool', 'channel', 'fountain', 'applyWater']) assert.match(t, new RegExp(`\\b${ty}\\b`), ty);
  const lines = t.split('\n'), i = lines.findIndex((l) => l.startsWith('{"action":"create"')), j = lines.findIndex((l) => l.startsWith('{"action":"preview"'));
  const create = JSON.parse(lines.slice(i, j).join('\n')), preview = JSON.parse(lines[j].trim());
  const e = engineAt('help');
  const c = await e.run('model_create', { ...create, unwrap: false });
  assert.deepEqual(c.parts.map((p) => p.type), ['platform', 'paving', 'pool', 'deck', 'planter_bed', 'planter_bed', 'shrub', 'shrub', 'shrub']);
  assert.ok(c.parts.every((p) => !p.notes), `no adjustments needed: ${JSON.stringify(c.parts.map((p) => p.notes))}`);
  // the plants stand on the soil tops the help names
  const soil = c.parts.filter((p) => p.type === 'planter_bed').map((p) => p.body.soil.y_m);
  assert.deepEqual(soil, [0.48, 0.38]);
  const p = await e.run('model_preview', { ...preview, renderer: 'software', size: 96 });
  assert.equal(p.walkable.source, 'walk markers');
  const wc = await e.run('model_walk_check', { name: create.name });
  assert.equal(wc.ok, true, JSON.stringify({ headroom: wc.headroom, unreachable: (wc.unreachable || []).length, gaps: wc.floor_gaps }));
  const cr = await e.run('asset_critique', { name: create.name });
  assert.equal(cr.verdict, 'pass', JSON.stringify(cr.issues.filter((x) => x.severity !== 'info')));
});
