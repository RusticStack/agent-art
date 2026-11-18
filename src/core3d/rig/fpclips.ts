// Clips on the first-person arms rig, as statements: keys in time, each saying how the weapon moves
// from its composition (move right, down, forward; turn yaw, pitch, roll about the grip), where its
// magazine and bolt are, and where the support hand is (on the fore-end, round the firing hand, on
// the magazine, on the bolt, at a point, or hanging out of frame). Unstated fields carry over from
// the key before. The clip is baked at its frame rate: between keys every value is eased (smooth,
// or with a little overshoot: "back"), the weapon placed, each hand put on its goal for that frame
// by the analytic arm solve (warm-started from the frame before, so the elbows do not jump), the
// fingers blended between their key shapes. Hands stay on their grips by construction; the report
// gives the largest drift, the crossings of every frame and the time.

import type { Quat, Rigid, V3 } from "./math.ts";
import {
  DEG,
  add,
  lerp,
  norm,
  qAxis,
  qMul,
  qNorm,
  qRot,
  qSlerp,
  rApply,
  scl,
  sub,
  anglesOfQ,
} from "./math.ts";
import type { FpComposition, FpPose, FpRig, HandGoal, Side } from "./fparms.ts";
import {
  closeHands,
  clonePose,
  fpForward,
  fpRest,
  fpSkin,
  gripGoals,
  handGoal,
  placeGun,
  rdf,
  setGun,
  setRoot,
  solveArm,
  turnGoal,
} from "./fparms.ts";
import { handShape } from "./thumb.ts";
import { crossings } from "./measure.ts";
import { clampFingers } from "./fpfingers.ts";

export type SupportAt = "fore" | "magazine" | "bolt" | "point" | "hang";

export interface FpKey {
  /** Seconds. */
  t: number;
  /** A composition to move to (its place and elbow targets), else the clip's base. */
  compose?: FpComposition;
  /** The weapon moved right, down, forward of its composition, metres. */
  move?: [number, number, number];
  /** The weapon turned about its grip: yaw (muzzle in), pitch (muzzle up), roll (top in), degrees. */
  turn?: [number, number, number];
  /** The magazine: out along its frame's direction (m), and moved further in view (right, down, forward). */
  mag?: number;
  magMove?: [number, number, number];
  /** The bolt or slide pulled, 0..1 of its pull. */
  bolt?: number;
  /** Where the support hand is; "point" uses `supportPoint` (right, down, forward). */
  support?: SupportAt;
  supportPoint?: [number, number, number];
  /** The firing hand leaves the grip ("hang": out of frame below) for a switch. */
  firing?: "grip" | "hang";
  /** Trigger index pressed in (degrees of extra curl). */
  press?: number;
  /** Extra finger curl on both hands, degrees (inspect, regrip). */
  fidget?: number;
  /** Easing into this key: "smooth" (default), "back" (a little overshoot), "linear". */
  ease?: "smooth" | "back" | "linear";
}

export interface FpClipSpec {
  name: string;
  /** The composition the clip starts from. */
  base: FpComposition;
  keys: FpKey[];
  fps?: number;
  hand?: Side;
  /** A loop: the last key returns to the first. */
  loop?: boolean;
}

export interface FpClip {
  name: string;
  fps: number;
  times: number[];
  poses: FpPose[];
  loop: boolean;
  report: {
    /** Largest palm distance from its grip frame while attached, mm, per role. */
    drift: Record<string, number>;
    /** Crossings of the arm skin, most in any frame, and per frame. */
    crossings: number;
    perFrame: number[];
    /** The weapon's largest kick back (m), muzzle rise and roll (degrees) from the first frame. */
    kick: { back: number; rise: number; roll: number };
    ms: number;
  };
  reply: string;
}

const easeOf = (e: FpKey["ease"], s: number): number => {
  if (e === "linear") return s;
  if (e === "back") {
    const c = 1.6;
    const u = s - 1;
    return 1 + (c + 1) * u * u * u + c * u * u;
  }
  return s * s * (3 - 2 * s);
};

interface State {
  compose: FpComposition;
  move: V3;
  turn: V3;
  mag: number;
  magMove: V3;
  bolt: number;
  support: SupportAt;
  supportPoint: V3;
  firing: "grip" | "hang";
  press: number;
  fidget: number;
}

