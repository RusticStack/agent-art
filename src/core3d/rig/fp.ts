// The first-person view as a statement: a camera (field of view, near plane, frame shape, at the
// eye or free) and the held object placed in the camera's own space (right, down, forward of the
// eye; turned in toward the frame's centre, canted, pitched). The hold solver then places both
// arms on the object's grip frames from the body's shoulders, elbows low so the upper arms stay
// under the frame. Presets: hip (ready), aim down the sights, lowered, sprint carry, per object
// size (a long gun has a fore-end; a pistol has not). The arms-only part is cut square across
// the upper arm, closed, with weights and correctives kept; the check projects the cut ring and
// the upper arm above it into the frame and says whether any of it shows.

import type { Quat, V3 } from "./math.ts";
import {
  DEG,
  add,
  cross,
  dot,
  norm,
  perp,
  qAxis,
  qMul,
  qRot,
  rApply,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Pose } from "./pose.ts";
import { forward, solvePose } from "./pose.ts";
import { boneIndex } from "./skeleton.ts";
import type { Skeleton } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
import type { Corrective } from "./corrective.ts";
import { skinWithCorrectives } from "./corrective.ts";
import type { HandBody } from "./grip.ts";
import { alignRotation } from "./grip.ts";
import { spreadSpine } from "./girdle.ts";
import type { HoldReport, HoldSpec, HoldStance } from "./hold.ts";
import { solveHold } from "./hold.ts";
import type { CutPart } from "./cut.ts";
import { cutOffsets, cutPart, cutWeights } from "./cut.ts";

/** The first-person camera: where it is, where it looks, its frame. */
export interface FpCamera {
  at: V3;
  look: V3;
  up: V3;
  /** The frame's right (world). */
  right: V3;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Near plane, metres. */
  near: number;
  /** Frame width over height (16:9 is 1.778). */
  aspect: number;
}

/** Where the held object sits in the camera's space. */
export interface FpWeapon {
  /**
   * The object point placed at `offset`: "sight" (the rear sight, default) or "grip" (the grip
   * frame's centre).
   */
  anchor?: "sight" | "grip";
  /** Right, down, forward of the camera, metres. */
  offset: [number, number, number];
  /** The muzzle turned in toward the frame's centre, degrees. */
  yaw?: number;
  /** The muzzle raised (negative lowers it), degrees. */
  pitch?: number;
  /** The object canted, top toward the frame's centre, degrees. */
  roll?: number;
}

export type FpPreset = "hip" | "ads" | "lowered" | "sprint";

/**
 * The presets, per object size: where the object sits (FpWeapon) and the elbow drops below the
 * shoulders (metres). Long guns (with a fore-end) and pistols differ; every number can be stated
 * instead.
 */
export const FP_PRESETS: Record<
  "long" | "pistol",
  Record<
    FpPreset,
    { weapon: FpWeapon; elbows: { firing: number; support: number } }
  >
> = {
  long: {
    hip: {
      weapon: {
        anchor: "grip",
        offset: [0.15, 0.16, 0.32],
        yaw: 10,
        pitch: 7,
        roll: 8,
      },
      elbows: { firing: 0.26, support: 0.3 },
    },
    ads: {
      weapon: { offset: [0, 0, 0.2], yaw: 0, pitch: 0, roll: 0 },
      elbows: { firing: 0.24, support: 0.28 },
    },
    lowered: {
      weapon: {
        anchor: "grip",
        offset: [0.14, 0.2, 0.3],
        yaw: 14,
        pitch: -25,
        roll: 10,
      },
      elbows: { firing: 0.3, support: 0.34 },
    },
    sprint: {
      weapon: {
        anchor: "grip",
        offset: [0.12, 0.22, 0.3],
        yaw: 50,
        pitch: -12,
        roll: 30,
      },
      elbows: { firing: 0.32, support: 0.34 },
    },
  },
  pistol: {
    hip: {
      weapon: {
        anchor: "grip",
        offset: [0.11, 0.2, 0.42],
        yaw: 6,
        pitch: 4,
        roll: 4,
      },
      elbows: { firing: 0.3, support: 0.36 },
    },
    ads: {
      weapon: { offset: [0, 0, 0.45], yaw: 0, pitch: 0, roll: 0 },
      elbows: { firing: 0.2, support: 0.3 },
    },
    lowered: {
      weapon: {
        anchor: "grip",
        offset: [0.1, 0.2, 0.34],
        yaw: 10,
        pitch: -30,
        roll: 6,
      },
      elbows: { firing: 0.32, support: 0.36 },
    },
    sprint: {
      weapon: {
        anchor: "grip",
        offset: [0.13, 0.21, 0.3],
        yaw: 18,
        pitch: -45,
        roll: 10,
      },
      elbows: { firing: 0.36, support: 0.4 },
    },
  },
};

