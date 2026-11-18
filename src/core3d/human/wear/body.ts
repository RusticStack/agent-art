// The body a wearable is fitted to: one base body (female or male) at a person's morph weights,
// with its rig (skeleton, weights, correctives) built on that person, smooth vertex normals,
// the leaf region of every vertex and face, and a closest-point tree. Points and directions in
// wear statements are named against it (landmarks, bones, regions), so one statement fits both
// bases and any morphed person.
import type { Sex } from "../base.ts";
import { loadBase } from "../base.ts";
import { withHumanMorphs, personPositions } from "../morphs.ts";
import { baseRig, leavesOf } from "../rig.ts";
import { groupRegions } from "../regions.ts";
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import { landmarkAt } from "../../soft/fixed/mesh.ts";
import type { Skeleton } from "../../rig/skeleton.ts";
import type { Weights } from "../../rig/weights.ts";
import type { Corrective } from "../../rig/corrective.ts";
import type { TriMesh } from "../../rig/geom.ts";
import { TriTree, faceNormals, neighbours } from "../../rig/geom.ts";
import type { V3 } from "../../rig/math.ts";

export interface WearBody {
  sex: Sex;
  /** The base (with our morphs) the person is made from: topology, regions, landmarks. */
  base: FixedMesh;
  /** Morph weights of this person ({} for the plain base). */
  morphs: Record<string, number>;
  /** This person's rest positions (the base at the morph weights). */
  positions: Float64Array;
  triangles: Uint32Array;
  mesh: TriMesh;
  /** Vertex normals, smoothed over two rings (offsets stay calm across facet edges). */
  normals: Float64Array;
  faceNormals: Float64Array;
  /** Leaf region index of each vertex and of each face (the leaf of most corners). */
  leafOfVertex: Int32Array;
  leafOfFace: Int32Array;
  leafNames: string[];
  tree: TriTree;
  skeleton: Skeleton;
  weights: Weights;
  correctives: Corrective[];
  ms: number;
}

const cache = new Map<string, FixedMesh>();
/** The base of one sex with our morphs (made once per process). */
export function morphedBase(sex: Sex): FixedMesh {
  let f = cache.get(sex);
  if (!f) {
    f = withHumanMorphs(loadBase(sex)).fixed;
    cache.set(sex, f);
  }
  return f;
}

/** Vertex normals of a triangle mesh, area weighted, then averaged with neighbours `passes` times. */
export function smoothNormals(
  m: TriMesh,
  passes = 2,
  nb: Int32Array[] = neighbours(m),
): Float64Array {
  const fnm = faceNormals(m);
  const T = m.triangles;
  const P = m.positions;
  let n = new Float64Array(P.length);
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[3 * t],
      b = T[3 * t + 1],
      c = T[3 * t + 2];
    const e1 = [0, 1, 2].map((k) => P[3 * b + k] - P[3 * a + k]);
    const e2 = [0, 1, 2].map((k) => P[3 * c + k] - P[3 * a + k]);
    const area =
      0.5 *
      Math.hypot(
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      );
    for (const v of [a, b, c])
      for (let k = 0; k < 3; k++) n[3 * v + k] += fnm[3 * t + k] * area;
  }
  const unit = (x: Float64Array) => {
    for (let v = 0; v < x.length / 3; v++) {
      const l = Math.hypot(x[3 * v], x[3 * v + 1], x[3 * v + 2]) || 1;
      for (let k = 0; k < 3; k++) x[3 * v + k] /= l;
    }
  };
  unit(n);
  for (let p = 0; p < passes; p++) {
    const o = new Float64Array(n.length);
    for (let v = 0; v < n.length / 3; v++) {
      for (let k = 0; k < 3; k++) o[3 * v + k] = n[3 * v + k];
      for (const u of nb[v])
        for (let k = 0; k < 3; k++) o[3 * v + k] += n[3 * u + k] * 0.5;
    }
    unit(o);
    n = o;
  }
  return n;
}

/**
 * The body of one person: `wearBody("female")`, or a morphed one
 * `wearBody("male", { morphs: { build_heavy: 1 } })`. `correctives: false` skips the rig's
 * correctives (rest-pose work only).
 */
export function wearBody(
  sex: Sex,
  opts: { morphs?: Record<string, number>; correctives?: boolean } = {},
): WearBody {
  const t0 = performance.now();
  const base = morphedBase(sex);
  const morphs = opts.morphs ?? {};
  const known = new Set(base.morphs.map((m) => m.name));
  for (const k of Object.keys(morphs))
    if (!known.has(k))
      throw new Error(
        `wear body: no morph "${k}"; the base has ${[...known].join(", ")}`,
      );
  const positions = Object.keys(morphs).length
    ? Float64Array.from(personPositions(base, morphs))
    : Float64Array.from(base.positions);
  const person: FixedMesh = { ...base, positions };
  const rig = baseRig(
    person,
    opts.correctives === false ? { correctives: false } : {},
  );
  const mesh: TriMesh = { positions, triangles: base.triangles };
  const groups = groupRegions();
  const leaves = base.regions.filter((r) => !groups[r.name]);
  const leafOfVertex = new Int32Array(positions.length / 3).fill(-1);
  leaves.forEach((r, i) => {
    for (const v of r.vertices) leafOfVertex[v] = i;
  });
  const T = base.triangles;
  const leafOfFace = new Int32Array(T.length / 3);
  for (let t = 0; t < T.length / 3; t++) {
    const a = leafOfVertex[T[3 * t]],
      b = leafOfVertex[T[3 * t + 1]],
      c = leafOfVertex[T[3 * t + 2]];
    leafOfFace[t] = b === c ? b : a;
  }
  return {
    sex,
    base,
    morphs,
    positions,
    triangles: T,
    mesh,
    normals: smoothNormals(mesh, 2),
    faceNormals: faceNormals(mesh),
    leafOfVertex,
    leafOfFace,
    leafNames: leaves.map((r) => r.name),
    tree: new TriTree(mesh),
    skeleton: rig.skeleton,
    weights: rig.weights,
    correctives: rig.correctives,
    ms: Math.round(performance.now() - t0),
  };
}