function states(spec: FpClipSpec): State[] {
  let s: State = {
    compose: spec.base,
    move: [0, 0, 0],
    turn: [0, 0, 0],
    mag: 0,
    magMove: [0, 0, 0],
    bolt: 0,
    support: spec.base.grip === "none" ? "hang" : "fore",
    supportPoint: [-0.1, 0.4, 0.2],
    firing: "grip",
    press: 0,
    fidget: 0,
  };
  return spec.keys.map((k) => {
    s = {
      compose: k.compose ?? s.compose,
      move: k.move ? ([...k.move] as V3) : s.move,
      turn: k.turn ? ([...k.turn] as V3) : s.turn,
      mag: k.mag ?? s.mag,
      magMove: k.magMove ? ([...k.magMove] as V3) : s.magMove,
      bolt: k.bolt ?? s.bolt,
      support: k.support ?? s.support,
      supportPoint: k.supportPoint
        ? ([...k.supportPoint] as V3)
        : s.supportPoint,
      firing: k.firing ?? s.firing,
      press: k.press ?? s.press,
      fidget: k.fidget ?? s.fidget,
    };
    return s;
  });
}

/** The weapon's placement for a state (right hand fires unless stated). */
function gunPlace(rig: FpRig, s: State, F: Side): Rigid {
  const g = placeGun(rig.gun, s.compose.place, F);
  const sgn = F === "R" ? 1 : -1;
  const pivot = rApply(g, rig.gun.frames.grip.at);
  // yaw about up, pitch about the frame's horizontal, roll about the bore (view axes)
  const bore = qRot(g.q, [0, 0, 1]);
  const R = qMul(
    qAxis(bore, -sgn * s.turn[2] * DEG),
    qMul(
      qAxis([0, 1, 0], sgn * s.turn[0] * DEG),
      qAxis([1, 0, 0], -s.turn[1] * DEG),
    ),
  );
  const q = qNorm(qMul(R, g.q));
  const t = add(
    add(pivot, qRot(R, sub(g.t, pivot))),
    rdf([sgn * s.move[0], s.move[1], s.move[2]]),
  );
  return { q, t };
}

const lerpRigid = (a: Rigid, b: Rigid, s: number): Rigid => ({
  q: qSlerp(a.q, b.q, s),
  t: lerp(a.t, b.t, s),
});

/** The magazine's base (its far end along `out`) in weapon space. */
function magBase(rig: FpRig): V3 {
  const fr = rig.gun.frames.magazine;
  const p = rig.parts.find((x) => x.name === "weapon_magazine");
  if (!fr || !p) return [0, -0.15, 0.1];
  let best = -Infinity;
  for (let v = p.v0; v < p.v1; v++) {
    const q: V3 = [
      rig.mesh.positions[3 * v],
      rig.mesh.positions[3 * v + 1],
      rig.mesh.positions[3 * v + 2],
    ];
    best = Math.max(best, dot3(sub(q, fr.at), fr.out));
  }
  return add(fr.at, scl(norm(fr.out), best));
}
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The support hand's goal in a mode, on the weapon as placed in a pose. */
function supportGoal(
  rig: FpRig,
  pose: FpPose,
  mode: SupportAt,
  s: State,
  F: Side,
): HandGoal | null {
  const Sd: Side = F === "R" ? "L" : "R";
  const P = fpForward(rig, pose);
  const W = P.world[rig.roots.weapon];
  const sgn = F === "R" ? 1 : -1;
  if (mode === "hang") return null;
  if (mode === "fore") {
    const role = s.compose.grip ?? (rig.gun.frames.fore ? "support" : "wrap");
    if (role === "none") return null;
    return gripGoals(rig, W, F, role)[1] ?? null;
  }
  const side = qRot(W.q, [sgn, 0, 0]); // the weapon's support side
  if (mode === "magazine") {
    const M = P.world[rig.roots.magazine];
    const out = qRot(W.q, norm(rig.gun.frames.magazine?.out ?? [0, -1, 0]));
    const restAt = rig.sk.bones[rig.roots.magazine].rest.t;
    const base = rApply(M, sub(magBase(rig), restAt));
    // the palm on the magazine's support side near its base, thumb toward the muzzle
    const palm = add(add(base, scl(out, -0.03)), scl(side, 0.026));
    return {
      ...handGoal(rig, Sd, palm, scl(side, -1), qRot(W.q, [0, 0, 1])),
      turns: [{ name: "spin", axis: side, pivot: palm, range: 60 }],
    };
  }
  if (mode === "bolt") {
    const B = P.world[rig.roots.bolt];
    // from the support side: the palm on the handle's side, thumb toward the muzzle
    const palm = add(B.t, scl(side, 0.03));
    return {
      ...handGoal(rig, Sd, palm, scl(side, -1), qRot(W.q, [0, 0, 1])),
      turns: [{ name: "spin", axis: side, pivot: palm, range: 60 }],
    };
  }
  // a point in view, palm turned up and in
  const p = rdf([
    sgn * s.supportPoint[0],
    s.supportPoint[1],
    s.supportPoint[2],
  ]);
  return {
    ...handGoal(rig, Sd, p, norm([sgn * 0.5, 1, 0.3]), [0, 0, 1]),
    turns: [],
  };
}

