// P2.37: the P2.35-era shaped statements (swell steps, centres, axis v, zones) before and after
// the package. Prints one hash per statement (positions, triangles, face names), or the refusal.
// Run once on the base and once on the branch and compare; the note says which differ and why.
//   node docs/plans/3d-replan/handover/P2.37/same-meshes.ts > out.txt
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
const PLATE = box(0, -0.02, 0.12, 0.02);
const STEPPED = [
  { at: 0.02, width: 0.03 },
  { at: 0.06, width: 0.02 },
  { at: 0.06, width: 0.026 },
  { at: 0.1, width: 0.018 },
];
const SWV = {
  stations: [
    { at: -0.02, width: 0.02 },
    { at: 0.0, width: 0.02 },
    { at: 0.0, width: 0.026 },
    { at: 0.02, width: 0.026 },
  ],
  blend: "linear",
  axis: "v",
};
const TAPER = {
  stations: [
    { at: 0, width: 0.026 },
    { at: 0.12, width: 0.0176 },
  ],
  blend: "linear",
};
const cases: [string, Partial<ProfileSpec>][] = [
  ["step-smooth", { swell: { stations: STEPPED, blend: "smooth" } as never }],
  ["step-linear", { swell: { stations: STEPPED, blend: "linear" } as never }],
  [
    "centre",
    {
      swell: {
        stations: [
          { at: 0, width: 0.026 },
          { at: 0.12, width: 0.0176, centre: 0.003 },
        ],
        blend: "linear",
      } as never,
    },
  ],
  ["axis-v", { swell: SWV as never }],
  [
    "axis-v-border",
    { swell: SWV as never, border: { width: 0.003, drop: 0.001 } },
  ],
  [
    "step-border-hole",
    {
      swell: {
        stations: [
          { at: 0, width: 0.026 },
          { at: 0.06, width: 0.022, centre: 0.001 },
          { at: 0.06, width: 0.02, centre: 0.001 },
          { at: 0.12, width: 0.0176 },
        ],
        blend: "linear",
      } as never,
      border: { width: 0.003, drop: 0.001 },
      holes: [box(0.03, -0.01, 0.05, 0.01)],
    },
  ],
  [
    "zone-chamfer",
    {
      panel: {
        region: {
          above: [
            [0, 0.01],
            [0.12, 0.01],
          ],
        },
        raise: 0.0015,
        edge: { chamfer: [0.001, 0.0005] },
      } as never,
    },
  ],
  [
    "zone-round-sunk",
    {
      panel: {
        region: box(0.03, -0.01, 0.09, 0.01),
        depth: 0.002,
        edge: { round: 0.001 },
        on: "left",
      } as never,
    },
  ],
  [
    "zone-taper-border",
    {
      swell: TAPER as never,
      border: { width: 0.003, drop: 0.001 },
      panel: {
        region: {
          above: [
            [0, 0.01],
            [0.12, 0.01],
          ],
        },
        raise: 0.0015,
      } as never,
    },
  ],
  [
    "zone-on-step",
    {
      swell: { stations: STEPPED, blend: "linear" } as never,
      panel: {
        region: box(0.03, -0.01, 0.09, 0.01),
        depth: 0.0015,
        edge: { chamfer: [0.001, 0.001] },
      } as never,
    },
  ],
  [
    "zone-v-step",
    {
      swell: SWV as never,
      panel: {
        region: box(0.03, -0.012, 0.09, 0.012),
        raise: 0.0012,
        edge: { chamfer: [0.0009, 0.0007] },
      } as never,
    },
  ],
];
for (const [name, spec] of cases) {
  try {
    const p = buildProfile(cad, name, {
      outline: PLATE,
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
    console.log(`${name}: refused ${(e as Error).message.slice(0, 160)}`);
  }
}
