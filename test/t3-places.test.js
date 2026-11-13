// T3: places, vegetation, roofs, curved facades, kit pieces. Neutral made-up shapes only; geometry facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { placeParts } from '../src/place/build.js';
import { validatePlan } from '../src/place/plan.js';
import { railBays } from '../src/place/stamprail.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-t3-')) });
const ctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const build = (parts) => buildModel({ name: 't', style: 'smooth', class: 'structure', parts: Array.isArray(parts) ? parts : [parts], unwrap: false }, ctx());
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const closed = (mesh, what) => { const s = manifoldStats(mesh); assert.deepEqual([s.open, s.flipped], [0, 0], `${what}: closed and consistently wound ${JSON.stringify(s)}`); };
/** Every triangle of a built mesh, in metres. */
function tris(mesh) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const P = (i) => [g.pos[i * 3] / K, g.pos[i * 3 + 1] / K, g.pos[i * 3 + 2] / K];
    for (let i = 0; i < g.idx.length; i += 3) out.push([P(g.idx[i]), P(g.idx[i + 1]), P(g.idx[i + 2])]);
  }
  return out;
}
const nrm = (T) => { const a = T[1].map((v, i) => v - T[0][i]), b = T[2].map((v, i) => v - T[0][i]), n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1; return n.map((v) => v / l); };

test('t3 P9: a railing with a stamp gets posts, a handrail and the stamp in every bay (geometry, closed)', () => {
  const bp = { units: 'm', plan: { zones: [
    { id: 'deck', kind: 'level', pts: sq(0, 0, 6, 4), h: 1, reach: false },
    { id: 'rail', kind: 'railing', along: 'deck', edges: [0, 2], stamp: 'truss', material: 'metal', h: 1.1 },
  ] } };
  assert.equal(validatePlan(bp).ok, true);
  const r = placeParts(bp), mine = r.parts.filter((p) => p.id.startsWith('rail'));
  const bays = railBays([[0.1, 0.1], [5.9, 0.1], [5.9, 3.9]], 1.5, false).length;
  assert.equal(mine.filter((p) => p.type === 'fence').length, 1, 'posts + handrail');
  assert.equal(mine.filter((p) => /^rail_b\d+_/.test(p.id)).length, bays, `one stamp per bay (${bays})`);
  const b = build(mine);
  closed(b.mesh, 'stamp railing');
  const bb = b.mesh.bounds();
  assert.ok(Math.abs(bb.max[1] / K - 2.1) < 0.02 && bb.min[1] / K > 0.99, `stands on the deck, 1.1 m tall: ${bb.min[1] / K}..${bb.max[1] / K}`);
  // the stamp fills the bay between the foot gap and the handrail; a user stamp works the same way
  const own = { units: 'm', stamps: { lattice: { paths: [{ id: 'f', pts: sq(0, 0, 1, 1), holes: [sq(0.1, 0.1, 0.45, 0.9), sq(0.55, 0.1, 0.9, 0.9)] }] } }, plan: { zones: [{ id: 'fence', kind: 'railing', path: [[0, 0], [3, 0]], stamp: 'lattice', post_every: 1.5 }] } };
  const r2 = placeParts(own), plates = r2.parts.filter((p) => p.type === 'plate');
  assert.equal(plates.length, 2);
  assert.ok(plates.every((p) => p.holes?.length === 2), 'the drawing holes stay holes');
  assert.throws(() => placeParts({ units: 'm', plan: { zones: [{ id: 'x', kind: 'railing', path: [[0, 0], [3, 0]], stamp: 'nope' }] } }), /no stamp "nope"/);
});

test('t3 P11: square relief steps are true terraces: flat tops, risers on the inset outlines, no jag', () => {
  const pts = [[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6]];
  const b = build({ type: 'relief', points: pts, pattern: 'steps', pitch: 0.5, depth: 0.3, levels: 2, jitter: 0 });
  closed(b.mesh, 'steps');
  const T = tris(b.mesh);
  let sloped = 0;
  for (const t of T) {
    const n = nrm(t), ys = t.map((p) => p[1]);
    if (Math.abs(n[1]) > 0.99) assert.ok(Math.max(...ys) - Math.min(...ys) < 1e-6, 'every upward facet is level');
    else if (Math.abs(n[1]) > 0.05 && Math.abs(Math.abs(n[1]) - Math.SQRT1_2) > 0.05) sloped++;
  }
  assert.equal(sloped, 0, 'faces are level tops, vertical risers or 45 degree chamfers only');
  // the top step's outline is the outline pulled in by 2 x pitch: its x extent
  const top = Math.max(...T.flat().map((p) => p[1])), xs = T.flat().filter((p) => Math.abs(p[1] - top) < 1e-6).map((p) => p[0]);
  assert.ok(Math.abs(Math.min(...xs) - 1) < 0.02 && Math.abs(Math.max(...xs) - 5) < 0.02, `top step x ${Math.min(...xs)}..${Math.max(...xs)}`);
  assert.equal(b.parts[0].body.steps, 3);
});

