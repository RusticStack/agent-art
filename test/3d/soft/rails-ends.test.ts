// Ends of a rails body: a point out of the end ring, a flat cut raked with an inset rim and a
// recess (an intake mouth), a taper to a smaller section closed flat or by a point.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails } from "../../../src/core3d/soft/rails.ts";
import { faceAngles } from "../../../src/core3d/kernel/mesh/face-angles.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

/** Positions of a region's triangles' corners. */
const regionPoints = (m: RegionMesh, name: string) => {
  const r = m.regions.findIndex((x) => x.name === name);
  const out: number[][] = [];
  for (let t = 0; t < m.region.length; t++)
    if (m.region[t] === r)
      for (let k = 0; k < 3; k++) {
        const v = m.triangles[t * 3 + k];
        out.push([
          m.positions[v * 3],
          m.positions[v * 3 + 1],
          m.positions[v * 3 + 2],
        ]);
      }
  return out;
};

test("a point end: the apex out of the end ring's middle, no cap", () => {
  const b = buildRails(
    "hull",
    hullSpec({ ends: { front: { kind: "point", length: 0.8 } } }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(!b.mesh.regions.some((r) => r.name === "hull:front"));
  let zmax = -Infinity;
  for (let i = 2; i < b.mesh.positions.length; i += 3)
    zmax = Math.max(zmax, b.mesh.positions[i]);
  assert.ok(Math.abs(zmax - 4.8) < 1e-9, `${zmax}`);
  assert.match(
    b.report.join("\n"),
    /front a point 0.8 m out of the end ring's middle/,
  );
});

test("a flat cut raked with an inset rim and a recess: the mouth", () => {
  const rake = 20;
  const b = buildRails(
    "hull",
    hullSpec({
      ends: {
        front: {
          kind: "flat",
          rake,
          inset: 0.08,
          recess: 0.15,
          recess_dir: "normal",
        },
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const fa = faceAngles(b.mesh.positions, b.mesh.triangles);
  assert.ok(fa.least > 5, `least ${fa.least}`);
  // the end station's ring leans: z grows with height by tan(rake)
  const top = b.rails.at("top_centre", b.rails.stations[8])!;
  const keel = b.rails.at("keel", b.rails.stations[8])!;
  const lean = (top[2] - keel[2]) / (top[1] - keel[1]);
  assert.ok(Math.abs(lean - Math.tan((rake * Math.PI) / 180)) < 1e-9);
  // the cap (the mouth's floor) lies 0.15 m behind the rim's plane, inside it
  const floor = regionPoints(b.mesh, "hull:front");
  assert.ok(floor.length > 0);
  const n = [
    0,
    -Math.sin((rake * Math.PI) / 180),
    Math.cos((rake * Math.PI) / 180),
  ];
  const d = (p: number[]) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
  const rim = d(top);
  for (const p of floor)
    assert.ok(Math.abs(rim - d(p) - 0.15) < 1e-6, `${rim - d(p)}`);
  assert.match(
    b.report.join("\n"),
    /front raked 20 deg \(its top leaning out\); front flat with a 0.08 m rim and a mouth 0.15 m deep inside it/,
  );
});

test("a taper to a smaller section, closed flat or by a point", () => {
  const flat = buildRails(
    "hull",
    hullSpec({ ends: { rear: { kind: "taper", length: 0.5, scale: 0.5 } } }),
  );
  assert.ok(flat.mesh.check?.ok, flat.mesh.check?.message ?? "");
  const cap = regionPoints(flat.mesh, "hull:rear");
  assert.ok(cap.every((p) => Math.abs(p[2] + 4.5) < 1e-9));
  const w = Math.max(...cap.map((p) => Math.abs(p[0])));
  const w0 = Math.abs(flat.rails.at("edge", -4)![0]);
  assert.ok(Math.abs(w - 0.5 * w0) < 0.01 * w0 + 1e-9, `${w} vs ${w0}`);
  const pt = buildRails(
    "hull",
    hullSpec({
      ends: { rear: { kind: "taper", length: 0.5, scale: 0.5, then: "point" } },
    }),
  );
  assert.ok(pt.mesh.check?.ok, pt.mesh.check?.message ?? "");
  assert.ok(!pt.mesh.regions.some((r) => r.name === "hull:rear"));
  assert.match(
    pt.report.join("\n"),
    /rear tapers over 0.5 m to 0.5 of its size; then a point/,
  );
});
