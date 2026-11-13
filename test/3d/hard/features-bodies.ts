// Test bodies for features: a block with a flat top and a raked front, a cylinder and a loft.
//   block: along Z, X = -0.03..0.03, Y = 0..0.05, Z = -0.15..0.15; block:side.3 top (flat, on
//   X = 0), block:side.2 the raked front (faces up and front), block:cap.end the +X side,
//   block:cap.start the -X side.
//   cyl: radius 0.03 along Z, Z = -0.1..0.1; cyl:side.0 / side.1 its curved halves.
//   lofted: from a rounded 0.08 x 0.05 m section at Z = -0.1 to a rounded 0.05 x 0.07 m one at
//   Z = 0.1 (curved sides).
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

export interface BlockSize {
  length: number;
  width: number;
  height: number;
  slantLow: number;
  slantBack: number;
}
export const BLOCK: BlockSize = {
  length: 0.3,
  width: 0.06,
  height: 0.05,
  slantLow: 0.025,
  slantBack: 0.07,
};

export function blockSection(s: BlockSize = BLOCK) {
  const L = s.length / 2;
  const pts: [number, number][] = [
    [-L, 0],
    [L, 0],
    [L, s.slantLow],
    [L - s.slantBack, s.height],
    [-L, s.height],
  ];
  // left plane: local x = -Z
  const p = pts.map(([z, y]) => [-z, y] as [number, number]);
  return {
    plane: "left" as const,
    start: p[0]!,
    segments: p.slice(1).map((to) => ({ to })),
    close: true,
  };
}

export function block(cad: Cad, s: BlockSize = BLOCK): Part {
  return Part.extrude(cad, {
    id: "block",
    section: blockSection(s),
    distance: [s.width / 2, s.width / 2],
  });
}

export function cylinder(cad: Cad, r = 0.03): Part {
  const loop: LoopSpec = {
    start: [r, 0],
    segments: [
      { to: [-r, 0], through: [0, r] },
      { to: [r, 0], through: [0, -r] },
    ],
  };
  return Part.extrude(cad, {
    id: "cyl",
    section: { ...loop, plane: "front" },
    distance: [0.1, 0.1],
  });
}

const rounded = (w: number, h: number, r: number): LoopSpec => ({
  start: [-w / 2, -h / 2],
  segments: [
    { to: [w / 2, -h / 2] },
    { to: [w / 2, h / 2] },
    { to: [-w / 2, h / 2] },
  ],
  close: true,
  corners: ["0", "1", "2", "close"].map((at) => ({ at, fillet: r })),
});

export function lofted(cad: Cad): Part {
  return Part.loft(cad, {
    id: "lofted",
    sections: [
      { ...rounded(0.08, 0.05, 0.012), plane: "front", at: -0.1 },
      { ...rounded(0.05, 0.07, 0.012), plane: "front", at: 0 },
      { ...rounded(0.07, 0.05, 0.012), plane: "front", at: 0.1 },
    ],
  });
}
