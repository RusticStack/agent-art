// Our own morphs of the base bodies, stated as sculpt and handle statements between
// { morph: "begin" } and { morph: "end" } on the frozen mesh (H1), so they sit on the final
// topology and follow its landmarks and regions; one-sided expressions are made on the left and
// mirrored. Body: build (heavy, lean), limb lengths by handles (legs, arms; height comes from the
// legs), shoulder and hip width, chest. Face shapes: nose, jaw, chin, cheeks. Expressions:
// blink L/R, brow down (brow_up, jaw_open, smile come with the bases), frown, lips press,
// squint L/R, and the visemes oo and ee (aa is jaw_open at 0.6).
import type { FixedMesh } from "../soft/fixed/mesh.ts";
import {
  applyFixed,
  landmarkAt,
  posed,
  type FixedStatement,
} from "../soft/fixed/index.ts";

type V3 = [number, number, number];

export interface HumanMorphs {
  fixed: FixedMesh;
  /** One line per morph: name, vertices, largest offset. */
  lines: string[];
  ms: number;
}

const dist = (a: number[], b: number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The morph statements for a base (they read its landmarks for lengths and points). */
export function humanMorphStatements(f: FixedMesh): FixedStatement[] {
  const L = (n: string) => landmarkAt(f, n) as V3;
  const chin = L("chin");
  const mouth = L("mouth");
  const nose = L("nose_tip");
  const eyeL = L("left_eye");
  const corner: V3 = [mouth[0] + 0.022, mouth[1], mouth[2] - 0.006];
  const jawCorner: V3 = [chin[0] + 0.05, chin[1] + 0.035, chin[2] - 0.07];
  const brow: V3 = [eyeL[0] + 0.002, eyeL[1] + 0.013, eyeL[2] + 0.006];
  const root: V3 = [0, eyeL[1] - 0.004, eyeL[2] + 0.02];
  const cheekbone: V3 = [eyeL[0] + 0.012, eyeL[1] - 0.018, eyeL[2] - 0.008];
  const temple: V3 = [eyeL[0] + 0.025, eyeL[1] + 0.012, eyeL[2] - 0.035];
  const jowl: V3 = [chin[0] + 0.038, chin[1] + 0.012, chin[2] - 0.028];
  const leg = dist(L("left_hip"), L("left_ankle"));
  const arm = dist(L("left_shoulder"), L("left_wrist"));
  const shoulders = dist(L("left_shoulder"), L("right_shoulder"));
  const hips = dist(L("left_hip"), L("right_hip"));
  const morph = (name: string, body: FixedStatement[]): FixedStatement[] => [
    { morph: "begin", name },
    ...body,
    { morph: "end" },
  ];
  return [
    // body
    ...morph("build_heavy", [
      {
        sculpt: "inflate",
        where: { region: "torso" },
        radius: 0.08,
        amount: 0.015,
      },
      {
        sculpt: "inflate",
        where: { region: "left_upper_arm" },
        radius: 0.03,
        amount: 0.0035,
      },
      {
        sculpt: "inflate",
        where: { region: "left_forearm" },
        radius: 0.02,
        amount: 0.009,
      },
      {
        sculpt: "inflate",
        where: { region: "left_thigh" },
        radius: 0.04,
        amount: 0.012,
      },
      {
        sculpt: "inflate",
        where: { region: "left_shin" },
        radius: 0.03,
        amount: 0.012,
      },
      {
        sculpt: "inflate",
        where: { region: "neck" },
        radius: 0.02,
        amount: 0.006,
      },
      {
        sculpt: "inflate",
        where: { region: "jaw" },
        radius: 0.02,
        amount: 0.007,
      },
      {
        sculpt: "inflate",
        where: { region: "belly" },
        radius: 0.06,
        amount: 0.025,
      },
    ]),
    ...morph("build_lean", [
      {
        sculpt: "inflate",
        where: { region: "torso" },
        radius: 0.05,
        amount: -0.016,
      },
      {
        sculpt: "inflate",
        where: { region: "left_upper_arm" },
        radius: 0.03,
        amount: -0.006,
      },
      {
        sculpt: "inflate",
        where: { region: "left_thigh" },
        radius: 0.04,
        amount: -0.011,
      },
    ]),
    ...morph("legs_long", [
      {
        handle: "length",
        from: "left_hip",
        to: "left_ankle",
        metres: leg + 0.09,
        within: "left_leg",
      },
    ]),
    ...morph("arms_long", [
      {
        handle: "length",
        from: "left_shoulder",
        to: "left_wrist",
        metres: arm + 0.06,
        within: "left_arm",
      },
    ]),
    ...morph("shoulders_wide", [
      {
        handle: "width",
        from: "left_shoulder",
        to: "right_shoulder",
        metres: shoulders + 0.09,
        radius: 0.14,
      },
    ]),
    ...morph("hips_wide", [
      {
        handle: "width",
        from: "left_hip",
        to: "right_hip",
        metres: hips + 0.08,
        radius: 0.12,
      },
    ]),
    ...morph("chest_full", [
      {
        sculpt: "inflate",
        where: { region: "chest" },
        radius: 0.05,
        amount: 0.015,
      },
      {
        sculpt: "inflate",
        where: { region: "left_breast" },
        radius: 0.03,
        amount: 0.016,
      },
    ]),
    // face shapes
    ...morph("nose_long", [
      {
        sculpt: "move",
        where: { landmark: "nose_tip" },
        radius: 0.022,
        by: [0, -0.005, 0.009],
      },
    ]),
    ...morph("nose_wide", [
      {
        sculpt: "move",
        where: { point: [nose[0] + 0.012, nose[1] + 0.002, nose[2] - 0.012] },
        radius: 0.012,
        by: [0.007, 0, 0],
      },
    ]),
    ...morph("jaw_wide", [
      {
        sculpt: "move",
        where: { point: jawCorner },
        radius: 0.035,
        by: [0.012, -0.003, 0],
      },
    ]),
    ...morph("chin_forward", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.028,
        by: [0, -0.004, 0.011],
      },
    ]),
    ...morph("cheeks_full", [
      {
        sculpt: "inflate",
        where: { region: "left_cheek" },
        radius: 0.015,
        amount: 0.007,
      },
    ]),
    // expressions
    ...morph("blink_left", [
      // the upper lid comes down to the lower lid (the lower lid rises a little)
      {
        sculpt: "move",
        where: { point: [eyeL[0], eyeL[1] + 0.004, eyeL[2]] },
        radius: 0.012,
        by: [0, -0.0065, 0.001],
        symmetric: false,
      },
      {
        sculpt: "move",
        where: { point: [eyeL[0], eyeL[1] - 0.004, eyeL[2]] },
        radius: 0.007,
        by: [0, 0.001, 0],
        symmetric: false,
      },
    ]),
    { morph: "mirror", from: "blink_left" },
    ...morph("brow_down", [
      {
        sculpt: "move",
        where: { region: "left_brow" },
        radius: 0.014,
        by: [0, -0.006, 0.0015],
      },
    ]),
    ...morph("frown", [
      {
        sculpt: "move",
        where: { point: corner },
        radius: 0.013,
        by: [0.001, -0.006, -0.001],
      },
      // the inner brows down and together
      {
        sculpt: "move",
        where: { point: [eyeL[0] - 0.012, eyeL[1] + 0.014, eyeL[2] + 0.004] },
        radius: 0.012,
        by: [-0.002, -0.004, 0.001],
      },
    ]),
    ...morph("lips_press", [
      {
        sculpt: "move",
        where: { region: "lips" },
        radius: 0.006,
        by: [0, 0, -0.003],
      },
      { sculpt: "flatten", where: { region: "lips" }, radius: 0.004 },
    ]),
    ...morph("squint_left", [
      {
        sculpt: "move",
        where: { region: "left_cheek" },
        radius: 0.012,
        by: [0, 0.005, 0.0015],
        symmetric: false,
      },
      {
        sculpt: "move",
        where: { region: "left_brow" },
        radius: 0.01,
        by: [0, -0.003, 0],
        symmetric: false,
      },
    ]),
    { morph: "mirror", from: "squint_left" },
    ...morph("viseme_oo", [
      {
        sculpt: "pinch",
        where: { landmark: "mouth" },
        radius: 0.022,
        amount: 0.5,
      },
      {
        sculpt: "move",
        where: { region: "lips" },
        radius: 0.008,
        by: [0, 0, 0.006],
      },
    ]),
    ...morph("viseme_ee", [
      {
        sculpt: "move",
        where: { point: corner },
        radius: 0.014,
        by: [0.007, 0.001, -0.003],
      },
    ]),
    // the smile's cheeks: the cheeks rise and round out under the eyes (add it to the smile)
    ...morph("cheeks_raise", [
      {
        sculpt: "move",
        where: { point: [eyeL[0] + 0.006, eyeL[1] - 0.025, eyeL[2] + 0.004] },
        radius: 0.02,
        by: [0.001, 0.008, 0.003],
      },
    ]),
    // face identity (P7.10): each shape and, where a face can go both ways, its opposite
    ...morph("brow_heavy", [
      {
        sculpt: "move",
        where: { point: brow },
        radius: 0.02,
        by: [0, -0.0015, 0.0055],
      },
    ]),
    ...morph("brow_light", [
      {
        sculpt: "move",
        where: { point: brow },
        radius: 0.02,
        by: [0, 0.0006, -0.0028],
      },
    ]),
    ...morph("jaw_square", [
      {
        sculpt: "move",
        where: { point: jawCorner },
        radius: 0.03,
        by: [0.009, -0.005, 0],
      },
    ]),
    ...morph("jaw_narrow", [
      {
        sculpt: "move",
        where: { point: jawCorner },
        // 5 cm: the whole jaw side up to the ear narrows, not only the angle (on the dense head the
        // widest point sits 13 to 17 mm above the angle)
        radius: 0.05,
        by: [-0.007, 0.002, 0.001],
      },
    ]),
    ...morph("chin_long", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.032,
        by: [0, -0.01, 0.002],
      },
    ]),
    ...morph("chin_short", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        // P7.10: as far as chin_long reaches the other way at its usual weights (the head
        // template reads it on its chin corners)
        radius: 0.03,
        by: [0, 0.0065, -0.0015],
      },
    ]),
    ...morph("chin_back", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.03,
        by: [0, 0.001, -0.007],
      },
    ]),
    ...morph("nose_short", [
      {
        sculpt: "move",
        where: { landmark: "nose_tip" },
        radius: 0.02,
        by: [0, 0.003, -0.005],
      },
    ]),
    ...morph("nose_narrow", [
      {
        sculpt: "move",
        // P7.10: on the wing (the head template's wing corners sit there), wider
        where: { point: [nose[0] + 0.013, nose[1] - 0.004, nose[2] - 0.013] },
        radius: 0.015,
        by: [-0.0035, 0, 0],
      },
    ]),
    ...morph("nose_bridge_high", [
      {
        sculpt: "move",
        where: { point: root },
        // P7.10: wide enough to reach the head template's bridge corners
        radius: 0.022,
        by: [0, 0, 0.006],
      },
    ]),
    ...morph("cheekbones_high", [
      {
        sculpt: "move",
        where: { point: cheekbone },
        radius: 0.018,
        by: [0.0045, 0.003, 0.0045],
      },
    ]),
    ...morph("lips_full", [
      {
        sculpt: "inflate",
        where: { region: "lips" },
        radius: 0.006,
        amount: 0.0025,
      },
    ]),
    ...morph("lips_thin", [
      {
        sculpt: "inflate",
        where: { region: "lips" },
        radius: 0.006,
        amount: -0.0018,
      },
    ]),
    ...morph("mouth_wide", [
      {
        sculpt: "move",
        where: { point: corner },
        radius: 0.01,
        by: [0.0035, 0, -0.001],
      },
    ]),
    ...morph("eyes_tilt", [
      {
        sculpt: "move",
        where: { point: [eyeL[0] + 0.014, eyeL[1], eyeL[2] - 0.005] },
        radius: 0.014,
        by: [0, 0.003, 0.0005],
      },
    ]),
    ...morph("eyes_apart", [
      {
        sculpt: "move",
        where: { region: "left_eye" },
        radius: 0.012,
        by: [0.0028, 0, 0],
      },
    ]),
    ...morph("eyes_close_set", [
      {
        sculpt: "move",
        where: { region: "left_eye" },
        radius: 0.012,
        by: [-0.0032, 0, 0],
      },
    ]),
    ...morph("face_long", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.07,
        by: [0, -0.012, 0],
      },
    ]),
    ...morph("face_short", [
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.065,
        by: [0, 0.0055, 0],
      },
    ]),
    ...morph("ears_big", [
      {
        sculpt: "move",
        where: { landmark: "left_ear_top" },
        radius: 0.022,
        by: [0.002, 0.004, -0.001],
      },
    ]),
    ...morph("neck_thick", [
      {
        sculpt: "inflate",
        where: { region: "neck" },
        radius: 0.03,
        amount: 0.006,
      },
    ]),
    // age: temples hollow, the jowls and the cheeks under the eyes sag
    ...morph("age", [
      {
        sculpt: "inflate",
        where: { point: temple },
        radius: 0.015,
        amount: -0.0022,
      },
      {
        sculpt: "move",
        where: { point: jowl },
        radius: 0.028,
        by: [0.0012, -0.0045, 0],
      },
      {
        sculpt: "move",
        where: { point: [eyeL[0] + 0.004, eyeL[1] - 0.02, eyeL[2]] },
        radius: 0.014,
        by: [0, -0.002, 0],
      },
    ]),
  ];
}