export interface FpSpec {
  name: string;
  object: HoldSpec["object"];
  /** The firing-side eye at rest (world); the camera sits there unless stated free. */
  eye: V3;
  preset?: FpPreset;
  /** Where the object sits in view (overrides the preset's). */
  weapon?: FpWeapon;
  /** Elbow drops below the shoulders, metres (override the preset's). */
  elbows?: { firing?: number; support?: number };
  /** Two hands (default) or one (a pistol only). */
  hands?: 1 | 2;
  /** The firing hand (default "R"). */
  hand?: "L" | "R";
  trigger?: "on" | "along";
  camera?: {
    /** Vertical field of view, degrees (default 60). */
    fov?: number;
    /** Near plane, metres (default 0.03). */
    near?: number;
    /** Width over height (default 16 / 9). */
    aspect?: number;
    /** Moved from the eye, metres, in the camera's right, up, forward. */
    offset?: [number, number, number];
    /** A free camera instead of the eye: position and look (up is world up). */
    free?: { at: V3; look: V3 };
  };
  /** The upper arm cut for the arms-only part, as a share of its length from the shoulder (default 0.45). */
  cut?: number;
  /** The body's pose before the arms are placed (default rest). */
  start?: Pose;
  /** Trunk twist bringing the support shoulder forward for a long gun, degrees (default 20; the head turns back). */
  twist?: number;
  /** Cost per metre of an elbow off its drop (default 3000: the elbows stay under the frame). */
  elbowWeight?: number;
}

export interface FpFrame {
  /** The cut ring's vertices inside the frame, of all. */
  ring: { inFrame: number; of: number; marginDeg: number };
  /** Vertices of the upper arms above the cut inside the frame. */
  upperArm: number;
  /** Vertices of the chest, shoulders, neck inside the frame (the head is hidden in first person). */
  trunk: number;
  /** Share of each hand's vertices inside the frame, 0..1. */
  hands: Record<string, number>;
  /** The grip and the muzzle in the frame, -1..1 (x right, y up). */
  grip: [number, number];
  muzzle?: [number, number];
}

export interface FpReport {
  pose: Pose;
  camera: FpCamera;
  place: { q: Quat; t: V3 };
  weapon: FpWeapon;
  hold: HoldReport;
  frame: FpFrame;
  reply: string;
}

/** The camera at the eye of a pose (or free), looking where the head looks. */
export function fpCamera(
  h: HandBody,
  pose: Pose,
  eye: V3,
  c: FpSpec["camera"] = {},
): FpCamera {
  const sk = h.sk;
  const head = boneIndex(sk, "head", "first-person camera");
  const P = forward(sk, pose);
  const rest = sk.bones[head].rest;
  const local = qRot(
    [-rest.q[0], -rest.q[1], -rest.q[2], rest.q[3]],
    sub(eye, rest.t),
  );
  let at = rApply(P.world[head], local);
  // the head's forward: the rest forward (+Z) carried by the head's turn from rest
  const turn = qMul(P.world[head].q, [
    -rest.q[0],
    -rest.q[1],
    -rest.q[2],
    rest.q[3],
  ]);
  let look = norm(qRot(turn, [0, 0, 1]));
  if (c.free) {
    at = c.free.at;
    look = norm(c.free.look);
  }
  const up = norm(perp([0, 1, 0], look));
  const right = norm(cross(look, up));
  if (c.offset)
    at = add(
      at,
      add(
        add(scl(right, c.offset[0]), scl(up, c.offset[1])),
        scl(look, c.offset[2]),
      ),
    );
  return {
    at,
    look,
    up,
    right,
    fov: c.fov ?? 60,
    near: c.near ?? 0.03,
    aspect: c.aspect ?? 16 / 9,
  };
}

