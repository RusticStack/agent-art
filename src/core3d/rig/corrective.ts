// Corrective shapes driven by joint angle. A corrective is a set of rest-space vertex offsets tied
// to one bone's key rotation: at the key it is fully on, at rest it is off, between keys of the
// same bone it blends with its nearest neighbour key. Offsets are added to the rest shape before
// linear blend skinning, exactly as a glTF player applies morph targets before the skin, so the
// toolset and a game engine show the same body.
//
// `makeCorrective` makes one automatically: the target is the bend with each side of the joint
// moving rigidly with its own bone (a narrow dual quaternion blend at the joint keeps the outer
// elbow, knee and knuckle pointed and the limb's thickness), with the inner fold moved out of the
// crossing (each side held on its own side of the plane that halves the bend, a stated gap
// apart). The corrective is that target minus the skinned result, taken back to rest space.

import type { Quat, V3 } from "./math.ts";
import {
  DEG,
  add,
  dot,
  len,
  norm,
  qAngle,
  qConj,
  qMul,
  qOfAngles,
  qRot,
  rApply,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { neighbours, vcount, vtx } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, shareOf } from "./weights.ts";
import type { Pose, PoseSpec, Posed } from "./pose.ts";
import { forward, skinPositions, solvePose } from "./pose.ts";
import { crossings, relaxCrossings, resolveContacts } from "./measure.ts";
import { kernels } from "../backends/kernels.ts";

/** The key a corrective is tied to: one bone's own angles (degrees), as in a pose statement. */
export interface CorrectiveDriver {
  bone: string;
  angles: { x?: number; y?: number; z?: number };
  /**
   * Compare the bone's direction only (a ball joint: shoulder, hip), so the bone's own twist
   * does not move its weight.
   */
  swing?: boolean;
}

export interface Corrective {
  name: string;
  driver: CorrectiveDriver;
  /** Rest-space offsets, metres, 3 per vertex (zero where it does not act). */
  offsets: Float64Array;
  /** Vertices it moves (offset over 0.05 mm). */
  vertices: number;
  /** Largest offset, metres, and where (rest). */
  largest: number;
  at: V3;
}

export interface MakeCorrectiveOptions {
  name?: string;
  /** The key pose (the corrective is fully on there). */
  pose: PoseSpec;
  /** The bone whose head is the joint (its rotation drives the corrective), e.g. "forearm.L". */
  joint: string;
  /** Gap kept between the two sides of the inner fold, metres (default 0.0015). */
  gap?: number;
  /** Half width of the blend at the joint, in limb radii (default 0.3). */
  band?: number;
  /** How far from the joint it acts, in limb radii (default 1.6). */
  zone?: number;
  /** Smoothing passes over the offsets (default 3). */
  smooth?: number;
  /** Rest-space offsets already on in this pose (other correctives), 3 per vertex. */
  with?: ArrayLike<number>;
  /** Push crossing flesh apart anywhere on the body after the fold (default true). */
  contacts?: boolean;
  /**
   * The shape aimed at: "fold" (default; each side rigid with its bone through a narrow dual
   * quaternion band, the inner fold held apart) or "volume" (the toolset's own volume-keeping
   * skin: dual quaternions with the radial restore, then the same fold and contacts), so the
   * exported body keeps the toolset's thickness at the bend.
   */
  target?: "fold" | "volume";
  /** Key the corrective on the bone's direction only (see CorrectiveDriver.swing). */
  swing?: boolean;
  /** Relax a crease the contact push leaves crossed (default: with `keep`; see relaxCrossings). */
  relax?: boolean;
  /**
   * Thickness the joint's ring keeps (its mean distance to the bones over the rest's; default
   * off): see keepRing.
   */
  keep?: number;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const fmtV = (v: V3) => `[${v.map((x) => x.toFixed(3)).join(", ")}]`;

/** Linear blend of one vertex. */
function lbs(p: V3, w: Weights, v: number, posed: Posed): V3 {
  let q: V3 = [0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const b = w.joints[v * INFLUENCES + k];
    if (b < 0) continue;
    q = add(q, scl(rApply(posed.skin[b], p), w.shares[v * INFLUENCES + k]));
  }
  return q;
}

/** Inverse of the blended rotation part at a vertex (row-major 3 x 3), for taking offsets to rest. */
function blendInverse(w: Weights, v: number, posed: Posed): number[] | null {
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const b = w.joints[v * INFLUENCES + k];
    if (b < 0) continue;
    const s = w.shares[v * INFLUENCES + k];
    const q = posed.skin[b].q;
    for (let c = 0; c < 3; c++) {
      const e: V3 = [0, 0, 0];
      e[c] = 1;
      const r = qRot(q, e);
      for (let rr = 0; rr < 3; rr++) M[rr * 3 + c] += s * r[rr];
    }
  }
  const [a, b, c, d, e, f, g, h, i] = M;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-6) return null;
  const k = 1 / det;
  return [
    (e * i - f * h) * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    (f * g - d * i) * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    (d * h - e * g) * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
  ];
}
/** The blended rotation part at a vertex (row-major 3 x 3). */
function blendMatrix(w: Weights, v: number, posed: Posed): number[] {
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const b = w.joints[v * INFLUENCES + k];
    if (b < 0) continue;
    const s = w.shares[v * INFLUENCES + k];
    for (let c = 0; c < 3; c++) {
      const e: V3 = [0, 0, 0];
      e[c] = 1;
      const r = qRot(posed.skin[b].q, e);
      for (let rr = 0; rr < 3; rr++) M[rr * 3 + c] += s * r[rr];
    }
  }
  return M;
}

