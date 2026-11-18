// P7.10 head template (face route, 2026-11-18): the head as a stated set of planes on the smooth
// reference surface S. Every corner is named and placed by a ray on S; every face is stated (a face
// of four corners is one plane: its corners are moved onto their common plane, at most 2 mm, and
// it is split on its shorter diagonal). Left half and midline; the build mirrors it.
//
// Frame: millimetres on the female base, x from the midline, y from the eye line (the `left_eye`
// landmark), z from the eye's depth; scaled by head height / 207 for another body.
// Point kinds (each the first hit of a ray on S):
//   front [x, y]: along -z from the front. side [z, y]: along -x from the left.
//   under [x, z]: upward from below. radial [azimuth, elevation] (degrees; azimuth 0 to the front,
//   90 to the left): outward from the head centre, first surface met from inside (so the pinna,
//   which stands outside the skull, is never hit). ring [azimuth, y]: outward from the neck axis.
//   from: another corner's place (with its own `off`), for a corner that sits behind it.
// `off` [x, y, z] mm: the design's push off S (brow forward, upper lid back, lip borders forward).
// Names starting `m_` sit on the midline; `R.` names a mirrored corner in a face across it.

export type TemplatePoint = (
  | { front: [number, number] }
  | { side: [number, number] }
  | { under: [number, number] }
  | { radial: [number, number] }
  | { ring: [number, number] }
  | { from: string }
) & {
  off?: [number, number, number];
  /** Added to `off` on one base only (the female's softer brow, smaller nose, rounder chin). */
  sexOff?: {
    female?: [number, number, number];
    male?: [number, number, number];
  };
  /** mm outward along the point's ray: skull corners stand out of S so their facets straddle it. */
  lift?: number;
};

export interface TemplateFace {
  v: string[];
  /** The face's zone: region, paint zone and UV group. */
  zone: string;
  /** Four corners that are not one plane (more than 2 mm off): two triangles on the shorter diagonal. */
  split?: boolean;
}

/**
 * Proportions toward the target (measured on the front portrait in units of eye-to-chin height:
 * crown above the eye 0.96, temples 1.21, cheeks 1.30, jaw 1.04, ear to ear 1.51; S before the
 * warp: female 1.04 / 1.37 / 1.24 / 1.07 / 1.62, male 0.93 / 1.19 / 1.12 / 1.03 / 1.43).
 * crown: scale of the height above `crownFrom` mm; temple: width factor above the eye; cheek, jaw:
 * added width at the front of the face.
 */
export interface HeadShape {
  crown: number;
  crownFrom: number;
  temple: number;
  cheek: number;
  jaw: number;
}
export const HEAD_SHAPE: Record<"female" | "male", HeadShape> = {
  female: { crown: 0.9, crownFrom: 20, temple: 0.9, cheek: 0.05, jaw: -0.03 },
  male: { crown: 1, crownFrom: 20, temple: 1, cheek: 0.16, jaw: -0.02 },
};

/** Head centre for `radial` points and the neck axis for `ring` points (mm in the frame). */
export const HEAD_CENTRE: [number, number, number] = [0, 20, -85];
export const NECK_AXIS_Z = -86;