/** The object's world placement from where it sits in the camera's space. */
export function placeInView(
  cam: FpCamera,
  object: HoldSpec["object"],
  w: FpWeapon,
  hand: "L" | "R" = "R",
): { q: Quat; t: V3 } {
  const fr = object.frames;
  const boreO = norm(
    fr.sight ? sub(fr.sight.front, fr.sight.rear) : fr.fore!.axis,
  );
  const upO = norm(perp([0, 1, 0], boreO));
  // in toward the centre: a right-hand weapon's muzzle turns left
  const s = hand === "R" ? 1 : -1;
  let q = alignRotation(boreO, upO, cam.look, cam.up);
  const yaw = qAxis(cam.up, s * (w.yaw ?? 0) * DEG);
  const pitch = qAxis(cam.right, (w.pitch ?? 0) * DEG);
  q = qMul(qMul(pitch, yaw), q);
  const bore = qRot(q, boreO);
  const roll = qAxis(bore, -s * (w.roll ?? 0) * DEG);
  q = qMul(roll, q);
  const anchorO = w.anchor === "grip" || !fr.sight ? fr.grip.at : fr.sight.rear;
  const o = w.offset;
  const at = add(
    cam.at,
    add(add(scl(cam.right, s * o[0]), scl(cam.up, -o[1])), scl(cam.look, o[2])),
  );
  return { q, t: sub(at, qRot(q, anchorO)) };
}

/** A world point in the frame: x right, y up, -1..1 at the frame's edges (null behind the near plane). */
export function inFrame(cam: FpCamera, p: V3): [number, number] | null {
  const d = sub(p, cam.at);
  const z = dot(d, cam.look);
  if (z < cam.near) return null;
  const ty = Math.tan((cam.fov * DEG) / 2);
  const tx = ty * cam.aspect;
  return [dot(d, cam.right) / z / tx, dot(d, cam.up) / z / ty];
}

const armChain = (sk: Skeleton, side: "L" | "R"): Set<number> => {
  const out = new Set<number>();
  const add1 = (i: number) => {
    out.add(i);
    for (const c of sk.bones[i].children) add1(c);
  };
  add1(boneIndex(sk, `upper_arm.${side}`, "first-person arms"));
  return out;
};

/**
 * Which body vertices the arms-only part keeps: mostly weighted on an arm (upper arm and below)
 * and past a plane square to the upper arm at `cut` of its length from the shoulder.
 */
export function armsKeep(
  h: HandBody,
  cut = 0.45,
  sides: ("L" | "R")[] = ["L", "R"],
): (v: number) => boolean {
  const sk = h.sk;
  const P = h.mesh.positions;
  const chains = sides.map((S) => {
    const ui = boneIndex(sk, `upper_arm.${S}`, "first-person arms");
    const b = sk.bones[ui];
    const d = norm(sub(b.tail, b.head));
    return {
      set: armChain(sk, S),
      at: add(b.head, scl(sub(b.tail, b.head), cut)),
      d,
    };
  });
  return (v: number) => {
    const p: V3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    for (const c of chains) {
      let s = 0;
      for (let k = 0; k < INFLUENCES; k++) {
        const b = h.w.joints[v * INFLUENCES + k];
        if (b >= 0 && c.set.has(b)) s += h.w.shares[v * INFLUENCES + k];
      }
      if (s >= 0.5 && dot(sub(p, c.at), c.d) > 0) return true;
    }
    return false;
  };
}

export interface FpArms {
  mesh: TriMesh;
  part: CutPart;
  weights: Weights;
  correctives: Corrective[];
  /** Body vertex ids of the cut ring (the loop each cap closes). */
  ring: number[];
  /** The cut's level: share of the upper arm from the shoulder. */
  cut: number;
  reply: string;
}

/**
 * The arms-only part: both arms cut square across the upper arm at `cut` of its length (default
 * 0.45), each cut closed by a cap, weights and correctives carried (a cap's centre takes its
 * ring's mean). Same skeleton, so every body clip plays on it.
 */
export function fpArms(h: HandBody, opts: { cut?: number } = {}): FpArms {
  const cut = opts.cut ?? 0.45;
  const part = cutPart(h.mesh, armsKeep(h, cut));
  const weights = cutWeights(part, h.w, h.sk.bones.length);
  const correctives = (h.correctives ?? [])
    .map((c) => {
      const o = cutOffsets(part, c.offsets);
      let moved = 0;
      for (let v = 0; v < o.length / 3; v++)
        if (o[3 * v] || o[3 * v + 1] || o[3 * v + 2]) moved++;
      return { ...c, offsets: o, vertices: moved };
    })
    .filter((c) => c.vertices > 0);
  const ringSet = new Set<number>();
  const T = part.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++)
      if (part.from[T[t + k]] < 0)
        for (const j of [1, 2]) {
          const u = part.from[T[t + ((k + j) % 3)]];
          if (u >= 0) ringSet.add(u);
        }
  const ring = [...ringSet];
  return {
    mesh: { positions: part.positions, triangles: part.triangles },
    part,
    weights,
    correctives,
    ring,
    cut,
    reply: `first-person arms: ${part.from.length} vertices, ${T.length / 3} triangles; cut square across each upper arm at ${Math.round(cut * 100)} % of its length from the shoulder, ${part.loops.length} cuts closed (${part.loops.join(", ")} edges); ${correctives.length} correctives carried`,
  };
}

