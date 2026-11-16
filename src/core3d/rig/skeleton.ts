// Skeleton as a statement: named bones with head, tail and roll (or a stated bend direction) in
// metres, parents, mirror pairs, joint limits per axis, sockets. The rest pose is the bones as
// stated. Every bone has a frame: Y runs head to tail, X is the main hinge (a positive x angle
// moves the tail toward the bone's bend direction), Z = X x Y. A pose on a left bone mirrored to
// its right partner keeps x and negates y and z, because partners are built as mirror images.

import type { Quat, Rigid, V3 } from "./math.ts";
import {
  DEG,
  cross,
  dist,
  dot,
  len,
  mirrorX,
  norm,
  perp,
  qAxis,
  qFromBasis,
  qRot,
  sub,
} from "./math.ts";

export type Axis = "x" | "y" | "z";
export type Limits = Partial<Record<Axis, [number, number]>>;

export interface BoneSpec {
  name: string;
  /** Parent bone's name; none for a root. */
  parent?: string | null;
  head: V3;
  tail: V3;
  /** Degrees about the bone from its default frame (front +Z, or +Y for a bone along Z). */
  roll?: number;
  /** Instead of roll: the direction a positive x angle moves the tail (world, metres-free). */
  bend?: V3;
  /** Degrees per axis, [low, high], relative to the rest pose. */
  limits?: Limits;
  /** Its mirror partner (default by name: .L and .R, _l and _r, Left and Right). */
  mirror?: string;
  /** False: the bone moves others but takes no skin (a control or a socket carrier). */
  deform?: boolean;
  /** Twist helper: takes `share` of another bone's angle about one axis (a forearm twist follows the hand). */
  follow?: { bone: string; axis: Axis; share: number };
}

export interface SocketSpec {
  name: string;
  bone: string;
  /** Rest position, metres. */
  at: V3;
  /** A direction for it (a grip's barrel line), world. */
  axis?: V3;
}

export interface SkeletonSpec {
  bones: BoneSpec[];
  sockets?: SocketSpec[];
  /** "left": every bone named .L / _l / Left that has no partner gets one mirrored across x = 0. */
  mirror?: "left" | "none";
  /**
   * The shoulder girdle: each clavicle (shoulder.L / shoulder.R) follows its upper arm when a pose
   * does not state it, lifting by `lift.share` of the arm's raise and swinging forward by
   * `swing.share` of its forward swing (see rig/girdle.ts). Absent: the clavicles stay as stated.
   */
  girdle?: { lift: { share: number }; swing: { share: number } };
}

export interface Bone {
  name: string;
  index: number;
  parent: number;
  children: number[];
  head: V3;
  tail: V3;
  length: number;
  roll: number;
  /** World rest frame: rotation (columns X, Y, Z) and the head. */
  rest: Rigid;
  limits: Limits;
  mirror: number;
  deform: boolean;
  follow?: { bone: number; axis: Axis; share: number };
}

export interface Socket {
  name: string;
  bone: number;
  /** Position and axis in the bone's rest frame. */
  local: V3;
  axis?: V3;
}

export interface Skeleton {
  bones: Bone[];
  byName: Map<string, number>;
  sockets: Socket[];
  /** Bones in parent-before-child order. */
  order: number[];
  spec: SkeletonSpec;
}

const NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const fmt = (v: V3) =>
  `[${v.map((x) => Math.round(x * 1000) / 1000).join(", ")}]`;
const fail = (msg: string): never => {
  throw new Error(`skeleton: ${msg}`);
};

/** The partner name of a sided bone, or undefined. */
export function sideSwap(name: string): string | undefined {
  const rules: [RegExp, string][] = [
    [/\.L$/, ".R"],
    [/\.R$/, ".L"],
    [/_l$/, "_r"],
    [/_r$/, "_l"],
    [/^Left/, "Right"],
    [/^Right/, "Left"],
  ];
  for (const [re, to] of rules) if (re.test(name)) return name.replace(re, to);
  return undefined;
}
export const isLeft = (name: string): boolean => /(\.L|_l)$|^Left/.test(name);

