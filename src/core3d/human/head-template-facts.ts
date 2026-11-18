// P7.10 face route: the pass checks of the stated head template (plane counts per feature, facet
// sizes, flatness, tone of the dark planes over the lit ones under the proof key light, bridge width,
// profile, skull). Read beside the target; see handover P7.10.
import type { TemplateMesh, Frame } from "./head-fit.ts";

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export const FACE_ZONES = [
  "forehead",
  "nose",
  "nostril",
  "socket",
  "lid_u",
  "lid",
  "lid_l",
  "cheek",
  "lip_skin",
  "lip_u",
  "lip_l",
  "chin",
];
/** The proof renderer's key light seen from the front (render.ts: -0.5 r + 0.55 u + 0.7 f). */
const KEY = norm([-0.5, 0.55, 0.7]);
/** The profile corners from the hairline to the chin. */
const PROFILE = [
  "m_h",
  "m_f",
  "m_g",
  "nb1",
  "nb2",
  "nb3",
  "nt",
  "nc",
  "m_sn",
  "m_ul",
  "m_ut",
  "m_st",
  "m_lf",
  "m_ll",
  "m_su",
  "m_pg",
  "m_mn",
];

export interface TemplateFacts {
  planes: { nose: number; eye: number; lips: number; face: number };
  triangles: { face: number; head: number };
  /** Facet size on the face, % of head height (side of a square of twice the area). */
  facet: {
    median: number;
    largest: number;
    smallest: number;
    smallestOffLid: number;
  };
  flat: { turn: number; moveMm: number };
  tone: {
    roofOverForehead: number;
    undersideOverBridge: number;
    upperOverLower: number;
    underLipOverLower: number;
  };
  bridgeMm: number[];
  profile: { corners: number; chordOffMm: number };
  skull: { concave: number; centreToSMm: [number, number] };
  smallestAngle: number;
  lines: string[];
}

/**
 * @param surfaceDistance distance (m) from a point to S, for the profile chords and skull facets.
 */
