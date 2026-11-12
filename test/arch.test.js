// E2 curved architecture: platform, arc_beam, colonnade, canopy_roof, curved_wall, glass_tower, railing,
// kerb, ramp_path, stair_path. Every element builds closed and wound outward at its defaults and at extreme
// settings (pixel and smooth, the smooth normal pass included), deterministically; stairs keep riser and
// tread in range; a railing follows a curved, sloped path; unknown options name the nearest one; walk
// areas reach the place preview; the help example builds in the calls it promises.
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
import { STAIR_LIMITS } from '../src/arch/parts.js';
import { pathPts } from '../src/arch/geom.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-arch-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models here'); } });
/** Build one part in metres: smooth as given, pixel at 32 px per metre (every length x 32). */
const built = (part, { style = 'smooth', cls = 'structure', extra = {} } = {}) => buildModel(style === 'smooth' ? { name: 't', style: 'smooth', class: cls, parts: [part], ...extra } : { name: 't', class: cls, parts: [toPx(part)], ...extra }, ctx());
const LEN = new Set(['r', 'w', 'd', 'h', 'inner', 'thickness', 'depth', 'kerb_h', 'kerb_w', 'lip', 'rail_h', 'post_every', 'span', 'rise', 'spacing', 'column_r', 'beam_w', 'beam_h', 'width', 'camber', 'bow', 'roll', 'rib_every', 'rib_h', 'length', 'mullion_every', 'mullion_w', 'floor_h', 'slab', 'fin_depth', 'riser', 'tread', 'landing', 'corner_radius']);
function toPx(p) {
  const o = {};
  for (const [k, v] of Object.entries(p)) {
    if (LEN.has(k) && typeof v === 'number') o[k] = v * 32;
    else if ((k === 'path' || k === 'windows' || k === 'at') && Array.isArray(v)) o[k] = k === 'at' ? v.map((x) => x * 32) : v.map((q) => q.map((x) => x * 32));
    else if (k === 'points') o[k] = v.map((q) => q.map((x, i) => (i < 3 && typeof x === 'number' ? x * 32 : x)));
    else o[k] = v;
  }
  return o;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tri = (g, i) => [0, 1, 2].map((k) => { const j = g.idx[i + k]; return [g.pos[j * 3], g.pos[j * 3 + 1], g.pos[j * 3 + 2]]; });
const crossv = (u, w) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
function volume(mesh) { let v = 0; for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) { const p = tri(g, i); v += dot(p[0], crossv(p[1], p[2])) / 6; } return v; }
/** Triangles with a vertex normal facing away from the triangle's own winding. */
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
/** The mesh with GPU instances merged (what a renderer draws). */
function drawn(r) { const m = r.mesh.clone(); for (const it of r.gpu || []) for (const M of it.mats) m.add(it.mesh.clone().transform(M)); return m; }

