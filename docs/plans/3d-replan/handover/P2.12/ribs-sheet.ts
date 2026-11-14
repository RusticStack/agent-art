// P2.12 proof: wrapped ribs on a block, a raked block and a smooth swelled grip (raised, cut,
// faded), each written as a mesh with the solid's own normals for the look CLI.
// Run: node docs/plans/3d-replan/handover/P2.12/ribs-sheet.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { exactNormals } from "../../../../../src/core3d/look/normals.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.12";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

export const BODIES: Record<string, JsonObject> = {
  block: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.06, 0] }, { to: [0.06, 0.04] }, { to: [0, 0.04] }],
      close: true,
    },
    plane: "left",
    width: 0.03,
    across: { round: 0.003 },
  },
  raked: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.06, 0] }, { to: [0.045, 0.04] }, { to: [0, 0.04] }],
      close: true,
    },
    plane: "left",
    width: 0.03,
    across: { round: 0.003 },
  },
  grip: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.032, 0] }, { to: [0.036, 0.1] }, { to: [0, 0.1] }],
      close: true,
    },
    plane: "left",
    width: 0.032,
    across: { round: 0.004 },
    swell: [
      { at: 0.004, width: 0.024 },
      { at: 0.018, width: 0.032 },
      { at: 0.03, width: 0.026 },
    ],
  },
};

export const RIBS: { name: string; body: string; ribs: JsonObject }[] = [
  {
    name: "block-raised",
    body: "block",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 5,
      width: 0.002,
      height: 0.0012,
      fade: 0.006,
    },
  },
  {
    name: "block-cut-all-round",
    body: "block",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: true,
      along: "up",
      count: 4,
      width: 0.0015,
      depth: 0.0006,
    },
  },
  {
    name: "raked-raised",
    body: "raked",
    ribs: {
      preset: "ribs",
      on: "b:1",
      wrap: ["side_left", "side_right"],
      along: "up",
      pitch: 0.006,
      width: 0.002,
      height: 0.001,
      fade: 0.004,
    },
  },
  {
    name: "grip-raised",
    body: "grip",
    ribs: {
      preset: "ribs",
      on: "b:close",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 9,
      width: 0.003,
      height: 0.0012,
      fade: 0.008,
    },
  },
];

for (const r of RIBS) {
  const d0 = createDoc({
    name: r.name,
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "b",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: BODIES[r.body]!,
      inputs: [],
      names: [],
    },
    {
      id: "rb",
      kind: "pattern",
      solid: "w",
      stage: "features",
      params: r.ribs,
      inputs: ["b"],
      names: [],
    },
  ] as never).doc;
  const t = performance.now();
  const res = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  console.log(
    `${r.name}: ok ${res.ok}, ${Math.round(performance.now() - t)} ms`,
  );
  if (res.error) {
    console.log(`  error at ${res.error.id}: ${res.error.message}`);
    const b = res.results.get("b") as Part | undefined;
    if (b) console.log(`  faces: ${[...new Set(b.names())].join(", ")}`);
    continue;
  }
  const p = res.results.get("rb") as Part;
  for (const l of refLines(p)) console.log(`  ${l}`);
  const m = p.measure();
  console.log(`  closed ${m.closed}, solids ${m.solids}`);
  const mesh = partMesh(cad, p, 0.0001);
  fs.writeFileSync(
    path.join(out, `${r.name}.json`),
    JSON.stringify({
      ...meshToJSON(mesh),
      normals: Array.from(exactNormals(p, mesh)),
    }),
  );
}
