// A rails body sharing two stretches: a wing ring between a mirrored hull and a pod ring, its root
// the hull's edge and chine, its tip the pod's inner side, one closed valid piece; with a blend
// each shared rail gets a rail beside it on both bodies and the fold across it is smaller.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRailsGroup,
  type RailsShare,
  type RailsSpec,
} from "../../../src/core3d/soft/rails.ts";
import { faceAngles } from "../../../src/core3d/kernel/mesh/face-angles.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

const line = (x: number, y: number, zs = [-2.5, 2.5]): Vec3[] =>
  zs.map((z) => [x, y, z] as Vec3);

const pod: RailsSpec = {
  mirror: false,
  rails: [
    { name: "in_top", points: line(2.0, 0.1) },
    { name: "out_top", points: line(2.6, 0.3) },
    { name: "out_bot", points: line(2.6, -0.4) },
    { name: "in_bot", points: line(2.0, -0.2) },
  ],
  stations: [-2.5, -1.5, -1, 0, 1, 1.5, 2.5],
};

const wing = (blend = 0): RailsSpec => {
  const b = blend ? { blend } : {};
  const shares: RailsShare[] = [
    { rail: "edge", of: "hull", from: -1, to: 1, ...b },
    {
      rail: "in_top",
      of: "pod",
      and: "in_bot",
      from: -1,
      to: 1,
      own: ["tip_top", "tip_bot"],
      ...b,
    },
  ];
  return {
    mirror: false,
    rails: [
      { name: "root_top", points: line(1.2, 0, [-1, 1]) },
      { name: "tip_top", points: line(2.0, 0.1, [-1, 1]) },
      { name: "tip_bot", points: line(2.0, -0.2, [-1, 1]) },
      { name: "root_bot", points: line(0.9, -0.25, [-1, 1]) },
    ],
    stations: [-1, 0, 1],
    shares,
  };
};

const build = (blend = 0) =>
  buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    { op: "pod", spec: pod },
    { op: "wing", spec: wing(blend) },
  ]);

test("a wing ring sharing the hull's edge and chine and the pod's inner side: one closed valid piece", () => {
  const g = build();
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const words = g.words.join("\n");
  assert.match(
    words,
    /shares: wing's first rail is hull's edge and its last hull's chine over z -1 to 1/,
  );
  assert.match(
    words,
    /shares: wing's tip_top is pod's in_top and its tip_bot pod's in_bot over z -1 to 1/,
  );
  // the pod is mirrored with the hull through the wing: two pods
  let neg = 0;
  for (let i = 0; i < g.mesh.positions.length; i += 3)
    if (g.mesh.positions[i] < -2.5) neg++;
  assert.ok(neg > 0, "the pod's mirror copy");
  const w = g.bodies[2];
  const rep = w.report.join("\n");
  assert.match(rep, /mirrored with hull/);
  assert.match(
    rep,
    /folds across the shared rails \(between the two bodies' faces, least \/ median \/ most\): hull's edge [\d.]+ \/ [\d.]+ \/ [\d.]+ deg; hull's chine .*; pod's in_top .*; pod's in_bot/,
  );
});

/** Largest fold across hull's edge from the wing's reply. */
const edgeFold = (rep: string) =>
  Number(/hull's edge [\d.]+ \/ [\d.]+ \/ ([\d.]+) deg/.exec(rep)![1]);

test("a blend: a rail beside each shared rail on both bodies, the fold across it smaller, still one valid piece", () => {
  const plain = build();
  const g = build(0.15);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  assert.equal(g.mesh.check?.pieces, 1);
  const [h, p, w] = g.bodies;
  assert.ok(h.rails.names.includes("blend_edge_wing"), h.rails.names.join());
  assert.ok(h.rails.names.includes("blend_chine_wing"));
  assert.ok(p.rails.names.includes("blend_in_top_wing"));
  assert.ok(w.rails.names.includes("blend_root_top_hull"));
  assert.ok(w.rails.names.includes("blend_tip_top_pod"));
  assert.match(g.words.join("\n"), /blend: hull's edge with wing's root_top/);
  const before = edgeFold(plain.bodies[2].report.join("\n"));
  const after = edgeFold(w.report.join("\n"));
  assert.ok(after < before - 5, `fold ${before} -> ${after} deg`);
  // outside the stretch the blend rail runs together with the shared rail
  const z = h.rails.stations.find((q) => q > 1.5)!;
  const a = h.rails.at("edge", z)!;
  const b = h.rails.at("blend_edge_wing", z)!;
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9);
  const fa = faceAngles(g.mesh.positions, g.mesh.triangles);
  assert.ok(fa.least > 1, `least ${fa.least}`);
});
