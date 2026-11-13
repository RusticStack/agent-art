// Y5 item 1: form masses join into ONE closed solid (form.bodies / mass.join), a form joins a plain part in a model
// body, and a body mirrors as a whole. Neutral made-up shapes: a seat of boxes, a pod on an arm, a block and a plate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { solidReport } from '../src/model/joinbody.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y5a-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { name: 't', style: 'smooth', class: 'prop', unwrap: false };
const built = (parts, extra = {}) => buildModel({ ...SM, ...extra, parts }, ctx());
const solid = (s, what) => { assert.equal(s.closed, true, `${what}: closed`); assert.equal(s.shells, 1, `${what}: one shell`); assert.equal(s.self_intersections, 0, `${what}: no self-intersection`); };

/** Points and faces of a box mass (metres): x0..x1, y0..y1, z0..z1. */
export function boxMass(id, [x0, x1], [y0, y1], [z0, z1], extra = {}) {
  const P = {}, n = (k) => `${id}_${k}`;
  [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].forEach((p, i) => { P[n(i)] = p; });
  const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].map((f) => f.map(n));
  return { points: P, mass: { id, faces: F, ...extra } };
}
const formOf = (boxes, extra = {}) => ({ points: Object.assign({}, ...boxes.map((b) => b.points)), masses: boxes.map((b) => b.mass), ...extra });
const tagsOf = (mesh) => new Set(mesh.faces.map(({ f }) => f.tag));

// a seat: a base, a back that stands on it and overlaps it, an arm rest beside it (all whole boxes, no mirror)
const SEAT = () => [
  boxMass('base', [-0.25, 0.25], [0.30, 0.45], [-0.25, 0.25], { material: { color: '#6a7078' } }),
  boxMass('back', [-0.22, 0.22], [0.40, 1.00], [-0.27, -0.15], { material: { color: '#6a7078' } }),
  boxMass('pad', [-0.18, 0.18], [0.43, 0.50], [-0.12, 0.20], { material: { color: '#a5552e' } }),
];

test('form bodies: masses of a seat become one closed solid; ids stay regions, materials stay', () => {
  const sep = built([{ type: 'form', form: formOf(SEAT()) }]);
  assert.equal(solidReport(sep.mesh).shells, 3, 'without a body the three masses are three shells');
  const one = built([{ type: 'form', form: formOf(SEAT(), { bodies: [{ id: 'seat', of: ['base', 'back', 'pad'], chamfer: 0.01, fillet: 0.012 }] }) }]);
  const s = solidReport(one.mesh);
  solid(s, 'seat');
  assert.deepEqual([...tagsOf(one.mesh)].sort(), ['back', 'base', 'pad'], 'every face keeps its mass id');
  assert.ok([...one.mesh.groups.values()].filter((g) => g.idx.length).length >= 2, 'the pad keeps its own material');
  assert.ok(one.mesh.faces.filter(({ f }) => f.edge).length >= 20, 'chamfer faces run on the joined solid');
  assert.ok(one.mesh.faces.some(({ f }) => f.fillet), 'inner corners took a fillet facet');
  const B = one.mesh.formBodies ?? one.parts[0].notes;
  assert.match(one.parts[0].notes.join('\n'), /body seat: 3 masses are one solid, \d+ triangles, closed true, self-intersections 0/);
  assert.ok(B);
});

test('mass.join writes the same body; unknown ids and double membership say the fix', () => {
  const boxes = SEAT();
  for (const b of boxes) b.mass.join = 'seat';
  const one = built([{ type: 'form', form: formOf(boxes) }]);
  solid(solidReport(one.mesh), 'join on masses');
  assert.throws(() => built([{ type: 'form', form: formOf(SEAT(), { bodies: [{ id: 'seat', of: ['base', 'nope'] }] }) }]), /of "nope" is not a mass \(masses: base, back, pad\)/);
  assert.throws(() => built([{ type: 'form', form: formOf(SEAT(), { bodies: [{ id: 'a', of: ['base', 'back'] }, { id: 'b', of: ['back', 'pad'] }] }) }]), /a mass joins one body/);
  assert.throws(() => built([{ type: 'form', form: formOf(SEAT(), { bodies: [{ id: 'a', of: ['base'], chamfre: 1 }] }) }]), /unknown field "chamfre"/);
});

