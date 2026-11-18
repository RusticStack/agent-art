// The facet statement of the base bodies: what the one shared faceted topology is made from.
// It is data, read once by the base build (handover P7.1) and kept here so the topology can be
// remade and argued: facet sizes by region, the face's crease lines and stated feature planes,
// and the section rings (loops at the joints, rings on every finger segment).
//
// Frame: points are in metres in the statement frame, the source's default adult female
// (age 25, average build, average height 1.59 m) standing on y = 0, facing +Z, left at +X.
// `front(x, y)` is the surface point seen at x, y from the front (largest z), `side(y, z)` the
// one seen from the left (largest x). Lines and facets on the left are mirrored to the right.

export type Pt = { front: [number, number] } | { side: [number, number] };

export const HEIGHTS = { female: 1.66, male: 1.78 } as const;

/** Facet size (seed spacing) per leaf region in metres; left and right share the value. */
export const SIZES: Record<string, number> = {
  scalp: 0.038,
  forehead: 0.03,
  brow: 0.02,
  eye: 0.01,
  nose: 0.01,
  lips: 0.009,
  chin: 0.02,
  cheek: 0.026,
  jaw: 0.03,
  ear: 0.016,
  neck: 0.03,
  chest: 0.05,
  upper_back: 0.06,
  belly: 0.05,
  lower_back: 0.06,
  pelvis: 0.045,
  breast: 0.035,
  shoulder: 0.04,
  upper_arm: 0.045,
  forearm: 0.04,
  palm: 0.018,
  hand_back: 0.02,
  hip: 0.05,
  buttock: 0.05,
  thigh: 0.055,
  shin: 0.045,
  foot: 0.04,
  toe: 0.01,
  finger: 0.012,
};

/** Size for a leaf name (side and segment numbers stripped). */
export function sizeOf(leaf: string): number {
  const b = leaf.replace(/^(left|right)_/, "");
  if (/^toe_\d$/.test(b)) return SIZES.toe;
  if (/^(thumb|index|middle|ring|little)_\d$/.test(b)) return SIZES.finger;
  const s = SIZES[b];
  if (s === undefined) throw new Error(`no facet size for region ${leaf}`);
  return s;
}

/** Face boxes (statement frame), first match wins; `side` boxes are given for the left (+X). */
export const FACE_BOXES: {
  leaf: string;
  side: boolean;
  min: [number, number, number];
  max: [number, number, number];
}[] = [
  {
    leaf: "ear",
    side: true,
    min: [0.062, 1.425, -0.012],
    max: [0.095, 1.515, 0.075],
  },
  {
    leaf: "nose",
    side: false,
    min: [-0.02, 1.437, 0.115],
    max: [0.02, 1.49, 0.2],
  },
  {
    leaf: "lips",
    side: false,
    min: [-0.03, 1.405, 0.11],
    max: [0.03, 1.437, 0.2],
  },
  {
    leaf: "eye",
    side: true,
    min: [0.012, 1.47, 0.085],
    max: [0.058, 1.5, 0.2],
  },
  {
    leaf: "brow",
    side: true,
    min: [0.006, 1.5, 0.07],
    max: [0.065, 1.515, 0.2],
  },
  {
    leaf: "forehead",
    side: false,
    min: [-0.09, 1.515, 0.06],
    max: [0.09, 1.6, 0.2],
  },
  {
    leaf: "chin",
    side: false,
    min: [-0.03, 1.37, 0.09],
    max: [0.03, 1.405, 0.2],
  },
  {
    leaf: "cheek",
    side: true,
    min: [0.0, 1.37, 0.07],
    max: [0.095, 1.515, 0.2],
  },
];

/**
 * A point of a stated patch, on the left (x >= 0; mirrored to the right, x = 0 is on the midline):
 * `front` the surface seen at (x, y) from the front, `near` the surface point closest to (x, y, z),
 * `between` the point at share t from one named point to another (both on the same side). A
 * `between` point is not on the dense surface: the lid line is the chord between the lids, so it
 * does not sink into the closed lid seam.
 */
