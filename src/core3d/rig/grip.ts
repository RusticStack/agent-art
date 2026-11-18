// Hand poses and grips. Fingers curl and spread within the skeleton's limits; named hand poses;
// fingers close joint by joint until they touch (an object, the palm or another finger), with the
// contact found on the skinned surface (correctives on, linear blend: what a file plays). Objects
// are a stated cylinder or any closed mesh (a pistol grip, a fore-end). A hand is put on an object
// by the grip socket (its palm point and its axis across the palm), the arm by the H2 reach solve.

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
  qConj,
  qFromBasis,
  qMul,
  qNorm,
  qOfAngles,
  qRot,
  rApply,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { TriTree, faceNormals, vcount } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
import type { Pose, PoseSpec } from "./pose.ts";
import { forward, solvePose } from "./pose.ts";
import type { Corrective } from "./corrective.ts";
import { skinWithCorrectives } from "./corrective.ts";
import { crossings } from "./measure.ts";
import { thumbTo } from "./thumb.ts";

export const FINGER_NAMES = [
  "thumb",
  "index",
  "middle",
  "ring",
  "little",
] as const;
export type FingerName = (typeof FINGER_NAMES)[number];

/** Something a hand holds: a cylinder (axis through `centre`, `length` long) or a closed mesh. */
export type GripObject =
  | {
      kind: "cylinder";
      name?: string;
      centre: V3;
      axis: V3;
      radius: number;
      length: number;
    }
  | {
      kind: "mesh";
      name?: string;
      positions: ArrayLike<number>;
      triangles: ArrayLike<number>;
    };

/** Depth inside an object, metres (positive inside), per point. */
export function objectDepth(o: GripObject): (p: V3) => number {
  const d3 = objectDepth3(depthData(o));
  return (p) => d3(p[0], p[1], p[2]);
}

/** An object's depth as data: a cylinder's numbers, or a mesh's tree and face normals. */
export type DepthData =
  | {
      kind: "cylinder";
      centre: V3;
      /** The unit axis. */
      axis: V3;
      radius: number;
      length: number;
    }
  | { kind: "mesh"; tree: TriTree; normals: Float64Array };

/** The data objectDepth3 reads. */
export function depthData(o: GripObject): DepthData {
  if (o.kind === "cylinder")
    return {
      kind: "cylinder",
      centre: o.centre,
      axis: norm(o.axis),
      radius: o.radius,
      length: o.length,
    };
  const m: TriMesh = { positions: o.positions, triangles: o.triangles };
  return { kind: "mesh", tree: new TriTree(m), normals: faceNormals(m) };
}

/** objectDepth on scalars over its data (the same bits, no tuple per call). */
export function objectDepth3(
  D: DepthData,
): (x: number, y: number, z: number) => number {
  if (D.kind === "cylinder") {
    const [c0, c1, c2] = D.centre,
      [a0, a1, a2] = D.axis;
    const R = D.radius,
      L = D.length;
    return (x, y, z) => {
      const d0 = x - c0,
        d1 = y - c1,
        d2 = z - c2;
      const t = d0 * a0 + d1 * a1 + d2 * a2;
      const r = Math.hypot(d0 - a0 * t, d1 - a1 * t, d2 - a2 * t);
      return Math.min(R - r, L / 2 - Math.abs(t));
    };
  }
  const { tree, normals: fn } = D;
  const hit = TriTree.hit;
  return (x, y, z) => {
    const tri = tree.closest3(x, y, z, 0.2);
    if (tri < 0) return -0.2;
    const s =
      (x - hit[0]) * fn[3 * tri] +
      (y - hit[1]) * fn[3 * tri + 1] +
      (z - hit[2]) * fn[3 * tri + 2];
    return s < 0 ? hit[3] : -hit[3];
  };
}

/** objectDepth as it was (tuples): the reference the differential test compares against. */
export function objectDepthTuple(o: GripObject): (p: V3) => number {
  if (o.kind === "cylinder") {
    const a = norm(o.axis);
    return (p) => {
      const d = sub(p, o.centre);
      const t = dot(d, a);
      const r = len(perp(d, a));
      return Math.min(o.radius - r, o.length / 2 - Math.abs(t));
    };
  }
  const m: TriMesh = { positions: o.positions, triangles: o.triangles };
  const tree = new TriTree(m);
  const fn = faceNormals(m);
  return (p) => {
    const c = tree.closest(p, 0.2);
    if (c.tri < 0) return -0.2;
    const n: V3 = [fn[3 * c.tri], fn[3 * c.tri + 1], fn[3 * c.tri + 2]];
    const s = dot(sub(p, c.point), n);
    return s < 0 ? c.dist : -c.dist;
  };
}

