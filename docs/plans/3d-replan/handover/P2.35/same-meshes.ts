// P2.35: old profile statements build byte-equal meshes before and after the package.
// Builds a set of profile statements in the forms the earlier tests use (swell smooth, linear,
// step; across round and chamfer; border with swell; border with holes; pillow; panel, band;
// across stations; loop) and prints one hash per statement (positions, triangles, face names).
// Run once on the base and once on the branch; the lists must be equal.
//   node docs/plans/3d-replan/handover/P2.35/same-meshes.ts > out.txt
import { createHash } from "node:crypto";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import type { LoopSpec } from "../../../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();
const box = (u0: number, v0: number, u1: number, v1: number): LoopSpec =>
  ({
    start: [u0, v0],
    segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
    close: true,
  }) as LoopSpec;
const GRIP = box(0, -0.02, 0.12, 0.02);
const PLATE: LoopSpec = {
  start: [0, 0],
  segments: [
    { to: [0.2, 0] },
    { to: [0.2, 0.03] },
    { to: [0.12, 0.05], through: [0.165, 0.045] },
    { to: [0, 0.05] },
  ],
  close: true,
} as LoopSpec;
const HOLE = box(0.05, 0.015, 0.09, 0.035);
const ST = [
  { at: 0.02, width: 0.03 },
  { at: 0.06, width: 0.018 },
  { at: 0.1, width: 0.026 },
];
const cases: [string, Partial<ProfileSpec>, LoopSpec?][] = [
  ["flat", {}],
  ["round", { across: { round: 0.003 } }],
  ["chamfer", { across: { chamfer: 0.002 } }],
  ["swell-smooth", { swell: ST, across: { round: 0.003 } }],
  ["swell-linear", { swell: ST, blend: "linear" }],
  ["swell-step", { swell: ST, blend: "step", across: { chamfer: 0.002 } }],
  [
    "swell-across",
    {
      swell: [
        { at: 0.02, width: 0.03, across: 0.004 },
        { at: 0.1, width: 0.02, across: 0.002 },
      ],
      across: { round: 0.004 },
    },
  ],
  ["holes", { holes: [box(0.04, -0.01, 0.08, 0.01)] }],
  ["border", { border: { width: 0.005, drop: 0.002 } }],
  [
    "border-round-holes",
    {
      border: { width: 0.004, drop: 0.002, profile: "round" },
      holes: [HOLE],
    },
    PLATE,
  ],
  ["border-swell", { swell: ST, border: { width: 0.005, drop: 0.002 } }],
  [
    "border-stretch",
    {
      border: {
        width: 0.004,
        drop: 0.002,
        stretches: [{ sides: ["side_2"], width: 0 }],
      },
    },
    PLATE,
  ],
  ["pillow", { across: { pillow: { edge: 0.01, reach: 0.008 } } as never }],
  ["panel", { panel: { offset: 0.004, depth: 0.001 } as never }],
  [
    "band",
    { band: { along: ["side_1"], width: 0.004, raise: 0.001 } as never },
    PLATE,
  ],
  [
    "stations",
    {
      across: {
        stations: [
          {
            at: 0.03,
            shape: [
              [0.03, "bottom"],
              [0.02, "top"],
            ],
          },
          {
            at: 0.09,
            shape: [
              [0.025, "bottom"],
              [0.025, "top"],
            ],
          },
        ],
      } as never,
    },
  ],
  [
    "loop",
    {
      loop: { inner: HOLE, section: { round: 0.003 } } as never,
    },
    PLATE,
  ],
];
for (const [name, spec, outline] of cases) {
  try {
    const p = buildProfile(cad, name, {
      outline: outline ?? GRIP,
      width: 0.03,
      ...spec,
    } as ProfileSpec);
    const m = p.mesh(0.0002, 0.3);
    const h = createHash("sha256");
    h.update(Buffer.from(new Float64Array(m.positions).buffer));
    h.update(Buffer.from(new Uint32Array(m.triangles).buffer));
    h.update(p.names().join("|"));
    console.log(
      `${name}: ${m.triangles.length / 3} triangles ${h.digest("hex").slice(0, 16)}`,
    );
    p.dispose();
  } catch (e) {
    console.log(`${name}: refused ${(e as Error).message.slice(0, 120)}`);
  }
}
