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
  ];
}

/** The base with our morphs added (the base's own jaw_open, brow_up and smile are kept). */
export function withHumanMorphs(f: FixedMesh): HumanMorphs {
  const t0 = performance.now();
  const r = applyFixed(f, humanMorphStatements(f));
  const lines = r.fixed.morphs.map(
    (m) =>
      `${m.name}: ${m.vertices.length} vertices, largest ${(m.largest * 1000).toFixed(1)} mm`,
  );
  return { fixed: r.fixed, lines, ms: Math.round(performance.now() - t0) };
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
