// P1 place tools: the plan view of a blueprint (validation, sheet), build_place, compare views:["plan"], and the
// place parts (terrace, fence, relief, marking, branching, foliage, drawn_tree, rock_stack, tufts). Neutral made-up
// shapes only; geometry facts (closed, outward, bounds, counts, determinism).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { validatePlan, planSheet, normPlan } from '../src/place/plan.js';
import { placeParts } from '../src/place/build.js';
import { fillPlacements } from '../src/place/ops.js';
import { helpText } from '../src/docs.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-place-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models'); } });
const build = (part) => buildModel({ name: 't', style: 'smooth', class: 'structure', parts: [part], unwrap: false }, ctx());
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const PLAN = {
  zones: [
    { id: 'base', kind: 'level', pts: sq(-10, -8, 10, 8), h: 0 },
    { id: 'upper', kind: 'level', pts: sq(2, -6, 9, 2), h: 1.2, edge: 'kerb' },
    { id: 'steps', kind: 'stairs', path: [[0, -2], [2, -2]], w: 2, to: 'upper' },
    { id: 'rail', kind: 'railing', along: 'upper', edges: [1, 3], style: 'slats' },
    { id: 'bed', kind: 'planter', pts: sq(-8, 4, -3, 6), h: 0.5 },
    { id: 'sand', kind: 'relief', pts: sq(-3, -6, 1, -3), pattern: 'ridges', pitch: 0.5 },
    { id: 'hut', kind: 'building', pts: sq(-1.5, 3, 1.5, 6), h: 3 },
    { id: 'wall_n', kind: 'wall', path: [[-10, 8.3], [10, 8.3]], h: 1.4, w: 0.3 },
  ],
  points: [{ kind: 'tree', at: [-5.5, 5], size: 4 }, { kind: 'rock', at: [-1, -1], count: 2 }],
};
const bp = (plan = PLAN, extra = {}) => ({ units: 'm', plan, ...extra });
const closed = (mesh, what) => { const s = manifoldStats(mesh); assert.deepEqual([s.open, s.flipped], [0, 0], `${what}: closed and consistently wound ${JSON.stringify(s)}`); };

test('plan validation: a good plan passes; each wrong drawing is a problem that names the zone and the fix', () => {
  const ok = validatePlan(bp());
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.deepEqual(ok.levels.map((l) => l.id), ['base', 'upper']);
  const bad = (zones, re) => { const r = validatePlan(bp({ zones: [...PLAN.zones.filter((z) => !zones.some((q) => q.id === z.id)), ...zones.filter((z) => z.kind)] })); assert.equal(r.ok, false); assert.ok(r.problems.some((p) => re.test(p)), `${re}: ${JSON.stringify(r.problems)}`); };
  bad([{ id: 'steps', kind: 'stairs', path: [[1.2, -2], [2, -2]], w: 2, to: 'upper' }], /stairs "steps".*needs at least .* of run/);
  bad([{ id: 'steps' }], /level "upper".*cannot be reached/);
  bad([{ id: 'other', kind: 'level', pts: sq(8, 0, 12, 4), h: 0.5 }], /overlap partly/);
  bad([{ id: 'pool', kind: 'water', pts: sq(-2, 4, 0, 5) }], /water "pool" and building "hut" overlap|building "hut" and water "pool" overlap/);
  bad([{ id: 'r', kind: 'ramp', path: [[-9, 0], [-9, 1]], w: 1.5, h: [0, 0.5] }], /1:6/);
  const pt = validatePlan(bp({ ...PLAN, points: [{ kind: 'rock', at: [0, 4] }] }));
  assert.ok(pt.problems.some((p) => /inside building "hut"/.test(p)));
  assert.throws(() => normPlan({ zones: [{ id: 'x', kind: 'lake', pts: sq(0, 0, 1, 1) }] }), /kind must be one of/);
  // elevations need a straight wall
  const ev = validatePlan(bp(PLAN, { elevations: { nope: { paths: [] } } }));
  assert.ok(ev.problems.some((p) => /no wall zone/.test(p)));
});

test('plan sheet: a top-down image of the plan, deterministic', () => {
  const a = planSheet(bp(), { width: 400 }), b = planSheet(bp(), { width: 400 });
  assert.equal(a.width, 400);
  assert.ok(a.height > 300 && a.height < 400, `${a.height}`);
  assert.deepEqual(Buffer.from(a.data), Buffer.from(b.data));
});