/** How the body shows in the frame: the cut ring, the upper arms, the trunk, the hands. */
export function frameCheck(
  h: HandBody,
  pose: Pose,
  cam: FpCamera,
  opts: {
    cut?: number;
    ring?: number[];
    object?: TriMesh;
    place?: { q: Quat; t: V3 };
    grip?: V3;
    muzzle?: V3;
  } = {},
): FpFrame {
  const sk = h.sk;
  const P = skinWithCorrectives(
    h.mesh,
    sk,
    h.w,
    pose,
    h.correctives ?? [],
  ).positions;
  const keep = armsKeep(h, opts.cut ?? 0.45);
  const ring = opts.ring ?? fpArms(h, { cut: opts.cut }).ring;
  const pt = (v: number): V3 => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  const inside = (f: [number, number] | null) =>
    !!f && Math.abs(f[0]) <= 1 && Math.abs(f[1]) <= 1;
  let ringIn = 0;
  let margin = Infinity;
  const ty = Math.tan((cam.fov * DEG) / 2);
  for (const v of ring) {
    const f = inFrame(cam, pt(v));
    if (inside(f)) ringIn++;
    // degrees outside the frame's nearest edge (negative inside)
    if (f) {
      const out = Math.max(Math.abs(f[0]) - 1, Math.abs(f[1]) - 1);
      margin = Math.min(margin, Math.atan(out * ty) / DEG);
    }
  }
  const owner = (v: number) => {
    let b = -1,
      s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (h.w.shares[v * INFLUENCES + k] > s) {
        s = h.w.shares[v * INFLUENCES + k];
        b = h.w.joints[v * INFLUENCES + k];
      }
    return b;
  };
  const ua = new Set(
    ["L", "R"].map((S) => boneIndex(sk, `upper_arm.${S}`, "frame")),
  );
  const trunkB = new Set(
    ["spine", "chest", "upper_chest", "neck", "shoulder.L", "shoulder.R"].map(
      (n) => boneIndex(sk, n, "frame"),
    ),
  );
  const handSets: Record<string, Set<number>> = {};
  for (const S of ["L", "R"]) {
    const s = new Set<number>();
    const add1 = (i: number) => {
      s.add(i);
      for (const c of sk.bones[i].children) add1(c);
    };
    add1(boneIndex(sk, `hand.${S}`, "frame"));
    handSets[S] = s;
  }
  let upperArm = 0,
    trunk = 0;
  const hc: Record<string, [number, number]> = { L: [0, 0], R: [0, 0] };
  for (let v = 0; v < vcount(h.mesh); v++) {
    const b = owner(v);
    const f = inFrame(cam, pt(v));
    const ins = inside(f);
    if (ua.has(b) && !keep(v) && ins) upperArm++;
    if (trunkB.has(b) && ins) trunk++;
    for (const S of ["L", "R"])
      if (handSets[S].has(b)) {
        hc[S][1]++;
        if (ins) hc[S][0]++;
      }
  }
  const out: FpFrame = {
    ring: {
      inFrame: ringIn,
      of: ring.length,
      marginDeg: margin === Infinity ? 90 : margin,
    },
    upperArm,
    trunk,
    hands: {
      L: hc.L[0] / Math.max(1, hc.L[1]),
      R: hc.R[0] / Math.max(1, hc.R[1]),
    },
    grip: [0, 0],
  };
  if (opts.grip) out.grip = inFrame(cam, opts.grip) ?? [0, -9];
  if (opts.muzzle) out.muzzle = inFrame(cam, opts.muzzle) ?? [0, -9];
  return out;
}

/**
 * A first-person view: the camera at the eye (or as stated), the object placed in the camera's
 * space by a preset or stated numbers, both arms placed on it by the hold solver, and the frame
 * checked (the cut ring and the upper arms out of it, the hands in it).
 */