const P: Record<string, TemplatePoint> = {
  // ---- midline, face
  m_h: { front: [0, 66], lift: 0.8 },
  m_f: { front: [0, 36] },
  m_g: { front: [0, 13], sexOff: { female: [0, 0, -0.6] } },
  m_sn: { front: [0, -45] },
  m_ul: { front: [0, -52.5], off: [0, 0, 1.2] },
  m_ut: { front: [0, -58.5], off: [0, 0, 2.2] },
  m_st: { front: [0, -62], off: [0, 0, -0.5] },
  m_lf: { front: [0, -66], off: [0, 0, 2.8] },
  m_ll: { front: [0, -71], off: [0, 0, 0.8] },
  m_su: { front: [0, -77], off: [0, 0, -1.5] },
  m_pg: { front: [0, -89] },
  m_mn: { front: [0, -98.5], sexOff: { female: [0, 0.8, 0] } },
  // ---- nose (the female's narrower at the wings and shorter at the tip)
  nb1: { front: [4.5, 5] },
  nb2: { front: [5.5, -14] },
  nb3: { front: [6.5, -28], sexOff: { female: [-0.3, 0, -0.6] } },
  nt: { front: [5.5, -35.5], sexOff: { female: [-0.4, 0.6, -1] } },
  nc: { front: [3.5, -40.5], sexOff: { female: [0, 0.5, -0.8] } },
  ns1: { front: [12.5, -4] },
  ns3: { front: [14.5, -29], sexOff: { female: [-0.8, 0, 0] } },
  aw: { front: [17.2, -36.5], sexOff: { female: [-1.3, 0.5, -0.5] } },
  ab: { front: [10.5, -41], sexOff: { female: [-0.7, 0.3, -0.5] } },
  // ---- eye: lid crease, lid ring on the skin, inner ring (placed by the build on a sphere about the
  //      eyeball's centre, head-eye.ts; the `from` here only names its ring corner)
  lc1: { front: [24, 8.5], off: [0, 0, -6.5] },
  lc2: { front: [34, 8.8], off: [0, 0, -6.5] },
  e_in: { front: [18, -1.2] },
  e_u1: { front: [23.5, 5.8], off: [0, 0, -1.2] },
  e_u2: { front: [33.5, 6.2], off: [0, 0, -1.2] },
  e_out: { front: [43, 1.8] },
  e_l2: { front: [35, -4.4] },
  e_l1: { front: [25, -5] },
  i_in: { from: "e_in", off: [0.6, 0, -1.2] },
  i_u1: { from: "e_u1", off: [0, -0.3, -1.2] },
  i_u2: { from: "e_u2", off: [0, -0.3, -1.2] },
  i_out: { from: "e_out", off: [-0.6, 0, -1.2] },
  i_l2: { from: "e_l2", off: [0, 0.2, -1.2] },
  i_l1: { from: "e_l1", off: [0, 0.2, -1.2] },
  // ---- brow, orbit, temple (the female's brow ridge softer)
  b_in: {
    front: [11, 10.5],
    off: [0, 0, 1.5],
    sexOff: { female: [0, 0, -0.5] },
  },
  b_mid: { front: [28, 13], off: [0, 0, 2], sexOff: { female: [0, 0, -0.6] } },
  b_out: {
    front: [46, 11.5],
    off: [0, 0, 1.5],
    sexOff: { female: [0, 0, -0.5] },
  },
  o_mid: { front: [30, -13] },
  o_out: { front: [47, -9] },
  t1: { front: [53, 1] },
  // ---- forehead
  f1: { front: [30, 40], off: [0, 0, 2], sexOff: { female: [0, 0, 2.5] } },
  f2: { front: [56, 28], off: [1.2, 0, 3], sexOff: { female: [0.5, 0, 0.8] } },
  h1: { front: [34, 66], lift: 2 },
  h2: { front: [58, 50], lift: 2 },
  // ---- cheek, jaw, chin (the female's chin rounder: its corners wider and forward)
  ck: { front: [37, -25], off: [0, 0, 1] },
  ck_o: { front: [58, -20] },
  ck_l: { front: [46, -48] },
  nl: { front: [24, -44] },
  mc: { front: [30, -62] },
  j1: { front: [52, -70] },
  j2: { front: [38, -90], sexOff: { female: [-1.5, 1, 0.5] } },
  c_s: { front: [17, -85], sexOff: { female: [1.5, 0, 0.6] } },
  c_b: { front: [15, -98], sexOff: { female: [2.5, 1, 0.6] } },
  // ---- lips: upper front and roll, the mouth line, lower top and front; corners tucked in
  l_pk: { front: [6.5, -51.5], off: [0, 0, 1.2] },
  l_um: { front: [15, -55], off: [0, 0, 0.6] },
  l_ut: { front: [11, -59.2], off: [0, 0, 1.4] },
  l_c: { front: [23, -62], off: [0, 0, -2.5] },
  l_sm: { front: [12, -62.2], off: [0, 0, -0.6] },
  l_lf: { front: [11.5, -65.8], off: [0, 0, 2] },
  l_lm: { front: [14, -69.8], off: [0, 0, 0.6] },
  // ---- the mouth line's lower row (in the place of the upper) and the pocket 6 mm deep
  m_stl: { from: "m_st" },
  l_sml: { from: "l_sm" },
  m_mb: { from: "m_st", off: [0, 0.5, -6] },
  l_mb: { from: "l_sm", off: [-1.5, 0.3, -5] },
  m_mbl: { from: "m_mb" },
  l_mbl: { from: "l_mb" },
  // ---- skull: crown, rows at 70 and 48 degrees, the hairline row (about 28), lifted to straddle S
  m_cr: { radial: [0, 90], lift: 1.6 },
  m_s70f: { radial: [0, 70], lift: 1.6 },
  s70a: { radial: [60, 70], lift: 1.6 },
  s70b: { radial: [120, 70], lift: 1.6 },
  m_s70b: { radial: [180, 70], lift: 1.6 },
  m_s48f: { radial: [0, 48], lift: 1.6 },
  s48a: { radial: [36, 48], lift: 2.2 },
  s48b: { radial: [72, 48], lift: 1.6 },
  s48c: { radial: [108, 48], lift: 1.6 },
  s48d: { radial: [144, 48], lift: 1.6 },
  m_s48b: { radial: [180, 48], lift: 1.6 },
  r2b: { radial: [72, 28], lift: 1.6 },
  r2c: { radial: [100, 28], lift: 1.6 },
  r2d: { radial: [128, 28], lift: 1.6 },
  r2e: { radial: [155, 28], lift: 1.6 },
  m_r2b: { radial: [180, 28], lift: 1.6 },
  // ---- side of the head in front of the ear, down to the jaw angle
  sa0: { radial: [62, 8], lift: 0.8 },
  sa1: { radial: [64, -18] },
  sa2: { radial: [62, -44] },
  sc: { radial: [56, -32] },
  // ---- round the ear: a corner above it, the ring on the skull round the ear's root
  ea: { radial: [92, 12], lift: 1.2 },
  et: { radial: [89, -6.5], lift: 0.6 },
  ef1: { radial: [75, -14] },
  ef2: { radial: [72, -34] },
  eb: { radial: [88, -48] },
  ek2: { radial: [102, -37], lift: 0.8 },
  ek1: { radial: [102, -16], lift: 1 },
  // ---- the ear (stated on S's own pinna, seen from the side: side [z, y]): the root ring on the
  //      skull under it, the rim's outer edge (helix root to lobe), the rim's inner edge, the
  //      antihelix ridge, the bowl, the tragus
  pr0: { radial: [86, -16.4] },
  pr1: { radial: [78, -20.6] },
  pr2: { radial: [76, -32] },
  pr3: { radial: [84, -41] },
  pr4: { radial: [94, -35] },
  pr5: { radial: [95, -23.4] },
  qh0: { side: [-70, -3] },
  qh1: { side: [-75, 1.5] },
  qh2: { side: [-84, 3.5] },
  qh3: { side: [-91.5, -0.5] },
  qh4: { side: [-95, -12] },
  qh5: { side: [-94, -24] },
  qh6: { side: [-89, -33] },
  qh7: { side: [-80, -43] },
  qh8: { side: [-74, -38.5] },
  qg1: { side: [-76, 0] },
  qg2: { side: [-84, 1] },
  qg3: { side: [-90, -3] },
  qg4: { side: [-92, -12] },
  qg5: { side: [-91, -24] },
  qg6: { side: [-87, -33] },
  qg7: { side: [-81, -40] },
  qa1: { side: [-84, -6] },
  qa2: { side: [-87, -17] },
  qa3: { side: [-84, -29] },
  qc1: { side: [-76, -14] },
  qc2: { side: [-77, -25] },
  qt1: { side: [-68, -22] },
  qt2: { side: [-69, -31] },
  // ---- back of the head and nape
  bx: { radial: [128, -12], lift: 1.4 },
  b0: { radial: [142, 5], lift: 1.6 },
  b0m: { radial: [163, 5], lift: 1.6 },
  m_b0: { radial: [180, 5], lift: 1.6 },
  b1: { radial: [140, -26], lift: 1.4 },
  b1m: { radial: [162, -26], lift: 1.4 },
  m_b1: { radial: [180, -26], lift: 1.4 },
  // ---- under the jaw and the neck; the lower ring follows S's border (low at the throat)
  m_u1: { under: [0, -12] },
  u1: { under: [22, -16] },
  u2: { under: [40, -38] },
  m_u2: { under: [0, -38] },
  m_nf: { ring: [0, -140] },
  n1: { ring: [45, -134] },
  n2: { ring: [90, -122] },
  n3: { ring: [135, -110] },
  m_nb: { ring: [180, -104] },
  nk1: { ring: [62, -100] },
  k2: { ring: [110, -72] },
  k3: { ring: [145, -66] },
  m_k: { ring: [180, -62] },
};