test('terrace, fence, relief, marking: closed solids with the drawn sizes', () => {
  const t = build({ type: 'terrace', points: sq(0, 0, 4, 3), h: 0.8, edge: 'kerb', openings: [[2, 0, 1]] });
  closed(t.mesh, 'terrace kerb');
  const b = t.mesh.bounds();
  assert.ok(Math.abs((b.max[0] - b.min[0]) / 32 - 4) < 1e-6 && Math.abs(b.max[1] / 32 - 0.92) < 1e-6, 'terrace 4 m wide, kerb 0.12 m over 0.8 m');
  closed(build({ type: 'terrace', points: sq(0, 0, 4, 3), edge: 'clad' }).mesh, 'terrace clad');
  for (const style of ['rails', 'slats', 'panel']) closed(build({ type: 'fence', path: [[0, 0, 0], [3, 0.5, 0], [3, 0.5, 2]], style }).mesh, `fence ${style}`);
  for (const pattern of ['ridges', 'rings', 'tiles', 'panels', 'steps']) {
    const r = build({ type: 'relief', points: [[0, 0], [5, 0], [5, 3], [2, 4], [0, 3]], pattern, inlays: [[[1, 1], [2, 1], [2, 2]]] });
    closed(r.mesh, `relief ${pattern}`);
  }
  closed(build({ type: 'relief', points: sq(0, 0, 3, 3), pattern: 'follow', guide: [[0, 0], [3, 3]] }).mesh, 'relief follow');
  for (const p of [{ path: [[0, 0], [3, 0], [3, 2]], dash: [0.4, 0.2] }, { r: 2, w: 0.2 }, { r: 2, w: 0.2, arc: [0, 90] }, { text: 'A7' }, { points: sq(0, 0, 2, 1), holes: [sq(0.5, 0.3, 1, 0.6)] }]) closed(build({ type: 'marking', ...p }).mesh, `marking ${JSON.stringify(p)}`);
  // ridges: the surface rises by depth over the base thickness
  const rr = build({ type: 'relief', points: sq(0, 0, 4, 4), depth: 0.1, jitter: 0, thickness: 0.02 }).mesh.bounds();
  assert.ok(Math.abs(rr.max[1] / 32 - 0.12) < 1e-3, `${rr.max[1] / 32}`);
});

test('vegetation: closed shells, wind weights in uv v, deterministic by seed', () => {
  for (const part of [{ type: 'drawn_tree' }, { type: 'drawn_tree', trunk: [[0, 0], [0.4, 2], [0, 3.5]], limbs: [[[0, 3, 0], [1.2, 3.8, 0.4]]], moss: 0.6 }, { type: 'branching', levels: 2 }, { type: 'branching', paths: [[[0, 0, 0], [0, 2, 0]], [[0, 1, 0], [1, 2, 0]]], section: 'square' }, { type: 'foliage', points: [[0, 1, 0]] }, { type: 'rock_stack', count: 3 }, { type: 'tufts', r: 0.8 }]) {
    const r = build(part);
    closed(r.mesh, JSON.stringify(part));
    if (part.type !== 'rock_stack' && !(part.type === 'branching')) for (const g of r.mesh.groups.values()) for (let i = 1; i < g.uv.length; i += 2) assert.ok(g.uv[i] >= 0 && g.uv[i] <= 1, 'sway weight 0..1');
  }
  const a = build({ type: 'drawn_tree', seed: 4 }).mesh, b = build({ type: 'drawn_tree', seed: 4 }).mesh, c = build({ type: 'drawn_tree', seed: 5 }).mesh;
  assert.equal(a.triangles, b.triangles);
  assert.deepEqual(a.bounds(), b.bounds());
  assert.notDeepEqual(a.bounds(), c.bounds(), 'another seed, another tree');
  const t = build({ type: 'drawn_tree', h: 6 }).mesh.bounds();
  assert.ok(t.max[1] / 32 > 5 && t.max[1] / 32 < 9, `tree height ${t.max[1] / 32}`);
  const st = build({ type: 'rock_stack', count: 3, size: 1 }).mesh.bounds(), one = build({ type: 'rock_stack', size: 1 }).mesh.bounds();
  assert.ok(st.max[1] > one.max[1] * 1.8, 'three rocks stand on each other');
});

