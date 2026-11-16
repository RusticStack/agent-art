// Whole-body poses on a stated ground. A statement gives bone angles (arms, head), a trunk bend or
// twist shared over the spine, the pelvis's turn and tilt, the feet planted at stated places (each
// leg reaches its ankle by the two-bone solve, the sole kept flat or rolled onto the heel or the
// ball), and parts that rest on the ground or a seat (a knee, the chest, the seat of the hips).
// The solver sets the pelvis height (the highest the planted legs reach, or where the resting
// parts touch), tilts the pelvis so the body lies on all its resting parts, leans the pelvis so
// the centre of mass stands over the feet, and reports the balance, the feet against the ground,
// crossings and the thickness kept at the most bent joints.

import type { V3 } from "./math.ts";
import { DEG, add, qAxis, qMul, qRot, rApply, sub } from "./math.ts";
import { vcount } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex } from "./skeleton.ts";
import { INFLUENCES } from "./weights.ts";
import type { BoneAngles, Pose, PoseSpec } from "./pose.ts";
import { anglesForWorld, forward, solvePose } from "./pose.ts";
import { skinWithCorrectives } from "./corrective.ts";
import { crossings, thicknessKept } from "./measure.ts";
import type { HandBody } from "./grip.ts";
import { bodyTurn, spreadSpine } from "./girdle.ts";

/** A planted foot: where its ankle stands over the ground, its turn, and a roll onto heel or ball. */
export interface FootPlant {
  /** World x and z of the ankle (default: where it is at rest). */
  at?: [number, number];
  /** A foot in the air: its lowest skin this far above the ground, metres (default 0, on it). */
  raise?: number;
  /** Turn about the vertical, degrees (positive toward the body's left). */
  turn?: number;
  /** The heel lifted, the foot rolled onto its ball, degrees. */
  heel?: number;
  /** The toes lifted, the foot rolled onto its heel, degrees. */
  toe?: number;
  /** The knee's direction for the leg's reach (default forward, turned with the foot). */
  knee?: V3;
}

export interface BodySpec {
  name: string;
  /** Bone angles, degrees, as in a pose statement. */
  bones?: Record<string, BoneAngles>;
  /** The trunk's bend (x forward), twist (y) and side bend (z), shared over the spine bones. */
  trunk?: { x?: number; y?: number; z?: number };
  /** The pelvis: its turn (yaw), forward tilt (pitch) and roll, degrees; its height and place, metres. */
  pelvis?: {
    yaw?: number;
    pitch?: number;
    roll?: number;
    height?: number;
    at?: [number, number];
  };
  /** Planted feet. */
  feet?: { L?: FootPlant; R?: FootPlant };
  /** Parts that rest on a surface: the lowest skin of the bone sits at `height` (default the ground). */
  rest?: { bone: string; height?: number }[];
  /** Ground height, metres (default the rest body's lowest point). */
  ground?: number;
  /** Lean the pelvis so the centre of mass stands over the feet (default true with planted feet). */
  balance?: boolean;
}

export interface BodyReport {
  pose: Pose;
  /** The skinned body as a file plays it. */
  positions: Float64Array;
  ground: number;
  pelvis: { height: number; pitch: number };
  /** Per planted foot: its lowest skin above the ground (mm), the sole's tilt (degrees). */
  feet: { side: string; mm: number; tilt: number }[];
  /** Per resting part: its lowest skin above its surface (mm). */
  rests: { bone: string; mm: number }[];
  /** The centre of mass and its distance inside the support's outline (mm, negative outside). */
  com: V3;
  support: number;
  crossings: number;
  /** Thickness kept at the most bent joints. */
  thickness: { joint: string; bend: number; kept: number }[];
  reply: string;
}

const clone = (p: Pose): Pose => ({
  name: p.name,
  root: [...p.root] as V3,
  angles: p.angles.map((a) => ({ ...a })),
});

