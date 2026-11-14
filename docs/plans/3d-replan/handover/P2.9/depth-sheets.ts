// One body per shaped-depth option of profile (taper, swell, half-round section, tube
// section, two views, a frame with an opening and a reduced across) as kernel mesh JSON for the
// look command. Outlines are generated here.
// Run: node docs/plans/3d-replan/handover/P2.9/depth-sheets.ts <out folder>
// then: node src/core3d/look/cli.ts <out>/<name>.json <out>/<name>.png
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import type { LoopSpec } from "../../../../../src/core3d/kernel/exact/section.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const out = process.argv[2] ?? "evidence/P2.9/depth";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const poly = (pts: [number, number][]): LoopSpec =>
  ({
    start: pts[0]!,
    segments: [...pts.slice(1), pts[0]!].map((to) => ({ to })),
  }) as LoopSpec;
// a side outline with a raked front, 120 x 40 mm
const SIDE = poly([
  [0, 0],
  [0.12, 0],
  [0.12, 0.03],
  [0.1, 0.04],
  [0, 0.04],
]);
const r = 0.016;
const cases: [string, ProfileSpec][] = [
  ["taper", { outline: SIDE, width: 0.03, across: { taper: [0.018, 0.03] } }],
  [
    "swell",
    {
      outline: SIDE,
      width: 0.05,
      swell: [
        { at: 0, width: 0.02 },
        { at: 0.06, width: 0.04 },
        { at: 0.12, width: 0.024 },
      ],
    },
  ],
  [
    "half-round",
    {
      outline: SIDE,
      width: 0.04,
      across: {
        section: {
          start: [-r, 0],
          segments: [{ to: [r, 0] }, { to: [-r, 0], through: [0, r] }],
        } as LoopSpec,
      },
    },
  ],
  [
    "tube",
    {
      outline: poly([
        [0, -0.02],
        [0.12, -0.02],
        [0.12, 0.02],
        [0, 0.02],
      ]),
      width: 0.04,
      across: {
        section: {
          circle: { center: [0, 0], radius: 0.014 },
          holes: [{ circle: { center: [0, 0], radius: 0.011 } }],
        } as unknown as LoopSpec,
      },
    },
  ],
  [
    "views",
    {
      outline: SIDE,
      width: 0.04,
      across: { chamfer: 0.002 },
      views: [
        {
          plane: "top",
          outline: poly([
            [-0.02, 0],
            [0.02, 0],
            [0.012, 0.12],
            [-0.012, 0.12],
          ]),
        },
      ],
    },
  ],
  [
    "frame",
    {
      outline: poly([
        [0, 0],
        [0.12, 0],
        [0.12, 0.05],
        [0, 0.05],
      ]),
      holes: [
        poly([
          [0.004, 0.004],
          [0.116, 0.004],
          [0.116, 0.046],
          [0.004, 0.046],
        ]),
      ],
      width: 0.02,
      across: { round: 0.003 },
    },
  ],
];
for (const [name, spec] of cases) {
  const p = buildProfile(cad, name, spec);
  const m = p.measure();
  console.log(
    `${name}: ${m.closed ? "closed" : "NOT closed"}, ${m.faces} faces, ${(m.volume * 1e6).toFixed(2)} cm3${refLines(p).length ? `; ${refLines(p).join("; ")}` : ""}`,
  );
  fs.writeFileSync(
    path.join(out, `${name}.json`),
    JSON.stringify(meshToJSON(partMesh(cad, p, 0.0001))),
  );
  p.dispose();
}