/** A closed box, metres, centred, turned by the frame (x, y, z axes given). */
export function boxMesh(
  centre: V3,
  size: V3,
  axes: [V3, V3, V3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
): TriMesh {
  const P: number[] = [];
  for (let i = 0; i < 8; i++) {
    const s: V3 = [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5];
    const p = add(
      centre,
      add(
        scl(axes[0], s[0] * size[0]),
        add(scl(axes[1], s[1] * size[1]), scl(axes[2], s[2] * size[2])),
      ),
    );
    P.push(...p);
  }
  const T = [
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0,
    4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
  ];
  return { positions: Float64Array.from(P), triangles: Uint32Array.from(T) };
}

/** A closed cylinder mesh (n sides), for drawing and for joining into a mesh object. */
export function cylinderMesh(
  centre: V3,
  axis: V3,
  radius: number,
  length: number,
  n = 16,
): TriMesh {
  const a = norm(axis);
  const u = norm(perp(Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], a));
  const v = cross(a, u);
  const P: number[] = [];
  const T: number[] = [];
  for (const s of [-0.5, 0.5])
    for (let k = 0; k < n; k++) {
      const t = (2 * Math.PI * k) / n;
      P.push(
        ...add(
          add(centre, scl(a, s * length)),
          add(scl(u, radius * Math.cos(t)), scl(v, radius * Math.sin(t))),
        ),
      );
    }
  P.push(
    ...add(centre, scl(a, -0.5 * length)),
    ...add(centre, scl(a, 0.5 * length)),
  );
  const c0 = 2 * n,
    c1 = 2 * n + 1;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    T.push(k, k1, n + k, k1, n + k1, n + k, c0, k1, k, c1, n + k, n + k1);
  }
  return { positions: Float64Array.from(P), triangles: Uint32Array.from(T) };
}

/**
 * A pistol-grip shape as a closed mesh: a rounded-rectangle section (`width` across, `depth`
 * front to back, corner `round`), `height` long along `axis`, its front toward `front`.
 */
export function pistolGripMesh(
  centre: V3,
  axis: V3,
  front: V3,
  dims: { width: number; depth: number; height: number; round?: number } = {
    width: 0.03,
    depth: 0.05,
    height: 0.11,
  },
): TriMesh {
  const a = norm(axis);
  const f = norm(perp(front, a));
  const s = cross(a, f);
  const r = Math.min(dims.round ?? 0.012, dims.width / 2, dims.depth / 2);
  const ring: [number, number][] = [];
  const corners: [number, number, number][] = [
    [dims.depth / 2 - r, dims.width / 2 - r, 0],
    [-(dims.depth / 2 - r), dims.width / 2 - r, 90],
    [-(dims.depth / 2 - r), -(dims.width / 2 - r), 180],
    [dims.depth / 2 - r, -(dims.width / 2 - r), 270],
  ];
  for (const [cx, cy, a0] of corners)
    for (let k = 0; k <= 4; k++) {
      const t = ((a0 + (90 * k) / 4) * Math.PI) / 180;
      ring.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
  const n = ring.length;
  const P: number[] = [];
  const T: number[] = [];
  for (const h of [-0.5, 0.5])
    for (const [x, y] of ring)
      P.push(
        ...add(add(centre, scl(a, h * dims.height)), add(scl(f, x), scl(s, y))),
      );
  P.push(
    ...add(centre, scl(a, -0.5 * dims.height)),
    ...add(centre, scl(a, 0.5 * dims.height)),
  );
  const c0 = 2 * n,
    c1 = 2 * n + 1;
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    T.push(k, k1, n + k, k1, n + k1, n + k, c0, k1, k, c1, n + k, n + k1);
  }
  return { positions: Float64Array.from(P), triangles: Uint32Array.from(T) };
}

/** Joins meshes into one (for a stand-in made of parts). */
export function joinMeshes(parts: TriMesh[]): TriMesh {
  const P: number[] = [];
  const T: number[] = [];
  for (const m of parts) {
    const o = P.length / 3;
    for (let i = 0; i < m.positions.length; i++) P.push(m.positions[i]);
    for (let i = 0; i < m.triangles.length; i++) T.push(m.triangles[i] + o);
  }
  return { positions: Float64Array.from(P), triangles: Uint32Array.from(T) };
}

