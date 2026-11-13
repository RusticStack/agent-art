// Quick trial of every feature kind; prints one reply line per feature.
// Run: node docs/plans/3d-replan/handover/P2.2/smoke.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { applyFeature } from "../../../../../src/core3d/hard/features.ts";
import type { FeatureKind, FeatureSpec } from "../../../../../src/core3d/hard/features.ts";
import { block, cylinder, lofted } from "../../../../../test/3d/hard/features-bodies.ts";

const cad = await loadCad();
for (const mk of [block, cylinder, lofted]) {
  const p = mk(cad);
  console.log(p.id, [...new Set(p.names())].join(" "));
}
const run = (p: ReturnType<typeof block>, id: string, kind: FeatureKind, spec: FeatureSpec) => {
  const t = performance.now();
  try {
    console.log(applyFeature(cad, p, id, kind, spec).text, `(${(performance.now() - t).toFixed(0)} ms)`);
  } catch (e) {
    console.log("ERR", id, (e as Error).message);
  }
};
const which = process.argv[2] ?? "all";
if (which === "all" || which === "block") {
  const b = block(cad);
  run(b, "p1", "pocket", { face: "block:side.3", outline: { rect: [0.03, 0.04] }, depth: 0.01, slope: 10, corner: 0.003, at: [{ rel: "centred_on", face: "block:side.3" }] });
  run(b, "b1", "boss", { face: "block:cap.end", outline: { circle: 0.02 }, height: 0.005, slope: 15 });
  run(b, "s1", "pocket", { face: "block:side.2", outline: { rect: [0.03, 0.02] }, depth: 0.005 });
}
const KINDS: [FeatureKind, FeatureSpec][] = [
  ["pocket", { face: "", outline: { rounded: [0.02, 0.015, 0.003] }, depth: 0.004, slope: 15 }],
  ["slot", { face: "", outline: { slot: [0.025, 0.008] }, depth: 0.003 }],
  ["opening", { face: "", outline: { polygon: 6, size: 0.015 } }],
  ["boss", { face: "", outline: { circle: 0.012 }, height: 0.004, slope: 10 }],
  ["panel", { face: "", outline: { rect: [0.03, 0.02] }, depth: 0.003, corner: 0.002, gap: 0.002 }],
  ["plate", { face: "", outline: { rounded: [0.025, 0.015, 0.003] }, height: 0.002, gap: 0.001 }],
  ["framed", { face: "", outline: { circle: 0.012 }, rim: { width: 0.004, height: 0.002, depth: 0.002, slope_out: 30, slope_in: 30 } }],
];
if (which === "kinds") {
  for (const [mk, face] of [
    [block, "block:side.3"],
    [block, "block:side.2"],
    [cylinder, "cyl:side.0#1"],
    [lofted, "lofted:side.1"],
  ] as const) {
    for (const [k, spec] of KINDS) run(mk(cad), k, k, { ...spec, face });
    run(mk(cad), "step", "step", {
      face,
      edge: face.startsWith("block") ? (face === "block:side.3" ? "block:side.3|block:side.close" : "block:side.1|block:side.2") : face.startsWith("cyl") ? "cyl:cap.end|cyl:side.0#1" : "lofted:cap.end|lofted:side.1",
      width: 0.01,
      depth: 0.003,
    });
  }
}
if (which === "framed") {
  const p = lofted(cad);
  let t = performance.now();
  const { partMesh } = await import("../../../../../src/core3d/place/index.ts");
  const m = partMesh(cad, p);
  console.log("mesh", m.triangles.length / 3, "tris", (performance.now() - t).toFixed(0), "ms");
  t = performance.now();
  run(p, "f", "framed", { ...KINDS[6]![1], face: "lofted:side.1" });
  for (const n of p.names().filter((n) => n.includes("base"))) console.log(n, JSON.stringify(p.faceMeasure(n)));
  for (const face of ["lofted:side.close", "lofted:side.1"]) {
    const q = lofted(cad);
    run(q, "g", "framed", { ...KINDS[6]![1], face, one_side: true });
    console.log(face, q.names().filter((n) => n.includes("base")).join(" "));
  }
}
if (which === "all" || which === "cyl") {
  const c = cylinder(cad);
  run(c, "c1", "pocket", { face: "cyl:side.0#0", outline: { rect: [0.02, 0.03] }, depth: 0.005 });
  run(c, "c2", "pocket", { face: "cyl:side.0#1", outline: { rect: [0.02, 0.03] }, depth: 0.005, floor: "follow", symmetry: "none" });
}
