// M2 (not product code): the forest kit's 21 material slots as tile statements for the tile tools
// (bakeTileDoc) and card atlases (bakeAtlas). Statements only: sizes, resolutions and looks follow
// the kit's slot contract. proof.ts renders and writes them.
import type {
  AtlasDoc,
  TileDoc,
} from "../../../../../src/core3d/surface/tile/index.ts";

export type KitMaterial = {
  doc?: TileDoc;
  atlas?: AtlasDoc;
  /** What the sheet puts it on: sphere (default), a trunk, or a rope / pole along the tile's x. */
  body?: "sphere" | "trunk" | "rope" | "pole";
  /** The K2 sheet of the same slot. */
  before: string;
};

export const ORDER = [
  "forest_floor",
  "giant_bark",
  "planks",
  "pole_wood",
  "moss_ground",
  "trail_dirt",
  "mud",
  "bark",
  "rope",
  "thatch",
  "weave",
  "stream_bed",
  "moss",
  "carved_wood",
  "stone",
  "straw",
  "hide",
  "clay",
  "canopy_leaves",
  "understory_leaves",
  "fern_fronds",
];

export const KIT: Record<string, KitMaterial> = {
  giant_bark: {
    before: "giant_bark",
    body: "trunk",
    doc: {
      size: 3,
      resolution: 2048,
      seed: 5,
      layers: [
        { id: "base", kind: "fill", colour: "#3a2418", roughness: 0.9 },
        {
          id: "bark",
          kind: "bark",
          ridge_mm: 220,
          length: 7,
          furrow_mm: 75,
          furrow_width: 0.45,
          blocks: {
            length_mm: [300, 900],
            crack: 0.5,
            crack_mm: 45,
            crack_width_mm: 36,
            step_mm: 12,
          },
          fibre: { width_mm: 5, length_mm: 110, depth_mm: 3 },
          flake: { depth_mm: 6, width: 0.12 },
          fissures: { ridge_mm: 40, depth_mm: 5 },
          angle: 90,
          colours: ["#170d08", "#311c13", "#4e2e20", "#6b402c", "#7f5038"],
          plate_colours: [
            "#7c432c",
            "#86513a",
            "#6d4c3e",
            "#7a5a4c",
            "#8a4e32",
          ],
          fresh_colour: "#8e4a30",
          roughness: [0.86, 0.97],
        },
        {
          id: "strips",
          kind: "noise",
          size_mm: [260, 14],
          angle: 90,
          octaves: 3,
          depth_mm: 5,
          contrast: 1.4,
          colours: ["#4a2a1c", "#8a5a42"],
          mode: "add",
          opacity: 0.55,
          mask: { height: { from_mm: -30, to_mm: -5 } },
        },
        {
          id: "lichen",
          kind: "scatter",
          shape: "chip",
          size_mm: [5, 16],
          thickness_mm: 0.5,
          density: 1500,
          colours: ["#8a8c74", "#9c9a82", "#7a8064"],
          vary: 0.1,
          roughness: [0.9, 0.95],
          mask: {
            all: [
              { noise: { scale_mm: 260, from: 0.6, to: 0.72 } },
              { height: { from_mm: -40, to_mm: -5 } },
            ],
          },
        },
        {
          id: "moss",
          kind: "moss",
          cushion_mm: [25, 70],
          height_mm: 10,
          fibre_mm: [2.5, 5],
          cover: 0.85,
          colours: ["#2c3c16", "#3f5420", "#56692a", "#6b7a34"],
          mask: {
            all: [
              { noise: { scale_mm: 600, from: 0.66, to: 0.78 } },
              { height: { from_mm: -60, to_mm: -20 } },
            ],
          },
        },
      ],
      macro: { tone: 0.06, height_mm: 6 },
      bake: { occlusion: { radius_mm: 120, strength: 0.85 }, even: 1 },
    },
  },
};
