// Evidence sheets of P3.2o on generated shapes (not product code).
//   node docs/plans/3d-replan/handover/P3.2o/sheets.ts <out dir> [names...]
// Names: frame, recess, edges, examples, craft. Each writes <name>-views.png (8 views) and
// close-ups, and prints the reply lines.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { addBands } from "../../../../../src/core3d/soft/band.ts";
import {
  canopyShip,
  frameBands,
  sillHalves,
} from "../../../../../test/3d/soft/detail-cases.ts";

const [out, ...only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const want = (n: string) => !only.length || only.includes(n);
const k = await MeshKernel.load();
const studio = new Studio();
const base = { edges: "both", light: { key: "upper_front_left", ratio: 4 } };
const GLASS = "#3a6ea8";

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

const panes = (m: RegionMesh, colour = GLASS) =>
  m.regions
    .filter((r) => /:glazing\.\d+$/.test(r.name))
    .map((r) => ({ region: r.name, colour }));

if (want("frame")) {
  const ship = canopyShip(k);
  const t0 = Date.now();
  const framed = addBands(k, ship, "frame", {
    bands: frameBands(k, ship, sillHalves(ship, "ship:seam.hull.canopy")),
    glazing: true,
  });
  console.log(`time ${Date.now() - t0} ms`);
  for (const l of framed.report) console.log(l);
  await sheet("frame-views", framed.mesh, { flat: panes(framed.mesh) });
  await sheet("frame-close", framed.mesh, {
    views: ["front_left", "top", "left", "back_right"],
    close: {
      region: framed.mesh.regions
        .filter((r) => r.name.startsWith("frame:"))
        .map((r) => r.name),
      pad: 0.3,
    },
    flat: panes(framed.mesh),
  });
  await sheet("frame-sill", framed.mesh, {
    views: ["top", "front_left"],
    close: {
      region: ["frame:sill_front.top", "frame:sill_front.bevel"],
      pad: 0.05,
    },
    flat: panes(framed.mesh),
  });
}
await studio.close();