export interface HandBody {
  mesh: TriMesh;
  sk: Skeleton;
  w: Weights;
  correctives?: Corrective[];
}

/** The bones of one finger of one side, base to tip. */
export function fingerBones(
  sk: Skeleton,
  finger: FingerName,
  side: "L" | "R",
): number[] {
  return [1, 2, 3].map((k) => boneIndex(sk, `${finger}_${k}.${side}`, "hand"));
}

/** Vertices mostly on a set of bones. */
function ownedBy(h: HandBody, bones: Set<number>, least = 0.5): Uint8Array {
  const nv = vcount(h.mesh);
  const out = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) {
    let s = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const b = h.w.joints[v * INFLUENCES + k];
      if (b >= 0 && bones.has(b)) s += h.w.shares[v * INFLUENCES + k];
    }
    if (s >= least) out[v] = 1;
  }
  return out;
}

function skinned(h: HandBody, pose: Pose): Float64Array {
  return skinWithCorrectives(h.mesh, h.sk, h.w, pose, h.correctives ?? [])
    .positions;
}

/** A pose's angles copied. */
const clonePose = (p: Pose): Pose => ({
  name: p.name,
  root: [...p.root] as V3,
  angles: p.angles.map((a) => ({ ...a })),
});

export interface Contact {
  finger: FingerName;
  /** "object", "palm" (its own hand) or another finger. */
  with: string;
  /** Bone that touched, and at what joint angles the finger stopped (degrees, base to tip). */
  bone: string;
  angles: number[];
}

/**
 * Closes fingers joint by joint until they touch: each joint, with the ones past it following,
 * turns from its present angle toward its upper limit (scaled by `amount`), and stops at the
 * first contact with the object (deeper than `tolerance`) or with the hand (a new crossing with a
 * triangle that is not this finger's). Returns the pose and the contacts.
 */
