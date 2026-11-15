// Shapes on an end's face: a disc set in with a rim and slats on its floor (a round housing's
// rear), slats across a flat end inset from its edge at an angle, a disc standing out, and a disc
// too large for the face refused with the radius that fits. Generated bodies only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec } from "./railshull.ts";

/** A round housing off the centre line: 12 rails round a circle, z from -1 to 1. */
const housing = (ends: RailsSpec["ends"]): RailsSpec => {
  const zs = [-1, -0.5, 0, 0.5, 1];
  return {
    mirror: false,
    rails: Array.from({ length: 12 }, (_, k) => {
      const t = (2 * Math.PI * k) / 12;
      return {
        name: `r${k}`,
        points: zs.map(
          (z) => [1 + 0.5 * Math.cos(t), 0.5 * Math.sin(t), z] as Vec3,
        ),
      };
    }),
    stations: zs,
    ends,
  } as RailsSpec;
};
type M = {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  region: ArrayLike<number>;
  regions: { name: string }[];
};
const regionTris = (m: M) => {
  const out = new Map<string, number>();
  for (let t = 0; t < m.region.length; t++) {
    const n = m.regions[m.region[t]].name;
    out.set(n, (out.get(n) ?? 0) + 1);
  }
  return out;
};
/** The z of every corner of the triangles in the region named `name` (its material left off). */
const zsOf = (m: M, name: string) => {
  const out: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (m.regions[m.region[t]].name.split("~")[0] === name)
      for (let k = 0; k < 3; k++)
        out.push(m.positions[m.triangles[t * 3 + k] * 3 + 2]);
  return out;
};

test("a round housing's rear: a disc sunk with a rim round it and slats on its floor", () => {
  const b = buildRails(
    "pod",
    housing({
      rear: {
        kind: "flat",
        disc: {
          radius: 0.36,
          depth: 0.04,
          rim: { width: 0.05, height: 0.02, material: "steel" },
          material: "dark",
        },
        slats: { count: 5, width: 0.06, depth: 0.03, material: "black" },
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const regs = regionTris(b.mesh);
  assert.ok(regs.get("pod:rear.disc~dark")! > 0);
  assert.ok(regs.get("pod:rear.disc_rim~steel")! > 0);
  assert.ok(regs.get("pod:rear.slats~black")! > 0);
  // the rim stands 0.02 out of the face at z -1; the disc floor 0.04 under the rim's foot
  const rim = zsOf(b.mesh, "pod:rear.disc_rim");
  assert.ok(Math.abs(Math.min(...rim) - -1.02) < 1e-9, `${Math.min(...rim)}`);
  const disc = zsOf(b.mesh, "pod:rear.disc");
  assert.ok(Math.abs(Math.max(...disc) - -0.96) < 1e-9);
  assert.ok(Math.abs(Math.min(...disc) - -1.02) < 1e-9);
  const sl = zsOf(b.mesh, "pod:rear.slats");
  assert.ok(Math.abs(Math.max(...sl) - -0.93) < 1e-9);
  const text = b.report.join("\n");
  assert.match(
    text,
    /pod rear: a disc 0\.36 m in radius sunk 0\.04 m, a rim 0\.05 m wide round it standing 0\.02 m/,
  );
  assert.match(
    text,
    /pod rear: 5 slats 0\.06 m wide, 0\.03 m deep, 0\.084 m bars between, running 0 deg from level on the disc's floor/,
  );
});

test("slats across a flat end inset from its edge, at an angle; a disc standing out", () => {
  const b = buildRails(
    "hull",
    hullSpec({
      ends: {
        front: {
          kind: "flat",
          slats: {
            count: 6,
            width: 0.05,
            depth: 0.02,
            angle: 30,
            within: { inset: 0.08 },
          },
        },
        rear: { kind: "flat", disc: { radius: 0.2, depth: -0.05 } },
      },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const text = b.report.join("\n");
  assert.match(
    text,
    /hull front: \d slats 0\.05 m wide, 0\.02 m deep, [\d.]+ m bars between, running 30 deg from level within the end face inset 0\.08 m/,
  );
  assert.match(text, /hull rear: a disc 0\.2 m in radius standing 0\.05 m out/);
  const disc = zsOf(b.mesh, "hull:rear.disc");
  assert.ok(Math.abs(Math.min(...disc) - -4.05) < 1e-9);
});

test("a disc too large for the end face is refused with the radius that fits", () => {
  assert.throws(
    () =>
      buildRails(
        "pod",
        housing({ rear: { kind: "flat", disc: { radius: 0.6, rim: 0.05 } } }),
      ),
    /the disc with its rim reaches 0\.65 m round its middle; the end face has 0\.48\d* m round it.*"radius": 0\.4/s,
  );
  assert.throws(
    () =>
      buildRails(
        "pod",
        housing({
          rear: {
            kind: "flat",
            disc: { radius: 0.3 },
            slats: { count: 8, width: 0.08 },
          },
        }),
      ),
    /8 slats 0\.08 m wide do not fit side by side in 0\.6 m/,
  );
});
