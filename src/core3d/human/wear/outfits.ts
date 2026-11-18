// Two whole outfits of our own design, as statements for `dress`: a forest ranger (hooded cloak,
// belted tunic, trousers, boots, fingerless gloves, belt with a pouch, quiver on a strap) and a
// clean modern range shooter (fitted jacket, trousers, boots, gloves, belt with a holster on a
// thigh strap, chest rig with magazine pouches, ear protection, eye protection).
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

/** Paint per piece name (a mirrored `_r` piece takes its side's paint). */
export const PAINTS: Record<string, Record<string, PaintSpec>> = {
  ranger: {
    trousers: { material: "canvas", colour: "#5a5440" },
    tunic: { material: "cloth", colour: "#6f6a4c" },
    boot_high: { material: "leather", colour: "#4a3424" },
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
    trousers: { material: "canvas", colour: "#7a7462", dirt: 0.1 },
    jacket: { material: "cloth", colour: "#3b4148", wear: 0.1, dirt: 0.05 },
    boot: { material: "leather", colour: "#2e2a26" },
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

export const OUTFITS: Record<string, PieceSpec[]> = {
  ranger: [
    PIECES.trousers,
    tunicBelted,
    KIT.boot_high,
    KIT.boot_high_r,
    KIT.glove_fingerless,
    KIT.glove_fingerless_r,
    PIECES.cloak_hood_up,
    GEAR.sole,
    GEAR.sole_r,
    GEAR.heel,
    GEAR.heel_r,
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
    GEAR.sole,
    GEAR.sole_r,
    GEAR.heel,
    GEAR.heel_r,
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
};