const DEFAULTS = ['platform', 'arc_beam', 'colonnade', 'canopy_roof', 'curved_wall', 'glass_tower', 'kerb', 'railing', 'ramp_path', 'stair_path'].map((type) => ({ type, ...(type === 'kerb' || type === 'railing' ? { r: 4 } : {}) }));
const EXTREMES = [
  { type: 'platform', shape: 'ring', r: 30, inner: 29.2, edge: 'kerb', railing: 'both', gaps: [[80, 100], [260, 280]] },
  { type: 'platform', shape: 'arc', r: 3, arc: [10, 350], inner: 0, under: 'pylons', depth: 12, railing: 'outer' },
  { type: 'platform', shape: 'arc', r: 12, arc: 25, inner: 9, under: 'ribs', edge: 'round' },
  { type: 'platform', shape: 'custom', points: [[-8, -4, 2], [8, -4, 2], [8, 4], [0, 1, 1.5], [-8, 4, 2]], under: 'keel', taper: 0.02, edge: 'chamfer' },
  { type: 'platform', shape: 'oval', w: 60, d: 6, thickness: 3, under: 'ribs', edge: 'flat', ribs: 40 },
  { type: 'platform', shape: 'rounded_rect', w: 1.6, d: 1.6, thickness: 0.05, under: 'none', walkable: false },
  { type: 'arc_beam', span: 40, rise: 2, section: 'round' },
  { type: 'arc_beam', r: 0.5, arc: [0, 359], w: 0.05, h: 2 },
  { type: 'colonnade', path: [[0, 0, 0], [6, 2, 4], [12, 0, 0], [12, 0, -8]], count: 9, shaft: 'square', base: 'square', capital: 'square' },
  { type: 'colonnade', r: 20, h: 12, column_r: 0.8, base: 'none', capital: 'none', beam: false, instanced: true },
  { type: 'canopy_roof', span: 60, h: 9, width: 14, panels: 'glass', supports: 'columns', side: 'both', bank: 30, taper: 0.05 },
  { type: 'canopy_roof', path: [[0, 3, 0], [4, 5, 6], [10, 3.5, 4], [14, 6, -2]], width: 2, thickness: 0.05, roll: 0, end: 'cut', supports: 'none' },
  { type: 'curved_wall', r: 2, arc: 360, h: 12, windows: [[0.5, 3], [3.5, 6], [6.5, 11.5]], mullion_every: 0.3 },
  { type: 'curved_wall', path: [[0, 0, 0], [5, 1, 5], [10, 0, 0]], curve: 'linear', windows: false, coping: false },
  { type: 'glass_tower', plan: 'square', w: 30, d: 12, h: 200, floor_h: 4, twist: 90, taper: 0.4, setbacks: [[0.3, 0.9], [0.7, 0.6]], crown: 'cornice', fins: 12 },
  { type: 'glass_tower', plan: 'oval', w: 3, h: 2, crown: 'spire', glass_ratio: 0.95 },
  { type: 'glass_tower', points: [[-6, -4, 3], [6, -4, 1], [6, 4], [-6, 4, 2]], h: 24, crown: 'none' },
  { type: 'railing', path: [[0, 0, 0], [4, 1, 3], [8, 2, 0], [12, 2, 4]], infill: 'bars', instanced: true },
  { type: 'railing', r: 10, infill: 'cables', post_every: 0.5, gaps: [[0, 90]] },
  { type: 'railing', path: [[0, 0, 0], [6, 0, 0], [6, 0, 6], [0, 0, 6]], closed: true, curve: 'linear', infill: 'none' },
  { type: 'kerb', path: [[0, 0, 0], [3, 0, 0], [3, 0, 3]], curve: 'linear', w: 1, h: 1 },
  { type: 'ramp_path', path: [[0, 0, 0], [6, 1.5, 4], [12, 3, 0]], w: 4, kerbs: true, railing: 'both' },
  { type: 'ramp_path', r: 8, arc: 270, rise: 2, w: 1 },
  { type: 'stair_path', h: 10, max_steps: 3, w: 4, base: 'solid' },
  { type: 'stair_path', r: 3, arc: 180, h: 3, riser: 0.2, tread: 0.24 },
  { type: 'stair_path', path: [[0, 0, 0], [5, 1, 6], [0, 3.6, 14]], railing: 'left', infill: 'bars', thickness: 0.05 },
  { type: 'stair_path', path: [[0, 2, 0], [0, 0, 4]], railing: 'none' }, // downhill: built from the low end
];

test('every architecture part at its defaults: closed, outward, valid UVs and normals, pixel and smooth (normal pass)', () => {
  for (const p of DEFAULTS) for (const style of ['pixel', 'smooth']) {
    const r = built(p, { style });
    closedOutward(drawn(r), `${p.type} ${style}`);
    assert.ok(r.parts[0].body && r.parts[0].body.triangles > 0, `${p.type}: body record with triangles`);
  }
});

test('every architecture part at extreme settings: closed and outward (smooth, prop and structure classes)', () => {
  for (const p of EXTREMES) for (const cls of ['structure', 'prop']) {
    let r;
    assert.doesNotThrow(() => { r = built(p, { cls }); }, `${JSON.stringify(p)} builds`);
    closedOutward(drawn(r), `${JSON.stringify(p)} ${cls}`);
  }
});

