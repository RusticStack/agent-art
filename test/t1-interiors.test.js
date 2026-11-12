// T1: interiors and places (rooms inside hulls, compare against drawings, lighting, elevations, place gaps).
// Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { normHullRoom, hullRoomParts, spanAt, hullsOf } from '../src/arch/inhull.js';
import { pushOut } from '../src/arch/liner.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-t1-')) });
const ctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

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
/** Distances along a ray to every triangle it crosses. */
function hits(T, o, d) {
  const out = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const [a, b, c] of T) {
    const e1 = sub(b, a), e2 = sub(c, a), p = cr(d, e2), det = dt(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(o, a), u = dt(s, p) / det; if (u < 0 || u > 1) continue;
    const q = cr(s, e1), v = dt(d, q) / det; if (v < 0 || u + v > 1) continue;
    const t = dt(e2, q) / det; if (t > 1e-6) out.push(t);
  }
  return out.sort((x, y) => x - y);
}

const HULL_BP = (rooms) => ({ units: 'm', views: {
  top: { paths: [{ id: 'hull', pts: [[-4, -1.5], [4, -1.2], [4, 1.2], [-4, 1.5]], depth: [0, 3] }] },
  side: { paths: [{ id: 'hull', pts: [[-4, 0], [4, 0], [4, 2.6], [-4, 3]], depth: [-1.5, 1.5] }] } }, rooms });

test('t1 B2: a room inside a hull follows its inner offset; openings cut the lining and the hull skin', () => {
  const bp = HULL_BP({ cabin: { inside_of: 'hull', z: [-3.6, 3], floor: 0.5, openings: [{ side: 'left', z: 0, w: 1, h: 1.8 }, { side: 'right', z: 1, sill: 1, w: 1.2, h: 0.6 }, { side: 'top', z: -1.5 }, { side: 'back' }] } });
  // the inner outline is wall_t inside the skin at every station
  const Rm = normHullRoom('cabin', bp.rooms.cabin, bp, { id: 'hull', mode: 'faceted' });
  for (const z of [Rm.za, 0, Rm.zb]) {
    const out = spanAt(Rm.ring(z).P, 1.4), inn = spanAt(Rm.inner(z), 1.4);
    assert.ok(Math.abs(out[1] - inn[1] - Rm.wall_t) < 0.02 && Math.abs(inn[0] - out[0] - Rm.wall_t) < 0.02, `wall ${Rm.wall_t} at z ${z}: ${out} vs ${inn}`);
  }
  assert.throws(() => normHullRoom('x', { inside_of: 'nope' }, bp), /inside_of "nope"/);
  assert.throws(() => normHullRoom('x', { inside_of: 'hull', openings: [{ side: 'up' }] }, bp), /side: left\|right\|top\|front\|back/);
  const r = hullRoomParts(Rm, bp, { hulls: new Map([['hull', { id: 'hull', mode: 'faceted' }]]) });
  assert.ok(r.parts.some((p) => p.id === 'cabin_cavity' && p.target === 'hull' && p.keep_target), 'the hull is hollowed');
  assert.equal(r.parts.filter((p) => p.boolean && p.target === 'hull').length, 1 + 3 + 1, 'cavity + left, right, top through the skin + the back end door');
  assert.ok(hullRoomParts(Rm, bp).notes.some((n) => /no build_hull part builds "hull"/.test(n)), 'no hull part: the note says how to add it');
  // the whole path: blueprint -> build_hull part -> build_place, then rays through the built mesh
  E.run('model_blueprint', { name: 'craft', blueprint: bp, sheet: false });
  E.run('model_update', { name: 'craft', parts: [{ type: 'build_hull', id: 'hull', path: 'hull' }] });
  assert.deepEqual([...hullsOf(modelDefs(E).get('craft').parts).keys()], ['hull']);
  const b = E.run('model_build_place', { name: 'craft' });
  assert.ok(b.built['room cabin'].cutters >= 7, JSON.stringify(b.built));
  const T = tris(buildModel(modelDefs(E).get('craft'), ctx()).mesh);
  // through the left door: from outside straight across the room to the far lining (nothing at the near skin)
  const door = hits(T, [4, 1.4, 0], [-1, 0, 0]);
  assert.ok(door[0] > 4 + 1.1, `first hit past the room's middle, got ${door[0]}`);
  // a solid stretch of wall from inside the room: lining (2 faces), the hollowed hull's inner and outer face
  const wall = hits(T, [0, 1.4, -2.4], [1, 0, 0]);
  assert.ok(wall.length >= 4 && wall[0] > 1.1 && wall[0] < 1.4, `lining then hull skin, got ${wall.map((v) => v.toFixed(2))}`);
  // a window has glass in it; a roof hatch is open to the sky
  assert.ok(hits(T, [0, 1.8, -1.5], [0, 1, 0]).length === 0, 'the hatch is open');
});