/** The rest frame rotation from head, tail, roll or bend. */
export function boneFrame(
  head: V3,
  tail: V3,
  roll = 0,
  bend?: V3,
): { q: Quat; roll: number } {
  const Y = norm(sub(tail, head));
  const base = (): V3 => {
    // default front: world +Z at right angles to the bone; a bone along Z faces +Y
    const z = perp([0, 0, 1], Y);
    if (len(z) > 0.05) return norm(z);
    return norm(perp(Y[2] > 0 ? [0, 1, 0] : [0, -1, 0], Y));
  };
  const Z0 = base();
  const X0 = cross(Y, Z0);
  if (bend) {
    const d = perp(norm(bend), Y);
    if (len(d) < 1e-6)
      fail(
        `bend ${fmt(bend)} runs along the bone ${fmt(head)} to ${fmt(tail)}; give a direction at right angles to it`,
      );
    const X = norm(cross(Y, norm(d)));
    const Z = cross(X, Y);
    // roll = angle from X0 to X about Y
    const r = Math.atan2(dot(cross(X0, X), Y), dot(X0, X)) / DEG;
    return { q: qFromBasis(X, Y, Z), roll: Math.round(r * 1000) / 1000 };
  }
  const qr = qAxis(Y, roll * DEG);
  const X = qRot(qr, X0);
  const Z = qRot(qr, Z0);
  return { q: qFromBasis(X, Y, Z), roll };
}

const AXES: Axis[] = ["x", "y", "z"];

function checkLimits(l: Limits | undefined, where: string): Limits {
  if (!l) return {};
  const out: Limits = {};
  for (const k of Object.keys(l)) {
    if (!AXES.includes(k as Axis))
      fail(
        `${where}: limit axis "${k}" is unknown; use x, y or z, e.g. limits: { x: [0, 150] }`,
      );
    const v = l[k as Axis];
    if (
      !Array.isArray(v) ||
      v.length !== 2 ||
      !v.every(Number.isFinite) ||
      v[0] > v[1]
    )
      return fail(
        `${where}: limit ${k} must be [low, high] degrees with low <= high, e.g. ${k}: [-30, 45]`,
      );
    out[k as Axis] = [v[0], v[1]];
  }
  return out;
}

/** Mirrored limits: x keeps, y and z swap sign. */
export function mirrorLimits(l: Limits): Limits {
  const out: Limits = {};
  if (l.x) out.x = [l.x[0], l.x[1]];
  if (l.y) out.y = [-l.y[1], -l.y[0]];
  if (l.z) out.z = [-l.z[1], -l.z[0]];
  return out;
}

