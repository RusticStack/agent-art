// Whole outfits of our own design, as statements for `dress`: a forest ranger (hooded cloak,
// belted tunic, trousers tucked into high boots, fingerless gloves, belt with a pouch, quiver on a
// strap), a clean modern range shooter (fitted jacket, trousers, laced boots, gloves, belt with a
// holster on a thigh strap, chest rig with magazine pouches) and a hooded marksman (fitted hood,
// jacket, tucked trousers, high boots, gloves, belt: the layer that armour is dressed over). Eye
// and ear protection and helmets belong to the armour statements. Each outfit has colour sets.
import type { PieceSpec } from "./dress.ts";
import type { SoftSpec } from "./soft.ts";
import { PIECES } from "./pieces.ts";
import { GEAR, KIT } from "./kit.ts";
import type { PaintSpec } from "./paint.ts";

const tunicBelted: SoftSpec = {
  ...KIT.tunic,
  folds: [
    ...(KIT.tunic.folds ?? []),
    {
      kind: "cinch",
      at: { landmark: "navel", offset: [0, -0.07, 0] },
      axis: "up",
      width: 0.04,
      pull: 0.006,
      count: 12,
      depth: 0.006,
    },
  ],
};

const KNEES = ["left_knee", "right_knee"];
const ELBOWS = ["left_elbow", "right_elbow"];

/** Paint per piece name (a mirrored `_r` piece takes its side's paint). */
export const PAINTS: Record<string, Record<string, PaintSpec>> = {
  ranger: {
    trousers_tucked: {
      material: "canvas",
      colour: "#5a5440",
      scuffAt: KNEES,
      dirt: 0.25,
    },
    trousers: { material: "canvas", colour: "#5a5440" },
    tunic: { material: "cloth", colour: "#6f6a4c", scuffAt: ELBOWS },
    boot_high: {
      material: "leather",
      colour: "#4a3424",
      wear: 0.35,
      dirt: 0.4,
    },
    glove_fingerless: { material: "leather", colour: "#5c4330" },
    cloak_hood_up: { material: "cloth", colour: "#3f5236", wear: 0.3 },
    sole: { material: "rubber", colour: "#2a2622" },
    heel: { material: "rubber", colour: "#2a2622" },
    pouch: { material: "leather", colour: "#5c4330" },
    belt: { material: "leather", colour: "#3e2c1e" },
    quiver: { material: "leather", colour: "#6b4a30" },
    quiver_strap: { material: "leather", colour: "#3e2c1e" },
  },
  shooter: {
    trousers: {
      material: "canvas",
      colour: "#7a7462",
      dirt: 0.1,
      scuffAt: KNEES,
    },
    jacket: {
      material: "cloth",
      colour: "#3b4148",
      wear: 0.1,
      dirt: 0.05,
      scuffAt: ELBOWS,
    },
    boot: { material: "leather", colour: "#2e2a26", wear: 0.3, dirt: 0.3 },
    glove: { material: "leather", colour: "#26282b" },
    sole: { material: "rubber", colour: "#1d1e20" },
    heel: { material: "rubber", colour: "#1d1e20" },
    chest_rig: { material: "canvas", colour: "#5b5a4c" },
    mag_pouch_0: { material: "canvas", colour: "#55543f" },
    mag_pouch_1: { material: "canvas", colour: "#55543f" },
    mag_pouch_2: { material: "canvas", colour: "#55543f" },
    shoulder_strap: { material: "webbing", colour: "#4a493d" },
    rig_waist: { material: "webbing", colour: "#4a493d" },
    pouch: { material: "canvas", colour: "#55543f" },
    belt: { material: "webbing", colour: "#25262a" },
    holster: { material: "polymer", colour: "#1f2023" },
    thigh_strap: { material: "webbing", colour: "#25262a" },
    ear_cup: { material: "polymer", colour: "#2f4a3a" },
    ear_band: { material: "polymer", colour: "#202124" },
    glasses: { material: "lens", colour: "#9a7a34" },
    glasses_band: { material: "polymer", colour: "#202124" },
  },
};

