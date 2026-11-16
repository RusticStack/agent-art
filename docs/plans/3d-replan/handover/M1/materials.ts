// M1 proof (not product code): the tile statements, one per material, as run in the last round.
// Each is a plain document for `bakeTileDoc`; `view` says what the sheet puts the tile on.
import type { TileDoc } from "../../../../../src/core3d/surface/tile/index.ts";

export type ProofMaterial = {
  doc: TileDoc;
  /** sphere (default), or a cylinder round the tile's x (bark, rope). */
  body?: "sphere" | "cylinder";
  /** The K2 sheet to show beside it. */
  before: string;
};

export const MATERIALS: Record<string, ProofMaterial> = {
  forest_floor: {
    before: "forest_floor",
    doc: {
      size: 2,
      resolution: 1024,
      seed: 11,
      layers: [
        {
          id: "floor",
          kind: "litter",
          cover: 0.86,
          soil: { depth_mm: 10 },
          leaves: { share: 0.62, size_mm: [45, 95] },
          needles: { share: 0.24 },
          twigs: { share: 0.09 },
          stones: { share: 0.05 },
        },
      ],
      bake: { occlusion: { radius_mm: 30, strength: 0.75 } },
    },
  },
  giant_bark: {
    before: "giant_bark",
    body: "cylinder",
    doc: {
      size: 2,
      resolution: 2048,
      seed: 5,
      layers: [
        { id: "base", kind: "fill", colour: "#5a3a28", roughness: 0.9 },
        {
          id: "bark",
          kind: "bark",
          ridge_mm: 130,
          length: 6,
          furrow_mm: 55,
          furrow_width: 0.45,
          fissures: { ridge_mm: 22, depth_mm: 6 },
          angle: 90,
          colours: ["#1c120c", "#382519", "#54392a", "#685040", "#7a6452"],
        },
        {
          id: "fibre",
          kind: "noise",
          size_mm: [120, 8],
          angle: 90,
          octaves: 3,
          depth_mm: 4,
          colours: ["#33241a", "#6e5846"],
          opacity: 0.6,
        },
        {
          id: "lichen",
          kind: "fill",
          colour: "#767a62",
          roughness: 0.95,
          mode: "paint",
          opacity: 0.4,
          mask: {
            all: [
              { height: { from_mm: -12, to_mm: -2 } },
              {
                noise: {
                  scale_mm: 90,
                  stretch: 3,
                  angle: 90,
                  from: 0.6,
                  to: 0.85,
                },
              },
            ],
          },
        },
        {
          id: "moss",
          kind: "fill",
          colour: "#4d5e26",
          roughness: 0.95,
          mode: "paint",
          opacity: 0.85,
          mask: {
            all: [
              { height: { from_mm: -30, to_mm: -45 } },
              { noise: { scale_mm: 300, from: 0.45, to: 0.65 } },
            ],
          },
        },
      ],
      bake: { occlusion: { radius_mm: 60, strength: 0.85 } },
    },
  },
  planks: {
    before: "planks",
    doc: {
      size: 2,
      resolution: 1024,
      seed: 7,
      layers: [
        {
          id: "deck",
          kind: "boards",
          along: "x",
          width_mm: [130, 190],
          length_mm: [700, 1900],
          gap_mm: 6,
          gap_depth_mm: 14,
          bevel_mm: 4,
          grain: { spacing_mm: 7, warp: 0.9, depth_mm: 0.5, contrast: 0.3 },
          colours: ["#8f7b62", "#9a866d", "#857260", "#93806a"],
          tone_vary: 0.07,
          knots: 0.5,
          nails: { count: 2, size_mm: 8 },
        },
      ],
      bake: { occlusion: { radius_mm: 25, strength: 0.8 } },
    },
  },
  moss_ground: {
    before: "moss_ground",
    doc: {
      size: 2,
      resolution: 1024,
      seed: 4,
      layers: [
        { id: "soil", kind: "fill", colour: "#3a2c1e", roughness: 0.95 },
        {
          id: "moss",
          kind: "moss",
          cushion_mm: [40, 140],
          height_mm: 45,
          fibre_mm: [3, 7],
          cover: 0.95,
          colours: ["#2f4518", "#46602a", "#5d7a30", "#6f7f3a"],
        },
      ],
      bake: { occlusion: { radius_mm: 30, strength: 0.8 } },
    },
  },
  mud: {
    before: "mud",
    doc: {
      size: 2,
      resolution: 1024,
      seed: 6,
      layers: [
        {
          id: "mud",
          kind: "mud",
          relief_mm: 45,
          scale_mm: 700,
          colours: ["#4a3826", "#6e5640", "#7d6448"],
          puddles: { share: 0.15, edge_mm: 20 },
        },
      ],
      bake: { occlusion: { radius_mm: 40, strength: 0.6 } },
    },
  },
  stream_bed: {
    before: "stream_bed",
    doc: {
      size: 2,
      resolution: 1024,
      seed: 8,
      layers: [
        {
          id: "bed",
          kind: "pebbles",
          size_mm: [25, 110],
          cover: 0.8,
          colours: ["#6d665c", "#8a8070", "#5a5048", "#9a9080", "#7a6a58"],
          wet: { share: 0.3, edge_mm: 4 },
        },
      ],
      bake: { occlusion: { radius_mm: 30, strength: 0.8 } },
    },
  },
  thatch: {
    before: "thatch",
    doc: {
      size: [1.5, 1.5],
      resolution: 2048,
      seed: 9,
      layers: [
        { id: "under", kind: "fill", colour: "#3a2e1c", roughness: 0.9 },
        {
          id: "roof",
          kind: "thatch",
          course_mm: 150,
          length_mm: [220, 340],
          width_mm: [4, 7],
          rise_mm: 50,
          ragged_mm: 45,
          lean_deg: 6,
          density: 1.6,
        },
      ],
      bake: { occlusion: { radius_mm: 25, strength: 0.85 } },
    },
  },
  weave: {
    before: "weave",
    doc: {
      size: [0.8, 0.8],
      resolution: 1024,
      seed: 3,
      layers: [
        {
          id: "mat",
          kind: "weave",
          strand_mm: 30,
          gap_mm: 2.5,
          pattern: "plain",
          profile: "round",
          thickness_mm: 5,
        },
        {
          id: "tone",
          kind: "noise",
          size_mm: [200, 40],
          octaves: 3,
          depth_mm: 0,
          colours: ["#6e5a3a", "#b49a64"],
          mode: "paint",
          opacity: 0.35,
        },
      ],
      bake: { occlusion: { radius_mm: 10, strength: 0.8 } },
    },
  },
  rope: {
    before: "rope",
    body: "cylinder",
    doc: {
      size: [0.3, 0.0942],
      resolution: 1024,
      seed: 2,
      layers: [
        {
          id: "rope",
          kind: "rope",
          strands: 3,
          lay_mm: 75,
          fibre_mm: 2,
          colours: ["#9a8560", "#b8a27a"],
        },
      ],
      bake: { occlusion: { radius_mm: 6, strength: 0.8 } },
    },
  },
};