const blendGoal = (a: HandGoal, b: HandGoal, s: number): HandGoal =>
  a === b || s >= 1
    ? b
    : s <= 0
      ? a
      : sameGoal(a, b)
        ? b
        : {
            ...b,
            q: qSlerp(a.q, b.q, s),
            palm: lerp(a.palm, b.palm, s),
            turns: [],
          };
const sameGoal = (a: HandGoal, b: HandGoal) =>
  a.side === b.side &&
  (a.turns?.length ?? 0) === (b.turns?.length ?? 0) &&
  a.palm.every((x, i) => Math.abs(x - b.palm[i]) < 0.02);

/** Builds a clip: keys eased and baked at the frame rate, hands placed per frame. */
export function fpClip(rig: FpRig, spec: FpClipSpec): FpClip {
  const t0 = performance.now();
  const F = spec.hand ?? "R",
    Sd: Side = F === "R" ? "L" : "R";
  const fps = spec.fps ?? 30;
  if (!spec.keys.length || spec.keys[0].t !== 0)
    throw new Error(
      `fp clip "${spec.name}": give keys from t: 0, e.g. keys: [{ t: 0 }, { t: 0.2, move: [0, 0, -0.03] }]`,
    );
  for (let k = 1; k < spec.keys.length; k++)
    if (!(spec.keys[k].t > spec.keys[k - 1].t))
      throw new Error(
        `fp clip "${spec.name}": key times must rise (${spec.keys[k].t} after ${spec.keys[k - 1].t})`,
      );
  const st = states(spec);
  // finger shapes: closed on the grips (from the hold solver's grip code at the base), and open
  const base = (() => {
    const p = fpRest(rig, "fingers");
    setGun(rig, p, gunPlace(rig, st[0], F));
    for (const g of gripGoals(
      rig,
      gunPlace(rig, st[0], F),
      F,
      spec.base.grip ?? (rig.gun.frames.fore ? "support" : "wrap"),
    ))
      solveArm(rig, p, g, {
        elbow: rdf([0.2, 0.5, 0]),
        shoulder: rdf([0.2, 0.28, -0.12]),
      });
    closeHands(rig, p, {
      hand: F,
      support: spec.base.grip ?? (rig.gun.frames.fore ? "support" : "wrap"),
    });
    return p;
  })();
  const fingerBones: Record<Side, number[]> = {
    L: [
      ...handShape(rig.sides.L, "L").thumb,
      ...handShape(rig.sides.L, "L").fingers.flat(),
    ],
    R: [
      ...handShape(rig.sides.R, "R").thumb,
      ...handShape(rig.sides.R, "R").fingers.flat(),
    ],
  };
  const relaxed = (_b: number, k: number) => ({
    x: [25, 35, 25][k % 3],
    y: 0,
    z: 0,
  });
  const idx = handShape(rig.sides[F], F).fingers[0];
  const T = spec.keys[spec.keys.length - 1].t;
  const n = Math.max(1, Math.round(T * fps));
  const times: number[] = [];
  const poses: FpPose[] = [];
  const drift: Record<string, number> = { firing: 0, support: 0 };
  const perFrame: number[] = [];
  let prev: Partial<Record<Side, { dir: V3; turns: number[] }>> = {};
  const kept = new Map<string, number[]>();
  const elbowOf = (c: FpComposition, role: "firing" | "support") => {
    const t = role === "firing" ? c.firing : (c.support ?? c.firing);
    const sgn = F === "R" ? 1 : -1;
    return {
      elbow: rdf([sgn * t.elbow[0], t.elbow[1], t.elbow[2]]),
      shoulder: rdf([sgn * t.shoulder[0], t.shoulder[1], t.shoulder[2]]),
    };
  };
  const first = gunPlace(rig, st[0], F);
  const kick = { back: 0, rise: 0, roll: 0 };
  for (let f = 0; f <= n; f++) {
    const t = (T * f) / n;
    let k = 0;
    while (k < spec.keys.length - 2 && spec.keys[k + 1].t < t) k++;
    const a = st[k],
      b = st[Math.min(k + 1, st.length - 1)];
    const ka = spec.keys[k],
      kb = spec.keys[Math.min(k + 1, spec.keys.length - 1)];
    const span = kb.t - ka.t;
    const s =
      span > 0
        ? easeOf(kb.ease, Math.max(0, Math.min(1, (t - ka.t) / span)))
        : 1;
    const pose = clonePose(base, `${spec.name}@${t.toFixed(3)}`);
    const place = lerpRigid(gunPlace(rig, a, F), gunPlace(rig, b, F), s);
    const back = -dot3(sub(place.t, first.t), qRot(first.q, [0, 0, 1]));
    kick.back = Math.max(kick.back, back);
    const dq = anglesOfQ(qMul(qConjQ(first.q), place.q));
    kick.rise = Math.max(kick.rise, -dq.x);
    kick.roll = Math.max(kick.roll, Math.abs(dq.z));
    // magazine and bolt
    const fr = rig.gun.frames;
    const out = norm(fr.magazine?.out ?? [0, -1, 0]);
    const magOut = a.mag + (b.mag - a.mag) * s;
    const mm = lerp(a.magMove, b.magMove, s);
    setGun(rig, pose, place, {
      magazine: { q: [0, 0, 0, 1], t: scl(out, magOut) },
      bolt: a.bolt + (b.bolt - a.bolt) * s,
    });
    if (mm[0] || mm[1] || mm[2]) {
      const M = fpForward(rig, pose).world[rig.roots.magazine];
      setRoot(
        rig,
        pose,
        rig.roots.magazine,
        M.q,
        add(M.t, rdf([(F === "R" ? 1 : -1) * mm[0], mm[1], mm[2]])),
      );
    }
    // the hands
    const goals: {
      role: "firing" | "support";
      g: HandGoal;
      attached: boolean;
    }[] = [];
    const fGoal = gripGoals(rig, place, F, "none")[0];
    if (a.firing === "grip" && b.firing === "grip")
      goals.push({ role: "firing", g: fGoal, attached: true });
    else {
      const hangPt = handGoal(
        rig,
        F,
        rdf([0.25, 0.75, 0.05]),
        norm([0, 1, 0.2]),
        [0, 0, 1],
      );
      const ga = a.firing === "grip" ? fGoal : hangPt,
        gb = b.firing === "grip" ? fGoal : hangPt;
      goals.push({ role: "firing", g: blendGoal(ga, gb, s), attached: false });
    }
    const sa = supportGoal(rig, pose, a.support, a, F),
      sb = supportGoal(rig, pose, b.support, b, F);
    const hangS = handGoal(
      rig,
      Sd,
      rdf([-0.25, 0.8, 0.0]),
      norm([0, 1, 0.2]),
      [0, 0, 1],
    );
    const supG = blendGoal(sa ?? hangS, sb ?? hangS, s);
    const supAttached =
      a.support === b.support && a.support !== "hang" && a.support !== "point";
    goals.push({ role: "support", g: supG, attached: supAttached });
    for (const { role, g, attached } of goals) {
      const S = role === "firing" ? F : Sd;
      const ea = elbowOf(a.compose, role),
        eb = elbowOf(b.compose, role);
      const pr = prev[S];
      const turnsN = g.turns?.length ?? 0;
      const modeKey = `${S}:${role === "firing" ? (a.firing === b.firing ? a.firing : "move") : a.support === b.support ? a.support : "move"}`;
      const remembered = kept.get(modeKey);
      const usePrev = !!pr && pr.turns.length === turnsN;
      const moving = a.compose !== b.compose;
      const fixed = moving
        ? null
        : remembered && remembered.length === turnsN
          ? remembered
          : usePrev
            ? pr!.turns
            : null;
      const goal = fixed ? { ...turnGoal(g, fixed), turns: [] } : g;
      const r = solveArm(rig, pose, goal, {
        elbow: lerp(ea.elbow, eb.elbow, s),
        shoulder: lerp(ea.shoulder, eb.shoulder, s),
        ...(pr ? { prev: pr.dir, cone: 60 } : {}),
        ...(attached ? { hold: 2 } : {}),
      });
      const tu = fixed ?? r.turns;
      if (!remembered && turnsN && !moving) kept.set(modeKey, tu);
      prev = { ...prev, [S]: { dir: r.dir, turns: tu } };
      if (attached) {
        // drift: the palm against the grip frame itself (the goal with the turns chosen at the start)
        drift[role] = Math.max(drift[role], r.mm);
      }
    }
    // fingers: closed where a hand holds the weapon, relaxed where it does not; blended
    for (const S of [F, Sd]) {
      const holdA = S === F ? a.firing === "grip" : a.support === "fore";
      const holdB = S === F ? b.firing === "grip" : b.support === "fore";
      const ha = holdA ? 1 : 0,
        hb = holdB ? 1 : 0;
      const w = ha + (hb - ha) * s;
      fingerBones[S].forEach((bi, j) => {
        const c = base.angles[bi],
          r0 = relaxed(bi, j);
        const half =
          S !== F &&
          (a.support === "magazine" ||
            a.support === "bolt" ||
            b.support === "magazine" ||
            b.support === "bolt")
            ? 0.6
            : 0;
        const ww = Math.max(w, half);
        pose.angles[bi] = {
          x: r0.x + (c.x - r0.x) * ww,
          y: c.y * ww,
          z: c.z * ww,
        };
      });
    }
    const press = a.press + (b.press - a.press) * s;
    if (press) for (const bi of idx) pose.angles[bi].x += press / 3;
    const fid = a.fidget + (b.fidget - a.fidget) * s;
    if (fid)
      for (const S of [F, Sd])
        for (const bi of fingerBones[S]) pose.angles[bi].x += fid * 0.5;
    // every finger joint inside its range in every frame
    clampFingers(rig, pose);
    times.push(t);
    poses.push(pose);
    const P = fpSkin(rig, pose);
    perFrame.push(
      crossings(
        P.subarray(0, rig.armsV * 3),
        Uint32Array.from(rig.mesh.triangles).subarray(0, rig.armsT * 3),
      ).count,
    );
  }
  const ms = performance.now() - t0;
  const most = Math.max(...perFrame);
  const reply = `fp clip "${spec.name}": ${poses.length} frames at ${fps} per second (${T.toFixed(2)} s${spec.loop ? ", loops" : ""}); hands on their grips within ${drift.firing.toFixed(1)} mm (firing), ${drift.support.toFixed(1)} mm (support) while held; crossings at most ${most} in a frame; weapon kick back ${(kick.back * 1000).toFixed(0)} mm, muzzle rise ${kick.rise.toFixed(1)}, roll ${kick.roll.toFixed(1)} degrees; ${(ms / 1000).toFixed(1)} s`;
  return {
    name: spec.name,
    fps,
    times,
    poses,
    loop: !!spec.loop,
    report: { drift, crossings: most, perFrame, kick, ms },
    reply,
  };
}