/**
 * The offset o with M o nearest d and |o| at most `most` x |d|: (MᵀM + λ) o = Mᵀ d, λ found by
 * halving.
 */
function dampedOffset(M: number[], d: V3, most: number): V3 {
  const MtM = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) MtM[i * 3 + j] += M[k * 3 + i] * M[k * 3 + j];
  const Mtd: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++)
    for (let k = 0; k < 3; k++) Mtd[i] += M[k * 3 + i] * d[k];
  const solve = (lam: number): V3 => {
    const A = MtM.slice();
    A[0] += lam;
    A[4] += lam;
    A[8] += lam;
    const [a, b, c, e, f, g, h, i, j] = A;
    const det = a * (f * j - g * i) - b * (e * j - g * h) + c * (e * i - f * h);
    if (Math.abs(det) < 1e-12) return [0, 0, 0];
    const k = 1 / det;
    const Ai = [
      (f * j - g * i) * k,
      (c * i - b * j) * k,
      (b * g - c * f) * k,
      (g * h - e * j) * k,
      (a * j - c * h) * k,
      (c * e - a * g) * k,
      (e * i - f * h) * k,
      (b * h - a * i) * k,
      (a * f - b * e) * k,
    ];
    return mul3(Ai, Mtd);
  };
  const cap = most * len(d);
  let lo = 0,
    hi = 1;
  for (let it = 0; it < 30; it++) {
    const mid = (lo + hi) / 2;
    if (len(solve(mid)) > cap) lo = mid;
    else hi = mid;
  }
  return solve(hi);
}
const mul3 = (M: number[], v: V3): V3 => [
  M[0] * v[0] + M[1] * v[1] + M[2] * v[2],
  M[3] * v[0] + M[4] * v[1] + M[5] * v[2],
  M[6] * v[0] + M[7] * v[1] + M[8] * v[2],
];

/** Dual quaternion blend of two rigid moves (share s of the second). */
function dqTwo(
  p: V3,
  a: { q: Quat; t: V3 },
  b: { q: Quat; t: V3 },
  s: number,
): V3 {
  const dq = (r: { q: Quat; t: V3 }) => {
    const d = qMul([r.t[0], r.t[1], r.t[2], 0], r.q);
    return { r: r.q, d: [d[0] / 2, d[1] / 2, d[2] / 2, d[3] / 2] as Quat };
  };
  const A = dq(a),
    B = dq(b);
  const sign = dot4(A.r, B.r) < 0 ? -1 : 1;
  const r: Quat = [0, 0, 0, 0],
    d: Quat = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    r[c] = (1 - s) * A.r[c] + s * sign * B.r[c];
    d[c] = (1 - s) * A.d[c] + s * sign * B.d[c];
  }
  const l = Math.hypot(r[0], r[1], r[2], r[3]) || 1;
  const rn: Quat = [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
  const dn: Quat = [d[0] / l, d[1] / l, d[2] / l, d[3] / l];
  const tq = qMul(dn, qConj(rn));
  return add(qRot(rn, p), [2 * tq[0], 2 * tq[1], 2 * tq[2]]);
}
const dot4 = (a: Quat, b: Quat) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

