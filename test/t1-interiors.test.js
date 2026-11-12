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