PAINTS.marksman = {
  hood: { material: "cloth", colour: "#6a6150", wear: 0.2, dirt: 0.05 },
  jacket: {
    material: "cloth",
    colour: "#4f5144",
    wear: 0.15,
    dirt: 0.1,
    scuffAt: ELBOWS,
  },
  trousers_tucked: {
    material: "canvas",
    colour: "#4b4a3e",
    dirt: 0.3,
    scuffAt: KNEES,
  },
  boot_high: { material: "leather", colour: "#2c2824", wear: 0.3, dirt: 0.45 },
  glove: { material: "leather", colour: "#2a2a28" },
  belt: { material: "webbing", colour: "#2e2d28" },
};

export const OUTFITS: Record<string, PieceSpec[]> = {
  ranger: [
    // the trouser legs tuck into the high boots
    PIECES.trousers_tucked,
    tunicBelted,
    KIT.boot_high,
    KIT.boot_high_r,
    KIT.glove_fingerless,
    KIT.glove_fingerless_r,
    PIECES.cloak_hood_up,
    GEAR.pouch,
    GEAR.belt,
    GEAR.quiver,
    GEAR.quiver_strap,
  ],
  shooter: [
    // low boots first: the trouser legs hang over them
    KIT.boot,
    KIT.boot_r,
    PIECES.trousers,
    KIT.jacket,
    KIT.glove,
    KIT.glove_r,
    GEAR.chest_rig,
    GEAR.mag_pouch_0,
    GEAR.mag_pouch_1,
    GEAR.mag_pouch_2,
    GEAR.shoulder_strap,
    GEAR.shoulder_strap_r,
    GEAR.rig_waist,
    GEAR.pouch_r,
    GEAR.belt,
    GEAR.holster,
    GEAR.thigh_strap,
    GEAR.ear_cup,
    GEAR.ear_cup_r,
    GEAR.ear_band,
    GEAR.glasses,
    GEAR.glasses_band,
  ],
  marksman: [
    PIECES.trousers_tucked,
    KIT.jacket,
    PIECES.hood,
    KIT.boot_high,
    KIT.boot_high_r,
    KIT.glove,
    KIT.glove_r,
    GEAR.belt,
  ],
};

/**
 * Colour sets: the same pieces in other colours (`PAINTS[outfit]` is the first set). Take a set
 * with `{ ...PAINTS.shooter, ...COLOURS.shooter.tan }`.
 */
export const COLOURS: Record<
  string,
  Record<string, Record<string, PaintSpec>>
> = {
  ranger: {
    autumn: {
      cloak_hood_up: { material: "cloth", colour: "#6b4a2a", wear: 0.3 },
      tunic: { material: "cloth", colour: "#7a6a48", scuffAt: ELBOWS },
      trousers_tucked: {
        material: "canvas",
        colour: "#4a3e2e",
        scuffAt: KNEES,
        dirt: 0.25,
      },
    },
  },
  shooter: {
    tan: {
      jacket: {
        material: "cloth",
        colour: "#8a7a5c",
        wear: 0.1,
        scuffAt: ELBOWS,
      },
      trousers: {
        material: "canvas",
        colour: "#5e5a4a",
        dirt: 0.1,
        scuffAt: KNEES,
      },
      chest_rig: { material: "canvas", colour: "#7a6e52" },
    },
  },
  marksman: {
    grey: {
      hood: { material: "cloth", colour: "#5d5f60", wear: 0.15 },
      jacket: { material: "cloth", colour: "#4a4d4f", scuffAt: ELBOWS },
      trousers_tucked: {
        material: "canvas",
        colour: "#3e4042",
        scuffAt: KNEES,
      },
    },
    // a printed digital pattern in sand and slate
    digital: {
      jacket: {
        material: "cloth",
        colour: "#b9ab8c",
        scuffAt: ELBOWS,
        pattern: {
          kind: "digital",
          colours: ["#7d7766", "#3c4456"],
          scale: 0.012,
        },
      },
      trousers_tucked: {
        material: "canvas",
        colour: "#b3a586",
        scuffAt: KNEES,
        dirt: 0.3,
        pattern: {
          kind: "digital",
          colours: ["#7a7462", "#39404f"],
          scale: 0.012,
        },
      },
    },
  },
};
