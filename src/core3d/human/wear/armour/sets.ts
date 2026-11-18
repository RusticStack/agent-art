// Armour sets: stacks of armour statements in the order they are put on, each over the pieces it
// names, all over the clothing they are dressed on (`dressArmour`). Our own designs: a heavy
// armoured soldier and a light marksman, each with its own paint.
import type { WearBody } from "../body.ts";
import type { PieceSpec, Dressed } from "../dress.ts";
import { dress } from "../dress.ts";
import { PIECES } from "../pieces.ts";
import { KIT } from "../kit.ts";
import type { FitPose, FitReport } from "../fit.ts";
import { allPoses, fitCheck } from "../fit.ts";
import type { StackEntry } from "./stack.ts";
import { buildStack, clothingUnder, fixStack } from "./stack.ts";
import type { ArmourPiece } from "./plate.ts";
import { ANGULAR } from "./angular.ts";
import { GLOVE_PLATES, LIMBS } from "./limbs.ts";
import type { ArmourPaint } from "./paint.ts";
import { TROOPER } from "./trooper.ts";
import { dressSuit } from "./suit.ts";

const A = { ...ANGULAR, ...LIMBS };
const e = (name: string, over?: string[] | "all"): StackEntry => {
  const spec = A[name];
  if (!spec) throw new Error(`armour set: no piece "${name}"`);
  return over ? { spec, over } : { spec };
};
const both = (name: string, over?: string[]): StackEntry[] => [
  e(name, over),
  e(
    `${name}_r`,
    over?.map((n) => (A[`${n}_r`] ? `${n}_r` : n)),
  ),
];
// the thumb plates are left out: the thumb's back is not yet found by a stated direction
const gloves = (): StackEntry[] => [
  ...GLOVE_PLATES.filter((n) => !n.includes("thumb")).map((n) => e(n)),
  ...GLOVE_PLATES.filter((n) => !n.includes("thumb")).map((n) => e(`${n}_r`)),
];

/** Heavy armoured soldier: full helmet with visor, chest, back and abdomen plates over a carrier, pauldrons with lames, arm, thigh, knee and shin plates, armoured boots and gloves, a back pack. */
export const HEAVY: StackEntry[] = [
  e("carrier"),
  e("chest_centre", ["carrier"]),
  e("chest_side", ["carrier", "chest_centre"]),
  e("chest_side_r", ["carrier", "chest_centre"]),
  e("back_plate", ["carrier"]),
  e("abdomen", ["carrier"]),
  e("back_pack", ["carrier", "back_plate"]),
  e("pauldron_lames", ["carrier"]),
  e("pauldron_lames_r", ["carrier"]),
  e("pauldron_heavy", ["carrier", "chest_side", "pauldron_lames"]),
  e("pauldron_heavy_r", ["carrier", "chest_side_r", "pauldron_lames_r"]),
  e("helmet_heavy"),
  e("visor_heavy"),
  e("jaw_heavy"),
  e("cheek_heavy", ["helmet_heavy"]),
  e("cheek_heavy_r", ["helmet_heavy"]),
  e("earcup_heavy", ["helmet_heavy", "cheek_heavy"]),
  e("earcup_heavy_r", ["helmet_heavy", "cheek_heavy_r"]),
  ...both("bracer"),
  ...gloves(),
  ...both("thigh_plate"),
  ...both("knee_cop", ["thigh_plate"]),
  ...both("shin_plate", ["knee_cop"]),
  ...both("ankle_guard", ["shin_plate"]),
  ...both("toe_cap"),
];

/** Light marksman: a light helmet with goggles and a chin strap, shoulder plates, a plate carrier with its front plate, forearm guards, armoured gloves. */
export const LIGHT: StackEntry[] = [
  e("carrier"),
  e("chest_centre", ["carrier"]),
  e("helmet_light"),
  e("goggles_rim"),
  e("goggles_glass", ["goggles_rim"]),
  e("chin_strap"),
  ...both("shoulder_light", ["carrier"]),
  ...both("bracer"),
  ...gloves(),
];

export const SETS: Record<string, StackEntry[]> = {
  heavy: HEAVY,
  light: LIGHT,
  trooper: TROOPER,
};

/** Sets worn over the under-suit (built from forms) rather than over clothing. */
export const SUIT_SETS = new Set(["trooper"]);

/** The clothing each set is dressed over (from the clothing kit). */
export const UNDER: Record<string, PieceSpec[]> = {
  heavy: [
    KIT.boot,
    KIT.boot_r,
    PIECES.trousers,
    KIT.jacket,
    KIT.glove,
    KIT.glove_r,
  ],
  light: [
    KIT.boot,
    KIT.boot_r,
    PIECES.trousers,
    KIT.jacket,
    KIT.glove,
    KIT.glove_r,
  ],
};

