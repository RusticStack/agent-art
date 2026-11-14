// Evidence sheets of P3.2m on generated shapes (not product code).
//   node docs/plans/3d-replan/handover/P3.2m/sheets.ts <out dir> [names...]
// Names: slivers, steps (more as the items land). Each writes <name>-views.png (8 views) and
// close-ups, and prints the reply lines.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  hullLines,
  rearSteps,
} from "../../../../../test/3d/soft/stepped-cases.ts";

const [out, ...only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const want = (n: string) => !only.length || only.includes(n);
const k = await MeshKernel.load();
const studio = new Studio();
const base = { edges: "both", light: { key: "upper_front_left", ratio: 4 } };

async function sheet(
  name: string,
  m: RegionMesh,
  opts: Record<string, unknown> = {},
) {
  const s = await studio.sheet(fromRegionMesh(m, "clay"), {
    ...base,
    ...opts,
  } as never);
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  console.log(file);
}

if (want("slivers")) {
  const hull = buildSkin("hull", {
    sections: [
      { at: 0, w: 1.6, h: 0.8, round: 0.05 },
      { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
    ],
    ends: { end: { kind: "point", length: 1 } },
  });
  const side = buildSkin("pod", {
    spine: { start: [0.75, -0.1, 0.3] },
    sections: [
      { at: 0, w: 0.4, h: 0.35, round: 0.06 },
      { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
    ],
    ends: { start: "dome" },
  });
  const ship = joinBodies(k, "ship", [
    { name: "hull", body: hull },
    { name: "pod", body: side, mirror: true },
  ]);
  for (const sliv of [0, 5]) {
    const f = facetBody(k, ship, { size: 0.15, slivers: sliv });
    console.log(
      f.report.find((l) => l.startsWith("slivers:")) ?? "slivers: off",
    );
    await sheet(`slivers-${sliv ? "after" : "before"}`, f.mesh, {
      views: ["back", "back_left", "left", "bottom"],
      edges: "wire",
    });
  }
}

if (want("steps")) {
  const body = buildSkin("hull", {
    sections: [],
    through: ["spine", "chine"],
    lines: hullLines,
    under: 0.6,
    steps: rearSteps,
  });
  const f = facetBody(k, body, { size: 0.4 });
  for (const l of f.report.slice(0, 4)) console.log(l);
  await sheet("steps-views", f.mesh);
  await sheet("steps-close", f.mesh, {
    views: ["back_left", "left", "top", "back"],
    close: { region: ["hull:block.wall", "hull:engine.wall"], pad: 0.6 },
    flat: [
      { region: "hull:block.wall", colour: "#d06020" },
      { region: "hull:engine.wall", colour: "#2060d0" },
    ],
  });
}
await studio.close();
