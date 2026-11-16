// Two whole outfits of our own design, as statements for `dress`: a forest ranger (hooded cloak,
// belted tunic, trousers, boots, fingerless gloves, belt with a pouch, quiver on a strap) and a
// clean modern range shooter (fitted jacket, trousers, boots, gloves, belt with a holster on a
// thigh strap, chest rig with magazine pouches, ear protection, eye protection).
import type { PieceSpec } from "./dress.ts";
import type { SoftSpec } from "./soft.ts";
import { PIECES } from "./pieces.ts";
import { GEAR, KIT } from "./kit.ts";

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
    PIECES.trousers,
    KIT.jacket,
    KIT.boot,
    KIT.boot_r,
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