test('t3 P12: a trunk or branch bent tightly does not fold faces', () => {
  for (const part of [
    { type: 'drawn_tree', trunk: [[0, 0], [1, 1], [0, 2]], h: 2, levels: 0, foliage: false, twist: 0, lobes: 0, moss: 0 },
    { type: 'drawn_tree', trunk: [[0, 0], [0, 1], [1, 1.2], [0, 1.6], [0, 3]], r: 0.25, levels: 0, foliage: false },
    { type: 'branching', paths: [[[0, 0, 0], [0, 1.5, 0], [1.2, 1.5, 0], [1.2, 0.4, 0]]], r: 0.15 },
    { type: 'drawn_tree', seed: 3 },
  ]) {
    const b = build(part);
    assert.equal(b.parts[0].body.folds, 0, `${part.type} ${JSON.stringify(part.trunk ?? part.paths ?? '')}: no folded quads`);
    closed(b.mesh, part.type);
  }
});

test('t3 P13: foliage leaf cards and petals: two-sided, plant materials, counted, deterministic', () => {
  const a = build({ type: 'foliage', points: [[0, 1, 0], [1, 1.5, 0]], cards: 20 });
  assert.equal(a.parts[0].body.cards, 40);
  closed(a.mesh, 'leaf cards');
  const p = build({ type: 'foliage', points: [[0, 1, 0]], cards: 8, card: 'petal', blobs: 0, role: 'blossom' });
  assert.equal(p.parts[0].body.blobs, 0);
  assert.ok(p.mesh.triangles >= 8 * 5 * 2 * 4, `5 petals a flower, two faces each: ${p.mesh.triangles}`);
  assert.ok([...p.mesh.groups.keys()].every((k) => /^gen:plant_blossom_/.test(k)), 'cards use the plant ramp material (wind sway, /leaves sheds from it)');
  const again = build({ type: 'foliage', points: [[0, 1, 0]], cards: 8, card: 'petal', blobs: 0, role: 'blossom' });
  assert.deepEqual(tris(again.mesh), tris(p.mesh), 'same input, same geometry');
  const tree = build({ type: 'drawn_tree', cards: 4, card: 'leaf', role: 'leaf' });
  assert.ok(tree.parts[0].body.cards > 0);
  assert.throws(() => build({ type: 'foliage', card: 'needle', cards: 2 }), /card/);
});

test('t3 P8: skyline blocks, crowd figures and hologram panels come from the plan', () => {
  const bp = { units: 'm', buildings: { tower: { tiers: [{ pts: sq(-4, -4, 4, 4), h: 30 }] } }, plan: { zones: [
    { id: 'plaza', kind: 'level', pts: sq(-10, -10, 10, 10), h: 0.2 },
    { id: 'far', kind: 'skyline', path: [[-60, -80], [60, -80]], seed: 2 },
    { id: 'far2', kind: 'skyline', pts: sq(-60, 60, 60, 100), buildings: ['tower'], spacing: 30 },
    { id: 'people', kind: 'crowd', pts: sq(-4, -4, 4, 4), count: 12 },
  ], points: [{ kind: 'holo', at: [5, 5], size: 1.5, yaw: 30, content: 'map' }] } };
  assert.equal(validatePlan(bp).ok, true, JSON.stringify(validatePlan(bp).problems));
  const r = placeParts(bp);
  assert.ok(r.counts.skyline >= 8, `skyline blocks ${r.counts.skyline}`);
  assert.equal(r.counts.crowd, 12);
  const far = r.parts.filter((p) => p.id?.startsWith('far_'));
  assert.ok(far.some((p) => p.type === 'bp_decal'), 'far facades painted on decals');
  const zOf = (L) => L.filter((p) => p.type === 'plate' && p.plane === 'xz').flatMap((p) => p.points.map((q) => q[1]));
  assert.ok(zOf(far).length && zOf(far).every((z) => z > -90 && z < -70), 'blocks stand on the skyline line');
  const t2 = r.parts.filter((p) => p.id?.startsWith('far2_'));
  assert.ok(zOf(t2).length && zOf(t2).every((z) => z > 55 && z < 105), 'templates moved to spots in the skyline area');
  const figs = r.parts.filter((p) => p.id?.startsWith('people_'));
  assert.equal(figs.length, 36, 'legs, body, head per figure');
  for (const f of figs.filter((p) => p.id.endsWith('_legs'))) assert.ok(Math.abs(f.at[1] - f.h / 2 - 0.2) < 1e-3, 'figures stand on the plaza level');
  const spots = figs.filter((p) => p.id.endsWith('_legs')).map((p) => [p.at[0], p.at[2]]);
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) assert.ok(Math.hypot(spots[i][0] - spots[j][0], spots[i][1] - spots[j][1]) >= 0.8 - 1e-6);
  const panel = r.parts.find((p) => p.id === 'holo_1_panel');
  assert.equal(panel.material.emissive.holo.content, 'map', 'the /holo runtime marker');
  const b = build([...figs, ...r.parts.filter((p) => p.id.startsWith('holo_1'))]);
  closed(b.mesh, 'crowd + holo');
  assert.deepEqual(placeParts(bp).parts, r.parts, 'deterministic');
  assert.throws(() => placeParts({ units: 'm', plan: { zones: [{ id: 's', kind: 'skyline', path: [[0, 0], [9, 0]], buildings: ['nope'] }] } }), /buildings must list ids/);
});

