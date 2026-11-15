// A lip where a pod meets a swept wing: the shared edge, past each end of the shared stretch, runs on
// along the pod's side as a rounded lip over a recess and shrinks back into the side (quads, never
// one point); a run-out that ends on a short stretch of the side instead of one point; and the
// warning when a run-out moves the host's edge far off where the host states it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRailsGroup,
  type RailsShare,
  type RailsSpec,
} from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";

const ZS = [-3, -2, -1.5, -1, 0, 1, 1.5, 2, 3];
/** The wing's half span: 1.2 m over the shared stretch, swept in beyond it. */
const half = (z: number) =>
  Math.abs(z) <= 1 ? 1.2 : Math.max(0.5, 1.2 - 0.9 * (Math.abs(z) - 1));
const wing: RailsSpec = {
  rails: [
    { name: "top", points: ZS.map((z) => [0, 0.25, z] as Vec3) },
    { name: "wing_top", points: ZS.map((z) => [half(z), 0.1, z] as Vec3) },
    { name: "wing_bot", points: ZS.map((z) => [half(z), -0.1, z] as Vec3) },
    { name: "keel", points: ZS.map((z) => [0, -0.25, z] as Vec3) },
  ],
  stations: ZS,
};
const ln = (x: number, y: number): Vec3[] =>
  [-3, 3].map((z) => [x, y, z] as Vec3);
const pod = (share: Partial<RailsShare>): RailsSpec => ({
  mirror: false,
  rails: [
    { name: "inner", points: ln(1.2, 0.1) },
    { name: "in_top", points: ln(1.25, 0.35) },
    { name: "out_top", points: ln(1.8, 0.35) },
    { name: "out_bot", points: ln(1.8, -0.5) },
    { name: "in_bot", points: ln(1.25, -0.5) },
    { name: "inner_low", points: ln(1.2, -0.1) },
  ],
  stations: [-3, -2, -1, 0, 1, 2, 3],
  shares: { rail: "wing_top", of: "hull", from: -1, to: 1, ...share },
});
const build = (share: Partial<RailsShare>) =>
  buildRailsGroup([
    { op: "hull", spec: wing },
    { op: "pod", spec: pod(share) },
  ]);

/** Distance of p from the line through a and b, across the body (x, y). */
const offLine = (p: Vec3, a: Vec3, b: Vec3) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.hypot(dx, dy);
};

test("a lip on a share: past each end the edge runs on along the pod's side as a rounded lip over a recess, shrinking into the side in quads; one valid piece", () => {
  const lip = { overhang: 0.06, radius: 0.04, recess: 0.05, length: 0.5 };
  const g = build({ lip });
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const words = g.words.join("\n");
  assert.match(
    words,
    /lip: hull's wing_top and pod's inner end at z -1 and z 1 in a lip standing 0.06 m out of pod's side, its nose 0.04 m in radius in 3 facets, over a recess 0.05 m deep/,
  );
  const [h, p] = g.bodies;
  for (const k of [1, 2, 3, 4, 5, 6]) {
    assert.ok(
      h.rails.names.includes(`lip_wing_top_${k}`),
      h.rails.names.join(),
    );
    assert.ok(p.rails.names.includes(`lip_inner_${k}`), p.rails.names.join());
  }
  const at = (r: string, z: number) => p.rails.at(r, z)!;
  // the lip stands at full size a quarter of its length past the end (z 1.125)
  const z = 1.125;
  const U = at("inner", z);
  const L = at("inner_low", z);
  const nose = at("lip_inner_2", z); // the nose's middle (3 facets: 60, 120 deg)
  assert.ok(
    Math.abs(offLine(nose, U, L) - 0.06 * Math.sin(Math.PI / 3)) < 1e-6,
    `nose ${offLine(nose, U, L)}`,
  );
  assert.ok(
    nose[0] < 1.2 - 0.05,
    `nose stands out toward the wing: x ${nose[0]}`,
  );
  const floor = at("lip_inner_5", z);
  assert.ok(Math.abs(floor[0] - (1.2 + 0.05)) < 1e-6, `recess x ${floor[0]}`);
  // at the stretch's end and a length past it the lip lies in the side, its points apart
  for (const zz of [1, 1.5, -1, -1.5]) {
    const u = at("inner", zz);
    const l = at("inner_low", zz);
    let prev = u;
    for (let k = 6; k >= 1; k--) {
      const q = at(`lip_inner_${k}`, zz);
      assert.ok(offLine(q, u, l) < 1e-9, `z ${zz} lip_inner_${k} on the side`);
      assert.ok(Math.hypot(q[0] - prev[0], q[1] - prev[1]) > 1e-3);
      prev = q;
    }
  }
  // no cell of the lip is a triangle where rails run together (no fan to one point)
  assert.equal(g.tris.filter((t) => t.merged && !t.drop).length, 0);
  // the same rails on the wing at the shared stations (the same vertices)
  assert.deepEqual(
    h.rails.at("lip_wing_top_3", 1),
    p.rails.at("lip_inner_3", 1),
  );
});

test("a lip with its recess in its own material, at the front only, after a run-out", () => {
  const g = build({
    lip: {
      overhang: 0.05,
      radius: 0.03,
      recess: 0.04,
      length: 0.4,
      at: "front",
      material: "shadow",
    },
    runout: { length: 0.6, facets: 3 },
  });
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.match(
    g.words.join("\n"),
    /ending on the lip's [\d.]+ m of pod's side at z 1.6/,
  );
  assert.match(g.words.join("\n"), /the recess in shadow/);
  const shadow = [...g.mesh.regions].filter((r) => r.name.endsWith("~shadow"));
  assert.ok(shadow.length >= 3, g.mesh.regions.map((r) => r.name).join());
  // nothing at the rear end
  assert.match(g.words.join("\n"), /end at z 1.6 in a lip/);
});

test('a run-out ends on a short stretch of the sharer\'s side, not one point; "end": "point" keeps one point; a long run-out warns how far it moved the host\'s edge', () => {
  const g = build({ runout: { length: 0.6, facets: 3 } });
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  const [h] = g.bodies;
  const a = h.rails.at("wing_top", 1.6)!;
  const b = h.rails.at("wing_bot", 1.6)!;
  // a quarter of the shared face (0.2 m) by default
  assert.ok(Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1]) - 0.05) < 1e-6);
  assert.equal(g.tris.filter((t) => t.merged && !t.drop).length, 0);
  assert.match(
    g.words.join("\n"),
    /to 0.05 m of pod's side .* "end": "point" for one point/,
  );
  const pt = build({ runout: { length: 0.6, facets: 3, end: "point" } });
  assert.ok(pt.mesh.check?.ok);
  const a2 = pt.bodies[0].rails.at("wing_top", 1.6)!;
  const b2 = pt.bodies[0].rails.at("wing_bot", 1.6)!;
  assert.ok(Math.hypot(a2[0] - b2[0], a2[1] - b2[1]) < 1e-9);
  // the wing sweeps in past z 1, so carrying its edge on along the pod moves it off its own plan
  assert.match(
    g.words.join("\n"),
    /warning: the run-out moves hull's edge up to 0\.5\d* m off where hull states it \(z 1\.6\)/,
  );
});