/** The lowest skin point (y) of the vertices mostly on a set of bones. */
function lowest(
  h: HandBody,
  P: ArrayLike<number>,
  bones: Set<number>,
): { y: number; at: V3 } {
  let y = Infinity;
  let at: V3 = [0, 0, 0];
  for (let v = 0; v < vcount(h.mesh); v++) {
    let s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (bones.has(h.w.joints[v * INFLUENCES + k]))
        s += h.w.shares[v * INFLUENCES + k];
    if (s < 0.5) continue;
    if (P[3 * v + 1] < y) {
      y = P[3 * v + 1];
      at = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    }
  }
  return { y, at };
}

/** The centre of mass of a closed skin of even density (its volume's centroid). */
export function centreOfMass(P: ArrayLike<number>, T: ArrayLike<number>): V3 {
  let vol = 0;
  const c: V3 = [0, 0, 0];
  for (let t = 0; t < T.length; t += 3) {
    const a = 3 * T[t],
      b = 3 * T[t + 1],
      d = 3 * T[t + 2];
    const v =
      (P[a] * (P[b + 1] * P[d + 2] - P[b + 2] * P[d + 1]) -
        P[a + 1] * (P[b] * P[d + 2] - P[b + 2] * P[d]) +
        P[a + 2] * (P[b] * P[d + 1] - P[b + 1] * P[d])) /
      6;
    vol += v;
    for (let q = 0; q < 3; q++)
      c[q] += (v * (P[a + q] + P[b + q] + P[d + q])) / 4;
  }
  return [c[0] / vol, c[1] / vol, c[2] / vol];
}

/** Signed distance (m) of a point inside the convex outline of points (x, z); negative outside. */
export function insideOutline(
  pts: [number, number][],
  p: [number, number],
): number {
  if (pts.length < 3) return -Infinity;
  // convex hull (monotone chain)
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [],
    up: [number, number][] = [];
  for (const q of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0)
      lo.pop();
    lo.push(q);
  }
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i];
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0)
      up.pop();
    up.push(q);
  }
  const hull = [...lo.slice(0, -1), ...up.slice(0, -1)];
  let d = Infinity;
  let inside = true;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i],
      b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0],
      ez = b[1] - a[1];
    const l = Math.hypot(ex, ez) || 1;
    const side = (ex * (p[1] - a[1]) - ez * (p[0] - a[0])) / l;
    if (side < 0) inside = false;
    // distance to the segment
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (l * l)),
    );
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ez));
  }
  return inside ? d : -d;
}

const groundCache = new WeakMap<object, number>();

/** The rest body's lowest point (the default ground), metres. */
export function restGround(h: HandBody): number {
  const c = groundCache.get(h.mesh);
  if (c !== undefined) return c;
  let y = Infinity;
  for (let v = 0; v < vcount(h.mesh); v++)
    y = Math.min(y, h.mesh.positions[3 * v + 1]);
  groundCache.set(h.mesh, y);
  return y;
}