export function closeFingers(
  h: HandBody,
  base: Pose,
  side: "L" | "R",
  opts: {
    fingers?: FingerName[];
    object?: GripObject;
    amount?: Partial<Record<FingerName, number>>;
    tolerance?: number;
    steps?: number;
    /** Which of the finger's three joints move (0 base .. 2 end); default all. */
    joints?: number[];
  } = {},
): { pose: Pose; contacts: Contact[]; reply: string } {
  const pose = clonePose(base);
  const depth = opts.object ? objectDepth(opts.object) : null;
  const tol = opts.tolerance ?? 0.0005;
  const contacts: Contact[] = [];
  const T = h.mesh.triangles;
  const handBones = new Set<number>();
  const hi = boneIndex(h.sk, `hand.${side}`, "hand");
  handBones.add(hi);
  for (const f of FINGER_NAMES)
    for (const b of fingerBones(h.sk, f, side)) handBones.add(b);
  const handV = ownedBy(h, handBones, 0.3);
  // the hand's triangles, for a local crossing check
  const handTris: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    if (handV[T[3 * t]] || handV[T[3 * t + 1]] || handV[T[3 * t + 2]])
      handTris.push(t);
  const subT = new Uint32Array(handTris.length * 3);
  handTris.forEach((t, k) =>
    subT.set([T[3 * t], T[3 * t + 1], T[3 * t + 2]], 3 * k),
  );
  const fingerSet = new Set<number>();
  for (const f of FINGER_NAMES)
    for (const b of fingerBones(h.sk, f, side)) fingerSet.add(b);
  const anyFinger = ownedBy(h, fingerSet, 0.05);
  const palmTri = new Uint8Array(handTris.length);
  handTris.forEach((t, k) => {
    if (
      !anyFinger[T[3 * t]] &&
      !anyFinger[T[3 * t + 1]] &&
      !anyFinger[T[3 * t + 2]]
    )
      palmTri[k] = 1;
  });
  for (const f of opts.fingers ?? [...FINGER_NAMES]) {
    const bones = fingerBones(h.sk, f, side);
    const own = ownedBy(h, new Set(bones), 0.5);
    const ownTri = new Uint8Array(handTris.length);
    // a triangle with any corner on this finger moves with it
    handTris.forEach((t, k) => {
      if (own[T[3 * t]] || own[T[3 * t + 1]] || own[T[3 * t + 2]])
        ownTri[k] = 1;
    });
    // each vertex's segment on this finger (0..2), -1 when it is not on the finger
    const seg = new Int8Array(own.length).fill(-1);
    for (let v = 0; v < own.length; v++) {
      if (!own[v]) continue;
      let best = 0;
      for (let k = 0; k < INFLUENCES; k++) {
        const b = h.w.joints[v * INFLUENCES + k];
        const q = bones.indexOf(b);
        if (q >= 0 && h.w.shares[v * INFLUENCES + k] > best) {
          best = h.w.shares[v * INFLUENCES + k];
          seg[v] = q;
        }
      }
    }
    const triSeg = (k: number) => {
      const t = handTris[k];
      return Math.max(seg[T[3 * t]], seg[T[3 * t + 1]], seg[T[3 * t + 2]]);
    };
    // what touches, by segment: the object, the palm and back of the hand (triangles with no corner
    // on any finger) or the finger itself (its end folding onto its base); a finger rubbing its
    // neighbour at the web is left to the crossing count
    const pairKey = (a: number, b: number) => `${handTris[a]}-${handTris[b]}`;
    const touching = (
      P: Float64Array,
      start: Set<string>,
    ): { seg: number; what: string }[] => {
      const out: { seg: number; what: string }[] = [];
      if (depth)
        for (let v = 0; v < own.length; v++)
          if (
            seg[v] >= 0 &&
            depth([P[3 * v], P[3 * v + 1], P[3 * v + 2]]) > tol
          )
            out.push({ seg: seg[v], what: opts.object?.name ?? "object" });
      for (const [a, b] of crossings(P, subT).pairs) {
        if (start.has(pairKey(a, b))) continue;
        if (ownTri[a] && palmTri[b])
          out.push({ seg: Math.max(0, triSeg(a)), what: "palm" });
        else if (ownTri[b] && palmTri[a])
          out.push({ seg: Math.max(0, triSeg(b)), what: "palm" });
        else if (ownTri[a] && ownTri[b] && Math.abs(triSeg(a) - triSeg(b)) >= 2)
          out.push({ seg: 2, what: "itself" });
        // an outer segment entering any other part of the hand (the palm's edge by the finger
        // bases, a curled neighbour) touches it; only the base segments may rub at the web
        else if (
          f !== "thumb" &&
          ownTri[a] !== ownTri[b] &&
          triSeg(ownTri[a] ? a : b) >= 1
        )
          out.push({ seg: triSeg(ownTri[a] ? a : b), what: "hand" });
        // the thumb closes over the fingers: any other part of the hand stops it
        else if (f === "thumb" && ownTri[a] !== ownTri[b])
          out.push({
            seg: Math.max(0, triSeg(ownTri[a] ? a : b)),
            what: "fingers",
          });
      }
      return out;
    };
    const amount = opts.amount?.[f] ?? 1;
    const start = new Set(
      crossings(skinned(h, pose), subT).pairs.map(([a, b]) => pairKey(a, b)),
    );
    const from = bones.map((b) => pose.angles[b].x);
    const to = bones.map((b) =>
      Math.max(pose.angles[b].x, (h.sk.bones[b].limits.x?.[1] ?? 90) * amount),
    );
    // all joints close together; a segment that touches holds its joint and the ones before it
    const moving = opts.joints ?? [0, 1, 2];
    const frozen = [0, 1, 2].map((k) => !moving.includes(k));
    const steps = opts.steps ?? 24;
    let first: { seg: number; what: string } | null = null;
    for (let s = 1; s <= steps && frozen.some((x) => !x); s++) {
      const prev = bones.map((b) => pose.angles[b].x);
      bones.forEach((b, k) => {
        if (!frozen[k])
          pose.angles[b].x = from[k] + ((to[k] - from[k]) * s) / steps;
      });
      const hit = touching(skinned(h, pose), start);
      if (!hit.length) continue;
      const deepest = Math.max(...hit.map((x) => x.seg));
      for (let k = 0; k <= deepest; k++) {
        frozen[k] = true;
        pose.angles[bones[k]].x = prev[k];
      }
      // the joints past it went one step too far only if they touched too
      for (let k = deepest + 1; k < 3; k++)
        if (hit.some((x) => x.seg >= k)) pose.angles[bones[k]].x = prev[k];
      first = first ?? hit.find((x) => x.seg === deepest)!;
    }
    if (first)
      contacts.push({
        finger: f,
        with: first.what,
        bone: h.sk.bones[bones[first.seg]].name,
        angles: bones.map((x) => Math.round(pose.angles[x].x)),
      });
  }
  const P = skinned(h, pose);
  let inside = 0;
  if (depth) {
    const all = ownedBy(h, handBones, 0.5);
    for (let v = 0; v < all.length; v++)
      if (all[v] && depth([P[3 * v], P[3 * v + 1], P[3 * v + 2]]) > 0.001)
        inside++;
  }
  const cr = crossings(P, subT).count;
  const reply = [
    `close fingers (${side}): ${contacts.length} contacts${opts.object ? ` with ${opts.object.name ?? "the object"} and the hand` : " with the hand"}`,
    ...contacts.map(
      (c) =>
        `${c.finger}: first touched ${c.with} at ${c.bone}; joints ${c.angles.join(", ")} degrees`,
    ),
    `remaining: ${cr} crossings in the hand${depth ? `, ${inside} hand vertices more than 1 mm inside the object` : ""}`,
  ].join("\n");
  return { pose, contacts, reply };
}

