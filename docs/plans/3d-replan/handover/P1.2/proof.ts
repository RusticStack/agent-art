// P1.2 proof: three exact parts, every named face in its own colour on the studio sheet.
// Run from the worktree: node docs/plans/3d-replan/handover/P1.2/proof.ts <out dir>
// Prints time per operation kind on the 40-cut case and memory after the run.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { Frame } from "../../../../../src/core3d/backends/cad.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";
import { buildCaseA, rect } from "../../../../../test/3d/kernel/exact-cases.ts";

const out = process.argv[2] ?? "evidence/P1.2";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

function hsl(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

async function sheet(part: Part, file: string, views: string[]): Promise<void> {
  const { shape, names } = part.regions();
  const m = cad.mesh(shape, 0.0001, 0.2);
  // one colour per distinct name (pieces of one name share it)
  const base = names.map((n) => n.replace(/#\d+$/, ""));
  const ids = [...new Set(base)];
  const colourOf = ids.map((_, i) => hsl((i * 0.61803398875) % 1, 0.65, 0.55));
  const faceColors: number[] = [];
  for (const f of m.faceOfTriangle)
    faceColors.push(...colourOf[ids.indexOf(base[f])]);
  const s = await lookSheet(
    {
      positions: Float32Array.from(m.positions),
      indices: m.triangles,
      faceColors,
    },
    { views, colors: true, tile: 760 },
  );
  fs.writeFileSync(path.join(out, file), s.png);
  console.log(
    `${file}: ${part.measure().faces} faces, ${ids.length} names, ${m.triangles.length / 3} triangles, unnamed ${part.unnamedCount}, closed ${part.measure().closed}`,
  );
}

const ROUND = ["0", "1", "2", "3"].map((at) => ({ at, fillet: 0.012 }));
// 1. lofted body with a shelled interior, opened at its wide end
const body = Part.loft(cad, {
  id: "pod",
  sections: [
    { ...rect(0, 0, 0.12, 0.07), plane: "front", corners: ROUND },
    { ...rect(0, 0.005, 0.09, 0.06), plane: "front", at: 0.12, corners: ROUND },
    { ...rect(0, 0.01, 0.05, 0.045), plane: "front", at: 0.24, corners: ROUND },
  ],
});
// a cut-away so the inside shows on the sheet
body.cut(
  Part.extrude(cad, {
    id: "cutaway",
    section: { ...rect(-0.115, 0.01, 0.17, 0.1), plane: "left", at: 0 },
    distance: 0.2,
  }),
);
body.shell({ id: "hollow", thickness: 0.003, open: ["pod:cap.start"] });
await sheet(body, "loft-shell.png", [
  "front_left",
  "back_right",
  "front",
  "30:-35",
]);
body.dispose();

// 2. revolved flange with a bolt circle of six holes and a centre bore
const flange = Part.revolve(cad, {
  id: "flange",
  section: {
    plane: "front",
    start: [0.012, 0],
    segments: [
      { to: [0.06, 0], name: "under" },
      { to: [0.06, 0.012], name: "rim" },
      { to: [0.03, 0.012], name: "face" },
      { to: [0.024, 0.03], name: "neck" },
      { to: [0.012, 0.03], name: "top" },
      { to: [0.012, 0], name: "bore" },
    ],
  },
  axis: "y",
});
const down: Frame = {
  origin: [0, 0.013, 0],
  xDir: [1, 0, 0],
  normal: [0, -1, 0],
};
for (let i = 0; i < 6; i++) {
  const a = (i * Math.PI) / 3;
  flange.cut(
    Part.extrude(cad, {
      id: `bolt${i}`,
      section: {
        circle: {
          center: [0.045 * Math.cos(a), 0.045 * Math.sin(a)],
          radius: 0.004,
        },
        frame: down,
      },
      distance: 0.02,
    }),
  );
}
flange.chamfer({
  id: "edge",
  edges: { between: ["bolt*", "flange:*"] },
  distance: 0.0008,
});
await sheet(flange, "revolve-bolts.png", [
  "front_left",
  "top",
  "30:-35",
  "front",
]);
flange.dispose();

// 3. the 40-cut case with chamfered rims
const t0 = performance.now();
const { part } = buildCaseA(cad);
part.chamfer({ id: "rim", edges: { rimOf: "panel" }, distance: 0.001 });
part.chamfer({
  id: "slotRim",
  edges: { between: ["slot*", "body:*"] },
  distance: 0.0006,
});
const total = performance.now() - t0;
const kinds = new Map<string, number[]>();
for (const r of part.log)
  kinds.set(r.kind, [...(kinds.get(r.kind) ?? []), r.ms]);
console.log(
  `40-cut case: ${total.toFixed(0)} ms in all; ` +
    [...kinds]
      .map(
        ([k, v]) =>
          `${k} ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)} ms mean x${v.length}`,
      )
      .join(", "),
);
await sheet(part, "cut40-chamfer.png", [
  "front_left",
  "front",
  "top",
  "bottom",
]);
part.dispose();
console.log(
  `memory after the run: library ${(cad.memoryBytes() / 2 ** 20).toFixed(0)} MB, process rss ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MB`,
);