const NONE: Corrective[] = [];
const EMPTY = new Float64Array(0);
/** Each corrective list's offsets packed one after another, for the kernel. */
const packedOffsets = new WeakMap<
  Corrective[],
  { offs: Float64Array[]; packed: Float64Array }
>();

function packOffsets(list: Corrective[], n: number): Float64Array | null {
  if (list.length === 0) return EMPTY;
  const hit = packedOffsets.get(list);
  if (
    hit &&
    hit.offs.length === list.length &&
    hit.offs.every((o, k) => o === list[k].offsets) &&
    hit.packed.length === n * list.length
  )
    return hit.packed;
  if (list.some((c) => c.offsets.length !== n)) return null;
  const packed = new Float64Array(n * list.length);
  list.forEach((c, k) => packed.set(c.offsets, k * n));
  packedOffsets.set(list, { offs: list.map((c) => c.offsets), packed });
  return packed;
}

/**
 * The skinning kernel (native or WASM) for skinCorrectedAt (`verts` listed) and skinLinear
 * (`verts` null, no correctives): the same bits as the TypeScript below. False when no kernel
 * runs or the inputs are not in the kernel's form; the caller then runs its TypeScript.
 */
function kernelSkin(
  rest: ArrayLike<number>,
  list: Corrective[],
  weights: number[],
  w: Weights,
  posed: Posed,
  verts: Iterable<number> | null,
  out: Float64Array,
): boolean {
  const k = kernels();
  if (!k) return false;
  const nv = rest.length / 3;
  if (
    !Number.isInteger(nv) ||
    !(w.joints instanceof Int16Array) ||
    !(w.shares instanceof Float64Array) ||
    w.joints.length < nv * INFLUENCES ||
    w.shares.length < nv * INFLUENCES
  )
    return false;
  const offsets = packOffsets(list, rest.length);
  if (!offsets) return false;
  let vs: Uint32Array | null = null;
  if (verts) {
    const a = Array.from(verts);
    for (const v of a)
      if (!Number.isInteger(v) || v < 0 || v >= nv) return false;
    vs = Uint32Array.from(a);
  }
  const B = posed.skin.length;
  const boneQ = new Float64Array(B * 4);
  const boneT = new Float64Array(B * 3);
  for (let b = 0; b < B; b++) {
    const s = posed.skin[b];
    for (let c = 0; c < 4; c++) boneQ[b * 4 + c] = s.q[c];
    for (let c = 0; c < 3; c++) boneT[b * 3 + c] = s.t[c];
  }
  k.skin(
    {
      rest: rest instanceof Float64Array ? rest : Float64Array.from(rest),
      offsets,
      weights: Float64Array.from(list, (_, i) => weights[i]),
      joints: w.joints,
      shares: w.shares,
      boneQ,
      boneT,
      verts: vs,
    },
    out,
  );
  return true;
}

/** The skinned positions (linear blend) of rest positions. */
export function skinLinear(
  rest: ArrayLike<number>,
  w: Weights,
  posed: Posed,
): Float64Array {
  const nv = rest.length / 3;
  const out = new Float64Array(nv * 3);
  if (kernelSkin(rest, NONE, [], w, posed, null, out)) return out;
  for (let v = 0; v < nv; v++) {
    const q = lbs([rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]], w, v, posed);
    out[3 * v] = q[0];
    out[3 * v + 1] = q[1];
    out[3 * v + 2] = q[2];
  }
  return out;
}

/**
 * withCorrectives then skinLinear for the listed vertices only: the same arithmetic per vertex in
 * the same order, so those vertices carry the same bits. The array has the whole mesh's length;
 * other vertices are left at 0.
 */
export function skinCorrectedAt(
  rest: ArrayLike<number>,
  list: Corrective[],
  weights: number[],
  w: Weights,
  posed: Posed,
  verts: Iterable<number>,
): Float64Array {
  const out = new Float64Array(rest.length);
  // read once: the kernel may decline after reading the list
  const vs = kernels() ? Array.from(verts) : verts;
  if (kernelSkin(rest, list, weights, w, posed, vs, out)) return out;
  const p: V3 = [0, 0, 0];
  for (const v of vs) {
    for (let a = 0; a < 3; a++) {
      const i = 3 * v + a;
      let x = +rest[i];
      for (let k = 0; k < list.length; k++) {
        const s = weights[k];
        if (!s) continue;
        x += list[k].offsets[i] * s;
      }
      p[a] = x;
    }
    const q = lbs([p[0], p[1], p[2]], w, v, posed);
    out[3 * v] = q[0];
    out[3 * v + 1] = q[1];
    out[3 * v + 2] = q[2];
  }
  return out;
}

