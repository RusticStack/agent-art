// The P3.2af generated craft (P3.3o faults): a swept wing (hull) and one pod on its left side
// sharing the wing's edge, a lip on the share, a rear with two lobes, a raked six-sided front with a
// mouth and a flush rim. Numbers as `Nums`. Metres; Y up, nose +Z, the craft's left +X.
import type { RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
// the wing: full span over the pod's shared stretch, swept back ahead of and behind it
const ZS = [-3, -2, -1.5, -1, 0, 1, 1.5, 2, 3];
const span = (z: number) =>
  Math.abs(z) <= 1 ? 1.2 : Math.max(0.5, 1.2 - 0.9 * (Math.abs(z) - 1));
export const wing: RailsSpec = {
  rails: [
    { name: "top", points: ZS.map((z) => [0, 0.25, z] as Vec3) },
    { name: "wing_top", points: ZS.map((z) => [span(z), 0.1, z] as Vec3) },
    { name: "wing_bot", points: ZS.map((z) => [span(z), -0.1, z] as Vec3) },
    { name: "keel", points: ZS.map((z) => [0, -0.25, z] as Vec3) },
  ],
  stations: ZS,
  material: "silver",
};

export interface Nums {
  lip: { overhang: number; radius: number; recess: number; length: number };
  lobeR: number;
  lobeGap: number;
  rim: number;
  inset: number;
}
// the pod's ring: its first and last rails become the wing's edge over the shared stretch; the
// inner side runs straight from in_bot up through the wing's edge, so the front face is six-sided
const ring: [string, number, number][] = [
  ["inner", 1.2, 0.1],
  ["in_top", 1.35, 0.4],
  ["out_top", 1.85, 0.4],
  ["out_side", 2.0, -0.05],
  ["out_bot", 1.85, -0.5],
  ["in_bot", 1.2, -0.5],
  ["inner_low", 1.2, -0.1],
];
const PZ = [-2.4, -2.0, -1.6, -1, 0, 1, 1.6, 2.2, 2.8];
export function pod(n: Nums): RailsSpec {
  const cx = 1.6;
  const cy = -0.05;
  return {
    mirror: false,
    rails: ring.map(([name, x, y]) => ({
      name,
      points: PZ.map((z) => [x, y, z] as Vec3),
    })),
    stations: PZ,
    material: "silver",
    shares: {
      rail: "wing_top",
      of: "hull",
      from: -1,
      to: 1,
      lip: { ...n.lip, facets: 3, at: "front", material: "dark" },
    },
    paint: [
      { material: "red", end: "front", part: "recess" },
      { material: "dark", end: "front", part: "cap" },
      { material: "dark", end: "rear", part: "lobe" },
    ],
    ends: {
      front: {
        kind: "flat",
        rake: 40,
        sweep: 8,
        inset: n.inset,
        recess: 0.3,
        rim: { width: n.rim, flush: true, material: "brass" },
      },
      rear: {
        kind: "flat",
        lobe_blend: 0.8,
        lobes: [
          { centre: [cx - n.lobeGap / 2, cy], radius: n.lobeR, depth: 0.15 },
          { centre: [cx + n.lobeGap / 2, cy], radius: n.lobeR, depth: 0.15 },
        ],
      },
    } as never,
  };
}

/** The model's numbers in P3.2af (its mouth inset 0.05 m built a mesh that was not valid). */
export const MODEL: Nums = {
  lip: { overhang: 0.05, radius: 0.03, recess: 0.04, length: 0.4 },
  lobeR: 0.16,
  lobeGap: 0.3,
  rim: 0.02,
  inset: 0.05,
};
