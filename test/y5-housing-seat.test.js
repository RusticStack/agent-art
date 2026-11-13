// Y5 items 3, 6, 8: seat (a part in a pocket of its host), bridge (a web between two parts), housing (stacked boxes
// and tubes as one body with windows and ribs), features (detail cut into or raised from a body). Neutral shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { solidReport } from '../src/model/joinbody.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y5d-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { name: 't', style: 'smooth', class: 'prop', unwrap: false };
const built = (parts) => buildModel({ ...SM, parts }, ctx());
const U = 32;
function volume(m) {
  let v = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => g.pos[g.idx[t + k] * 3 + q]));
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v / U ** 3;
}
const near = (a, b, e) => Math.abs(a - b) <= e;
const solid = (s, what, shells = 1) => { assert.equal(s.closed, true, `${what}: closed`); assert.equal(s.shells, shells, `${what}: shells`); assert.equal(s.self_intersections, 0, `${what}: no self-intersection`); };
/** A box by its size [x, y, z] and its centre. */
const BOX = (id, size, at, extra = {}) => ({ id, type: 'box', w: size[0], h: size[1], d: size[2], at: [at[0], at[1] - size[1] / 2, at[2]], color: '#70767e', ...extra });
const tags = (m) => new Set(m.faces.map(({ f }) => f.tag));

// ---------- item 3: seat ----------
const MOUNT = BOX('mount', [0.06, 0.12, 0.04], [0, 0.06, 0]);            // x 0.06, y 0..0.12, z -0.02..0.02
const PAD = (seat) => BOX('pad', [0.04, 0.09, 0.03], [0, 0.06, 0.06], { color: '#a5552e', seat }); // behind it at +z

test('seat: the part is moved depth deep into a pocket of its own shape; with a gap nothing overlaps', () => {
  const r = built([MOUNT, PAD({ into: 'mount', depth: 0.01, gap: 0.002 })]);
  const S = r.parts[1].seat;
  assert.equal(S.dir, '-z'); assert.ok(near(S.depth_m, 0.01, 1e-6)); assert.equal(S.pockets, 1); assert.ok(near(S.gap_m, 0.002, 1e-6));
  solid(solidReport(r.mesh), 'seated pair', 2);
  // host volume lost = the pocket: (0.04 + 2 gap) x (0.09 + 2 gap) x depth
  const host = built([MOUNT]), pad = built([{ ...PAD(), seat: undefined }]);
  const lost = volume(host.mesh) + volume(pad.mesh) - volume(r.mesh);
  assert.ok(near(lost, 0.044 * 0.094 * 0.01, 1e-8), `pocket volume ${lost}`);
  assert.ok(near(r.partBounds[1].min[2] / U, 0.02 - 0.01, 1e-6), 'the pad sits 10 mm below the mount face');
});

test('seat + body: the seated pair becomes one closed solid, the gap stays as a groove; a lip rims the pocket', () => {
  const r = built([MOUNT, PAD({ into: 'mount', depth: 0.01, gap: 0.002, lip: 0.004 }), { type: 'body', of: ['mount', 'pad'], materials: 'keep' }]);
  solid(r.parts[2].join, 'seated body');
  assert.ok(near(r.parts[1].seat.lip_m, 0.004, 1e-6), 'the lip was built');
  assert.ok((r.mesh.bounds().max[2] - r.mesh.bounds().min[2]) / U > 0.055, 'the pad still stands out of its mount');
  const plain = built([MOUNT, PAD({ into: 'mount', depth: 0.01, gap: 0.002 }), { type: 'body', of: ['mount', 'pad'], materials: 'keep' }]);
  assert.ok(volume(r.mesh) > volume(plain.mesh), 'the lip adds a rim');
  assert.equal([...r.mesh.groups.values()].filter((g) => g.idx.length).length, 2, 'the pad keeps its material');
});