test('same input, same bytes: two builds and two exports are identical', () => {
  const run = () => { const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-arch-det-')) }); e.run('model_create', { name: 'p', style: 'smooth', class: 'structure', unwrap: false, parts: [...DEFAULTS, ...EXTREMES.slice(0, 3)].map((q, i) => ({ ...q, at: [i * 40, 0, 0] })) }); return fs.readFileSync(e.run('model_export', { name: 'p' }).file); };
  assert.ok(run().equals(run()), 'byte-identical glb');
  const a = built(EXTREMES[0]), b = built(EXTREMES[0]);
  assert.deepEqual([...a.mesh.groups.values()].map((g) => g.pos), [...b.mesh.groups.values()].map((g) => g.pos));
});

test('stairs: riser and tread stay in range on straight, curved and sloped paths; landings split long flights', () => {
  const [rLo, rHi] = STAIR_LIMITS.riser, [tLo, tHi] = STAIR_LIMITS.tread;
  const cases = [{ h: 3 }, { h: 0.4 }, { h: 7, max_steps: 8 }, { r: 6, arc: 90, h: 2.5 }, { r: 4, arc: [0, 300], h: 5 }, { path: [[0, 0, 0], [0, 2.4, 6.45]] }, { path: [[0, 0, 0], [3, 1, 4], [0, 3, 12]] }, { path: [[0, 0, 0], [0, 1, 30]] }];
  for (const c of cases) {
    const b = built({ type: 'stair_path', ...c }).parts[0].body;
    assert.ok(b.riser_m >= rLo - 1e-9 && b.riser_m <= rHi + 1e-9, `${JSON.stringify(c)} riser ${b.riser_m}`);
    assert.ok(b.tread_m >= tLo - 1e-9 && b.tread_m <= tHi + 1e-9, `${JSON.stringify(c)} tread ${b.tread_m}`);
    assert.ok(Math.abs(b.riser_m * b.steps - b.rise_m) < 0.001 * b.steps, `${JSON.stringify(c)}: steps x riser = rise`);
    assert.equal(b.flights, b.landings + 1);
    assert.ok(b.steps / b.flights <= (c.max_steps ?? 12) + 1e-9 || b.landings > 0, 'flights no longer than max_steps');
  }
  assert.ok(built({ type: 'stair_path', h: 7, max_steps: 8 }).parts[0].body.landings >= 1, 'a long flight gets a landing');
  assert.throws(() => built({ type: 'stair_path', path: [[0, 0, 0], [0, 3, 2]] }), /path is too short.*need at least [\d.]+ m of run/s);
  assert.throws(() => built({ type: 'stair_path', h: 2, riser: 0.3 }), /riser 0\.3 m is outside 0\.1\.\.0\.2 m.*Fix: riser:0\.17/);
  assert.throws(() => built({ type: 'stair_path', h: 2, tread: 0.1 }), /tread 0\.1 m is outside/);
  assert.throws(() => built({ type: 'stair_path', path: [[0, 1, 0], [0, 1, 5]] }), /needs a height difference/);
});

test('railing follows a curved, sloped path: every post stands on the path, the rail h above it', () => {
  const P = [[0, 0, 0], [4, 1, 3], [8, 2, 0], [12, 2.5, 4]];
  const r = built({ type: 'railing', path: P, h: 1.1, post_every: 1.2, instanced: true }, { cls: 'prop' }); // the test samples the path at the prop class tolerance too
  const g = r.gpu.find((x) => x.key === 'railing_post');
  assert.ok(g && g.mats.length >= 10, 'posts are GPU instances of one post');
  const curve = pathPts(P.map((p) => p.map((x) => x * 32)), 'path').pts;
  const dist = (q) => { let best = Infinity; for (let i = 0; i + 1 < curve.length; i++) { const a = curve[i], b = curve[i + 1], d = b.map((x, c) => x - a[c]), l2 = dot(d, d), t = Math.max(0, Math.min(1, dot(q.map((x, c) => x - a[c]), d) / l2)); best = Math.min(best, Math.hypot(...q.map((x, c) => x - a[c] - d[c] * t))); } return best; };
  for (const M of g.mats) assert.ok(dist([M[3], M[7], M[11]]) < 0.01 * 32, `post at ${[M[3], M[7], M[11]].map((v) => (v / 32).toFixed(2))} lies on the path`);
  const ys = g.mats.map((M) => M[7]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 2 * 32, 'posts climb with the path');
  const top = r.mesh.bounds().max[1] / 32;
  assert.ok(Math.abs(top - (2.5 + 1.1)) < 0.12, `top rail ${top} m = path top + h`);
  assert.equal(r.parts[0].body.posts, g.mats.length);
  // gaps cut the railing into runs (degrees about the part origin)
  const ring = built({ type: 'railing', r: 5, gaps: [[80, 100], [260, 280]] }).parts[0].body;
  assert.equal(ring.runs, 2);
});

test('unknown options are errors that name the nearest option; wrong values say the fix', () => {
  assert.throws(() => built({ type: 'platform', thicknes: 1 }), /unknown option "thicknes" on platform \(did you mean "thickness"\?\)/);
  assert.throws(() => built({ type: 'canopy_roof', supprts: 'none' }), /did you mean "supports"/);
  assert.throws(() => built({ type: 'stair_path', h: 2, railling: 'none' }), /did you mean "railing"/);
  assert.throws(() => built({ type: 'glass_tower', crown: 'dome' }), /crown must be "ring" \| "spire" \| "cornice" \| "none"/);
  assert.throws(() => built({ type: 'platform', shape: 'ring', r: 5, inner: 4.8 }), /inner \(4\.8 m\) must be at least 0\.5 m smaller than r/);
  assert.throws(() => built({ type: 'curved_wall', h: 3, windows: [[1, 2.98]] }), /windows\[0\].*must lie inside the wall/);
  assert.throws(() => built({ type: 'canopy_roof', path: [[0, 4, 0], [5, 4, 0]], r: 5 }), /give path .* or r \+ arc .*, not both/);
});

test('walk areas: a platform deck, a ramp and a stair are tagged; the place preview stands on them', async () => {
  const r = built({ type: 'platform', shape: 'ring', r: 10, inner: 5 });
  const walk = (r.markers || []).filter((k) => k.kind === 'walk');
  assert.ok(walk.length > 4, 'deck walk rectangles');
  for (const k of walk) { const R = Math.hypot(k.pos[0], k.pos[2]) / 32; assert.ok(R > 4.5 && R < 10.2, `walk area on the ring (${R} m from the centre)`); }
  assert.equal((built({ type: 'platform', walkable: false }).markers || []).length, 0, 'walkable:false');
  assert.ok(built({ type: 'ramp_path' }).markers.length >= 1 && built({ type: 'stair_path' }).markers.length >= 2, 'ramps and flights carry sloped walk quads');
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-arch-walk-')) });
  await e.run('model_create', { name: 'deck', style: 'smooth', class: 'structure', parts: [{ type: 'platform', r: 8 }, { type: 'canopy_roof', span: 10, h: 4 }] });
  for (const renderer of ['software']) {
    const p = await e.run('model_preview', { name: 'deck', shots: ['plan'], size: 96, renderer });
    assert.equal(p.walkable.source, 'walk markers', `${renderer}: the deck is the floor, not the canopy top`);
  }
});

test('pixel style builds the same shapes in px (32 px = 1 m): same triangles, positions x 32', () => {
  for (const p of [DEFAULTS[0], EXTREMES[0], EXTREMES[10], EXTREMES[23]]) {
    const a = built(p, { style: 'smooth' }), b = built(p, { style: 'pixel' });
    assert.equal(a.mesh.triangles, b.mesh.triangles, `${p.type}: same triangle count`);
    const ba = a.mesh.bounds(), bb = b.mesh.bounds();
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(ba.max[k] - bb.max[k]) < 1e-3 && Math.abs(ba.min[k] - bb.min[k]) < 1e-3, `${p.type}: same internal size`);
  }
});

