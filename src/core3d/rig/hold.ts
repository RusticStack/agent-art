// A held object as a statement. The object is a closed mesh with stated grip frames (the pistol
// grip's axis and trigger side, a trigger point, the fore-end's axis, the stock's butt point, the
// sight line). A stance says how it is carried: shouldered (butt in the shoulder pocket, sight
// line through the eye), low ready (butt in the pocket, muzzle down), a pistol in two hands or in
// one (sight line through the eye at arm's length). The solver turns the neck, head, spine and the
// firing shoulder so the butt meets the pocket, places each arm (elbow at a stated height, the
// forearm's turn chosen so the wrist stays inside the comfortable part of its range, not at the
// stop), then closes the fingers and opposes the thumbs to contact, the trigger finger laid along
// the frame or on the stated trigger point. The reply reports reach errors, joint angles against
// their limits, crossings and contacts.

import type { Quat, V3 } from "./math.ts";
import {
  add,
  anglesOfQ,
  cross,
  dist,
  dot,
  len,
  norm,
  perp,
  qAxis,
  qConj,
  qMul,
  qNorm,
  qOfAngles,
  qRot,
  rApply,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint } from "./skeleton.ts";
import { INFLUENCES } from "./weights.ts";
import type { Pose, PoseSpec } from "./pose.ts";
import { forward, solvePose } from "./pose.ts";
import { skinWithCorrectives } from "./corrective.ts";
import { crossings } from "./measure.ts";
import type { Contact, GripObject, HandBody } from "./grip.ts";
import {
  alignRotation,
  closeFingers,
  closeThumb,
  objectDepth,
} from "./grip.ts";
import { handShape, padPoint } from "./thumb.ts";

/** The grip frames of a held object, in the object's own space (metres). */
export interface HoldFrames {
  /** The pistol grip: its centre, its axis (up toward the frame) and its front (the trigger side). */
  grip: { at: V3; axis: V3; front: V3 };
  /** Where the trigger finger's pad goes ("on"). */
  trigger?: V3;
  /** The fore-end: its centre and its axis (toward the muzzle). */
  fore?: { at: V3; axis: V3 };
  /** The stock's butt point (it sits in the shoulder pocket). */
  butt?: V3;
  /** The sight line, rear to front. */
  sight?: { rear: V3; front: V3 };
}

export type HoldStance =
  "shouldered" | "low_ready" | "pistol_two" | "pistol_one";

export interface HoldSpec {
  name: string;
  object: TriMesh & { frames: HoldFrames; name?: string };
  stance: HoldStance;
  /** The firing hand (default "R"). */
  hand?: "L" | "R";
  /** The firing-side eye at rest (world, metres); the head bone carries it. */
  eye: V3;
  /** Where the muzzle points (world, metres; default straight ahead of the eye). */
  aim?: V3;
  /** Elbow heights below the shoulder joint, metres (defaults by stance). */
  elbows?: { firing?: number; support?: number };
  /** The trigger finger: laid along the frame (default) or on the trigger point. */
  trigger?: "along" | "on";
}

export interface HoldReport {
  /** The object's world placement (rotation, translation) and the placed mesh. */
  place: { q: Quat; t: V3 };
  mesh: TriMesh;
  /** The firing-side eye in the solved pose (world). */
  eyeAt: V3;
  /** Per hand: the palm's distance to its target (mm) and the turn left (degrees). */
  hands: { side: string; role: string; mm: number; degrees: number }[];
  /** Butt to shoulder pocket (mm), and the eye's distance from the sight line (mm). */
  butt?: number;
  eye?: number;
  /** Joints within the last 10 % of their range, as text. */
  nearStop: string[];
  /** Arm joint angles against limits, as text. */
  angles: string[];
  contacts: Contact[];
  /** Trigger pad to the trigger point (mm), when on the trigger. */
  trigger?: number;
  crossings: number;
}

const DEFAULT_ELBOWS: Record<HoldStance, { firing: number; support: number }> =
  {
    shouldered: { firing: 0.05, support: 0.2 },
    low_ready: { firing: 0.2, support: 0.25 },
    pistol_two: { firing: 0.03, support: 0.1 },
    pistol_one: { firing: 0.02, support: 0.45 },
  };

const clonePose = (p: Pose): Pose => ({
  name: p.name,
  root: [...p.root] as V3,
  angles: p.angles.map((a) => ({ ...a })),
});