test('t3 P14: a plan-built place is a scene that art_asset dress takes', () => {
  E.run('model_blueprint', { name: 'sq_t3', blueprint: { units: 'm', plan: { zones: [
    { id: 'plaza', kind: 'level', pts: sq(-12, -12, 12, 12), h: 0, surface: 'paving' },
    { id: 'upper', kind: 'level', pts: sq(2, -10, 10, -2), h: 0.9, edge: 'kerb' },
    { id: 'steps', kind: 'stairs', path: [[0, -6], [2, -6]], w: 2, to: 'upper' },
    { id: 'path', kind: 'walk', path: [[-12, 4], [12, 4]], w: 2.4 },
  ] } }, sheet: false });
  E.run('model_build_place', { name: 'sq_t3' });
  assert.equal(modelDefs(E).get('sq_t3').scene?.intent, 'plaza');
  const d = E.run('asset_dress', { name: 'sq_t3' });
  assert.ok(Object.values(d.added).reduce((s, v) => s + v, 0) > 5, JSON.stringify(d.added));
  assert.equal(E.run('model_check', { name: 'sq_t3' }).pass, true);
  // a rebuild of the plan keeps the dress groups
  E.run('model_build_place', { name: 'sq_t3' });
  assert.ok(modelDefs(E).get('sq_t3').parts.some((p) => p.type === 'group' && p.name.startsWith('plaza_')));
});

import { normBuilding, buildingParts } from '../src/arch/building.js';
import { skeleton, liftFaces } from '../src/arch/skeleton.js';
import { footprintRoof, roofSpeeds } from '../src/arch/roofs.js';
import { chainOf } from '../src/arch/facade.js';
import { curveChain } from '../src/arch/curvechain.js';
const ELL = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
const a2 = (P) => P.reduce((s, p, i) => s + p[0] * P[(i + 1) % P.length][1] - P[(i + 1) % P.length][0] * p[1], 0) / 2;

