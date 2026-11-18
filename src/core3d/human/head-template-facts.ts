// P7.10 face route: the pass checks of the stated head template (plane counts per feature, facet
// sizes, flatness, tone of the dark planes over the lit ones under the proof key light, bridge width,
// profile, skull). Read beside the target; see handover P7.10.
import type { TemplateMesh, Frame } from "./head-fit.ts";

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export const FACE_ZONES = ["forehead", "nose", "nostril", "socket", "lid", "eye", "cheek", "lip_skin", "lip_u", "lip_l", "chin"];
/** The proof renderer's key light seen from the front (render.ts: -0.5 r + 0.55 u + 0.7 f). */
const KEY = norm([-0.5, 0.55, 0.7]);
/** The profile corners from the hairline to the chin. */
const PROFILE = ["m_h", "m_f", "m_g", "nb1", "nb2", "nb3", "nt", "nc", "m_sn", "m_ul", "m_st", "m_ll", "m_su", "m_pg", "m_mn"];

export interface TemplateFacts {
  planes: { nose: number; eye: number; lips: number; face: number };
  triangles: { face: number; head: number };
  /** Facet size on the face, % of head height (side of a square of twice the area). */
  facet: { median: number; largest: number; smallest: number; smallestOffLid: number };
  flat: { turn: number; moveMm: number };
  tone: { roofOverForehead: number; undersideOverBridge: number; upperOverLower: number; underLipOverLower: number };
  bridgeMm: number[];
  profile: { corners: number; chordOffMm: number };
  skull: { concave: number; centreToSMm: [number, number] };
  smallestAngle: number;
  lines: string[];
}

/**
 * @param surfaceDistance distance (m) from a point to S, for the profile chords and skull facets.
 */