const qConjQ = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/**
 * The clip statements for a composition set (long gun or pistol): fire, burst, reload, idle, walk,
 * sprint, raise, lower, aim in and out, inspect, switch away, draw. Every number is stated here and
 * can be changed: `fpClip(rig, { ...FP_CLIPS.long(comps).fire, keys: [...] })`.
 */
export function fpClipSpecs(
  comps: Partial<
    Record<"ready" | "ads" | "lowered" | "sprint" | "pistol_two", FpComposition>
  >,
  size: "long" | "pistol",
): Record<string, FpClipSpec> {
  const ready = size === "long" ? comps.ready! : comps.pistol_two!;
  const out: Record<string, FpClipSpec> = {};
  // fire: kick back 30 mm (pistol 22), muzzle rise 5 degrees (pistol 8), roll 1.5, recovery with a
  // little overshoot; the trigger pressed; a pistol's slide cycles
  const kickB = size === "long" ? 0.03 : 0.022,
    rise = size === "long" ? 5 : 8;
  const shot = (t: number): FpKey[] => [
    {
      t: t + 0.03,
      move: [0.004, -0.004, -kickB],
      turn: [0, rise * 0.6, 1.5],
      press: 12,
      ease: "linear",
      ...(size === "pistol" ? { bolt: 1 } : {}),
    },
    {
      t: t + 0.08,
      move: [0.003, -0.006, -kickB * 0.7],
      turn: [0, rise, 1],
      press: 6,
      ...(size === "pistol" ? { bolt: 0 } : {}),
    },
    {
      t: t + 0.2,
      move: [0, 0.001, 0.003],
      turn: [0, -rise * 0.12, -0.2],
      press: 0,
      ease: "back",
    },
    { t: t + 0.3, move: [0, 0, 0], turn: [0, 0, 0] },
  ];
  out.fire = { name: "fire", base: ready, keys: [{ t: 0 }, ...shot(0)] };
  // a three-round burst at 0.1 s per round (the recoil builds: muzzle rise adds)
  const burst: FpKey[] = [{ t: 0 }];
  for (let r = 0; r < 3; r++) {
    const t = r * 0.1;
    burst.push(
      {
        t: t + 0.03,
        move: [0.004, -0.004, -kickB],
        turn: [0, rise * (0.6 + 0.5 * r), 1.5],
        press: 12,
        ease: "linear",
        ...(size === "pistol" ? { bolt: 1 } : {}),
      },
      {
        t: t + 0.08,
        move: [0.003, -0.006, -kickB * 0.6],
        turn: [0, rise * (0.8 + 0.5 * r), 1],
        press: 10,
        ...(size === "pistol" ? { bolt: 0 } : {}),
      },
    );
  }
  burst.push(
    {
      t: 0.42,
      move: [0, 0.001, 0.003],
      turn: [0, -0.6, -0.2],
      press: 0,
      ease: "back",
    },
    { t: 0.55, move: [0, 0, 0], turn: [0, 0, 0] },
  );
  out.burst = { name: "burst", base: ready, keys: burst };
  if (size === "long") {
    // reload: the weapon turns to show the magazine; the support hand leaves the fore-end, takes the
    // magazine, pulls it out and drops it, brings a new one up, seats it, racks the bolt and returns
    out.reload = {
      name: "reload",
      base: ready,
      keys: [
        { t: 0 },
        {
          t: 0.3,
          turn: [-12, 12, -35],
          move: [-0.06, -0.08, -0.03],
          support: "magazine",
        },
        { t: 0.5, mag: 0.12, ease: "linear" },
        {
          t: 0.75,
          mag: 0.16,
          magMove: [0.05, 0.5, -0.05],
          support: "point",
          supportPoint: [-0.1, 0.38, 0.2],
        },
        { t: 1.15, mag: 0.14, magMove: [-0.02, 0.12, 0], support: "magazine" },
        { t: 1.45, mag: 0.04, magMove: [0, 0, 0] },
        { t: 1.6, mag: 0, ease: "back" },
        {
          t: 1.85,
          turn: [-10, 10, -30],
          move: [-0.05, -0.06, -0.02],
          support: "bolt",
        },
        { t: 2.0, bolt: 1, ease: "linear" },
        { t: 2.1, bolt: 0, ease: "linear" },
        {
          t: 2.5,
          turn: [0, 0, 0],
          move: [0, 0, 0],
          support: "fore",
          ease: "back",
        },
      ],
    };
  } else {
    // pistol: the firing thumb drops the magazine, the support hand brings a new one, seats it, and
    // releases the slide (held back, then forward)
    out.reload = {
      name: "reload",
      base: ready,
      keys: [
        { t: 0, bolt: 1 },
        {
          t: 0.25,
          turn: [-10, 15, -10],
          move: [0.01, -0.03, -0.04],
          support: "point",
          supportPoint: [-0.06, 0.32, 0.25],
        },
        { t: 0.45, mag: 0.18, magMove: [0, 0.4, 0], ease: "linear" },
        { t: 0.8, mag: 0.1, magMove: [-0.04, 0.2, 0], support: "magazine" },
        { t: 1.05, mag: 0.02, magMove: [0, 0, 0] },
        { t: 1.15, mag: 0, ease: "back" },
        { t: 1.35, support: "bolt" },
        { t: 1.45, bolt: 0, ease: "linear" },
        {
          t: 1.8,
          turn: [0, 0, 0],
          move: [0, 0, 0],
          support: "fore",
          ease: "back",
        },
      ],
    };
  }
  // idle: breathing sway (4 s loop: 6 mm up and down, half a degree of roll)
  out.idle = {
    name: "idle",
    base: ready,
    loop: true,
    keys: [
      { t: 0 },
      { t: 1, move: [0.002, -0.006, 0], turn: [0.3, 0.4, 0.5] },
      { t: 2, move: [0, 0, 0.002], turn: [0, 0, 0] },
      { t: 3, move: [-0.002, -0.004, 0], turn: [-0.3, 0.2, -0.4] },
      { t: 4, move: [0, 0, 0], turn: [0, 0, 0] },
    ],
  };
  // walk: one step each 0.5 s; the weapon bobs 12 mm and sways 8 mm
  out.walk = {
    name: "walk",
    base: ready,
    loop: true,
    keys: [
      { t: 0 },
      { t: 0.25, move: [0.008, 0.012, 0], turn: [1, -0.8, 1.2] },
      { t: 0.5, move: [0, 0, 0], turn: [0, 0, 0] },
      { t: 0.75, move: [-0.008, 0.012, 0], turn: [-1, -0.8, -1.2] },
      { t: 1.0, move: [0, 0, 0], turn: [0, 0, 0] },
    ],
  };
  const sprint = size === "long" ? comps.sprint : comps.sprint;
  if (sprint)
    out.sprint = {
      name: "sprint",
      base: sprint,
      loop: true,
      keys: [
        { t: 0 },
        { t: 0.18, move: [0.03, 0.03, 0], turn: [4, -3, 5] },
        { t: 0.36, move: [0, 0, 0], turn: [0, 0, 0] },
        { t: 0.54, move: [-0.03, 0.03, 0], turn: [-4, -3, -5] },
        { t: 0.72, move: [0, 0, 0], turn: [0, 0, 0] },
      ],
    };
  if (comps.lowered) {
    out.lower = {
      name: "lower",
      base: ready,
      keys: [{ t: 0 }, { t: 0.35, compose: comps.lowered, ease: "back" }],
    };
    out.raise = {
      name: "raise",
      base: comps.lowered,
      keys: [{ t: 0 }, { t: 0.3, compose: ready, ease: "back" }],
    };
  }
  if (comps.ads) {
    out.aim_in = {
      name: "aim_in",
      base: ready,
      keys: [{ t: 0 }, { t: 0.22, compose: comps.ads, ease: "back" }],
    };
    out.aim_out = {
      name: "aim_out",
      base: comps.ads,
      keys: [{ t: 0 }, { t: 0.2, compose: ready, ease: "back" }],
    };
  }
  // inspect: rolled out to show the side, turned, fingers adjusting, back
  out.inspect = {
    name: "inspect",
    base: ready,
    keys: [
      { t: 0 },
      { t: 0.5, turn: [-25, 10, -45], move: [-0.04, -0.03, -0.03] },
      { t: 0.8, fidget: 15 },
      { t: 1.1, fidget: 0 },
      { t: 1.6, turn: [20, 15, 30], move: [-0.02, -0.04, -0.02] },
      { t: 2.2, turn: [0, 0, 0], move: [0, 0, 0], ease: "back" },
    ],
  };
  // switch away: the weapon drops out of the bottom of the frame; draw: it comes up from there
  out.switch_away = {
    name: "switch_away",
    base: ready,
    keys: [
      { t: 0 },
      { t: 0.4, move: [0.05, 0.35, -0.1], turn: [10, -40, 30], ease: "smooth" },
    ],
  };
  out.draw = {
    name: "draw",
    base: ready,
    keys: [
      { t: 0, move: [0.05, 0.35, -0.1], turn: [10, -40, 30] },
      { t: 0.45, move: [0, 0, 0], turn: [0, 0, 0], ease: "back" },
    ],
  };
  return out;
}