export function headTemplateFacts(
  m: TemplateMesh,
  fr: Frame,
  surfaceDistance: (p: V3) => number,
): TemplateFacts {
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
    // the mouth pocket's back wall has no area at rest: no angle to count
    if (A[t] < 1e-12) continue;
    for (let k = 0; k < 3; k++) {
      const a = norm(sub(p[(k + 1) % 3], p[k])),
        b = norm(sub(p[(k + 2) % 3], p[k]));
      smallestAngle = Math.min(
        smallestAngle,
        (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI,
      );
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
  const find = (x: number): number =>
    par[x] === x ? x : (par[x] = find(par[x]));
  const edgeTurn = new Map<string, number>();
  for (const [key, ts] of em)
    if (ts.length === 2) {
      const d =
        (Math.acos(Math.max(-1, Math.min(1, dot(N[ts[0]], N[ts[1]])))) * 180) /
        Math.PI;
      edgeTurn.set(key, d);
      if (d < 8 && m.zone[ts[0]] === m.zone[ts[1]])
        par[find(ts[0])] = find(ts[1]);
    }
  const left = (t: number) => C[t][0] > -1e-6;
  const count = (zones: string[], oneSide: boolean) =>
    new Set(
      [...Array(nt).keys()]
        .filter((t) => zones.includes(m.zone[t]) && (!oneSide || left(t)))
        .map(find),
    ).size;
  const planes = {
    nose: count(["nose", "nostril"], false),
    eye: count(["socket", "lid_u", "lid", "lid_l"], true),
    lips: count(["lip_u", "lip_l"], false),
    face: count(FACE_ZONES, false),
  };
  const faceT = [...Array(nt).keys()].filter((t) =>
    FACE_ZONES.includes(m.zone[t]),
  );
  const sz = (ts: number[]) =>
    ts.map((t) => (Math.sqrt(2 * A[t]) / HH) * 100).sort((a, b) => a - b);
  const small = [...Array(nt).keys()]
    .filter((t) => !/^(lid|lid_l)$/.test(m.zone[t]) && C[t][0] > -1e-6)
    .map((t) => ({ t, s: (Math.sqrt(2 * A[t]) / HH) * 100 }))
    .sort((a, b) => a.s - b.s)
    .slice(0, 8)
    .map(
      ({ t, s }) =>
        `${[0, 1, 2].map((k) => m.names[m.T[t * 3 + k]]).join("/")} ${s.toFixed(1)}`,
    );
  const fs = sz(faceT),
    fsOff = sz(faceT.filter((t) => !/^(lid|lid_l)$/.test(m.zone[t])));
  // tone under the key light, area-weighted (left side), as the proof renderer shades
  const has = (t: number, names: string[]) =>
    names.every((n) => [0, 1, 2].some((k) => m.names[m.T[t * 3 + k]] === n));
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
  // the socket roof: the planes from the brow's middle corner down to the lid crease
  const roof = (t: number) =>
    m.zone[t] === "socket" &&
    left(t) &&
    has(t, ["b_mid"]) &&
    ["lc1", "lc2"].some((n) => has(t, [n]));
  const forehead = (t: number) =>
    m.zone[t] === "forehead" &&
    C[t][1] < fr.eye[1] + 0.045 * fr.scale &&
    left(t);
  const bridge = (t: number) =>
    m.zone[t] === "nose" &&
    ["nb1", "nb2", "nb3", "R.nb1", "R.nb2", "R.nb3"].filter((n) => has(t, [n]))
      .length >= 3;
  const underLip = any([
    ["m_ll", "l_lm", "m_su"],
    ["l_lm", "c_s", "m_su"],
  ]);
  const r2 = (x: number) => +x.toFixed(2);
  const tone = {
    roofOverForehead: r2(shade(roof) / shade(forehead)),
    undersideOverBridge: r2(shade(z("nostril")) / shade(bridge)),
    upperOverLower: r2(shade(z("lip_u")) / shade(z("lip_l"))),
    underLipOverLower: r2(shade(underLip) / shade(z("lip_l"))),
  };
  const bridgeMm = ["nb1", "nb2", "nb3"].map(
    (n) => +(Math.abs(at(n)[0]) * 2000).toFixed(1),
  );
  let chordOff = 0;
  for (let i = 0; i + 1 < PROFILE.length; i++) {
    const a = at(PROFILE[i]),
      b = at(PROFILE[i + 1]);
    const mid: V3 = [0, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    chordOff = Math.max(chordOff, surfaceDistance(mid));
  }
  // skull: concave edges over 2 degrees above the brow (both ends over eye + 25 mm), facet centres to S
  let concave = 0;
  const concaveAt: string[] = [];
  for (const [key, ts] of em) {
    if (
      ts.length !== 2 ||
      !ts.every((t) => /^(scalp|forehead)$/.test(m.zone[t]))
    )
      continue;
    const [a, b] = key.split(",").map(Number);
    if (Math.min(V(a)[1], V(b)[1]) < fr.eye[1] + 0.025 * fr.scale) continue;
    const far = [0, 1, 2]
      .map((k) => m.T[ts[1] * 3 + k])
      .find((v) => v !== a && v !== b)!;
    if (
      (edgeTurn.get(key) ?? 0) > 2 &&
      dot(N[ts[0]], sub(V(far), V(a))) > 1e-9
    ) {
      concave++;
      if (V(a)[0] + V(b)[0] >= 0)
        concaveAt.push(
          `${m.names[a]}-${m.names[b]} ${(edgeTurn.get(key) ?? 0).toFixed(1)}`,
        );
    }
  }
  const scalpT = [...Array(nt).keys()].filter((t) => m.zone[t] === "scalp");
  const dS = scalpT
    .map((t) => surfaceDistance(C[t]) * 1000)
    .sort((a, b) => a - b);
  const farS = scalpT
    .filter((t) => C[t][0] > -1e-6)
    .map((t) => ({ t, d: surfaceDistance(C[t]) * 1000 }))
    .sort((a, b) => b.d - a.d)
    .slice(0, 5)
    .map(
      ({ t, d }) =>
        `${[0, 1, 2].map((k) => m.names[m.T[t * 3 + k]]).join("/")} ${d.toFixed(1)}`,
    );
  const facts: TemplateFacts = {
    planes,
    triangles: { face: faceT.length, head: nt },
    facet: {
      median: r2(fs[Math.floor(fs.length / 2)]),
      largest: r2(fs[fs.length - 1]),
      smallest: r2(fs[0]),
      smallestOffLid: r2(fsOff[0]),
    },
    flat: { turn: r2(m.flatTurn), moveMm: r2(m.flatMove * 1000) },
    tone,
    bridgeMm,
    profile: { corners: PROFILE.length, chordOffMm: r2(chordOff * 1000) },
    skull: {
      concave,
      centreToSMm: [r2(dS[Math.floor(dS.length * 0.9)]), r2(dS[dS.length - 1])],
    },
    smallestAngle: +smallestAngle.toFixed(1),
    lines: [],
  };
  facts.lines.push(
    `template head: ${nt} triangles (face ${faceT.length}); planes nose ${planes.nose}, one eye with socket ${planes.eye}, lips ${planes.lips}, face ${planes.face}; facet % head height median ${facts.facet.median} largest ${facts.facet.largest} smallest ${facts.facet.smallest} (off the lid ${facts.facet.smallestOffLid}); flat within ${facts.flat.turn} deg, moved ${facts.flat.moveMm} mm; tone roof/forehead ${tone.roofOverForehead}, underside/bridge ${tone.undersideOverBridge}, upper/lower lip ${tone.upperOverLower}, under lip/lower lip ${tone.underLipOverLower}; bridge ${bridgeMm.join("/")} mm; profile ${PROFILE.length} corners, chords off S at most ${facts.profile.chordOffMm} mm; skull ${concave} concave, facet centres to S p90 ${facts.skull.centreToSMm[0]} max ${facts.skull.centreToSMm[1]} mm; smallest angle ${facts.smallestAngle} deg`,
  );
  const big = faceT
    .filter((t) => C[t][0] > -1e-6)
    .sort((a, b) => A[b] - A[a])
    .slice(0, 4)
    .map(
      (t) =>
        `${[0, 1, 2].map((k) => m.names[m.T[t * 3 + k]]).join("/")} ${((Math.sqrt(2 * A[t]) / HH) * 100).toFixed(1)}`,
    );
  let thin = "";
  let thinA = 180;
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3 && A[t] >= 1e-12; k++) {
      const p0 = V(m.T[t * 3 + k]),
        a = norm(sub(V(m.T[t * 3 + ((k + 1) % 3)]), p0)),
        b = norm(sub(V(m.T[t * 3 + ((k + 2) % 3)]), p0));
      const ang =
        (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI;
      if (ang < thinA)
        ((thinA = ang),
          (thin = [0, 1, 2].map((q) => m.names[m.T[t * 3 + q]]).join("/")));
    }
  facts.lines.push(
    `smallest facets off the lid (left): ${small.join(", ")}; largest on the face: ${big.join(", ")}; smallest angle at ${thin}; concave skull edges: ${concaveAt.join(", ") || "none"}; skull facets farthest from S: ${farS.join(", ")}`,
  );
  return facts;
}

import { eyeball, poseLids, LID_RING, type EyePose } from "./head-eye.ts";

export interface EyeState {
  name: string;
  /** Ball faces showing between the lids (each at least 3 % of the opening), iris share of the ball's visible area. */
  faces: number;
  irisShare: number;
  /** mm² inside the lid ring showing a back face or nothing; mm² of ball showing in front of skin (any head face but the lid's edge band). */
  gap: number;
  poke: number;
  /** Opening (mm²) inside the lid ring, as seen. */
  opening: number;
}

/**
 * The eye seen along `view` (toward the camera), left eye: the head template in a lid pose with
 * both eyeballs in that gaze, rasterised at 0.05 mm; counts ball faces, gap and poke-through.
 */
export function eyeState(
  m: TemplateMesh,
  fr: Frame,
  name: string,
  pose: EyePose,
  view: V3 = [0, 0, 1],
): EyeState {
  const P = poseLids(m.P, m.names, m.eyes, pose);
  const ball = eyeball(m.eyes.L, fr.scale, pose.yaw ?? 0, pose.pitch ?? 0);
  const nH = P.length / 3;
  const allP = [...P, ...ball.P];
  const allT = [...m.T, ...ball.T.map((i) => i + nH)];
  const isBall = (t: number) => t >= m.T.length / 3;
  const f = norm(view);
  const r = norm(cross([0, 1, 0], f));
  const u = cross(f, r);
  const c = m.eyes.L;
  const px = 0.00005 * fr.scale;
  const W = 900;
  const proj = (i: number): [number, number, number] => {
    const p: V3 = [
      allP[i * 3] - c[0],
      allP[i * 3 + 1] - c[1],
      allP[i * 3 + 2] - c[2],
    ];
    return [dot(p, r) / px + W / 2, dot(p, u) / px + W / 2, dot(p, f)];
  };
  const depth = new Float64Array(W * W).fill(-Infinity);
  const id = new Int32Array(W * W).fill(-1);
  const front = new Uint8Array(W * W);
  // the nearest head face turned to the camera under each pixel (the ball left out)
  const hDepth = new Float64Array(W * W).fill(-Infinity);
  const hId = new Int32Array(W * W).fill(-1);
  const nt = allT.length / 3;
  for (let t = 0; t < nt; t++) {
    const [a, b, d] = [0, 1, 2].map((k) => proj(allT[t * 3 + k]));
    const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (Math.abs(area) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], d[0]))),
      x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], d[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], d[1]))),
      y1 = Math.min(W - 1, Math.ceil(Math.max(a[1], b[1], d[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const w0 = ((b[0] - x) * (d[1] - y) - (b[1] - y) * (d[0] - x)) / area,
          w1 = ((d[0] - x) * (a[1] - y) - (d[1] - y) * (a[0] - x)) / area,
          w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * d[2];
        const k = y * W + x;
        if (!isBall(t) && area > 0 && z > hDepth[k]) {
          hDepth[k] = z;
          hId[k] = t;
        }
        if (z > depth[k]) {
          depth[k] = z;
          id[k] = t;
          front[k] = area > 0 ? 1 : 0;
        }
      }
  }
  // the lid ring as a polygon in the picture
  const ring = LID_RING.map((n) => proj(m.names.indexOf(n)));
  const inside = (x: number, y: number) => {
    let s = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (
        ring[i][1] > y !== ring[j][1] > y &&
        x <
          ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) /
            (ring[j][1] - ring[i][1]) +
            ring[i][0]
      )
        s = !s;
    return s;
  };
  let open = 0,
    gap = 0,
    poke = 0,
    ballPx = 0,
    irisPx = 0;
  const per = new Map<number, number>();
  for (let y = 0; y < W; y++)
    for (let x = 0; x < W; x++) {
      const k = y * W + x;
      const inn = inside(x + 0.5, y + 0.5);
      const t = id[k];
      if (inn) {
        open++;
        if (t < 0 || !front[k]) gap++;
      }
      if (t >= 0 && isBall(t) && front[k]) {
        // poke-through: the ball in front of skin (any head face but the lid's edge band)
        const h = hId[k];
        if (h >= 0 && !/^(lid|lid_l)$/.test(m.zone[h])) poke++;
        if (inn) {
          ballPx++;
          if (ball.zone[t - m.T.length / 3] === "iris") irisPx++;
          per.set(t, (per.get(t) ?? 0) + 1);
        }
      }
    }
  // the two iris triangles are one face
  const faces = new Map<string, number>();
  for (const [t, n] of per) {
    const z = ball.zone[t - m.T.length / 3];
    const key =
      z === "iris" ? "iris" : String(Math.floor((t - m.T.length / 3) / 2));
    faces.set(key, (faces.get(key) ?? 0) + n);
  }
  const mm2 = (n: number) => +(n * (px * 1000) ** 2).toFixed(2);
  return {
    name,
    faces: [...faces.values()].filter((n) => n >= 0.03 * Math.max(open, 1))
      .length,
    irisShare: +(irisPx / Math.max(1, ballPx)).toFixed(2),
    gap: mm2(gap),
    poke: mm2(poke),
    opening: mm2(open),
  };
}

