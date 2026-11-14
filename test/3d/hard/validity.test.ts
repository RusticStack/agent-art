// Validity that does not change: a joined part shares library faces and edges with its inputs.
// Reading an input (faces, edges, a mesh at 0.1 mm) leaves mesh data on those shared faces and
// edges, and the library's check reads it. Every input is measured in every order; the
// union's closedness, volume, face count and validity, and each input's, stay as they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();

const poly = (pts: [number, number][]): LoopSpec =>
  ({
    start: pts[0]!,
    segments: [...pts.slice(1), pts[0]!].map((to) => ({ to })),
  }) as LoopSpec;

/** Three overlapping bodies with different across shapes, made fresh. */
function inputs(): Part[] {
  return [
    buildProfile(cad, "a", {
      outline: poly([
        [0, 0],
        [0.08, 0],
        [0.08, 0.03],
        [0.072, 0.034],
        [0, 0.034],
      ]),
      width: 0.03,
      across: { round: 0.004 },
    }),
    buildProfile(cad, "b", {
      outline: poly([
        [0.01, -0.04],
        [0.03, -0.04],
        [0.034, 0.005],
        [0.012, 0.005],
      ]),
      width: 0.024,
      across: { chamfer: 0.002 },
    }),
    buildProfile(cad, "c", {
      outline: poly([
        [0.05, 0.02],
        [0.1, 0.02],
        [0.1, 0.028],
        [0.05, 0.028],
      ]),
      width: 0.012,
      across: "flat",
    }),
  ];
}

const read = (p: Part) => {
  p.names();
  p.edges({});
  p.edges({ convexity: "convex" });
  for (const n of p.names().slice(0, 4)) p.faceMeasure(n);
  p.mesh(0.0001, 0.2);
  p.mesh(0.00002, 0.1);
  return p.measure();
};

const state = (p: Part) => {
  const m = p.measure();
  return {
    closed: m.closed,
    solids: m.solids,
    faces: m.faces,
    volume: Number(m.volume.toExponential(9)),
  };
};

const orders = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

test("a union stays valid, closed and the same after its inputs are read in every order", () => {
  for (const order of orders) {
    const ins = inputs();
    // the union shares the inputs' library faces and edges (copies share them too)
    const u = ins[0]!.copy();
    u.join(ins[1]!.copy());
    u.join(ins[2]!.copy());
    const u0 = state(u);
    const i0 = ins.map(state);
    assert.ok(u0.closed && u0.solids === 1, "union closed when made");
    for (const k of order) {
      read(ins[k]!);
      assert.deepEqual(
        state(u),
        u0,
        `union after reading input ${k} (order ${order})`,
      );
    }
    ins.forEach((p, k) => assert.deepEqual(state(p), i0[k], `input ${k}`));
    // and the other way: reading the union leaves every input as it was
    read(u);
    ins.forEach((p, k) =>
      assert.deepEqual(state(p), i0[k], `input ${k} after reading the union`),
    );
    u.dispose();
    for (const p of ins) p.dispose();
  }
});

test("a mesh left on a part by the library does not decide its validity", () => {
  const [a] = inputs();
  const s = (a as unknown as { shape: Parameters<typeof cad.mesh>[0] }).shape;
  cad.mesh(s, 0.00002, 0.1);
  assert.equal(a!.measure().closed, true);
  cad.clean(s);
  assert.equal(cad.isValid(s), true);
  a!.dispose();
});