test('triangle discipline: counts in the reply, members reported, segment counts follow the class', () => {
  const s = built({ type: 'platform', shape: 'ring', r: 12 }, { cls: 'structure' }), q = built({ type: 'platform', shape: 'ring', r: 12 }, { cls: 'prop' });
  assert.ok(s.mesh.triangles < q.mesh.triangles, `a structure-class ring is coarser than a prop-class one (${s.mesh.triangles} < ${q.mesh.triangles})`);
  const c = built({ type: 'colonnade', r: 8, count: 10, instanced: true }).parts[0];
  assert.equal(c.body.columns, 10);
  assert.ok(c.body.column.triangles_each > 0 && c.body.instanced[0].copies === 10);
  assert.equal(c.triangles, c.body.triangles, 'part triangles include the instances');
  const seg = built({ type: 'arc_beam', r: 6, segments: 12 }).parts[0].triangles, segHi = built({ type: 'arc_beam', r: 6, segments: 48 }).parts[0].triangles;
  assert.ok(segHi > seg * 3, 'segments overrides the count');
});

test('help: the architecture section exists and its example builds in two calls', async () => {
  const t = helpText({ topic: '3d', section: 'architecture' });
  assert.match(t, /^ARCHITECTURE/);
  for (const ty of ['platform', 'canopy_roof', 'colonnade', 'arc_beam', 'curved_wall', 'glass_tower', 'railing', 'kerb', 'ramp_path', 'stair_path']) assert.match(t, new RegExp(`\\b${ty}\\b`), ty);
  const lines = t.split('\n'), i = lines.findIndex((l) => l.startsWith('{"action":"create"'));
  const create = JSON.parse(lines.slice(i, i + 5).join('\n'));
  const preview = JSON.parse(lines[i + 5].trim());
  const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-arch-help-')) });
  const c = await e.run('model_create', { ...create, unwrap: false });
  assert.deepEqual(c.parts.map((p) => p.type), ['platform', 'platform', 'canopy_roof', 'stair_path']);
  assert.ok(c.parts.every((p) => !p.notes), `no adjustments needed: ${JSON.stringify(c.parts.map((p) => p.notes))}`);
  const p = await e.run('model_preview', { ...preview, renderer: 'software', size: 96 });
  assert.equal(p.walkable.source, 'walk markers');
  // the deck, the stair and the ring are one walkable network (E2 review: the ring was unreachable)
  assert.equal(p.walkable.areas.length, 1, 'one connected walkable area');
  const wc = await e.run('model_walk_check', { name: create.name });
  assert.equal(wc.ok, true, `walk_check: ${JSON.stringify({ headroom: wc.headroom, unreachable: wc.unreachable.length, gaps: wc.floor_gaps, metrics: wc.metrics })}`);
  assert.equal(wc.counts.reachable, wc.counts.areas);
  // a walk shot path starts on the lower deck and ends on the ring
  const wk = await e.run('model_preview', { name: create.name, renderer: 'software', size: 64, shots: [{ shot: 'walk', frames: 6 }] });
  const floors = wk.shots.map((s) => s.floor);
  assert.ok(floors.includes(0) && floors.includes(3.2), `walk frames on both levels: ${floors}`);
  // the critique passes too
  const cr = await e.run('asset_critique', { name: create.name });
  assert.equal(cr.verdict, 'pass', JSON.stringify(cr.issues));
});