/** Smallest distance, metres, from the skin of one bone to the skin of another (posed positions). */
export function skinGap(
  h: HandBody,
  P: ArrayLike<number>,
  boneA: string,
  boneB: string,
): number {
  const a = ownedBy(h, new Set([boneIndex(h.sk, boneA, "gap")]), 0.5);
  const b = ownedBy(h, new Set([boneIndex(h.sk, boneB, "gap")]), 0.3);
  const T = h.mesh.triangles;
  const sub: number[] = [];
  for (let t = 0; t < T.length; t += 3)
    if (b[T[t]] && b[T[t + 1]] && b[T[t + 2]])
      sub.push(T[t], T[t + 1], T[t + 2]);
  if (!sub.length) return Infinity;
  const tree = new TriTree({ positions: P, triangles: Uint32Array.from(sub) });
  let best = Infinity;
  for (let v = 0; v < a.length; v++)
    if (a[v])
      best = Math.min(
        best,
        tree.closest([P[3 * v], P[3 * v + 1], P[3 * v + 2]], 0.05).dist,
      );
  return best;
}

/**
 * Closes the thumb in opposition: its base bone swings along the stated opposition path and the
 * outer joints curl (searched on bone capsules toward the goal: round the object from the side
 * opposite the fingers, over the curled fingers, or onto the index tip's pad), then the two outer
 * joints close on the skin to contact.
 */
