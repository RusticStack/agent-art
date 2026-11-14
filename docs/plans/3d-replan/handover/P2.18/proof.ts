// P2.18 proof on generated shapes: (1) a housing whose side is in pieces (its width steps along
// the body) carrying a pocket, two panel lines, a grid of vents and a row across the pieces; (2) a
// faceted collar with a panel on every flat in one statement; (3) a document with six deliberate
// faults built once, every fault named. Writes <out>/<name>.json meshes and <out>/replies.txt;
// sheets by `node src/core3d/look/cli.ts <out>/<name>.json <png>`.
// Run: node docs/plans/3d-replan/handover/P2.18/proof.ts <out>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.18/proof";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
type S = { id: string; kind: string; params: unknown; inputs?: string[] };
const BODIES = new Set(["profile", "turned"]);
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "p", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (BODIES.has(s.kind) ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs:
        s.inputs ?? (i === 0 || BODIES.has(s.kind) ? [] : [all[i - 1]!.id]),
      names: [],
    })),
  ).doc;
const replies: string[] = [];
async function run(name: string, steps: S[]) {
  const t = performance.now();
  const r = await new HardBuilder(cad).build(docOf(steps));
  replies.push(
    `== ${name} (${Math.round(performance.now() - t)} ms)`,
    ...buildReply(r),
  );
  const last = r.results.get(r.last!) as Part;
  for (const s of steps) {
    const v = r.results.get(s.id);
    if (v instanceof Part && s.kind !== "union") {
      const l = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
      if (l.length) replies.push(`  ${s.id}: ${l.join(" | ").slice(0, 600)}`);
    }
  }
  const m = last.measure();
  replies.push(
    `  model: ${m.closed ? "closed" : "NOT closed"}, ${m.solids} solid(s), ${m.faces} faces`,
  );
  fs.writeFileSync(
    path.join(out, `${name}.json`),
    JSON.stringify(meshToJSON(partMesh(cad, last, 0.0002))),
  );
}

// ---- 1. the pieced side ----
const stepped = {
  start: [-0.2, 0],
  segments: [
    { to: [0.2, 0] },
    { to: [0.2, 0.05] },
    { to: [0.1, 0.07] },
    { to: [0, 0.07] },
    { to: [0, 0.1] },
    { to: [-0.2, 0.1] },
  ],
  close: true,
};
const bevel = (w: number, b: number, t: number) => [
  [w, "bottom"],
  [w, -b],
  [t, "top"],
];
const pt = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
await run("pieced", [
  {
    id: "housing",
    kind: "profile",
    params: {
      outline: stepped,
      width: 0.084,
      across: {
        stations: [
          { at: -0.2, shape: bevel(0.084, 0.012, 0.06) },
          { at: 0, shape: bevel(0.07, 0.01, 0.05) },
        ],
        follow: "top",
      },
    },
  },
  {
    id: "pk",
    kind: "pocket",
    params: {
      face: "housing:side_left",
      outline: { rounded: [0.12, 0.012, 0.003] },
      depth: 0.003,
      at: pt(0.042, 0.022, 0),
    },
  },
  {
    id: "line_a",
    kind: "panel_line",
    params: {
      on: ["housing:side_left"],
      points: [
        [0.042, 0.04, 0.17],
        [0.042, 0.04, -0.17],
      ],
      width: 0.001,
      depth: 0.0006,
    },
  },
  {
    id: "line_b",
    kind: "panel_line",
    params: {
      on: ["housing:side_left"],
      points: [
        [0.042, 0.006, 0.17],
        [0.042, 0.006, -0.17],
      ],
      width: 0.001,
      depth: 0.0006,
    },
  },
  {
    id: "vents",
    kind: "pattern",
    params: {
      on: "housing:side_left",
      feature: {
        kind: "pocket",
        outline: { rounded: [0.006, 0.008, 0.0015] },
        depth: 0.0015,
      },
      layout: { type: "grid", rows: 1, cols: 9, pitch: 0.032 },
      at: pt(0.042, 0.034, 0),
      allow_overlap: true,
    },
  },
  {
    id: "bolts",
    kind: "pattern",
    params: {
      on: "housing:side_left",
      feature: { kind: "boss", outline: { circle: 0.005 }, height: 0.0015 },
      row: {
        first: [-0.17, 0.011],
        last: [0.17, 0.011],
        count: 7,
        view: "left",
      },
    },
  },
]);

// ---- 2. the faceted collar ----
await run("collar", [
  {
    id: "c",
    kind: "turned",
    params: {
      axis: [
        [0, 0, -0.08],
        [0, 0, 0.08],
      ],
      stations: [
        { at: 0, d: 0.03 },
        { at: 0.03, d: 0.03 },
        { at: 0.03, d: 0.06 },
        { at: 0.13, d: 0.06 },
        { at: 0.13, d: 0.03 },
        { at: 0.16, d: 0.03 },
      ],
      segments: [null, { facets: 12, ends: { chamfer: 0.002 } }, null],
    },
  },
  {
    id: "panels",
    kind: "pattern",
    params: {
      on: "c:seg1",
      feature: {
        kind: "boss",
        outline: { rounded: [0.07, 0.009, 0.002] },
        height: 0.0012,
      },
      layout: { type: "flats" },
    },
  },
  {
    id: "wins",
    kind: "pattern",
    params: {
      on: "c:seg1",
      feature: { kind: "pocket", outline: { circle: 0.004 }, depth: 0.001 },
      layout: { type: "flats", flats: [0, 2, 4, 6, 8, 10], station: 0.038 },
    },
  },
]);

// ---- 3. six deliberate faults, one build ----
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const slab = (id: string, o: unknown, width: number): S => ({
  id,
  kind: "profile",
  params: { outline: o, plane: "left", width },
});
await run("faults", [
  slab("a", rect(0, 0, 0.2, 0.06), 0.04),
  {
    id: "p_off",
    kind: "pocket",
    inputs: ["a"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      at: pt(0.02, 0.03, -0.5),
    },
  },
  {
    id: "b_on",
    kind: "boss",
    inputs: ["p_off"],
    params: { face: "p_off:floor", outline: { circle: 0.004 }, height: 0.002 },
  },
  {
    id: "p_small",
    kind: "pocket",
    inputs: ["b_on"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.01, 0.01] },
      depth: 0.002,
      at: pt(0.02, 0.03, -0.1),
    },
  },
  {
    id: "p_big",
    kind: "pocket",
    inputs: ["p_small"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.04, 0.03] },
      depth: 0.004,
      at: pt(0.02, 0.03, -0.11),
      allow_overlap: true,
    },
  },
  {
    id: "row",
    kind: "pattern",
    inputs: ["p_big"],
    params: {
      on: "a:side_left",
      feature: {
        kind: "pocket",
        outline: { rect: [0.012, 0.01] },
        depth: 0.001,
      },
      layout: { type: "across", count: 40 },
    },
  },
  slab("c", rect(0, 0, 0.05, 0.03), -0.01),
  {
    id: "c_pk",
    kind: "pocket",
    inputs: ["c"],
    params: { face: "c:side_left", outline: { circle: 0.005 }, depth: 0.001 },
  },
  slab("far", rect(0.5, 0, 0.55, 0.03), 0.02),
  slab("inner", rect(0.05, 0.01, 0.1, 0.03), 0.01),
  {
    id: "all",
    kind: "union",
    inputs: ["row", "c_pk", "far", "inner"],
    params: {},
  },
]);
fs.writeFileSync(path.join(out, "replies.txt"), replies.join("\n"));
console.log(replies.join("\n"));
