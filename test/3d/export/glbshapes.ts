// Generated test asset for the glb export: closed boxes, each a body with one region per face,
// joined into one region mesh; unwrapped, baked and composed with materials (opaque paint, a
// glass pane, an emissive lamp) and a relief pattern, so the maps hold a normal map.
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import type { Assignment } from "../../../src/core3d/surface/materials.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";

type V3 = [number, number, number];
export type BoxSpec = { name: string; min: V3; max: V3 };

const FACES: [string, number[]][] = [
  // corner bits: x (1), y (2), z (4); counter-clockwise seen from outside
  ["left", [1, 3, 7, 5]], // +x
  ["right", [0, 4, 6, 2]], // -x
  ["top", [2, 6, 7, 3]], // +y
  ["bottom", [0, 1, 5, 4]], // -y
  ["front", [4, 5, 7, 6]], // +z
  ["back", [0, 2, 3, 1]], // -z
];

/** Closed boxes as one region mesh, a vertex set per face (split at face borders, as built meshes are). */
export function boxes(list: BoxSpec[], openTopOf?: string): RegionMesh {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    names: string[] = [];
  for (const b of list)
    for (const [face, c] of FACES) {
      if (b.name === openTopOf && face === "top") continue;
      const r = names.length;
      names.push(`${b.name}:${face}`);
      const base = pos.length / 3;
      for (const k of c)
        pos.push(
          k & 1 ? b.max[0] : b.min[0],
          k & 2 ? b.max[1] : b.min[1],
          k & 4 ? b.max[2] : b.min[2],
        );
      tri.push(base, base + 1, base + 2, base, base + 2, base + 3);
      reg.push(r, r);
    }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

export const ASSET: BoxSpec[] = [
  { name: "plate", min: [-0.04, 0, -0.025], max: [0.04, 0.006, 0.025] },
  { name: "pin", min: [-0.03, 0.006, -0.005], max: [-0.02, 0.016, 0.005] },
  { name: "pane", min: [0, 0.006, -0.015], max: [0.03, 0.026, -0.013] },
  { name: "lamp", min: [0.02, 0.006, 0.01], max: [0.026, 0.01, 0.016] },
];

export const ASSIGN: Assignment[] = [
  {
    id: "paint",
    material: { colour: "#5a6470", roughness: 0.5, metallic: 0.2 },
  },
  { id: "pin", material: "bare_metal", body: ["pin"] },
  {
    id: "pane",
    material: { from: "glass", glass: { transmission: 0.9, tint: "#a0d8f0" } },
    body: ["pane"],
  },
  { id: "lamp", material: "emissive_screen", body: ["lamp"] },
];

export const LAYERS: LayerSpec[] = [
  {
    id: "ribs",
    kind: "pattern",
    on: { body: ["plate"] },
    colour: "#4a525c",
    pattern: {
      type: "ribs",
      scale_mm: 4,
      depth_mm: 0.3,
      along: { direction: [1, 0, 0] },
    },
  } as LayerSpec,
];

/** The asset unwrapped at `size`, baked (without occlusion unless asked) and composed. */
export function texturedAsset(
  size = 256,
  list = ASSET,
  openTopOf?: string,
  assign: Assignment[] = ASSIGN,
  occlusion: false | { rays?: number } = false,
) {
  const mesh = boxes(list, openTopOf);
  const layout = unwrap(mesh, { size });
  const b = bake(mesh, layout, { occlusion });
  const maps = compose(mesh, layout, b, LAYERS, {}, {}, { assign });
  return { mesh, layout, maps };
}
