// Wide run of the mesh property sequence (same generator as test/3d/kernel/mesh-property.test.ts)
// over many seeds. Counts how many seeds end valid after every step, and lists the first failing
// step per failing seed. Usage: node property-wide.ts [first seed] [count] [--detail]
import { MeshKernel, box } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type {
  Primitive,
  RegionMesh,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import { rng } from "../../../../../test/3d/kernel/cases.ts";

const k = await MeshKernel.load();
const first = Number(process.argv[2] ?? 1);
const count = Number(process.argv[3] ?? 300);
const detail = process.argv.includes("--detail");

function randomPrimitives(r: () => number, n: number): Primitive[] {
  const v = () => (r() - 0.5) * 1.2;
  return Array.from({ length: n }, (_, i): Primitive => {
    const c: [number, number, number] = [v(), v(), v()];
    const kind = Math.floor(r() * 4);
    if (kind === 0)
      return { kind: "sphere", name: `p${i}`, center: c, radius: 0.2 + r() * 0.3 };
    if (kind === 1)
      return {
        kind: "capsule",
        name: `p${i}`,
        a: c,
        b: [v(), v(), v()],
        radius: 0.15 + r() * 0.2,
      };
    if (kind === 2)
      return {
        kind: "ellipsoid",
        name: `p${i}`,
        center: c,
        radii: [0.2 + r() * 0.3, 0.2 + r() * 0.3, 0.2 + r() * 0.3],
      };
    return {
      kind: "box",
      name: `p${i}`,
      center: c,
      size: [0.3 + r() * 0.4, 0.3 + r() * 0.4, 0.3 + r() * 0.4],
      rounding: r() * 0.08,
    };
  });
}

const bad = (m: RegionMesh) =>
  m.check!.counts.open +
  m.check!.counts.winding +
  m.check!.counts["zero-area"] +
  m.check!.counts["self-intersection"];

let pass = 0;
const fails: string[] = [];
const byStep: Record<string, number> = {};
const t0 = performance.now();
for (let seed = first; seed < first + count; seed++) {
  const r = rng(seed);
  const field = (op: string) =>
    k.field({
      op,
      primitives: randomPrimitives(r, 2 + Math.floor(r() * 3)),
      smoothness: r() * 0.3,
      resolution: 0.05,
    });
  let m = field("f0");
  let failed = "";
  if (bad(m)) failed = "field";
  for (let step = 1; step <= 6 && !failed; step++) {
    const pick = Math.floor(r() * 4);
    const op = `s${step}`;
    let next: RegionMesh;
    if (pick === 0) next = k.union(m, field(`f${step}`), op);
    else if (pick === 1) {
      const c = [r() - 0.5, r() - 0.5, r() - 0.5] as [number, number, number];
      next = k.difference(
        m,
        box(`t${step}`, c, [c[0] + 0.4, c[1] + 0.4, c[2] + 0.4], "cut"),
        op,
      );
    } else if (pick === 2) next = k.mirrorJoin(m, op);
    else next = k.facet(m, { budget: 400 + Math.floor(r() * 800) }).mesh;
    if (next.triangles.length === 0) continue;
    m = next;
    if (bad(m)) {
      failed = ["union", "difference", "mirror", "facet"][pick];
      if (detail) console.log(`seed ${seed} ${failed}: ${m.check!.message}`);
    }
  }
  if (failed) {
    fails.push(`${seed}:${failed}`);
    byStep[failed] = (byStep[failed] ?? 0) + 1;
  } else pass++;
}
console.log(
  `seeds ${first}..${first + count - 1}: ${pass} of ${count} pass; failing by step ${JSON.stringify(byStep)}; ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);
console.log(`failing: ${fails.join(" ")}`);