export function closeThumb(
  h: HandBody,
  base: Pose,
  side: "L" | "R",
  opts: {
    object?: GripObject;
    toward?: "fingers" | "index_tip";
    moveIndex?: boolean;
  } = {},
): { pose: Pose; contacts: Contact[]; reply: string; gap: number } {
  const toward = opts.toward ?? "fingers";
  const depth = opts.object ? objectDepth(opts.object) : undefined;
  const t = fingerBones(h.sk, "thumb", side);
  // the whole body counts: a support thumb may meet the other hand
  const handT = h.mesh.triangles;
  const own3 = ownedBy(h, new Set([t[2]]), 0.5);
  const gapOf = (P: Float64Array) => {
    if (toward === "index_tip")
      return skinGap(h, P, `thumb_3.${side}`, `index_3.${side}`);
    if (depth) {
      let g = Infinity;
      for (let v = 0; v < own3.length; v++)
        if (own3[v])
          g = Math.min(g, -depth([P[3 * v], P[3 * v + 1], P[3 * v + 2]]));
      // a large hand round a thin object: the curled fingertips come round the far side, and the
      // thumb closes onto them (that touch is the grip's contact too)
      for (const fi of ["index", "middle", "ring"])
        g = Math.min(
          g,
          Math.max(0, skinGap(h, P, `thumb_3.${side}`, `${fi}_3.${side}`)),
        );
      return g;
    }
    return Math.min(
      skinGap(h, P, `thumb_3.${side}`, `index_2.${side}`),
      skinGap(h, P, `thumb_3.${side}`, `middle_2.${side}`),
    );
  };
  const judge = (p: Pose) => {
    const P = skinned(h, p);
    return { cross: crossings(P, handT).count, gap: gapOf(P) };
  };
  const startCross = judge(base).cross;
  // walk the opposition path no further than the hand allows: the thenar flesh that swings with
  // the base bone may not run into the curled fingers
  let found: {
    r: ReturnType<typeof thumbTo>;
    c: ReturnType<typeof closeFingers>;
    j: { cross: number; gap: number };
  } | null = null;
  for (const cap of [1, 0.75, 0.5, 0.25, 0]) {
    const r = thumbTo(h, base, side, {
      toward,
      maxAmount: cap,
      ...(depth ? { depth } : {}),
      ...(opts.moveIndex ? { moveIndex: true } : {}),
    });
    const backed = clonePose(r.pose);
    for (const k of [1, 2]) {
      const lo = h.sk.bones[t[k]].limits.x?.[0] ?? 0;
      backed.angles[t[k]].x = Math.max(lo, backed.angles[t[k]].x - 12);
    }
    const c = closeFingers(h, backed, side, {
      fingers: ["thumb"],
      joints: [1, 2],
      ...(opts.object ? { object: opts.object } : {}),
    });
    const j = judge(c.pose);
    if (!found || j.cross < found.j.cross) found = { r, c, j };
    if (j.cross <= startCross) break;
  }
  const { r, c } = found!;
  // on the skin: small turns of the thumb's joints that bring the tip to contact without new
  // crossings and without sinking more than 1 mm into the object
  let best = found!.j;
  const pose = c.pose;
  // the turns halve when none brings the tip nearer (a small hand's last millimetre is finer
  // than 3 degrees at the base)
  let sc = 1;
  for (let it = 0; it < 24 && best.gap > 0.001; it++) {
    let pick: { p: Pose; j: { cross: number; gap: number } } | null = null;
    for (const [k, ax, d] of [
      [0, "x", 3],
      [0, "x", -3],
      [0, "z", 3],
      [0, "z", -3],
      [0, "y", 3],
      [0, "y", -3],
      [1, "x", 4],
      [1, "x", -4],
      [2, "x", 4],
      [2, "x", -4],
    ] as const) {
      const p = clonePose(pose);
      const lim = h.sk.bones[t[k]].limits[ax] ?? [-90, 90];
      p.angles[t[k]][ax] = Math.min(
        lim[1],
        Math.max(lim[0], p.angles[t[k]][ax] + d * sc),
      );
      const j = judge(p);
      if (j.cross > best.cross || j.gap < -0.001) continue;
      if (!pick || j.gap < pick.j.gap) pick = { p, j };
    }
    if (!pick || pick.j.gap >= best.gap - 1e-5) {
      if (sc <= 0.25) break;
      sc /= 2;
      continue;
    }
    pose.angles = pick.p.angles;
    best = pick.j;
  }
  const gap = best.gap;
  const what =
    toward === "index_tip"
      ? "the index tip's skin"
      : depth
        ? `${opts.object?.name ?? "the object"} or a fingertip wrapped round it`
        : "the index finger's skin";
  return {
    pose: c.pose,
    contacts: c.contacts,
    gap,
    reply: `thumb (${side}) opposed: path ${r.path.amount} of the way across the palm (base joint x ${Math.round(pose.angles[t[0]].x)}, y ${Math.round(pose.angles[t[0]].y)}, z ${Math.round(pose.angles[t[0]].z)}), outer joints ${t
      .slice(1)
      .map((b) => Math.round(c.pose.angles[b].x))
      .join(
        ", ",
      )} degrees${r.path.index !== undefined ? `, index curl ${r.path.index}` : ""}; thumb tip ${(Math.max(0, gap) * 1000).toFixed(1)} mm from ${what}${gap < 0 ? ` (${(-gap * 1000).toFixed(1)} mm inside)` : ""}`,
  };
}

/**
 * Moves an object along `direction` (world) until no vertex of the hand is inside it (with
 * `clear` metres to spare). Returns the moved object and how far it went.
 */
export function seatObject(
  h: HandBody,
  pose: Pose,
  side: "L" | "R",
  o: GripObject,
  direction: V3,
  clear = 0.0005,
): { object: GripObject; moved: number } {
  const P = skinned(h, pose);
  // the palm, the back of the hand and the thumb's base: the fingers close round it afterwards
  const own = ownedBy(
    h,
    new Set([
      boneIndex(h.sk, `hand.${side}`, "hand"),
      boneIndex(h.sk, `thumb_1.${side}`, "hand"),
    ]),
    0.5,
  );
  const d = norm(direction);
  const shift = (s: number): GripObject =>
    o.kind === "cylinder"
      ? { ...o, centre: add(o.centre, scl(d, s)) }
      : {
          ...o,
          positions: Float64Array.from(o.positions, (x, i) => x + d[i % 3] * s),
        };
  const deepest = (obj: GripObject) => {
    const depth = objectDepth(obj);
    let m = -Infinity;
    for (let v = 0; v < own.length; v++)
      if (own[v])
        m = Math.max(m, depth([P[3 * v], P[3 * v + 1], P[3 * v + 2]]));
    return m;
  };
  let s = 0;
  for (let it = 0; it < 40 && deepest(shift(s)) > -clear; it++) s += 0.001;
  return { object: shift(s), moved: s };
}