/** Makes one corrective at a key pose. The reply gives its size and the crossings before and after. */
export function makeCorrective(
  mesh: TriMesh,
  sk: Skeleton,
  w: Weights,
  opts: MakeCorrectiveOptions,
): {
  corrective: Corrective;
  before: number;
  after: number;
  reply: string;
} {
  const ci = boneIndex(sk, opts.joint, "corrective joint");
  const child = sk.bones[ci];
  const pi = child.parent;
  if (pi < 0)
    throw new Error(
      `corrective: ${opts.joint} has no parent, so it has no joint; name the lower bone of a joint, e.g. "forearm.L"`,
    );
  const r = solvePose(sk, opts.pose);
  const posed = r.posed;
  const nv = vcount(mesh);
  const gap = opts.gap ?? 0.0015;
  const base = Float64Array.from(mesh.positions);
  if (opts.with) for (let i = 0; i < base.length; i++) base[i] += opts.with[i];
  mesh = { positions: base, triangles: mesh.triangles };
  const P = skinLinear(mesh.positions, w, posed);
  // the zone: vertices mostly on the two bones, near the joint
  const J0 = child.head;
  const parent = sk.bones[pi];
  const zoneV: number[] = [];
  const dists: number[] = [];
  // the two sides: the joint's lower bone with every bone below it (a forearm's twist bone folds
  // onto the upper arm too), and the upper bone with its own parent
  const sides = new Set<number>([pi, ci]);
  if (opts.target === "volume") {
    // the upper bone's parent too, unless the upper bone is a limb's own (a clavicle above the
    // shoulder: the chest behind it is not the arm's to reshape)
    if (sk.bones[pi].parent >= 0 && !/\.[LR]$/.test(sk.bones[pi].name))
      sides.add(sk.bones[pi].parent);
    // the upper bone's other children on the same side or the midline (the belly's spine bone
    // beside a thigh), not the other limb
    const other = child.name.endsWith(".L")
      ? ".R"
      : child.name.endsWith(".R")
        ? ".L"
        : "-";
    for (const c of sk.bones[pi].children)
      if (c !== ci && !sk.bones[c].name.endsWith(other)) sides.add(c);
    const below = (i: number) => {
      for (const c of sk.bones[i].children) {
        sides.add(c);
        below(c);
      }
    };
    below(ci);
  }
  for (let v = 0; v < nv; v++) {
    let s = 0;
    for (const b of sides) s += shareOf(w, v, b);
    if (s < 0.5) continue;
    const p = vtx(mesh, v);
    const d = Math.min(
      segmentPoint(p, parent.head, parent.tail).d,
      segmentPoint(p, child.head, child.tail).d,
    );
    dists.push(d);
    zoneV.push(v);
  }
  if (!zoneV.length)
    throw new Error(
      `corrective: no vertex is weighted on ${parent.name} and ${child.name}; weight the body first`,
    );
  const sorted = [...dists].sort((a, b) => a - b);
  const radius = Math.max(0.002, sorted[sorted.length >> 1]);
  const band = Math.max(1e-4, (opts.band ?? 0.3) * radius);
  // planes: rest, square to the child at the joint; posed, halving the bend
  const c0 = norm(sub(child.tail, child.head));
  const Jp = posed.world[ci].t;
  const aP = qRot(posed.skin[pi].q, c0); // the child's rest direction carried by the parent
  const cP = qRot(posed.skin[ci].q, c0);
  // a deep bend presses flesh together far from the joint: the zone reaches to where the two
  // sides, one limb radius thick each, stop meeting (radius / tan of half the opening)
  const bendA = Math.acos(Math.max(-1, Math.min(1, dot(aP, cP))));
  const open = Math.max(0.05, Math.PI - bendA);
  const zoneR =
    (opts.zone ?? Math.min(4, Math.max(1.6, 1.3 / Math.tan(open / 2)))) *
    radius;
  const nP = norm(add(aP, cP));
  const innerRaw = sub(cP, aP);
  const inner = len(innerRaw) > 1e-6 ? norm(innerRaw) : ([0, 0, 0] as V3);
  const T = Float64Array.from(P);
  const inZone = new Uint8Array(nv);
  const vol =
    opts.target === "volume"
      ? skinPositions(mesh, sk, w, posed, {
          method: "dual_quaternion",
          keepVolume: 1,
        }).positions
      : null;
  for (const v of zoneV) {
    const p = vtx(mesh, v);
    if (Math.hypot(p[0] - J0[0], p[1] - J0[1], p[2] - J0[2]) > zoneR) continue;
    inZone[v] = 1;
    const s0 = dot(sub(p, J0), c0);
    const x = Math.max(0, Math.min(1, (s0 + band) / (2 * band)));
    const t = x * x * (3 - 2 * x);
    let q = vol
      ? ([vol[3 * v], vol[3 * v + 1], vol[3 * v + 2]] as V3)
      : dqTwo(p, posed.skin[pi], posed.skin[ci], t);
    // the inner fold: each side stays on its own side of the halving plane
    const rel = sub(q, Jp);
    if (dot(rel, inner) > 0) {
      const side = s0 < 0 ? -1 : 1;
      const h = dot(rel, nP) * side;
      if (h < gap) q = add(q, scl(nP, side * (gap - h)));
    }
    T[3 * v] = q[0];
    T[3 * v + 1] = q[1];
    T[3 * v + 2] = q[2];
  }
  // smooth the offsets over the zone (the zone's edge stays put), then hold the fold again
  const nb = neighbours(mesh);
  const D = new Float64Array(nv * 3);
  for (let i = 0; i < D.length; i++) D[i] = T[i] - P[i];
  for (let it = 0; it < (opts.smooth ?? 3); it++) {
    const N = Float64Array.from(D);
    for (const v of zoneV) {
      if (!inZone[v] || !nb[v].length) continue;
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (const u of nb[v]) s += D[3 * u + c];
        N[3 * v + c] = 0.5 * D[3 * v + c] + (0.5 * s) / nb[v].length;
      }
    }
    D.set(N);
  }
  for (const v of zoneV) {
    if (!inZone[v]) continue;
    const p = vtx(mesh, v);
    let q: V3 = [
      P[3 * v] + D[3 * v],
      P[3 * v + 1] + D[3 * v + 1],
      P[3 * v + 2] + D[3 * v + 2],
    ];
    const rel = sub(q, Jp);
    if (dot(rel, inner) > 0) {
      const s0 = dot(sub(p, J0), c0);
      const side = s0 < 0 ? -1 : 1;
      const h = dot(rel, nP) * side;
      if (h < gap) q = add(q, scl(nP, side * (gap - h)));
    }
    T[3 * v] = q[0];
    T[3 * v + 1] = q[1];
    T[3 * v + 2] = q[2];
  }
  // flesh pressed together beyond the fold (forearm into biceps, arm into chest): pushed apart
  let contactLine = "";
  if (opts.contacts !== false) {
    // only the moving limb (the joint's lower bone and every bone past it) and the bone above
    // the joint give way, so a corrective never reshapes a part its bone does not move
    const chain = new Set<number>([pi]);
    const add1 = (i: number) => {
      chain.add(i);
      for (const c of sk.bones[i].children) add1(c);
    };
    add1(ci);
    const movable = (v: number) => {
      let s = 0;
      for (let k = 0; k < INFLUENCES; k++) {
        const b = w.joints[v * INFLUENCES + k];
        if (b >= 0 && chain.has(b)) s += w.shares[v * INFLUENCES + k];
      }
      return s >= 0.3;
    };
    const rc = resolveContacts(T, mesh.triangles, {
      gap: gap * 0.5,
      neighbours: nb,
      movable,
    });
    T.set(rc.positions);
    if (rc.before)
      contactLine = `; contacts pushed apart: ${rc.before} -> ${rc.after} crossings, ${rc.moved} vertices`;
    // a crease folded deeper than pushing reaches: relaxed toward its neighbours
    if (rc.after && (opts.relax ?? (opts.keep ?? 0) > 0)) {
      // only near this joint (never the other limb's crease)
      const near = (v: number) => {
        const p = vtx(mesh, v);
        return (
          Math.hypot(p[0] - J0[0], p[1] - J0[1], p[2] - J0[2]) <= zoneR &&
          movable(v)
        );
      };
      const rx = relaxCrossings(T, mesh.triangles, {
        neighbours: nb,
        movable: near,
      });
      T.set(rx.positions);
      if (rx.after < rx.before)
        contactLine += `; crease relaxed: ${rx.before} -> ${rx.after} crossings, ${rx.moved} vertices`;
    }
  }
  // the joint's ring keeps its thickness: flesh that collapsed onto the bones is pushed back out,
  // and what the fold side must give up swells the sides
  if (opts.keep && opts.keep > 0) {
    const k = keepRing(
      mesh.positions,
      T,
      mesh.triangles,
      sk,
      w,
      posed,
      pi,
      ci,
      inner,
      nb,
      opts.keep,
    );
    if (k.vertices)
      contactLine += `; joint ring kept: ${k.vertices} vertices, mean thickness ${k.before.toFixed(2)} -> ${k.after.toFixed(2)}`;
  }
  // to rest space
  const offsets = new Float64Array(nv * 3);
  let moved = 0,
    largest = 0;
  let at: V3 = [0, 0, 0];
  for (let v = 0; v < nv; v++) {
    const d: V3 = [
      T[3 * v] - P[3 * v],
      T[3 * v + 1] - P[3 * v + 1],
      T[3 * v + 2] - P[3 * v + 2],
    ];
    if (len(d) < 5e-5) continue;
    const Mi = blendInverse(w, v, posed);
    let o = Mi ? mul3(Mi, d) : null;
    // two bones far apart blend to a nearly flat rotation whose inverse blows a move up (a
    // vertex half on each bone at a 150 degree knee), and half on at a smaller bend that offset
    // would throw the vertex far: such a vertex takes the damped least-squares offset, at most
    // 2.5 times the move it makes
    if (!o || len(o) > 2.5 * len(d))
      o = dampedOffset(blendMatrix(w, v, posed), d, 2.5);
    offsets.set(o, 3 * v);
    moved++;
    if (len(o) > largest) {
      largest = len(o);
      at = vtx(mesh, v);
    }
  }
  const before = crossings(P, mesh.triangles).count;
  const restPlus = Float64Array.from(mesh.positions);
  for (let i = 0; i < restPlus.length; i++) restPlus[i] += offsets[i];
  const after = crossings(skinLinear(restPlus, w, posed), mesh.triangles).count;
  const key = r.pose.angles[ci];
  const driver: CorrectiveDriver = {
    bone: child.name,
    angles: { x: r1(key.x), y: r1(key.y), z: r1(key.z) },
    ...(opts.swing ? { swing: true } : {}),
  };
  const name =
    opts.name ??
    `fix_${child.name.replace(/\./g, "_")}_${[key.x, key.y, key.z].map((a) => Math.round(a)).join("_")}`;
  const corrective: Corrective = {
    name,
    driver,
    offsets,
    vertices: moved,
    largest,
    at,
  };
  return {
    corrective,
    before,
    after,
    reply: `corrective ${name}: ${moved} vertices, largest ${(largest * 1000).toFixed(1)} mm at ${fmtV(at)} m; on at ${child.name} ${fmtAngles(driver.angles)}; crossings at the key ${before} -> ${after} (linear blend, as a file plays it)${contactLine}`,
  };
}