const specOf = (
  sk: Skeleton,
  p: Pose,
  name: string,
  skip: Set<number>,
): PoseSpec => {
  const bones: Record<string, { x: number; y: number; z: number }> = {};
  p.angles.forEach((a, i) => {
    if (!skip.has(i) && (a.x || a.y || a.z)) bones[sk.bones[i].name] = { ...a };
  });
  return { name, bones, root: [...p.root] as V3 };
};

/** Linear blend of one rest vertex in a pose (no correctives: a reference point on the torso). */
function skinPoint(
  h: HandBody,
  posed: ReturnType<typeof forward>,
  v: number,
): V3 {
  const P = h.mesh.positions;
  const p: V3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  let q: V3 = [0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const b = h.w.joints[v * INFLUENCES + k];
    if (b >= 0)
      q = add(q, scl(rApply(posed.skin[b], p), h.w.shares[v * INFLUENCES + k]));
  }
  return q;
}

/**
 * The shoulder pocket of a side: the front-most skin vertex on the torso and shoulder bones,
 * a little inside and below the shoulder joint (chosen at run time from the weights, not stored).
 */
export function shoulderPocket(h: HandBody, side: "L" | "R"): number {
  const sk = h.sk;
  const J = sk.bones[boneIndex(sk, `upper_arm.${side}`, "hold")].head;
  const torso = new Set(
    ["upper_chest", "chest", `shoulder.${side}`].map((n) =>
      boneIndex(sk, n, "hold"),
    ),
  );
  const s = side === "L" ? 1 : -1;
  const want: V3 = [J[0] - s * 0.045, J[1] - 0.03, J[2]];
  let best = -1,
    bz = -Infinity;
  const P = h.mesh.positions;
  for (let v = 0; v < vcount(h.mesh); v++) {
    let on = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (torso.has(h.w.joints[v * INFLUENCES + k]))
        on += h.w.shares[v * INFLUENCES + k];
    if (on < 0.7) continue;
    if (Math.hypot(P[3 * v] - want[0], P[3 * v + 1] - want[1]) > 0.03) continue;
    if (P[3 * v + 2] > bz) {
      bz = P[3 * v + 2];
      best = v;
    }
  }
  if (best < 0)
    throw new Error(
      `hold: no skin in front of the ${side} shoulder (is the body weighted on chest and shoulder?)`,
    );
  return best;
}

const radiusCache = new WeakMap<object, Map<string, number>>();

/**
 * A bone's skin radius: a quantile (0..1) of the rest distances of its own vertices (share at
 * least a half) to the bone. A low quantile gives the torso's front-to-back half depth.
 */
export function boneRadius(h: HandBody, b: number, quantile: number): number {
  const key = `${b}:${quantile}`;
  const c = radiusCache.get(h.w)?.get(key);
  if (c !== undefined) return c;
  const bone = h.sk.bones[b];
  const P = h.mesh.positions;
  const d: number[] = [];
  for (let v = 0; v < vcount(h.mesh); v++) {
    let s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (h.w.joints[v * INFLUENCES + k] === b)
        s += h.w.shares[v * INFLUENCES + k];
    if (s >= 0.5)
      d.push(
        segmentPoint(
          [P[3 * v], P[3 * v + 1], P[3 * v + 2]],
          bone.head,
          bone.tail,
        ).d,
      );
  }
  d.sort((x, y) => x - y);
  const r = d.length
    ? d[Math.min(d.length - 1, Math.floor(d.length * quantile))]
    : 0.03;
  if (!radiusCache.has(h.w)) radiusCache.set(h.w, new Map());
  radiusCache.get(h.w)!.set(key, r);
  return r;
}

