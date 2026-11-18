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
) & { off?: [number, number, number] };

export interface TemplateFace {
  v: string[];
  /** The face's zone: region, paint zone and UV group. */
  zone: string;
  /** Four corners that are not one plane (more than 2 mm off): two triangles on the shorter diagonal. */
  split?: boolean;
}

/** Head centre for `radial` points and the neck axis for `ring` points (mm in the frame). */
export const HEAD_CENTRE: [number, number, number] = [0, 20, -85];
export const NECK_AXIS_Z = -86;

const P: Record<string, TemplatePoint> = {
  // ---- midline, face
  m_h: { front: [0, 66] },
  m_f: { front: [0, 36] },
  m_g: { front: [0, 13] },
  m_sn: { front: [0, -41.5] },
  m_ul: { front: [0, -53], off: [0, 0, 1] },
  m_st: { front: [0, -61.8], off: [0, 0, -0.5] },
  m_ll: { front: [0, -69.5], off: [0, 0, 1.5] },
  m_su: { front: [0, -77] },
  m_pg: { front: [0, -89] },
  m_mn: { front: [0, -98.5] },
  // ---- nose
  nb1: { front: [4.5, 5] },
  nb2: { front: [5.5, -14] },
  nb3: { front: [6.5, -28] },
  nt: { front: [5.5, -35.5] },
  nc: { front: [3, -40.5] },
  ns1: { front: [12.5, -4] },
  ns2: { front: [14, -19] },
  ns3: { front: [14.5, -29] },
  aw: { front: [17.2, -36.5] },
  ab: { front: [10.5, -41] },
  // ---- eye: the lid ring, its inner ring 1.8 mm back (the lid's thickness), the eye plate
  e_in: { front: [17, -1.5] },
  e_u1: { front: [24, 3.2], off: [0, 0, -1] },
  e_u2: { front: [33.5, 3.8], off: [0, 0, -1] },
  e_out: { front: [43, 1.5] },
  e_l2: { front: [34.5, -3.2] },
  e_l1: { front: [25, -3.6] },
  i_in: { from: "e_in", off: [0.8, 0, -1.8] },
  i_u1: { from: "e_u1", off: [0, -0.6, -2.8] },
  i_u2: { from: "e_u2", off: [0, -0.6, -2.8] },
  i_out: { from: "e_out", off: [-0.8, 0, -1.8] },
  i_l2: { from: "e_l2", off: [0, 0.4, -1.8] },
  i_l1: { from: "e_l1", off: [0, 0.4, -1.8] },
  // ---- brow, orbit, temple
  b_in: { front: [11, 10], off: [0, 0, 1.5] },
  b_mid: { front: [28, 12.5], off: [0, 0, 2] },
  b_out: { front: [46, 11], off: [0, 0, 1.5] },
  o_mid: { front: [30, -12] },
  o_out: { front: [47, -8] },
  t1: { front: [53, 1] },
  // ---- forehead
  f1: { front: [30, 40] },
  f2: { front: [56, 28] },
  h1: { front: [34, 66] },
  h2: { front: [58, 50] },
  // ---- cheek, jaw, chin
  ck: { front: [37, -24] },
  ck_o: { front: [58, -20] },
  ck_l: { front: [44, -50] },
  nl: { front: [24, -44] },
  mc: { front: [31, -62] },
  j1: { front: [52, -70] },
  j2: { front: [38, -90] },
  c_s: { front: [17, -85] },
  c_b: { front: [15, -98] },
  // ---- lips
  l_pk: { front: [6.5, -52], off: [0, 0, 1] },
  l_um: { front: [15, -55.5], off: [0, 0, 0.5] },
  l_c: { front: [24.5, -62.5], off: [0, 0, -1] },
  l_sm: { front: [12, -62], off: [0, 0, -0.5] },
  l_lm: { front: [13, -69.5], off: [0, 0, 1.5] },
  // ---- skull: crown, a ring at 60 degrees, the ring of the hairline and above the ear
  m_cr: { radial: [0, 90] },
  m_r1f: { radial: [0, 60] },
  r1a: { radial: [45, 60] },
  r1b: { radial: [90, 60] },
  r1c: { radial: [135, 60] },
  m_r1b: { radial: [180, 60] },
  r2b: { radial: [70, 30] },
  r2c: { radial: [100, 30] },
  r2d: { radial: [130, 30] },
  r2e: { radial: [155, 30] },
  m_r2b: { radial: [180, 30] },
  // ---- side of the head in front of the ear, down to the jaw angle
  sa0: { radial: [62, 8] },
  sa1: { radial: [64, -18] },
  sa2: { radial: [62, -44] },
  // ---- the ear's root ring (the ear attaches here; until then a closed patch)
  et: { radial: [95, 14] },
  ef1: { radial: [79, 0] },
  ef2: { radial: [79, -24] },
  eb: { radial: [96, -40] },
  ek2: { radial: [114, -24] },
  ek1: { radial: [114, 0] },
  // ---- back of the head and nape
  b0: { radial: [145, 5] },
  m_b0: { radial: [180, 5] },
  b1: { radial: [140, -26] },
  m_b1: { radial: [180, -26] },
  // ---- under the jaw and the neck
  m_u1: { under: [0, -12] },
  u1: { under: [22, -16] },
  u2: { under: [40, -38] },
  m_u2: { under: [0, -38] },
  // the neck's lower ring follows S's border: low at the throat, high at the nape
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

const F = (zone: string, ...faces: string[][]): TemplateFace[] => faces.map((v) => ({ v, zone }));

const FACES: TemplateFace[] = [
  // forehead
  ...F("forehead", ["m_h", "h1", "f1", "m_f"], ["h1", "h2", "f2", "f1"], ["m_f", "f1", "b_in", "m_g"], ["f1", "b_mid", "b_in"], ["f1", "f2", "b_out", "b_mid"], ["f2", "t1", "b_out"]),
  // glabella and nose
  ...F("nose", ["m_g", "b_in", "nb1"], ["m_g", "nb1", "R.nb1"]),
  ...F("nose", ["nb1", "nb2", "R.nb2", "R.nb1"], ["nb2", "nb3", "R.nb3", "R.nb2"], ["nb3", "nt", "R.nt", "R.nb3"], ["nt", "nc", "R.nc", "R.nt"], ["nc", "m_sn", "R.nc"]),
  ...F("nose", ["nb1", "ns1", "ns2", "nb2"], ["nb2", "ns2", "ns3", "nb3"], ["nb3", "ns3", "aw"], ["nb3", "aw", "nt"]),
  ...F("nostril", ["nt", "aw", "ab", "nc"]),
  // eye socket: the roof under the brow, the lower orbit
  ...F("socket", ["b_in", "e_in", "nb1"], ["nb1", "e_in", "ns1"], ["b_in", "b_mid", "e_u1"], ["b_in", "e_u1", "e_in"], ["b_mid", "e_u2", "e_u1"], ["b_mid", "b_out", "e_u2"], ["b_out", "e_out", "e_u2"], ["b_out", "t1", "e_out"]),
  ...F("socket", ["e_in", "e_l1", "ns1"], ["ns1", "e_l1", "o_mid"], ["e_l1", "e_l2", "o_mid"], ["e_l2", "o_out", "o_mid"], ["e_l2", "e_out", "o_out"], ["e_out", "t1", "o_out"]),
  // lid band (the ring to the inner ring) and the eye plate
  ...F("lid", ["e_in", "e_u1", "i_u1", "i_in"], ["e_u1", "e_u2", "i_u2", "i_u1"], ["e_u2", "e_out", "i_out", "i_u2"], ["e_out", "e_l2", "i_l2", "i_out"], ["e_l2", "e_l1", "i_l1", "i_l2"], ["e_l1", "e_in", "i_in", "i_l1"]),
  ...F("eye", ["i_in", "i_u1", "i_l1"], ["i_u1", "i_u2", "i_l2", "i_l1"], ["i_u2", "i_out", "i_l2"]),
  // cheek
  ...F("cheek", ["ns1", "o_mid", "ck", "ns2"], ["o_mid", "o_out", "ck"], ["o_out", "ck_o", "ck"], ["o_out", "t1", "ck_o"], ["ns2", "ck", "nl", "ns3"], ["ns3", "nl", "aw"], ["ck", "ck_o", "ck_l"], ["ck", "ck_l", "nl"], ["nl", "ck_l", "mc"], ["ck_o", "j1", "ck_l"], ["ck_l", "j1", "mc"]),
  // upper lip skin
  ...F("lip_skin", ["aw", "nl", "ab"], ["ab", "nl", "l_um"], ["ab", "l_um", "l_pk"], ["nc", "ab", "l_pk"], ["nc", "l_pk", "m_ul", "m_sn"], ["nl", "mc", "l_c"], ["nl", "l_c", "l_um"]),
  // lips
  ...F("lip_u", ["m_ul", "l_pk", "l_sm", "m_st"], ["l_pk", "l_um", "l_sm"], ["l_um", "l_c", "l_sm"]),
  ...F("lip_l", ["m_st", "l_sm", "l_lm", "m_ll"], ["l_sm", "l_c", "l_lm"]),
  // under the lip, chin, jaw front
  ...F("chin", ["m_ll", "l_lm", "m_su"], ["l_lm", "c_s", "m_su"], ["l_lm", "l_c", "mc"], ["l_lm", "mc", "c_s"], ["m_su", "c_s", "m_pg"], ["m_pg", "c_s", "c_b", "m_mn"], ["c_s", "mc", "j2"], ["mc", "j1", "j2"], ["c_s", "j2", "c_b"]),
  // skull: crown fan, the ring at 60 degrees to the hairline ring
  ...F("scalp", ["m_cr", "m_r1f", "r1a"], ["m_cr", "r1a", "r1b"], ["m_cr", "r1b", "r1c"], ["m_cr", "r1c", "m_r1b"]),
  ...F("scalp", ["m_r1f", "m_h", "h1", "r1a"], ["r1a", "h1", "h2"], ["r1a", "h2", "r2b"], ["r1a", "r2b", "r1b"], ["r1b", "r2b", "r2c"], ["r1b", "r2c", "r2d"], ["r1b", "r2d", "r1c"], ["r1c", "r2d", "r2e"], ["r1c", "r2e", "m_r2b", "m_r1b"]),
  // temple and the side in front of the ear
  ...F("scalp", ["h2", "f2", "sa0", "r2b"], ["f2", "t1", "sa0"], ["r2b", "sa0", "ef1", "et"], ["r2b", "et", "r2c"]),
  ...F("cheek", ["t1", "ck_o", "sa1", "sa0"], ["sa0", "sa1", "ef2", "ef1"], ["ck_o", "j1", "sa2", "sa1"], ["sa1", "sa2", "ef2"]),
  // the ear root patch (closed until the ear is attached)
  ...F("ear", ["et", "ef1", "ef2"], ["et", "ef2", "eb"], ["et", "eb", "ek2"], ["et", "ek2", "ek1"]),
  // behind the ear and the back of the head
  ...F("scalp", ["r2c", "et", "ek1"], ["r2c", "ek1", "r2d"], ["r2d", "ek1", "b0"], ["r2d", "b0", "r2e"], ["r2e", "b0", "m_b0", "m_r2b"], ["ek1", "ek2", "b1", "b0"], ["b0", "b1", "m_b1", "m_b0"]),
  // jaw angle, under the ear, the nape
  ...F("jaw", ["j1", "j2", "u2", "sa2"], ["sa2", "u2", "nk1"], ["sa2", "nk1", "eb", "ef2"]),
  ...F("neck", ["eb", "nk1", "k2"], ["eb", "k2", "ek2"], ["ek2", "k2", "b1"], ["b1", "k2", "k3"], ["b1", "k3", "m_k", "m_b1"]),
  ...F("neck", ["u2", "nk1", "n1"], ["nk1", "n2", "n1"], ["nk1", "k2", "n2"], ["k2", "k3", "n3", "n2"], ["k3", "m_k", "m_nb", "n3"]),
  // under the chin and the throat
  ...F("jaw", ["m_mn", "c_b", "u1", "m_u1"], ["c_b", "j2", "u1"], ["j2", "u2", "u1"], ["m_u1", "u1", "u2", "m_u2"]),
  ...F("neck", ["m_u2", "u2", "n1", "m_nf"]),
];

// four-corner faces stated as two triangles: their corners are more than 2 mm off one plane on S
const SPLIT = [
  "f1 f2 h2 h1", "b_mid b_out f2 f1", "nb3 ns3 ns2 nb2", "nb2 ns2 ns1 nb1", "ns2 ck o_mid ns1", "ns3 nl ck ns2",
  "m_f f1 h1 m_h", "m_r1f m_h h1 r1a", "ck_o j1 sa2 sa1", "j1 j2 u2 sa2", "b1 k3 m_k m_b1", "k2 n2 n3 k3",
  "k3 m_k m_nb n3", "m_mn c_b u1 m_u1", "m_u1 u1 u2 m_u2",
].map((s) => new Set(s.split(" ")));
for (const f of FACES)
  if (f.v.length === 4 && SPLIT.some((s) => f.v.every((n) => s.has(n)))) f.split = true;

export const HEAD_TEMPLATE = { points: P, faces: FACES };
