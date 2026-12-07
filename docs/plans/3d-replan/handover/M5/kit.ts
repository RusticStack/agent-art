// M5 kit (not product code; grown from the M4 kit): the forest's surfaces stated as tile documents. Statements only; the
// proof scripts bake and render them. Colours are the forest's own: rust litter, maroon gaps,
// red-brown bark, one family of weathered timber.
import type { TileDoc } from "../../../../../src/core3d/surface/tile/index.ts";

export type KitMaterial = {
  doc?: TileDoc;
  /** The M3 sheet of the same slot (shown beside). */
  before?: string;
  /** How the proof shows it: ground (displaced plane), trunk, timber. */
  body?: "ground" | "trunk" | "timber";
  /** The tile's axes on a trunk or timber, for the delivery note. */
  uv?: string;
  /** A layer whose cover is also written as <name>_mask.png. */
  mask?: string;
  /** Trunk radius for the proof, metres (default 1.5). */
  radius?: number;
  /** The M4 sheet shown beside (default the same name). */
  m4?: string;
};

// ---------------------------------------------------------------- the forest's litter

const NEEDLE_FRESH = ["#d0703a", "#dc8450", "#c4623a", "#e8966a", "#d47a44"];
const NEEDLE_ROT = ["#8a3a22", "#74301c", "#9a4a2e", "#6a2a18"];
const SPRAY_FRESH = ["#c86438", "#d47444", "#e08a56", "#bc5a32"];
const SPRAY_ROT = ["#7e3620", "#6a2c1a", "#8a4028"];
const LEAF_FRESH = ["#b2703e", "#c4864e", "#9c5c32", "#d29660", "#a8643a"];
const LEAF_ROT = ["#5a2e1c", "#462416", "#6a3a24"];
const TWIG_FRESH = ["#6e4a38", "#806050", "#966e56", "#5e4030"];
const TWIG_ROT = ["#3a2016", "#2e1a12"];
const FLAKE = ["#8a4428", "#9e5434", "#743a24", "#b06440"];
const FLAKE_ROT = ["#4a2216", "#5a2a1a"];

/** Deep needle and leaf litter; `twiggy` adds branch bits and bark. */
function forestFloor(seed: number, twiggy = 0): TileDoc {
  const t = 1 + twiggy;
  return {
    size: 2,
    resolution: 2048,
    seed,
    layers: [
      { id: "soil", kind: "fill", colour: "#5a2414", roughness: 0.95 },
      {
        id: "litter",
        kind: "pieces",
        cluster: { scale_mm: 380, stretch: 1.6, angle: 20, bare: 0.06 },
        layers: [
          // the deep, older layer: thrown mixed
          { id: "old_needles", piece: "needle", stage: 0, density: 45000, size_mm: [8, 20], width_mm: [0.9, 1.4], colours: { fresh: NEEDLE_FRESH, rotted: NEEDLE_ROT }, age: [0.4, 1], cluster: 0.5 },
          { id: "old_sprays", piece: "spray", stage: 0, vary: 0.2, density: 2600, size_mm: [45, 130], needle_mm: [8, 18], needle_width_mm: [1.4, 2.2], colours: { fresh: SPRAY_FRESH, rotted: SPRAY_ROT }, age: [0.4, 1], cluster: 0.6 },
          { id: "old_leaves", piece: "leaf", stage: 0, outline: ["ovate", "round", "lance"], density: 110, size_mm: [15, 40], colours: { fresh: LEAF_FRESH, rotted: LEAF_ROT }, age: [0.5, 1] },
          { id: "flakes", piece: "flake", stage: 0, density: 110 * t, size_mm: [15, 60], colours: { fresh: FLAKE, rotted: FLAKE_ROT }, age: [0.2, 0.8] },
          { id: "twigs", piece: "twig", stage: 0, density: 50 * t, size_mm: [40, 200], width_mm: [1.5, 5], colours: { fresh: TWIG_FRESH, rotted: TWIG_ROT }, age: [0.2, 0.9] },
          // the top: fresher, sparser, over the old layer
          { id: "needles", piece: "needle", stage: 1, density: 12000, size_mm: [9, 22], width_mm: [0.9, 1.4], colours: { fresh: NEEDLE_FRESH, rotted: NEEDLE_ROT }, age: [0, 0.5], cluster: 0.8 },
          { id: "sprays", piece: "spray", stage: 1, vary: 0.22, density: 650, size_mm: [50, 150], needle_mm: [9, 20], needle_width_mm: [1.5, 2.3], colours: { fresh: SPRAY_FRESH, rotted: SPRAY_ROT }, age: [0.1, 0.6], cluster: 1 },
          { id: "leaves", piece: "leaf", stage: 1, outline: ["ovate", "round"], density: 45, size_mm: [18, 45], colours: { fresh: LEAF_FRESH, rotted: LEAF_ROT }, age: [0, 0.4] },
          { id: "top_twigs", piece: "twig", stage: 1, density: 14 * t, size_mm: [60, 260], width_mm: [2, 6], colours: { fresh: TWIG_FRESH, rotted: TWIG_ROT }, age: [0, 0.5] },
          { id: "branches", piece: "twig", stage: 1, density: 0.5 * t, size_mm: [500, 950], width_mm: [30, 60], nodes: [2, 5], stubs: [1, 4], colours: { fresh: ["#8e7a6a", "#9e8a78", "#7e6a5a", "#aa9480"], rotted: ["#6a5848"] }, vary: 0.1, age: [0, 0.6], cluster: 0 },
          { id: "cones", piece: "cone", stage: 1, density: 3, size_mm: [16, 26], colours: { fresh: ["#7a4a30", "#8c5a3a"], rotted: ["#4a2a1c"] } },
        ],
        gap: { reach_mm: 5, depth_mm: 5, strength: 0.45, colour: "#3a160c" },
        shadow: { reach_mm: 1.5, strength: 0.3 },
      },
    ],
    macro: { tone: 0.12, height_mm: 6 },
    bake: {
      occlusion: { radius_mm: 12, strength: 0.8 },
      even: 1,
      albedo: [0.2, 0.45],
    },
  } as unknown as TileDoc;
}