/**
 * Keeps the thickness of a joint's ring (in place in T): the vertices on both bones (each share
 * at least 0.1, the ring `thicknessKept` measures) are pushed out from the nearer posed bone to
 * `keep` times their rest distance; a vertex whose push would cross the other side of the fold
 * stays; the ring's shortfall then swells the vertices beside the fold (at most 1.35 times their
 * rest distance), so the ring's mean is `keep`. The next ring of neighbours follows by half.
 * Every step is kept only if it adds no crossing.
 */
function keepRing(
  rest: ArrayLike<number>,
  T: Float64Array,
  tris: ArrayLike<number>,
  sk: Skeleton,
  w: Weights,
  posed: Posed,
  pi: number,
  ci: number,
  inner: V3,
  nb: Int32Array[],
  keep: number,
): { vertices: number; before: number; after: number } {
  const seg = (i: number) => ({
    h: posed.world[i].t,
    t: rApply(posed.world[i], [0, sk.bones[i].length, 0]),
  });
  const A = seg(pi),
    B = seg(ci);
  const ring: { v: number; d0: number; facing: number }[] = [];
  for (let v = 0; v < rest.length / 3; v++) {
    if (shareOf(w, v, pi) < 0.1 || shareOf(w, v, ci) < 0.1) continue;
    const p0: V3 = [rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]];
    const d0 = Math.min(
      segmentPoint(p0, sk.bones[pi].head, sk.bones[pi].tail).d,
      segmentPoint(p0, sk.bones[ci].head, sk.bones[ci].tail).d,
    );
    if (d0 < 1e-4) continue;
    ring.push({ v, d0, facing: 0 });
  }
  if (!ring.length) return { vertices: 0, before: 1, after: 1 };
  const near = (p: V3) => {
    const a = segmentPoint(p, A.h, A.t),
      b = segmentPoint(p, B.h, B.t);
    return a.d <= b.d ? a : b;
  };
  const ratioMean = () => {
    let s = 0;
    for (const r of ring) s += near(vtx3(T, r.v)).d / r.d0;
    return s / ring.length;
  };
  const before = ratioMean();
  const base = crossings(T, tris).count;
  // the direction out from the nearer bone, and how much it faces into the fold
  const out = (v: number): V3 => {
    const p = vtx3(T, v);
    const s = near(p);
    const d = sub(p, s.q);
    return len(d) > 1e-9 ? norm(d) : [0, 0, 0];
  };
  for (const r of ring) r.facing = dot(out(r.v), inner);
  const moveTo = (v: number, d: number, d0: number, P: Float64Array) => {
    const p = vtx3(P, v);
    const s = near(p);
    const now = s.d;
    if (now >= d || now < 1e-9) return [0, 0, 0] as V3;
    const o = scl(norm(sub(p, s.q)), d - now);
    P[3 * v] += o[0];
    P[3 * v + 1] += o[1];
    P[3 * v + 2] += o[2];
    void d0;
    return o;
  };
  const spread = (P: Float64Array, moved: Map<number, V3>) => {
    const inRing = new Set(ring.map((r) => r.v));
    const acc = new Map<number, { s: V3; n: number }>();
    for (const [v, o] of moved)
      for (const u of nb[v]) {
        if (inRing.has(u)) continue;
        const a = acc.get(u) ?? { s: [0, 0, 0] as V3, n: 0 };
        a.s = add(a.s, o);
        a.n++;
        acc.set(u, a);
      }
    for (const [u, a] of acc)
      for (let q = 0; q < 3; q++) P[3 * u + q] += (0.5 * a.s[q]) / a.n;
  };
  // 1: every ring vertex back out to keep x its rest distance, the fold side only where it adds
  // no crossing
  const tryStep = (pick: (r: (typeof ring)[number]) => number) => {
    const P = Float64Array.from(T);
    const moved = new Map<number, V3>();
    for (const r of ring) {
      const d = pick(r);
      if (d > 0) moved.set(r.v, moveTo(r.v, d, r.d0, P));
    }
    spread(P, moved);
    if (crossings(P, tris).count > base) return false;
    T.set(P);
    return true;
  };
  if (!tryStep((r) => keep * r.d0)) {
    tryStep((r) => (r.facing > 0.3 ? 0 : keep * r.d0));
    // the fold side one vertex at a time, as far as it goes without crossing
    for (const r of ring)
      for (const part of [1, 0.5, 0.25]) {
        const now = near(vtx3(T, r.v)).d;
        const want = now + (keep * r.d0 - now) * part;
        if (want <= now + 1e-5) break;
        if (tryStep((x) => (x.v === r.v ? want : 0))) break;
      }
  }
  // 2: the ring's shortfall swells the sides and the outside of the fold
  for (let it = 0; it < 6; it++) {
    const m = ratioMean();
    if (m >= keep - 0.005) break;
    const sides = ring.filter(
      (r) => r.facing <= 0.3 && near(vtx3(T, r.v)).d / r.d0 < 1.35 - 1e-3,
    );
    if (!sides.length) break;
    const need = ((keep - m) * ring.length) / sides.length;
    const ok = tryStep((r) =>
      sides.includes(r)
        ? Math.min(1.35, near(vtx3(T, r.v)).d / r.d0 + need) * r.d0
        : 0,
    );
    if (
      !ok &&
      !tryStep((r) =>
        sides.includes(r)
          ? Math.min(1.35, near(vtx3(T, r.v)).d / r.d0 + need / 2) * r.d0
          : 0,
      )
    )
      break;
  }
  return { vertices: ring.length, before, after: ratioMean() };
}
const vtx3 = (P: ArrayLike<number>, v: number): V3 => [
  P[3 * v],
  P[3 * v + 1],
  P[3 * v + 2],
];