export type PatchPt =
  | { front: [number, number] }
  | { back: [number, number] }
  | { near: [number, number, number] }
  | { between: [string | PatchPt, string | PatchPt, number] };

/**
 * A stated patch: the dense surface inside `outline` is replaced by planes between named points.
 * `outline` runs on the left from the top midline point to the bottom one (both ends on x = 0);
 * `midline` lists the inner midline points from top to bottom. The triangles are the constrained
 * Delaunay triangulation of the left half, seen from `centre` (azimuth and elevation, so the
 * nose's underside and the lid planes open up), with `edges` kept as stated edges; the right half
 * is the mirror. Every patch corner is kept and every patch edge is a crease through faceting.
 */
export interface Patch {
  centre: [number, number, number];
  /** Which way the patch faces (default front); a back patch is seen from behind. */
  facing?: "front" | "back";
  /**
   * How the patch is laid flat for its triangulation: azimuth and elevation from the centre
   * (default), or a cylinder round the vertical axis through it (arc length and height) for tall
   * patches such as the torso.
   */
  projection?: "sphere" | "cylinder";
  points: Record<string, PatchPt>;
  outline: string[];
  midline: string[];
  edges: [string, string][];
  /**
   * Midline points split into a mirror pair at x = +-`splitHalf` metres, joined across the plane by
   * a row of mirror-symmetric planes (trapezoids and end triangles, normal x = 0). Where the
   * source has no ridge on the midline (forehead, sternum), a single midline edge would be a crease
   * with a tone step between the halves; the row removes it. Only `front`, `back` and `near` points.
   */
  split?: string[];
  splitHalf?: number;
}

/**
 * The face from the brow to the chin and between the cheeks (statement frame, metres): brow
 * ridge, socket, upper lid, lid line, lower lid and under-eye rows round each eye; nose bridge,
 * two side planes, tip, wings and the underside with the nostrils; upper lip two planes a side
 * with the centre notch, the mouth line, the lower lip, the fold under it and the chin.
 */
