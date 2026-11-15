// P2.25 item 1: what the present statements say of a grip, strut and foot as one piece and of a
// ridged foregrip. A generated outline (not a traced one); each case is built on its own and its
// reply or refusal printed.
//   node docs/plans/3d-replan/handover/P2.25/probe.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import fs from "node:fs";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const OUT = process.env.OUT ?? "C:/dev-overflow/claude-tmp/P2.25/evidence/probe";
fs.mkdirSync(OUT, { recursive: true });
const studio = new Studio();
let shot = 0;

const cad = await loadCad();

// grip, strut and foot as one outline in the left plane: u toward the rear, v up (metres)
export const PIECE = {
  start: [0, 0],
  segments: [
    { to: [0.032, 0], name: "top" },
    { to: [0.05, -0.035], name: "back" },
    { to: [0.2, -0.05], name: "strut_top" },
    { to: [0.2, -0.066], name: "strut_end" },
    { to: [0.075, -0.08], name: "strut_low" },
    { to: [0.055, -0.1], name: "foot_back" },
    { to: [0.02, -0.108], name: "foot_low" },
    { to: [0.012, -0.098], name: "toe" },
  ],
  close: true,
  corners: [
    { at: "back", fillet: 0.015 },
    { at: "strut_low", fillet: 0.008 },
  ],
};
// a foregrip with a curved front (an arc through a point)
export const FORE = {
  start: [0, 0],
  segments: [
    { to: [0.05, 0], name: "top" },
    { to: [0.05, -0.08], name: "back" },
    { to: [0.012, -0.08], name: "low" },
    { to: [0, 0], through: [-0.004, -0.04], name: "front" },
  ],
};

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function run(label: string, steps: S[]) {
  const d0 = createDoc({ name: "p", solids: [{ name: "w", kind: "exact" }] }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (["profile", "body"].includes(s.kind) ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const t = performance.now();
  try {
    const r = await rebuildHard(cad, doc, {}, undefined, {});
    const last = steps[steps.length - 1]!.id;
    const p = r.report.results.get(last) as Part | undefined;
    const m = p?.measure();
    console.log(`\n## ${label} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
    console.log(r.lines.slice(0, 14).join("\n"));
    if (m)
      console.log(
        `measure: closed ${m.closed}, solids ${m.solids}, faces ${p!.faces({}).items.length}, size ${m.bounds.size.map((v) => v.toFixed(4)).join(" x ")} m`,
      );
    if (p) {
      console.log(refLines(p).slice(0, 6).join("\n"));
      const f = `${OUT}/${++shot}.json`;
      fs.writeFileSync(f, JSON.stringify(meshToJSON(partMesh(cad, p))));
      const s = await studio.sheet(await studio.readMesh(f), { tile: 700, views: ["left", "front_left", "front"], columns: 3 });
      fs.writeFileSync(f.replace(/json$/, "png"), s.png);
    }
    r.builder.dispose();
  } catch (e) {
    console.log(`\n## ${label}: threw ${(e as Error).message}`);
  }
}

const piece = (extra: object): S => ({
  id: "g",
  kind: "profile",
  params: { outline: PIECE, plane: "left", width: 0.03, ...extra },
});
await run("a: one outline, concave fillets by corners, round 0.003", [
  piece({ across: { round: 0.003 } }),
]);
await run("b: swell along u, grip 30 mm, strut 16 mm", [
  piece({
    across: { round: 0.003 },
    swell: [
      { at: 0.03, width: 0.03 },
      { at: 0.09, width: 0.016 },
    ],
  }),
]);
await run("c1: a large round as a pillow (12 mm on 30 mm)", [
  piece({ across: { round: 0.012 } }),
]);
await run("c2: across shape (rows by height, not by distance from the outline)", [
  piece({
    across: {
      shape: [
        [0.018, "bottom"],
        [0.03, 0.04],
        [0.018, "top"],
      ],
    },
  }),
]);
await run("d: round varying by swell station (6 mm at the grip, 2 mm at the strut)", [
  piece({
    across: { round: 0.006 },
    swell: [
      { at: 0.03, width: 0.03, across: 0.006 },
      { at: 0.09, width: 0.016, across: 0.002 },
    ],
  }),
]);
await run("e: a pocket whose outline is the piece's own outline inset 4 mm", [
  piece({ across: { round: 0.003 } }),
  {
    id: "panel",
    kind: "pocket",
    inputs: ["g"],
    params: {
      face: "g:side_left",
      outline: { loop: { ...PIECE, offset: -0.004 } },
      depth: 0.001,
    },
  },
]);
await run("f: a band along the back edge round the fillet (a boss on the outline side)", [
  piece({ across: { round: 0.003 } }),
  {
    id: "strap",
    kind: "boss",
    inputs: ["g"],
    params: { face: "g:back", outline: { rect: [0.03, 0.012] }, height: 0.001 },
  },
]);
await run("g: wrapped ribs on the curved front, 8 ribs", [
  {
    id: "b",
    kind: "profile",
    params: { outline: FORE, plane: "left", width: 0.022, across: { round: 0.003 } },
  },
  {
    id: "rb",
    kind: "pattern",
    inputs: ["b"],
    params: {
      preset: "ribs",
      on: "b:front",
      wrap: ["side_left", "side_right"],
      along: "up",
      count: 8,
      width: 0.004,
      height: 0.003,
    },
  },
]);
await studio.close();
process.exit(0);
