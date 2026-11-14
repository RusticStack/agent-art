// P2.12 proof: teeth across a V ring on one round face (the coil of the kinds sheet), with and
// without the finish. Writes <out>/teeth-ring-<case>.json for the look CLI and prints the replies.
// Run: node docs/plans/3d-replan/handover/P2.12/teeth-ring.ts <out folder>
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

const circle = { circle: { center: [0, 0.025], radius: 0.014 } };
const base = [
  {
    id: "coil",
    kind: "body",
    params: {
      along: "z",
      stations: [
        { at: 0, name: "a", section: circle },
        { at: 0.02, name: "b", section: circle },
      ],
    },
  },
  {
    id: "rings",
    kind: "groove_rings",
    inputs: ["coil"],
    params: {
      on: "coil:round",
      count: 3,
      depth: 0.0006,
      profile: "v",
      width: 0.0016,
    },
  },
  {
    id: "gear",
    kind: "teeth",
    inputs: ["rings"],
    params: {
      on: "coil:round",
      count: 36,
      depth: 0.0009,
      length: 0.006,
      at: 0.006,
      profile: "trapezoid",
      flank: 20,
    },
  },
];
const CASES: [string, unknown[]][] = [
  ["plain", base],
  [
    "finished",
    [
      ...base,
      { id: "fin", kind: "finish", inputs: ["gear"], params: { clamp: true } },
    ],
  ],
];
for (const [name, steps] of CASES) {
  const d0 = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  const doc = addOps(
    d0,
    (
      steps as {
        id: string;
        kind: string;
        inputs?: string[];
        params: unknown;
      }[]
    ).map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "finish"
        ? "finish"
        : s.kind === "body"
          ? "form"
          : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  if (r.error)
    console.log(`${name}: error at ${r.error.id}: ${r.error.message}`);
  const last = r.results.get(name === "plain" ? "gear" : "fin") as Part;
  for (const l of refLines(r.results.get("gear") as Part))
    console.log(`  ${l}`);
  const m = last.measure();
  console.log(
    `${name}: closed ${m.closed}, solids ${m.solids}, faces ${m.faces}`,
  );
  const mesh = partMesh(cad, last, 0.00005);
  fs.writeFileSync(
    path.join(out, `teeth-ring-${name}.json`),
    JSON.stringify({
      ...meshToJSON(mesh),
      normals: Array.from(exactNormals(last, mesh)),
    }),
  );
}
