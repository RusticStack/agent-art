// P7.10 face route: the morphs carried onto the head template, and their checks.
//
// Each morph's delta is read on the current base (its morph moved minus at rest) at the closest
// point to each template corner, by (triangle, barycentric), so mixes stay linear. The mouth line
// has two rows in one place: the upper row reads the base a little above the line (on the upper
// lip), the lower row a little below (on the lower lip), the pocket's back rows each with its own row;
// so jaw_open opens the mouth instead of stretching a lip. Lids are not carried: blink and gaze are
// rotations about the eye centres (head-eye.ts); the eye centres follow the mean of their lid ring.
import { posed } from "../soft/fixed/index.ts";
import { SurfaceGrid } from "../soft/remesh/closest.ts";
import type { TemplateMesh, Frame } from "./head-fit.ts";

type V3 = [number, number, number];
type Mesh = {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  morphs: { name: string }[];
};

/** Corners read above (+) or below (-) their place on the base, mm: the two rows of the mouth line. */
export const MOUTH_ROWS: Record<string, number> = {
  m_ut: 4,
  l_ut: 4,
  m_st: 5,
  l_sm: 5,
  m_stl: -7,
  l_sml: -7,
  m_lf: -6,
  l_lf: -6,
};
/** Morphs that open the mouth: only these read the two rows apart; every other morph moves both rows alike. */
export const MOUTH_OPENERS = ["jaw_open", "viseme_oo", "viseme_ee"];
/** Corners that move as another corner does (the mouth pocket's back with its row of the mouth line). */
export const MOUTH_COPY: Record<string, string> = {
  m_mb: "m_st",
  l_mb: "l_sm",
  m_mbl: "m_stl",
  l_mbl: "l_sml",
};
/** Morphs the template leaves to the eye rig (lid and gaze rotations). */
export const LID_MORPHS = [
  "blink_left",
  "blink_right",
  "squint_left",
  "squint_right",
];

export interface Carried {
  names: string[];
  /** Per morph, a delta per template corner (metres, 3 per corner). */
  deltas: Record<string, Float64Array>;
  /** Per morph, the eye centres' deltas (left, right). */
  eyes: Record<string, { L: V3; R: V3 }>;
  lines: string[];
}

export function carryMorphs(
  m: TemplateMesh,
  base: Mesh,
  fr: Frame,
  only?: string[],
): Carried {
  const BP = base.positions,
    BT = base.triangles;
  const k = fr.scale / 1000;
  // the head of the base: triangles above the shoulders
  const low = fr.eye[1] - 0.2 * fr.scale;
  const head = (t: number) =>
    [0, 1, 2].every((q) => BP[BT[t * 3 + q] * 3 + 1] > low);
  const grid = new SurfaceGrid(
    BP as Float64Array,
    BT as Uint32Array,
    head,
    0.01,
  );
  const n = m.P.length / 3;
  const bare = (nm: string) => nm.replace(/^R\./, "");
  const readsAt = (rows: boolean) =>
    Array.from({ length: n }, (_, i) => {
      const dy = rows ? (MOUTH_ROWS[bare(m.names[i])] ?? 0) * k : 0;
      return grid.closest([m.P[i * 3], m.P[i * 3 + 1] + dy, m.P[i * 3 + 2]]);
    });
  const apart = readsAt(true),
    together = readsAt(false);
  const idx = new Map(m.names.map((nm, i) => [nm, i]));
  const names = base.morphs
    .map((x) => x.name)
    .filter((x) => !LID_MORPHS.includes(x) && (!only || only.includes(x)));
  const deltas: Record<string, Float64Array> = {},
    eyes: Record<string, { L: V3; R: V3 }> = {};
  const lines: string[] = [];
  for (const name of names) {
    const P1 = posed(base as never, { [name]: 1 }) as Float64Array;
    const d = new Float64Array(n * 3);
    let most = 0;
    (MOUTH_OPENERS.includes(name) ? apart : together).forEach((c, i) => {
      for (let q = 0; q < 3; q++) {
        let x = 0;
        for (let j = 0; j < 3; j++) {
          const u = BT[c.face * 3 + j];
          x += c.bary[j] * (P1[u * 3 + q] - BP[u * 3 + q]);
        }
        d[i * 3 + q] = x;
      }
      most = Math.max(most, Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]));
    });
    for (const [nm, a] of Object.entries(MOUTH_COPY))
      for (const side of nm.startsWith("m_") ? [""] : ["", "R."]) {
        const i = idx.get(side + nm),
          ia = idx.get(a.startsWith("m_") ? a : side + a);
        if (i === undefined || ia === undefined) continue;
        for (let q = 0; q < 3; q++) d[i * 3 + q] = d[ia * 3 + q];
      }
    // midline corners stay on the midline for a symmetric morph
    const ring = (side: string): V3 => {
      const ids = ["e_in", "e_u1", "e_u2", "e_out", "e_l2", "e_l1"].map((x) =>
        idx.get(side + x)!,
      );
      return [0, 1, 2].map(
        (q) => ids.reduce((s, i) => s + d[i * 3 + q], 0) / ids.length,
      ) as V3;
    };
    deltas[name] = d;
    eyes[name] = { L: ring(""), R: ring("R.") };
    lines.push(`${name} ${(most * 1000).toFixed(1)} mm`);
  }
  return {
    names,
    deltas,
    eyes,
    lines: [
      `carried ${names.length} morphs onto ${n} corners (largest move): ${lines.join(", ")}`,
    ],
  };
}