const fmtAngles = (a: CorrectiveDriver["angles"]) =>
  `x ${a.x ?? 0} y ${a.y ?? 0} z ${a.z ?? 0}`;

/**
 * Each corrective's weight in a pose: per bone, the two keys (the rest counts as one) nearest the
 * bone's current rotation share it by distance, so a key is fully on at its own angle and off at
 * rest, and a bend between two keys blends them.
 */
export function correctiveWeights(
  sk: Skeleton,
  pose: Pose,
  list: Corrective[],
): number[] {
  const out = list.map(() => 0);
  const byBone = new Map<number, number[]>();
  list.forEach((c, k) => {
    const i = boneIndex(sk, c.driver.bone, `corrective ${c.name}`);
    byBone.set(i, [...(byBone.get(i) ?? []), k]);
  });
  for (const [i, ks] of byBone) {
    const cur = qOfAngles(pose.angles[i]);
    const swing = ks.every((k) => list[k].driver.swing);
    const along = qRot(cur, [0, 1, 0]);
    const d = (q: Quat) =>
      swing
        ? Math.acos(Math.max(-1, Math.min(1, dot(along, qRot(q, [0, 1, 0])))))
        : qAngle(qMul(qConj(cur), q));
    const cand = [
      { k: -1, d: d([0, 0, 0, 1]) },
      ...ks.map((k) => ({ k, d: d(qOfAngles(list[k].driver.angles)) })),
    ].sort((a, b) => a.d - b.d);
    const [a, b] = cand;
    if (a.d < 1e-6 * DEG) {
      if (a.k >= 0) out[a.k] = 1;
      continue;
    }
    const wa = b.d / (a.d + b.d);
    if (a.k >= 0) out[a.k] = wa;
    if (b.k >= 0) out[b.k] = 1 - wa;
  }
  return out;
}

