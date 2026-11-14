// Proof on generated solids (item 6): each of the three test solids with three regions filled in
// different colours, one stamp on a named face, one edge mask from curvature, one outline mask;
// 8 textured views, the UV sheet with the base colour, and the map sheet.
// node docs/plans/3d-replan/handover/P4.1/proof.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { lookSheet, sheetLine } from "../../../../../src/core3d/look/sheet.ts";
import { bake, bakeLine } from "../../../../../src/core3d/surface/bake.ts";
import { compose, stackLine } from "../../../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import { bodyOwners } from "../../../../../src/core3d/surface/select.ts";
import { mapSheet, uvSheet } from "../../../../../src/core3d/surface/sheet.ts";
import { unwrap, unwrapLine } from "../../../../../src/core3d/surface/unwrap.ts";
import { block, round, soft } from "../../../../../test/3d/surface/solids.ts";

const out = process.argv[2] ?? "evidence/P4.1";
fs.mkdirSync(out, { recursive: true });
const edge: LayerSpec = { id: "edges", kind: "fill", mask: { curvature: [0.3, 1] }, colour: "#e8e4da", roughness: 0.35 };
const cases: [string, typeof block, LayerSpec[]][] = [
  [
    "block",
    block,
    [
      { id: "body", kind: "fill", on: { body: "blk" }, colour: "#5a6470", roughness: 0.6 },
      { id: "pocket", kind: "fill", on: { region: "pk" }, colour: "#2f8f4e" },
      { id: "boss", kind: "fill", on: { region: "bs" }, colour: "#c28a1c", metallic: 1, roughness: 0.3 },
      edge,
      { id: "panel", kind: "fill", mask: { outline: { loop: [[-0.02, 0.005], [0.02, 0.005], [0.025, 0.035], [-0.025, 0.035]], view: "front" } }, colour: "#8a2a2a" },
      { id: "badge", kind: "stamp", face: "blk:base.right", shape: "triangle", size: 0.025, colour: "#f2c200" },
    ],
  ],
  [
    "round",
    round,
    [
      { id: "rod", kind: "fill", on: { region: "rod" }, colour: "#4a5a6a" },
      { id: "ring0", kind: "fill", on: { region: "rings.0" }, colour: "#c03a2b" },
      { id: "ring12", kind: "fill", on: { region: ["rings.1", "rings.2"] }, colour: "#2b7ac0" },
      edge,
      { id: "badge", kind: "stamp", face: "rod:end_b", shape: "ring", size: 0.022, colour: "#f2c200" },
      { id: "stripe", kind: "fill", mask: { outline: { loop: [[-0.004, -0.02], [0.004, -0.02], [0.004, 0.02], [-0.004, 0.02]], view: "left" } }, colour: "#111111" },
    ],
  ],
  [
    "soft",
    soft,
    [
      { id: "body", kind: "fill", on: { region: "pod:body" }, colour: "#d9d6cf" },
      { id: "nose", kind: "fill", on: { region: "pod:nose" }, colour: "#3d4b5c" },
      { id: "tail", kind: "fill", on: { region: "pod:tail" }, colour: "#b0402c" },
      edge,
      { id: "badge", kind: "stamp", face: "pod:body", at: { point: [0.05, 0, -0.01] }, shape: "disc", size: 0.025, colour: "#1d6fd1" },
      { id: "band", kind: "fill", mask: { outline: { loop: [[-0.06, -0.012], [0.06, -0.012], [0.06, -0.004], [-0.06, -0.004]], view: "left" } }, colour: "#222222" },
    ],
  ],
];
for (const [name, f, layers] of cases) {
  const { mesh, doc } = await f();
  const t0 = performance.now();
  const l = unwrap(mesh, { size: 1024 });
  const owners = doc ? bodyOwners(doc.ops) : undefined;
  const b = bake(mesh, l, { occlusion: { rays: 24 }, owners });
  const flat = compose(mesh, l, b, layers, { owners });
  const ms = performance.now() - t0;
  console.log(`${name}: ${(ms / 1000).toFixed(1)} s, maps ${l.size} x ${l.size}\n  ${unwrapLine(l)}\n  ${bakeLine(b)}\n  ${stackLine(flat)}`);
  const s = await lookSheet(texturedMesh(mesh, l, flat), { mode: "textured", tile: 700 });
  const p = path.join(out, `${name}-textured.png`);
  fs.writeFileSync(p, s.png);
  console.log("  " + sheetLine(s, p));
  fs.writeFileSync(path.join(out, `${name}-uv.png`), uvSheet(l, { image: flat.baseColor }));
  fs.writeFileSync(path.join(out, `${name}-uv-regions.png`), uvSheet(l));
  fs.writeFileSync(path.join(out, `${name}-maps.png`), mapSheet(b, undefined, 512));
}