export const FACE: Patch = {
  centre: [0, 1.46, 0.03],
  points: {
    // midline, top to bottom
    fore_m: { front: [0, 1.572] },
    fh_m: { front: [0, 1.543] },
    fl_m: { front: [0, 1.518] },
    glab_m: { front: [0, 1.5005] },
    root_m: { front: [0, 1.4855] },
    dors_m: { front: [0, 1.469] },
    tip_m: { front: [0, 1.4525] },
    colu_m: { near: [0, 1.4465, 0.147] },
    sub_m: { front: [0, 1.4405] },
    bow_m: { front: [0, 1.4325] },
    mouth_m: {
      between: [{ front: [0, 1.4285] }, { front: [0, 1.4225] }, 0.5],
    },
    lr_m: { front: [0, 1.4192] },
    lob_m: { front: [0, 1.4145] },
    fold_m: { front: [0, 1.4105] },
    chin_m: { front: [0, 1.4] },
    chinlow_m: { front: [0, 1.389] },
    // outline, top to bottom: the forehead up to the hairline, so its midline is stated too
    fo1: { front: [0.027, 1.569] },
    fo2: { front: [0.05, 1.553] },
    fo3: { front: [0.06, 1.525] },
    // the forehead's planes
    fh1: { front: [0.03, 1.542] },
    fore1: { front: [0.022, 1.515] },
    fore2: { front: [0.04, 1.513] },
    temple: { front: [0.057, 1.4955] },
    ck_out: { front: [0.058, 1.476] },
    ck_low: { front: [0.055, 1.452] },
    jaw_hi: { front: [0.051, 1.43] },
    jaw1: { front: [0.046, 1.41] },
    chin_s: { front: [0.024, 1.394] },
    // under the jaw and the chin, to where the neck begins
    uj: { near: [0.045, 1.398, 0.075] },
    uc_s: { near: [0.024, 1.386, 0.092] },
    uc_m: { near: [0, 1.385, 0.095] },
    // brow ridge and the socket's top
    br_in: { front: [0.012, 1.501] },
    br_mid: { front: [0.03, 1.5045] },
    br_out: { front: [0.046, 1.503] },
    // socket: chords from the lids to the brow, so the socket is a shallow plane, not the fold
    cr_in: { between: ["e_in", "br_in", 0.5] },
    cr_mid: { between: ["ul", "br_mid", 0.45] },
    cr_out: { between: ["e_out", "br_out", 0.45] },
    // lids: corners, the upper lid's apex, the lid line (chords across the closed lids), the
    // lower lid's edge under the eye
    e_in: { front: [0.0135, 1.4855] },
    e_out: { front: [0.0495, 1.4885] },
    ul: { front: [0.0305, 1.4915] },
    ld1: {
      between: [{ front: [0.024, 1.4905] }, { front: [0.024, 1.481] }, 0.5],
    },
    ld2: {
      between: [{ front: [0.04, 1.4905] }, { front: [0.04, 1.4825] }, 0.5],
    },
    ue1: { front: [0.024, 1.4765] },
    ue2: { front: [0.041, 1.478] },
    // where the nose's side plane meets the cheek
    nj: { front: [0.0145, 1.4715] },
    // nose: side of the bridge, side plane, tip side, wing, underside
    ns_top: { front: [0.007, 1.481] },
    ns_mid: { front: [0.0095, 1.466] },
    tip_s: { front: [0.0065, 1.4515] },
    wing_t: { front: [0.0125, 1.4545] },
    ac: { front: [0.0185, 1.4555] },
    wing_o: { front: [0.0178, 1.4475] },
    wing_b: { near: [0.0125, 1.4435, 0.133] },
    nostril: { near: [0.006, 1.4455, 0.14] },
    // cheek: cheekbone, nasolabial fold, beside the mouth and the chin
    cb1: { front: [0.03, 1.462] },
    cb2: { front: [0.046, 1.463] },
    // under the cheekbone: the plane that turns from the cheek toward the mouth (a shadow plane)
    ucb: { front: [0.033, 1.447] },
    nl1: { front: [0.0205, 1.441] },
    nl2: { front: [0.027, 1.4285] },
    ck_m: { front: [0.037, 1.418] },
    // lips
    pk: { front: [0.0055, 1.4335] },
    ub: { front: [0.0135, 1.431] },
    corner: { front: [0.0225, 1.427] },
    ml: {
      between: [{ front: [0.0155, 1.4285] }, { front: [0.0155, 1.4235] }, 0.5],
    },
    // the upper lip's ridge (its front plane above, the plane turning in to the mouth line below)
    ur1: { front: [0.0055, 1.4302] },
    ur2: { front: [0.012, 1.4289] },
    // the lower lip's ridge (its top plane catches the light, the plane under it turns down)
    lr1: { front: [0.0085, 1.4192] },
    lr2: { front: [0.014, 1.422] },
    // beside the mouth corner, below it
    mc_o: { front: [0.0265, 1.4205] },
    lb: { front: [0.012, 1.4145] },
    fold_s: { front: [0.014, 1.4095] },
    chin_s2: { front: [0.013, 1.399] },
    jaw_m: { front: [0.033, 1.404] },
  },
  outline: [
    "fore_m",
    "fo1",
    "fo2",
    "fo3",
    "temple",
    "ck_out",
    "ck_low",
    "jaw_hi",
    "jaw1",
    "uj",
    "uc_s",
    "uc_m",
  ],
  midline: [
    "fh_m",
    "fl_m",
    "glab_m",
    "root_m",
    "dors_m",
    "tip_m",
    "colu_m",
    "sub_m",
    "bow_m",
    "mouth_m",
    "lr_m",
    "lob_m",
    "fold_m",
    "chin_m",
    "chinlow_m",
  ],
  edges: [
    ["br_in", "br_mid"],
    ["br_mid", "br_out"],
    ["cr_in", "cr_mid"],
    ["cr_mid", "cr_out"],
    ["e_in", "ld1"],
    ["ld1", "ld2"],
    ["ld2", "e_out"],
    ["e_in", "ue1"],
    ["ue1", "ue2"],
    ["ue2", "e_out"],
    ["e_in", "nj"],
    ["ns_top", "ns_mid"],
    ["ns_mid", "wing_t"],
    ["wing_t", "ac"],
    ["ac", "wing_o"],
    ["wing_o", "wing_b"],
    ["tip_s", "wing_t"],
    ["nj", "ac"],
    ["wing_o", "nl1"],
    ["nl1", "nl2"],
    ["bow_m", "pk"],
    ["pk", "ub"],
    ["ub", "corner"],
    ["mouth_m", "ml"],
    ["ml", "corner"],
    ["lb", "corner"],
    ["lob_m", "lb"],
    ["ur1", "ur2"],
    ["lr_m", "lr1"],
    ["lr1", "lr2"],
    ["cb1", "cb2"],
  ],
  // the forehead is one plate across the midline; the nose keeps its ridge
  split: ["fh_m", "fl_m"],
  splitHalf: 0.008,
};