export const KIT: Record<string, KitMaterial> = {
  forest_floor: { before: "forest_floor", body: "ground", doc: forestFloor(11) },
  forest_floor_b: { before: "forest_floor_b", body: "ground", doc: forestFloor(37) },
  forest_floor_twiggy: { before: "forest_floor", body: "ground", doc: forestFloor(23, 1.5) },
};

// ---------------------------------------------------------------- bark

/**
 * Giant bark: thick fibrous ridges up the trunk round deep dark furrows. The three looks share one
 * seed and one ridge net, so a map can blend red, grey and mossy bark texel for texel; the mossy
 * look also gives its moss as a mask (`_mask.png`) for the map to place by side and height.
 */
function giantBark(seed: number, look: "red" | "grey" | "moss"): TileDoc {
  const grey = look === "grey";
  return {
    size: [2, 4],
    resolution: 2048,
    seed,
    layers: [
      { id: "base", kind: "fill", colour: grey ? "#2a2420" : "#2a120a", roughness: 0.95 },
      {
        id: "bark",
        kind: "fibre_bark",
        ridge_mm: [60, 170],
        length_mm: [500, 1800],
        furrow_mm: 70,
        furrow_width: 0.5,
        wave: { amplitude_mm: 25, length_mm: 3000 },
        fibre: { width_mm: [1.5, 5], depth_mm: 2, length_mm: 1200, splits: 0.15 },
        strips: { share: 0.07, lift_mm: 4, width_mm: [10, 30], length_mm: [300, 900] },
        colours: {
          ridge: grey ? ["#6e5e52", "#7e6c5e", "#8a786a", "#665448"] : ["#a46242", "#b6724e", "#c28864", "#985636", "#bc805c"],
          furrow: grey ? ["#0e0c0a", "#221c18", "#3a302a"] : ["#120806", "#2c140c", "#4e2818"],
          strip: grey ? ["#9a8a7c", "#aa9a8a"] : ["#c08a68", "#cc9876", "#b07a5a"],
          weathered: ["#a08c7c", "#b09a88", "#8e7c6e"],
        },
        weather: grey ? 0.75 : 0.25,
      },
      ...(look === "moss"
        ? [
            {
              id: "moss",
              kind: "moss",
              cushion_mm: [20, 70],
              height_mm: 12,
              fibre_mm: [2, 4],
              cover: 0.9,
              colours: ["#2c3c16", "#3f5420", "#56692a", "#6b7a34"],
              mask: {
                any: [
                  { all: [{ layer: { id: "bark", from: 0.1, to: 0.6 }, invert: true }, { noise: { scale_mm: 300, from: 0.35, to: 0.5 } }] },
                  { noise: { scale_mm: 600, from: 0.55, to: 0.68 } },
                ],
              },
            },
          ]
        : []),
    ],
    macro: { tone: 0.06, height_mm: 3 },
    bake: {
      occlusion: { radius_mm: 60, strength: 0.85 },
      even: 1,
      albedo: grey ? [0.2, 0.5] : [0.16, 0.48],
    },
  } as unknown as TileDoc;
}