/** Builds and checks a skeleton. Throws with the bone at fault and a call that works. */
export function buildSkeleton(spec: SkeletonSpec): {
  skeleton: Skeleton;
  reply: string;
} {
  if (!spec || !Array.isArray(spec.bones) || !spec.bones.length)
    fail(
      'no bones; give bones: [{ name: "spine", head: [0, 1, 0], tail: [0, 1.3, 0] }]',
    );
  let list = spec.bones.map((b) => ({ ...b }));
  // mirror "left": add the missing right partners
  const mirrored: string[] = [];
  if (spec.mirror === "left") {
    const have = new Set(list.map((b) => b.name));
    for (const b of [...list]) {
      if (!isLeft(b.name)) continue;
      const r = sideSwap(b.name)!;
      if (have.has(r)) continue;
      const parent = b.parent
        ? isLeft(b.parent)
          ? sideSwap(b.parent)!
          : b.parent
        : b.parent;
      list.push({
        name: r,
        parent,
        head: mirrorX(b.head),
        tail: mirrorX(b.tail),
        ...(b.bend ? { bend: mirrorX(b.bend) } : {}),
        ...(b.roll !== undefined && !b.bend ? { roll: -b.roll } : {}),
        ...(b.limits
          ? { limits: mirrorLimits(checkLimits(b.limits, b.name)) }
          : {}),
        ...(b.deform === false ? { deform: false } : {}),
        ...(b.follow
          ? {
              follow: {
                ...b.follow,
                bone: isLeft(b.follow.bone)
                  ? sideSwap(b.follow.bone)!
                  : b.follow.bone,
              },
            }
          : {}),
      });
      have.add(r);
      mirrored.push(r);
    }
  }
  const byName = new Map<string, number>();
  list.forEach((b, i) => {
    if (typeof b.name !== "string" || !NAME.test(b.name))
      fail(
        `bone ${i} name ${JSON.stringify(b.name)} must be a letter, then letters, digits, _ . - (at most 64)`,
      );
    if (byName.has(b.name)) fail(`bone name "${b.name}" is used twice`);
    byName.set(b.name, i);
  });
  const bones: Bone[] = list.map((b, i) => {
    for (const k of ["head", "tail"] as const)
      if (
        !Array.isArray(b[k]) ||
        b[k].length !== 3 ||
        !b[k].every(Number.isFinite)
      )
        fail(`bone "${b.name}": ${k} must be [x, y, z] metres`);
    const L = dist(b.head, b.tail);
    if (!(L > 1e-4))
      fail(
        `bone "${b.name}" has head and tail ${(L * 1000).toFixed(2)} mm apart; give a tail at least 0.1 mm from ${fmt(b.head)}`,
      );
    const parent = b.parent ? byName.get(b.parent) : -1;
    if (parent === undefined)
      fail(
        `bone "${b.name}": parent "${b.parent}" is not a bone (bones: ${[...byName.keys()].slice(0, 12).join(", ")})`,
      );
    if (b.roll !== undefined && b.bend !== undefined)
      fail(`bone "${b.name}": give roll or bend, not both`);
    const fr = boneFrame(b.head, b.tail, b.roll ?? 0, b.bend);
    return {
      name: b.name,
      index: i,
      parent: parent as number,
      children: [],
      head: [...b.head] as V3,
      tail: [...b.tail] as V3,
      length: L,
      roll: fr.roll,
      rest: { q: fr.q, t: [...b.head] as V3 },
      limits: checkLimits(b.limits, `bone "${b.name}"`),
      mirror: -1,
      deform: b.deform !== false,
    };
  });
  for (const b of bones)
    if (b.parent >= 0) bones[b.parent].children.push(b.index);
  // cycles and order
  const order: number[] = [];
  const state = new Uint8Array(bones.length);
  const visit = (i: number, path: string[]) => {
    if (state[i] === 2) return;
    if (state[i] === 1)
      fail(`parents form a loop: ${[...path, bones[i].name].join(" > ")}`);
    state[i] = 1;
    if (bones[i].parent >= 0) visit(bones[i].parent, [...path, bones[i].name]);
    state[i] = 2;
    order.push(i);
  };
  bones.forEach((_, i) => visit(i, []));
  // follow
  list.forEach((b, i) => {
    if (!b.follow) return;
    const j = byName.get(b.follow.bone);
    if (j === undefined)
      fail(
        `bone "${b.name}": follow names "${b.follow.bone}", which is not a bone`,
      );
    if (!AXES.includes(b.follow.axis))
      fail(`bone "${b.name}": follow axis must be x, y or z`);
    if (!(Math.abs(b.follow.share) <= 1))
      fail(`bone "${b.name}": follow share must be -1..1, e.g. 0.5`);
    bones[i].follow = {
      bone: j as number,
      axis: b.follow.axis,
      share: b.follow.share,
    };
  });
  // mirror pairs
  const asym: string[] = [];
  list.forEach((b, i) => {
    const partner = b.mirror ?? sideSwap(b.name);
    if (!partner) return;
    const j = byName.get(partner);
    if (j === undefined) {
      if (b.mirror)
        fail(`bone "${b.name}": mirror "${b.mirror}" is not a bone`);
      return;
    }
    bones[i].mirror = j;
    const off = Math.max(
      dist(mirrorX(bones[i].head), bones[j].head),
      dist(mirrorX(bones[i].tail), bones[j].tail),
    );
    if (off > 0.005 && isLeft(b.name))
      asym.push(`${b.name}/${partner} ${(off * 1000).toFixed(0)} mm`);
  });
  // sockets
  const sockets: Socket[] = (spec.sockets ?? []).map((s) => {
    const bi = byName.get(s.bone);
    if (bi === undefined)
      fail(`socket "${s.name}": bone "${s.bone}" is not a bone`);
    const b = bones[bi as number];
    const qi: Quat = [-b.rest.q[0], -b.rest.q[1], -b.rest.q[2], b.rest.q[3]];
    return {
      name: s.name,
      bone: bi as number,
      local: qRot(qi, sub(s.at, b.head)),
      ...(s.axis ? { axis: qRot(qi, norm(s.axis)) } : {}),
    };
  });
  const roots = bones.filter((b) => b.parent < 0).map((b) => b.name);
  const pairs = bones.filter((b) => b.mirror >= 0 && isLeft(b.name)).length;
  const limited = bones.filter((b) => Object.keys(b.limits).length).length;
  const skeleton: Skeleton = {
    bones,
    byName,
    sockets,
    order,
    spec: { ...spec, bones: list },
  };
  const reply = [
    `skeleton: ${bones.length} bones (${bones.filter((b) => b.deform).length} deform), root${roots.length > 1 ? "s" : ""} ${roots.join(", ")}; ${pairs} mirror pairs${mirrored.length ? ` (${mirrored.length} right bones made from the left)` : ""}; limits on ${limited} bones; ${sockets.length} sockets`,
    `frames: Y head to tail, x bends toward the bone's bend direction, y twists, z moves sideways; a left pose mirrored keeps x and negates y and z`,
    ...(asym.length
      ? [`not mirror images (over 5 mm): ${asym.slice(0, 8).join(", ")}`]
      : []),
  ].join("\n");
  return { skeleton, reply };
}