/**
 * The front of the torso (statement frame, metres): the pit of the neck and the clavicles, the
 * pectoral or breast plate with a clean lower fold, the sternum, the rib cage's lower edge, the
 * abdomen block either side of the midline with the navel, the obliques, the iliac crest and the
 * groin down to the pubis. The flanks between the front and the back are faceted.
 */
export const TORSO_FRONT: Patch = {
  centre: [0, 1.06, -0.1],
  projection: "cylinder",
  points: {
    pit_m: { front: [0, 1.318] },
    st1_m: { front: [0, 1.27] },
    st2_m: { front: [0, 1.2] },
    st3_m: { front: [0, 1.15] },
    xiph_m: { front: [0, 1.11] },
    ab1_m: { front: [0, 1.05] },
    navel_m: { front: [0, 0.985] },
    ab2_m: { front: [0, 0.905] },
    ab3_m: { front: [0, 0.845] },
    pubis_m: { front: [0, 0.795] },
    // outline
    clav_in: { front: [0.04, 1.322] },
    clav_out: { front: [0.11, 1.31] },
    arm_f: { front: [0.125, 1.245] },
    side1: { front: [0.118, 1.16] },
    side2: { front: [0.112, 1.08] },
    waist: { front: [0.1, 1.0] },
    flank: { front: [0.108, 0.93] },
    iliac: { front: [0.112, 0.87] },
    groin_o: { front: [0.088, 0.83] },
    groin: { front: [0.055, 0.806] },
    // pectoral or breast
    pec_top: { front: [0.07, 1.258] },
    clav_mid: { front: [0.075, 1.3] },
    pec_mid: { front: [0.06, 1.21] },
    st_s1: { front: [0.022, 1.235] },
    ab_a: { front: [0.022, 1.08] },
    ab_b: { front: [0.022, 0.995] },
    ab_c: { front: [0.022, 0.925] },
    ab_d: { front: [0.022, 0.87] },
    ra_o1: { front: [0.075, 1.0] },
    ra_o2: { front: [0.078, 0.91] },
    pec_out: { front: [0.106, 1.2] },
    apex: { front: [0.095, 1.165] },
    pec_in: { front: [0.03, 1.165] },
    // a row between the apex and the fold, so the underside turns in two planes, not one dark band
    ub_in: { front: [0.05, 1.135] },
    ub_mid: { front: [0.09, 1.133] },
    uf_in: { front: [0.045, 1.115] },
    uf_mid: { front: [0.088, 1.103] },
    uf_out: { front: [0.1, 1.115] },
    // rib cage edge, abdomen, obliques
    rc_mid: { front: [0.055, 1.065] },
    rc_out: { front: [0.098, 1.035] },
    ra1: { front: [0.045, 1.02] },
    ra2: { front: [0.05, 0.955] },
    ra3: { front: [0.045, 0.885] },
    obl: { front: [0.088, 0.96] },
    low_ab: { front: [0.06, 0.845] },
  },
  outline: [
    "pit_m",
    "clav_in",
    "clav_out",
    "arm_f",
    "side1",
    "side2",
    "waist",
    "flank",
    "iliac",
    "groin_o",
    "groin",
    "pubis_m",
  ],
  midline: [
    "st1_m",
    "st2_m",
    "st3_m",
    "xiph_m",
    "ab1_m",
    "navel_m",
    "ab2_m",
    "ab3_m",
  ],
  // the sternum and the abdomen are flat plates across the midline, not a crease (the navel stays
  // on the plane: it is a landmark)
  split: ["st1_m", "st2_m", "st3_m", "xiph_m", "ab1_m", "ab2_m", "ab3_m"],
  splitHalf: 0.012,
  edges: [
    ["clav_in", "pec_top"],
    ["pec_top", "pec_out"],
    ["pec_in", "uf_in"],
    ["uf_in", "uf_mid"],
    ["uf_mid", "uf_out"],
    ["xiph_m", "rc_mid"],
    ["rc_mid", "rc_out"],
    ["ra1", "ra2"],
    ["ra2", "ra3"],
    ["ra3", "low_ab"],
    ["low_ab", "groin"],
    ["iliac", "low_ab"],
  ],
};