export const EYE_STATES: [string, EyePose, V3][] = [
  ["open", {}, [0, 0, 1]],
  ["half", { blink: 0.5 }, [0, 0, 1]],
  ["closed", { blink: 1 }, [0, 0, 1]],
  ["look left", { yaw: 0.4 }, [0, 0, 1]],
  ["look right", { yaw: -0.4 }, [0, 0, 1]],
  ["look up", { pitch: 0.3 }, [0, 0, 1]],
  ["look down", { pitch: -0.3 }, [0, 0, 1]],
  ["open, 3/4", {}, [0.57, 0.1, 0.82]],
  ["look left, 3/4", { yaw: 0.4 }, [0.57, 0.1, 0.82]],
  ["open, from below", {}, [0, -0.5, 0.87]],
];

export function eyeLines(
  m: TemplateMesh,
  fr: Frame,
): { states: EyeState[]; line: string } {
  const states = EYE_STATES.map(([n, p, v]) => eyeState(m, fr, n, p, v));
  return {
    states,
    line:
      "eye (left): " +
      states
        .map(
          (s) =>
            `${s.name}: ${s.faces} faces, iris ${s.irisShare}, opening ${s.opening} mm2, gap ${s.gap}, poke ${s.poke}`,
        )
        .join("; "),
  };
}
