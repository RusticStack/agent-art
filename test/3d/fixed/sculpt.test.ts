// Sculpt on a frozen mesh: only positions move; the falloff runs over the surface (an upper lip
// does not drag the lower one); symmetric by default; each reply says how far and where; a move
// that would cross the surface is refused with the share that stays clear. Proportion handles
// in metres solve the moves: a limb lengthened 15 % keeps its rings round.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import {
  applyFixed,
  freezeMesh,
  landmarkAt,
  regionVertices,
  ringAt,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import type { SculptStatement } from "../../../src/core3d/soft/fixed/index.ts";
import { headMesh, limbMesh } from "./shapes.ts";

const head = headMesh();
const base = freezeMesh(head.mesh).fixed;
const moveOf = (a: Float64Array, b: Float64Array, v: number) =>
  Math.hypot(
    a[v * 3] - b[v * 3],
    a[v * 3 + 1] - b[v * 3 + 1],
    a[v * 3 + 2] - b[v * 3 + 2],
  );

test("an upper-lip move does not drag the lower lip (falloff over the surface)", () => {
  const r = applyFixed(base, [
    { landmark: "upper_lip", vertex: head.upperLip },
    {
      sculpt: "move",
      where: { landmark: "upper_lip" },
      radius: 0.01,
      by: [0, 0.003, 0.002],
    },
  ]);
  const P = r.fixed.positions;
  assert.ok(moveOf(P, base.positions, head.upperLip) > 0.003);
  assert.equal(moveOf(P, base.positions, head.lowerLip), 0);
  // the reply: counts, largest with where, mean, symmetric pairs
  assert.match(
    r.report[2],
    /^move on landmark upper_lip \(symmetric, \d+ mirror pairs\): moved \d+ vertices, largest 3\.6 mm at \[.*\] m \(.+\), mean \d+\.\d mm\.$/,
  );
});

test("each operation keeps connectivity and the surface valid; symmetric by default", () => {
  const ops: SculptStatement[] = [
    {
      sculpt: "inflate",
      where: { point: head.at.left_cheek },
      radius: 0.03,
      amount: 0.004,
    },
    { sculpt: "flatten", where: { point: head.at.left_temple }, radius: 0.025 },
    {
      sculpt: "smooth",
      where: { point: head.at.nose_tip },
      radius: 0.02,
      amount: 2,
    },
    {
      sculpt: "pinch",
      where: { point: head.at.left_jaw },
      radius: 0.03,
      amount: 0.3,
    },
    {
      sculpt: "crease",
      where: {
        stroke: [
          [0.02, 0.15, 0.085],
          [0.05, 0.15, 0.07],
        ],
      },
      radius: 0.01,
      amount: 0.002,
    },
    {
      sculpt: "move",
      where: { point: head.at.left_jaw },
      radius: 0.04,
      by: [0.004, 0, 0],
    },
  ];
  for (const s of ops) {
    const r = applyFixed(base, [s]);
    const f = r.fixed;
    assert.equal(f.hash, base.hash);
    assert.ok(
      checkMesh(toRegionMesh(f)).ok,
      `${s.sculpt}: ${checkMesh(toRegionMesh(f)).message}`,
    );
    let moved = 0;
    for (let v = 0; v < f.mirror.length; v++) {
      const u = f.mirror[v];
      if (u < 0) continue;
      // exact symmetry by pairs
      assert.ok(
        Math.abs(f.positions[v * 3] + f.positions[u * 3]) < 1e-9,
        s.sculpt,
      );
      assert.ok(
        Math.abs(f.positions[v * 3 + 1] - f.positions[u * 3 + 1]) < 1e-9,
        s.sculpt,
      );
      if (moveOf(f.positions, base.positions, v) > 0) moved++;
    }
    assert.ok(moved > 0, `${s.sculpt} moved nothing`);
    assert.match(
      r.report[1],
      new RegExp(`^${s.sculpt} on .*moved \\d+ vertices, largest`),
    );
  }
  // a crease marks its line hard, and its mirror
  const c = applyFixed(base, [ops[4]]);
  assert.ok(c.fixed.hardEdges.length > base.hardEdges.length);
  assert.match(
    c.report.join("\n"),
    /crease line: \d+ edges marked hard, and its mirror/,
  );
});

test("symmetric: false moves one side only", () => {
  const f = applyFixed(base, [
    {
      sculpt: "inflate",
      where: { point: head.at.left_cheek },
      radius: 0.03,
      amount: 0.004,
      symmetric: false,
    },
  ]).fixed;
  for (let v = 0; v < f.mirror.length; v++)
    if (base.positions[v * 3] < -0.01)
      assert.equal(moveOf(f.positions, base.positions, v), 0);
});

