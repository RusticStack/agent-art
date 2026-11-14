// Public proof of depth from a second view (P2.13 item 1): a stepped model of known widths
// rendered in perspective, the camera from mid-plane pairs, widths measured on a model with
// wrong widths. Writes picture.png, overlay.png (model through the solved camera, a colour per
// body, pairs) and widths.png (model side edges orange dashed, edges found green).
// Run: node docs/plans/3d-replan/handover/P2.13/depth-public.ts <out dir> [round]
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  encodePng,
  renderCrop,
} from "../../../../../src/core3d/backends/picture.ts";
import {
  addOps,
  createDoc,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { camBasis } from "../../../../../src/core3d/ref/campairs.ts";
import {
  measureWidths,
  meshEdges,
  overlaySvg,
  projectBasis,
  shadedRender,
  solvePointCamera,
  widthSvg,
} from "../../../../../src/core3d/ref/depth.ts";

const [out = "evidence/P2.13/depth", flag] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
async function model(w: number[], across: JsonObject = {}) {
  const steps = [
    [
      "receiver",
      "profile",
      { outline: rect(0, 0, 0.2, 0.05), plane: "left", width: w[0], ...across },
    ],
    [
      "grip",
      "profile",
      { outline: rect(0.12, -0.08, 0.16, 0), plane: "left", width: w[1] },
    ],
    [
      "top",
      "profile",
      { outline: rect(0.02, 0.05, 0.18, 0.065), plane: "left", width: w[2] },
    ],
    [
      "barrel",
      "body",
      {
        along: "z",
        stations: [
          {
            at: -0.01,
            name: "a",
            section: { circle: { center: [0, 0.025], radius: w[3] } },
          },
          {
            at: 0.08,
            name: "b",
            section: { circle: { center: [0, 0.025], radius: w[3] } },
          },
        ],
      },
    ],
  ] as const;
  const d0 = createDoc({
    name: "m",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    ...steps.map(([id, kind, params]) => ({
      id,
      kind,
      solid: "w",
      stage: "form" as never,
      params: params as unknown as JsonObject,
      inputs: [],
      names: [],
    })),
    {
      id: "all",
      kind: "union",
      solid: "w",
      stage: "features" as never,
      params: {},
      inputs: steps.map((s) => s[0]),
      names: [],
    },
  ]).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  if (r.error) throw new Error(r.error.message);
  return partMesh(cad, r.results.get("all") as Part, 0.0001);
}
const W = 1200;
const H = 800;
const truth = await model(
  [0.03, 0.044, 0.018, 0.008],
  flag === "round" ? { across: { round: 0.004 } } : {},
);
const cam = camBasis(
  { az: 38, el: 24, roll: 4, fov: 34, distance: 0.42, sx: 20, sy: -15 },
  [0, 0, -0.08],
  W,
  H,
);
const pic = shadedRender(truth, cam, W, H);
const picFile = path.join(out, "picture.png");
await encodePng(pic, picFile);
const MID: [string, [number, number, number]][] = [
  ["muzzle", [0, 0.025, 0.08]],
  ["front_low", [0, 0, 0]],
  ["front_high", [0, 0.05, 0]],
  ["top_front", [0, 0.065, -0.02]],
  ["top_rear", [0, 0.065, -0.18]],
  ["rear_top", [0, 0.05, -0.2]],
  ["grip_toe", [0, -0.08, -0.12]],
];
const pairs = MID.map(([name, X]) => ({
  name,
  model: X,
  picture: projectBasis(cam, X)!,
}));
const c = solvePointCamera(pairs, W, H, { fov: [15, 60] });
for (const l of c.lines) console.log(l);
const wrong = await model([0.022, 0.022, 0.022, 0.0055]);
const E = meshEdges(wrong);
const full = { x: 0, y: 0, w: W, h: H };
await renderCrop(
  picFile,
  full,
  1,
  { left: 0, top: 0 },
  overlaySvg(E, c.basis, W, H, { pairs: c.pairs }),
  path.join(out, "overlay.png"),
);
const t = performance.now();
const r = measureWidths(wrong, c.basis, pic, { against: "receiver", edges: E });
console.log(`widths in ${Math.round(performance.now() - t)} ms`);
for (const l of r.lines) console.log(l);
await renderCrop(
  picFile,
  full,
  1,
  { left: 0, top: 0 },
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${widthSvg(r.bodies)}</svg>`,
  path.join(out, "widths.png"),
);
console.log(`-> ${out}`);