/**
 * The back of the torso: the trapezius from the nape to the shoulder, the shoulder blade (top,
 * outer, lower tip, inner border), the spine groove, the back's sides, the lower back with its two
 * dimples, and the buttocks with the cleft. Seen from behind.
 */
export const TORSO_BACK: Patch = {
  centre: [0, 1.06, 0.1],
  facing: "back",
  projection: "cylinder",
  points: {
    nape_m: { back: [0, 1.335] },
    sp1_m: { back: [0, 1.28] },
    sp2_m: { back: [0, 1.21] },
    sp3_m: { back: [0, 1.13] },
    sp4_m: { back: [0, 1.05] },
    sp5_m: { back: [0, 0.97] },
    sac_m: { back: [0, 0.915] },
    cleft_m: { back: [0, 0.875] },
    cleft_b: { back: [0, 0.815] },
    // outline
    trap: { back: [0.06, 1.33] },
    sh_top: { back: [0.125, 1.302] },
    arm_b: { back: [0.135, 1.225] },
    bside1: { back: [0.122, 1.14] },
    bside2: { back: [0.113, 1.05] },
    bwaist: { back: [0.108, 0.99] },
    bflank: { back: [0.118, 0.93] },
    butt_o: { back: [0.132, 0.86] },
    butt_lo: { back: [0.1, 0.805] },
    butt_li: { back: [0.04, 0.8] },
    // shoulder blade
    sc_ti: { back: [0.045, 1.285] },
    trap_mid: { back: [0.092, 1.312] },
    sps1: { back: [0.02, 1.245] },
    sps2: { back: [0.02, 1.165] },
    sps3: { back: [0.02, 1.085] },
    lat_low: { back: [0.085, 0.995] },
    bt_lo: { back: [0.065, 0.818] },
    bt_o2: { back: [0.112, 0.9] },
    sc_to: { back: [0.105, 1.28] },
    sc_o: { back: [0.11, 1.2] },
    sc_tip: { back: [0.08, 1.125] },
    sc_i: { back: [0.04, 1.2] },
    // back's side, lower back, buttock
    lat: { back: [0.098, 1.07] },
    lb1: { back: [0.04, 1.04] },
    lb2: { back: [0.045, 0.965] },
    dimple: { back: [0.03, 0.912] },
    bt_top: { back: [0.08, 0.895] },
    bt_c: { back: [0.08, 0.84] },
    bt_in: { back: [0.022, 0.845] },
  },
  outline: [
    "nape_m",
    "trap",
    "sh_top",
    "arm_b",
    "bside1",
    "bside2",
    "bwaist",
    "bflank",
    "butt_o",
    "butt_lo",
    "butt_li",
    "cleft_b",
  ],
  midline: ["sp1_m", "sp2_m", "sp3_m", "sp4_m", "sp5_m", "sac_m", "cleft_m"],
  edges: [
    ["sc_ti", "sc_to"],
    ["sc_to", "sc_o"],
    ["sc_o", "sc_tip"],
    ["sc_tip", "sc_i"],
    ["sc_i", "sc_ti"],
    ["lb1", "lb2"],
    ["lb2", "dimple"],
    ["dimple", "sac_m"],
    ["bt_top", "butt_o"],
    ["dimple", "bt_top"],
    ["cleft_m", "bt_in"],
  ],
};

