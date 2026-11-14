// P2.12 proof (from the P2.11 sheet, plus a capped end with wrapped ribs): one generated body with every detail kind (what an agent is shown as "what the
// kinds look like"), built with the finish, written as a mesh with the solid's own normals so
// the look CLI shades curved faces smoothly. Run from the repo root:
//   node docs/plans/3d-replan/handover/P2.12/kinds-sheet.ts <out folder>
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
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { exactNormals } from "../../../../../src/core3d/look/normals.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.12";
const extra = process.argv[3]
  ? JSON.parse(fs.readFileSync(process.argv[3], "utf8"))
  : [];
fs.mkdirSync(out, { recursive: true });

const rect = (u0: number, u1: number, v0: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const rod = (id: string, r: number, z0: number, z1: number, y: number) => ({
  id,
  kind: "body",
  params: {
    along: "z",
    stations: [
      { at: z0, name: "a", section: { circle: { center: [0, y], radius: r } } },
      { at: z1, name: "b", section: { circle: { center: [0, y], radius: r } } },
    ],
  },
});

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const steps: S[] = [
  {
    id: "housing",
    kind: "profile",
    params: {
      outline: rect(0, 0.14, 0, 0.05),
      plane: "left",
      width: 0.03,
      across: { chamfer: 0.002 },
    },
  },
  {
    id: "stock",
    kind: "profile",
    params: {
      outline: rect(0.14, 0.3, 0.004, 0.04),
      plane: "left",
      width: 0.03,
      across: { chamfer: 0.002 },
      swell: [
        { at: 0.15, width: 0.03 },
        { at: 0.22, width: 0.017 },
        { at: 0.29, width: 0.026 },
      ],
    },
  },
  {
    id: "guard",
    kind: "framed",
    inputs: ["housing"],
    params: {
      face: "housing:side_left",
      outline: { rounded: [0.04, 0.018, 0.006] },
      at: at(0.015, 0.02, -0.09),
      depth: "through",
      rim: { width: 0.003, height: 0.0015 },
    },
  },
  {
    id: "pad",
    kind: "padded_rim",
    inputs: ["guard"],
    params: { opening: "guard", round: 0.0012 },
  },
  {
    id: "tag",
    kind: "plate",
    inputs: ["pad"],
    params: {
      face: "housing:side_left",
      outline: { rect: [0.03, 0.01] },
      at: at(0.015, 0.04, -0.035),
      height: 0.0006,
      gap: 0.0006,
      label: true,
    },
  },
  {
    id: "seam",
    kind: "panel_line",
    inputs: ["tag"],
    params: {
      on: ["housing:side_left"],
      points: [
        [0.015, 0.007, -0.005],
        [0.015, 0.007, -0.06],
        [0.015, 0.04, -0.06],
      ],
      width: 0.0008,
      depth: 0.0005,
    },
  },
  {
    id: "grip_tex",
    kind: "texture_cut",
    inputs: ["stock"],
    params: {
      face: "stock:side_left",
      outline: { rounded: [0.05, 0.022, 0.005] },
      at: at(0.008, 0.022, -0.22),
      cell: "diamond",
      pitch: 0.0025,
      depth: 0.0003,
    },
  },
  ...extra,
  {
    id: "cap",
    kind: "profile",
    params: {
      outline: rect(0.3, 0.33, 0.004, 0.04),
      plane: "left",
      width: 0.03,
      across: { round: 0.003 },
    },
  },
  {
    id: "cap_ribs",
    kind: "pattern",
    inputs: ["cap"],
    params: {
      preset: "ribs",
      on: "cap:1",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 4,
      width: 0.002,
      height: 0.001,
      fade: 0.006,
    },
  },
  rod("coil", 0.014, 0, 0.02, 0.025),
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
  rod("knob", 0.005, 0.02, 0.045, 0.025),
  {
    id: "kn",
    kind: "knurl",
    inputs: ["knob"],
    params: { on: "knob:round", pitch: 0.0016, depth: 0.0003, length: 0.018 },
  },
  {
    id: "all",
    kind: "union",
    inputs: [
      "seam",
      extra.length ? extra[extra.length - 1].id : "grip_tex",
      "cap_ribs",
      "gear",
      "kn",
    ],
    params: {},
  },
  { id: "fin", kind: "finish", inputs: ["all"], params: { clamp: true } },
];

const d0 = createDoc({
  name: "kinds",
  solids: [{ name: "w", kind: "exact" }],
}).doc;
const doc = addOps(
  d0,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: (s.kind === "finish"
      ? "finish"
      : s.kind === "profile" || s.kind === "body"
        ? "form"
        : "features") as never,
    params: s.params as JsonObject,
    inputs: s.inputs ?? [],
    names: [],
  })),
).doc;
const cad = await loadCad();
const t = performance.now();
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
console.log(`ok ${r.ok}, ${Math.round(performance.now() - t)} ms`);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
for (const s of steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part) || s.kind === "finish") continue;
  const lines = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  if (lines.length) console.log(`${s.id} (${s.kind})\n  ${lines.join("\n  ")}`);
}
const last = r.results.get("fin") as Part;
const rep = finishReport(last);
if (rep) {
  console.log(finishLine(rep));
  for (const l of finishDetails(rep)) console.log(`  ${l}`);
}
const m = last.measure();
console.log(`fin: closed ${m.closed}, solids ${m.solids}`);
const mesh = partMesh(cad, last, 0.0001);
fs.writeFileSync(
  path.join(out, "kinds.json"),
  JSON.stringify({
    ...meshToJSON(mesh),
    normals: Array.from(exactNormals(last, mesh)),
  }),
);
console.log(`-> ${path.join(out, "kinds.json")}`);