const F = (zone: string, ...faces: string[][]): TemplateFace[] =>
  faces.map((v) => ({ v, zone }));

const FACES: TemplateFace[] = [
  // forehead
  ...F(
    "forehead",
    ["m_h", "h1", "f1", "m_f"],
    ["h1", "h2", "f2", "f1"],
    ["m_f", "f1", "b_in", "m_g"],
    ["f1", "b_mid", "b_in"],
    ["f1", "f2", "b_out", "b_mid"],
    ["f2", "t1", "b_out"],
  ),
  // glabella and nose
  ...F("nose", ["m_g", "b_in", "nb1"], ["m_g", "nb1", "R.nb1"]),
  ...F(
    "nose",
    ["nb1", "nb2", "R.nb2", "R.nb1"],
    ["nb2", "nb3", "R.nb3", "R.nb2"],
    ["nb3", "nt", "R.nt", "R.nb3"],
    ["nt", "nc", "R.nc", "R.nt"],
    ["nc", "m_sn", "R.nc"],
  ),
  ...F(
    "nose",
    ["nb1", "ns1", "nb2"],
    ["nb2", "ns1", "ns3", "nb3"],
    ["nb3", "ns3", "aw"],
    ["nb3", "aw", "nt"],
  ),
  ...F("nostril", ["nt", "aw", "ab", "nc"]),
  // eye socket: the roof under the brow down to the lid crease, the lower orbit
  ...F(
    "socket",
    ["b_in", "e_in", "nb1"],
    ["nb1", "e_in", "ns1"],
    ["b_in", "lc1", "e_in"],
    ["b_in", "b_mid", "lc2", "lc1"],
    ["b_mid", "b_out", "e_out", "lc2"],
    ["b_out", "t1", "e_out"],
  ),
  ...F(
    "socket",
    ["e_in", "e_l1", "o_mid", "ns1"],
    ["e_l1", "e_l2", "o_out", "o_mid"],
    ["e_l2", "e_out", "o_out"],
    ["e_out", "t1", "o_out"],
  ),
  // the upper lid plane, from the crease to the lid ring
  ...F(
    "lid_u",
    ["e_in", "lc1", "e_u1"],
    ["lc1", "lc2", "e_u2", "e_u1"],
    ["lc2", "e_out", "e_u2"],
  ),
  // the lid's edge band, from the ring on the skin to the inner ring that cuts through the eyeball
  // (head-eye.ts); the opening inside it is closed by the ball
  ...F(
    "lid",
    ["e_in", "e_u1", "i_u1", "i_in"],
    ["e_u1", "e_u2", "i_u2", "i_u1"],
    ["e_u2", "e_out", "i_out", "i_u2"],
  ),
  ...F(
    "lid_l",
    ["e_out", "e_l2", "i_l2", "i_out"],
    ["e_l2", "e_l1", "i_l1", "i_l2"],
    ["e_l1", "e_in", "i_in", "i_l1"],
  ),
  // cheek
  ...F(
    "cheek",
    ["ns1", "o_mid", "ck"],
    ["ns1", "ck", "ns3"],
    ["o_out", "ck_o", "ck"],
    ["o_mid", "o_out", "ck"],
    ["o_out", "t1", "ck_o"],
    ["ns3", "ck", "nl"],
    ["ns3", "nl", "aw"],
    ["ck", "ck_o", "ck_l"],
    ["ck", "ck_l", "nl"],
    ["nl", "ck_l", "mc"],
    ["ck_o", "j1", "ck_l"],
    ["ck_l", "j1", "mc"],
  ),
  // upper lip skin
  ...F(
    "lip_skin",
    ["aw", "nl", "ab"],
    ["ab", "nl", "l_um"],
    ["ab", "l_um", "l_pk"],
    ["nc", "ab", "l_pk"],
    ["nc", "l_pk", "m_ul", "m_sn"],
    ["nl", "mc", "l_c"],
    ["nl", "l_c", "l_um"],
  ),
  // upper lip: front plane, its roll down to the mouth line
  ...F(
    "lip_u",
    ["m_ul", "l_pk", "l_um", "l_ut", "m_ut"],
    ["l_um", "l_c", "l_ut"],
    ["m_ut", "l_ut", "l_sm", "m_st"],
    ["l_ut", "l_c", "l_sm"],
  ),
  // lower lip: its top from the mouth line, its front
  ...F(
    "lip_l",
    ["m_stl", "l_sml", "l_lf", "m_lf"],
    ["l_sml", "l_c", "l_lf"],
    ["m_lf", "l_lf", "l_lm", "m_ll"],
    ["l_lf", "l_c", "l_lm"],
  ),
  // the mouth pocket: the upper inner wall, the back wall (no height at rest), the lower inner wall
  ...F(
    "mouth",
    ["m_st", "m_mb", "l_mb", "l_sm"],
    ["l_sm", "l_mb", "l_c"],
    ["m_mb", "m_mbl", "l_mbl", "l_mb"],
    ["l_mb", "l_mbl", "l_c"],
    ["m_stl", "l_sml", "l_mbl", "m_mbl"],
    ["l_sml", "l_c", "l_mbl"],
  ),
  // under the lip, chin, jaw front
  ...F(
    "chin",
    ["m_ll", "l_lm", "m_su"],
    ["l_lm", "c_s", "m_su"],
    ["l_lm", "l_c", "mc"],
    ["l_lm", "mc", "c_s"],
    ["m_su", "c_s", "m_pg"],
    ["m_pg", "c_s", "c_b", "m_mn"],
    ["c_s", "mc", "j2"],
    ["mc", "j1", "j2"],
    ["c_s", "j2", "c_b"],
  ),
  // skull: crown fan, the row at 70 to the row at 48, the row at 48 to the hairline row
  ...F(
    "scalp",
    ["m_cr", "m_s70f", "s70a"],
    ["m_cr", "s70a", "s70b"],
    ["m_cr", "s70b", "m_s70b"],
  ),
  ...F(
    "scalp",
    ["m_s70f", "m_s48f", "s48a"],
    ["m_s70f", "s48a", "s70a"],
    ["s70a", "s48a", "s48b"],
    ["s70a", "s48b", "s48c"],
    ["s70a", "s48c", "s70b"],
    ["s70b", "s48c", "s48d"],
    ["s70b", "s48d", "m_s48b", "m_s70b"],
  ),
  ...F(
    "scalp",
    ["m_s48f", "m_h", "h1"],
    ["m_s48f", "h1", "s48a"],
    ["s48a", "h1", "h2"],
    ["s48a", "h2", "s48b"],
    ["s48b", "h2", "r2b"],
    ["s48b", "r2b", "r2c"],
    ["s48b", "r2c", "s48c"],
    ["s48c", "r2c", "r2d"],
    ["s48c", "r2d", "s48d"],
    ["s48d", "r2d", "r2e"],
    ["s48d", "r2e", "m_r2b", "m_s48b"],
  ),
  // temple and the side in front of the ear
  ...F(
    "scalp",
    ["h2", "f2", "sa0", "r2b"],
    ["f2", "t1", "sa0"],
    ["r2b", "sa0", "ef1"],
    ["r2b", "ef1", "ea"],
    ["ef1", "et", "ea"],
    ["r2b", "ea", "r2c"],
  ),
  ...F(
    "side",
    ["t1", "ck_o", "sa1", "sa0"],
    ["sa0", "sa1", "ef2", "ef1"],
    ["ck_o", "j1", "sc"],
    ["ck_o", "sc", "sa1"],
    ["j1", "sa2", "sc"],
    ["sc", "sa2", "sa1"],
    ["sa1", "sa2", "ef2"],
  ),
  // the skin from the ring round the ear to the ear's root
  ...F(
    "ear_root",
    ["et", "ef1", "pr1", "pr0"],
    ["ef1", "ef2", "pr2", "pr1"],
    ["ef2", "eb", "pr3", "pr2"],
    ["eb", "ek2", "pr4", "pr3"],
    ["ek2", "ek1", "pr5", "pr4"],
    ["ek1", "et", "pr0", "pr5"],
  ),
  // the ear: rim (outer edge to inner edge), lobe, antihelix and scapha, bowl and tragus, back
  ...F(
    "ear",
    ["qh1", "qh2", "qg2", "qg1"],
    ["qh2", "qh3", "qg3", "qg2"],
    ["qh3", "qh4", "qg4", "qg3"],
    ["qh4", "qh5", "qg5", "qg4"],
    ["qh5", "qh6", "qg6", "qg5"],
    ["qh6", "qh7", "qg7", "qg6"],
    ["qh0", "qh1", "qg1"],
    ["qh7", "qh8", "qg7"],
  ),
  ...F(
    "ear",
    ["qg1", "qg2", "qa1"],
    ["qg2", "qg3", "qa1"],
    ["qg3", "qg4", "qa2", "qa1"],
    ["qg4", "qg5", "qa2"],
    ["qg5", "qg6", "qa3", "qa2"],
    ["qg6", "qg7", "qa3"],
  ),
  ...F(
    "ear",
    ["qh0", "qg1", "qc1"],
    ["qg1", "qa1", "qc1"],
    ["qa1", "qa2", "qc2", "qc1"],
    ["qa2", "qa3", "qc2"],
    ["qa3", "qg7", "qc2"],
    ["qg7", "qh8", "qc2"],
    ["qh8", "qt2", "qc2"],
    ["qt2", "qt1", "qc2"],
    ["qt1", "qc1", "qc2"],
    ["qt1", "qh0", "qc1"],
  ),
  ...F(
    "ear_back",
    ["qh0", "qh1", "pr0", "pr1"],
    ["qh1", "qh2", "pr0"],
    ["qh2", "qh3", "pr5", "pr0"],
    ["qh3", "qh4", "pr5"],
    ["qh4", "qh5", "pr4", "pr5"],
    ["qh5", "qh6", "pr4"],
    ["qh6", "qh7", "pr3", "pr4"],
    ["qh7", "qh8", "pr3"],
    ["qh8", "qt2", "pr2", "pr3"],
    ["qt2", "qt1", "pr2"],
    ["qt1", "qh0", "pr1", "pr2"],
  ),
  // behind the ear and the back of the head
  ...F(
    "scalp",
    ["r2c", "ea", "ek1"],
    ["ea", "et", "ek1"],
    ["r2c", "ek1", "r2d"],
    ["r2d", "ek1", "b0"],
    ["r2d", "b0", "r2e"],
    ["r2e", "b0", "b0m"],
    ["r2e", "b0m", "m_r2b"],
    ["m_r2b", "b0m", "m_b0"],
    ["ek1", "ek2", "bx"],
    ["ek2", "b1", "bx"],
    ["b1", "b0", "bx"],
    ["b0", "ek1", "bx"],
    ["b0", "b1", "b1m", "b0m"],
    ["b0m", "b1m", "m_b1", "m_b0"],
  ),
  // jaw angle, under the ear, the nape
  ...F(
    "jaw",
    ["j1", "j2", "u2", "sa2"],
    ["sa2", "u2", "nk1"],
    ["sa2", "nk1", "eb", "ef2"],
  ),
  ...F(
    "neck",
    ["eb", "nk1", "k2"],
    ["eb", "k2", "ek2"],
    ["ek2", "k2", "b1"],
    ["b1", "k2", "k3"],
    ["b1", "k3", "b1m"],
    ["b1m", "k3", "m_k", "m_b1"],
  ),
  ...F(
    "neck",
    ["u2", "nk1", "n1"],
    ["nk1", "n2", "n1"],
    ["nk1", "k2", "n2"],
    ["k2", "k3", "n3", "n2"],
    ["k3", "m_k", "m_nb", "n3"],
  ),
  // under the chin and the throat
  ...F(
    "jaw",
    ["m_mn", "c_b", "u1", "m_u1"],
    ["c_b", "j2", "u1"],
    ["j2", "u2", "u1"],
    ["m_u1", "u1", "u2", "m_u2"],
  ),
  ...F("neck", ["m_u2", "u2", "n1", "m_nf"]),
];

