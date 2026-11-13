// Mesh kernel: solids from a distance field, and faceting to a budget.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  box,
  areaByRegion,
  meshVolume,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  Primitive,
  RegionMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";

const k = await MeshKernel.load();

/** P0.5 case C as primitives: a body capsule, a wing capsule, a pod capsule, blended. */
export const CASE_C: Primitive[] = [
  { kind: "capsule", name: "body", a: [-3, 0, 0], b: [3, 0, 0.2], radius: 0.9 },
  {
    kind: "capsule",
    name: "wing",
    a: [0, -3.2, -0.1],
    b: [0, 3.2, -0.1],
    radius: 0.35,
  },
  {
    kind: "capsule",
    name: "pod",
    a: [1.2, 0, 0.6],
    b: [2.0, 0, 0.7],
    radius: 0.55,
  },
];

const names = (m: RegionMesh) => m.regions.map((r) => r.name).sort();

test("field solid: blended primitives, regions by nearest primitive, closed", () => {
  const t0 = performance.now();
  const m = k.field({
    op: "hull",
    primitives: CASE_C,
    smoothness: 0.6,
    resolution: 0.06,
  });
  const ms = performance.now() - t0;
  assert.ok(m.check?.ok, String(m.check?.message));
  assert.deepEqual(names(m), ["hull:body", "hull:pod", "hull:wing"]);
  // capsule body volume about pi r^2 L + 4/3 pi r^3 = 18.3 m^3, plus wing and pod
  const v = meshVolume(m);
  assert.ok(v > 18 && v < 25, `volume ${v}`);
  console.log(
    `# field: ${ms.toFixed(0)} ms, ${m.triangles.length / 3} triangles, ${v.toFixed(2)} m3`,
  );
});

test("field solid: ellipsoid, rounded box and sphere at a stated resolution", () => {
  const m = k.field({
    op: "pod",
    primitives: [
      {
        kind: "ellipsoid",
        name: "shell",
        center: [0, 0, 0],
        radii: [0.5, 0.3, 0.8],
      },
      {
        kind: "box",
        name: "base",
        center: [0, -0.3, 0],
        size: [0.6, 0.2, 1.0],
        rounding: 0.05,
      },
      { kind: "sphere", name: "knob", center: [0, 0.35, 0.3], radius: 0.1 },
    ],
    smoothness: 0.1,
    resolution: 0.02,
  });
  assert.ok(m.check?.ok, String(m.check?.message));
  assert.deepEqual(names(m), ["pod:base", "pod:knob", "pod:shell"]);
});

test("facet case C: budget within 5%, regions kept, closed, tone per facet", () => {
  const fine = k.field({
    op: "hull",
    primitives: CASE_C,
    smoothness: 0.6,
    resolution: 0.06,
  });
  for (const budget of [300, 600, 1500]) {
    const { mesh, stats } = k.facet(fine, { budget });
    assert.ok(mesh.check?.ok, String(mesh.check?.message));
    assert.ok(
      Math.abs(stats.triangles - budget) <= budget * 0.05,
      `budget ${budget} got ${stats.triangles}`,
    );
    assert.deepEqual(names(mesh), names(fine));
    assert.equal(mesh.tone?.length, mesh.triangles.length / 3);
    console.log(
      `# facet ${budget}: ${stats.ms.toFixed(0)} ms, ${stats.triangles} triangles, volume ${(stats.volumeChange * 100).toFixed(1)}%`,
    );
  }
});

test("facet a body with a planar cut: cut stays planar, borders do not move, count within 5%", () => {
  const fine = k.field({
    op: "hull",
    primitives: CASE_C,
    smoothness: 0.6,
    resolution: 0.06,
  });
  const cut = k.difference(
    fine,
    box("intake", [-3, -0.25, 0.5], [-2.2, 0.25, 1.2], "cut"),
    "c",
  );
  const borderBefore = borderPoints(cut, "intake:cut");
  const { mesh, stats } = k.facet(cut, { budget: 600 });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  assert.ok(Math.abs(stats.triangles - 600) <= 30, `got ${stats.triangles}`);
  // every cut triangle lies in one of the box planes
  const r = mesh.regions.findIndex((x) => x.name === "intake:cut");
  const planes = [
    [0, -3],
    [0, -2.2],
    [1, -0.25],
    [1, 0.25],
    [2, 0.5],
    [2, 1.2],
  ];
  for (let t = 0; t < mesh.region.length; t++) {
    if (mesh.region[t] !== r) continue;
    const vs = [0, 1, 2].map((c) => mesh.triangles[t * 3 + c]);
    assert.ok(
      planes.some(([a, v]) =>
        vs.every((i) => Math.abs(mesh.positions[i * 3 + a] - v) < 1e-5),
      ),
      `triangle ${t} off the planes`,
    );
  }
  // the border is thinned along its line, never moved: every border point after was a border point before
  const before = new Set(borderBefore);
  for (const p of borderPoints(mesh, "intake:cut"))
    assert.ok(before.has(p), `border point ${p} moved`);
  // with borders locked, every border point stays
  const locked = k.facet(cut, { budget: 600, borders: "lock" }).mesh;
  const after = new Set(borderPoints(locked, "intake:cut"));
  for (const p of borderBefore)
    assert.ok(after.has(p), `locked border point ${p} lost`);
});

test("per-region budgets, smallest facet size and an unbuilt method", () => {
  const fine = k.field({
    op: "hull",
    primitives: CASE_C,
    smoothness: 0.6,
    resolution: 0.06,
  });
  const { mesh, stats } = k.facet(fine, {
    budget: 800,
    regionBudgets: { "hull:wing": 100 },
  });
  assert.ok(
    Math.abs(stats.regions.find((r) => r.name === "hull:wing")!.got - 100) <= 5,
  );
  assert.ok(mesh.check?.ok);
  const big = k.facet(fine, { budget: 2000, minFacet: 0.15 });
  assert.ok(
    big.stats.smallestFacet >= 0.15 || big.stats.triangles < 2000,
    `smallest ${big.stats.smallestFacet}`,
  );
  assert.throws(
    () => k.facet(fine, { budget: 100, method: "planar" as never }),
    /not built/,
  );
  assert.ok(Object.keys(areaByRegion(mesh)).length === 3);
});

/** Keys of vertices on the border of a region (shared with another region). */
function borderPoints(m: RegionMesh, name: string): string[] {
  const r = m.regions.findIndex((x) => x.name === name);
  const key = (v: number) =>
    [0, 1, 2].map((a) => m.positions[v * 3 + a].toFixed(5)).join(",");
  const inR = new Set<string>();
  const out = new Set<string>();
  for (let t = 0; t < m.region.length; t++)
    for (let c = 0; c < 3; c++)
      (m.region[t] === r ? inR : out).add(key(m.triangles[t * 3 + c]));
  return [...inR].filter((p) => out.has(p));
}