test("a move that would cross the surface is refused with the share that stays clear", () => {
  assert.throws(
    () =>
      applyFixed(base, [
        { region: "nose", sphere: { centre: head.at.nose_tip, radius: 0.03 } },
        {
          sculpt: "move",
          where: { region: "nose" },
          radius: 0.01,
          by: [0, 0, -0.25],
        },
      ]),
    (e: Error) =>
      /would make the surface cross itself/.test(e.message) &&
      /Fix: the largest by that keeps it clear is \d+ % of the stated one/.test(
        e.message,
      ),
  );
});

test("length handle: a limb lengthened 15 % keeps its rings round", () => {
  const limb = limbMesh();
  const f0 = applyFixed(freezeMesh(limb.mesh).fixed, [
    { landmark: "top", at: limb.top },
    { landmark: "bottom", at: limb.bottom },
  ]).fixed;
  const L0 = Math.hypot(
    ...(landmarkAt(f0, "bottom").map(
      (x, i) => x - landmarkAt(f0, "top")[i],
    ) as [number, number, number]),
  );
  const r = applyFixed(f0, [
    { handle: "length", from: "top", to: "bottom", metres: L0 * 1.15 },
  ]);
  const f = r.fixed;
  const a = landmarkAt(f, "top");
  const b = landmarkAt(f, "bottom");
  const L = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  assert.ok(Math.abs(L - L0 * 1.15) < 1e-4, `${L}`);
  assert.match(
    r.report[1],
    /^length top to bottom: 0\.500 m -> 0\.575 m \(\+15\.0 %; wanted 0\.575 m\), symmetric; moved/,
  );
  // every ring: all its vertices at the same radius from the axis and the same height
  const C = 24;
  for (const row of limb.ringRows) {
    const ids = Array.from({ length: C }, (_, c) => 1 + row * C + c);
    const rad = ids.map((v) =>
      Math.hypot(f.positions[v * 3], f.positions[v * 3 + 2]),
    );
    const ys = ids.map((v) => f.positions[v * 3 + 1]);
    assert.ok(Math.max(...rad) - Math.min(...rad) < 1e-9);
    assert.ok(Math.max(...ys) - Math.min(...ys) < 1e-9);
  }
  assert.ok(checkMesh(toRegionMesh(f)).ok);
});

test("girth and width handles reach the stated metres", () => {
  const limb = limbMesh();
  const f0 = applyFixed(freezeMesh(limb.mesh).fixed, [
    { landmark: "top", at: limb.top },
    { landmark: "bottom", at: limb.bottom },
    { landmark: "mid", at: [0, -0.25, 0.05] },
  ]).fixed;
  const g0 = ringAt(f0, f0.positions, landmarkAt(f0, "mid"), [0, 1, 0]).length;
  const r = applyFixed(f0, [
    {
      handle: "girth",
      at: "mid",
      along: ["top", "bottom"],
      metres: g0 * 1.2,
      radius: 0.1,
    },
  ]);
  const g1 = ringAt(
    r.fixed,
    r.fixed.positions,
    landmarkAt(r.fixed, "mid"),
    [0, 1, 0],
  ).length;
  assert.ok(Math.abs(g1 - g0 * 1.2) < 2e-4, `${g0} -> ${g1}`);
  assert.match(r.report[1], /^girth at mid: .* \(\+20\.0 %/);

  const w = applyFixed(base, [
    { landmark: "left_cheek", at: head.at.left_cheek },
    {
      handle: "width",
      from: "right_cheek",
      to: "left_cheek",
      metres: 0.17,
      radius: 0.04,
    },
  ]);
  const lc = landmarkAt(w.fixed, "left_cheek");
  const rc = landmarkAt(w.fixed, "right_cheek");
  assert.ok(
    Math.abs(Math.hypot(lc[0] - rc[0], lc[1] - rc[1], lc[2] - rc[2]) - 0.17) <
      2e-4,
  );
  assert.ok(Math.abs(lc[0] + rc[0]) < 2e-4);
});

test("within: only the region moves", () => {
  const f = applyFixed(base, [
    {
      region: "left_side",
      plane: { point: [0, 0, 0], normal: [1, 0, 0] },
      symmetric: false,
    },
    {
      sculpt: "inflate",
      where: { point: head.at.nose_tip },
      radius: 0.05,
      amount: 0.003,
      within: "left_side",
      symmetric: false,
    },
  ]).fixed;
  const inside = new Set(regionVertices(f, "left_side"));
  for (let v = 0; v < f.mirror.length; v++)
    if (!inside.has(v)) assert.equal(moveOf(f.positions, base.positions, v), 0);
});
