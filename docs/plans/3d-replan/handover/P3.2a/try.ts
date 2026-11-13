// Trial: facet one body at three sizes and print the reply line and the numbers.
//   node docs/plans/3d-replan/handover/P3.2a/try.ts <body> [seed] [uneven]
// body: box | hull | blob | tube | tubeaxis | hand | handaxis | plate
import * as B from "../../../../../test/3d/kernel/mesh-seeded-bodies.ts";
import { seededFacet } from "../../../../../src/core3d/kernel/mesh/seeded.ts";
import type { SeededOptions } from "../../../../../src/core3d/kernel/mesh/seeded.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/index.ts";

const body = process.argv[2] ?? "box";
const seed = Number(process.argv[3] ?? 1);
const uneven = Number(process.argv[4] ?? 0.5);

const bodies: Record<
  string,
  () => { m: RegionMesh; sizes: number[]; extra?: Partial<SeededOptions> }
> = {
  box: () => ({ m: B.chamferBox(), sizes: [0.4, 0.2, 0.1] }),
  hull: () => ({
    m: B.hullBody(),
    sizes: [0.9, 0.5, 0.3],
    extra: { symmetry: true },
  }),
  blob: () => ({ m: B.blob(), sizes: [0.4, 0.25, 0.12] }),
  tube: () => ({ m: B.bentTube(), sizes: [0.2, 0.12, 0.07] }),
  tubeaxis: () => ({
    m: B.bentTube(),
    sizes: [0.2, 0.12, 0.07],
    extra: { axes: [{ points: B.bentAxis() }] },
  }),
  hand: () => ({ m: B.handBody(), sizes: [0.03, 0.018, 0.011] }),
  handaxis: () => ({
    m: B.handBody(),
    sizes: [0.03, 0.018, 0.011],
    extra: { axes: B.handAxes() },
  }),
  plate: () => ({ m: B.thinPlate(), sizes: [0.4, 0.2, 0.1] }),
};
const t0 = performance.now();
const { m, sizes, extra } = bodies[body]();
console.log(
  `${body}: input ${m.triangles.length / 3} triangles, built in ${(performance.now() - t0).toFixed(0)} ms, valid ${m.check?.ok ?? "?"}`,
);
for (const size of sizes) {
  try {
    const r = seededFacet(m, { size, seed, uneven, ...extra });
    const x = r.report;
    console.log(
      `size ${size}: ${x.message}; seeds ${x.seeds}, samples ${x.lineSamples}, guard ${x.guardKept}, under ${x.underMinAngle}, ${x.ms.toFixed(0)} ms`,
    );
  } catch (e) {
    console.log(`size ${size}: REFUSED ${(e as Error).message}`);
  }
}