test('a mirrored form joins both sides: a pod on an arm on each side of a hull block is one body', () => {
  const boxes = [
    boxMass('hull', [-0.3, 0.3], [0, 0.3], [-0.6, 0.6]),
    boxMass('arm', [0.25, 0.7], [0.1, 0.18], [-0.1, 0.1]),
    boxMass('pod', [0.65, 0.9], [0.02, 0.26], [-0.3, 0.3]),
  ];
  const one = built([{ type: 'form', form: formOf(boxes, { mirror: 'x', bodies: [{ id: 'craft', of: ['hull', 'arm', 'pod'], chamfer: 0.02, fillet: 0.02 }] }) }]);
  const s = solidReport(one.mesh);
  solid(s, 'craft');
  const b = one.mesh.bounds();
  assert.ok(Math.abs(b.min[0] + b.max[0]) < 1e-3 * 32, 'symmetric about x = 0');
});

test('facet tone and decals of the masses survive the join', () => {
  const boxes = SEAT();
  boxes[1].mass.facet_tone = 0.3;
  boxes[0].mass.decals = [{ face: 'base.f1', text: [{ s: 'A1', box: [0.1, 0.1, 0.9, 0.9] }], size: [0.2, 0.1] }];
  const one = built([{ type: 'form', form: formOf(boxes, { bodies: [{ id: 'seat', of: ['base', 'back', 'pad'], chamfer: 0.008 }] }) }]);
  assert.ok(one.mesh.faces.some(({ f }) => f.tag === 'back' && f.ftone !== undefined), 'the back keeps its facet tone');
  boxes[0].mass.decals = undefined;
  const bare = built([{ type: 'form', form: formOf(boxes, { bodies: [{ id: 'seat', of: ['base', 'back', 'pad'], chamfer: 0.008 }] }) }]);
  assert.ok(one.mesh.triangles > bare.mesh.triangles, 'the decal is still drawn on the joined body');
  solid(solidReport(bare.mesh), 'toned seat');
});

test('model body: a form joins a plain part; the form faces are chamfered too', () => {
  const r = built([
    { id: 'block', type: 'form', form: formOf([boxMass('core', [-0.1, 0.1], [0, 0.2], [-0.1, 0.1])]) },
    { id: 'rail', type: 'box', size: [0.06, 0.06, 0.5], at: [0, 0.17, 0], color: '#50565e' },
    { type: 'body', of: ['block', 'rail'], chamfer: 0.006, fillet: 0.008, materials: 'keep' },
  ]);
  const J = r.parts[2].join;
  solid(J, 'form + box');
  assert.ok(J.chamfered_edges >= 16, `the form's own edges are chamfered (${J.chamfered_edges})`);
  assert.ok(tagsOf(r.mesh).has('core'), 'the mass id stays a region');
});

test('a body mirrors as a whole: mirror:"x" joins the body with its mirror image', () => {
  const parts = [
    { id: 'spine', type: 'box', size: [0.10, 0.08, 0.4], at: [0.03, 0.04, 0], color: '#70767e' },
    { id: 'ear', type: 'box', size: [0.12, 0.04, 0.1], at: [0.12, 0.04, 0.1], color: '#70767e' },
  ];
  const half = built([...parts, { type: 'body', of: ['spine', 'ear'], chamfer: 0.004 }]);
  const whole = built([...parts, { type: 'body', of: ['spine', 'ear'], chamfer: 0.004, mirror: 'x' }]);
  const J = whole.parts[2].join;
  solid(J, 'mirrored body');
  assert.equal(J.mirrored, true);
  const b = whole.mesh.bounds(), h = half.mesh.bounds();
  assert.ok(Math.abs((b.max[0] - b.min[0]) - 2 * (h.max[0] - 0) ) < 1e-6 * 32 + 1e-3, 'the body reaches as far on -x as on +x');
});