/**
 * Opens the hand for a grip and seats the object in it: fingers straight, the thumb's first bone
 * turned out to whichever side lets the object sit closest to the palm, then the object moved
 * along `direction` until it clears the hand.
 */
export function openForGrip(
  h: HandBody,
  base: Pose,
  side: "L" | "R",
  o: GripObject,
  direction: V3,
): { pose: Pose; object: GripObject; moved: number } {
  const t1 = boneIndex(h.sk, `thumb_1.${side}`, "hand");
  const lim = h.sk.bones[t1].limits;
  let best: { pose: Pose; object: GripObject; moved: number } | null = null;
  for (const z of [lim.z?.[0] ?? -30, 0, lim.z?.[1] ?? 30]) {
    const p = handPose(h, "flat", side, base).pose;
    p.angles[t1].x = lim.x?.[0] ?? -15;
    p.angles[t1].z = z;
    const s = seatObject(h, p, side, o, direction);
    if (!best || s.moved < best.moved) best = { pose: p, ...s };
  }
  return best!;
}

export type HandPoseName = "relaxed" | "flat" | "fist" | "point" | "pinch";

/** Named hand poses on one side, added to a base pose (default rest). */
export function handPose(
  h: HandBody,
  name: HandPoseName,
  side: "L" | "R",
  base?: Pose,
): { pose: Pose; reply: string; contacts: Contact[] } {
  const pose = clonePose(base ?? solvePose(h.sk, { name }).pose);
  pose.name = name;
  const set = (f: FingerName, xs: number[], z = 0) =>
    fingerBones(h.sk, f, side).forEach((b, k) => {
      const lim = h.sk.bones[b].limits;
      const clamp = (v: number, l?: [number, number]) =>
        l ? Math.min(l[1], Math.max(l[0], v)) : v;
      pose.angles[b].x = clamp(xs[k], lim.x);
      if (k === 0) pose.angles[b].z = clamp(side === "L" ? z : -z, lim.z);
    });
  const spread: Record<FingerName, number> = {
    thumb: 0,
    index: -8,
    middle: 0,
    ring: 6,
    little: 12,
  };
  if (name === "flat") {
    for (const f of FINGER_NAMES)
      set(f, [0, 0, 0], f === "thumb" ? 0 : spread[f] * 0.5);
    return {
      pose,
      reply: "hand flat: fingers straight, a little spread",
      contacts: [],
    };
  }
  if (name === "relaxed") {
    set("thumb", [15, 15, 15]);
    (["index", "middle", "ring", "little"] as const).forEach((f, i) =>
      set(f, [15 + 5 * i, 25 + 5 * i, 15 + 3 * i], spread[f] * 0.3),
    );
    return {
      pose,
      reply:
        "hand relaxed: fingers curled a little more toward the little finger",
      contacts: [],
    };
  }
  if (name === "fist" || name === "point") {
    const fingers: FingerName[] =
      name === "fist"
        ? ["index", "middle", "ring", "little"]
        : ["middle", "ring", "little"];
    const r = closeFingers(h, pose, side, { fingers });
    if (name === "point")
      for (const b of fingerBones(h.sk, "index", side)) r.pose.angles[b].x = 0;
    // the thumb opposes and closes over the curled fingers
    const t = closeThumb(h, r.pose, side, { toward: "fingers" });
    t.pose.name = name;
    return {
      pose: t.pose,
      reply: `hand ${name}:\n${r.reply}\n${t.reply}`,
      contacts: [...r.contacts, ...t.contacts],
    };
  }
  if (name === "pinch") {
    (["middle", "ring", "little"] as const).forEach((f, i) =>
      set(f, [20 + 8 * i, 30 + 8 * i, 20], spread[f] * 0.3),
    );
    const t = closeThumb(h, pose, side, {
      toward: "index_tip",
      moveIndex: true,
    });
    t.pose.name = name;
    return {
      pose: t.pose,
      reply: `hand pinch: ${t.reply}`,
      contacts: t.contacts,
    };
  }
  throw new Error(
    `hand pose "${String(name)}": use relaxed, flat, fist, point or pinch`,
  );
}