// ---------- E2 review ----------
const engineAt = (tag) => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), `agent-art-arch-${tag}-`)) });
const walkOk = (wc) => `walk_check: ${JSON.stringify({ headroom: wc.headroom, unreachable: wc.unreachable.slice(0, 3), gaps: wc.floor_gaps, metrics: wc.metrics })}`;

test('review 1+2: a two-level concourse (stair, ramp, colonnade, canopies, tower) and a ramp onto a raised deck pass walk_check', async () => {
  const e = engineAt('walk');
  // the reviewer's concourse (work/p/c1.json): the ring was unreachable, every stair failed headroom
  await e.run('model_create', { name: 'concourse', style: 'smooth', class: 'structure', unwrap: false, parts: [
    { type: 'platform', name: 'lower', shape: 'rounded_rect', w: 70, d: 44, thickness: 0.8, under: 'none', edge: 'kerb' },
    { type: 'platform', name: 'ring', shape: 'ring', r: 12, inner: 6, at: [0, 4.5, 0], under: 'pylons', depth: 3.9, railing: 'both', gaps: [[84, 96], [174, 186]] },
    { type: 'stair_path', name: 'stair', path: [[0, 0, 26], [4, 2.25, 20], [0, 4.5, 12.2]] },
    { type: 'ramp_path', name: 'ramp', path: [[-30, 0, 0], [-12.2, 4.5, 0]], railing: 'both', kerbs: true },
    { type: 'colonnade', name: 'cols', r: 9, arc: [20, 160], h: 4, at: [0, 4.5, 0] },
    { type: 'canopy_roof', name: 'canopy', r: 9.5, arc: [200, 340], h: 4.2, width: 7, camber: 1, at: [0, 4.5, 0] },
    { type: 'canopy_roof', name: 'lowcanopy', span: 20, h: 5, at: [24, 0, 10] },
    { type: 'glass_tower', name: 'tower', plan: 'rounded_square', w: 10, h: 60, setbacks: [[0.5, 0.8], [0.8, 0.6]], crown: 'spire', at: [26, 0, -12] },
  ] });
  const wc = await e.run('model_walk_check', { name: 'concourse' });
  assert.equal(wc.ok, true, walkOk(wc));
  assert.equal(wc.counts.reachable, wc.counts.areas, 'every area reachable from the ground');
  // a ramp from a deck onto a raised platform (no stair)
  await e.run('model_create', { name: 'rampcase', style: 'smooth', class: 'structure', unwrap: false, parts: [
    { type: 'platform', name: 'deck', shape: 'rounded_rect', w: 30, d: 20, thickness: 0.6, under: 'none' },
    { type: 'platform', name: 'upper', r: 5, at: [8, 3, 0], under: 'pylons', depth: 2.4, railing: 'outer', gaps: [[170, 190]] },
    { type: 'ramp_path', name: 'ramp', path: [[-13, 0, 0], [3, 3, 0]], w: 2.4, kerbs: true, railing: 'both' },
  ] });
  const wr = await e.run('model_walk_check', { name: 'rampcase' });
  assert.equal(wr.ok, true, walkOk(wr));
  // the ramp's foot sits on the deck (thin) and the walk shot path climbs from the deck to the upper level
  const wk = await e.run('model_preview', { name: 'rampcase', renderer: 'software', size: 64, shots: [{ shot: 'walk', frames: 6 }] });
  const fl = wk.shots.map((s) => s.floor);
  assert.ok(Math.min(...fl) < 0.1 && Math.max(...fl) > 2.9, `walk frames climb the ramp: ${fl}`);
  const cr = await e.run('asset_critique', { name: 'rampcase' });
  assert.ok(!cr.issues.some((i) => i.id === 'interpenetration' && i.severity !== 'info' && (i.parts || []).includes('ramp')), `ramp seated cleanly: ${JSON.stringify(cr.issues.filter((i) => i.id === 'interpenetration'))}`);
});

