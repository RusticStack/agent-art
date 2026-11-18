// The scalp frame and the jaw frame of a base body (either sex, any morph): where hair and beards
// are stated. Everything is read from the body's landmarks on the positions given, so one hair
// statement fits female, male and every morphed person.
//
// Scalp coordinate (u, v): u is the azimuth round the head in degrees (0 the front, 90 the body's
// left, 180 the back, -90 the right); v runs from the crown (0) to the hairline (1) and past it
// (over 1: below the hairline). A scalp point is the body surface hit by a ray from the head centre
// at azimuth u and polar angle v x hairline(u), polar measured from straight up.
//
// The hairline is a stated closed curve through landmark-derived points: the front line, the
// temples, the sideburn, over and behind the ear, the nape. The body has no hairline, nape or
// sideburn landmark; they are derived here from crown, eyes, ear tops, chin and neck front.
//
// Jaw coordinate (a, e) for beards: azimuth a and elevation e (degrees) of a ray from a point behind
// the mouth inside the head; named levels (nose, mouth, lip, chin, under, cheek) are read off the
// landmarks.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import { landmarkAt, regionFaces } from "../../soft/fixed/index.ts";
import {
  type V3,
  add,
  sub,
  scl,
  dot,
  cross,
  norm,
  len,
  pt,
  rayTri,
  closestTri,
  clamp,
  DEG,
} from "./vec.ts";

export interface HairlineSpec {
  /** Front line above the eye line, metres (default 0.37 of the head height: about 71 mm female, 77 mm male). */
  front?: number;
  /** How far the temple corners sit back of the front line, metres (default 0.006; 0.02 is a receding M). */
  temples?: number;
  /** Sideburn: how far it reaches below the ear top, metres (default 0.012 female, 0.028 male). */
  sideburn?: number;
  /** Nape line below the ear top, metres (default 0.06). */
  nape?: number;
  /** Clearance of the line above the ear top, metres (default 0.012). */
  ear?: number;
}

export interface ScalpHit {
  /** The scalp point (on the body surface). */
  at: V3;
  /** Outward offset direction: the mean of the facet normal and the ray from the head centre. */
  normal: V3;
  /** Distance from the head centre, metres. */
  r: number;
}

export interface HairlinePoint {
  name: string;
  u: number;
  polar: number;
  at: V3;
}

export interface ScalpFrame {
  positions: Float64Array;
  centre: V3;
  /** Crown to chin, metres. */
  headHeight: number;
  spec: Required<HairlineSpec>;
  /** The left half's stated points (the right is their mirror). */
  points: HairlinePoint[];
  /** Polar angle of the hairline at azimuth u, degrees. */
  polarAt(u: number): number;
  /** The scalp point at (u, v). */
  point(u: number, v: number): ScalpHit;
  /** The body point hit along a direction from the head centre. */
  ray(dir: V3): ScalpHit;
  /** (u, v) of a point in space (by its direction from the head centre). */
  uvOf(p: V3): [number, number];
  /** Direction from the head centre at (u, polar degrees). */
  dirAt(u: number, polar: number): V3;
  /** The hairline as a closed loop of `n` scalp points (left from the front, round the back). */
  curve(n?: number): V3[];
  /** Closest body point among the head, neck and upper body (for clearance): point, distance, outward. */
  closest(p: V3): { at: V3; d: number; out: V3 };
  /** Landmarks used, on these positions. */
  marks: Record<
    | "crown"
    | "chin"
    | "nose"
    | "mouth"
    | "eye"
    | "earTop"
    | "neckFront"
    | "shoulder",
    V3
  >;
  /** Face ids of the head (no ears) the scalp rays hit. */
  headFaces: Uint32Array;
}

/** Triangle soup of selected faces, for rays and closest points. */
function soup(f: FixedMesh, P: Float64Array, faces: ArrayLike<number>) {
  const out: [V3, V3, V3][] = [];
  for (let i = 0; i < faces.length; i++) {
    const t = faces[i];
    out.push([
      pt(P, f.triangles[t * 3]),
      pt(P, f.triangles[t * 3 + 1]),
      pt(P, f.triangles[t * 3 + 2]),
    ]);
  }
  return out;
}

const faceNormal = (a: V3, b: V3, c: V3) => norm(cross(sub(b, a), sub(c, a)));