/**
 * The sex differences baked into each base (P7.10): the male's heavier brow ridge, square jaw
 * angle, longer chin and thicker neck; the female's narrower jaw, lighter brow and higher
 * cheekbones. Applied once to the base positions by the bake (handover P7.10).
 */
export function sexShapeStatements(
  f: FixedMesh,
  sex: "female" | "male",
): FixedStatement[] {
  const L = (n: string) => landmarkAt(f, n) as V3;
  const chin = L("chin");
  const eyeL = L("left_eye");
  const jawCorner: V3 = [chin[0] + 0.05, chin[1] + 0.035, chin[2] - 0.07];
  const cheekbone: V3 = [eyeL[0] + 0.012, eyeL[1] - 0.018, eyeL[2] - 0.008];
  // both: the eye opening domed forward like the eyeball under the lids (the remeshed head keeps the
  // source's flat fill in the lid ring, which reads as an empty socket)
  const eyeball: FixedStatement = {
    sculpt: "move",
    where: { landmark: "left_eye" },
    radius: 0.013,
    by: [0, 0, 0.006],
  };
  if (sex === "male")
    return [
      eyeball,
      {
        sculpt: "move",
        // a wide falloff: a narrow one steps at the brow's border on the dense head
        where: { region: "left_brow" },
        radius: 0.025,
        by: [0, -0.001, 0.002],
      },
      {
        sculpt: "move",
        where: { point: jawCorner },
        radius: 0.03,
        by: [0.005, -0.004, 0],
      },
      {
        sculpt: "move",
        where: { landmark: "chin" },
        radius: 0.035,
        // 3 mm: at 3.5 mm and more the hair builder could not reduce a high tail on this base to its
        // budget (a hair fragility, handover P7.10)
        by: [0, -0.003, 0.001],
      },
      {
        sculpt: "inflate",
        where: { region: "neck" },
        radius: 0.03,
        amount: 0.004,
      },
    ];
  return [
    eyeball,
    {
      sculpt: "move",
      where: { point: jawCorner },
      radius: 0.03,
      by: [-0.003, 0.001, 0],
    },
    {
      sculpt: "move",
      where: { region: "left_brow" },
      radius: 0.02,
      by: [0, 0.0005, -0.0015],
    },
    {
      sculpt: "move",
      where: { point: cheekbone },
      radius: 0.016,
      by: [0.0015, 0.001, 0.0015],
    },
  ];
}

