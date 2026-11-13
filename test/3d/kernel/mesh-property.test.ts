// Mesh kernel property test: random sequences of combine, mirror and facet on random primitive
// sets (explicit seeds). After every step: no triangle without a region, every region name
// traceable to an operation of the sequence, the result valid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel, box } from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  Primitive,
  RegionMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";
import { rng } from "./cases.ts";

const k = await MeshKernel.load();
const SEEDS = [11, 23, 37, 41, 59];

function randomPrimitives(r: () => number, n: number): Primitive[] {
  const v = () => (r() - 0.5) * 1.2;
  return Array.from({ length: n }, (_, i): Primitive => {
    const c: [number, number, number] = [v(), v(), v()];
    const kind = Math.floor(r() * 4);
    if (kind === 0)
      return {
        kind: "sphere",
        name: `p${i}`,
        center: c,
        radius: 0.2 + r() * 0.3,
      };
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

for (const seed of SEEDS)
  test(`property, seed ${seed}: combine, mirror, facet keep regions traceable and the mesh valid`, () => {
    const r = rng(seed);
    const ops = new Set<string>();
    const field = (op: string) => {
      ops.add(op);
      return k.field({
        op,
        primitives: randomPrimitives(r, 2 + Math.floor(r() * 3)),
        smoothness: r() * 0.3,
        resolution: 0.05,
      });
    };
    let m = field("f0");
    const log: string[] = ["field f0"];
    const verify = (step: string) => {
      assert.ok(m.triangles.length > 0, `${step}: empty`);
      assert.equal(m.region.length, m.triangles.length / 3, step);
      for (let t = 0; t < m.region.length; t++)
        assert.ok(
          m.region[t] < m.regions.length,
          `${step}: triangle ${t} without a region`,
        );
      for (const reg of m.regions) {
        assert.ok(
          ops.has(reg.op),
          `${step}: region ${reg.name} from unknown op ${reg.op}`,
        );
        assert.ok(
          reg.name.startsWith(`${reg.op}:`),
          `${step}: ${reg.name} not traceable to ${reg.op}`,
        );
      }
      assert.ok(m.check, `${step}: no validity report`);
      assert.equal(
        m.check!.counts.open +
          m.check!.counts.winding +
          m.check!.counts["zero-area"] +
          m.check!.counts["self-intersection"],
        0,
        `${step}: ${m.check!.message}`,
      );
    };
    verify("field");
    for (let step = 1; step <= 6; step++) {
      const pick = Math.floor(r() * 4);
      const op = `s${step}`;
      ops.add(op);
      let next: RegionMesh;
      if (pick === 0) next = k.union(m, field(`f${step}`), op);
      else if (pick === 1) {
        const c = [r() - 0.5, r() - 0.5, r() - 0.5] as [number, number, number];
        next = k.difference(
          m,
          box(`t${step}`, c, [c[0] + 0.4, c[1] + 0.4, c[2] + 0.4], "cut"),
          op,
        );
        ops.add(`t${step}`);
      } else if (pick === 2) next = k.mirrorJoin(m, op);
      else next = k.facet(m, { budget: 400 + Math.floor(r() * 800) }).mesh;
      log.push(["union", "difference", "mirror", "facet"][pick]);
      if (next.triangles.length === 0) continue; // a cut that removed everything: keep the last mesh
      m = next;
      verify(`${log.join(" > ")}`);
    }
    console.log(
      `# seed ${seed}: ${log.join(" > ")}: ${m.triangles.length / 3} triangles, ${m.regions.length} regions, ${m.check!.pieces} pieces`,
    );
  });
