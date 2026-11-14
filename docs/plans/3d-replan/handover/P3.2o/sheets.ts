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
import { cutRecesses } from "../../../../../src/core3d/soft/recess.ts";
import { buildPlate } from "../../../../../src/core3d/soft/plate.ts";
import { facetBody } from "../../../../../src/core3d/soft/join.ts";
import {
  canopyShip,
  frameBands,
  hullBody,
  intakeShip,
  proofCraft,
  sillHalves,
  sunkCanopyShip,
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
if (want("recess")) {
  const plate = buildPlate("wing", {
    outline: [
      [0.5, 0, 0],
      [3, 0, -1],
      [3, 0, -1.8],
      [0.5, 0, -2.5],
    ],
    thickness: 0.12,
  });
  const p = cutRecesses(k, plate, "cut", {
    recesses: [
      {
        name: "slot",
        slot: {
          from: [1, 0.06, -1.6],
          to: [2.4, 0.06, -1.6],
          width: 0.1,
          round: true,
        },
        depth: 0.04,
      },
      {
        name: "hole",
        points: [
          [1, 0.06, -0.6],
          [1.4, 0.06, -0.7],
          [1.4, 0.06, -1],
          [1, 0.06, -1],
        ],
        depth: "through",
        wall: 10,
      },
    ],
  });
  for (const l of p.report) console.log(l);
  const hull = facetBody(k, hullBody(), { size: 0.25 });
  const h = cutRecesses(k, hull, "cut", {
    recesses: [
      {
        name: "deck",
        points: [
          [-0.15, 0.5, 0.8],
          [0.15, 0.5, 0.8],
          [0.15, 0.5, 1.4],
          [-0.15, 0.5, 1.4],
        ],
        depth: 0.08,
        wall: 15,
      },
      {
        name: "flank",
        points: [
          [0.82, 0.1, 2],
          [0.82, 0.1, 2.6],
          [0.62, 0.48, 2.6],
          [0.62, 0.48, 2],
        ],
        depth: 0.06,
      },
      {
        name: "panel",
        points: [
          [0.82, -0.3, 0.3],
          [0.82, -0.3, 1.5],
          [0.6, 0.48, 1.5],
          [0.6, 0.48, 0.3],
        ],
        depth: 0.03,
        floor: "follow",
      },
    ],
  });
  for (const l of h.report) console.log(l);
  const colours = (m: RegionMesh) =>
    m.regions
      .filter((r) => r.name.startsWith("cut:"))
      .map((r) => ({
        region: r.name,
        colour: r.name.endsWith(".floor") ? "#d06020" : "#2060d0",
      }));
  await sheet("recess-plate-views", p.mesh, { flat: colours(p.mesh) });
  await sheet("recess-hull-views", h.mesh, { flat: colours(h.mesh) });
  await sheet("recess-close", h.mesh, {
    views: ["front_left", "left", "top", "back_left"],
    close: {
      region: ["cut:flank.floor", "cut:flank.wall", "cut:panel.floor"],
      pad: 0.15,
    },
    flat: colours(h.mesh),
  });
}
if (want("edges")) {
  const w = buildPlate("wing", {
    outline: [
      [0.5, 0, 0],
      [3, 0, -1],
      [3, 0, -1.8],
      [0.5, 0, -2.5],
    ],
    thickness: 0.12,
    edge: [
      { side: "leading", taper: 0.25 },
      { side: "root", square: true },
      { side: "tip", chamfer: 0.03 },
      { side: "trailing", taper: 0.1, thickness: 0.04 },
    ],
  });
  for (const l of w.report) console.log(l);
  const col = (m: RegionMesh) =>
    m.regions
      .filter((r) => r.name.includes("bevel") || r.name.includes("edge."))
      .map((r) => ({
        region: r.name,
        colour: r.name.includes("leading")
          ? "#d06020"
          : r.name.includes("tip")
            ? "#2060d0"
            : r.name.includes("trailing")
              ? "#20a060"
              : "#a0a0a0",
      }));
  await sheet("edges-views", w.mesh, { flat: col(w.mesh) });
  await sheet("edges-close", w.mesh, {
    views: ["front_left", "front", "back_right", "top"],
    close: { region: ["wing:edge.tip"], pad: 0.25 },
    flat: col(w.mesh),
  });
}
if (want("examples")) {
  const s = sunkCanopyShip(k);
  for (const l of s.report) console.log(l);
  const wellCol = (m: RegionMesh) => [
    ...panes(m),
    ...m.regions
      .filter((r) => r.name.startsWith("well:") || r.name.startsWith("intake:"))
      .map((r) => ({
        region: r.name,
        colour: r.name.endsWith("floor") ? "#d06020" : "#806040",
      })),
  ];
  await sheet("sunk-views", s.mesh, { flat: wellCol(s.mesh) });
  await sheet("sunk-close", s.mesh, {
    views: ["front_left", "top", "left", "back_right"],
    close: { region: ["well:well.floor", "well:well.wall"], pad: 0.15 },
    flat: wellCol(s.mesh),
  });
  const t = intakeShip(k);
  for (const l of t.report) console.log(l);
  await sheet("intake-views", t.mesh, { flat: wellCol(t.mesh) });
  await sheet("intake-close", t.mesh, {
    views: ["front_left", "left", "back_left", "front"],
    close: { region: ["lip:lip.top", "intake:mouth.wall"], pad: 0.15 },
    flat: wellCol(t.mesh),
  });
}
if (want("craft")) {
  const t0 = Date.now();
  const c = proofCraft(k);
  console.log(`time ${Date.now() - t0} ms`);
  for (const l of c.report) console.log(l);
  // shown turned half round about Y, so the nose points to +Z as the axis rule states
  const m = { ...c.mesh, positions: Float64Array.from(c.mesh.positions) };
  for (let i = 0; i < m.positions.length; i += 3) {
    m.positions[i] = -m.positions[i];
    m.positions[i + 2] = -m.positions[i + 2];
  }
  const has = (s: string) =>
    m.regions.filter((r) => r.name.includes(s)).map((r) => r.name);
  const col = [
    ...panes(m),
    ...has("floor").map((r) => ({ region: r, colour: "#d06020" })),
    ...has(".wall").map((r) => ({ region: r, colour: "#806040" })),
  ];
  await sheet("craft-views", m, { flat: col });
  await sheet("craft-canopy", m, {
    views: ["front_left", "top", "left", "back_right"],
    close: { region: has("glazing"), pad: 0.25 },
    flat: col,
  });
  await sheet("craft-plate", m, {
    views: ["front_left", "top", "front", "back_left"],
    close: { region: has("wing:left."), pad: 0.2 },
    flat: col,
  });
  await sheet("craft-intake", m, {
    views: ["front_left", "left", "back_left", "front"],
    close: { region: has("intake:left"), pad: 0.25 },
    flat: col,
  });
  await sheet("craft-rear", m, {
    views: ["back_left", "back", "back_right", "left"],
    close: {
      region: has(".wall").filter((r) => r.startsWith("hull:")),
      pad: 0.4,
    },
    flat: col,
  });
}
await studio.close();