test('review 2: stair walk areas lie on the treads (real headroom), a stair foot and top overlap the decks they meet', () => {
  const b = built({ type: 'stair_path', path: [[0, 0, 0], [0, 1.8, 4]] });
  const W = b.markers.filter((k) => k.kind === 'walk');
  const sloped = W.filter((k) => Math.abs(k.dir[1]) > 0.1);
  assert.ok(sloped.length >= 1);
  // the sloped area runs 3 cm under the nosing line: at a nosing it is just under the tread above, never mid-riser
  for (const k of sloped) assert.ok(k.pos[1] > 0.1 * 32, 'above the floor');
  const ys = W.map((k) => k.pos[1]), zs = W.flatMap((k) => [k.pos[2] - (k.data.d / 2) * k.dir[2], k.pos[2] + (k.data.d / 2) * k.dir[2]]);
  assert.ok(Math.max(...zs) >= 4 * 32 + 0.6 * 32, 'the top area runs onto what the stair lands on');
  assert.ok(Math.min(...zs) < 0, 'the foot starts before the first riser');
  assert.ok(Math.max(...ys) <= 1.8 * 32 + 1e-6);
});

test('review 3: a 300 m platform is tagged over its whole outline with a bounded number of areas', () => {
  for (const r of [150, 60, 8]) {
    const b = built({ type: 'platform', r });
    const W = b.markers.filter((k) => k.kind === 'walk');
    assert.ok(W.length <= 260, `r ${r}: ${W.length} areas`);
    assert.equal(b.parts[0].body.walk_areas, W.length);
    // coverage: points over the deck (inside the 0.3 m margin) fall in some area
    let hit = 0, n = 0;
    for (let i = 0; i < 400; i++) {
      const a = (i * 2.399963) % (2 * Math.PI), rr = Math.sqrt((i + 0.5) / 400) * (r - 0.6) * 32, x = rr * Math.cos(a), z = rr * Math.sin(a);
      n++;
      if (W.some((k) => { const f = [k.dir[0], k.dir[2]], s = [f[1], -f[0]], dx = x - k.pos[0], dz = z - k.pos[2]; return Math.abs(dx * f[0] + dz * f[1]) <= k.data.d / 2 + 1e-6 && Math.abs(dx * s[0] + dz * s[1]) <= k.data.w / 2 + 1e-6; })) hit++;
    }
    assert.ok(hit / n >= 0.97, `r ${r}: ${hit}/${n} covered`);
  }
});

test('review 5: error text reports lengths in the model unit (twin: N px in pixel = N/32 m in smooth)', () => {
  const err = (p, style) => { try { built(p, { style }); return null; } catch (x) { return x.message; } };
  for (const [p, m, px] of [
    [{ type: 'ramp_path', length: 6, w: 0.2 }, /w must be more than 0\.3 m \(got 0\.2 m\)/, /w must be more than 9\.6 px \(got 6\.4 px\)/],
    [{ type: 'railing', r: 4, h: 0.1 }, /h must be more than 0\.2 m \(got 0\.1 m\)/, /h must be more than 6\.4 px \(got 3\.2 px\)/],
    [{ type: 'glass_tower', h: 0.5 }, /h must be more than 1 m \(got 0\.5 m\)/, /h must be more than 32 px \(got 16 px\)/],
  ]) {
    assert.match(err(p, 'smooth'), m);
    assert.match(err(p, 'pixel'), px);
  }
});

test('review 7: edges are treated by default (class bevel width), bevel:false keeps them square, a kerb and a colonnade on a deck pass the sharp-edge check', async () => {
  const e = engineAt('edges');
  await e.run('model_create', { name: 'edges', style: 'smooth', class: 'structure', unwrap: false, parts: [
    { type: 'platform', name: 'deck', shape: 'rounded_rect', w: 24, d: 16, under: 'none' },
    { type: 'kerb', name: 'bed', path: [[-6, 0, 2], [-2, 0, 4], [2, 0, 2], [4, 0, -2]], w: 0.4, h: 0.3 },
    { type: 'colonnade', name: 'cols', r: 5, arc: [200, 340], h: 4 },
    { type: 'curved_wall', name: 'wall', r: 4, arc: [30, 150], h: 3 },
  ] });
  const cr = await e.run('asset_critique', { name: 'edges' });
  const sharp = cr.issues.filter((i) => i.id === 'sharp_edges');
  assert.equal(sharp.length, 0, JSON.stringify(sharp.map((i) => [i.part, i.message])));
  // bevel accepted on every part: a width, false, or a note where the part has no square edge
  const k0 = built({ type: 'kerb', r: 3, bevel: false }), k1 = built({ type: 'kerb', r: 3 }), k2 = built({ type: 'kerb', r: 3, bevel: 0.06 });
  assert.ok(k0.mesh && k1.mesh && k2.mesh);
  assert.ok(!(built({ type: 'kerb', r: 3, bevel: 0.06 }).parts[0].notes || []).some((n) => /bevel/.test(n)));
  assert.ok((built({ type: 'canopy_roof', span: 8, bevel: 0.05 }).parts[0].notes || []).some((n) => /bevel/.test(n)), 'canopy says what it does instead');
  assert.throws(() => built({ type: 'kerb', r: 3, bevel: 'round' }), /bevel/);
});

