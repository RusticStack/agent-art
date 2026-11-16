// Region and landmark names of the two base bodies. Leaf regions split the body surface (every
// vertex is in exactly one leaf); group regions are unions of leaves. Left is +X (the body faces
// +Z). Names with left or right come in pairs.
//
// The leaves are made from the source body's skin weights (the strongest bone of each vertex)
// and, on the face, from boxes in the statement frame (`statement.ts`). The bone names below are
// the open human-maker skeleton's (hm08, CC0); `.L` is the body's left.

export const FINGERS = ["thumb", "index", "middle", "ring", "little"] as const;
export const TOES = ["toe_1", "toe_2", "toe_3", "toe_4", "toe_5"] as const;

const sides = (names: string[]) =>
  names.flatMap((n) => [`left_${n}`, `right_${n}`]);

/** Leaf regions on the head (face boxes), the trunk and each limb segment. */
export const LEAF_REGIONS: readonly string[] = [
  "scalp",
  "forehead",
  "nose",
  "lips",
  "chin",
  "jaw",
  "neck",
  "chest",
  "upper_back",
  "belly",
  "lower_back",
  "pelvis",
  ...sides([
    "brow",
    "eye",
    "ear",
    "cheek",
    "breast",
    "shoulder",
    "upper_arm",
    "forearm",
    "palm",
    "hand_back",
    ...FINGERS.flatMap((f) => [1, 2, 3].map((k) => `${f}_${k}`)),
    "hip",
    "buttock",
    "thigh",
    "shin",
    "foot",
    ...TOES,
  ]),
];

/** Group regions: name -> leaves (left and right are generated). */
export function groupRegions(): Record<string, string[]> {
  const g: Record<string, string[]> = {
    face: [
      "forehead",
      "nose",
      "lips",
      "chin",
      ...sides(["brow", "eye", "cheek"]),
    ],
    head: [
      "scalp",
      "forehead",
      "nose",
      "lips",
      "chin",
      "jaw",
      ...sides(["brow", "eye", "ear", "cheek"]),
    ],
    torso: [
      "chest",
      "upper_back",
      "belly",
      "lower_back",
      "pelvis",
      ...sides(["breast", "hip", "buttock"]),
    ],
  };
  for (const s of ["left", "right"]) {
    const fingers = FINGERS.flatMap((f) =>
      [1, 2, 3].map((k) => `${s}_${f}_${k}`),
    );
    for (const f of FINGERS)
      g[`${s}_${f}`] = [1, 2, 3].map((k) => `${s}_${f}_${k}`);
    g[`${s}_hand`] = [`${s}_palm`, `${s}_hand_back`, ...fingers];
    g[`${s}_arm`] = [
      `${s}_shoulder`,
      `${s}_upper_arm`,
      `${s}_forearm`,
      ...g[`${s}_hand`],
    ];
    g[`${s}_toes`] = TOES.map((t) => `${s}_${t}`);
    g[`${s}_whole_foot`] = [`${s}_foot`, ...g[`${s}_toes`]];
    g[`${s}_leg`] = [`${s}_thigh`, `${s}_shin`, ...g[`${s}_whole_foot`]];
  }
  return g;
}

/**
 * Leaf region of a source bone for the body below the head (the head is split by face boxes).
 * `front` is true when the vertex faces forward (for trunk splits), `palmSide` when it faces the
 * palm side of its hand.
 */
export function leafOfBone(
  bone: string,
  front: boolean,
  palmSide: boolean,
): string | null {
  const side = bone.endsWith(".L")
    ? "left"
    : bone.endsWith(".R")
      ? "right"
      : "";
  const b = bone.replace(/\.[LR]$/, "");
  let m = /^finger(\d)-(\d)$/.exec(b);
  if (m) return `${side}_${FINGERS[+m[1] - 1]}_${m[2]}`;
  m = /^toe(\d)-\d$/.exec(b);
  if (m) return `${side}_toe_${m[1]}`;
  if (b === "wrist" || b.startsWith("metacarpal"))
    return `${side}_${palmSide ? "palm" : "hand_back"}`;
  if (b === "lowerarm01" || b === "lowerarm02") return `${side}_forearm`;
  if (b === "upperarm01" || b === "upperarm02") return `${side}_upper_arm`;
  if (b === "shoulder01" || b === "clavicle") return `${side}_shoulder`;
  if (b === "breast") return `${side}_breast`;
  if (b === "upperleg01") return front ? `${side}_thigh` : `${side}_buttock`;
  if (b === "upperleg02") return `${side}_thigh`;
  if (b === "lowerleg01" || b === "lowerleg02") return `${side}_shin`;
  if (b === "foot") return `${side}_foot`;
  if (b === "pelvis") return `${side}_hip`;
  if (/^neck0\d$/.test(b)) return "neck";
  if (b === "spine01" || b === "spine02") return front ? "chest" : "upper_back";
  if (b === "spine03" || b === "spine04") return front ? "belly" : "lower_back";
  if (b === "spine05" || b === "root") return "pelvis";
  return null; // head and face bones: face boxes decide
}

/** Landmark names (left and right pairs listed once with their left name). */
export const LANDMARKS: readonly string[] = [
  "crown",
  "chin",
  "nose_tip",
  "mouth",
  "navel",
  "neck_front",
  ...sides([
    "eye",
    "ear_top",
    "nipple",
    "shoulder",
    "elbow",
    "wrist",
    "hip",
    "knee",
    "ankle",
    "heel",
    ...FINGERS.map((f) => `knuckle_${f}`),
    ...FINGERS.map((f) => `tip_${f}`),
    ...TOES.map((t) => `${t}_tip`),
  ]),
];
