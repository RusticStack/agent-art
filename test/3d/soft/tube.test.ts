// A tube along a path: a pipe with three bends (each ring in the plane halfway between its runs, a
// clean mitre; the radius changing along it), a closed ring, a bend too tight refused with the
// radius that fits, and an open loop standing on a rails hull welded into it in a craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTube } from "../../../src/core3d/soft/tube.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

test("a pipe with three bends: mitred rings halfway between the runs, the radius changing", () => {
  const path: Vec3[] = [
    [0, 0, 0],
    [0, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
    [1, 1, 2],
  ];
  const radius = [0.05, 0.06, 0.07, 0.06, 0.05];
  const b = buildTube("pipe", { path, radius, facets: 8, material: "brass" });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const F = 8;
  const P = (v: number): Vec3 => [
    b.mesh.positions[v * 3],
    b.mesh.positions[v * 3 + 1],
    b.mesh.positions[v * 3 + 2],
  ];
  for (let i = 1; i <= 3; i++) {
    const n = unit(
      [0, 1, 2].map(
        (k) =>
          unit(sub(path[i], path[i - 1]))[k] +
          unit(sub(path[i + 1], path[i]))[k],
      ) as Vec3,
    );
    for (let k = 0; k < F; k++) {
      const q = P(i * F + k);
      assert.ok(
        Math.abs(dot(sub(q, path[i]), n)) < 1e-9,
        `ring ${i} off its mid plane`,
      );
      // across the run the ring keeps the radius (a 90 deg mitre stretches it by sqrt 2 at most)
      const d = Math.hypot(...sub(q, path[i]));
      assert.ok(d >= radius[i] - 1e-9 && d <= radius[i] * Math.SQRT2 + 1e-9);
    }
  }
  assert.match(
    b.report[0],
    /pipe: tube along 5 points \(4 m\), radius 0\.05 to 0\.07 m, 8 facets round; bends mitred \(deg\): 90 at point 2, 90 at point 3, 90 at point 4; ends flat; \d+ triangles, valid/,
  );
  assert.ok(b.mesh.regions.some((r) => r.name === "pipe:tube~brass"));
});

test("a closed ring of tube, and round ends", () => {
  const ring: Vec3[] = Array.from({ length: 10 }, (_, k) => {
    const a = (2 * Math.PI * k) / 10;
    return [Math.cos(a), 0.3 * Math.sin(2 * a), Math.sin(a)] as Vec3;
  });
  const b = buildTube("ring", { path: ring, closed: true, radius: 0.08 });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.equal(b.mesh.triangles.length / 3, 10 * 8 * 2);
  const r = buildTube("rod", {
    path: [
      [0, 0, 0],
      [0.4, 0.2, 1],
    ],
    radius: 0.05,
    ends: "round",
  });
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.match(r.report[0], /ends round/);
});

test("a bend too tight for the radius is refused with a radius that fits", () => {
  assert.throws(
    () =>
      buildTube("pipe", {
        path: [
          [0, 0, 0],
          [0, 0, 0.1],
          [0.1, 0, 0],
        ],
        radius: 0.2,
      }),
    /at path point 2 .* the bend turns 135 deg; .* Fix: a radius under 0\.02\d* m there/s,
  );
});

test("an open loop of tube standing on a rails hull, welded into it, is one valid piece", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "tube" }).doc);
  // a handle shape: both feet sunk into the hull's top, the bar standing 0.25 m over it
  const loop: Vec3[] = [
    [0.55, 0.3, -1.6],
    [0.6, 0.62, -1.2],
    [0.6, 0.66, 0.2],
    [0.55, 0.32, 0.6],
  ];
  const r = buildCraft(
    "craft",
    {
      bodies: [
        { name: "hull", kind: "rails", spec: hullSpec() as never },
        {
          name: "fin",
          kind: "tube",
          mirror: true,
          weld: { into: "hull" },
          spec: { path: loop, radius: 0.05, facets: 8 } as never,
        },
      ],
      join: true,
      compare: "none",
    },
    { refs, kernel: k },
  );
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.equal(r.mesh.check?.pieces, 1);
  const text = r.report.join("\n");
  assert.match(text, /fin \(tube, mirrored\): valid, 60 triangles/);
  assert.match(text, /seams: seam\.hull\.fin [\d.]+ m; seam\.hull\.fin\.m/);
});