/** Template corners and eye centres for a mix of morph weights. */
export function mixed(
  m: TemplateMesh,
  c: Carried,
  w: Record<string, number>,
): { P: Float64Array; eyes: { L: V3; R: V3 } } {
  const P = Float64Array.from(m.P);
  const eyes = { L: [...m.eyes.L] as V3, R: [...m.eyes.R] as V3 };
  for (const [name, x] of Object.entries(w)) {
    const d = c.deltas[name];
    if (!d || !x) continue;
    for (let i = 0; i < P.length; i++) P[i] += x * d[i];
    for (const s of ["L", "R"] as const)
      for (let q = 0; q < 3; q++) eyes[s][q] += x * c.eyes[name][s][q];
  }
  return { P, eyes };
}

export interface MorphCheck {
  name: string;
  /** Largest turn inside one stated plane (degrees), flipped triangles, mouth gap (mm), lip plane area change (largest, share). */
  planeTurn: number;
  flipped: number;
  mouthGap: number;
  lipArea: number;
}

export function morphCheck(
  m: TemplateMesh,
  P: ArrayLike<number>,
  name: string,
): MorphCheck {
  const nt = m.T.length / 3;
  const nrm = (Q: ArrayLike<number>, t: number): V3 => {
    const a = m.T[t * 3],
      b = m.T[t * 3 + 1],
      c = m.T[t * 3 + 2];
    const u = [
      Q[b * 3] - Q[a * 3],
      Q[b * 3 + 1] - Q[a * 3 + 1],
      Q[b * 3 + 2] - Q[a * 3 + 2],
    ];
    const v = [
      Q[c * 3] - Q[a * 3],
      Q[c * 3 + 1] - Q[a * 3 + 1],
      Q[c * 3 + 2] - Q[a * 3 + 2],
    ];
    return [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
  };
  const ang = (a: V3, b: V3) =>
    (Math.acos(
      Math.max(
        -1,
        Math.min(
          1,
          (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) /
            (Math.hypot(...a) * Math.hypot(...b) || 1),
        ),
      ),
    ) *
      180) /
    Math.PI;
  let flipped = 0,
    planeTurn = 0,
    lipArea = 0;
  const first = new Map<number, V3>();
  for (let t = 0; t < nt; t++) {
    const n0 = nrm(m.P, t),
      n1 = nrm(P, t);
    if (ang(n0, n1) > 90) flipped++;
    const pl = m.planeOf[t];
    // a triangle with no area at rest (the mouth pocket's back wall) has no plane to keep
    if (pl >= 0 && Math.hypot(...n0) > 1e-12) {
      const f = first.get(pl);
      if (f) planeTurn = Math.max(planeTurn, ang(f, n1));
      else first.set(pl, n1);
    }
    if (/^lip_(u|l)$/.test(m.zone[t])) {
      const a0 = Math.hypot(...n0),
        a1 = Math.hypot(...n1);
      if (a0 > 0) lipArea = Math.max(lipArea, Math.abs(a1 / a0 - 1));
    }
  }
  const at = (nm: string) => {
    const i = m.names.indexOf(nm);
    return [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  };
  const a = at("m_st"),
    b = at("m_stl");
  return {
    name,
    planeTurn: +planeTurn.toFixed(1),
    flipped,
    mouthGap: +(
      Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000
    ).toFixed(1),
    lipArea: +lipArea.toFixed(2),
  };
}
