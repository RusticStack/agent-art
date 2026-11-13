// P2.2 proof: every feature kind on a flat, a raked and a curved face, one body per kind laid
// out in a 4 x 2 grid (columns along X, rows along Z). Writes <out>/<face kind>.json (clay) and
// <face kind>-colors.json (body grey; floor blue, walls red, tops green, rim yellow, inner
// slope orange, outer slope magenta, panel and plate sides cyan) and prints the replies; render:
//   node src/core3d/look/cli.ts <out>/flat.json <out>/flat.png --views front,back,left,right,top,bottom,front_left,back_right
// Run: node docs/plans/3d-replan/handover/P2.2/proof.ts evidence/P2.2
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { applyFeature } from "../../../../../src/core3d/hard/features.ts";
import type { FeatureKind, FeatureSpec } from "../../../../../src/core3d/hard/features.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { blockSection } from "../../../../../test/3d/hard/features-bodies.ts";

const out = process.argv[2] ?? "evidence/P2.2";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

const SMALL = { length: 0.1, width: 0.05, height: 0.04, slantLow: 0.012, slantBack: 0.045 };
const block = () =>
  Part.extrude(cad, { id: "block", section: blockSection(SMALL), distance: [0.025, 0.025] });
const cylinder = () =>
  Part.extrude(cad, {
    id: "cyl",
    section: {
      start: [0.022, 0],
      segments: [
        { to: [-0.022, 0], through: [0, 0.022] },
        { to: [0.022, 0], through: [0, -0.022] },
      ],
      plane: "front",
    },
    distance: [0.05, 0.05],
  });

const KINDS: [FeatureKind, Omit<FeatureSpec, "face">][] = [
  ["pocket", { outline: { rounded: [0.022, 0.016, 0.003] }, depth: 0.005, slope: 15 }],
  ["step", { width: 0.008, depth: 0.004 }],
  ["slot", { outline: { slot: [0.026, 0.008] }, depth: 0.004 }],
  ["opening", { outline: { polygon: 6, size: 0.016 } }],
  ["boss", { outline: { circle: 0.014 }, height: 0.006, slope: 12 }],
  ["panel", { outline: { rect: [0.026, 0.02] }, depth: 0.004, corner: 0.002, gap: 0.002, inset: 0.0015 }],
  ["plate", { outline: { rounded: [0.024, 0.016, 0.003] }, height: 0.003, gap: 0.0012 }],
  [
    "framed",
    {
      outline: { circle: 0.012 },
      rim: { width: 0.005, height: 0.003, depth: 0.002, slope_out: 25, slope_in: 20 },
    },
  ],
];
const HOSTS = [
  { label: "flat", make: block, face: "block:side.3", edge: "block:side.3|block:side.close" },
  { label: "raked", make: block, face: "block:side.2", edge: "block:side.1|block:side.2" },
  { label: "curved", make: cylinder, face: "cyl:side.0#1", edge: "cyl:cap.end|cyl:side.0#1" },
] as const;

const COLORS: [RegExp, [number, number, number]][] = [
  [/:floor/, [0.25, 0.45, 0.95]],
  [/:wall\./, [0.9, 0.3, 0.25]],
  [/:top/, [0.3, 0.8, 0.35]],
  [/:rim\.in\./, [0.95, 0.55, 0.15]],
  [/:rim\.out\./, [0.85, 0.3, 0.85]],
  [/:rim/, [0.95, 0.85, 0.2]],
  [/:(panel|plate)\./, [0.2, 0.85, 0.9]],
];
const colourOf = (name: string): [number, number, number] =>
  name.startsWith("block:") || name.startsWith("cyl:")
    ? [0.7, 0.7, 0.7]
    : (COLORS.find(([re]) => re.test(name))?.[1] ?? [1, 1, 1]);

for (const h of HOSTS) {
  const pos: number[] = [];
  const idx: number[] = [];
  const col: number[] = [];
  const clay: number[] = [];
  console.log(`--- ${h.label} (${h.face})`);
  KINDS.forEach(([kind, spec], i) => {
    const p = h.make();
    const t = performance.now();
    const r = applyFeature(cad, p, kind, kind, {
      ...spec,
      face: h.face,
      ...(kind === "step" ? { edge: h.edge } : {}),
    } as FeatureSpec);
    console.log(`${r.text} (${(performance.now() - t).toFixed(0)} ms)`);
    const m = partMesh(cad, p, 0.0001);
    const dx = (i % 4) * 0.08 - 0.12;
    const dz = Math.floor(i / 4) * 0.14 - 0.07;
    const base = pos.length / 3;
    for (let v = 0; v < m.positions.length / 3; v++)
      pos.push(m.positions[v * 3]! + dx, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]! + dz);
    for (let tr = 0; tr < m.triangles.length / 3; tr++) {
      idx.push(base + m.triangles[tr * 3]!, base + m.triangles[tr * 3 + 1]!, base + m.triangles[tr * 3 + 2]!);
      col.push(...colourOf(m.regions[m.region[tr]!]!.name));
      clay.push(0.72, 0.72, 0.72);
    }
    p.dispose();
  });
  fs.writeFileSync(path.join(out, `${h.label}.json`), JSON.stringify({ positions: pos, indices: idx }));
  fs.writeFileSync(
    path.join(out, `${h.label}-colors.json`),
    JSON.stringify({ positions: pos, indices: idx, faceColors: col }),
  );
  console.log(`wrote ${h.label}.json, ${h.label}-colors.json: ${idx.length / 3} triangles`);
}