/** Rest positions plus the correctives at these weights. */
export function withCorrectives(
  rest: ArrayLike<number>,
  list: Corrective[],
  weights: number[],
): Float64Array {
  const out = Float64Array.from(rest);
  list.forEach((c, k) => {
    const s = weights[k];
    if (!s) return;
    for (let i = 0; i < out.length; i++) out[i] += c.offsets[i] * s;
  });
  return out;
}

/** The body in a pose as a file plays it: correctives by the pose, then linear blend. */
export function skinWithCorrectives(
  mesh: TriMesh,
  sk: Skeleton,
  w: Weights,
  pose: Pose,
  list: Corrective[],
): { positions: Float64Array; weights: number[] } {
  const weights = correctiveWeights(sk, pose, list);
  const posed = forward(sk, pose);
  return {
    positions: skinLinear(
      withCorrectives(mesh.positions, list, weights),
      w,
      posed,
    ),
    weights,
  };
}

/** The same corrective mirrored to the other side (offsets by the mesh's mirror pairs). */
export function mirrorCorrective(
  c: Corrective,
  mirror: ArrayLike<number>,
  name: string,
  bone: string,
): Corrective {
  const o = new Float64Array(c.offsets.length);
  for (let v = 0; v < mirror.length; v++) {
    const u = mirror[v];
    if (u < 0) continue;
    o[3 * u] = -c.offsets[3 * v];
    o[3 * u + 1] = c.offsets[3 * v + 1];
    o[3 * u + 2] = c.offsets[3 * v + 2];
  }
  const a = c.driver.angles;
  return {
    ...c,
    name,
    offsets: o,
    driver: {
      bone,
      angles: { x: a.x ?? 0, y: -(a.y ?? 0), z: -(a.z ?? 0) },
      ...(c.driver.swing ? { swing: true } : {}),
    },
    at: [-c.at[0], c.at[1], c.at[2]],
  };
}