Object.assign(KIT, {
  giant_bark: { before: "giant_bark", body: "trunk", doc: giantBark(5, "red"), uv: "tile x round the trunk, y up it" },
  giant_bark_grey: { before: "giant_bark_grey", body: "trunk", doc: giantBark(5, "grey"), uv: "as giant_bark" },
  giant_bark_moss: { before: "giant_bark_moss", body: "trunk", doc: giantBark(5, "moss"), mask: "moss", uv: "as giant_bark" },
} satisfies Record<string, KitMaterial>);
/** Medium conifer bark: the same fibrous build, ridges a third the size, less deep. */
function conifer(seed: number): TileDoc {
  return {
    size: [1, 2],
    resolution: 1024,
    seed,
    layers: [
      { id: "base", kind: "fill", colour: "#2a120a" },
      { id: "bark", kind: "fibre_bark", ridge_mm: [22, 60], length_mm: [250, 800], furrow_mm: 22, furrow_width: 0.45, wave: { amplitude_mm: 12, length_mm: 500 }, fibre: { width_mm: [1.2, 3], depth_mm: 1, length_mm: 200, splits: 0.25 }, strips: { share: 0.05, lift_mm: 2, width_mm: [8, 18], length_mm: [100, 300] }, colours: { ridge: ["#7e4a32", "#8e5a3e", "#9a6448", "#704028"], furrow: ["#120806", "#2a140c", "#40221a"], strip: ["#a87a5c"], weathered: ["#8e7c6e", "#9a8878"] }, weather: 0.3 },
    ],
    macro: { tone: 0.06, height_mm: 6 },
    bake: { occlusion: { radius_mm: 25, strength: 0.85 }, even: 1, albedo: [0.15, 0.42] },
  } as unknown as TileDoc;
}
/** Dead wood: a fallen limb with its bark gone, grain opened in checks, silvered and mossy in the cracks. */
function deadWood(seed: number): TileDoc {
  return {
    size: [1, 2],
    resolution: 1024,
    seed,
    layers: [
      { id: "fill", kind: "fill", colour: "#5a4a3c" },
      { id: "wood", kind: "wood", cut: "flat", along: "y", colours: ["#8a7262", "#9a8272", "#7a6252"], rings: { spacing_mm: 6 }, knots: { count: 3 }, checks: { count: 9 } },
      { id: "age", kind: "weather", state: "silvered", amount: 0.9, along: "y" },
      { id: "moss", kind: "weather", state: "mossy", amount: 0.5, along: "y" },
    ],
    bake: { occlusion: { radius_mm: 15, strength: 0.8 }, even: 1, albedo: [0.15, 0.5] },
  } as unknown as TileDoc;
}
/** The cut end of a log: rings round the pith, radial checks, saw marks, the same heartwood red. */
function cutEnd(seed: number): TileDoc {
  return {
    size: 1,
    resolution: 1024,
    seed,
    layers: [
      { id: "fill", kind: "fill", colour: "#8a4e32" },
      { id: "end", kind: "wood", cut: "end", colours: ["#a8684a", "#b47652", "#c08a64", "#9a5a3a"], rings: { spacing_mm: 4 }, checks: { count: 6 }, tool: { kind: "saw", size_mm: [300, 30], depth_mm: 0.6 } },
      { id: "age", kind: "weather", state: "fresh", amount: 0.6, along: "x" },
    ],
    bake: { occlusion: { radius_mm: 8, strength: 0.7 }, even: 1, albedo: [0.2, 0.55] },
  } as unknown as TileDoc;
}
Object.assign(KIT, {
  bark: { before: "bark", body: "trunk", doc: conifer(12), uv: "tile x round the trunk, y up it" },
  dead_wood: { before: "pole_wood", body: "trunk", doc: deadWood(13), uv: "tile x round the limb, y along it" },
  cut_end: { before: "pole_wood", body: "ground", doc: cutEnd(14), uv: "the end face, pith at the tile centre" },
} satisfies Record<string, KitMaterial>);