/** Paint of each set: families with base colours, camouflage, wear, stripes, stencils. */
export const SET_PAINT: Record<string, ArmourPaint> = {
  heavy: {
    seed: 11,
    families: {
      plate: {
        colour: "#3b3f44",
        rough: 0.45,
        metal: 0.15,
        wear: 0.45,
        scratches: 0.4,
        dirt: 0.35,
        stripes: [
          {
            axis: "x",
            at: 0.5,
            width: 0.018,
            colour: "#b8382c",
            only: ["helmet_heavy", "chest_centre", "back_plate"],
          },
          {
            axis: "y",
            at: 0.55,
            width: 0.014,
            colour: "#b8382c",
            only: ["pauldron_heavy", "pauldron_heavy_r"],
          },
        ],
        stencils: [
          {
            shape: "code",
            text: "47",
            view: "left",
            at: [0.5, 0.6],
            size: 0.028,
            colour: "#d9d6cc",
            only: ["chest_side"],
          },
          {
            shape: "chevron",
            view: "left",
            at: [0.5, 0.5],
            size: 0.045,
            colour: "#d9d6cc",
            only: ["pauldron_heavy"],
          },
          {
            shape: "chevron",
            view: "right",
            at: [0.5, 0.5],
            size: 0.045,
            colour: "#d9d6cc",
            only: ["pauldron_heavy_r"],
          },
          {
            shape: "code",
            text: "2-1",
            view: "front",
            at: [0.5, 0.6],
            size: 0.03,
            colour: "#d9d6cc",
            only: ["thigh_plate", "thigh_plate_r"],
          },
        ],
      },
      fittings: { colour: "#1f2124", rough: 0.4, metal: 0.55, wear: 0.5 },
      carrier: {
        colour: "#33352f",
        rough: 0.9,
        camo: {
          pattern: "digital",
          colours: ["#25271f", "#4a4a3e"],
          scale: 0.05,
        },
        wear: 0.05,
      },
      pad: { colour: "#24221f", rough: 0.92 },
    },
  },
  light: {
    seed: 5,
    families: {
      plate: {
        colour: "#8a8068",
        rough: 0.6,
        metal: 0.05,
        camo: {
          pattern: "blotch",
          colours: ["#5d5844", "#3e3a2e"],
          scale: 0.05,
        },
        wear: 0.35,
        scratches: 0.3,
        dirt: 0.4,
        stencils: [
          {
            shape: "arrow",
            view: "front",
            at: [0.3, 0.72],
            size: 0.035,
            colour: "#e8e2d0",
            only: ["chest_centre"],
          },
          {
            shape: "code",
            text: "09",
            view: "left",
            at: [0.5, 0.5],
            size: 0.03,
            colour: "#e8e2d0",
            only: ["shoulder_light"],
          },
        ],
      },
      fittings: { colour: "#2a2b2c", rough: 0.5, metal: 0.4, wear: 0.3 },
      carrier: {
        colour: "#6d6650",
        rough: 0.9,
        camo: {
          pattern: "stripe",
          colours: ["#4f4a39", "#857c62"],
          scale: 0.04,
          angle: 35,
        },
        wear: 0.05,
      },
      rubber: { colour: "#1c1d1e", rough: 0.95 },
    },
  },
};

export interface DressedArmour {
  dressed: Dressed;
  armour: ArmourPiece[];
  /** Per armour piece: its fit over the poses (body, the armour it lies over, the clothing on its regions). */
  fit: FitReport[];
  /**
   * Per pose: crossings of the armour with the body (`body`) and with the layers under it, armour
   * and clothing (`layers`), summed over the pieces; `worst` is the piece with most.
   */
  totals: { pose: string; body: number; layers: number; worst: string }[];
  ms: number;
  reply: string;
}

/**
 * Dresses a person in a set: the clothing (`UNDER[set]` or `clothing`), then the armour stack over
 * it, fixed in the test poses. `dressArmour(body, "heavy")`; a list of entries takes the clothing
 * of `set` when it is given (`dressArmour(body, entries, { set: "heavy" })`).
 */
export function dressArmour(
  body: WearBody,
  set: string | StackEntry[],
  opts: {
    clothing?: PieceSpec[];
    poses?: FitPose[];
    fix?: boolean;
    set?: string;
  } = {},
): DressedArmour {
  const t0 = performance.now();
  const entries = typeof set === "string" ? SETS[set] : set;
  if (!entries)
    throw new Error(
      `armour set: no set "${set}"; sets are ${Object.keys(SETS).join(", ")}`,
    );
  const named = typeof set === "string" ? set : opts.set;
  const clothing = opts.clothing ?? (named ? UNDER[named] : []) ?? [];
  const poses = opts.poses ?? allPoses(body);
  const dressed =
    named && SUIT_SETS.has(named) && !opts.clothing
      ? dressSuit(body, poses, { bare: [] })
      : dress(body, clothing, { poses });
  const under = dressed.pieces;
  let armour = buildStack(body, entries, under);
  if (opts.fix !== false)
    armour = fixStack(body, armour, entries, poses, under).pieces;
  const fit = armour.map((p, i) => {
    const en = entries[i];
    const names =
      en.over === "all"
        ? armour.slice(0, i).map((q) => q.name)
        : (en.over ?? []);
    return fitCheck(
      body,
      p,
      [
        ...clothingUnder(body, en.spec, under),
        ...armour.filter((q) => names.includes(q.name)),
      ],
      poses,
    );
  });
  const names = ["rest", ...poses.map((p) => p.name)];
  const totals = names.map((pose) => {
    let body = 0,
      layers = 0,
      worst = "",
      wn = 0;
    fit.forEach((f, i) => {
      const r = f.poses.find((x) => x.pose === pose);
      if (!r) return;
      const low = Object.values(r.crossLower).reduce((a, b) => a + b, 0);
      body += r.crossBody;
      layers += low;
      if (r.crossBody + low > wn)
        ((wn = r.crossBody + low), (worst = armour[i].name));
    });
    return { pose, body, layers, worst };
  });
  const ms = Math.round(performance.now() - t0);
  return {
    dressed,
    armour,
    fit,
    totals,
    ms,
    reply: `armour set: ${armour.length} pieces over ${under.length} clothing pieces in ${ms} ms; crossings per pose (body + layers under): ${totals.map((t) => `${t.pose} ${t.body}+${t.layers}${t.body + t.layers ? ` (most ${t.worst})` : ""}`).join(", ")}`,
  };
}