/** The face morphs of a person's identity (P7.10), each 0 to 1; pairs are opposite ways. */
export const FACE_MORPHS = [
  "brow_heavy",
  "brow_light",
  "jaw_square",
  "jaw_narrow",
  "jaw_wide",
  "chin_long",
  "chin_short",
  "chin_forward",
  "chin_back",
  "nose_long",
  "nose_short",
  "nose_wide",
  "nose_narrow",
  "nose_bridge_high",
  "cheekbones_high",
  "cheeks_full",
  "lips_full",
  "lips_thin",
  "mouth_wide",
  "eyes_tilt",
  "eyes_apart",
  "eyes_close_set",
  "face_long",
  "face_short",
  "ears_big",
  "neck_thick",
  "age",
] as const;

/** A generated person: morph weights, skin paint and what was drawn. */
export interface Person {
  sex: "female" | "male";
  seed: number;
  /** Age in years, 18 to 75. */
  age: number;
  weights: Record<string, number>;
  /** Paint for `paintSkin` (tone, eyes, brows, lips, age lines). */
  skin: {
    tone: number;
    iris: string;
    eyeSize: number;
    brows: {
      colour: string;
      shape: "straight" | "soft" | "arched";
      thickness: number;
      angle: number;
      length: number;
    };
    lipFullness: number;
    seed: number;
    layers: { kind: "wrinkles" | "freckles" | "stubble"; amount: number }[];
  };
  lines: string[];
}

