// P2.25 generated proof: a grip, strut and foot piece and a ridged foregrip of our own design,
// each stated as a shaped piece and the old way (prism, bar, box; a slab with straight bars).
// Eight views, close-ups, clay and in flat colours by region.
//   node docs/plans/3d-replan/handover/P2.25/proof.ts <out dir>
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/P2.25/evidence/proof";
fs.mkdirSync(out, { recursive: true });
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const P = (id: string, params: object): S => ({ id, kind: "profile", params: { plane: "left", ...params } });

// ---- the grip, strut and foot as one shaped piece (statements: 22 lines) ----
const PIECE: S[] = [
  P("g", {
    width: 0.032,
    outline: {
      start: [0, 0],
      segments: [
        { to: [0.03, 0], name: "top" }, { to: [0.052, -0.04], name: "back" },
        { to: [0.19, -0.052], name: "strut_top" }, { to: [0.19, -0.07], name: "strut_end" },
        { to: [0.07, -0.084], name: "strut_low" }, { to: [0.05, -0.104], name: "heel" },
        { to: [0.018, -0.11], name: "foot_low" }, { to: [0.008, -0.1], name: "toe" },
      ],
      close: true,
      corners: [{ at: "back", fillet: 0.016 }, { at: "strut_low", fillet: 0.01 }, { at: "heel", fillet: 0.006 }],
    },
    swell: [{ at: 0.045, width: 0.032 }, { at: 0.1, width: 0.018 }],
    across: { pillow: { edge: 0.018, reach: [{ at: 0.02, reach: 0.009 }, { at: 0.12, reach: 0.005 }], steps: 3 } },
  }),
  { id: "panel", kind: "pocket", inputs: ["g"], params: { face: "g:side_left", outline: { rounded: [0.01, 0.026, 0.003] }, at: [{ rel: "offset_from", point: [0.016, -0.04, -0.022], by: [0, 0] }], turn: 12, depth: 0.0012 } },
];
// ---- the same the old way: a grip prism, a strut bar and a foot box (12 lines) ----
const OLD_PIECE: S[] = [
  P("grip", { width: 0.032, across: { chamfer: 0.0015 }, outline: { start: [0, 0], segments: [{ to: [0.03, 0] }, { to: [0.06, -0.1] }, { to: [0.012, -0.1] }], close: true } }),
  P("strut", { width: 0.018, across: { chamfer: 0.0015 }, outline: { start: [0.045, -0.05], segments: [{ to: [0.19, -0.052] }, { to: [0.19, -0.07] }, { to: [0.045, -0.072] }], close: true } }),
  P("foot", { width: 0.03, across: { chamfer: 0.0015 }, outline: { start: [0.008, -0.096], segments: [{ to: [0.07, -0.096] }, { to: [0.07, -0.11] }, { to: [0.008, -0.11] }], close: true } }),
  { id: "all", kind: "union", inputs: ["grip", "strut", "foot"], params: {} },
];
// ---- a ridged foregrip (16 lines) ----
const FORE: S[] = [
  P("fg", {
    width: 0.026,
    outline: {
      start: [0, 0],
      segments: [
        { to: [0.06, 0], name: "top" }, { to: [0.06, -0.075], name: "back" },
        { to: [0.03, -0.088], name: "low" }, { to: [0, 0], through: [0.002, -0.05], name: "front" },
      ],
      close: true,
    },
    across: { pillow: { edge: 0.016, reach: 0.006, steps: 3 } },
    ridges: { side: "front", count: 11, width: 0.0035, height: 0.0025, length: [0.016, 0.009] },
  }),
];
// ---- the same the old way: a slab with straight bars on its side (8 lines) ----
const OLD_FORE: S[] = [
  P("fg", { width: 0.026, across: { round: 0.003 }, outline: FORE[0]!.params && (FORE[0]!.params as { outline: object }).outline }),
  { id: "bars", kind: "pattern", inputs: ["fg"], params: { on: "fg:side_left", feature: { kind: "boss", outline: { slot: [0.012, 0.0025] }, height: 0.0012 }, layout: { type: "across", along: "up", count: 9 } } },
];

const cad = await loadCad();
const studio = new Studio();
const STAGE: Record<string, string> = { profile: "form", union: "features" };
async function run(name: string, steps: S[], colours: { region: string; colour: string }[], box: [number[], number[]]) {
  const d0 = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  const doc = addOps(d0, steps.map((s) => ({ id: s.id, kind: s.kind, solid: "w", stage: (STAGE[s.kind] ?? "features") as never, params: s.params as JsonObject, inputs: s.inputs ?? [], names: [] }))).doc;
  const t = performance.now();
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const p = r.report.results.get(steps[steps.length - 1]!.id) as Part;
  console.log(`## ${name}: ${((performance.now() - t) / 1000).toFixed(1)} s, ${steps.length} statement(s)`);
  console.log(r.lines.filter((l, i) => i === 0 || /refused/.test(l)).join("\n"));
  for (const s of steps) {
    const q = r.report.results.get(s.id) as Part | undefined;
    if (q) for (const l of refLines(q)) console.log(`  ${s.id}: ${l}`);
  }
  const m = p.measure();
  console.log(`  closed ${m.closed}, solids ${m.solids}, faces ${p.faces({}).items.length}`);
  const f = `${out}/${name}.json`;
  fs.writeFileSync(f, JSON.stringify(meshToJSON(partMesh(cad, p))));
  const mesh = await studio.readMesh(f);
  const sheets: [string, object][] = [
    ["eight", {}],
    ["eight-colour", { flat: colours }],
    ["close", { views: ["left", "front_left", "front", "back_right"], close: { box, pad: 0.004 } }],
    ["close-colour", { views: ["left", "front_left", "front", "back_right"], close: { box, pad: 0.004 }, flat: colours }],
  ];
  for (const [k, o] of sheets) {
    const s = await studio.sheet(mesh, { tile: 700, ...o });
    fs.writeFileSync(`${out}/${name}-${k}.png`, s.png);
  }
}
const DARK = "#27302f";
const RUB = "#141616";
const pieceCol = [{ region: "g", colour: DARK }, { region: "panel", colour: RUB }, { region: "grip", colour: DARK }, { region: "strut", colour: DARK }, { region: "foot", colour: DARK }];
const foreCol = [{ region: "fg", colour: DARK }, { region: "fg:ridge_top", colour: RUB }, { region: "fg:ridge_side", colour: RUB }, { region: "bars", colour: RUB }];
const gripBox: [number[], number[]] = [[-0.017, -0.112, -0.08], [0.017, 0.002, 0.002]];
const foreBox: [number[], number[]] = [[-0.016, -0.09, -0.062], [0.016, 0.002, 0.006]];
await run("piece-new", PIECE, pieceCol, gripBox);
await run("piece-old", OLD_PIECE, pieceCol, gripBox);
await run("fore-new", FORE, foreCol, foreBox);
await run("fore-old", OLD_FORE, foreCol, foreBox);
await studio.close();
process.exit(0);
