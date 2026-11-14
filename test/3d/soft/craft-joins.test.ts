// Joins that hold on the generated craft: traced front and rear sections (one point set, blended
// point to point), a crease on the plan's edge set above its neighbours, an intake ring from an end
// section that is not star shaped, sliver shells of no volume left out of a union, a body welded
// into a body that is not valid left out with it, and the seeded method on a large mesh.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { blendHalf, commonHalves } from "../../../src/core3d/soft/fromviews.ts";
import { dropSliverShells } from "../../../src/core3d/soft/join.ts";
import { weldedInto } from "../../../src/core3d/soft/craft.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "joins-")), {
  origin: true,
  v3: true,
});

test("hull with sections traced in the front and the rear view: valid, with and without its bump", () => {
  for (const bumps of [
    [],
    [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
  ]) {
    const b = buildFromViews(
      "hull",
      {
        plan: "top_hull",
        profile: "left_hull",
        section: { front: "front_hull", rear: "back_hull" },
        bumps,
      },
      { refs: set.refs },
    );
    assert.ok(b.mesh.check?.ok, b.report.slice(0, 2).join("\n"));
  }
});

test("front and rear halves go on one point set and blend point to point", () => {
  const a = {
    pts: [
      [0, 1],
      [1, 0.5],
      [0, 0],
    ] as [number, number][],
    names: ["top", "s1", "keel"],
  };
  const b = {
    pts: [
      [0, 1],
      [0.6, 0.9],
      [1, 0.2],
      [0, 0],
    ] as [number, number][],
    names: ["top", "s1", "s2", "keel"],
  };
  const [ca, cb] = commonHalves(a, b);
  assert.deepEqual(ca.names, cb.names);
  const m = blendHalf(ca, cb, 0.5);
  // as many points as each end: the rows at the two ends and between them join one to one
  assert.equal(m.pts.length, ca.pts.length);
  assert.deepEqual(m.names, ca.names);
});

test("pod with traced front and rear sections, a crease on the plan's edge set high and an intake: valid", () => {
  const b = buildFromViews(
    "pod",
    {
      plan: "top_pod",
      profile: "left_pod",
      centre: "own",
      section: { front: "front_pod", rear: "back_pod" },
      creases: [
        {
          name: "shoulder",
          top: "top_pod",
          side: { offset_from: "left_pod", by: -0.12 },
        },
      ],
      ends: { front: { outline: "front_intake", depth: -0.3 } },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.slice(0, 3).join("\n"));
});

/** A closed box (12 triangles) from lo to hi, region `name`. */
function box(lo: number[], hi: number[], base = 0) {
  const P: number[] = [];
  for (let i = 0; i < 8; i++)
    P.push(i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]);
  const F = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const T: number[] = [];
  for (const [a, b, c, d] of F)
    T.push(a + base, b + base, c + base, a + base, c + base, d + base);
  return { P, T };
}

test("a union's shell of no volume where two bodies graze is left out, a small real piece is not", () => {
  const big = box([0, 0, 0], [1, 1, 1]);
  // a flat shell: a box 1 cm by 1 cm and 0.001 mm thick (no volume to speak of)
  const flat = box([2, 0, 0], [2.01, 0.01, 0.000001], 8);
  // a real small piece: 3 cm cube
  const cube = box([3, 0, 0], [3.03, 0.03, 0.03], 16);
  const regionNames = ["a:body", "b:body", "c:body"];
  const m = makeMesh({
    positions: [...big.P, ...flat.P, ...cube.P],
    triangles: [...big.T, ...flat.T, ...cube.T],
    region: [...big.T, ...flat.T, ...cube.T]
      .filter((_, i) => i % 3 === 0)
      .map((_, t) => (t < 12 ? 0 : t < 24 ? 1 : 2)),
    regionNames,
  });
  const r = dropSliverShells(m, (n) => n.slice(0, n.indexOf(":")));
  assert.equal(r.dropped.length, 1);
  assert.deepEqual(r.dropped[0].bodies, ["b"]);
  assert.equal(r.mesh.triangles.length / 3, 24);
  assert.ok(checkMesh(r.mesh, { pieces: 2 }).ok);
});

test("bodies welded into a body that is not valid are left out of the join with it", () => {
  const out = weldedInto(
    [
      { name: "pod" },
      { name: "noz1", weld: { into: "pod" } },
      { name: "cap", weld: { into: "noz1" } },
      { name: "wing", weld: { into: "hull" } },
    ],
    ["pod"],
  );
  assert.deepEqual(out, ["noz1", "cap"]);
});
