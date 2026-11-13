// Y5 item 5: limb quality. Acute tips end in a designed facet, short inner edges take no sliver facet, a path can
// leave its plane, tubular sections (hex, round) carry collars and stay one body. Neutral made-up shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { solidReport } from '../src/model/joinbody.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-y5c-')) });
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no'); } });
const SM = { name: 't', style: 'smooth', class: 'prop', unwrap: false };
const built = (parts) => buildModel({ ...SM, parts }, ctx());
const U = 32;
const solid = (m, what) => { const s = solidReport(m); assert.equal(s.closed, true, `${what}: closed`); assert.equal(s.shells, 1, `${what}: one shell`); assert.equal(s.self_intersections, 0, `${what}: no self-intersection`); return s; };
function volume(m) {
  let v = 0;
  for (const g of m.groups.values()) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((q) => g.pos[g.idx[t + k] * 3 + q]));
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v / U ** 3;
}
const LIMB = { type: 'limb', w: 0.03, h: 0.02, chamfer: 0.003, color: '#7c8794' };

test('an acute bend ends in one designed facet, not a long point; tip:0 keeps the mitre', () => {
  // a V with a 30 degree inside angle
  const pts = [[0, 0], [0.3, 0], [0.04, 0.15]];
  const cut = built([{ ...LIMB, path: pts }]), old = built([{ ...LIMB, path: pts, tip: 0 }]);
  solid(cut.mesh, 'cut tip'); solid(old.mesh, 'mitre tip');
  const zMax = (m) => m.bounds().max[2] / U;
  assert.ok(zMax(old.mesh) > 0.325, `the mitre runs out to a point (${zMax(old.mesh)})`);
  assert.ok(zMax(cut.mesh) < 0.30, `the cut tip stays near the bend (${zMax(cut.mesh)})`);
  assert.match(cut.parts[0].notes[0], /1 acute tips cut by an end facet \(tip:0 keeps the point\)/);
  // a right angle is still a plain mitre: same solid with and without
  const sq = [[0, 0], [0.2, 0], [0.2, 0.2]];
  assert.equal(built([{ ...LIMB, path: sq }]).mesh.triangles, built([{ ...LIMB, path: sq, tip: 0 }]).mesh.triangles);
});

test('min_facet: short inner edges at a junction take no sliver facet', () => {
  const paths = [[[0, 0], [0.3, 0]], { pts: [[0.15, 0], [0.15, 0.12]], w: 0.016, h: 0.012, chamfer: 0.003 }];
  const crowded = built([{ ...LIMB, w: 0.04, h: 0.03, paths, r: 0.008, min_facet: 0 }]);
  const clean = built([{ ...LIMB, w: 0.04, h: 0.03, paths, r: 0.008 }]);
  const a = solid(crowded.mesh, 'crowded'), b = solid(clean.mesh, 'clean');
  const fil = (m) => m.faces.filter(({ f }) => f.fillet).length;
  assert.ok(fil(clean.mesh) < fil(crowded.mesh), `fewer fillet facets (${fil(clean.mesh)} < ${fil(crowded.mesh)})`);
  assert.ok(fil(clean.mesh) >= 2, 'the long inner edges keep their facet');
  assert.ok(b.triangles < a.triangles);
});

test('a path in space: an arm that leaves its plane is one mitred solid of section x length', () => {
  const pts = [[0, 0, 0], [0, 0, 0.3], [0.2, 0, 0.3], [0.2, 0.25, 0.3]];
  const r = built([{ ...LIMB, w: 0.03, h: 0.03, chamfer: 0, path: pts, blend: 'sharp' }]);
  solid(r.mesh, 'arm');
  const V = 0.03 * 0.03 * (0.3 + 0.2 + 0.25);
  assert.ok(Math.abs(volume(r.mesh) - V) < V * 1e-6, `volume ${volume(r.mesh)} = ${V}`);
  const b = r.mesh.bounds();
  assert.ok(b.max[0] / U > 0.21 && b.max[1] / U > 0.24 && b.max[2] / U > 0.31, 'it reaches out on all three axes');
  // a skew segment keeps the section too
  const skew = built([{ ...LIMB, w: 0.02, h: 0.02, chamfer: 0, path: [[0, 0, 0], [0.1, 0.2, 0.2]], blend: 'sharp' }]);
  const Vs = 0.02 * 0.02 * 0.3;
  assert.ok(Math.abs(volume(skew.mesh) - Vs) < Vs * 1e-6);
  assert.throws(() => built([{ ...LIMB, path: [[0, 0, 0], [0.1, 0.2]] }]), /give every point of a path in space three numbers/);
});

test('tubular sections: hex and round limbs, with collars, are one body', () => {
  const tube = built([{ ...LIMB, shape: 'round', sides: 12, w: 0.04, h: 0.04, path: [[0, 0.1], [0.4, 0.1]], blend: 'sharp' }]);
  solid(tube.mesh, 'tube');
  const Vt = 12 * Math.tan(Math.PI / 12) * 0.02 * 0.02 * 0.4; // a 12-gon with its flats on the diameter
  assert.ok(Math.abs(volume(tube.mesh) - Vt) < Vt * 1e-6, `volume ${volume(tube.mesh)} = ${Vt}`);
  const col = built([{ ...LIMB, shape: 'round', w: 0.04, h: 0.04, path: [[0, 0.1], [0.4, 0.1]], blend: 'sharp', collars: [{ t: 0.25, w: 0.005, len: 0.02 }, { t: 0.5, w: 0.008, len: 0.03 }, { t: 1, w: 0.005, len: 0.02 }] }]);
  const s = solid(col.mesh, 'tube with collars');
  assert.ok(volume(col.mesh) > volume(tube.mesh) * 1.05, 'the collars add volume');
  assert.equal(col.mesh.bounds().max[2] / U <= 0.4 + 1e-6, true, 'an end collar stays on the tube');
  assert.match(col.parts[0].notes[0], /3 collars/);
  assert.ok(s.triangles < 400);
  const hex = built([{ ...LIMB, shape: 'hex', w: 0.03, h: 0.03, path: [[0, 0], [0.2, 0], [0.2, 0.15]], collars: [{ t: 0.2, w: 0.004, len: 0.02 }] }]);
  solid(hex.mesh, 'bent hex with a collar');
  // two stacked tubes with collars joined by a body part
  const two = built([
    { id: 'upper', ...LIMB, shape: 'round', w: 0.04, h: 0.04, path: [[0, 0.1], [0.4, 0.1]], blend: 'sharp', collars: [{ t: 0.5, w: 0.006, len: 0.03 }] },
    { id: 'lower', ...LIMB, shape: 'round', w: 0.03, h: 0.03, path: [[0.05, 0.07], [0.3, 0.07]], blend: 'sharp', collars: [{ t: 0.1, w: 0.004, len: 0.02 }] },
    { type: 'body', of: ['upper', 'lower'] },
  ]);
  assert.equal(two.parts[2].join.closed, true); assert.equal(two.parts[2].join.shells, 1); assert.equal(two.parts[2].join.self_intersections, 0);
  assert.throws(() => built([{ ...LIMB, shape: 'round', path: [[0, 0], [0.2, 0]], section_at: [{ t: 0.5, shape: 'rect' }] }]), /a hex or round limb keeps its shape along the path/);
  assert.throws(() => built([{ ...LIMB, path: [[0, 0], [0.2, 0]], collars: [{ w: 0.01 }] }]), /collars\[0\] needs t 0\.\.1/);
});