/** Nearest hit of a ray among triangles: distance, triangle index (or -1). */
function castSoup(tris: [V3, V3, V3][], o: V3, d: V3): [number, number] {
  let best = Infinity,
    bi = -1;
  for (let i = 0; i < tris.length; i++) {
    const t = rayTri(o, d, tris[i][0], tris[i][1], tris[i][2]);
    if (t > 0 && t < best) ((best = t), (bi = i));
  }
  return [best, bi];
}

/** Faces of the upper body (head, neck, shoulders, upper torso) for clearance. */
function upperFaces(f: FixedMesh, P: Float64Array, belowY: number): number[] {
  const out: number[] = [];
  const T = f.triangles;
  for (let t = 0; t < T.length / 3; t++) {
    let y = 0;
    for (let k = 0; k < 3; k++) y = Math.max(y, P[T[t * 3 + k] * 3 + 1]);
    if (y > belowY) out.push(t);
  }
  return out;
}

/**
 * The scalp frame of a base body on its positions (default the base's own). The hairline spec's
 * values are metres; unset values scale with the head.
 */
export function scalpFrame(
  f: FixedMesh,
  spec: HairlineSpec = {},
  positions: Float64Array = f.positions,
): ScalpFrame {
  const P = positions;
  const L = (n: string) => landmarkAt(f, n, P) as V3;
  const crown = L("crown"),
    chin = L("chin"),
    nose = L("nose_tip"),
    mouth = L("mouth"),
    eye = L("left_eye"),
    earTop = L("left_ear_top"),
    neckFront = L("neck_front"),
    shoulder = L("left_shoulder");
  const headHeight = crown[1] - chin[1];
  const centre: V3 = [0, earTop[1] - 0.005, (earTop[2] + crown[2]) / 2 + 0.004];
  const male = headHeight > 0.2;
  const s: Required<HairlineSpec> = {
    front: spec.front ?? 0.37 * headHeight,
    temples: spec.temples ?? 0.006,
    sideburn: spec.sideburn ?? (male ? 0.028 : 0.012),
    nape: spec.nape ?? 0.06,
    ear: spec.ear ?? 0.012,
  };
  for (const [k, v] of Object.entries(s))
    if (!Number.isFinite(v) || Math.abs(v) > 0.15)
      throw new Error(
        `hairline: ${k} ${v} m is outside -0.15 to 0.15 m; e.g. { front: 0.07, temples: 0.006, sideburn: 0.02, nape: 0.06 }`,
      );
  const ears = new Set([
    ...regionFaces(f, "left_ear"),
    ...regionFaces(f, "right_ear"),
  ]);
  const headList = [...regionFaces(f, "head"), ...regionFaces(f, "neck")]
    .filter((t, i, a) => !ears.has(t) && a.indexOf(t) === i)
    .sort((a, b) => a - b);
  const headFaces = Uint32Array.from(headList);
  const headTris = soup(f, P, headFaces);
  const near = soup(f, P, upperFaces(f, P, shoulder[1] - 0.45));
  const dirAt = (u: number, polar: number): V3 => [
    Math.sin(u * DEG) * Math.sin(polar * DEG),
    Math.cos(polar * DEG),
    Math.cos(u * DEG) * Math.sin(polar * DEG),
  ];
  const ray = (d0: V3): ScalpHit => {
    const d = norm(d0);
    let [t, i] = castSoup(headTris, centre, d);
    let tri = i >= 0 ? headTris[i] : null;
    if (!tri) {
      // past the head and neck (a long drop): use the upper body
      [t, i] = castSoup(near, centre, d);
      tri = i >= 0 ? near[i] : null;
    }
    if (!tri)
      throw new Error(
        `scalp frame: no body surface along [${d.map((x) => x.toFixed(2)).join(", ")}] from the head centre; the body is not closed round the head`,
      );
    const at = add(centre, scl(d, t));
    let n = faceNormal(tri[0], tri[1], tri[2]);
    if (dot(n, d) < 0) n = scl(n, -1);
    return { at, normal: norm(add(n, d)), r: t };
  };
  // polar angle (from up) at azimuth u whose scalp point has height y
  const polarFor = (u: number, y: number) => {
    let lo = 4,
      hi = 165;
    for (let k = 0; k < 28; k++) {
      const mid = (lo + hi) / 2;
      if (ray(dirAt(u, mid)).at[1] > y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const az = (p: V3) => Math.atan2(p[0] - centre[0], p[2] - centre[2]) / DEG;
  const earAz = az(earTop);
  const F = eye[1] + s.front;
  const stated: [string, number, number][] = [
    ["front", 0, F],
    ["front_side", 16, F - 0.002],
    ["temple", 30 + s.temples / 0.075 / DEG, F - 0.008 + s.temples * 0.4],
    ["temple_low", earAz - 32, eye[1] + 0.03],
    ["sideburn_front", earAz - 16, earTop[1] - s.sideburn],
    ["sideburn_back", earAz - 9, earTop[1] - s.sideburn],
    ["over_ear", earAz + 2, earTop[1] + s.ear],
    ["behind_ear", earAz + 24, earTop[1] - 0.01],
    ["nape_side", 145, earTop[1] - s.nape * 0.85],
    ["nape", 180, earTop[1] - s.nape],
  ];
  // keep the azimuths increasing (a large temple recession may pass the next point)
  for (let i = 1; i < stated.length; i++)
    if (stated[i][1] <= stated[i - 1][1] + 2)
      stated[i][1] = Math.min(178, stated[i - 1][1] + 2);
  const points: HairlinePoint[] = stated.map(([name, u, y]) => {
    const polar = polarFor(u, y);
    return { name, u, polar, at: ray(dirAt(u, polar)).at };
  });
  // the full loop: left half, its mirror (azimuths -u), periodic
  const ctl: [number, number][] = [];
  for (const p of points) ctl.push([p.u, p.polar]);
  for (const p of [...points].reverse())
    if (p.u > 0 && p.u < 180) ctl.push([-p.u, p.polar]);
  ctl.sort((a, b) => a[0] - b[0]);
  const polarAt = (u0: number) => {
    let u = ((((u0 + 180) % 360) + 360) % 360) - 180;
    if (u === -180) u = 180;
    const n = ctl.length;
    for (let i = 0; i < n; i++) {
      const a = ctl[i],
        b = ctl[(i + 1) % n];
      const bu = i + 1 < n ? b[0] : b[0] + 360;
      const uu = u < a[0] ? u + 360 : u;
      if (uu >= a[0] && uu <= bu) {
        const t = (uu - a[0]) / (bu - a[0] || 1);
        return a[1] + (b[1] - a[1]) * t;
      }
    }
    return ctl[0][1];
  };
  const point = (u: number, v: number) =>
    ray(dirAt(u, clamp(v, 0, 3) * polarAt(u)));
  const uvOf = (p: V3): [number, number] => {
    const d = norm(sub(p, centre));
    const u = Math.atan2(d[0], d[2]) / DEG;
    const polar = Math.acos(clamp(d[1], -1, 1)) / DEG;
    return [u, polar / polarAt(u)];
  };
  const nearN = near.map(([a, b, c]) => faceNormal(a, b, c));
  const ds = new Float64Array(near.length);
  const closest = (p: V3) => {
    let bd = Infinity;
    let bq: V3 = p;
    let bi = 0;
    for (let i = 0; i < near.length; i++) {
      const [a, b, c] = near[i];
      const q = closestTri(p, a, b, c);
      const dd = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      ds[i] = dd;
      if (dd < bd) ((bd = dd), (bq = q), (bi = i));
    }
    let d = Math.sqrt(bd);
    // the side: the normals of every face sharing the closest point (an edge or a corner), so a
    // point outside a ridge is never taken for inside it
    let side: V3 = [0, 0, 0];
    for (let i = 0; i < near.length; i++)
      if (ds[i] <= bd + 1e-10) side = add(side, nearN[i]);
    side = len(side) > 1e-12 ? norm(side) : nearN[bi];
    let out = d > 1e-9 ? scl(sub(p, bq), 1 / d) : side;
    // inside the body (behind the nearest facets): negative distance, outward direction
    if (dot(sub(p, bq), side) < 0) {
      d = -d;
      out = scl(out, -1);
    }
    return { at: bq, d, out };
  };
  return {
    positions: P,
    centre,
    headHeight,
    spec: s,
    points,
    polarAt,
    point,
    ray,
    uvOf,
    dirAt,
    curve: (n = 48) =>
      Array.from({ length: n }, (_, i) => point(-180 + (360 * i) / n, 1).at),
    closest,
    marks: {
      crown,
      chin,
      nose,
      mouth,
      eye,
      earTop,
      neckFront,
      shoulder,
    },
    headFaces,
  };
}

/** One line on a frame: the hairline's stated points and parameters. */
export function frameLine(fr: ScalpFrame): string {
  const mm = (x: number) => `${Math.round(x * 1000)} mm`;
  return `hairline: front ${mm(fr.spec.front)} above the eyes, temples back ${mm(fr.spec.temples)}, sideburn ${mm(fr.spec.sideburn)} below the ear top, nape ${mm(fr.spec.nape)} below it; ${fr.points.length * 2 - 2} stated points (${fr.points.map((p) => `${p.name} u ${Math.round(p.u)}`).join(", ")}); head centre [${fr.centre.map((x) => x.toFixed(3)).join(", ")}] m.`;
}

// ---------------------------------------------------------------- jaw frame (beards)

export type JawLevel = "nose" | "mouth" | "lip" | "chin" | "under" | "cheek";

export interface JawFrame {
  centre: V3;
  /** Elevation (degrees) of each named level at the front. */
  levels: Record<JawLevel, number>;
  /** The face point at (a, e). */
  point(a: number, e: number): ScalpHit;
  /** Elevation of a level or a number of degrees. */
  level(l: JawLevel | number): number;
}

export function jawFrame(
  f: FixedMesh,
  positions: Float64Array = f.positions,
): JawFrame {
  const P = positions;
  const L = (n: string) => landmarkAt(f, n, P) as V3;
  const mouth = L("mouth"),
    nose = L("nose_tip"),
    chin = L("chin"),
    earTop = L("left_ear_top"),
    eye = L("left_eye");
  const centre: V3 = [0, mouth[1] + 0.012, earTop[2] + 0.004];
  const ears = new Set([
    ...regionFaces(f, "left_ear"),
    ...regionFaces(f, "right_ear"),
  ]);
  const list = [...regionFaces(f, "head"), ...regionFaces(f, "neck")].filter(
    (t, i, a) => !ears.has(t) && a.indexOf(t) === i,
  );
  const tris = soup(f, P, list);
  // past the neck (a low, wide line): the faces round the collar
  const collar: number[] = [];
  for (let t = 0; t < f.triangles.length / 3; t++)
    if (P[f.triangles[t * 3] * 3 + 1] > chin[1] - 0.2 && !ears.has(t))
      collar.push(t);
  const wide = soup(f, P, collar);
  const elev = (p: V3) => {
    const d = sub(p, centre);
    return Math.atan2(d[1], Math.hypot(d[0], d[2])) / DEG;
  };
  const levels: Record<JawLevel, number> = {
    nose: elev([0, nose[1] - 0.014, nose[2]]),
    mouth: elev(mouth),
    lip: elev([0, mouth[1] - 0.011, mouth[2]]),
    chin: elev(chin),
    under: elev([0, chin[1] - 0.012, chin[2] - 0.045]),
    cheek: elev([0, eye[1] - 0.042, eye[2]]),
  };
  const point = (a: number, e: number): ScalpHit => {
    const d: V3 = [
      Math.sin(a * DEG) * Math.cos(e * DEG),
      Math.sin(e * DEG),
      Math.cos(a * DEG) * Math.cos(e * DEG),
    ];
    let [t, i] = castSoup(tris, centre, d);
    let src = tris;
    if (i < 0) {
      [t, i] = castSoup(wide, centre, d);
      src = wide;
    }
    if (i < 0)
      throw new Error(
        `jaw frame: no face along azimuth ${a} elevation ${e} degrees; keep beards between elevations -80 and 40`,
      );
    const at = add(centre, scl(d, t));
    let n = faceNormal(src[i][0], src[i][1], src[i][2]);
    if (dot(n, d) < 0) n = scl(n, -1);
    return { at, normal: norm(add(n, scl(d, 0.6))), r: t };
  };
  return {
    centre,
    levels,
    point,
    level: (l) => (typeof l === "number" ? l : levels[l]),
  };
}

/** Length of a polyline. */
export const polylineLength = (ps: V3[]) =>
  ps.slice(1).reduce((s, p, i) => s + len(sub(p, ps[i])), 0);
