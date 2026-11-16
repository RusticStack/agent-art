// Weight transfer from a body to a shell near it: closest surface point within a reach, a normal
// test so a sleeve's side facing the chest does not take chest weights, vertices beyond reach
// counted and filled; rigid pieces take one bone.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSkeleton,
  checkWeights,
  shareOf,
  transferWeights,
} from "../../../src/core3d/rig/index.ts";
import type { Weights } from "../../../src/core3d/rig/index.ts";
import { tube } from "./rigshapes.ts";

/** Two tubes along x: an arm at y = 0 and a chest at y = -0.12, both radius 0.04. */
function body() {
  const a = tube(0.6, 0.04, 25, 16);
  const c = tube(0.6, 0.04, 25, 16);
  const na = a.positions.length / 3;
  const positions = new Float64Array(a.positions.length * 2);
  positions.set(a.positions);
  for (let i = 0; i < c.positions.length; i += 3)
    positions.set(
      [c.positions[i], c.positions[i + 1] - 0.12, c.positions[i + 2]],
      a.positions.length + i,
    );
  const triangles = new Uint32Array(a.triangles.length * 2);
  triangles.set(a.triangles);
  for (let i = 0; i < c.triangles.length; i++)
    triangles[a.triangles.length + i] = c.triangles[i] + na;
  const nv = positions.length / 3;
  const joints = new Int16Array(nv * 4).fill(-1);
  const shares = new Float64Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    joints[v * 4] = v < na ? 0 : 1;
    shares[v * 4] = 1;
  }
  return {
    mesh: { positions, triangles },
    weights: { joints, shares } as Weights,
  };
}

const sk = () =>
  buildSkeleton({
    bones: [
      { name: "arm", head: [0, 0, 0], tail: [0.6, 0, 0] },
      { name: "chest", head: [0, -0.12, 0], tail: [0.6, -0.12, 0] },
    ],
  }).skeleton;

test("transfer: the normal test keeps chest weights off the sleeve's side facing the chest", () => {
  const b = body();
  const sleeve = tube(0.5, 0.07, 21, 24);
  const r = transferWeights(b.mesh, b.weights, sleeve, sk(), { reach: 0.06 });
  const nv = sleeve.positions.length / 3;
  assert.deepEqual(checkWeights(r.weights, nv, 2), []);
  let chest = 0;
  for (let v = 0; v < nv; v++)
    chest = Math.max(chest, shareOf(r.weights, v, 1));
  assert.ok(chest < 0.02, `chest share on the sleeve ${chest}`);
  assert.ok(r.refused > 0);
  assert.match(
    r.reply,
    /^transfer: \d+ shell vertices from the body within 0\.06 m, normal test 60 degrees; farthest used \d+\.\d mm/,
  );
  assert.match(
    r.reply,
    /\d+ nearest body points were turned away by the normal test/,
  );
  // without the test the underside takes the chest
  const off = transferWeights(b.mesh, b.weights, sleeve, sk(), {
    reach: 0.06,
    normalAngle: 180,
  });
  let chestOff = 0;
  for (let v = 0; v < nv; v++)
    chestOff = Math.max(chestOff, shareOf(off.weights, v, 1));
  assert.ok(chestOff > 0.5, `without the test ${chestOff}`);
});

test("transfer: vertices beyond reach are counted and filled from their neighbours; a rigid piece takes one bone", () => {
  const b = body();
  // a sleeve that flares sideways: its far end stands up to 0.1 m off the arm, beyond a 0.05 m reach
  const sleeve = tube(0.5, 0.06, 21, 24);
  for (let v = 0; v < sleeve.positions.length / 3; v++) {
    const x = sleeve.positions[3 * v];
    const k = 1 + Math.max(0, (x - 0.3) / 0.2) * 0.67;
    sleeve.positions[3 * v + 2] *= k;
  }
  const r = transferWeights(b.mesh, b.weights, sleeve, sk(), { reach: 0.05 });
  assert.ok(r.beyond > 10, `${r.beyond} beyond`);
  assert.match(
    r.reply,
    new RegExp(
      `${r.beyond} vertices beyond reach \\(or facing away from every body point within it\\): filled from their neighbours`,
    ),
  );
  const nv = sleeve.positions.length / 3;
  assert.deepEqual(checkWeights(r.weights, nv, 2), []);
  for (let v = 0; v < nv; v++)
    assert.ok(
      shareOf(r.weights, v, 0) > 0.98,
      `vertex ${v} at ${[...sleeve.positions.slice(3 * v, 3 * v + 3)]}: arm ${shareOf(r.weights, v, 0)}`,
    );
  const rigid = transferWeights(b.mesh, b.weights, sleeve, sk(), {
    rigid: "chest",
  });
  assert.match(rigid.reply, /rigid piece, \d+ vertices wholly to chest/);
  assert.equal(shareOf(rigid.weights, 5, 1), 1);
});
