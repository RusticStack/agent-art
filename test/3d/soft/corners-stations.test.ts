// corners_from groups single lifted points into stations along the body's axis by a found or
// stated tolerance, reports the groups, and names a point that lies between two stations; no
// station needs its z restated by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { groupStations } from "../../../src/core3d/soft/through.ts";

type V3 = [number, number, number];

// three stations of a pod-like body, each point's z off by up to 0.12 m (lifting noise)
const pts: Record<string, V3> = {
  f1: [0.2, 0.3, 2.05],
  f2: [0.6, 0.3, 1.94],
  f3: [0.7, -0.1, 2.1],
  f4: [0.2, -0.2, 1.98],
  m1: [0.15, 0.4, 0.06],
  m2: [0.65, 0.4, -0.08],
  m3: [0.75, -0.15, 0.1],
  m4: [0.15, -0.25, -0.04],
  r1: [0.25, 0.25, -1.9],
  r2: [0.55, 0.25, -2.07],
  r3: [0.6, -0.05, -2.02],
  r4: [0.25, -0.15, -1.95],
};

test("points with uneven z make three stations, found from the gaps and reported", () => {
  const b = buildSkin("pod", {
    corners_from: Object.keys(pts),
    points: pts,
    mirror: false,
    sections: [],
  });
  const line = b.report.find((l) =>
    /corners_from: 3 stations from 12 points/.test(l),
  );
  assert.ok(line, b.report.join("\n"));
  assert.match(line!, /found from the gaps/);
  assert.match(line!, /z -1\.9[89] m: r[1-4], r[1-4], r[1-4], r[1-4]/);
  assert.equal(b.mesh.check?.ok ?? true, true);
});

test("a point between two stations is named; a stated tolerance is used as stated", () => {
  const g = groupStations([
    ...Object.entries(pts).map(([name, p]) => ({ name, z: p[2] })),
    { name: "odd", z: 1.2 },
  ]);
  assert.deepEqual(
    g.between.map((b) => b.name),
    ["odd"],
  );
  assert.equal(g.between[0].alone ?? false, g.groups.length === 4);
  const s = groupStations(
    Object.entries(pts).map(([name, p]) => ({ name, z: p[2] })),
    0.05,
  );
  assert.equal(s.found, false);
  assert.ok(s.groups.length > 3, JSON.stringify(s.groups.map((x) => x.z)));
});