test('t3 B4: the straight skeleton covers any footprint with planar faces at the pitch', () => {
  const shapes = { ell: ELL, u: [[0, 0], [12, 0], [12, 8], [9, 8], [9, 3], [3, 3], [3, 8], [0, 8]], hex: Array.from({ length: 6 }, (_, i) => [5 * Math.cos(i * Math.PI / 3), 5 * Math.sin(i * Math.PI / 3)]), tee: [[0, 0], [12, 0], [12, 4], [8, 4], [8, 10], [4, 10], [4, 4], [0, 4]] };
  for (const [name, P] of Object.entries(shapes)) {
    const s = skeleton(P, P.map(() => 1)), F = liftFaces(s.strips, (t) => t * 0.5);
    assert.equal(F.length, P.length, `${name}: one face per edge`);
    const area = F.reduce((sum, f) => sum + Math.abs(a2(f.pts.map((p) => [p[0], p[2]]))), 0);
    assert.ok(Math.abs(area - a2(P)) < 1e-6, `${name}: faces cover the footprint (${area} vs ${a2(P)})`);
    for (const f of F) {
      const a = P[f.e], b = P[(f.e + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      for (const p of f.pts) assert.ok(Math.abs(p[1] - 0.5 * ((p[0] - a[0]) * n[0] + (p[2] - a[1]) * n[1])) < 1e-6, `${name}: face ${f.e} is the plane of its edge`);
    }
  }
  // hexagon hip: the apex at tan(pitch) x the apothem
  const hexB = normBuilding('h', { tiers: [{ pts: shapes.hex, h: 3 }], roof: { kind: 'hip', pitch: 30, overhang: 0 } });
  const top = Math.max(...buildingParts(hexB, { units: 'm' }).parts.filter((p) => /_roof\d+$/.test(p.id)).flatMap((p) => p.points.map((q) => q[1])));
  assert.ok(Math.abs(top - (3 + Math.tan(Math.PI / 6) * 5 * Math.cos(Math.PI / 6))) < 1e-3, `hip apex ${top}`);
});

test('t3 B4: gable, hip and shell roofs on an L-shaped footprint build closed plates; gable ends get walls', () => {
  assert.deepEqual(roofSpeeds(ELL, 'gable'), [1, 0, 1, 1, 0, 1], 'the two wing ends are gables');
  assert.deepEqual(roofSpeeds(ELL, 'gable', [0]), [0, 1, 1, 1, 1, 1]);
  assert.throws(() => roofSpeeds(ELL, 'gable', [9]), /edge indices 0\.\.5/);
  const T = { pts: ELL, y1: 3.5, material: 'wall' };
  const g = footprintRoof('g', T, { kind: 'gable', pitch: 35, overhang: 0.4, t: 0.18, material: 'roof' }, { roof: '#888888', wall: '#cccccc' }, 0.3);
  assert.deepEqual([g.faces, g.gables], [4, 2]);
  const walls = g.parts.filter((p) => /gable/.test(p.id));
  for (const w of walls) assert.ok(w.points.every((q) => q[1] >= 3.5 - 1e-6) && Math.max(...w.points.map((q) => q[1])) > 4.8, 'a gable wall stands on the eaves up to the ridge');
  const h = footprintRoof('h', T, { kind: 'hip', pitch: 30, overhang: 0.4, t: 0.18, material: 'roof' }, { roof: '#888888' }, 0.3);
  assert.deepEqual([h.faces, h.gables], [6, 0]);
  const sh = footprintRoof('s', T, { kind: 'shell', segments: 6, overhang: 0.3, t: 0.12, material: 'roof' }, { roof: '#888888', wall: '#cccccc' }, 0.3);
  assert.ok(sh.faces >= 4 * 5, `shell bands ${sh.faces}`);
  for (const r of [g, h, sh]) closed(build(r.parts).mesh, 'roof plates');
  // a rectangle keeps the box roof (same ids as before)
  const R = buildingParts(normBuilding('r', { tiers: [{ pts: sq(0, 0, 8, 4), h: 3 }], roof: { kind: 'gable' } }), { units: 'm' }).parts.map((p) => p.id);
  assert.ok(R.includes('r_t0_roof_a') && R.includes('r_t0_gable_a'));
});

test('t3 B5: an arc in the footprint is one curved facade segment; its parts bend onto the true circle', () => {
  const pts = [[0, 0], [10, 0], { c: [10, 6], r: 6, a0: -90, a1: 90, n: 6 }, [0, 12]];
  const B = normBuilding('c', { tiers: [{ pts, h: 3.5 }], facades: { front: { edges: [1, 6], segments: 30, paths: [{ id: 'win', op: 'cut', pts: [[0.6, 0.9], [1.8, 0.9], [1.8, 2.6], [0.6, 2.6]], depth: [-0.5, 0.1], repeat: { n: 8, step: [2.2, 0] } }] } } });
  const ch = curveChain(chainOf(B.tiers[0].pts, { edges: [1, 6] }));
  assert.equal(ch.segs.length, 1, 'six chords become one arc');
  assert.ok(Math.abs(ch.segs[0].s1 - ch.segs[0].s0 - Math.PI * 6) < 1e-6, 'u runs along the arc length');
  const r = buildingParts(B, { units: 'm' }), wall = r.parts.find((p) => p.id === 'c_front_wall0');
  assert.ok(wall.arc_wrap && wall.holes.length === 8, 'one wall with the 8 windows, bent');
  const m = build([wall]).mesh;
  closed(m, 'curved wall');
  // every vertex on the outer face lies on the circle (the chords were up to r(1 - cos 15 deg) = 0.2 m inside it)
  const radii = tris(m).flat().map((p) => Math.hypot(p[0] - 10, p[2] - 6));
  assert.ok(Math.max(...radii) < 6 + 1e-3 && Math.max(...radii) > 6 - 1e-3, `outer radius ${Math.max(...radii)}`);
  const outer = tris(m).flat().filter((p) => Math.abs(Math.hypot(p[0] - 10, p[2] - 6) - 6) < 1e-3);
  assert.ok(new Set(outer.map((p) => Math.round(Math.atan2(p[2] - 6, p[0] - 10) * 1e4))).size > 30, 'the outer face lies on the circle at 30+ angles, not only at the 7 footprint corners');
  // curve:false keeps the straight panels
  const flat = buildingParts(normBuilding('c', { tiers: [{ pts, h: 3.5 }], curve: false }), { units: 'm' });
  assert.ok(!flat.parts.some((p) => p.arc_wrap));
});

import { normRoom, shareOpenings, roomParts } from '../src/arch/room.js';
import { offsetEdges } from '../src/arch/joinslab.js';
test('t3 T1 gap: joined rooms\' floor and ceiling slabs meet edge to edge (no overlap)', () => {
  const A = normRoom('a', { pts: sq(0, 0, 4, 3) }), C = normRoom('c', { pts: sq(4, 0, 7, 3) });
  shareOpenings([A, C]);
  const slab = (r, k) => r.parts.find((p) => p.id.endsWith(`_${k}`)).points;
  const ra = roomParts(A, {}), rc = roomParts(C, {});
  for (const k of ['floor', 'ceiling']) {
    const xa = slab(ra, k).map((p) => p[0]), xc = slab(rc, k).map((p) => p[0]);
    assert.ok(Math.abs(Math.max(...xa) - Math.min(...xc)) < 1e-6, `${k}: a ends at ${Math.max(...xa)}, c starts at ${Math.min(...xc)}`);
    assert.ok(Math.min(...xa) < -0.1 && Math.max(...xc) > 7.1, `${k}: the outer edges still carry the walls`);
  }
  // per-edge offsets: a square pushed out on three edges and pulled in on one
  const P = offsetEdges(sq(0, 0, 2, 2), [0.1, 0.1, -0.1, 0.1]);
  assert.deepEqual(P.map((p) => p.map((v) => Math.round(v * 1000) / 1000)), [[-0.1, -0.1], [2.1, -0.1], [2.1, 1.9], [-0.1, 1.9]]);
});

import { kitParts, KIT_KINDS } from '../src/arch/kit.js';
import { archMats } from '../src/arch/building.js';
test('t3 B8: kit pieces build closed, bevelled, sized by their options, with flat and smooth surfaces', () => {
  const mats = archMats({});
  const kinds = KIT_KINDS.filter((k) => k !== 'model' && k !== 'holo' && k !== 'form'); // FM1: form places authored form masses, like model
  const modes = new Set();
  for (const kind of kinds) {
    const r = kitParts([{ kind, at: [0, 0] }], { mats });
    assert.ok(r.parts.some((p) => p.chamfer !== undefined || p.bevel !== undefined), `${kind}: bevelled edges`);
    for (const p of r.parts) if (p.normals) modes.add(p.normals);
    const b = build(r.parts);
    const s = manifoldStats(b.mesh);
    assert.equal(s.flipped, 0, `${kind}: consistently wound`);
    assert.equal(s.open, 0, `${kind}: closed`);
  }
  assert.ok(modes.has('flat') && modes.has('smooth'), 'mixed shading across the kit');
  // sizes follow the options (metres)
  const size = (item) => { const bb = build(kitParts([{ at: [0, 0], ...item }], { mats }).parts).mesh.bounds(); return [0, 1, 2].map((i) => (bb.max[i] - bb.min[i]) / K); };
  const desk = size({ kind: 'desk', w: 1.8, d: 0.8, h: 0.72 });
  assert.ok(Math.abs(desk[0] - 1.8) < 0.01 && Math.abs(desk[1] - 0.72) < 0.02 && Math.abs(desk[2] - 0.8) < 0.03, `desk ${desk}`);
  const tank = size({ kind: 'tank', size: 3 });
  assert.ok(Math.abs(tank[0] - 3.04) < 0.05 && tank[1] > 3.5, `tank ${tank}`);
  // style variants are real alternatives
  const n = (item) => kitParts([{ at: [0, 0], ...item }], { mats }).parts.length;
  assert.ok(n({ kind: 'bench', style: 'slats' }) > n({ kind: 'bench' }));
  assert.ok(kitParts([{ kind: 'bench', at: [0, 0], style: 'tube' }], { mats }).parts.some((p) => p.type === 'tube'));
  assert.ok(n({ kind: 'locker', w: 0.9 }) > n({ kind: 'locker' }), 'a wide locker gets two doors');
});