// four-corner faces stated as two triangles: their corners are more than 2 mm off one plane on S
const SPLIT = [
  "f1 f2 h2 h1",
  "b_mid b_out f2 f1",
  "e_in e_l1 o_mid ns1",
  "e_l1 e_l2 o_out o_mid",
  "b_in b_mid lc2 lc1",
  "b_mid b_out e_out lc2",
  "e_in e_u1 i_u1 i_in",
  "e_u1 e_u2 i_u2 i_u1",
  "e_u2 e_out i_out i_u2",
  "e_out e_l2 i_l2 i_out",
  "e_l2 e_l1 i_l1 i_l2",
  "e_l1 e_in i_in i_l1",
  "m_f f1 h1 m_h",
  "j1 j2 u2 sa2",
  "s70b s48d m_s48b m_s70b",
  "s48d r2e m_r2b m_s48b",
  "h2 f2 sa0 r2b",
  "t1 ck_o sa1 sa0",
  "b1m k3 m_k m_b1",
  "k2 n2 n3 k3",
  "k3 m_k m_nb n3",
  "m_mn c_b u1 m_u1",
  "m_u1 u1 u2 m_u2",
].map((s) => new Set(s.split(" ")));
for (const f of FACES)
  if (
    f.v.length === 4 &&
    (/^(ear|ear_back|ear_root|mouth)$/.test(f.zone) ||
      SPLIT.some((s) => f.v.every((n) => s.has(n))))
  )
    f.split = true;

export const HEAD_TEMPLATE = { points: P, faces: FACES };
