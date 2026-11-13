// Seeded faceting is valid by construction: every test body at coarse, middle and fine size,
// 20 seeds each (unevenness alternating 0.3 and 0.8), checked by the kernel's validity check.
// Prints one line of numbers per body and size.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkMesh,
  seededFacet,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  RegionMesh,
  SeededOptions,
} from "../../../src/core3d/kernel/mesh/index.ts";
import * as B from "./mesh-seeded-bodies.ts";

const SEEDS = 20;

const bodies: {
  name: string;
  make: () => RegionMesh;
  sizes: number[];
  extra?: Partial<SeededOptions>;
}[] = [
  {
    name: "box with chamfers",
    make: () => B.chamferBox(0.5, 0.08, 0.045),
    sizes: [0.4, 0.2, 0.1],
  },
  {
    name: "hull of sections",
    make: () => B.hullBody(0.08),
    sizes: [0.9, 0.5, 0.3],
    extra: { symmetry: true },
  },
  { name: "smooth blob", make: () => B.blob(0.06), sizes: [0.4, 0.25, 0.15] },
  {
    name: "bent tapered tube",
    make: () => B.bentTube(),
    sizes: [0.2, 0.12, 0.07],
    extra: { axes: [{ points: B.bentAxis() }] },
  },
  {
    name: "hand-like body",
    make: () => B.handBody(),
    sizes: [0.03, 0.018, 0.011],
    extra: { axes: B.handAxes() },
  },
  { name: "thin plate", make: () => B.thinPlate(), sizes: [0.4, 0.2, 0.1] },
];

for (const body of bodies)
  test(`valid at every size, ${SEEDS} seeds: ${body.name}`, () => {
    const m = body.make();
    const failures: string[] = [];
    for (const size of body.sizes) {
      const row = {
        tri: [Infinity, 0],
        facets: [Infinity, 0],
        angle: 180,
        atLines: 180,
        under: 0,
        dev: 0,
        vol: [Infinity, 0],
        ms: 0,
        guard: 0,
      };
      for (let seed = 1; seed <= SEEDS; seed++) {
        const uneven = seed % 2 ? 0.3 : 0.8;
        try {
          const { mesh, report } = seededFacet(m, {
            size,
            seed,
            uneven,
            ...body.extra,
          });
          const check = checkMesh(mesh);
          if (!check.ok)
            failures.push(`size ${size} seed ${seed}: ${check.message}`);
          row.tri = [
            Math.min(row.tri[0], report.triangles),
            Math.max(row.tri[1], report.triangles),
          ];
          row.facets = [
            Math.min(row.facets[0], report.facets),
            Math.max(row.facets[1], report.facets),
          ];
          row.angle = Math.min(row.angle, report.smallestAngle);
          row.atLines = Math.min(row.atLines, report.smallestAngleAtLines);
          row.under += report.underMinAngle;
          row.dev = Math.max(row.dev, report.deviation.max);
          row.vol = [
            Math.min(row.vol[0], report.volumeRatio),
            Math.max(row.vol[1], report.volumeRatio),
          ];
          row.ms += report.ms / SEEDS;
          row.guard += report.guardKept;
        } catch (e) {
          failures.push(`size ${size} seed ${seed}: ${(e as Error).message}`);
        }
      }
      console.log(
        `${body.name} | size ${size} m | facets ${row.facets[0]}-${row.facets[1]} | triangles ${row.tri[0]}-${row.tri[1]} | ` +
          `smallest angle ${row.angle.toFixed(1)} deg (lines ${row.atLines.toFixed(1)}) | under 12 deg: ${row.under} | ` +
          `max deviation ${(row.dev * 1000).toFixed(1)} mm | volume ${row.vol[0].toFixed(3)}-${row.vol[1].toFixed(3)} | ` +
          `${row.ms.toFixed(0)} ms | guard-kept ${row.guard}`,
      );
    }
    assert.deepEqual(failures, []);
  });