test('t1 B2: liner pushOut keeps the point count and offsets both windings', () => {
  const P = sq(0, 0, 2, 1), Q = pushOut(P, 0.1), R = pushOut([...P].reverse(), 0.1);
  assert.equal(Q.length, 4);
  assert.ok(Q.some((p) => p[0] < -0.05) && R.some((p) => p[0] < -0.05), 'pushed out on both windings');
});

test('t1 B1: compare a built room and building against their drawing: plan and every wall; a moved door shows where', () => {
  const bp = { units: 'm', rooms: { box: { pts: sq(0, 0, 4, 3), h: 2.6, openings: [{ edge: 0, at: 1, w: 0.9 }, { edge: 1, at: 1.5, w: 1.2, sill: 0.9, h: 1.0 }], panels: true } },
    buildings: { blk: { at: [12, 0], tiers: [{ pts: sq(0, 0, 8, 6), storeys: 2 }], facades: [{ id: 'south', edges: [0, 0], per_storey: true, paths: [{ id: 'win', pts: rect(1, 1, 2.2, 2.4), op: 'cut', depth: [-0.4, 0.1], repeat: { n: 4, step: [1.8, 0] } }] }], roof: { kind: 'flat' } } } };
  E.run('model_blueprint', { name: 'cmp', blueprint: bp, sheet: false });
  E.run('model_build_place', { name: 'cmp' });
  const r = E.run('model_compare', { name: 'cmp', views: ['rooms', 'buildings'] });
  assert.ok(r.score > 0.9, `score ${r.score}: ${JSON.stringify(r.results)}`);
  const room = r.results.find((x) => x.room === 'box'), blk = r.results.find((x) => x.building === 'blk');
  assert.ok(room.plan_iou > 0.9 && room.walls === 4 && blk.plan_iou > 0.9 && blk.walls >= 4, JSON.stringify(r.results));
  assert.ok(fs.existsSync(r.overlay));
  // the drawing changes (door moved to 3 m) and the model is not rebuilt: wall 0 drops, the regions say where
  const moved = structuredClone(bp); moved.rooms.box.openings[0].at = 3;
  E.run('model_blueprint', { name: 'cmp', blueprint: moved, sheet: false });
  const r2 = E.run('model_compare', { name: 'cmp', views: ['rooms'] });
  const w = r2.results[0].worst[0];
  assert.ok(w.iou < 0.9 && /wall/.test(w.view), JSON.stringify(w));
  assert.ok(w.regions.some((g) => g.u[0] < 1.2 && g.u[1] > 0.8) && w.regions.some((g) => g.u[0] < 3.2 && g.u[1] > 2.8), 'both the old and the new door place are named');
  assert.throws(() => E.run('model_compare', { name: 'craft0', views: ['rooms'] }), /./);
});
test('t1 P10: plan compare also checks footprint positions, zone coverage, plan points and sight lines', () => {
  const plan = { zones: [{ id: 'ground', kind: 'level', pts: sq(-10, -10, 10, 10), h: 0 }, { id: 'shed', kind: 'building', pts: sq(2, 2, 6, 5), h: 3 },
    { id: 'screen', kind: 'wall', path: [[-6, -3], [-6, 3]], h: 2.5, w: 0.3 }], points: [{ kind: 'rock', at: [-3, 6], size: 1 }],
    landmarks: [{ id: 'gate', at: [-9, 0] }, { id: 'yard', at: [-2, 0] }, { id: 'post', at: [0, -8] }], sights: [{ from: 'gate', to: 'yard' }, { from: 'yard', to: 'post' }] };
  E.run('model_blueprint', { name: 'yard', blueprint: { units: 'm', plan }, sheet: false });
  E.run('model_build_place', { name: 'yard' });
  const c = E.run('model_compare', { name: 'yard', views: ['plan'] });
  const shed = c.footprints.find((f) => f.id === 'shed');
  assert.ok(Math.hypot(...shed.offset_m) < 0.3 && Math.abs(shed.size_diff_m[0]) < 0.6, JSON.stringify(shed));
  assert.ok(c.coverage.find((z) => z.id === 'ground').covered > 0.9 && c.coverage.find((z) => z.id === 'screen').covered > 0.7, JSON.stringify(c.coverage));
  assert.deepEqual(c.points, { total: 1, missing: [] });
  assert.equal(c.sights[0].clear, false); assert.ok(Math.abs(c.sights[0].blocked_at[0] + 6) < 0.3, JSON.stringify(c.sights[0]));
  assert.equal(c.sights[1].clear, true);
  // the drawing moves the shed 2 m along x and adds a rock that was never built: both show
  const moved = structuredClone(plan); moved.zones[1].pts = sq(4, 2, 8, 5); moved.points.push({ kind: 'rock', at: [8, -8] });
  E.run('model_blueprint', { name: 'yard', blueprint: { units: 'm', plan: moved }, sheet: false });
  const c2 = E.run('model_compare', { name: 'yard', views: ['plan'] });
  const s2 = c2.footprints.find((f) => f.id === 'shed');
  assert.ok(s2.offset_m[0] < -0.8 && Math.abs(s2.offset_m[1]) < 0.3, JSON.stringify(s2)); // the built shed lies to -x of the drawn one
  assert.equal(c2.points.missing.length, 1);
});

