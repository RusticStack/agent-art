// T2 A/E: layered slab parts: grooves cut into slabs (H8), a part on a sloped face tilts to it (L8), 2-point open
// grooves (C11). Neutral made-up shapes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normBlueprint, validate, layerParts } from '../src/model/blueprint.js';
import { plate } from '../src/model/facet.js';

const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const ctx = { tex: (c) => ({ key: String(c), name: 't', width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) }) };
const one = (paths) => normBlueprint({ units: 'm', views: { side: { paths } } });

test('H8: a groove on a slab becomes channel cutters on the faces of the parts under it; C11: 2-point open grooves validate', () => {
  const paths = [
    { id: 'body', pts: rect(0, 0, 0.4, 0.1), depth: 0.04 },
    { id: 'seam', op: 'groove', open: true, pts: [[0.1, -0.01], [0.1, 0.11]], depth: 0.04, w: 0.004, sink: 0.002 },
    { id: 'ring', op: 'groove', pts: rect(0.2, 0.02, 0.35, 0.08), depth: [0, 0.03], w: 0.003, profile: 'u' },
  ];
  const v = validate({ units: 'm', views: { side: { paths } } });
  assert.ok(v.ok, v.problems.join('; '));
  const { parts, counts } = layerParts(one(paths), 'side');
  assert.equal(counts.groove, 2);
  const seam = parts.filter((p) => p.tag === 'seam'), ring = parts.filter((p) => p.tag === 'ring');
  assert.equal(seam.length, 2, 'a groove over a centred slab cuts both faces');
  assert.deepEqual(seam.map((p) => p.at[0]).sort(), [-0.02, 0.02]);
  for (const p of seam) { assert.equal(p.boolean, 'subtract'); assert.equal(p.target, 'body'); assert.ok(Math.abs(p.t - 0.004) < 1e-9); assert.ok(p.chamfer, 'V profile'); }
  assert.equal(ring.length, 1, 'depth [0, 0.03] picks the + face only');
  assert.equal(ring[0].holes.length, 1, 'a closed groove is a ring');
  assert.equal(ring[0].chamfer, undefined, 'U profile: straight walls');
  // the cutter is a closed plate whose width across the line is w
  const m = plate({ ...seam[0], points: seam[0].points.map(([z, y]) => [0, y, z]), toward: [1, 0, 0], plane: undefined }, ctx);
  assert.ok(m.triangles > 0);
  const bad = validate({ units: 'm', views: { side: { paths: [{ id: 'body', pts: rect(0, 0, 0.4, 0.1), depth: 0.04 }, { id: 'l', op: 'groove', pts: [[0.1, 0], [0.1, 0.1]], depth: 0.04 }] } } });
  assert.ok(!bad.ok, 'a closed groove still needs an outline');
});

test('L8: tilt:true makes a part on a sloped (tapered) face follow the slope', () => {
  const paths = [
    { id: 'body', pts: rect(0, 0, 1, 0.2), depth: 0.2, taper: [1, 0.5] },
    { id: 'pad', pts: rect(0.3, 0.05, 0.7, 0.15), on: 'body', side: '+', proud: 0.01, tilt: true },
    { id: 'flat_pad', pts: rect(0.3, 0.05, 0.7, 0.15), on: 'body', side: '+', proud: 0.01 },
  ];
  const { parts } = layerParts(one(paths), 'side');
  const pad = parts.find((p) => p.id === 'pad'), flat = parts.find((p) => p.id === 'flat_pad');
  // host face: x = 0.1 * (1 - 0.5 u); the pad's mid plane follows it (+ half its thickness)
  const xAt = (u) => pad.points.find((q) => Math.abs(q[2] - u) < 1e-9)[0];
  const face = (u) => 0.1 * (1 - 0.5 * u);
  for (const u of [0.3, 0.7]) assert.ok(Math.abs(xAt(u) - (face(u) + 0.005)) < 0.0015, `pad mid at u=${u}: ${xAt(u)} vs face ${face(u)}`);
  assert.ok(pad.toward[2] > 0.03 && pad.toward[0] > 0.9, `normal tilts toward +z: ${pad.toward}`);
  assert.equal(flat.type, 'plate');
  assert.equal(flat.toward, undefined, 'without tilt the old flat placement stays');
  const m = plate(pad, ctx);
  assert.ok(m.triangles >= 12);
  assert.throws(() => one([{ id: 'body', pts: rect(0, 0, 1, 0.2), depth: 0.2 }, { id: 'p', pts: rect(0.3, 0.05, 0.7, 0.15), on: 'body', tilt: 'yes' }]), /tilt must be true/);
});
