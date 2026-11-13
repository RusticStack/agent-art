// Shared cases for the exact kernel interface: the 40-cut receiver (case A) built only
// through Part, with positions jittered from an explicit seed.
import type { Cad, Frame } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type {
  LoopSpec,
  SectionSpec,
  V2,
} from "../../../src/core3d/kernel/exact/section.ts";
import { rng } from "./cases.ts";

export { rng };

export const rect = (
  cx: number,
  cy: number,
  w: number,
  h: number,
): LoopSpec => ({
  start: [cx - w / 2, cy - h / 2],
  segments: [
    { to: [cx + w / 2, cy - h / 2] },
    { to: [cx + w / 2, cy + h / 2] },
    { to: [cx - w / 2, cy + h / 2] },
    { to: [cx - w / 2, cy - h / 2] },
  ],
});

/** Side profile of a receiver-like body (metres), lines and one arc, in the front plane. */
export const PROFILE: SectionSpec = {
  plane: "front",
  start: [0, 0],
  segments: [
    { to: [0.3, 0] },
    { to: [0.3, 0.02] },
    { to: [0.34, 0.02] },
    { to: [0.34, 0.05] },
    { to: [0.26, 0.06] },
    { to: [0.1, 0.06] },
    { to: [0.08, 0.075] },
    { to: [0.02, 0.075], through: [0.05, 0.082] },
    { to: [0, 0.05] },
    { to: [0, 0] },
  ],
};
export const DEPTH = 0.04;
export const PANEL = {
  cx: 0.17,
  cy: 0.045,
  w: 0.12,
  h: 0.016,
  inset: 0.002,
  depth: 0.0015,
};

const down: Frame = {
  origin: [0, 0, DEPTH + 0.001],
  xDir: [1, 0, 0],
  normal: [0, 0, -1],
};
const fromTop: Frame = {
  origin: [0, 0.065, 0],
  xDir: [1, 0, 0],
  normal: [0, -1, 0],
};

/** Case A: body and 40 cuts. `seed` jitters every cut by up to +-1 mm (0 = no jitter). */
export function buildCaseA(
  cad: Cad,
  seed = 0,
  slotX = 0.05,
): { part: Part; cuts: number } {
  const r = rng(seed);
  const j = () => (seed ? (r() - 0.5) * 0.002 : 0);
  const part = Part.extrude(cad, {
    id: "body",
    section: PROFILE,
    distance: DEPTH,
  });
  let cuts = 0;
  const cut = (id: string, section: SectionSpec, distance: number) => {
    part.cut(Part.extrude(cad, { id, section, distance }));
    cuts++;
  };
  for (let i = 0; i < 12; i++)
    cut(
      `slot${i}`,
      {
        ...rect(slotX + i * 0.018 + j(), 0.03 + j(), 0.012, 0.006),
        plane: "front",
        at: -0.01,
      },
      0.06,
    );
  for (let i = 0; i < 16; i++)
    cut(
      `hole${i}`,
      {
        circle: {
          center: [0.03 + i * 0.017 + j(), -(0.012 + j())] as V2,
          radius: 0.002,
        },
        frame: down,
      },
      0.003,
    );
  // vents from the top face: frame local y is +Z
  for (let i = 0; i < 11; i++)
    cut(
      `vent${i}`,
      {
        ...rect(0.11 + i * 0.012 + j(), 0.02 + j(), 0.008, 0.02),
        frame: fromTop,
      },
      0.01,
    );
  cut(
    "panel",
    {
      ...rect(PANEL.cx + j(), PANEL.cy + j() / 2, PANEL.w, PANEL.h),
      offset: -PANEL.inset,
      plane: "front",
      at: -0.001,
    },
    0.001 + PANEL.depth,
  );
  return { part, cuts };
}