/** mulberry32: a small seeded generator, the same on every runtime. */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A believable different person from a seed: face morphs drawn as signed amounts (each pair one
 * way or the other), leaning by sex (men heavier brow, squarer jaw, longer face, thicker neck;
 * women the other way, fuller lips, higher cheekbones), a build, an age (sag and hollow temples,
 * wrinkles, greying brows), a skin tone from very light to very dark with eyes and brows to match.
 * Same seed, same person.
 */
export function generatePerson(
  sex: "female" | "male",
  seed: number,
  opts: { age?: number; tone?: number } = {},
): Person {
  const r = rng(seed * 2654435761 + (sex === "male" ? 17 : 5));
  // a bell between -1 and 1
  const bell = () => (r() + r() + r()) / 1.5 - 1;
  const m = sex === "male" ? 1 : -1;
  const w: Record<string, number> = {};
  // P7.10: the head template reads the face morphs on its corners only: a wider spread keeps two
  // seeds apart by a few millimetres in their largest face measure
  const pair = (pos: string, neg: string, lean = 0, spread = 1.15) => {
    const v = Math.max(-1, Math.min(1, bell() * spread + lean));
    if (v > 0.05) w[pos] = +v.toFixed(2);
    else if (v < -0.05) w[neg] = +(-v).toFixed(2);
  };
  const one = (name: string, lean = 0, spread = 0.6) => {
    const v = Math.max(0, Math.min(1, bell() * spread + lean));
    if (v > 0.05) w[name] = +v.toFixed(2);
  };
  pair("brow_heavy", "brow_light", 0.35 * m);
  pair("jaw_square", "jaw_narrow", 0.35 * m);
  one("jaw_wide", 0.2 * m + 0.1);
  pair("chin_long", "chin_short", 0.15 * m);
  pair("chin_forward", "chin_back", 0.05);
  pair("nose_long", "nose_short", 0.1 * m);
  pair("nose_wide", "nose_narrow", 0);
  one("nose_bridge_high", 0.15);
  one("cheekbones_high", -0.15 * m + 0.2);
  one("cheeks_full", 0.1);
  pair("lips_full", "lips_thin", -0.3 * m);
  one("mouth_wide", 0.1);
  one("eyes_tilt", -0.1 * m + 0.15);
  pair("eyes_apart", "eyes_close_set", 0);
  pair("face_long", "face_short", 0.3 * m);
  one("ears_big", 0.1);
  one("neck_thick", 0.4 * m + 0.05, 0.4);
  pair("build_heavy", "build_lean", 0, 0.7);
  one("legs_long", 0.2, 0.4);
  const age = opts.age ?? Math.round(18 + 57 * Math.pow(r(), 1.3));
  const aged = Math.max(0, Math.min(1, (age - 32) / 38));
  if (aged > 0.05) w.age = +aged.toFixed(2);
  const tone = opts.tone ?? +r().toFixed(2);
  // eyes and brows: darker on darker skin, light eyes mostly on light skin
  const irises =
    tone < 0.35
      ? ["#4a6f8f", "#5b7a4a", "#6b5233", "#7a8a96", "#3e2a1c"]
      : tone < 0.65
        ? ["#5b3b22", "#3e2a1c", "#6b5233", "#5b7a4a"]
        : ["#2e1d12", "#3e2a1c", "#4a2f1c"];
  const iris = irises[Math.floor(r() * irises.length)];
  const browDark = tone > 0.5 || r() < 0.6;
  let brow = browDark
    ? ["#1e140e", "#2a1c14", "#33241a"][Math.floor(r() * 3)]
    : ["#6b4a2e", "#8a6640", "#4a3322"][Math.floor(r() * 3)];
  if (aged > 0.6 && r() < 0.6) brow = "#8e8984";
  const shapes = ["straight", "soft", "arched"] as const;
  const shape = shapes[Math.floor(r() * 3)];
  const layers: Person["skin"]["layers"] = [];
  if (aged > 0.15)
    layers.push({
      kind: "wrinkles",
      amount: +Math.min(1, aged * 1.1).toFixed(2),
    });
  if (tone < 0.3 && r() < 0.3)
    layers.push({ kind: "freckles", amount: +(0.3 + 0.5 * r()).toFixed(2) });
  if (sex === "male" && r() < 0.35)
    layers.push({ kind: "stubble", amount: +(0.3 + 0.5 * r()).toFixed(2) });
  const skin: Person["skin"] = {
    tone,
    iris,
    eyeSize: +(0.95 + 0.2 * r() - 0.05 * m).toFixed(2),
    brows: {
      colour: brow,
      shape,
      thickness: +((sex === "male" ? 1.9 : 1.6) * (0.85 + 0.35 * r())).toFixed(
        2,
      ),
      angle: +(-2 + 7 * r()).toFixed(1),
      length: +(0.9 + 0.2 * r()).toFixed(2),
    },
    lipFullness: +Math.max(
      0.6,
      Math.min(1.4, 1 + 0.25 * bell() - 0.1 * m),
    ).toFixed(2),
    seed,
    layers,
  };
  const names = Object.entries(w)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return {
    sex,
    seed,
    age,
    weights: w,
    skin,
    lines: [
      `person ${sex} seed ${seed}: age ${age}, tone ${tone}, iris ${iris}, brows ${shape} ${brow}; morphs ${names || "none"}.`,
    ],
  };
}

