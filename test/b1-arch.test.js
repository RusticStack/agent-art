// B1: buildings and interiors from drawings (src/arch). Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { rotM, eulerOf, placePart, chainOf, clipU, elevationParts } from '../src/arch/facade.js';
import { normBuilding, buildingParts } from '../src/arch/building.js';
import { normRoom, shareOpenings, roomParts } from '../src/arch/room.js';
import { kitParts, KIT_KINDS } from '../src/arch/kit.js';
import { helpText } from '../src/docs.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-arch-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models'); } });
const build = (parts) => buildModel({ name: 't', style: 'smooth', class: 'structure', parts, unwrap: false }, ctx());
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const near = (a, b, e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < e);

test('arch: rotation composition round-trips and placePart turns a part about +y', () => {
  for (const r of [[0, 0, 0], [30, 0, 0], [10, 40, -70], [-90, 15, 5], [0, 90, 0]]) {
    const M = rotM(r), M2 = rotM(eulerOf(M));
    assert.ok(M.every((row, i) => near(row, M2[i])), `euler round trip ${r}`);
  }
  const p = placePart({ type: 'plate', at: [1, 2, 0] }, 90, [10, 0, 5]);
  assert.ok(near(p.at, [10, 2, 4], 1e-4), JSON.stringify(p.at)); // local +x turns to -z under yaw 90
  assert.ok(near(p.rotate, [0, 90, 0]));
  assert.throws(() => placePart({ type: 'box', array: { count: 2 } }, 0, [0, 0, 0]), /plain at/);
});

test('arch: chains face out of a footprint or into a room; clipU clips to a u range', () => {
  const P = sq(0, 0, 4, 2);
  for (const facing of ['out', 'in']) {
    const ch = chainOf(P, { facing });
    assert.equal(ch.segs.length, 4); assert.equal(ch.length, 12); assert.ok(ch.closed);
    for (const g of ch.segs) {
      const m = [(g.A[0] + g.B[0]) / 2 + g.n[0] * 0.1, (g.A[1] + g.B[1]) / 2 + g.n[1] * 0.1], inRect = m[0] > 0 && m[0] < 4 && m[1] > 0 && m[1] < 2;
      assert.equal(inRect, facing === 'in', `normal faces ${facing}`);
    }
  }
  const one = chainOf(P, { edges: [1, 2] });
  assert.equal(one.segs.length, 2); assert.equal(one.length, 6); assert.ok(!one.closed);
  const c = clipU([[0, 0], [4, 0], [4, 1], [0, 1]], 1, 2.5);
  assert.deepEqual(c.map((q) => q[0]).sort(), [1, 1, 2.5, 2.5]);
});

test('arch: elevation on a chain: through cuts become holes, partial cuts stay booleans, paths split at corners', () => {
  const ch = chainOf(sq(0, 0, 6, 4), { edges: [0, 1] });
  const r = elevationParts({ id: 'f', chain: ch, paths: [
    { id: 'wall', pts: [[0, 0], [10, 0], [10, 3], [0, 3]], depth: [-0.2, 0] },
    { id: 'win', op: 'cut', pts: [[1, 1], [2, 1], [2, 2], [1, 2]], depth: [-0.5, 0.5], layer: 1 },
    { id: 'door', op: 'cut', pts: [[3, -0.1], [4, -0.1], [4, 2.2], [3, 2.2]], depth: [-0.5, 0.5], layer: 1 },
    { id: 'band', pts: [[0, 2.5], [10, 2.5], [10, 2.7], [0, 2.7]], depth: [0, 0.05], bevel: 0.01 },
  ] });
  assert.equal(r.counts.holes, 1); assert.equal(r.counts.booleans, 1);
  const ids = r.parts.map((p) => p.id).filter(Boolean);
  for (const id of ['f_wall_s0', 'f_wall_s1', 'f_band_s0', 'f_band_s1']) assert.ok(ids.includes(id), `${id} in ${ids}`);
  assert.equal(r.parts.find((p) => p.id === 'f_wall_s0').holes.length, 1);
  const m = build(r.parts.filter((p) => !p.boolean));
  const s = manifoldStats(m.mesh); assert.deepEqual([s.open, s.flipped], [0, 0]);
});