// ---------------------------------------------------------------- the rest of the ground

/** A sparse scatter of the floor's own litter over another ground (same colours, fewer pieces). */
const strayLitter = (k: number, follow = 0.6) => ({
  id: "stray",
  kind: "pieces",
  cluster: { scale_mm: 300, stretch: 1.4, angle: 30, bare: 0.25 },
  layers: [
    { id: "needles", piece: "needle", density: 5000 * k, size_mm: [8, 20], width_mm: [0.9, 1.4], colours: { fresh: NEEDLE_FRESH, rotted: NEEDLE_ROT }, age: [0, 1], cluster: follow },
    { id: "sprays", piece: "spray", density: 150 * k, size_mm: [40, 120], needle_mm: [8, 18], needle_width_mm: [1.4, 2.2], colours: { fresh: SPRAY_FRESH, rotted: SPRAY_ROT }, age: [0, 0.8], cluster: follow },
    { id: "twigs", piece: "twig", density: 12 * k, size_mm: [40, 220], width_mm: [1.5, 5], colours: { fresh: TWIG_FRESH, rotted: TWIG_ROT }, cluster: follow },
  ],
  gap: { reach_mm: 4, depth_mm: 3, strength: 0.5, colour: "#240c06" },
});

const bake = (albedo: [number, number], occ = 20) => ({ occlusion: { radius_mm: occ, strength: 0.8 }, even: 1, albedo });

function trailDirt(seed: number): TileDoc {
  return {
    size: 2,
    resolution: 1536,
    seed,
    layers: [
      { id: "soil", kind: "fill", colour: "#4a2416" },
      { id: "trail", kind: "path", colours: ["#5a2e1c", "#6e3a24", "#7e4a30"], packed_colours: ["#8a5a3e", "#9a6a4a"], lanes: { width_mm: 900, share: 0.6 }, relief_mm: 25, footprints: { density: 3 }, stones: { density: 4, colours: ["#6e665c", "#8a8072"] }, roots: { count: 2, width_mm: [25, 60], colours: ["#5a3a28", "#6e4a34"] } },
      strayLitter(0.8, -0.6),
    ],
    macro: { tone: 0.06, height_mm: 10 },
    bake: bake([0.2, 0.45]),
  } as unknown as TileDoc;
}

function bankEarth(seed: number): TileDoc {
  return {
    size: 2,
    resolution: 1536,
    seed,
    layers: [
      { id: "soil", kind: "fill", colour: "#6a3a24" },
      { id: "clods", kind: "mud", relief_mm: 45, scale_mm: 260, colours: ["#62341f", "#7a4630", "#8e5a3e"], puddles: { share: 0 } },
      { id: "stones", kind: "pebbles", size_mm: [10, 50], cover: 0.12, gap_mm: 6, colours: ["#6e665c", "#857b6c", "#5e564c"], bed_colours: ["#4e2818", "#5e3220"] , mode: "cover" },
      { id: "roots", kind: "pieces", layers: [{ id: "roots", piece: "twig", density: 6, size_mm: [200, 800], width_mm: [6, 22], nodes: [2, 5], stubs: [1, 3], bend: 0.3, sink_mm: 4, colours: ["#5a3a28", "#6e4a34", "#7a5640"], cluster: 0 }] },
      strayLitter(1.2),
    ],
    macro: { tone: 0.07, height_mm: 30 },
    bake: bake([0.2, 0.45], 30),
  } as unknown as TileDoc;
}

