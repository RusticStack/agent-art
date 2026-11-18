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
  m_st: 4,
  l_sm: 4,
  l_um: 4,
  m_stl: -7,
  l_sml: -7,
  m_lf: -7,
  l_lm: -5,
};
/** Morphs that open the mouth: only these read the two rows apart; every other morph moves both rows alike. */
export const MOUTH_OPENERS = ["jaw_open", "viseme_oo", "viseme_ee"];
/** Openers that also shape the lips (spread, round): each lip by its own area-keeping map. */
export const MOUTH_VISEMES = ["viseme_oo", "viseme_ee"];
/** Corners that move as another corner does (the mouth pocket's back with its row of the mouth line). */
export const MOUTH_COPY: Record<string, string> = {
  m_mb: "m_st",
  l_mb: "l_sm",
  m_mbl: "m_stl",
  l_mbl: "l_sml",
};
/** The corners of each lip: each lip moves as one rigid piece (the best rigid fit of its corners' reads),
 * so its planes keep their shape and area; the mouth corner between them takes the read of the base
 * (the corner has a lower twin in its place: an opener parts them, the skin wedge to mc opens). */
export const UPPER_LIP = [
  "m_ul",
  "l_pk",
  "l_um",
  "m_ut",
  "m_st",
  "l_sm",
  "l_c",
];
export const LOWER_LIP = ["m_stl", "l_sml", "l_lm", "m_lf", "m_ll", "l_cl"];
/** Corners that move with another for every morph but the openers (the mouth corner's lower twin). */
export const CORNER_TWIN: Record<string, string> = { l_cl: "l_c" };
/** Expressions that pull the mouth corners: each lip half follows its corner by one area-keeping
 * affine map (stretched toward the corner, sheared with it, thinned by the same factor), so every lip
 * plane keeps its area. */
export const LIP_EXPRESSIONS = ["smile", "frown", "lips_press"];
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
    if (!MOUTH_OPENERS.includes(name))
      for (const [nm, a] of Object.entries(CORNER_TWIN))
        for (const s of ["", "R."]) {
          const i = idx.get(s + nm),
            ia = idx.get(s + a);
          if (i !== undefined && ia !== undefined)
            for (let q = 0; q < 3; q++) d[i * 3 + q] = d[ia * 3 + q];
        }
    // an opener: each lip rigid, the corner split between them
    const group = (ns: string[]) =>
      ns
        .flatMap((x) => (x.startsWith("m_") ? [x] : [x, "R." + x]))
        .map((x) => idx.get(x)!)
        .filter((i) => i !== undefined);
    // the lips as area-keeping maps: per lip half a stretch toward its corner, the midline's move
    // and the corner's; an expression keeps both lips on one midline move (the mouth line stays
    // shut), a viseme gives each lip its own (it parts them) and the corner rows their own reads
    const meanOf = (mids: number[]): V3 =>
      [0, 1, 2].map(
        (q) => mids.reduce((s, i) => s + d[i * 3 + q], 0) / mids.length,
      ) as V3;
    const lipMap = (
      lip: string[],
      mids: number[],
      corner: string,
      dmSet?: V3,
    ) => {
      const dm: V3 = dmSet ?? meanOf(mids);
      const y0 = m.P[idx.get("m_st")! * 3 + 1],
        z0 = m.P[idx.get("m_st")! * 3 + 2];
      const dc0 = new Map<string, V3>();
      for (const s of ["", "R."]) {
        const ic = idx.get(s + corner)!;
        dc0.set(s, [d[ic * 3], d[ic * 3 + 1], d[ic * 3 + 2]]);
      }
      const seen = new Set<number>();
      for (const s of ["", "R."]) {
        const ic = idx.get(s + corner)!;
        const xc = m.P[ic * 3];
        const dc = dc0.get(s)!;
        const sx = 1 + (dc[0] - dm[0]) / xc;
        for (const nm of lip) {
          const i = idx.get(nm.startsWith("m_") ? nm : s + nm);
          if (i === undefined || seen.has(i)) continue;
          seen.add(i);
          const x = m.P[i * 3],
            y = m.P[i * 3 + 1];
          const t = nm.startsWith("m_") ? 0 : x / xc;
          d[i * 3] = dm[0] + t * (dc[0] - dm[0]);
          d[i * 3 + 1] = dm[1] + t * (dc[1] - dm[1]) + (y - y0) * (1 / sx - 1);
          // no shear in depth; thinned in depth too, so a roll facing down keeps its area as well
          d[i * 3 + 2] = dm[2] + (m.P[i * 3 + 2] - z0) * (1 / sx - 1);
        }
      }
      return dm;
    };
    const midsOf = (ns: string[]) =>
      ns.filter((x) => x.startsWith("m_")).map((x) => idx.get(x)!);
    if (LIP_EXPRESSIONS.includes(name)) {
      const mids = midsOf([...UPPER_LIP, ...LOWER_LIP]);
      for (const lip of [UPPER_LIP, LOWER_LIP]) lipMap(lip, mids, "l_c");
    } else if (MOUTH_VISEMES.includes(name)) {
      // the mouth pocket's back rows ride on their lip's map (a copy of the front row would cross the corner)
      // the lower lip never rises over the upper (the pocket's thin back band would turn over)
      const du = meanOf(midsOf(UPPER_LIP)),
        dl = meanOf(midsOf(LOWER_LIP));
      if (dl[1] > du[1]) du[1] = dl[1] = (du[1] + dl[1]) / 2;
      lipMap([...UPPER_LIP, "m_mb", "l_mb"], [], "l_c", du);
      lipMap([...LOWER_LIP, "m_mbl", "l_mbl"], [], "l_cl", dl);
      // the skin just outside the corner goes with the corner (between its two rows)
      for (const s of ["", "R."]) {
        const i = idx.get(s + "mc")!,
          a = idx.get(s + "l_c")!,
          b = idx.get(s + "l_cl")!;
        for (let q = 0; q < 3; q++)
          d[i * 3 + q] = (d[a * 3 + q] + d[b * 3 + q]) / 2;
      }
    } else if (MOUTH_OPENERS.includes(name)) {
      // each lip moves as one piece: its corners' mean move (a translation stays exact at every
      // weight, so a half-open mouth keeps its lips too); the skin just outside the corner (mc)
      // goes with the lower lip, so the chin below the corner never turns over
      shift(d, group(UPPER_LIP));
      const lo = shift(d, group(LOWER_LIP));
      for (const s of ["", "R."]) {
        const i = idx.get(s + "mc")!;
        for (let q = 0; q < 3; q++) d[i * 3 + q] = lo[q];
      }
    }
    if (!MOUTH_VISEMES.includes(name))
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

