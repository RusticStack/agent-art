// P3.3a generated proof for facets as panels (not product code): the generated craft's hull, pod
// and nacelle from their four renders, smooth and as panels at three settings, each an 8-view sheet
// with feature edges, and the numbers.
// Run: node docs/plans/3d-replan/handover/P3.3a/gen-facets.ts <out folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../../../src/core3d/soft/fromviews.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { craftReferences } from "../../../../../test/3d/soft/viewcraft.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "p33a-f-")), {
  origin: true,
  v3: true,
});
const bodies: Record<string, Record<string, unknown>> = {
  hull: {
    plan: "top_hull",
    profile: "left_hull",
    section: { front: "front_hull", rear: "back_hull" },
    bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
  },
  pod: {
    plan: "top_pod",
    profile: "left_pod",
    centre: "own",
    section: { front: "front_pod", rear: "back_pod" },
    ends: { front: { outline: "front_intake", depth: -0.3 } },
  },
  nacelle: {
    plan: "top_nacelle",
    profile: "left_nacelle",
    centre: "own",
    section: { family: "lens" },
  },
};
const settings: [string, unknown][] = [
  ["smooth", undefined],
  ["panels-1.2-0.05", { method: "panels", size: 1.2, tolerance: 0.05 }],
  ["panels-0.6-0.02", { method: "panels", size: 0.6, tolerance: 0.02 }],
  ["panels-0.3-0.01", { method: "panels", size: 0.3, tolerance: 0.01 }],
];
const studio = new Studio();
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
const lines: string[] = [];
for (const [name, spec] of Object.entries(bodies))
  for (const [label, facets] of settings) {
    const b = buildFromViews(
      name,
      { ...spec, ...(facets ? { facets } : {}) } as never,
      { refs: set.refs },
    );
    const panels = b.report.find((l) => l.startsWith("facets (panels")) ?? "";
    lines.push(
      `${name} ${label}: ${b.mesh.check?.ok ? "valid" : `NOT valid ${b.mesh.check?.message}`}, ${b.mesh.triangles.length / 3} triangles${panels ? `; ${panels}` : ""}`,
    );
    fs.writeFileSync(
      path.join(out, `${name}-${label}-8views.png`),
      (await studio.sheet(fromRegionMesh(b.mesh, "clay"), shade)).png,
    );
  }
await studio.close();
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