/** Half the object's thickness from a point along a direction (where its surface is), metres. */
function surfaceAlong(depth: (p: V3) => number, from: V3, dir: V3): number {
  let lo = 0,
    hi = 0.1;
  if (depth(from) <= 0) return 0;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (depth(add(from, scl(dir, m))) > 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

interface ArmTarget {
  side: "L" | "R";
  palm: V3;
  facing: V3;
  across: V3;
  /** Elbow height below the shoulder joint, metres. */
  drop: number;
}

/** Comfort excess of an angle set against limits: degrees beyond the middle 80 % of each range. */
function excess(
  a: { x: number; y: number; z: number },
  lim: Skeleton["bones"][number]["limits"],
): number {
  let e = 0;
  for (const ax of ["x", "y", "z"] as const) {
    const l = lim[ax];
    if (!l || l[1] - l[0] < 1e-6) continue;
    const m = (l[0] + l[1]) / 2,
      half = (l[1] - l[0]) / 2;
    e += Math.max(0, Math.abs(a[ax] - m) - 0.8 * half);
  }
  return e;
}

/**
 * Places one arm: the wrist by the two-bone reach for each elbow swivel, the forearm's own turn
 * (pronation) and the hand's angles that give the wanted hand turn; the swivel and the forearm
 * turn that keep the wrist inside the middle of its range, with the elbow at the stated height.
 */
function placeArm(
  h: HandBody,
  pose: Pose,
  t: ArmTarget,
): { pose: Pose; mm: number; degrees: number } {
  const sk = h.sk;
  const S = t.side;
  const hi = boneIndex(sk, `hand.${S}`, "hold");
  const fi = boneIndex(sk, `forearm.${S}`, "hold");
  const ui = boneIndex(sk, `upper_arm.${S}`, "hold");
  const sock = sk.sockets.find((s) => s.name === `grip.${S}`);
  const palmN: V3 = [0, 0, 1];
  const acrossL: V3 = sock?.axis ? norm(perp(sock.axis, palmN)) : [1, 0, 0];
  const at: V3 = sock
    ? sub(sock.local, scl(palmN, 0.025))
    : [0, sk.bones[hi].length * 0.6, 0];
  const want = alignRotation(palmN, acrossL, norm(t.facing), norm(t.across));
  const wrist = sub(t.palm, qRot(want, at));
  const arm = new Set<number>([ui, fi, hi]);
  const tw = sk.byName.get(`forearm_twist.${S}`);
  if (tw !== undefined) arm.add(tw);
  const base = specOf(sk, pose, pose.name, arm);
  const P0 = forward(sk, pose);
  const shoulder = P0.world[ui].t;
  const axis = norm(sub(wrist, shoulder));
  const u1 = norm(perp([0, -1, 0], axis));
  const u2 = cross(axis, u1);
  const handAngles = (p: Pose) => {
    for (let it = 0; it < 8; it++) {
      const C = forward(sk, p).world[hi].q;
      p.angles[hi] = anglesOfQ(
        qNorm(qMul(qOfAngles(p.angles[hi]), qMul(qConj(C), want))),
      );
    }
  };
  const armBones = [ui, fi, ...(tw !== undefined ? [tw] : [])];
  const O: "L" | "R" = S === "L" ? "R" : "L";
  const radii = new Map<number, number>();
  for (const b of armBones) radii.set(b, boneRadius(h, b, 0.5));
  const others = [
    ...["spine", "chest", "upper_chest"].map((n) => {
      const b = boneIndex(sk, n, "hold");
      return { bone: b, r: boneRadius(h, b, 0.3) };
    }),
    ...[`upper_arm.${O}`, `forearm.${O}`, `forearm_twist.${O}`]
      .filter((n) => sk.byName.has(n))
      .map((n) => {
        const b = boneIndex(sk, n, "hold");
        return { bone: b, r: boneRadius(h, b, 0.5) };
      }),
  ];
  const evalAt = (phi: number, fy: number) => {
    const pole = add(scl(u1, Math.cos(phi)), scl(u2, Math.sin(phi)));
    const r = solvePose(sk, {
      ...base,
      reach: [{ bone: `hand.${S}`, target: wrist, pole }],
    });
    const p = r.pose;
    const fl = sk.bones[fi].limits.y ?? [-90, 90];
    p.angles[fi].y = Math.max(fl[0], Math.min(fl[1], fy));
    handAngles(p);
    // the same turn as its second angle set, when that one sits better inside the limits
    const a = p.angles[hi];
    const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
    const alt = { x: wrap(180 - a.x), y: wrap(a.y + 180), z: wrap(a.z + 180) };
    if (excess(alt, sk.bones[hi].limits) < excess(a, sk.bones[hi].limits))
      p.angles[hi] = alt;
    const posed = forward(sk, p);
    const elbowY = posed.world[fi].t[1];
    // the arm stays clear of the torso and of the other arm (bone capsules)
    let pen = 0;
    const seg = (b: number) => ({
      a: posed.world[b].t,
      b: rApply(posed.world[b], [0, sk.bones[b].length, 0]),
    });
    for (const b of armBones) {
      const s = seg(b);
      for (const f of [0.35, 0.7, 1]) {
        const q = add(s.a, scl(sub(s.b, s.a), f));
        for (const o of others) {
          const so = seg(o.bone);
          pen = Math.max(
            pen,
            o.r + radii.get(b)! - segmentPoint(q, so.a, so.b).d,
          );
        }
      }
    }
    const cost =
      Math.max(0, pen) * 2000 +
      excess(p.angles[hi], sk.bones[hi].limits) * 1.5 +
      excess(p.angles[fi], sk.bones[fi].limits) +
      excess(p.angles[ui], sk.bones[ui].limits) +
      Math.abs(elbowY - (shoulder[1] - t.drop)) * 200 +
      r.miss[0].metres * 1000;
    return { p, cost };
  };
  let best = { phi: 0, fy: 0, cost: Infinity, p: pose };
  for (let k = -12; k < 12; k++)
    for (let fy = -80; fy <= 80; fy += 20) {
      const e = evalAt((k * Math.PI) / 12, fy);
      if (e.cost < best.cost)
        best = { phi: (k * Math.PI) / 12, fy, cost: e.cost, p: e.p };
    }
  let dp = Math.PI / 24,
    df = 10;
  for (let round = 0; round < 4; round++) {
    for (const [a, b] of [
      [dp, 0],
      [-dp, 0],
      [0, df],
      [0, -df],
    ]) {
      const e = evalAt(best.phi + a, best.fy + b);
      if (e.cost < best.cost)
        best = { phi: best.phi + a, fy: best.fy + b, cost: e.cost, p: e.p };
    }
    dp /= 2;
    df /= 2;
  }
  // inside the limits at the end; what that costs is reported as the turn left
  const p = best.p;
  for (const i of arm)
    for (const ax of ["x", "y", "z"] as const) {
      const l = sk.bones[i].limits[ax];
      if (l) p.angles[i][ax] = Math.max(l[0], Math.min(l[1], p.angles[i][ax]));
    }
  const posed = forward(sk, p);
  const err = qMul(want, qConj(posed.world[hi].q));
  return {
    pose: p,
    mm: dist(rApply(posed.world[hi], at), t.palm) * 1000,
    degrees: (2 * Math.acos(Math.min(1, Math.abs(err[3]))) * 180) / Math.PI,
  };
}

/** Places a trigger finger's pad on a point: a search over its three joints and its spread. */
function triggerOn(
  h: HandBody,
  pose: Pose,
  side: "L" | "R",
  point: V3,
  depth: (p: V3) => number,
): { pose: Pose; mm: number } {
  const sk = h.sk;
  const S = handShape(h, side);
  const idx = S.fingers[0];
  const r = idx.map((b) => S.radius.get(b)!);
  const p = clonePose(pose);
  const lim = (b: number, ax: "x" | "z") => sk.bones[b].limits[ax] ?? [-20, 90];
  let best = { a: [0, 0, 0, 0], cost: Infinity, mm: Infinity };
  const set = (a: number[]) => {
    idx.forEach((b, k) => (p.angles[b].x = a[k]));
    p.angles[idx[0]].z = a[3];
  };
  const evalA = (a: number[]) => {
    set(a);
    const P = forward(sk, p);
    const pad = padPoint(sk, P, idx[2], r[2]);
    let over = 0;
    idx.forEach((b, k) => {
      for (const f of [0.4, 0.8]) {
        const q = rApply(P.world[b], [0, f * sk.bones[b].length, 0]);
        over = Math.max(over, depth(q) + r[k]);
      }
    });
    const d = dist(pad, point);
    return { cost: d + 0.3 * Math.max(0, over - 0.004), mm: d * 1000 };
  };
  const zl = lim(idx[0], "z");
  for (let a0 = 0; a0 <= 80; a0 += 10)
    for (let a1 = 0; a1 <= 90; a1 += 10)
      for (let a2 = 0; a2 <= 60; a2 += 10)
        for (const z of [zl[0], zl[0] / 2, 0, zl[1] / 2, zl[1]]) {
          const a = [a0, a1, a2, z];
          const e = evalA(a);
          if (e.cost < best.cost) best = { a, ...e };
        }
  let step = [5, 5, 5, 4];
  for (let round = 0; round < 5; round++) {
    for (let k = 0; k < 4; k++)
      for (const s of [-1, 1]) {
        const a = [...best.a];
        a[k] += s * step[k];
        const e = evalA(a);
        if (e.cost < best.cost) best = { a, ...e };
      }
    step = step.map((x) => x / 2);
  }
  set(best.a);
  idx.forEach((b) => {
    const l = lim(b, "x");
    p.angles[b].x = Math.max(l[0], Math.min(l[1], p.angles[b].x));
  });
  return { pose: p, mm: best.mm };
}

/** Solves a hold statement on a body. */
export function solveHold(
  h: HandBody,
  spec: HoldSpec,
): { pose: Pose; report: HoldReport; reply: string } {
  const sk = h.sk;
  const fr = spec.object.frames;
  if (!fr?.grip)
    throw new Error(
      "hold: the object needs frames.grip { at, axis, front }, e.g. { at: [0, -0.08, 0.1], axis: [0, 1, -0.3], front: [0, 0, 1] }",
    );
  const F = spec.hand ?? "R";
  const Sd: "L" | "R" = F === "R" ? "L" : "R";
  const st = spec.stance;
  const two = st !== "pistol_one";
  const rifle = st === "shouldered" || st === "low_ready";
  if (rifle && (!fr.butt || !fr.fore))
    throw new Error(
      `hold "${spec.name}": a ${st} hold needs frames.butt and frames.fore`,
    );
  if ((st === "shouldered" || !rifle) && !fr.sight)
    throw new Error(
      `hold "${spec.name}": a ${st} hold needs frames.sight { rear, front }`,
    );
  const elb = { ...DEFAULT_ELBOWS[st], ...(spec.elbows ?? {}) };
  const head = boneIndex(sk, "head", "hold");
  const eyeLocal = rApply(
    { q: qConj(sk.bones[head].rest.q), t: [0, 0, 0] },
    sub(spec.eye, sk.bones[head].rest.t),
  );
  const eyeAt = (P: ReturnType<typeof forward>) =>
    rApply(P.world[head], eyeLocal);
  // object frame: bore along the sight line (or the fore-end), up square to it
  const boreO = norm(
    fr.sight ? sub(fr.sight.front, fr.sight.rear) : fr.fore!.axis,
  );
  const upO = norm(perp([0, 1, 0], boreO));
  const pocketV = rifle ? shoulderPocket(h, F) : -1;
  const sF = F === "R" ? -1 : 1; // the firing side's world X sign
  let pose = solvePose(sk, { name: spec.name }).pose;
  const placeFor = (p: Pose) => {
    const P = forward(sk, p);
    const E = eyeAt(P);
    const aim = spec.aim ?? add(E, [0, 0, 10]);
    let d = norm(sub(aim, E));
    // low ready: the muzzle 30 degrees down and 15 degrees in toward the support side
    if (st === "low_ready") {
      const h0 = norm(perp(d, [0, 1, 0]));
      const inward = qRot(qAxis([0, 1, 0], (15 * Math.PI * -sF) / 180), h0);
      d = norm(add(inward, [0, -Math.tan((30 * Math.PI) / 180), 0]));
    }
    const upW = norm(perp([0, 1, 0], d));
    const q = alignRotation(boreO, upO, d, upW);
    let t: V3;
    let butt: number | undefined;
    if (rifle) {
      const pocket = skinPoint(h, P, pocketV);
      if (st === "shouldered") {
        const rel = qRot(q, sub(fr.butt!, fr.sight!.rear));
        const e = dot(sub(sub(pocket, E), rel), d);
        t = sub(add(E, scl(d, e)), qRot(q, fr.sight!.rear));
      } else t = sub(pocket, qRot(q, fr.butt!));
      butt = dist(add(qRot(q, fr.butt!), t), pocket);
    } else {
      // a pistol at arm's length on the sight line
      const ua = sk.bones[boneIndex(sk, `upper_arm.${F}`, "hold")].length;
      const fa = sk.bones[boneIndex(sk, `forearm.${F}`, "hold")].length;
      const twb = sk.byName.get(`forearm_twist.${F}`);
      const tl = twb !== undefined ? sk.bones[twb].length : 0;
      const reach = (ua + fa + tl) * (two ? 0.7 : 0.78);
      t = sub(add(E, scl(d, reach)), qRot(q, fr.sight!.rear));
    }
    return { q, t, E, butt, d };
  };
  // a long gun: neck, head tilt, the spine's turn (the stance bladed, support shoulder forward)
  // and the firing clavicle bring the pocket to the butt and the fore-end within the support
  // arm's comfortable reach (0.9 of its length)
  if (rifle) {
    const vars: [string, "x" | "y" | "z", number, number][] = [
      ["neck", "x", -5, 25],
      ["head", "z", -20, 20],
      ["head", "x", -10, 20],
      ["spine", "y", -30, 30],
      ["chest", "y", -30, 30],
      ["upper_chest", "y", -20, 20],
      [`shoulder.${F}`, "x", -10, 30],
      [`shoulder.${F}`, "z", -25, 25],
      [`shoulder.${Sd}`, "x", -10, 30],
    ];
    const ids = vars.map(([n]) => boneIndex(sk, n, "hold"));
    const su = boneIndex(sk, `upper_arm.${Sd}`, "hold");
    const armLen =
      sk.bones[su].length +
      sk.bones[boneIndex(sk, `forearm.${Sd}`, "hold")].length +
      (sk.byName.get(`forearm_twist.${Sd}`) !== undefined
        ? sk.bones[sk.byName.get(`forearm_twist.${Sd}`)!].length
        : 0) +
      0.6 * sk.bones[boneIndex(sk, `hand.${Sd}`, "hold")].length;
    const cost = (p: Pose) => {
      const pl = placeFor(p);
      const fore = add(qRot(pl.q, fr.fore!.at), pl.t);
      const reachLeft = Math.max(
        0,
        dist(forward(sk, p).world[su].t, fore) - 0.9 * armLen,
      );
      return (
        (st === "shouldered" ? pl.butt! : 0) * 1000 +
        reachLeft * 1000 +
        vars.reduce(
          (a, [n, ax], k) =>
            a +
            (/spine|chest/.test(n) ? 0.12 : 0.02) *
              Math.abs(p.angles[ids[k]][ax]),
          0,
        )
      );
    };
    let best = cost(pose);
    let step = 8;
    for (let round = 0; round < 6; round++) {
      let moved = true;
      while (moved) {
        moved = false;
        vars.forEach(([, ax, lo, hi], k) => {
          for (const s of [-1, 1]) {
            const p = clonePose(pose);
            p.angles[ids[k]][ax] = Math.max(
              lo,
              Math.min(hi, p.angles[ids[k]][ax] + s * step),
            );
            const c = cost(p);
            if (c < best - 1e-6) {
              best = c;
              pose = p;
              moved = true;
            }
          }
        });
      }
      step /= 2;
    }
  }
  if (st !== "shouldered") {
    // the head looks along the aim
    const P = forward(sk, pose);
    const E = eyeAt(P);
    const aim = spec.aim ?? add(E, [0, st === "low_ready" ? -1.5 : 0, 10]);
    pose = solvePose(sk, {
      ...specOf(sk, pose, spec.name, new Set()),
      look: { at: aim },
    }).pose;
  }
  const place = placeFor(pose);
  const toW = (p: V3) => add(qRot(place.q, p), place.t);
  const dirW = (p: V3) => qRot(place.q, p);
  const O = spec.object;
  const Pw = new Float64Array(O.positions.length);
  for (let v = 0; v < O.positions.length / 3; v++)
    Pw.set(
      toW([O.positions[3 * v], O.positions[3 * v + 1], O.positions[3 * v + 2]]),
      3 * v,
    );
  const objMesh: TriMesh = {
    positions: Pw,
    triangles: Uint32Array.from(O.triangles),
  };
  const obj: GripObject = {
    kind: "mesh",
    name: O.name ?? "the object",
    positions: Pw,
    triangles: objMesh.triangles,
  };
  const depth = objectDepth(obj);
  // the firing hand: palm on the grip's side, its across line up the grip toward the frame
  const gAt = toW(fr.grip.at),
    gAx = norm(dirW(fr.grip.axis)),
    gFr = norm(perp(dirW(fr.grip.front), gAx));
  const sideF = norm(scl(cross(gAx, gFr), F === "R" ? 1 : -1)); // out of the grip toward the firing hand
  const fixSide = dot(sideF, [sF, 0, 0]) < 0 ? scl(sideF, -1) : sideF;
  const half = surfaceAlong(depth, gAt, fixSide);
  const targets: (ArmTarget & { role: string })[] = [
    {
      role: "firing",
      side: F,
      // the web of the hand high on the back of the grip: the palm's centre a little above the
      // grip's middle and behind it
      palm: add(
        add(gAt, scl(fixSide, half + 0.006)),
        add(scl(gFr, -0.024), scl(gAx, 0.012)),
      ),
      facing: scl(fixSide, -1),
      across: gAx,
      drop: elb.firing,
    },
  ];
  if (two && rifle) {
    const fAt = toW(fr.fore!.at),
      fAx = norm(dirW(fr.fore!.axis));
    const down = norm(perp([0, -1, 0], fAx));
    const r = surfaceAlong(depth, fAt, down);
    targets.push({
      role: "support",
      side: Sd,
      palm: add(fAt, scl(down, r + 0.008)),
      facing: scl(down, -1),
      across: fAx,
      drop: elb.support,
    });
  } else if (two) {
    // the support hand on the other side of the grip, over the firing hand's fingers
    const sideS = scl(fixSide, -1);
    targets.push({
      role: "support",
      side: Sd,
      palm: add(add(gAt, scl(sideS, half + 0.045)), scl(gAx, -0.02)),
      facing: scl(fixSide, 1),
      across: norm(add(gFr, scl(gAx, 0.6))),
      drop: elb.support,
    });
  }
  const hands: HoldReport["hands"] = [];
  for (const t of targets) {
    // the support hand may turn about its palm's facing (the hand's axis across or along the
    // fore-end): the turn the arm reaches best is taken
    const spins = t.role === "support" ? [-75, -50, -25, 0, 25, 50, 75] : [0];
    let r: ReturnType<typeof placeArm> | null = null;
    for (const s of spins) {
      const q = placeArm(h, pose, {
        ...t,
        across: qRot(qAxis(norm(t.facing), (s * Math.PI) / 180), t.across),
      });
      if (!r || q.mm + 2 * q.degrees < r.mm + 2 * r.degrees) r = q;
    }
    pose = r!.pose;
    hands.push({ side: t.side, role: t.role, mm: r!.mm, degrees: r!.degrees });
  }
  if (!two) {
    // the free arm hangs relaxed
    pose.angles[boneIndex(sk, `forearm.${Sd}`, "hold")].x = 10;
  }
  // fingers: firing hand round the grip, the trigger finger along the frame or on the trigger
  const contacts: Contact[] = [];
  let trig: number | undefined;
  const fc = closeFingers(h, pose, F, {
    fingers: ["middle", "ring", "little"],
    object: obj,
  });
  pose = fc.pose;
  contacts.push(...fc.contacts);
  const idx = handShape(h, F).fingers[0];
  if (spec.trigger === "on" && fr.trigger) {
    const r = triggerOn(h, pose, F, toW(fr.trigger), depth);
    pose = r.pose;
    trig = r.mm;
  } else {
    // along the frame: straight, closed only until it lies on the frame's side
    idx.forEach((b) => (pose.angles[b].x = 0));
    const c = closeFingers(h, pose, F, {
      fingers: ["index"],
      object: obj,
      amount: { index: 0.25 },
    });
    pose = c.pose;
    contacts.push(...c.contacts);
  }
  const ft = closeThumb(h, pose, F, { object: obj });
  pose = ft.pose;
  contacts.push(...ft.contacts);
  if (two) {
    let target: GripObject = obj;
    if (!rifle) {
      // the support fingers close over the firing hand: the pistol joined with that hand's skin
      const P = skinWithCorrectives(
        h.mesh,
        sk,
        h.w,
        pose,
        h.correctives ?? [],
      ).positions;
      const own = new Set<number>([
        boneIndex(sk, `hand.${F}`, "hold"),
        ...handShape(h, F).fingers.flat(),
        ...handShape(h, F).thumb,
      ]);
      const on = new Uint8Array(vcount(h.mesh));
      for (let v = 0; v < on.length; v++) {
        let s = 0;
        for (let k = 0; k < INFLUENCES; k++)
          if (own.has(h.w.joints[v * INFLUENCES + k]))
            s += h.w.shares[v * INFLUENCES + k];
        on[v] = s >= 0.5 ? 1 : 0;
      }
      const T = h.mesh.triangles;
      const tri: number[] = [];
      const n0 = Pw.length / 3;
      for (let i = 0; i < T.length; i += 3)
        if (on[T[i]] && on[T[i + 1]] && on[T[i + 2]])
          tri.push(T[i] + n0, T[i + 1] + n0, T[i + 2] + n0);
      const pos = new Float64Array(Pw.length + P.length);
      pos.set(Pw);
      pos.set(P, Pw.length);
      target = {
        kind: "mesh",
        name: `${obj.name} and the firing hand`,
        positions: pos,
        triangles: Uint32Array.from([...Array.from(objMesh.triangles), ...tri]),
      };
    }
    const sc = closeFingers(h, pose, Sd, {
      fingers: ["index", "middle", "ring", "little"],
      object: target,
    });
    pose = sc.pose;
    contacts.push(...sc.contacts);
    const stc = closeThumb(h, pose, Sd, { object: target });
    pose = stc.pose;
    contacts.push(...stc.contacts);
  }
  // report
  const posed = forward(sk, pose);
  const E = eyeAt(posed);
  let eyeMm: number | undefined;
  if (fr.sight && st !== "low_ready") {
    const a = toW(fr.sight.rear),
      b = toW(fr.sight.front);
    const u = norm(sub(b, a));
    eyeMm = len(perp(sub(E, a), u)) * 1000;
  }
  const nearStop: string[] = [];
  const angles: string[] = [];
  for (const S of two ? [F, Sd] : [F])
    for (const n of [`upper_arm.${S}`, `forearm.${S}`, `hand.${S}`]) {
      const i = boneIndex(sk, n, "hold");
      const a = pose.angles[i];
      const parts: string[] = [];
      for (const ax of ["x", "y", "z"] as const) {
        const l = sk.bones[i].limits[ax];
        if (!l || l[1] - l[0] < 1e-6) continue;
        const f = (a[ax] - l[0]) / (l[1] - l[0]);
        parts.push(`${ax} ${Math.round(a[ax])} (${l[0]}..${l[1]})`);
        if (f < 0.05 || f > 0.95)
          nearStop.push(
            `${n} ${ax} ${Math.round(a[ax])} near its stop (${l[0]}..${l[1]})`,
          );
      }
      angles.push(`${n} ${parts.join(", ")}`);
    }
  const P = skinWithCorrectives(
    h.mesh,
    sk,
    h.w,
    pose,
    h.correctives ?? [],
  ).positions;
  const cr = crossings(P, h.mesh.triangles).count;
  const report: HoldReport = {
    place: { q: place.q, t: place.t },
    mesh: objMesh,
    eyeAt: E,
    hands,
    ...(place.butt !== undefined ? { butt: placeFor(pose).butt! * 1000 } : {}),
    ...(eyeMm !== undefined ? { eye: eyeMm } : {}),
    nearStop,
    angles,
    contacts,
    ...(trig !== undefined ? { trigger: trig } : {}),
    crossings: cr,
  };
  const reply = [
    `hold "${spec.name}" (${st}, ${F === "R" ? "right" : "left"} hand fires): ${cr} crossings on the body`,
    hands
      .map(
        (x) =>
          `${x.role} palm ${x.mm.toFixed(1)} mm and ${x.degrees.toFixed(1)} degrees from its target`,
      )
      .join("; "),
    [
      report.butt !== undefined
        ? `butt ${report.butt.toFixed(1)} mm from the shoulder pocket`
        : "",
      report.eye !== undefined
        ? `eye ${report.eye.toFixed(1)} mm off the sight line`
        : "",
      trig !== undefined
        ? `trigger pad ${trig.toFixed(1)} mm from the trigger point`
        : spec.trigger === "on"
          ? "no trigger point stated: finger along the frame"
          : "trigger finger along the frame",
    ]
      .filter(Boolean)
      .join("; "),
    nearStop.length
      ? `near a stop: ${nearStop.join("; ")}`
      : "every arm joint inside the middle 90 % of its range",
    `contacts: ${contacts.map((c) => `${c.finger} ${c.bone.endsWith(".L") ? "L" : "R"} on ${c.with}`).join(", ") || "none"}`,
    `angles: ${angles.join("; ")}`,
  ].join("\n");
  return { pose, report, reply };
}