test('t1 B9: interior light: strip area lights, room bounce fill, coloured haze fill, door shafts, interior marker for the runtime', async () => {
  const { normRoom, roomParts } = await import('../src/arch/room.js');
  const Rm = normRoom('lab', { pts: sq(0, 0, 5, 4), h: 2.6, floor: { material: '#806040' }, openings: [{ edge: 0, at: 1, w: 0.9, shaft: true }, { edge: 1, at: 2, sill: 0.9, h: 1 }],
    lights: [{ kind: 'strip', path: [[0.5, 2], [4.5, 2]], as: 'area', color: '#80c0ff', intensity: 2 }, { kind: 'panel', at: [2.5, 1], color: '#ffd090' }],
    atmosphere: { bounce: 'room', haze: { fill: true, color: '#405080', density: 0.08 }, shafts: { color: '#ffe0b0' } } });
  const { shareOpenings } = await import('../src/arch/room.js'); shareOpenings([Rm]);
  const r = roomParts(Rm, {});
  const strip = r.parts.find((p) => p.id === 'lab_light0_0');
  assert.ok(strip && strip.kind === 'area' && strip.size[0] === 4 && strip.color === '#80c0ff', JSON.stringify(strip));
  const fill = r.parts.find((p) => p.id === 'lab_bounce_fill');
  assert.ok(fill.kind === 'area' && fill.dir[1] === 1 && fill.intensity > 0 && fill.size[0] === 5, JSON.stringify(fill));
  assert.ok(r.parts.some((p) => p.id === 'lab_haze_fill' && p.color === '#405080' && p.type === 'fog_card'));
  assert.equal(r.parts.filter((p) => p.type === 'god_ray').length, 2, 'the window (shafts:{..}) and the door (shaft:true)');
  assert.ok(!r.parts.some((p) => /_light\d+_bounce$/.test(p.id) ), 'bounce:"room" replaces the per-light bounce');
  const mk = r.parts.find((p) => p.type === 'marker');
  assert.equal(mk.kind, 'interior'); assert.equal(mk.data.haze.color, '#405080'); assert.ok(mk.data.bounce.intensity === fill.intensity && mk.data.box.length === 6);
  const { buildModel } = await import('../src/model3d.js');
  const b = buildModel({ name: 'lab', style: 'smooth', class: 'structure', parts: r.parts, unwrap: false }, ctx());
  assert.ok(b.lights.some((L) => L.kind === 'area' && L.size && Math.abs(L.size[0] / L.size[1] - 4 / 0.08) < 1), 'the strip exports as one long area light');
  assert.ok((b.markers ?? []).some((m) => m.kind === 'interior'), 'the interior marker reaches the export');
});