test('review 8+9: segments works or errors; zero-length and self-crossing paths, colour and glass names', () => {
  const t = (p) => built(p).parts[0].triangles;
  assert.ok(t({ type: 'canopy_roof', span: 12, segments: 64 }) > t({ type: 'canopy_roof', span: 12, segments: 8 }), 'canopy_roof segments');
  assert.ok(t({ type: 'curved_wall', r: 5, arc: 120, segments: 64 }) > t({ type: 'curved_wall', r: 5, arc: 120, segments: 8 }), 'curved_wall segments');
  assert.ok(t({ type: 'ramp_path', path: [[0, 0, 0], [4, 0.3, 4], [8, 0.6, 0]], segments: 64 }) > t({ type: 'ramp_path', path: [[0, 0, 0], [4, 0.3, 4], [8, 0.6, 0]], segments: 8 }), 'ramp_path segments');
  assert.ok(t({ type: 'stair_path', r: 6, arc: 90, h: 1.5, segments: 64 }) >= t({ type: 'stair_path', r: 6, arc: 90, h: 1.5, segments: 8 }), 'stair_path segments');
  for (const p of [{ type: 'curved_wall', segments: 12 }, { type: 'ramp_path', segments: 12 }, { type: 'stair_path', h: 1, segments: 12 }]) assert.throws(() => built(p), /segments/, p.type);
  assert.throws(() => built({ type: 'colonnade', path: [[0, 0, 0], [0, 0, 0]] }), /no length/);
  assert.throws(() => built({ type: 'kerb', path: [[1, 0, 1], [1, 0, 1]] }), /no length/);
  assert.throws(() => built({ type: 'railing', path: [[0, 0, 0], [4, 0, 4], [4, 0, 0], [0, 0, 4]], curve: 'linear' }), /crosses itself/);
  assert.throws(() => built({ type: 'kerb', r: 3, colour: '#f00' }), /did you mean "color"/);
  const g = built({ type: 'curved_wall', r: 3, arc: 120, glass: true });
  assert.ok([...g.mesh.groups.values()].every((x) => !/_glass_glass/.test(x.tex.name || '')), 'one _glass suffix');
  const w = built({ type: 'curved_wall', r: 3, arc: 120, h: 3.4 }).parts[0].body;
  assert.equal(w.h_m, 3.4);
  assert.equal(w.top_m, 3.52);
});

test('G1 project style: ring_plaza re-skins in clean_frontier and corporate_orbital and passes the style check; outside a project nothing changes', async () => {
  const t = helpText({ topic: '3d', section: 'architecture' });
  const lines = t.split('\n'), i = lines.findIndex((l) => l.startsWith('{"action":"create"'));
  const create = JSON.parse(lines.slice(i, i + 5).join('\n'));
  const e = engineAt('style');
  const plain = await e.run('model_create', { ...create, name: 'rp_plain', unwrap: false });
  const mats = {};
  for (const preset of ['clean_frontier', 'corporate_orbital']) {
    await e.run('project_create', { name: `p_${preset}`, style: preset });
    const c = await e.run('model_create', { ...create, name: `rp_${preset}`, project: `p_${preset}`, unwrap: false });
    mats[preset] = c.materials;
    assert.equal(c.triangles, plain.triangles, `${preset}: same shapes`);
    assert.notDeepEqual(c.materials, plain.materials, `${preset}: re-skinned`);
    assert.ok(c.materials.some((m) => /_glass$/.test(m)), 'glass stays its own material');
    const cr = await e.run('asset_critique', { name: `rp_${preset}` });
    assert.equal(cr.verdict, 'pass', JSON.stringify(cr.issues.filter((x) => x.severity !== 'info')));
    assert.ok(!cr.issues.some((x) => x.id === 'style' && x.severity !== 'info'), 'clean on the style check');
  }
  assert.notDeepEqual(mats.clean_frontier, mats.corporate_orbital, 'the two presets differ');
  // outside a project: the E2 colours (and an explicit colour wins inside one)
  assert.ok(plain.materials.includes('color__eeece6') && plain.materials.includes('color__2a9d98'));
  const own = await e.run('model_create', { name: 'own', style: 'smooth', class: 'structure', project: 'p_clean_frontier', unwrap: false, parts: [{ type: 'kerb', r: 3, color: '#123456' }] });
  assert.ok(own.materials.includes('color__123456'), 'an explicit colour wins over the role');
});

