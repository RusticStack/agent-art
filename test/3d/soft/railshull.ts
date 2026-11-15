// A generated hull stated as rails: 7 rails round the half section (top centre line to keel) and
// 9 stations from z -4 to 4; the section narrows toward both ends (x by 1 - 0.5 (z / 5)^2, y by
// 1 - 0.4 (z / 6)^2), so its cells are bent quads. Pods for shared rails: a box ring on the edge
// and chine rails.
// Metres; Y up, faces +Z, its left is +X.
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RailSpec, RailsSpec } from "../../../src/core3d/soft/rails.ts";

/** Half section of the hull, top centre line to keel: name, x, y at full size. */
export const SECTION: [string, number, number][] = [
  ["top_centre", 0, 0.5],
  ["shoulder", 0.4, 0.45],
  ["crease", 0.8, 0.3],
  ["edge", 1.2, 0],
  ["chine", 0.9, -0.25],
  ["bilge", 0.4, -0.35],
  ["keel", 0, -0.4],
];

export const STATIONS = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

const f = (z: number) => 1 - 0.5 * (z / 5) ** 2;
const g = (z: number) => 1 - 0.4 * (z / 6) ** 2;

/** A rail along the hull: its section point scaled at each station. */
export function hullRail(name: string, x: number, y: number): RailSpec {
  return {
    name,
    points: STATIONS.map((z) => [x * f(z), y * g(z), z] as Vec3),
  };
}

export function hullSpec(extra: Partial<RailsSpec> = {}): RailsSpec {
  return {
    rails: SECTION.map(([n, x, y]) => hullRail(n, x, y)),
    stations: STATIONS,
    ...extra,
  };
}

/** A box pod ring sharing the hull's edge (first) and chine (last) over z from..to. */
export function podSpec(from = -1, to = 1): RailsSpec {
  const z = [-3, 3];
  const line = (x: number, y: number): Vec3[] =>
    z.map((q) => [x, y, q] as Vec3);
  return {
    mirror: false,
    rails: [
      { name: "inner", points: line(1.2, 0) },
      { name: "in_top", points: line(1.2, 0.3) },
      { name: "out_top", points: line(1.8, 0.3) },
      { name: "out_bot", points: line(1.8, -0.4) },
      { name: "in_bot", points: line(1.2, -0.4) },
      { name: "inner_low", points: line(1.0, -0.25) },
    ],
    stations: [-3, -2, -1, 0, 1, 2, 3],
    shares: { rail: "edge", of: "hull", from, to },
  };
}
