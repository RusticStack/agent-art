// Generated test asset for stated shading and the game export: a round drum on an axle (it turns
// about its axis), a sliding block, a base plate (a boss on it kept as baked detail), a glass pane
// with a lit mark. Each body a region per face, a vertex set per face (as built meshes are).
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import type { Assignment } from "../../../src/core3d/surface/materials.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { setShading } from "../../../src/core3d/look/shading.ts";
import type { ShadingSpec } from "../../../src/core3d/look/shading.ts";
import {
  addLayers,
  assign,
  evaluateSurface,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { boxes } from "./glbshapes.ts";
import type { BoxSpec } from "./glbshapes.ts";

type V3 = [number, number, number];

/** Parts to join: positions, triangles, a region per triangle by name. */
type Part = { pos: number[]; tri: number[]; reg: string[] };

const partOf = (m: RegionMesh): Part => ({
  pos: Array.from(m.positions),
  tri: Array.from(m.triangles),
  reg: Array.from(m.region, (r) => m.regions[r].name),
});

/** Several parts as one region mesh. */
export function join(parts: Part[]): RegionMesh {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    names: string[] = [];
  for (const p of parts) {
    const base = pos.length / 3;
    pos.push(...p.pos);
    for (const v of p.tri) tri.push(v + base);
    for (const n of p.reg) {
      let r = names.indexOf(n);
      if (r < 0) r = names.push(n) - 1;
      reg.push(r);
    }
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

/**
 * A closed cylinder along x: `name:side` (shared vertices round it), `name:end_a` (-x) and
 * `name:end_b` (+x), each end its own vertex set.
 */
export function cylinder(
  name: string,
  centre: V3,
  radius: number,
  length: number,
  segments: number,
): Part {
  const pos: number[] = [],
    tri: number[] = [],
    reg: string[] = [];
  const ring = (x: number) => {
    const base = pos.length / 3;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pos.push(
        centre[0] + x,
        centre[1] + radius * Math.cos(a),
        centre[2] + radius * Math.sin(a),
      );
    }
    return base;
  };
  const h = length / 2;
  const s0 = ring(-h),
    s1 = ring(h);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    // outward: (x along the axis) the side winds so the normal points away from the axis
    tri.push(s0 + i, s0 + j, s1 + j, s0 + i, s1 + j, s1 + i);
    reg.push(`${name}:side`, `${name}:side`);
  }
  for (const [x, nm, flip] of [
    [-h, "end_a", true],
    [h, "end_b", false],
  ] as const) {
    const r = ring(x);
    const c = pos.length / 3;
    pos.push(centre[0] + x, centre[1], centre[2]);
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      if (flip) tri.push(c, r + j, r + i);
      else tri.push(c, r + i, r + j);
      reg.push(`${name}:${nm}`);
    }
  }
  return { pos, tri, reg };
}

export const DRUM = {
  centre: [0, 0.032, 0] as V3,
  radius: 0.02,
  length: 0.024,
};
export const PLATE: BoxSpec = {
  name: "plate",
  min: [-0.08, -0.006, -0.04],
  max: [0.08, 0, 0.04],
};
export const BLOCK: BoxSpec = {
  name: "block",
  min: [-0.07, 0, -0.012],
  max: [-0.045, 0.016, 0.012],
};
export const PANE: BoxSpec = {
  name: "pane",
  min: [0.035, 0, 0.022],
  max: [0.07, 0.032, 0.024],
};
export const BOSS: BoxSpec = {
  name: "boss",
  min: [0.03, 0, -0.035],
  max: [0.06, 0.0015, -0.02],
};

/** The plain asset (no boss) and the detailed one (with the boss), drum at `segments`. */
export function shadedAsset(segments = 32): {
  low: RegionMesh;
  high: RegionMesh;
} {
  const drum = cylinder(
    "drum",
    DRUM.centre,
    DRUM.radius,
    DRUM.length,
    segments,
  );
  const rest = partOf(boxes([PLATE, BLOCK, PANE]));
  const boss = partOf(boxes([BOSS]));
  return { low: join([drum, rest]), high: join([drum, rest, boss]) };
}

export const SHADED_ASSIGN: Assignment[] = [
  {
    id: "plate",
    material: { colour: "#5d646c", roughness: 0.55, metallic: 0.3 },
    body: ["plate"],
  },
  {
    id: "drum",
    material: { colour: "#8a3b2a", roughness: 0.4, metallic: 0 },
    body: ["drum"],
  },
  {
    id: "block",
    material: { colour: "#c9a640", roughness: 0.5, metallic: 0 },
    body: ["block"],
  },
  {
    id: "pane",
    material: { from: "glass", glass: { transmission: 0.9, tint: "#a0d8f0" } },
    body: ["pane"],
  },
];

export const SHADED_LAYERS: LayerSpec[] = [
  { id: "detail", kind: "baked" },
  // a lit ring on the glass (a sight's reticle)
  {
    id: "mark",
    kind: "stamp",
    face: "pane:front",
    shape: "ring",
    size: 0.014,
    colour: "#ff3a20",
    emissive: "#ff3a20",
  },
  // stripes round the drum, so its turn shows
  {
    id: "stripe",
    kind: "fill",
    on: { face: "drum:side" },
    mask: { height: { axis: "z", from: -0.004, to: 0.004 } },
    colour: "#f0e6d0",
  },
];

/**
 * The asset's surface pass: materials, the boss baked onto the plate, a lit mark on the glass,
 * stripes round the drum; with `shading` stated (default: none, flat facets).
 */
export function shadedSurface(
  o: {
    size?: number;
    segments?: number;
    shading?: ShadingSpec | null;
    rays?: number;
  } = {},
) {
  const { low, high } = shadedAsset(o.segments ?? 32);
  let doc = createDoc({
    name: "kit",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  doc = assign(doc, SHADED_ASSIGN).doc;
  doc = addLayers(doc, SHADED_LAYERS).doc;
  doc = {
    ...doc,
    surface: {
      ...(doc.surface ?? {}),
      unwrap: { size: o.size ?? 256 },
      bake: o.rays ? { occlusion: { rays: o.rays } } : { occlusion: false },
      detail: {
        features: [],
        cage_mm: 2.5,
        occlusion: o.rays ? { rays: o.rays } : false,
      },
    },
  };
  if (o.shading) doc = setShading(doc, o.shading).doc;
  const r = evaluateSurface(doc, low, { high }, new SurfaceCache());
  return { doc, low, high, r };
}

export const SMOOTH_DRUM: ShadingSpec = {
  groups: [{ body: "drum", shading: "smooth" }],
};
