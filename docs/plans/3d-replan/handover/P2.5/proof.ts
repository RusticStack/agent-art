// P2.5 proof: three scenes through the assembled evaluator, written as look-sheet meshes.
//   cable.json   two blocks joined by a sagging cable with collars and one clip
//   hose.json    a hose with two waypoints round a block between two others
//   window.json  a framed rounded window with a pane and gasket on a block face
// Run: node docs/plans/3d-replan/handover/P2.5/proof.ts <out>
// Then: node src/core3d/look/cli.ts <out>/<scene>.json <out>/<scene>.png --colors
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { cableReply } from "../../../../../src/core3d/hard/cable.ts";
import { glassReply, regionMaterials } from "../../../../../src/core3d/hard/glass.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.5";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

type S = [string, string, Stage, unknown, string[]];
const box = (name: string, x: number, w: number, h: number, d: number, z = 0) => ({
  blocks: [{ name, outline: { rect: [d, h], centre: [z, h / 2] }, plane: "left", depth: w, at: x }],
});

const COLORS: [RegExp, [number, number, number]][] = [
  [/:pane/, [0.45, 0.75, 0.95]],
  [/:gasket/, [0.12, 0.12, 0.12]],
  [/:collar_/, [0.9, 0.6, 0.15]],
  [/:clip_/, [0.85, 0.2, 0.2]],
  [/:end_/, [0.95, 0.9, 0.2]],
  [/:skin/, [0.25, 0.3, 0.35]],
  [/:rim/, [0.3, 0.8, 0.35]],
  [/^fin:/, [0.95, 0.85, 0.2]],
];

async function scene(name: string, steps: S[], show: string[]) {
  const d0 = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  const doc = addOps(
    d0,
    steps.map(([id, kind, stage, params, inputs]) => ({
      id,
      kind,
      solid: "w",
      stage,
      params: params as JsonObject,
      inputs,
      names: [],
    })),
  ).doc;
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const t = performance.now();
  const r = await rb.rebuild(doc);
  console.log(`${name}: ${steps.length} statements, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`);
  if (r.error) throw new Error(`${r.error.id}: ${r.error.message}`);
  const positions: number[] = [];
  const indices: number[] = [];
  const faceColors: number[] = [];
  const region: number[] = [];
  const regionNames: string[] = [];
  for (const id of show) {
    const p = r.results.get(id) as Part;
    const line = cableReply(p) ?? glassReply(p);
    if (line) console.log(`  ${line}`);
    const mats = regionMaterials(p);
    if (Object.keys(mats).length) console.log(`  materials ${JSON.stringify(mats)}`);
    const m = partMesh(cad, p, 0.00005);
    const base = positions.length / 3;
    const r0 = regionNames.length;
    positions.push(...m.positions);
    for (const k of m.triangles) indices.push(k + base);
    regionNames.push(...m.regions.map((x) => x.name));
    for (let k = 0; k < m.triangles.length / 3; k++) {
      const n = m.regions[m.region[k]!]!.name;
      region.push(m.region[k]! + r0);
      faceColors.push(...(COLORS.find(([re]) => re.test(n))?.[1] ?? [0.7, 0.7, 0.7]));
    }
  }
  fs.writeFileSync(
    path.join(out, `${name}.json`),
    JSON.stringify({ positions, indices, faceColors, region, regionNames }),
  );
  console.log(`  -> ${path.join(out, `${name}.json`)}: ${indices.length / 3} triangles`);
}

await scene(
  "cable",
  [
    ["a", "stack", "form", box("box", 0.07, 0.04, 0.04, 0.04), []],
    ["b", "stack", "form", box("box", -0.07, 0.04, 0.05, 0.04), []],
    [
      "c",
      "cable",
      "form",
      {
        from: { face: "a:box.top", offset: [0, 0.005] },
        to: { face: "b:box.end", offset: [0, 0.01] },
        radius: 0.003,
        lead: 0.02,
        sag: 0.018,
        collar: true,
        clips: [{ at: 0.09 }],
      },
      ["a", "b"],
    ],
  ],
  ["a", "b", "c"],
);

await scene(
  "hose",
  [
    ["a", "stack", "form", box("box", 0.08, 0.03, 0.03, 0.03), []],
    ["b", "stack", "form", box("box", -0.08, 0.03, 0.03, 0.03), []],
    ["mid", "stack", "form", box("box", 0, 0.04, 0.05, 0.04), []],
    [
      "h",
      "cable",
      "form",
      {
        from: { face: "a:box.top" },
        to: { face: "b:box.top" },
        radius: 0.004,
        lead: 0.015,
        via: [
          [0.03, 0.04, 0.045],
          [-0.03, 0.04, 0.045],
        ],
        collar: { radius: 0.0065, length: 0.008 },
      },
      ["a", "b", "mid"],
    ],
  ],
  ["a", "b", "mid", "h"],
);

await scene(
  "window",
  [
    ["blk", "stack", "form", box("box", 0, 0.08, 0.06, 0.1), []],
    [
      "win",
      "framed",
      "features",
      {
        face: "blk:box.end",
        outline: { rounded: [0.05, 0.03, 0.006] },
        symmetry: "none",
        rim: { width: 0.004, height: 0.003, slope_out: 30, slope_in: 10 },
      },
      ["blk"],
    ],
    ["gl", "glass", "features", { opening: "win", thickness: 0.002, inset: 0.0045, gasket: true }, ["win"]],
    ["fin", "finish", "finish", { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer", except: { face: "gl:*" } }] }, ["gl"]],
  ],
  ["fin"],
);