test('arch: building tiers, facades, roofs, columns; errors say the fix; far version is light', () => {
  assert.throws(() => normBuilding('b', {}), /tiers:\[\{pts/);
  assert.throws(() => normBuilding('b', { tiers: [{ pts: sq(0, 0, 4, 4) }, { inset: 3 }] }), /leaves no footprint/);
  assert.throws(() => normBuilding('b', { tiers: [{ pts: sq(0, 0, 4, 4), roof: { kind: 'dome2' } }] }), /roof must be/);
  const bp = {
    stamps: { bay: { params: { w: 1.5 }, paths: [{ id: 'win', op: 'cut', pts: [[0.2, 0.9], ['$w-0.2', 0.9], ['$w-0.2', 2.6], [0.2, 2.6]], depth: [-0.6, 0.2] }, { id: 'sill', pts: [[0.1, 0.8], ['$w-0.1', 0.8], ['$w-0.1', 0.9], [0.1, 0.9]], depth: [0, 0.1], material: 'trim' }] } },
    buildings: { b: { storey: 3, tiers: [{ pts: sq(0, 0, 9, 6), storeys: 2 }, { inset: 1.5, storeys: 2, roof: { kind: 'hip', kit: [{ kind: 'vent', at: [4, 3] }] } }],
      facades: [{ id: 'main', edges: [0, 0], per_storey: true, paths: [{ stamp: 'bay', at: [0, 0], repeat: { n: 6, step: [1.5, 0] } }] }],
      columns: [{ at: [[1, -2], [8, -2]], r: 0.2, h: 3, beam: true }] } },
  };
  const B = normBuilding('b', bp.buildings.b);
  assert.deepEqual(B.tiers.map((t) => [t.y0, t.y1]), [[0, 6], [6, 12]]);
  const r = buildingParts(B, bp);
  assert.equal(r.counts.holes, 12); assert.equal(r.counts.booleans, 0); assert.equal(r.counts.kit, 1);
  assert.ok(r.parts.some((p) => /_roof_c$/.test(p.id ?? '')), 'hip ends');
  assert.deepEqual(r, buildingParts(normBuilding('b', bp.buildings.b), bp), 'deterministic');
  const full = build(r.parts), far = build(buildingParts(B, bp, { far: true }).parts);
  assert.ok(far.mesh.triangles * 5 < full.mesh.triangles, `far ${far.mesh.triangles} vs ${full.mesh.triangles}`);
  for (const kind of ['gable', 'shell', 'dome']) assert.ok(build(buildingParts(normBuilding('c', { tiers: [{ pts: sq(0, 0, 8, 5), roof: { kind } }] }), {}).parts).mesh.triangles > 0, kind);
});

test('arch: rooms: shell with openings, shared walls, lights, kit and the seat eye camera', () => {
  assert.throws(() => normRoom('r', { pts: sq(0, 0, 3, 3), openings: [{ edge: 9, at: 1 }] }), /edge \(0\.\.3/);
  assert.throws(() => normRoom('r', { pts: sq(0, 0, 3, 3), openings: [{ edge: 0, at: 1, sill: 2, h: 1.5 }] }), /taller than the room/);
  const A = normRoom('a', { pts: sq(0, 0, 4, 3), openings: [{ edge: 2, at: 2, w: 1 }], panels: true, ribs: true, trims: [{ v: 0 }], ceiling: { grid: true }, lights: [{ kind: 'panel', at: [2, 1.5] }, { kind: 'strip', path: [[0.5, 0.5], [3.5, 0.5]] }], atmosphere: { haze: true, bounce: true },
    items: [{ kind: 'seat', at: [2, 1], yaw: 180 }, { kind: 'console', at: [2, 0.4], text: ['OK'] }] });
  const Bm = normRoom('b', { pts: sq(0, 3.15, 4, 6), h: 2.8 });
  shareOpenings([A, Bm]);
  assert.equal(Bm.openings.length, 1, 'the door is copied to the room next door');
  assert.ok(Math.abs(Bm.openings[0].at - 2) < 1e-6);
  const ra = roomParts(A, {}), rb = roomParts(Bm, {});
  assert.ok(ra.counts.panels > 0 && ra.counts.ribs > 0 && ra.counts.lights === 2);
  assert.ok(ra.parts.some((p) => p.type === 'light' && p.kind === 'area') && ra.parts.some((p) => p.type === 'fog_card'));
  assert.ok(!rb.parts.some((p) => /_wall\d+_\d+$/.test(p.id ?? '') && near(p.at, ra.parts.find((q) => q.id === p.id)?.at ?? [NaN])), 'no duplicate wall');
  assert.equal(ra.cameras.length, 1); assert.ok(ra.cameras[0].pos[1] > 1 && ra.cameras[0].look[2] < ra.cameras[0].pos[2], 'seat yaw 180 looks to -z');
  const m = build([...ra.parts, ...rb.parts].filter((p) => p.type !== 'light'));
  assert.ok(m.mesh.triangles > 500);
});

test('arch: every kit kind builds; unknown kinds say the list', () => {
  const items = KIT_KINDS.filter((k) => k !== 'model').map((kind, i) => ({ kind, at: [i * 2, 0], yaw: i * 30 }));
  const r = kitParts(items, { mats: { panel: '#aaaaaa', frame: '#333333', cushion: '#444444', screen: { color: '#55ddff', emissive: 4 }, glow: { color: '#ff8800', emissive: 4 }, trim: '#eeeeee', interior: '#222222', roof: '#888888', wall: '#cccccc' } });
  assert.equal(r.count, items.length);
  assert.ok(build(r.parts).mesh.triangles > 1000);
  assert.throws(() => kitParts([{ kind: 'sofa', at: [0, 0] }]), /kind must be one of seat/);
});

test('arch: build_place builds buildings and rooms (plan zone or standalone), far version, help', () => {
  const bp = { units: 'm', plan: { zones: [{ id: 'ground', kind: 'level', pts: sq(-20, -20, 20, 20), h: 0 }, { id: 'block', kind: 'building', pts: sq(-6, -4, 6, 4), h: 9 }] },
    buildings: { block: { roof: { kind: 'flat', parapet: 'rail' } } }, rooms: { cab: { pts: sq(10, 10, 13, 13), items: [{ kind: 'seat', at: [11.5, 11.5] }] } } };
  const s = E.run('model_blueprint', { name: 'site', blueprint: bp, sheet: false });
  assert.ok(s.ok, JSON.stringify(s.problems));
  const r = E.run('model_build_place', { name: 'site' });
  assert.ok(r.built['building block'] && r.built['room cab'], JSON.stringify(r.built));
  assert.ok(r.cameras.length === 1 && r.lights.count >= 1);
  assert.match(r.next, /views:\[/);
  const f = E.run('model_build_place', { name: 'site', lod: 'far' });
  assert.equal(f.model, 'site_far'); assert.ok(f.triangles > 0 && f.triangles < r.triangles);
  assert.throws(() => E.run('model_build_place', { name: 'site', lod: 'near' }), /lod must be "far"/);
  for (const sec of ['building', 'interior']) assert.ok(helpText({ topic: '3d', section: sec }).length > 400, sec);
});