/** Solves a whole-body statement on the ground. */
export function solveBody(h: HandBody, spec: BodySpec): BodyReport {
  const sk = h.sk;
  if (!spec?.name)
    throw new Error(
      'body: give a name, e.g. { name: "squat", pelvis: { height: 0.5 }, feet: { L: {}, R: {} } }',
    );
  const ground = spec.ground ?? restGround(h);
  const hips = sk.order[0];
  const hipRest = sk.bones[hips].head;
  const planted = (["L", "R"] as const).filter((s) => spec.feet?.[s]);
  const rests = (spec.rest ?? []).map((r) => ({
    bone: r.bone,
    height: r.height ?? ground,
    set: new Set([boneIndex(sk, r.bone, `body "${spec.name}" rest`)]),
  }));
  // the stated body without the legs' reach
  const base = solvePose(sk, {
    name: spec.name,
    bones: spec.bones ?? {},
  } as PoseSpec).pose;
  if (spec.trunk) spreadSpine(sk, base, spec.trunk);
  const footRest = (S: "L" | "R") => {
    const f = boneIndex(sk, `foot.${S}`, "body");
    return { f, ankle: sk.bones[f].head, q: sk.bones[f].rest.q };
  };
  // the foot's world turn and its ankle target from a plant
  const plantOf = (S: "L" | "R") => {
    const pl = spec.feet![S]!;
    const fr = footRest(S);
    const toes = sk.bones[boneIndex(sk, `toes.${S}`, "body")].head;
    const yaw = qAxis([0, 1, 0], (pl.turn ?? 0) * DEG);
    const ankleH = fr.ankle[1] - ground;
    const at = pl.at ?? [fr.ankle[0], fr.ankle[2]];
    let ankle: V3 = [at[0], ground + ankleH, at[1]];
    let q = qMul(yaw, fr.q);
    // the foot's own side axis (world, turned) for a roll onto the ball or the heel
    const sideAx = qRot(yaw, [1, 0, 0]);
    const rollAbout = (deg: number, pivotRest: V3) => {
      const R = qAxis(sideAx, deg * DEG);
      const pv = add(qRot(yaw, sub(pivotRest, fr.ankle)), ankle);
      ankle = add(pv, qRot(R, sub(ankle, pv)));
      q = qMul(R, q);
    };
    if (pl.heel) rollAbout(pl.heel, [toes[0], ground, toes[2]]);
    if (pl.toe) rollAbout(-pl.toe, [fr.ankle[0], ground, fr.ankle[2] - 0.04]);
    const knee = pl.knee ?? qRot(yaw, [0, 0, 1]);
    // the toes stay flat on the ground when the heel lifts (the ball bends)
    const ti = boneIndex(sk, `toes.${S}`, "body");
    const tq = qMul(yaw, sk.bones[ti].rest.q);
    return { ankle, q, knee, f: fr.f, ti, tq, heel: !!pl.heel, lift: 0 };
  };
  const plants = Object.fromEntries(planted.map((S) => [S, plantOf(S)]));
  const shift: [number, number] = [0, 0];
  const build = (
    height: number,
    pitch: number,
  ): { pose: Pose; miss: number } => {
    const p = clone(base);
    bodyTurn(sk, p, {
      yaw: spec.pelvis?.yaw ?? 0,
      pitch: (spec.pelvis?.pitch ?? 0) + pitch,
      roll: spec.pelvis?.roll ?? 0,
    });
    const at = spec.pelvis?.at ?? [
      hipRest[0] + shift[0],
      hipRest[2] + shift[1],
    ];
    p.root = [at[0] - hipRest[0], height - hipRest[1], at[1] - hipRest[2]];
    if (!planted.length) return { pose: p, miss: 0 };
    const bones: Record<string, BoneAngles> = {};
    p.angles.forEach((a, i) => {
      if (a.x || a.y || a.z) bones[sk.bones[i].name] = { ...a };
    });
    const r = solvePose(sk, {
      name: spec.name,
      bones,
      root: p.root,
      reach: planted.map((S) => ({
        bone: `foot.${S}`,
        target: add(plants[S].ankle, [0, plants[S].lift, 0]),
        pole: plants[S].knee,
      })),
    });
    let posed = forward(sk, r.pose);
    for (const S of planted) {
      const f = plants[S].f;
      r.pose.angles[f] = anglesForWorld(sk, posed, f, plants[S].q);
      posed = forward(sk, r.pose);
      if (plants[S].heel) {
        r.pose.angles[plants[S].ti] = anglesForWorld(
          sk,
          posed,
          plants[S].ti,
          plants[S].tq,
        );
        posed = forward(sk, r.pose);
      }
    }
    return { pose: r.pose, miss: Math.max(...r.miss.map((m) => m.metres)) };
  };
  const kneeOK = (p: Pose) =>
    planted.every(
      (S) => p.angles[boneIndex(sk, `lower_leg.${S}`, "body")].x >= 3,
    );
  // the pelvis height: stated, from the resting parts, or the highest the planted legs reach
  const heightFor = (pitch: number): number => {
    if (spec.pelvis?.height !== undefined) return spec.pelvis.height;
    if (rests.length) {
      let y = hipRest[1];
      for (let it = 0; it < 4; it++) {
        const { pose } = build(y, pitch);
        const P = skinWithCorrectives(
          h.mesh,
          sk,
          h.w,
          pose,
          h.correctives ?? [],
        ).positions;
        let gap = Infinity;
        for (const r of rests)
          gap = Math.min(gap, lowest(h, P, r.set).y - r.height);
        y -= gap;
      }
      return y;
    }
    if (!planted.length) return hipRest[1] - (restLowest(h, sk) - ground);
    let lo = 0.2 * hipRest[1],
      hi = hipRest[1] + 0.05;
    for (let it = 0; it < 22; it++) {
      const m = (lo + hi) / 2;
      const b = build(m, pitch);
      if (b.miss < 5e-4 && kneeOK(b.pose)) lo = m;
      else hi = m;
    }
    return lo;
  };
  // the pelvis tilt: with two or more resting parts, the body lies on all of them; with planted
  // feet, the centre of mass over the feet
  let pitch = 0;
  const skinOf = (p: Pose) =>
    skinWithCorrectives(h.mesh, sk, h.w, p, h.correctives ?? []).positions;
  const supportOf = (P: ArrayLike<number>) => {
    const pts: [number, number][] = [];
    for (let v = 0; v < vcount(h.mesh); v++)
      if (P[3 * v + 1] < ground + 0.015) pts.push([P[3 * v], P[3 * v + 2]]);
    for (const r of rests)
      if (r.height !== ground)
        for (let v = 0; v < vcount(h.mesh); v++)
          if (P[3 * v + 1] < r.height + 0.015 && P[3 * v + 1] > r.height - 0.03)
            pts.push([P[3 * v], P[3 * v + 2]]);
    return pts;
  };
  const tiltCost = (pt: number): number => {
    const y = heightFor(pt);
    const { pose, miss } = build(y, pt);
    const P = skinOf(pose);
    if (rests.length >= 2) {
      const gaps = rests.map((r) => lowest(h, P, r.set).y - r.height);
      return Math.max(...gaps) - Math.min(...gaps);
    }
    const c = centreOfMass(P, h.mesh.triangles);
    const pts = supportOf(P);
    let cx = 0,
      cz = 0;
    for (const q of pts) ((cx += q[0]), (cz += q[1]));
    cx /= pts.length || 1;
    cz /= pts.length || 1;
    // a small price per degree of tilt: a body already over its feet stays upright
    return Math.hypot(c[0] - cx, c[2] - cz) + miss * 10 + 0.0006 * Math.abs(pt);
  };
  // standing on the feet: the pelvis moves over them (not tilts) until the centre of mass stands
  // over the middle of the support
  if (
    rests.length < 2 &&
    planted.length &&
    (spec.balance ?? true) &&
    !spec.pelvis?.at
  )
    for (let it = 0; it < 4; it++) {
      const { pose } = build(heightFor(0), 0);
      const P = skinOf(pose);
      const c = centreOfMass(P, h.mesh.triangles);
      const pts = supportOf(P);
      if (!pts.length) break;
      let cx = 0,
        cz = 0;
      for (const q of pts) ((cx += q[0]), (cz += q[1]));
      shift[0] += cx / pts.length - c[0];
      shift[1] += cz / pts.length - c[2];
    }
  const balance = rests.length >= 2;
  if (balance) {
    let a = -20,
      b = 40;
    // golden-section search on the tilt
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = b - g * (b - a),
      x2 = a + g * (b - a);
    let f1 = tiltCost(x1),
      f2 = tiltCost(x2);
    for (let it = 0; it < 14; it++) {
      if (f1 < f2) {
        b = x2;
        x2 = x1;
        f2 = f1;
        x1 = b - g * (b - a);
        f1 = tiltCost(x1);
      } else {
        a = x1;
        x1 = x2;
        f1 = f2;
        x2 = a + g * (b - a);
        f2 = tiltCost(x2);
      }
    }
    pitch = (a + b) / 2;
    if (tiltCost(0) <= tiltCost(pitch) + 1e-4) pitch = 0;
  }
  const height = heightFor(pitch);
  let { pose } = build(height, pitch);
  // each planted foot's lowest skin set on the ground: the ankle target moved by what is left
  for (let it = 0; it < 3 && planted.length; it++) {
    const Pq = skinOf(pose);
    for (const S of planted) {
      const set = chainSet(sk, plants[S].f);
      plants[S].lift -=
        lowest(h, Pq, set).y - ground - (spec.feet![S]!.raise ?? 0);
    }
    pose = build(height, pitch).pose;
  }
  pose.name = spec.name;
  const P = skinOf(pose);
  const posed = forward(sk, pose);
  const feet = planted.map((S) => {
    const set = chainSet(sk, boneIndex(sk, `foot.${S}`, "body"));
    const lo = lowest(h, P, set);
    const fq = posed.world[boneIndex(sk, `foot.${S}`, "body")].q;
    const restUp = qRot(
      qMul(fq, conj(sk.bones[boneIndex(sk, `foot.${S}`, "body")].rest.q)),
      [0, 1, 0],
    );
    return {
      side: S,
      mm: (lo.y - ground) * 1000,
      tilt: Math.acos(Math.max(-1, Math.min(1, restUp[1]))) / DEG,
    };
  });
  const restOut = rests.map((r) => ({
    bone: r.bone,
    mm: (lowest(h, P, r.set).y - r.height) * 1000,
  }));
  const com = centreOfMass(P, h.mesh.triangles);
  const support = insideOutline(supportOf(P), [com[0], com[2]]) * 1000;
  const cr = crossings(P, h.mesh.triangles).count;
  // the most bent joints: elbows, knees, hips
  const bends: { joint: string; bend: number; kept: number }[] = [];
  for (const j of ["forearm", "lower_leg", "upper_leg"])
    for (const S of ["L", "R"]) {
      const n = `${j}.${S}`;
      const i = sk.byName.get(n);
      if (i === undefined) continue;
      const bend = Math.abs(pose.angles[i].x);
      if (bend < 60) continue;
      bends.push({
        joint: n,
        bend,
        kept: thicknessKept(h.mesh, sk, h.w, posed, P, n).mean,
      });
    }
  bends.sort((x, y) => y.bend - x.bend);
  const thickness = bends.slice(0, 3);
  const reply = [
    `body "${spec.name}": ${cr} crossings; pelvis ${(height - ground).toFixed(3)} m above the ground, tilted ${((spec.pelvis?.pitch ?? 0) + pitch).toFixed(0)} degrees forward`,
    feet.length
      ? `feet: ${feet.map((f) => `${f.side} ${f.mm.toFixed(1)} mm above the ground, sole tilted ${f.tilt.toFixed(0)} degrees`).join("; ")}`
      : "no planted feet",
    restOut.length
      ? `resting: ${restOut.map((r) => `${r.bone} ${r.mm.toFixed(1)} mm off its surface`).join("; ")}`
      : "",
    `balance: centre of mass ${support >= 0 ? `${support.toFixed(0)} mm inside` : `${(-support).toFixed(0)} mm outside`} the support's outline`,
    thickness.length
      ? `thickness kept: ${thickness.map((t) => `${t.joint} at ${t.bend.toFixed(0)} degrees ${t.kept.toFixed(2)}`).join("; ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    pose,
    positions: P,
    ground,
    pelvis: {
      height: height - ground,
      pitch: (spec.pelvis?.pitch ?? 0) + pitch,
    },
    feet,
    rests: restOut,
    com,
    support,
    crossings: cr,
    thickness,
    reply,
  };
}

const conj = (
  q: [number, number, number, number],
): [number, number, number, number] => [-q[0], -q[1], -q[2], q[3]];

/** A bone and the bones below it. */
function chainSet(sk: Skeleton, b: number): Set<number> {
  const out = new Set<number>();
  const walk = (i: number) => {
    out.add(i);
    for (const c of sk.bones[i].children) walk(c);
  };
  walk(b);
  return out;
}

/** The rest body's lowest skin point, metres. */
function restLowest(h: HandBody, _sk: Skeleton): number {
  return restGround(h);
}

/** The ankle's world point of a posed foot (for slide measures). */
export function solePoint(sk: Skeleton, pose: Pose, side: "L" | "R"): V3 {
  const P = forward(sk, pose);
  const t = boneIndex(sk, `toes.${side}`, "body");
  return rApply(P.world[t], [0, 0, 0]);
}