/** Sets the deltas of corners `ids` to their mean; returns it. */
function shift(d: Float64Array, ids: number[]): V3 {
  const s: V3 = [0, 0, 0];
  for (const i of ids)
    for (let q = 0; q < 3; q++) s[q] += d[i * 3 + q] / ids.length;
  for (const i of ids) for (let q = 0; q < 3; q++) d[i * 3 + q] = s[q];
  return s;
}

/** 3x3 rotation nearest to M (polar decomposition by Higham's iteration). */
function nearestRotation(M: number[]): number[] {
  let R = M.slice();
  for (let it = 0; it < 30; it++) {
    const [a, b, c, d, e, f, g, h, k] = R;
    const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-18) break;
    // inverse transpose
    const it_ = [
      (e * k - f * h) / det,
      -(d * k - f * g) / det,
      (d * h - e * g) / det,
      -(b * k - c * h) / det,
      (a * k - c * g) / det,
      -(a * h - b * g) / det,
      (b * f - c * e) / det,
      -(a * f - c * d) / det,
      (a * e - b * d) / det,
    ];
    R = R.map((x, j) => (x + it_[j]) / 2);
  }
  return R;
}

/**
 * Replaces the deltas of corners `ids` by the best rigid motion of their reads (Kabsch), and returns
 * that motion for other points.
 */
function rigid(
  P: ArrayLike<number>,
  d: Float64Array,
  ids: number[],
): (p: V3) => V3 {
  const n = ids.length;
  const c0: V3 = [0, 0, 0],
    c1: V3 = [0, 0, 0];
  for (const i of ids)
    for (let q = 0; q < 3; q++) {
      c0[q] += P[i * 3 + q] / n;
      c1[q] += (P[i * 3 + q] + d[i * 3 + q]) / n;
    }
  const H = new Array(9).fill(0);
  for (const i of ids)
    for (let r = 0; r < 3; r++)
      for (let s = 0; s < 3; s++)
        H[r * 3 + s] +=
          (P[i * 3 + s] + d[i * 3 + s] - c1[s]) * (P[i * 3 + r] - c0[r]);
  // H is sum (moved) (rest)^T laid out as H[r][s] = sum rest_r moved_s; the rotation is polar(H^T)
  const Ht = [H[0], H[3], H[6], H[1], H[4], H[7], H[2], H[5], H[8]];
  const R = nearestRotation(Ht);
  const f = (p: V3): V3 => {
    const x = [p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]];
    return [0, 1, 2].map(
      (r) =>
        c1[r] + R[r * 3] * x[0] + R[r * 3 + 1] * x[1] + R[r * 3 + 2] * x[2],
    ) as V3;
  };
  for (const i of ids) {
    const p = f([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    for (let q = 0; q < 3; q++) d[i * 3 + q] = p[q] - P[i * 3 + q];
  }
  return f;
}