/**
 * Crease lines of the head outside the face patch (left side; mirrored). A `patch` point is the
 * named corner of the face patch.
 */
export const FACE_LINES: (Pt | { patch: string })[][] = [
  // jaw line from the face patch to under the ear
  [{ patch: "jaw1" }, { side: [1.422, 0.075] }, { side: [1.44, 0.05] }],
];

/**
 * Section rings, left side (mirrored). Each is a plane square to the bone at share `t` from its
 * head joint to its tail joint, with `n` corners spaced evenly round the bone from `offset`
 * degrees past the reference direction (front for limbs, the back of the hand for fingers).
 * `within` names the leaves the loop may cross.
 */
export interface RingSpec {
  name: string;
  bone: string;
  t: number;
  n: number;
  offset: number;
  ref: "front" | "hand_back" | "up";
  within: string[];
  radius: number;
}

const F = ["thumb", "index", "middle", "ring", "little"];
const HAND = [
  "left_palm",
  "left_hand_back",
  ...F.flatMap((f) => [1, 2, 3].map((k) => `left_${f}_${k}`)),
];
const ring = (
  name: string,
  bone: string,
  t: number,
  n: number,
  offset: number,
  ref: RingSpec["ref"],
  within: string[],
  radius: number,
): RingSpec => ({ name, bone, t, n, offset, ref, within, radius });
const MID_RING = ["middle", "ring"];
const fingerRings: RingSpec[] = F.flatMap((f, i) => {
  const b = (k: number) => `finger${i + 1}-${k}.L`;
  const w = [1, 2, 3].map((k) => `left_${f}_${k}`);
  const at = (name: string, bone: string, t: number, within = w) =>
    ring(`left_${f}_${name}`, bone, t, 6, 30, "hand_back", within, 0.03);
  return i === 0
    ? [
        at("base", b(2), 0.5, [...w, "left_palm", "left_hand_back"]),
        at("knuckle_2", b(3), 0),
        at("nail", b(3), 0.5),
        at("end", b(3), 0.85),
      ]
    : [
        at("base", b(1), 0.5, [...w, "left_palm", "left_hand_back"]),
        at("knuckle_2", b(2), 0),
        // the long middle segments get a ring halfway, so their strips stay above 15 degrees
        ...(MID_RING.includes(f) ? [at("mid_2", b(2), 0.5)] : []),
        at("knuckle_3", b(3), 0),
        at("nail", b(3), 0.5),
        at("end", b(3), 0.85),
      ];
});
/** Toe rings like the fingers: the big toe has two bones, the others three (squared off upward). */
const toeRings: RingSpec[] = [1, 2, 3, 4, 5].flatMap((k) => {
  const b = (j: number) => `toe${k}-${j}.L`;
  const w = [`left_toe_${k}`];
  const n = k === 1 ? 6 : 5;
  const at = (name: string, bone: string, t: number, within = w) =>
    ring(`left_toe${k}_${name}`, bone, t, n, 0, "up", within, 0.025);
  return k === 1
    ? [
        at("base", b(1), 0.35, [...w, "left_foot"]),
        at("knuckle", b(2), 0.05),
        at("end", b(2), 0.8),
      ]
    : k === 5
      ? [at("knuckle", b(3), 0, [...w, "left_foot"]), at("end", b(3), 0.7)]
      : [
          at("base", b(2), 0.1, [...w, "left_foot"]),
          at("knuckle", b(3), 0),
          at("end", b(3), 0.55),
        ];
});
const ARM = ["left_shoulder", "left_upper_arm", "left_forearm"];
const LEG = ["left_thigh", "left_shin"];