function mossGround(seed: number): TileDoc {
  return {
    size: 2,
    resolution: 2048,
    seed,
    layers: [
      { id: "soil", kind: "fill", colour: "#3a180e" },
      strayLitter(3, 0),
      { id: "moss", kind: "moss", cushion_mm: [40, 160], height_mm: 14, clump_mm: 6, fibre_mm: [3, 6], cover: 0.6, colours: ["#2a3c14", "#3d5a1f", "#56762a", "#6f8f34"], tips: "#a0a848", mask: { noise: { scale_mm: 500, from: 0.42, to: 0.6 } } },
      {
        id: "clover",
        kind: "pieces",
        cluster: { scale_mm: 420, stretch: 1.3, angle: 0, bare: 0.3 },
        layers: [
          { id: "trefoil", piece: "trefoil", density: 1400, size_mm: [16, 34], lift_mm: [4, 14], tilt: 0.5, colours: ["#3e6a22", "#4e7e2a", "#5e8e32", "#346020"], vary: 0.15, cluster: 1 },
          { id: "round", piece: "leaf", outline: ["round", "heart"], density: 260, size_mm: [20, 45], lift_mm: [3, 10], colours: ["#4a7426", "#5a862e"], cluster: 1, top: 0.5 },
        ],
        shadow: { reach_mm: 3, strength: 0.45 },
        gap: { reach_mm: 6, depth_mm: 6, strength: 0.6, colour: "#141a0a" },
      },
    ],
    macro: { tone: 0.05, height_mm: 8 },
    bake: bake([0.15, 0.4]),
  } as unknown as TileDoc;
}

function mudGround(seed: number): TileDoc {
  return {
    size: 2,
    resolution: 1536,
    seed,
    layers: [
      { id: "soil", kind: "fill", colour: "#3a2014" },
      { id: "mud", kind: "mud", relief_mm: 30, scale_mm: 380, colours: ["#3a2014", "#4e2c1c", "#5e3a26"], puddles: { share: 0.22, edge_mm: 50 } },
      strayLitter(0.5, -0.4),
    ],
    macro: { tone: 0.05, height_mm: 8 },
    bake: bake([0.12, 0.35]),
  } as unknown as TileDoc;
}

function streamBed(seed: number): TileDoc {
  return {
    size: 2,
    resolution: 1536,
    seed,
    layers: [
      { id: "silt", kind: "fill", colour: "#4a3424" },
      { id: "bed", kind: "pebbles", size_mm: [15, 90], cover: 0.7, gap_mm: 3, colours: ["#6e665c", "#857b6c", "#5e564c", "#8a7a66", "#7a5a44"], bed_colours: ["#4a3424", "#5e4430"], wet: { share: 0.6 } },
      { id: "fallen", kind: "pieces", layers: [{ id: "needles", piece: "needle", density: 1500, size_mm: [8, 20], colours: { fresh: NEEDLE_FRESH, rotted: NEEDLE_ROT }, age: [0.3, 1] }, { id: "leaves", piece: "leaf", density: 20, size_mm: [18, 40], colours: { fresh: LEAF_FRESH, rotted: LEAF_ROT }, age: [0.3, 1] }] },
    ],
    macro: { tone: 0.06, height_mm: 10 },
    bake: bake([0.15, 0.4]),
  } as unknown as TileDoc;
}

Object.assign(KIT, {
  trail_dirt: { before: "trail_dirt", body: "ground", doc: trailDirt(3) },
  trail_dirt_b: { before: "trail_dirt", body: "ground", doc: trailDirt(29) },
  bank_earth: { before: "bank_earth", body: "ground", doc: bankEarth(4) },
  bank_earth_b: { before: "bank_earth", body: "ground", doc: bankEarth(31) },
  moss_ground: { before: "moss_ground", body: "ground", doc: mossGround(6) },
  moss_ground_b: { before: "moss_ground", body: "ground", doc: mossGround(41) },
  mud: { before: "mud", body: "ground", doc: mudGround(7) },
  mud_b: { before: "mud", body: "ground", doc: mudGround(43) },
  stream_bed: { before: "stream_bed", body: "ground", doc: streamBed(8) },
  stream_bed_b: { before: "stream_bed", body: "ground", doc: streamBed(47) },
} satisfies Record<string, KitMaterial>);

// ---------------------------------------------------------------- one family of timber

/**
 * Village timber: one palette taken from the forest's own wood (the giant bark's heartwood red-brown,
 * its weathered tan-grey), so every pole, plank and carving reads as cut from those trees. Every
 * piece ends in the same `weather` call; WEATHER picks fresh, silvered, damp or mossy for all.
 */
export const TIMBER = { heart: ["#9a5a3a", "#a8684a", "#b47652", "#8a4e32"], sap: ["#c08a64", "#cc9a74"], fibre: ["#8a6a4a", "#a08060", "#b09470"] };
export let WEATHER: "fresh" | "silvered" | "damp" | "mossy" = "silvered";
const aged = (along: "x" | "y") => ({ id: "age", kind: "weather", state: WEATHER, amount: 0.8, along });