test('F1 architecture roles in a styled project: light undersides, accent only on the features that carry it', async () => {
  const e = engineAt('f1roles');
  const mk = async (name, project, parts) => e.run('model_create', { name, style: 'smooth', class: 'structure', ...(project ? { project } : {}), unwrap: false, parts });
  const ordinary = [
    { type: 'platform', name: 'deck', r: 8, under: 'ribs', depth: 2 },
    { type: 'colonnade', name: 'col', r: 5, arc: [0, 180], h: 3, base: 'round', at: [0, 0.6, 0] },
    { type: 'curved_wall', name: 'wall', r: 3, arc: 120, at: [12, 0, 0] },
    { type: 'ramp_path', name: 'ramp', path: [[0, 0, 12], [0, -1, 20]], kerbs: true },
    { type: 'stair_path', name: 'stair', path: [[-12, 0, 12], [-12, 2, 18]] },
  ];
  const canopy = [{ type: 'canopy_roof', name: 'roof', span: 10, h: 4, supports: 'masts' }];
  for (const [preset, accent, secondary, trim, under] of [['clean_frontier', 'e8742a', '3b4048', '6b727b', 'cac6ba'], ['corporate_orbital', 'd4a32c', 'c3cad3', '2f6fc0', 'd6d8d9'], ['industrial_utility', 'f2c018', '2a2c2f', '7c8187', 'a6aaad'], ['military_matte', 'c8321f', '959a85', '5f6457', '959a85']]) {
    await e.run('project_create', { name: `f1_${preset}`, style: preset });
    const a = await mk(`f1_ord_${preset}`, `f1_${preset}`, ordinary);
    assert.ok(!a.materials.includes(`color__${accent}`), `${preset}: ordinary edges, bases and kerbs do not take the accent`);
    assert.ok(a.materials.includes(`color__${trim}`), `${preset}: they take the trim`);
    const c = await mk(`f1_can_${preset}`, `f1_${preset}`, canopy);
    assert.ok(c.materials.includes(`color__${accent}`), `${preset}: the canopy edge roll keeps the accent`);
    assert.ok(c.materials.includes(`color__${under}`), `${preset}: the underside is the base, darkened slightly`);
    if (preset === 'clean_frontier' || preset === 'industrial_utility') assert.ok(!c.materials.includes(`color__${secondary}`), 'the underside is not the graphite secondary');
    // F1 review G: a dark base (military_matte #383c30) is not darkened into a black lid: its underside is the lighter secondary
    if (preset === 'military_matte') assert.ok(!c.materials.includes('color__31352a'), 'no darkened-base underside on a dark base');
    assert.ok(c.materials.includes(`color__${trim}`), `${preset}: mast feet take the trim`);
  }
  // a part that sets accent itself keeps it on its edges as before; edge_color and underside win over the defaults
  const own = await mk('f1_own', 'f1_clean_frontier', [{ type: 'platform', r: 6, accent: '#123456' }, { type: 'canopy_roof', span: 8, h: 4, at: [0, 0, 20], underside: '#abcdef', edge_color: '#fedcba' }]);
  assert.ok(own.materials.includes('color__123456') && !own.materials.includes('color__6b727b'), 'explicit accent: lip and keel as before, no default edge colour');
  assert.ok(own.materials.includes('color__abcdef') && own.materials.includes('color__fedcba'), 'explicit underside and edge_color win');
  // outside a styled project nothing changes: the E2 colours, edge = accent
  const plain = await mk('f1_plain', null, [...ordinary, ...canopy.map((p) => ({ ...p, at: [0, 0, -14] }))]);
  assert.ok(plain.materials.includes('color__2a9d98') && plain.materials.includes('color__d3dcd9') && !plain.materials.some((m) => /color__e8742a|color__cac6ba/.test(m)), 'plain colours');
  assert.throws(() => built({ type: 'platform', r: 6, edge_colour: '#f00' }), /did you mean "edge_color"/);
});

test('look: rib blades taper toward their lower edge; soffit:"beam" frames a flat underside', () => {
  const r = built({ type: 'platform', shape: 'ring', r: 10, inner: 5, under: 'ribs', depth: 2 });
  closedOutward(drawn(r), 'tapered ribs');
  const b = built({ type: 'platform', r: 8, under: 'pylons', depth: 3, soffit: 'beam' });
  closedOutward(drawn(b), 'soffit beam');
  assert.ok(b.parts[0].triangles > built({ type: 'platform', r: 8, under: 'pylons', depth: 3 }).parts[0].triangles, 'the beam adds geometry');
  assert.ok((built({ type: 'platform', r: 8, soffit: 'beam' }).parts[0].notes || []).some((n) => /keel has no flat underside/.test(n)), 'a keel says why there is no beam');
  assert.throws(() => built({ type: 'platform', r: 8, soffit: 'coffer' }), /soffit must be "plain" \| "beam"/);
});