test('seat: a round tube in a collar, into a body, and errors that say the fix', () => {
  const r = built([
    BOX('block', [0.08, 0.08, 0.06], [0, 0.04, 0]),
    { id: 'tube', type: 'limb', shape: 'round', path: [[0.05, 0.04], [0.25, 0.04]], w: 0.03, h: 0.03, blend: 'sharp', color: '#9aa0a8', seat: { into: 'block', depth: 0.02, gap: 0.0015 } },
  ]);
  assert.equal(r.parts[1].seat.dir, '-z'); assert.equal(r.parts[1].seat.pockets, 1);
  solid(solidReport(r.mesh), 'tube in a collar', 2);
  const b = built([BOX('a', [0.06, 0.06, 0.06], [0, 0.03, 0]), BOX('b', [0.06, 0.03, 0.10], [0, 0.015, 0]), { id: 'pair', type: 'body', of: ['a', 'b'] }, BOX('plug', [0.02, 0.04, 0.02], [0, 0.10, 0], { seat: { into: 'pair', depth: 0.015, dir: '-y' } })]);
  assert.equal(b.parts[3].seat.pockets, 1, 'the pocket is cut in the member it reaches');
  assert.throws(() => built([MOUNT, PAD({ into: 'nope', depth: 0.01 })]), /seat: into "nope" is not a placed part or body \(parts: mount, pad\)/);
  assert.throws(() => built([MOUNT, PAD({ into: 'mount' })]), /does not reach into "mount".*give depth/);
  assert.throws(() => built([MOUNT, PAD({ into: 'mount', depth: -1 })]), /seat\.depth must be a length >= 0/);
});

// ---------- item 3: bridge ----------
test('web (the bridge between two bodies): a web between two parts; in a body with both it is one closed solid', () => {
  const parts = [BOX('left', [0.06, 0.06, 0.06], [0, 0.03, 0]), BOX('right', [0.05, 0.05, 0.05], [0, 0.20, 0.25]), { id: 'web', type: 'web', from: 'left', to: 'right', w: 0.012, h: 0.03, chamfer: 0.003, color: '#70767e' }];
  const two = built(parts);
  assert.ok(two.parts[2].triangles > 0);
  assert.ok(near(two.parts[2].web.length_m, Math.hypot(0.25, 0.17), 1e-4));
  const one = built([...parts, { type: 'body', of: ['left', 'web', 'right'], chamfer: 0.003, fillet: 0.006 }]);
  solid(one.parts[3].join, 'bridged body');
  assert.throws(() => built([parts[0], { type: 'web', from: 'left', to: 'gone', w: 0.01, h: 0.01 }]), /web\): to "gone" is not a placed part/);
});

// ---------- item 6: housing ----------
const STACK = [{ shape: 'box', len: 0.12, w: 0.06, h: 0.08, chamfer: 0.008 }, { shape: 'round', len: 0.10, w: 0.04, h: 0.04, offset: [0, 0.012] }, { shape: 'octagon', len: 0.05, w: 0.055, h: 0.055, offset: [0, 0.012] }, { shape: 'box', len: 0.08, w: 0.05, h: 0.06 }];

test('housing: stacked boxes and tubes are ONE body with step faces; every segment is a region', () => {
  const r = built([{ type: 'housing', stack: STACK, chamfer: 0.002, color: '#70767e', at: [0, 0.1, 0] }]);
  const s = solidReport(r.mesh);
  solid(s, 'housing');
  assert.deepEqual([...tags(r.mesh)].sort(), ['seg0', 'seg1', 'seg2', 'seg3']);
  const b = r.mesh.bounds();
  assert.ok(near((b.max[2] - b.min[2]) / U, 0.35, 2e-3), 'the stack is as long as its segments');
  assert.match(r.parts[0].notes[0], /housing: 4 segments are one body, \d+ triangles, closed true, self-intersections 0, \d+ chamfered edges/);
  // step faces: faces that look along the axis between segments exist inside the length
  const steps = r.mesh.faces.filter(({ f, g }) => Math.abs(g.nrm[g.idx[f.i] * 3 + 2]) > 0.99).length;
  assert.ok(steps >= 5, `end and step faces (${steps})`);
});