export function headTemplateFacts(m: TemplateMesh, fr: Frame, surfaceDistance: (p: V3) => number): TemplateFacts {
  const V = (i: number): V3 => [m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]];
  const at = (n: string) => V(m.names.indexOf(n));
  const nt = m.T.length / 3;
  const HH = 0.2072 * fr.scale;
  const N: V3[] = [],
    A: number[] = [],
    C: V3[] = [];
  let smallestAngle = 180;
  for (let t = 0; t < nt; t++) {
    const p = [0, 1, 2].map((k) => V(m.T[t * 3 + k]));
    const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    A.push(Math.hypot(...n) / 2);
    N.push(norm(n));
    C.push([0, 1, 2].map((k) => (p[0][k] + p[1][k] + p[2][k]) / 3) as V3);
    for (let k = 0; k < 3; k++) {
      const a = norm(sub(p[(k + 1) % 3], p[k])),
        b = norm(sub(p[(k + 2) % 3], p[k]));
      smallestAngle = Math.min(smallestAngle, (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI);
    }
  }
  // planes: triangles joined across edges that turn under 8 degrees, counted per feature (left side)
  const em = new Map<string, number[]>();
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.T[t * 3 + k],
        b = m.T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      (em.get(key) ?? em.set(key, []).get(key)!).push(t);
    }
  const par = Array.from({ length: nt }, (_, i) => i);
  const find = (x: number): number => (par[x] === x ? x : (par[x] = find(par[x])));
  const edgeTurn = new Map<string, number>();
  for (const [key, ts] of em)
    if (ts.length === 2) {
      const d = (Math.acos(Math.max(-1, Math.min(1, dot(N[ts[0]], N[ts[1]])))) * 180) / Math.PI;
      edgeTurn.set(key, d);
      if (d < 8 && m.zone[ts[0]] === m.zone[ts[1]]) par[find(ts[0])] = find(ts[1]);
    }
  const left = (t: number) => C[t][0] > -1e-6;
  const count = (zones: string[], oneSide: boolean) =>
    new Set([...Array(nt).keys()].filter((t) => zones.includes(m.zone[t]) && (!oneSide || left(t))).map(find)).size;
  const planes = {
    nose: count(["nose", "nostril"], false),
    eye: count(["socket", "lid", "eye"], true),
    lips: count(["lip_u", "lip_l"], false),
    face: count(FACE_ZONES, false),
  };
  const faceT = [...Array(nt).keys()].filter((t) => FACE_ZONES.includes(m.zone[t]));
  const sz = (ts: number[]) => ts.map((t) => (Math.sqrt(2 * A[t]) / HH) * 100).sort((a, b) => a - b);
  const fs = sz(faceT),
    fsOff = sz(faceT.filter((t) => !/^(lid|eye)$/.test(m.zone[t])));
  // tone under the key light, area-weighted (left side), as the proof renderer shades
  const has = (t: number, names: string[]) => names.every((n) => [0, 1, 2].some((k) => m.names[m.T[t * 3 + k]] === n));
  const any = (sets: string[][]) => (t: number) => sets.some((s) => has(t, s));
  const shade = (pred: (t: number) => boolean) => {
    let s = 0,
      a = 0;
    for (let t = 0; t < nt; t++)
      if (pred(t)) {
        s += A[t] * (0.32 + 0.75 * Math.max(0, dot(N[t], KEY)));
        a += A[t];
      }
    return a ? s / a : NaN;
  };
  const z = (name: string) => (t: number) => m.zone[t] === name;
  const roof = any([["b_in", "b_mid", "e_u1"], ["b_mid", "e_u2", "e_u1"], ["b_mid", "b_out", "e_u2"]]);
  const forehead = (t: number) => m.zone[t] === "forehead" && C[t][1] < fr.eye[1] + 0.045 * fr.scale && left(t);
  const bridge = (t: number) => m.zone[t] === "nose" && ["nb1", "nb2", "nb3", "R.nb1", "R.nb2", "R.nb3"].filter((n) => has(t, [n])).length >= 3;
  const underLip = any([["m_ll", "l_lm", "m_su"], ["l_lm", "c_s", "m_su"]]);
  const r2 = (x: number) => +x.toFixed(2);
  const tone = {
    roofOverForehead: r2(shade(roof) / shade(forehead)),
    undersideOverBridge: r2(shade(z("nostril")) / shade(bridge)),
    upperOverLower: r2(shade(z("lip_u")) / shade(z("lip_l"))),
    underLipOverLower: r2(shade(underLip) / shade(z("lip_l"))),
  };
  const bridgeMm = ["nb1", "nb2", "nb3"].map((n) => +(Math.abs(at(n)[0]) * 2000).toFixed(1));
  let chordOff = 0;
  for (let i = 0; i + 1 < PROFILE.length; i++) {
    const a = at(PROFILE[i]),
      b = at(PROFILE[i + 1]);
    const mid: V3 = [0, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    chordOff = Math.max(chordOff, surfaceDistance(mid));
  }
  // skull: concave edges over 2 degrees above the brow (y over eye + 25 mm), facet centres to S
  let concave = 0;
  for (const [key, ts] of em) {
    if (ts.length !== 2 || !ts.every((t) => /^(scalp|forehead)$/.test(m.zone[t]))) continue;
    const [a, b] = key.split(",").map(Number);
    if ((V(a)[1] + V(b)[1]) / 2 < fr.eye[1] + 0.025 * fr.scale) continue;
    const far = [0, 1, 2].map((k) => m.T[ts[1] * 3 + k]).find((v) => v !== a && v !== b)!;
    if ((edgeTurn.get(key) ?? 0) > 2 && dot(N[ts[0]], sub(V(far), V(a))) > 1e-9) concave++;
  }
  const dS = [...Array(nt).keys()].filter((t) => m.zone[t] === "scalp").map((t) => surfaceDistance(C[t]) * 1000).sort((a, b) => a - b);
  const facts: TemplateFacts = {
    planes,
    triangles: { face: faceT.length, head: nt },
    facet: { median: r2(fs[Math.floor(fs.length / 2)]), largest: r2(fs[fs.length - 1]), smallest: r2(fs[0]), smallestOffLid: r2(fsOff[0]) },
    flat: { turn: r2(m.flatTurn), moveMm: r2(m.flatMove * 1000) },
    tone,
    bridgeMm,
    profile: { corners: PROFILE.length, chordOffMm: r2(chordOff * 1000) },
    skull: { concave, centreToSMm: [r2(dS[Math.floor(dS.length * 0.9)]), r2(dS[dS.length - 1])] },
    smallestAngle: +smallestAngle.toFixed(1),
    lines: [],
  };
  facts.lines.push(
    `template head: ${nt} triangles (face ${faceT.length}); planes nose ${planes.nose}, one eye with socket ${planes.eye}, lips ${planes.lips}, face ${planes.face}; facet % head height median ${facts.facet.median} largest ${facts.facet.largest} smallest ${facts.facet.smallest} (off the lid ${facts.facet.smallestOffLid}); flat within ${facts.flat.turn} deg, moved ${facts.flat.moveMm} mm; tone roof/forehead ${tone.roofOverForehead}, underside/bridge ${tone.undersideOverBridge}, upper/lower lip ${tone.upperOverLower}, under lip/lower lip ${tone.underLipOverLower}; bridge ${bridgeMm.join("/")} mm; profile ${PROFILE.length} corners, chords off S at most ${facts.profile.chordOffMm} mm; skull ${concave} concave, facet centres to S p90 ${facts.skull.centreToSMm[0]} max ${facts.skull.centreToSMm[1]} mm; smallest angle ${facts.smallestAngle} deg`,
  );
  return facts;
}