/** Bone index by name, with the call that works when it is not there. */
export function boneIndex(sk: Skeleton, name: string, where = "bone"): number {
  const i = sk.byName.get(name);
  if (i === undefined) {
    const near = [...sk.byName.keys()]
      .filter((n) =>
        n.toLowerCase().includes(name.toLowerCase().replace(/[._].*$/, "")),
      )
      .slice(0, 6);
    throw new Error(
      `${where}: "${name}" is not a bone${near.length ? ` (near: ${near.join(", ")})` : ""}`,
    );
  }
  return i;
}

/** Closest point on a bone's segment, and the distance. */
export function segmentPoint(
  p: V3,
  a: V3,
  b: V3,
): { q: V3; d: number; s: number } {
  const ab = sub(b, a);
  const L2 = dot(ab, ab) || 1e-18;
  const s = Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2));
  const q: V3 = [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
  return { q, d: dist(p, q), s };
}

/** The skeleton as a plain statement (for the document and the file). */
export function skeletonStatement(sk: Skeleton): SkeletonSpec {
  return {
    bones: sk.bones.map((b) => ({
      name: b.name,
      parent: b.parent >= 0 ? sk.bones[b.parent].name : null,
      head: b.head,
      tail: b.tail,
      roll: b.roll,
      ...(Object.keys(b.limits).length ? { limits: b.limits } : {}),
      ...(b.deform ? {} : { deform: false }),
      ...(b.follow
        ? {
            follow: {
              bone: sk.bones[b.follow.bone].name,
              axis: b.follow.axis,
              share: b.follow.share,
            },
          }
        : {}),
    })),
    ...(sk.spec.sockets?.length ? { sockets: sk.spec.sockets } : {}),
  };
}