test('housing: windows show an inner part, ribs are grooves cut in the body (raked), all one closed body', () => {
  const plain = built([{ type: 'housing', stack: STACK, color: '#70767e' }]);
  const r = built([{ type: 'housing', stack: STACK, color: '#70767e',
    windows: [{ seg: 0, side: '+x', at: 0.5, len: 0.07, h: 0.035, depth: 0.014, inner: 'tube' }, { seg: 0, side: '-x', len: 0.07, h: 0.035, depth: 0.014, inner: false }],
    ribs: [{ seg: 3, side: '+x', count: 5, depth: 0.004, rake: 25 }, { seg: 3, side: '-x', count: 5, depth: 0.004, rake: -25 }] }]);
  const s = solidReport(r.mesh);
  solid(s, 'housing with windows and ribs');
  assert.ok(volume(r.mesh) < volume(plain.mesh), 'cuts remove volume');
  const T = tags(r.mesh);
  for (const t of ['window0', 'window0_inner', 'window1', 'ribs0', 'ribs1']) assert.ok(T.has(t), `region ${t}`);
  assert.equal(r.parts[0].notes[0].includes('2 windows, 10 rib grooves'), true, r.parts[0].notes[0]);
  assert.throws(() => built([{ type: 'housing', stack: STACK, windows: [{ seg: 9, side: '+x', len: 0.01, h: 0.01, depth: 0.01 }] }]), /windows\[0\]\.seg must be a segment index 0\.\.3/);
  assert.throws(() => built([{ type: 'housing', stack: [{ len: 0.1, w: 0 }] }]), /len \(along the axis\), w \(across\) and h \(up\) must be > 0/);
});

// ---------- item 8: features ----------
test('features: pockets, a step, a slot, a hexagonal through opening, a boss, a rib row and a rail in one call; closed, each a region', () => {
  const parts = [BOX('slab', [0.04, 0.12, 0.30], [0, 0.06, 0.15]), BOX('grip', [0.03, 0.10, 0.05], [0, -0.04, 0.08]),
    { id: 'frame', type: 'body', of: ['slab', 'grip'], chamfer: 0.003, fillet: 0.004, features: [
      { id: 'pocket_a', kind: 'pocket', at: [0.06, 0.08], size: [0.05, 0.03], depth: 0.006, side: 'both', color: '#30343a' },
      { id: 'step_top', kind: 'step', outline: [[0.16, 0.09], [0.30, 0.09], [0.30, 0.13], [0.16, 0.13]], depth: 0.008, side: 'both' },
      { id: 'slot_a', kind: 'slot', at: [0.22, 0.05], size: [0.06, 0.012], depth: 0.005 },
      { id: 'hex_open', kind: 'through', at: [0.08, -0.04], r: 0.014, sides: 6 },
      { id: 'boss_a', kind: 'boss', at: [0.12, 0.03], r: 0.008, sides: 8, height: 0.004 },
      { id: 'ribs', kind: 'rib_row', at: [0.26, 0.04], size: [0.06, 0.05], count: 5, rake: 20, depth: 0.003 },
      { id: 'rail', kind: 'rail', view: 'top', line: [[0, 0.02], [0, 0.28]], w: 0.016, height: 0.006, slots: 8 },
    ] }];
  const r = built(parts), J = r.parts[2].join;
  solid(J, 'featured body');
  assert.deepEqual(J.features.map((f) => f.built), [true, true, true, true, true, true, true], JSON.stringify(J.features));
  const T = tags(r.mesh);
  for (const id of ['pocket_a', 'step_top', 'slot_a', 'hex_open', 'boss_a', 'ribs', 'rail']) assert.ok(T.has(id), `region ${id}`);
  const plain = built([parts[0], parts[1], { ...parts[2], features: undefined }]);
  assert.ok(r.mesh.bounds().max[1] > plain.mesh.bounds().max[1], 'the rail stands on top');
  assert.ok(r.mesh.bounds().max[0] > plain.mesh.bounds().max[0], 'the boss stands off the side');
  assert.ok(volume(r.mesh) < volume(plain.mesh), 'the cuts take more than the raised detail adds');
});