function timber(name: string): TileDoc {
  const base = { size: 2, resolution: 1024, seed: 9 };
  const b = { occlusion: { radius_mm: 10, strength: 0.7 }, albedo: [0.15, 0.6] };
  const L: Record<string, unknown[]> = {
    pole_wood: [{ id: "fill", kind: "fill", colour: TIMBER.heart[3] }, { id: "pole", kind: "wood", cut: "round", along: "y", colours: TIMBER.heart, rings: { spacing_mm: 5 }, knots: { count: 3 }, checks: { count: 5 }, tool: { kind: "knife", size_mm: [200, 40], depth_mm: 1.5 } }, aged("y")],
    planks: [{ id: "fill", kind: "fill", colour: "#2a140c" }, { id: "deck", kind: "boards", along: "x", width_mm: [140, 220], length_mm: [700, 1600], gap_mm: 6, gap_depth_mm: 12, grain: { spacing_mm: 6, warp: 0.8 }, colours: TIMBER.heart, nails: { count: 2 } }, aged("x")],
    carved_wood: [{ id: "fill", kind: "fill", colour: TIMBER.heart[3] }, { id: "carved", kind: "wood", cut: "flat", along: "y", colours: TIMBER.heart, rings: { spacing_mm: 5 }, knots: { count: 2 }, checks: { count: 3 }, tool: { kind: "adze", size_mm: [90, 40], depth_mm: 2.5 }, carving: { bands: [{ motif: "chevrons", at: 0.3, width_mm: 140, depth_mm: 8, count: 6 }, { motif: "rings", at: 0.55, width_mm: 60, depth_mm: 6, count: 3 }, { motif: "spirals", at: 0.8, width_mm: 160, depth_mm: 7, count: 4 }] } }, aged("y")],
    thatch: [{ id: "fill", kind: "fill", colour: "#2a1c10" }, { id: "roof", kind: "thatch", look: "straw", course_mm: 140, length_mm: [200, 320], width_mm: [3, 5], rise_mm: 12, ragged_mm: 60, colours: ["#8a6a44", "#a07c52", "#b8925e"], age: "#5a5048", age_share: 0.4 }, aged("y")],
    rope: [{ id: "fill", kind: "fill", colour: "#2a1c10" }, { id: "rope", kind: "rope", strands: 3, lay_mm: 60, fibre_mm: 1.2, colours: TIMBER.fibre }, aged("x")],
    weave: [{ id: "fill", kind: "fill", colour: "#2a1c10" }, { id: "mat", kind: "weave", strand_mm: 14, gap_mm: 1.5, pattern: "twill", profile: "round", thickness_mm: 4, colours: TIMBER.fibre }, aged("x")],
    hide: [{ id: "skin", kind: "hide", surface: "scraped", wrinkles: { size_mm: 120, depth_mm: 1.2 }, seams: { count: 1, stitch_mm: 9 }, colours: ["#a07454", "#b88a64", "#8e6446"] }, aged("x")],
  };
  return { ...base, layers: L[name], bake: b } as unknown as TileDoc;
}
export const TIMBER_NAMES = ["pole_wood", "planks", "carved_wood", "thatch", "rope", "weave", "hide"];
export const timberKit = (state: typeof WEATHER) => {
  WEATHER = state;
  return Object.fromEntries(TIMBER_NAMES.map((n) => [n, { body: "timber", doc: timber(n), before: n } as KitMaterial]));
};

/** The order the proof bakes them in. */
export const ORDER = Object.keys(KIT);

/** Which look-reference crops (named in the private list) sit beside each sheet. */
export const TARGETS: Record<string, string[]> = {
  forest_floor: ["floor_eye", "floor_close"],
  forest_floor_b: ["floor_eye", "floor_close"],
  forest_floor_twiggy: ["floor_eye", "floor_close"],
  giant_bark: ["bark_near", "bark_side", "bark_far"],
  giant_bark_grey: ["bark_near", "bark_far"],
  giant_bark_moss: ["bark_side", "bark_near"],
  trail_dirt: ["trail_eye"],
  trail_dirt_b: ["trail_eye"],
  bank_earth: ["bank"],
  bank_earth_b: ["bank"],
  moss_ground: ["clover", "clover2"],
  moss_ground_b: ["clover", "clover2"],
  mud: ["trail_eye"],
  mud_b: ["trail_eye"],
  stream_bed: ["trail_eye"],
  stream_bed_b: ["trail_eye"],
};