/** A world frame from two directions (the first kept, the second made square to it). */
function frameOf(a: V3, b: V3): [V3, V3, V3] {
  const x = norm(a);
  const y = norm(perp(b, x));
  return [x, y, cross(x, y)];
}

/** The rotation that takes local directions (a, b) to world directions (A, B). */
export function alignRotation(a: V3, b: V3, A: V3, B: V3): Quat {
  const [x, y, z] = frameOf(a, b);
  const [X, Y, Z] = frameOf(A, B);
  const ql = qFromBasis(x, y, z);
  const qw = qFromBasis(X, Y, Z);
  return qNorm(qMul(qw, qConj(ql)));
}

export interface HandTarget {
  side: "L" | "R";
  /** Where the palm's centre goes (world, metres). */
  palm: V3;
  /** Where the palm faces (world): toward the object. */
  facing: V3;
  /** Where the line across the palm (toward the thumb) points (world). */
  across: V3;
  /** The elbow's direction for the reach. */
  pole?: V3;
}

/**
 * Puts hands on targets: the hand's world turn from the palm facing and the across line, the arm
 * by the H2 two-bone reach to the wrist, then the hand's own angles (a few rounds, since the
 * forearm twist shares the hand's twist). Returns the pose and the misses.
 */
export function placeHands(
  h: HandBody,
  base: PoseSpec,
  targets: HandTarget[],
): {
  pose: Pose;
  reply: string;
  misses: { side: string; mm: number; degrees: number }[];
} {
  // palm point and palm axes in each hand's rest frame
  const local = targets.map((t) => {
    const hi = boneIndex(h.sk, `hand.${t.side}`, "hand");
    const sock = h.sk.sockets.find((s) => s.name === `grip.${t.side}`);
    const bone = h.sk.bones[hi];
    const palmN: V3 = [0, 0, 1]; // the hand bone's Z is its bend, toward the palm
    const across: V3 = sock?.axis ? norm(perp(sock.axis, palmN)) : [1, 0, 0];
    const at: V3 = sock
      ? sub(sock.local, scl(palmN, 0.025))
      : [0, bone.length * 0.6, 0];
    return { hi, palmN, across, at };
  });
  let spec: PoseSpec = { ...base, reach: [...(base.reach ?? [])] };
  let r = solvePose(h.sk, spec);
  const want = targets.map((t, k) =>
    alignRotation(
      local[k].palmN,
      local[k].across,
      norm(t.facing),
      norm(t.across),
    ),
  );
  for (let round = 0; round < 4; round++) {
    spec = {
      ...base,
      bones: { ...(base.bones ?? {}) },
      reach: [
        ...(base.reach ?? []),
        ...targets.map((t, k) => ({
          bone: `hand.${t.side}`,
          target: sub(t.palm, qRot(want[k], local[k].at)),
          ...(t.pole ? { pole: t.pole } : {}),
        })),
      ],
    };
    // keep the hand angles found so far
    targets.forEach((t, k) => {
      const a = r.pose.angles[local[k].hi];
      if (round) spec.bones![`hand.${t.side}`] = { x: a.x, y: a.y, z: a.z };
    });
    r = solvePose(h.sk, spec);
    // the hand's own angles that give the wanted world turn
    targets.forEach((_, k) => {
      const hi = local[k].hi;
      for (let it = 0; it < 8; it++) {
        const posed = forward(h.sk, r.pose);
        const C = posed.world[hi].q;
        // the error in the hand's own frame, put onto its stated angles
        const e = qMul(qConj(C), want[k]);
        const a = anglesOfQ(qNorm(qMul(qOfAngles(r.pose.angles[hi]), e)));
        r.pose.angles[hi] = a;
      }
    });
  }
  const posed = forward(h.sk, r.pose);
  const misses = targets.map((t, k) => {
    const hi = local[k].hi;
    const palmW = rApply(posed.world[hi], local[k].at);
    const err = qMul(want[k], qConj(posed.world[hi].q));
    return {
      side: t.side,
      mm: dist(palmW, t.palm) * 1000,
      degrees: (2 * Math.acos(Math.min(1, Math.abs(err[3]))) * 180) / Math.PI,
    };
  });
  return {
    pose: r.pose,
    misses,
    reply: [
      `hands placed: ${misses.map((m) => `${m.side} palm ${m.mm.toFixed(1)} mm and ${m.degrees.toFixed(1)} degrees from its target`).join("; ")}`,
      r.held.length
        ? `held at limits: ${r.held.slice(0, 4).join("; ")}`
        : "every angle within its limits",
    ].join("\n"),
  };
}