test('t1 B3 B6 B7: elevations on both faces, moving groups (door leaves, facade shutters), touching rooms joined', async () => {
  const { normRoom, shareOpenings, roomParts } = await import('../src/arch/room.js');
  const { normBuilding, buildingParts } = await import('../src/arch/building.js');
  const { buildModel } = await import('../src/model3d.js');
  // B3: a facade plate with both:true is built on the outer face and, reflected through the wall, on the inner face
  const B = normBuilding('blk', { tiers: [{ pts: sq(0, 0, 6, 4), storeys: 1 }], wall_t: 0.3, facades: [{ id: 'f', edges: [0, 0], groups: { shutter: { pivot: [1, 1, 0.05] } },
    paths: [{ id: 'band', pts: rect(0.5, 2.6, 5.5, 2.8), depth: [0, 0.05], both: true }, { id: 'sh', pts: rect(1, 1, 1.8, 2.2), depth: [0.02, 0.06], group: 'shutter' }] }] });
  const bp = buildingParts(B, {});
  const out = bp.parts.find((p) => p.id === 'blk_f_band'), inn = bp.parts.find((p) => p.id === 'blk_f_band_in');
  assert.ok(out && inn, bp.parts.map((p) => p.id).filter((i) => /band/.test(i)).join());
  assert.ok(Math.abs(Math.abs(out.at[2] - inn.at[2]) - 0.35) < 0.06, `the two faces are a wall apart: ${out.at} / ${inn.at}`);
  assert.ok(!bp.notes.some((n) => /mirror/.test(n)));
  // B6: the facade group is one named node with its pivot
  const sh = bp.parts.filter((p) => p.name === 'blk_f_shutter' || p.parent === 'blk_f_shutter');
  assert.ok(sh.length >= 1 && sh.some((p) => p.name === 'blk_f_shutter' && Array.isArray(p.pivot)), JSON.stringify(sh.map((p) => [p.id, p.name, p.parent, p.pivot])));
  // B6 + B7: a door leaf on its hinge; two rooms that touch share one open stretch and no wall there
  const A = normRoom('a', { pts: sq(0, 0, 4, 3), openings: [{ edge: 3, at: 1.5, w: 0.9, leaf: 'right' }] }), C = normRoom('c', { pts: sq(4, 0, 7, 3) });
  const notes = shareOpenings([A, C]);
  assert.ok(notes.some((n) => /joined by an opening 3 m wide/.test(n)), notes.join(' | '));
  const ra = roomParts(A, {}), rc = roomParts(C, {});
  const leaf = ra.parts.find((p) => p.name === 'a_door3_0');
  assert.ok(leaf && Array.isArray(leaf.pivot), 'door leaf node with a pivot');
  const walls = (parts) => parts.filter((p) => /_wall\d+_\d+$/.test(p.id)).length;
  const A0 = normRoom('a', { pts: sq(0, 0, 4, 3), openings: [{ edge: 3, at: 1.5, w: 0.9, leaf: 'right' }] }), C0 = normRoom('c', { pts: sq(4, 0, 7, 3) }); shareOpenings([A0]); shareOpenings([C0]);
  assert.equal(walls(ra.parts) - walls(roomParts(A0, {}).parts), 1, 'room a: the wall on the touching side becomes two corner stubs');
  const m = buildModel({ name: 'j', style: 'smooth', class: 'structure', parts: [...ra.parts, ...rc.parts, ...bp.parts].filter((p) => p.type !== 'light'), unwrap: false }, ctx());
  assert.ok(m.mesh.triangles > 500);
  const mr = buildModel({ name: 'j2', style: 'smooth', class: 'structure', parts: [...ra.parts, ...rc.parts].filter((p) => p.type !== 'light'), unwrap: false }, ctx());
  const ray = hits(tris(mr.mesh), [2, 1.4, 1.5], [1, 0, 0]);
  assert.ok(ray[0] > 4.8, `from room a the first wall straight ahead is room c's far wall: ${ray[0]}`);
  const wall = normRoom('w', { pts: sq(4, 0, 7, 3), join: 'wall' });
  assert.ok(shareOpenings([normRoom('a2', { pts: sq(0, 0, 4, 3) }), wall]).some((n) => /join:"wall"/.test(n)));
});