test('features: chamfer_edge cuts a raked end; a feature that would open the body is left out and named; errors say the fix', () => {
  const base = [BOX('slab', [0.04, 0.10, 0.20], [0, 0.05, 0.10])];
  const r = built([...base, { type: 'body', of: ['slab'], features: [{ kind: 'chamfer_edge', line: [[0.20, 0.10], [0.16, 0]] }] }]);
  solid(r.parts[1].join, 'raked end');
  assert.ok(near(volume(r.mesh), 0.04 * 0.10 * 0.20 - 0.04 * 0.5 * 0.04 * 0.10, 1e-7), `a wedge is cut off (${volume(r.mesh)})`);
  const gone = built([...base, { type: 'body', of: ['slab'], features: [{ id: 'all', kind: 'through', at: [0.1, 0.05], size: [0.5, 0.5] }, { id: 'ok', kind: 'pocket', at: [0.1, 0.05], size: [0.02, 0.02], depth: 0.004 }] }]);
  const F = gone.parts[1].join.features;
  assert.equal(F[0].built, false); assert.match(F[0].note, /all: not built on the \+ side/); assert.equal(F[1].built, true);
  solid(gone.parts[1].join, 'still closed');
  assert.throws(() => built([...base, { type: 'body', of: ['slab'], features: [{ kind: 'dent' }] }]), /features\[0\]: kind must be one of pocket, step, slot, through, boss, rib_row, rail, chamfer_edge/);
  assert.throws(() => built([...base, { type: 'body', of: ['slab'], features: [{ kind: 'pocket', at: [0.1, 0.05], size: [0.02, 0.02] }] }]), /\(pocket\): needs depth/);
});

test('features on a form body and on a blueprint body', () => {
  const box = (id, [x0, x1], [y0, y1], [z0, z1]) => { const P = {}, n = (k) => `${id}_${k}`; [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].forEach((p, i) => { P[n(i)] = p; }); return { points: P, mass: { id, faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].map((f) => f.map(n)) } }; };
  const a = box('deck', [-0.3, 0.3], [0, 0.1], [-0.4, 0.4]), b = box('tower', [-0.1, 0.1], [0.08, 0.3], [-0.1, 0.1]);
  const r = built([{ type: 'form', form: { points: { ...a.points, ...b.points }, masses: [a.mass, b.mass], bodies: [{ id: 'hull', of: ['deck', 'tower'], chamfer: 0.01, features: [{ id: 'hatch', kind: 'pocket', view: 'top', at: [0.18, 0.2], size: [0.12, 0.2], depth: 0.02 }, { id: 'port', kind: 'through', view: 'side', at: [0, 0.2], r: 0.04, sides: 8 }] }] } }]);
  solid(solidReport(r.mesh), 'form body with features');
  assert.ok(tags(r.mesh).has('hatch') && tags(r.mesh).has('port'));
  const rect = (z0, y0, z1, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
  E.run('model_blueprint', { name: 'y5feat', sheet: false, blueprint: { units: 'm', views: { side: { paths: [{ id: 'bar', pts: rect(0, 0.10, 0.40, 0.16), depth: 0.05, join: 'recv' }, { id: 'leg', pts: rect(0.05, 0, 0.11, 0.11), depth: 0.04, join: 'recv' }] } },
    bodies: [{ id: 'recv', chamfer: 0.003, fillet: 0.005, features: [{ id: 'win', kind: 'pocket', at: [0.25, 0.13], size: [0.08, 0.03], depth: 0.008, side: 'both' }, { id: 'grip_ribs', kind: 'rib_row', at: [0.08, 0.05], size: [0.04, 0.08], count: 4, rake: 15, depth: 0.003, side: 'both' }] }] } });
  const bl = E.run('model_build_layers', { name: 'y5feat' });
  assert.equal(bl.bodies[0].closed, true); assert.equal(bl.bodies[0].self_intersections, 0);
});