export function fpView(h: HandBody, spec: FpSpec): FpReport {
  const sk = h.sk;
  const fr = spec.object.frames;
  if (!fr?.grip)
    throw new Error(
      `first-person view "${spec.name}": the object needs frames.grip { at, axis, front }; a long gun also frames.fore and frames.butt, a pistol frames.sight`,
    );
  const long = !!fr.fore;
  const preset = FP_PRESETS[long ? "long" : "pistol"][spec.preset ?? "hip"];
  const weapon: FpWeapon = { ...preset.weapon, ...(spec.weapon ?? {}) };
  const F = spec.hand ?? "R";
  // a long gun: the trunk turns the support shoulder forward (the fore-end in reach) and the neck
  // and head turn back, so the eye still looks ahead
  const start = spec.start ?? solvePose(sk, { name: spec.name }).pose;
  if (!spec.start && long) {
    const tw = (spec.twist ?? 20) * (F === "R" ? -1 : 1);
    spreadSpine(sk, start, { y: tw });
    start.angles[boneIndex(sk, "neck", "first person")].y = -tw * 0.55;
    start.angles[boneIndex(sk, "head", "first person")].y = -tw * 0.45;
  }
  const cam = fpCamera(h, start, spec.eye, spec.camera);
  const place = placeInView(cam, spec.object, weapon, F);
  const stance: HoldStance = long
    ? "shouldered"
    : spec.hands === 1
      ? "pistol_one"
      : "pistol_two";
  const hold = solveHold(h, {
    name: spec.name,
    object: spec.object,
    stance,
    eye: spec.eye,
    hand: F,
    trigger: spec.trigger ?? "on",
    elbows: { ...preset.elbows, ...(spec.elbows ?? {}) },
    place,
    start,
    elbowWeight: spec.elbowWeight ?? 3000,
  });
  const toW = (p: V3) => add(qRot(place.q, p), place.t);
  const muzzle = fr.sight
    ? toW(fr.sight.front)
    : fr.fore
      ? toW(add(fr.fore.at, scl(fr.fore.axis, 0.1)))
      : undefined;
  const frame = frameCheck(h, hold.pose, cam, {
    cut: spec.cut,
    grip: toW(fr.grip.at),
    ...(muzzle ? { muzzle } : {}),
  });
  const f2 = (x: number) => x.toFixed(2);
  const hands = hold.report.hands
    .map((x) => `${x.role} ${x.mm.toFixed(1)} mm`)
    .join(", ");
  const cutOk = frame.ring.inFrame === 0 && frame.upperArm === 0;
  const reply = [
    `first-person "${spec.name}" (${spec.preset ?? "hip"}, ${long ? "long gun" : "pistol"}): camera fov ${cam.fov} degrees, near ${cam.near} m, frame ${cam.aspect.toFixed(2)}; object ${weapon.offset.map((x) => x.toFixed(2)).join(", ")} m right, down, forward of the eye, turned in ${weapon.yaw ?? 0}, pitched ${weapon.pitch ?? 0}, canted ${weapon.roll ?? 0} degrees`,
    `arms: palms from their targets ${hands}; ${hold.report.crossings} crossings on the body${hold.report.trigger !== undefined ? `; trigger pad ${hold.report.trigger.toFixed(1)} mm` : ""}`,
    `frame: grip at ${f2(frame.grip[0])}, ${f2(frame.grip[1])}${frame.muzzle ? `, muzzle at ${f2(frame.muzzle[0])}, ${f2(frame.muzzle[1])}` : ""} (-1..1); hands in frame R ${Math.round(frame.hands.R * 100)} %, L ${Math.round(frame.hands.L * 100)} %`,
    cutOk
      ? `the arm cut (${Math.round((spec.cut ?? 0.45) * 100)} % down the upper arm) is out of the frame, ${frame.ring.marginDeg.toFixed(1)} degrees past its edge; no upper arm above the cut in frame`
      : `the arm cut shows: ${frame.ring.inFrame} of ${frame.ring.of} ring vertices and ${frame.upperArm} upper-arm vertices above the cut are in frame; lower the elbows (elbows: { firing, support }) or move the object up and forward`,
    frame.trunk
      ? `trunk in frame: ${frame.trunk} vertices of chest, shoulders or neck (full-body first person shows them; the arms-only part does not)`
      : "no trunk in frame",
  ].join("\n");
  return {
    pose: hold.pose,
    camera: cam,
    place,
    weapon,
    hold: hold.report,
    frame,
    reply,
  };
}