/** The base with our morphs added (the base's own jaw_open, brow_up and smile are kept). */
export function withHumanMorphs(f: FixedMesh): HumanMorphs {
  const t0 = performance.now();
  const r = applyFixed(f, notStored(humanMorphStatements(f), f));
  const lines = r.fixed.morphs.map(
    (m) =>
      `${m.name}: ${m.vertices.length} vertices, largest ${(m.largest * 1000).toFixed(1)} mm`,
  );
  return { fixed: r.fixed, lines, ms: Math.round(performance.now() - t0) };
}

/**
 * The statements less the morphs the base already stores (P7.10: the face morphs carried onto the
 * head template and the eye rig are stored on the base; their statements here would re-sculpt them).
 */
function notStored(st: FixedStatement[], f: FixedMesh): FixedStatement[] {
  const have = new Set(f.morphs.map((m) => m.name));
  if (!have.size) return st;
  const side = (n: string) =>
    n.includes("left")
      ? n.replace("left", "right")
      : n.replace("right", "left");
  const out: FixedStatement[] = [];
  let skip = false;
  for (const s of st) {
    const m = s as { morph?: string; name?: string; from?: string };
    if (m.morph === "begin") skip = have.has(m.name ?? "");
    else if (m.morph === "end") {
      if (skip) {
        skip = false;
        continue;
      }
    } else if (m.morph === "mirror" && have.has(m.name ?? side(m.from ?? "")))
      continue;
    if (!skip) out.push(s);
  }
  return out;
}

/** Two stated people per base: morph weights. */
export const PEOPLE: Record<
  "female" | "male",
  Record<string, Record<string, number>>
> = {
  female: {
    runner: {
      build_lean: 1,
      legs_long: 0.9,
      arms_long: 0.5,
      nose_long: 0.6,
      chin_forward: 0.5,
    },
    stocky: {
      build_heavy: 1,
      hips_wide: 1,
      chest_full: 0.9,
      jaw_wide: 0.8,
      nose_wide: 0.8,
      cheeks_full: 1,
    },
  },
  male: {
    heavy: {
      build_heavy: 1,
      shoulders_wide: 1,
      hips_wide: 0.5,
      jaw_wide: 1,
      nose_wide: 0.8,
      brow_down: 0.3,
      chest_full: 0.8,
    },
    lanky: {
      build_lean: 1,
      legs_long: 1,
      arms_long: 0.9,
      nose_long: 0.9,
      chin_forward: 0.7,
    },
  },
};
/** A person's positions: the base posed at the weights. */
export function personPositions(
  f: FixedMesh,
  weights: Record<string, number>,
): Float64Array {
  return posed(f, weights) as Float64Array;
}