test('placeParts: zones -> parts at the plan heights; stairs between the levels; trees on planter soil', () => {
  const { parts, counts } = placeParts(bp());
  const by = (id) => parts.find((p) => p.id === id);
  assert.equal(by('upper').type, 'terrace');
  assert.equal(by('upper').at[1] + by('upper').h, 1.2);
  assert.deepEqual(by('upper').openings[0].slice(0, 2), [2, -2], 'the kerb opens where the stairs arrive');
  assert.equal(by('steps').type, 'stair_path');
  assert.deepEqual([by('steps').path[0][1], by('steps').path[1][1]], [0, 1.2]);
  assert.equal(by('rail').type, 'fence');
  assert.equal(by('rail').at[1], 1.2);
  assert.equal(by('hut').t, 3);
  assert.ok(Math.abs(by('tree_1').at[1] - 0.43) < 1e-6, 'a tree in a bed stands on its soil');
  assert.equal(counts.level, 2);
  // an elevation turns a straight wall into plates with openings
  const ev = placeParts(bp(PLAN, { elevations: { wall_n: { paths: [{ id: 'face', pts: [[0, 0], [20, 0], [20, 1.4], [0, 1.4]] }, { id: 'door', op: 'cut', pts: [[9, -0.1], [11, -0.1], [11, 1.2], [9, 1.2]] }, { id: 'win', op: 'cut', pts: [[2, 0.5], [3, 0.5], [3, 1], [2, 1]] }] } } }));
  const face = ev.parts.find((p) => p.id === 'wall_n_face');
  assert.equal(face.type, 'plate');
  assert.equal(face.holes.length, 1, 'the window is a hole');
  assert.equal(ev.parts.find((p) => p.id === 'wall_n_face_door').boolean, 'subtract', 'the door reaches the rim: a cutter');
  closed(build(face).mesh, 'elevation plate');
});

test('fill placements: along a path at the spacing, facing across it; over an area on a grid', () => {
  const P = normPlan({ zones: [{ id: 'lv', kind: 'level', pts: sq(-5, -5, 5, 5), h: 0.5 }, { id: 'f', kind: 'fill', path: [[-4, 0], [4, 0]], piece: 'bench', spacing: 2, offset: 1 }, { id: 'g', kind: 'fill', pts: sq(-2, -2, 2, 2), model: 'x', spacing: 1 }] });
  const a = fillPlacements(P, P.byId.get('f'), 0.5);
  assert.equal(a.length, 5);
  assert.deepEqual(a.map((q) => q.at[1]), [1, 1, 1, 1, 1], 'offset 1 m to the left (+z of a path along +x)');
  assert.ok(a.every((q) => q.dir[1] < 0 && q.y === 0.5), 'facing back across the path, on the level');
  const g = fillPlacements(P, P.byId.get('g'), 0.5);
  assert.ok(g.length >= 9 && g.length <= 16, `${g.length}`);
});

test('blueprint + build_place + compare views:["plan"]: built to the plan, rebuild keeps hand-made parts', () => {
  E.run('model_create', { name: 'stool', style: 'smooth', class: 'prop', parts: [{ type: 'box', w: 0.4, h: 0.45, d: 0.4 }] });
  const r = E.run('model_blueprint', { name: 'court', blueprint: bp({ ...PLAN, zones: [...PLAN.zones, { id: 'seats', kind: 'fill', path: [[-9, -1], [-5, -1]], model: 'stool', spacing: 2 }] }), sheet: false });
  assert.equal(r.stored, true, JSON.stringify(r.problems));
  const b = E.run('model_build_place', { name: 'court' });
  assert.ok(b.triangles > 1000 && b.parts >= 10, JSON.stringify(b).slice(0, 300));
  assert.equal(modelDefs(E).get('court').parts.filter((p) => p.type === 'model' && p.model === 'stool').length, 3, 'the fill placed 3 stools 2 m apart');
  const c = E.run('model_compare', { name: 'court', views: ['plan'] });
  assert.equal(c.against, 'plan');
  assert.ok(c.views[0].score >= 0.9, JSON.stringify(c.views[0]).slice(0, 400));
  E.run('model_update', { name: 'court', add: [{ type: 'box', id: 'mine', w: 0.5, h: 0.5, d: 0.5, at: [9, 0.25, 7] }] });
  const b2 = E.run('model_build_place', { name: 'court' });
  assert.equal(b2.parts, b.parts, 'a rebuild replaces its own parts');
  const ids = modelDefs(E).get('court').parts.map((p) => p.id);
  assert.ok(ids.includes('mine') && ids.filter((i) => i === 'pl:upper').length === 1, 'hand-made parts stay, built ones are not doubled');
  const bad = E.run('model_blueprint', { name: 'court2', blueprint: bp({ zones: [{ id: 'up', kind: 'level', pts: sq(0, 0, 3, 3), h: 2 }] }) });
  assert.equal(bad.stored, false);
});

test('help: the place section documents the plan and the parts', () => {
  const t = helpText({ topic: '3d', section: 'place' });
  for (const w of ['build_place', 'elevations', 'drawn_tree', 'relief', 'compare {name, views:["plan"]}']) assert.ok(t.includes(w), w);
});
