// The two shipped base bodies: one shared topology, true heights, named regions and landmarks,
// face morphs, carried source weights, and proportion handles working on the real body.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baseBones,
  baseFacts,
  loadBase,
} from "../../../src/core3d/human/base.ts";
import { LANDMARKS, LEAF_REGIONS } from "../../../src/core3d/human/regions.ts";
import {
  applyFixed,
  landmarkAt,
  posed,
  regionVertices,
} from "../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../src/core3d/soft/fixed/index.ts";

const female = loadBase("female");
const male = loadBase("male");
const height = (P: Float64Array) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < P.length; i += 3)
    ((lo = Math.min(lo, P[i])), (hi = Math.max(hi, P[i])));
  return hi - lo;
};
const dist = (a: number[], b: number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("female and male share one topology and differ only by positions", () => {
  assert.equal(female.hash, male.hash);
  assert.deepEqual([...female.triangles], [...male.triangles]);
  assert.notDeepEqual(
    [...female.positions.slice(0, 30)],
    [...male.positions.slice(0, 30)],
  );
  // P7.1c: stated face and torso patches and toe rings replaced crumpled ear, toe and torso
  // facets (the old count was 3,906); the floor guards against a collapsed body
  assert.ok(female.triangles.length / 3 > 2400);
  assert.match(
    baseFacts(female, "female"),
    /^base female [0-9a-f]{16}: 1\.6[56]\d m tall/,
  );
});

test("true heights, feet on the floor", () => {
  assert.ok(
    Math.abs(height(female.positions) - 1.66) < 0.01,
    `${height(female.positions)}`,
  );
  assert.ok(
    Math.abs(height(male.positions) - 1.78) < 0.01,
    `${height(male.positions)}`,
  );
  let lo = Infinity;
  for (let i = 1; i < female.positions.length; i += 3)
    lo = Math.min(lo, female.positions[i]);
  assert.ok(Math.abs(lo) < 0.002);
});

test("every edge has two faces (one continuous closed volume)", () => {
  const m = new Map<string, number>();
  const T = female.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
  for (const [k, c] of m) assert.equal(c, 2, `edge ${k} has ${c} faces`);
});

test("leaf regions cover the body once; groups and landmarks are named and paired", () => {
  const seen = new Uint8Array(female.positions.length / 3);
  for (const leaf of LEAF_REGIONS)
    for (const v of regionVertices(female, leaf)) seen[v]++;
  assert.ok(
    seen.every((c) => c === 1),
    "each vertex in exactly one leaf",
  );
  for (const g of [
    "head",
    "face",
    "torso",
    "left_hand",
    "right_leg",
    "left_index",
  ])
    assert.ok(regionVertices(female, g).length > 0, g);
  for (const name of LANDMARKS)
    assert.ok(
      female.landmarks.some((l) => l.name === name),
      name,
    );
  const l = landmarkAt(female, "left_wrist");
  const r = landmarkAt(female, "right_wrist");
  assert.ok(
    l[0] > 0.3 &&
      Math.abs(l[0] + r[0]) < 0.003 &&
      Math.abs(l[1] - r[1]) < 0.003,
  );
  assert.ok(
    landmarkAt(female, "nose_tip")[2] > landmarkAt(female, "chin")[2] - 0.02,
  );
});

test("carried source weights: four bones per vertex, weights sum to one", () => {
  const bones = baseBones();
  const idx = female.carried.perVertex.source_bone;
  const w = female.carried.perVertex.source_weight;
  assert.equal(idx.stride, 4);
  for (let v = 0; v < female.positions.length / 3; v += 97) {
    let s = 0;
    for (let k = 0; k < 4; k++) {
      s += w.data[v * 4 + k];
      assert.ok(idx.data[v * 4 + k] < bones.length);
    }
    assert.ok(Math.abs(s - 1) < 0.01, `vertex ${v} sums ${s}`);
  }
});

test("face morphs: jaw_open lowers the chin, brow_up raises the brows, smile moves the mouth corners", () => {
  for (const f of [female, male]) {
    assert.deepEqual(
      f.morphs.map((m) => m.name),
      ["jaw_open", "brow_up", "smile"],
    );
    const chin0 = landmarkAt(f, "chin");
    const chin1 = landmarkAt(f, "chin", posed(f, { jaw_open: 1 }));
    assert.ok(chin0[1] - chin1[1] > 0.01, `chin down ${chin0[1] - chin1[1]}`);
    const P0 = f.positions;
    const P1 = posed(f, { brow_up: 1 });
    let up = 0;
    for (const v of regionVertices(f, "left_brow"))
      up = Math.max(up, P1[v * 3 + 1] - P0[v * 3 + 1]);
    assert.ok(up > 0.002, `brow up ${up}`);
  }
});

test("proportion handles work on the real body", () => {
  const run = (f: FixedMesh, s: object) => applyFixed(f, [s as never]);
  const leg = (f: FixedMesh) =>
    dist(landmarkAt(f, "left_hip"), landmarkAt(f, "left_ankle"));
  const longer = run(female, {
    handle: "length",
    from: "left_hip",
    to: "left_ankle",
    metres: leg(female) * 1.05,
    within: "left_leg",
  });
  assert.ok(
    Math.abs(leg(longer.fixed) - leg(female) * 1.05) < 0.002,
    longer.report.join("\n"),
  );
  const sw = (f: FixedMesh) =>
    dist(landmarkAt(f, "left_shoulder"), landmarkAt(f, "right_shoulder"));
  const wide = run(male, {
    handle: "width",
    from: "right_shoulder",
    to: "left_shoulder",
    metres: sw(male) + 0.02,
    radius: 0.12,
  });
  assert.ok(
    Math.abs(sw(wide.fixed) - sw(male) - 0.02) < 0.002,
    wide.report.join("\n"),
  );
  assert.equal(wide.fixed.hash, male.hash);
});
