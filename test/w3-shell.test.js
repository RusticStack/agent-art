// W3 general hard-surface ops: shell panels over a station body (src/model/shell.js), facet shells, and
// stepped plate layers (src/model/layers.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { manifoldStats } from '../src/csg.js';
import { insetLoop2, layerPlates } from '../src/model/layers.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-w3-')) });
const built = (parts, extra = {}) => buildModel({ name: 't', parts, ...extra }, { tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const closed = (mesh, what) => { const s = manifoldStats(mesh); assert.deepEqual([s.open, s.nonManifold], [0, 0], `${what}: closed and manifold (${JSON.stringify(s)})`); };
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`);

// a box-like body 20 wide, 16 tall, z -40..40: top centre, top edge, shoulder, side, bottom edge, bottom centre
const sec = [[0, 8], [7, 8], [10, 5], [10, -6], [8, -8], [0, -8]];
const ST = [{ z: -40, points: sec }, { z: 40, points: sec }];

test('shell: a side panel is a closed slab lifted off the body by gap, as thick as t', () => {
  const m = built([{ type: 'shell', stations: ST, panels: [{ z: [-20, 20], strip: [2, 4] }], gap: 1, t: 2, inset: 0.5, chamfer: 0.5 }]).mesh;
  closed(m, 'side panel pair');
  const b = m.bounds();
  near(b.max[0], 13, 1e-6, 'outer face at side + gap + t'); // the side runs at x = 10
  near(b.min[0], -13, 1e-6, 'mirrored panel on the other side');
  near(b.min[2], -19.5, 1e-6, 'open z end pulled in by inset');
  near(b.max[2], 19.5, 1e-6, 'open z end pulled in by inset');
});

test('shell: a strip that starts on the centre line wraps across it as one plate', () => {
  const one = built([{ type: 'shell', stations: ST, panels: [{ strip: [0, 2] }] }]).mesh;
  const two = built([{ type: 'shell', stations: ST, panels: [{ strip: [1, 2] }] }]).mesh;
  closed(one, 'wrapped top plate');
  closed(two, 'two side plates');
  // one plate across the top (no seam at x = 0): its top face spans the centre line
  const b = one.bounds();
  assert.ok(b.max[1] > 8 && Math.abs(b.max[0] + b.min[0]) < 1e-6, 'symmetric, above the top');
  // a panel over the whole body length keeps the body's own ends (no inset there)
  near(b.max[2], 40, 1e-6, 'body end kept');
});

test('shell: defaults scale with the body; rake leans the panel ends', () => {
  const m = built([{ type: 'shell', stations: ST, panels: [{ z: [-20, 20], strip: [2, 4] }] }]).mesh;
  const H = 16, gap = 0.015 * H, t = 0.035 * H; // size = min(height 16, width 20)
  near(m.bounds().max[0], 10 + gap + t, 1e-6, 'default gap + t from the body size');
  const r = built([{ type: 'shell', stations: ST, panels: [{ z: [-20, 20], strip: [2, 4], rake: [6, 0] }] }]).mesh;
  closed(r, 'raked panel');
  // the lowest points of the front end sit further back than the top ones
  const g = [...r.groups.values()][0], pts = [];
  for (const gg of r.groups.values()) for (let i = 0; i < gg.pos.length; i += 3) pts.push([gg.pos[i], gg.pos[i + 1], gg.pos[i + 2]]);
  const front = (pred) => Math.min(...pts.filter(pred).map((p) => p[2]));
  assert.ok(front((p) => p[1] < -6) > front((p) => p[1] > 3) + 2, `raked front end (${front((p) => p[1] < -6)} vs ${front((p) => p[1] > 3)})`);
  assert.ok(g, 'built');
});

test('shell: errors say how to fix the call', () => {
  assert.throws(() => built([{ type: 'shell', stations: ST, panels: [{ strip: [2, 9] }] }]), /strip must be \[j0, j1\]: outline point indices 0\.\.5/);
  assert.throws(() => built([{ type: 'shell', stations: ST, panels: [{ z: [50, 60] }] }]), /lies outside the body/);
  assert.throws(() => built([{ type: 'shell', stations: [ST[0]], panels: [{}] }]), /needs stations/);
  assert.throws(() => built([{ type: 'shell', stations: ST, panels: [{ strip: [2, 4], rake: 'x' }] }]), /rake must be \[a, b\]/);
});

test('facet shells: panels built with the body in one part, colours per panel', () => {
  const r = built([{ type: 'facet', stations: ST, color: '#202020', shells: [{ strip: [1, 3], color: '#e0e0e0', z: [-30, 30] }] }]);
  const mats = [...r.mesh.groups.keys()].join(' ');
  assert.match(mats, /202020/);
  assert.match(mats, /e0e0e0/);
  assert.ok(r.mesh.bounds().max[0] > 10, 'panel outside the body');
});

test('shell in metres (style smooth): lengths convert like the facet stations', () => {
  const S = ST.map((s) => ({ z: s.z / 100, points: s.points.map(([x, y]) => [x / 100, y / 100]) }));
  const r = built([{ type: 'shell', stations: S, panels: [{ z: [-0.2, 0.2], strip: [2, 4], gap: 0.01, t: 0.02, inset: 0.005, rake: [0.01, 0] }] }], { style: 'smooth' });
  const b = r.mesh.bounds(), u = 32; // internal units per metre
  near(b.max[0] / u, 0.13, 1e-6, 'metres in, metres out');
});

test('plate layers: each layer is pulled in by inset and stands rise proud on both faces', () => {
  const pts = [[0, 0], [40, 0], [40, 20], [0, 20]];
  const L = layerPlates({ type: 'plate', plane: 'zy', grow: 'center', t: 4, points: pts, layers: [{ inset: 2, rise: 1, color: '#ffffff' }, { inset: 3, rise: 0.5 }] });
  assert.equal(L.length, 3);
  assert.deepEqual(L.map((p) => p.t), [4, 6, 7]);
  assert.equal(L[1].color, '#ffffff');
  const m = built([{ type: 'plate', plane: 'zy', grow: 'center', t: 4, points: pts, holes: [[[10, 5], [20, 5], [20, 15], [10, 15]]], layers: [{ inset: 2, rise: 1 }] }]).mesh;
  near(m.bounds().max[0], 3, 1e-6, 'layer face 1 unit proud of the base face (t/2 = 2)');
  // the inset outline and a hole grown by the same inset
  assert.deepEqual(insetLoop2(pts, 2).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[2, 2], [38, 2], [38, 18], [2, 18]]);
  assert.deepEqual(insetLoop2(pts.slice().reverse(), 2).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[2, 18], [38, 18], [38, 2], [2, 2]], 'either winding');
  assert.throws(() => built([{ type: 'plate', plane: 'zy', points: pts, layers: [{ inset: -1 }] }]), /inset and rise must be > 0/);
});

test('smooth: curves through the stations and the outline points, sharp points stay put, strips follow', async () => {
  const { smoothStations } = await import('../src/model/shell.js');
  const S = [{ z: -40, points: sec }, { z: 0, points: sec.map(([x, y]) => [x * 1.4, y * 1.2]) }, { z: 40, points: sec }];
  const r = smoothStations(S, { along: 2, around: 1 }, [2]);
  assert.equal(r.stations.length, 7, '3 stations + 2 between each pair');
  assert.equal(r.stations[0].points.length, 11, '6 points + 1 between each pair');
  assert.equal(r.map(2), 4);
  assert.deepEqual(r.stations[0].points[4], [10, 5], 'the sharp point is kept exactly');
  assert.ok(r.stations[0].points.every((p) => p[1] <= 8.5 && p[1] >= -8.5 && p[0] >= -1e-9), 'the curve stays close to the outline (a slight crown, no loops)');
  const m = built([{ type: 'facet', stations: S, smooth: 2, sharp: [2], hard: false, normals: 'smooth', shells: [{ strip: [1, 3], z: [-20, 20] }] }]).mesh;
  closed(m, 'smoothed facet + shell');
  assert.ok(m.triangles > built([{ type: 'facet', stations: S }]).mesh.triangles * 4, 'more facets');
  assert.throws(() => built([{ type: 'facet', stations: S, smooth: 12 }]), /smooth must be 0\.\.8/);
});

test('plate round: corners become arcs that stay inside the outline; per-point radii; errors', async () => {
  const { roundLoop2 } = await import('../src/model/layers.js');
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const r = roundLoop2(sq, 2);
  assert.ok(r.length >= 12, 'arcs added');
  assert.ok(r.every(([x, y]) => x >= -1e-9 && x <= 10 + 1e-9 && y >= -1e-9 && y <= 10 + 1e-9), 'inside the square');
  assert.ok(r.some(([x, y]) => Math.abs(x - 10 + 2 * (1 - Math.SQRT1_2)) < 1e-6 && Math.abs(y - 2 * (1 - Math.SQRT1_2)) < 1e-6), 'the arc mid-point of a 2 radius corner');
  const one = roundLoop2(sq, [0, 3, 0, 0]);
  assert.deepEqual(one[0], [0, 0], 'radius 0 keeps the corner');
  const m = built([{ type: 'plate', plane: 'zy', grow: 'center', t: 2, points: sq, round: 3, holes: [[[3, 3], [7, 3], [7, 7], [3, 7]]] }]).mesh;
  closed(m, 'rounded plate with a rounded hole');
  assert.throws(() => built([{ type: 'plate', plane: 'zy', points: sq, round: [1, 2] }]), /one radius per point/);
  assert.throws(() => built([{ type: 'plate', plane: 'zy', points: sq, round: -1 }]), /radius >= 0/);
});