/** Leaf indices of region or group names (a name that is no region is refused with the names). */
export function leafSet(body: WearBody, names: string[]): Set<number> {
  const out = new Set<number>();
  for (const n of names) {
    const leaves = leavesOf(n);
    for (const l of leaves) {
      const i = body.leafNames.indexOf(l);
      if (i < 0)
        throw new Error(
          `wear: no body region "${n}"; regions are leaves (${body.leafNames.slice(0, 10).join(", ")}, ...) and groups (torso, head, face, left_arm, left_hand, left_leg, left_whole_foot, ...)`,
        );
      out.add(i);
    }
  }
  return out;
}

// ---------------------------------------------------------------- points and directions

/**
 * A point on the body: `[x, y, z]` metres, `{ landmark, offset? }`, `{ bone, t?, offset? }`
 * (t 0 at the bone's head, 1 at its tail), or `{ between: [a, b], t? }` (two points).
 */
export type WearPoint =
  | V3
  | { landmark: string; offset?: V3 }
  | { bone: string; t?: number; offset?: V3 }
  | { between: [WearPoint, WearPoint]; t?: number; offset?: V3 };

/**
 * A direction: `[x, y, z]`, a word ("up", "down", "front", "back", "left", "right": the body's
 * left is +X, its front +Z), `{ bone }` (head to tail), or `{ from, to }` (two points); `tilt`
 * turns it toward a second word by degrees: `{ dir: "down", tilt: ["front", 20] }`.
 */
export type WearDir =
  | V3
  | "up"
  | "down"
  | "front"
  | "back"
  | "left"
  | "right"
  | { bone: string }
  | { from: WearPoint; to: WearPoint }
  | { dir: WearDir; tilt: [WearDir, number] };

const WORDS: Record<string, V3> = {
  up: [0, 1, 0],
  down: [0, -1, 0],
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [1, 0, 0],
  right: [-1, 0, 0],
};

export const add3 = (a: V3, b: V3): V3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub3 = (a: V3, b: V3): V3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const unit3 = (a: V3): V3 => {
  const l = len3(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function bone(body: WearBody, name: string) {
  const i = body.skeleton.byName.get(name);
  if (i === undefined)
    throw new Error(
      `wear: no bone "${name}"; bones are ${body.skeleton.bones
        .map((b) => b.name)
        .filter((n) => !/_[123]\./.test(n))
        .join(", ")}`,
    );
  return body.skeleton.bones[i];
}

/** A stated point on this body, metres. */
export function pointOf(body: WearBody, p: WearPoint): V3 {
  if (Array.isArray(p)) return [p[0], p[1], p[2]];
  let q: V3;
  if ("landmark" in p) q = landmarkAt(body.base, p.landmark, body.positions);
  else if ("bone" in p) {
    const b = bone(body, p.bone);
    const t = p.t ?? 0;
    q = add3(b.head, scale3(sub3(b.tail, b.head), t));
  } else {
    const a = pointOf(body, p.between[0]),
      b = pointOf(body, p.between[1]);
    q = add3(a, scale3(sub3(b, a), p.t ?? 0.5));
  }
  return p.offset ? add3(q, p.offset) : q;
}

/** A stated direction on this body (unit). */
export function dirOf(body: WearBody, d: WearDir): V3 {
  if (typeof d === "string") {
    const w = WORDS[d];
    if (!w)
      throw new Error(
        `wear: no direction "${d}"; use up, down, front, back, left, right, [x, y, z], { bone } or { from, to }`,
      );
    return w;
  }
  if (Array.isArray(d)) return unit3([d[0], d[1], d[2]]);
  if ("bone" in d) {
    const b = bone(body, d.bone);
    return unit3(sub3(b.tail, b.head));
  }
  if ("from" in d)
    return unit3(sub3(pointOf(body, d.to), pointOf(body, d.from)));
  const a = dirOf(body, d.dir);
  const toward = dirOf(body, d.tilt[0]);
  const ang = (d.tilt[1] * Math.PI) / 180;
  // turn a toward `toward` in their common plane
  const perp = unit3(sub3(toward, scale3(a, dot3(a, toward))));
  return unit3(add3(scale3(a, Math.cos(ang)), scale3(perp, Math.sin(ang))));
}

/** Mirror a point statement's sided names (left <-> right, .L <-> .R) and x. */
export function mirrorName(s: string): string {
  return s
    .replace(/\.L$/, ".__R")
    .replace(/\.R$/, ".L")
    .replace(/\.__R$/, ".R")
    .replace(/left/g, "__r")
    .replace(/right/g, "left")
    .replace(/__r/g, "right");
}
