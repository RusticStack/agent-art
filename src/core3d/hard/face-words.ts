// The faces of a part by the way they face: a refusal for a name that is no face lists, beside
// the names spelled most alike, the largest flat face each way (top, bottom, left, right, front,
// rear), so a name like "side_2" for the top of a rail is answered with the top's own name.
import type { Geometry } from "../place/index.ts";

const WAYS: [string, number, number][] = [
  ["top", 1, 1],
  ["bottom", 1, -1],
  ["left", 0, 1],
  ["right", 0, -1],
  ["front", 2, 1],
  ["rear", 2, -1],
];

/** `top: rail:0, left: rail:side_left, ...`: the largest face facing each way (within about 25 degrees). */
export function facesByWay(geo: Geometry): string {
  const best = new Map<string, { name: string; area: number }>();
  for (const name of geo.faceNames()) {
    let f;
    try {
      f = geo.face(name, "faces by way");
    } catch {
      continue;
    }
    for (const [way, k, s] of WAYS) {
      if (s * f.normal[k]! < 0.9) continue;
      const b = best.get(way);
      if (!b || f.area > b.area) best.set(way, { name, area: f.area });
    }
  }
  return WAYS.filter(([w]) => best.has(w))
    .map(([w]) => `${w}: ${best.get(w)!.name}`)
    .join(", ");
}