export const RINGS: RingSpec[] = [
  ring(
    "neck",
    "neck01",
    0.5,
    10,
    // corners at +-18 degrees: a chord crosses the midline front and back, so no ring corner
    // starts a crease down the throat
    18,
    "front",
    ["neck", "jaw", "scalp", "chest", "upper_back"],
    0.12,
  ),
  ring("left_shoulder", "upperarm01.L", 0.35, 6, 30, "hand_back", ARM, 0.12),
  ring("left_upper_arm_1", "upperarm02.L", 0.25, 6, 30, "hand_back", ARM, 0.1),
  ring("left_upper_arm_2", "upperarm02.L", 0.65, 6, 30, "hand_back", ARM, 0.1),
  ring("left_elbow", "lowerarm01.L", 0, 6, 30, "hand_back", ARM, 0.1),
  ring("left_forearm_1", "lowerarm01.L", 0.5, 6, 30, "hand_back", ARM, 0.09),
  ring("left_forearm_2", "lowerarm02.L", 0, 6, 30, "hand_back", ARM, 0.09),
  ring("left_forearm_3", "lowerarm02.L", 0.5, 6, 30, "hand_back", ARM, 0.09),
  ring(
    "left_wrist",
    "wrist.L",
    0,
    6,
    30,
    "hand_back",
    ["left_forearm", "left_palm", "left_hand_back"],
    0.08,
  ),
  ring("left_palm_mid", "metacarpal3.L", 0.4, 6, 30, "hand_back", HAND, 0.08),
  ring(
    "left_hip",
    "upperleg02.L",
    0.1,
    8,
    22.5,
    "front",
    ["left_thigh", "left_hip", "left_buttock", "pelvis"],
    0.15,
  ),
  ring("left_thigh_1", "upperleg02.L", 0.45, 8, 22.5, "front", LEG, 0.13),
  ring("left_thigh_2", "upperleg02.L", 0.8, 8, 22.5, "front", LEG, 0.12),
  ring("left_knee", "lowerleg01.L", 0, 8, 22.5, "front", LEG, 0.12),
  ring("left_shin_1", "lowerleg01.L", 0.5, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_2", "lowerleg02.L", 0, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_3", "lowerleg02.L", 0.3, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_4", "lowerleg02.L", 0.6, 8, 22.5, "front", LEG, 0.1),
  ring(
    "left_ankle",
    "lowerleg02.L",
    0.88,
    8,
    22.5,
    "front",
    ["left_shin", "left_foot"],
    0.1,
  ),
  ...fingerRings,
  ...toeRings,
];

/**
 * Rings joined by fixed strips (left names; right mirrored). A finger or toe chain ends in a tip
 * fan; `tip` counts the fingers 1 to 5 (thumb first), then the toes 6 to 10 (big toe first).
 */
export const RING_CHAINS: { rings: string[]; tip?: number }[] = [
  {
    rings: [
      "left_shoulder",
      "left_upper_arm_1",
      "left_upper_arm_2",
      "left_elbow",
      "left_forearm_1",
      "left_forearm_2",
      "left_forearm_3",
      "left_wrist",
      "left_palm_mid",
    ],
  },
  {
    rings: [
      "left_hip",
      "left_thigh_1",
      "left_thigh_2",
      "left_knee",
      "left_shin_1",
      "left_shin_2",
      "left_shin_3",
      "left_shin_4",
      "left_ankle",
    ],
  },
  {
    rings: [
      "left_thumb_base",
      "left_thumb_knuckle_2",
      "left_thumb_nail",
      "left_thumb_end",
    ],
    tip: 1,
  },
  ...F.slice(1).map((f, i) => ({
    rings: [
      "base",
      "knuckle_2",
      ...(MID_RING.includes(f) ? ["mid_2"] : []),
      "knuckle_3",
      "nail",
      "end",
    ].map((r) => `left_${f}_${r}`),
    tip: i + 2,
  })),
  ...[1, 2, 3, 4, 5].map((k) => ({
    rings: (k === 5 ? ["knuckle", "end"] : ["base", "knuckle", "end"]).map(
      (r) => `left_toe${k}_${r}`,
    ),
    tip: k + 5,
  })),
];

/** Leaves that get no seeds: their corners come from the rings and the stated hand points only. */
export const RING_ONLY = /_(palm|hand_back)$/;
/** Seeding and faceting settings. */
export const FACETING = {
  /** Largest gap (metres) between a flipped midline edge and the old one (see the build note). */
  midlineFlat: 0.0015,
  /** Thin faces: an edge is flipped only between faces meeting at under this many degrees. */
  flipDegrees: 20,
  uneven: 0.6,
  seed: 17,
  creaseDegrees: 0,
  minAngle: 15,
} as const;

/**
 * P7.10 head: smoothing strength per zone for the smooth reference surface S (0 kept, 1 full;
 * ears kept exact), with the number of Taubin lambda-mu pairs, after two linear subdivisions.
 */
export const HEAD_SMOOTH = {
  zones: {
    scalp: 1,
    forehead: 1,
    cheek: 0.8,
    jaw: 0.8,
    neck: 0.8,
    chest: 0.8,
    upper_back: 0.8,
    brow: 0.35,
    chin: 0.35,
    nose: 0.2,
    lips: 0.06,
    eye: 0.06,
    ear: 0,
    /** The skin round the pinna (the source ear label's outer part). */
    ear_skin: 0,
  } as Record<string, number>,
  iterations: 60,
  subdivisions: 2,
} as const;

/**
 * P7.10 head: target facet edge per zone (metres, min and max). Inside the range the size is
 * 0.33 / curvature (an 11 degree turn between neighbouring facets), the smaller of the two bases,
 * changing at most 20 % per facet.
 */
export const HEAD_SIZING: Record<string, [number, number]> = {
  scalp: [0.024, 0.028],
  forehead: [0.024, 0.03],
  brow: [0.013, 0.016],
  eye: [0.009, 0.012],
  nose: [0.009, 0.012],
  lips: [0.008, 0.01],
  cheek: [0.018, 0.024],
  chin: [0.013, 0.016],
  jaw: [0.02, 0.026],
  neck: [0.02, 0.028],
  chest: [0.02, 0.028],
  upper_back: [0.02, 0.028],
};

/**
 * P7.10 head: feature chains kept through the remesh (face patch points, left side; midline points
 * without a side): their corners stay and their edges are never split, flipped or collapsed.
 */
export const HEAD_FEATURES: string[][] = [
  ["e_in", "ld1", "ld2", "e_out"], // lid line
  ["mouth_m", "ml", "corner"], // mouth line
  ["colu_m", "nostril", "wing_b"], // nostril base
];

/**
 * P7.10 ear: one standard ear for every body, the source's own pinna (its dense triangles, exact
 * in every shape and morph). The head's facets round it start at `rootEdge` (m) on its root loop
 * and grow by `grade` per metre away from it.
 */
export const EAR = {
  rootEdge: 0.004,
  grade: 0.35,
};
