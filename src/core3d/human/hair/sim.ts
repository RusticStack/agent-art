// Hair physics for game engines: chains of hair bones (each clump hangs on a short chain from the
// head), collision shapes fitted to the body (a cranium sphere, face, neck, shoulder and upper back
// capsules) and per-chain spring values, written into the glb as `extras.hairPhysics` (the common
// spring-bone scheme, so an engine script of about a hundred lines runs it). `simulateHair` is the
// same simulation in the repository: Verlet over the joints with stiffness toward the rest shape,
// damping, gravity relative to the head (zero upright: the rest pose already hangs), a cone limit,
// collision and links between neighbouring chains. It returns bone angles per frame, which pose
// through the normal skinning, and the facts the tests read.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import type { Skeleton, BoneSpec } from "../../rig/skeleton.ts";
import { buildSkeleton, skeletonStatement } from "../../rig/skeleton.ts";
import type { Weights } from "../../rig/weights.ts";
import { INFLUENCES } from "../../rig/weights.ts";
import type { Pose, Posed } from "../../rig/pose.ts";
import { forward, restPose } from "../../rig/pose.ts";
import type { Quat, Rigid } from "../../rig/math.ts";
import {
  anglesOfQ,
  qConj,
  qFromTo,
  qMul,
  qRot,
  rApply,
  rInv,
} from "../../rig/math.ts";
import { scalpFrame } from "./frame.ts";
import type { Hair } from "./build.ts";
import type { HairRig } from "./bind.ts";
import { type V3, add, sub, scl, dot, norm, len, dist, clamp } from "./vec.ts";

/**
 * The physics of bound hairs for the glb: one chain per hair bone chain (`hairRig`), its joint
 * radii from the clump's thickness, CHAIN_DEFAULTS for the springs, links between neighbouring
 * chained clumps of one row, and the colliders fitted to the body and cleared of the rest chains.
 */
export function hairPhysics(
  hairs: Hair[],
  hr: HairRig,
  f: FixedMesh,
  rig: { skeleton: Skeleton; weights: Weights },
): HairPhysics {
  const chains: HairChain[] = [];
  const rest: { joints: V3[]; radius: number[] }[] = [];
  const rowOf = new Map<string, string>();
  hairs.forEach((h, hi) =>
    h.parts.forEach((p, pi) => {
      const sp = hr.bones.filter((b) =>
        new RegExp(`^hair_${hi}_${pi}_\\d+$`).test(b.name),
      );
      if (!sp.length) return;
      const n = sp.length;
      const radius = p.radius ?? Array.from({ length: n }, () => 0.008);
      const name = `${h.name}_${p.name}`;
      rowOf.set(name, `${h.name}_${p.name.replace(/_\d+$/, "")}`);
      chains.push({
        name,
        joints: sp.map((b) => b.name),
        radius,
        stiffness: CHAIN_DEFAULTS.stiffness.slice(0, n),
        damping: CHAIN_DEFAULTS.damping,
        gravity: CHAIN_DEFAULTS.gravity,
        maxAngle: CHAIN_DEFAULTS.maxAngle,
      });
      rest.push({ joints: [sp[0].head, ...sp.map((b) => b.tail)], radius });
    }),
  );
  // neighbours in one row hold together
  chains.forEach((c, i) => {
    const next = chains[i + 1];
    if (next && rowOf.get(next.name) === rowOf.get(c.name))
      c.links = [next.name];
  });
  return {
    version: 1,
    units: "metres",
    chains,
    colliders: fitColliders(f, rig, rest),
  };
}

/** One chain of hair bones as an engine reads it. */
export interface HairChain {
  name: string;
  /** Bone names from the root (child of `head`) to the tip. */
  joints: string[];
  /** Collision radius of each bone's tail joint, metres. */
  radius: number[];
  /** Pull toward the rest shape per 1/60 s, per bone (0 to 1). */
  stiffness: number[];
  /** Velocity lost per 1/60 s (0 to 1). */
  damping: number;
  /**
   * Push toward the head-relative down, metres per second (the spring-bone gravity power): the
   * pull is gravity times (down - head rotation x down), zero with the head upright.
   */
  gravity: number;
  /** Largest swing of a bone away from its rest direction off its parent, degrees (this bounds the bend added at a joint). */
  maxAngle: number;
  /** Chains held near this one (their joints stay within 0.7 to 1.3 of the rest distance). */
  links?: string[];
}

/** A collision shape on a body bone; offsets in the bone's rest frame (metres). */
export interface HairCollider {
  name: string;
  bone: string;
  shape: "sphere" | "capsule";
  offset: V3;
  /** The capsule's other end. */
  tail?: V3;
  radius: number;
}

/** The glb extras: `extras.hairPhysics`. */
export interface HairPhysics {
  version: 1;
  units: "metres";
  chains: HairChain[];
  colliders: HairCollider[];
}

/** Defaults per chain: stiffness root to tip, damping, gravity, cone. */
export const CHAIN_DEFAULTS = {
  stiffness: [0.9, 0.5, 0.3, 0.25, 0.2, 0.2],
  damping: 0.4,
  gravity: 1.5,
  maxAngle: 40,
};

/** Constraint passes per substep (length, cone, colliders, links). */
export const ITERATIONS = 6;

/** Hair bones per chain: one per 60 mm of free length, 2 to 6. */
export const chainBones = (free: number): number =>
  clamp(Math.round(free / 0.06), 2, 6);

/**
 * Adds hair chains to a skeleton: each is a polyline from the cap surface (its first point) down
 * the clump; `bones` bones at even arc length, parent `head`. Body bone indices stay.
 */
export function addHairChains(
  sk: Skeleton,
  chains: { name: string; points: V3[]; bones: number }[],
): { skeleton: Skeleton; added: BoneSpec[] } {
  const spec = skeletonStatement(sk);
  const added: BoneSpec[] = [];
  for (const c of chains) {
    const at = polyAt(c.points);
    for (let b = 0; b < c.bones; b++)
      added.push({
        name: `${c.name}_${b + 1}`,
        parent: b === 0 ? "head" : `${c.name}_${b}`,
        head: at(b / c.bones),
        tail: at((b + 1) / c.bones),
      });
  }
  return {
    skeleton: buildSkeleton({ ...spec, bones: [...spec.bones, ...added] })
      .skeleton,
    added,
  };
}

/** Point at share s of a polyline's arc length. */
export function polyAt(pts: V3[]): (s: number) => V3 {
  const lens = [0];
  for (let i = 1; i < pts.length; i++)
    lens.push(lens[i - 1] + dist(pts[i], pts[i - 1]));
  const L = lens[lens.length - 1] || 1;
  return (s: number) => {
    const x = clamp(s, 0, 1) * L;
    let i = 1;
    while (i < lens.length - 1 && lens[i] < x) i++;
    const t = (x - lens[i - 1]) / (lens[i] - lens[i - 1] || 1);
    return add(pts[i - 1], scl(sub(pts[i], pts[i - 1]), t));
  };
}

/** Distance from p to segment ab and the closest point. */
function segClosest(p: V3, a: V3, b: V3): { d: number; q: V3 } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab) || 1e-12;
  const s = clamp(dot(sub(p, a), ab) / l2, 0, 1);
  const q = add(a, scl(ab, s));
  return { d: dist(p, q), q };
}

const p90 = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))] ?? 0;
};

/**
 * Collision shapes fitted to a body: per shape, the radius is the 90th percentile distance of
 * its region's vertices (the vertices whose largest weight is on the stated bones) from its axis.
 * Then each is shrunk, if needed, so the rest chains clear it (`chains`: joint positions and
 * radii), so hair at rest is never pushed.
 */
export function fitColliders(
  f: FixedMesh,
  rig: { skeleton: Skeleton; weights: Weights },
  chains: { joints: V3[]; radius: number[] }[] = [],
): HairCollider[] {
  const sk = rig.skeleton;
  const P = f.positions;
  const nv = P.length / 3;
  const top = new Int16Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    let best = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const s = rig.weights.shares[v * INFLUENCES + k];
      if (s > best)
        ((best = s), (top[v] = rig.weights.joints[v * INFLUENCES + k]));
    }
  }
  const idx = (n: string) => {
    const i = sk.byName.get(n);
    if (i === undefined)
      throw new Error(
        `hair colliders: the skeleton has no bone ${n}; use baseRig`,
      );
    return i;
  };
  const verts = (bones: string[], keep: (p: V3) => boolean = () => true) => {
    const ids = new Set(bones.map(idx));
    const out: V3[] = [];
    for (let v = 0; v < nv; v++) {
      const p: V3 = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
      if (ids.has(top[v]) && keep(p)) out.push(p);
    }
    return out;
  };
  const fr = scalpFrame(f);
  const c = fr.centre as V3;
  const head = sk.bones[idx("head")];
  const neck = sk.bones[idx("neck")];
  const chest = sk.bones[idx("upper_chest")];
  const shapes: { name: string; bone: string; a: V3; b?: V3; vs: V3[] }[] = [
    {
      name: "cranium",
      bone: "head",
      a: c,
      vs: verts(["head"], (p) => p[1] > c[1]),
    },
    {
      name: "face",
      bone: "head",
      a: c,
      b: [0, fr.marks.chin[1] + 0.02, fr.marks.chin[2] - 0.045],
      vs: verts(["head"], (p) => p[1] <= c[1] && p[2] > neck.head[2]),
    },
    {
      name: "neck",
      bone: "neck",
      a: [neck.head[0], neck.head[1] - 0.03, neck.head[2]],
      b: [head.head[0], head.head[1] + 0.03, head.head[2]],
      vs: verts(["neck"]),
    },
    ...(["L", "R"] as const).map((s) => {
      const arm = sk.bones[idx(`upper_arm.${s}`)];
      return {
        name: `shoulder.${s}`,
        bone: "upper_chest",
        a: [neck.head[0], neck.head[1] - 0.03, neck.head[2] - 0.01] as V3,
        b: arm.head,
        vs: verts([`shoulder.${s}`]),
      };
    }),
    {
      name: "upper_back",
      bone: "upper_chest",
      a: chest.head,
      b: [chest.tail[0], chest.tail[1] - 0.05, chest.tail[2]],
      vs: verts(["upper_chest"], (p) => p[2] < chest.head[2]),
    },
  ];
  return shapes.map((s) => {
    const dOf = (p: V3) => (s.b ? segClosest(p, s.a, s.b).d : dist(p, s.a));
    let r = p90(s.vs.map(dOf));
    // the rest chains clear it: hair at rest is never pushed (the joint after the root)
    for (const ch of chains)
      for (let j = 1; j < ch.joints.length; j++) {
        const m = scl(add(ch.joints[j], ch.joints[j - 1]), 0.5);
        const rj = ch.radius[j - 1] ?? 0.005;
        r = Math.min(r, dOf(ch.joints[j]) - rj - 0.001, dOf(m) - rj - 0.001);
      }
    const bi = idx(s.bone);
    const inv = rInv(sk.bones[bi].rest);
    return {
      name: s.name,
      bone: s.bone,
      shape: s.b ? ("capsule" as const) : ("sphere" as const),
      offset: rApply(inv, s.a),
      ...(s.b ? { tail: rApply(inv, s.b) } : {}),
      radius: Math.max(0.01, r),
    };
  });
}

/** A body motion for the simulation: body bone angles (degrees) and a root move at time t. */
export interface SimMotion {
  name: string;
  seconds: number;
  at(t: number): {
    bones?: Record<string, { x?: number; y?: number; z?: number }>;
    root?: V3;
  };
}

const ramp = (t: number, t0: number, t1: number) => {
  const x = clamp((t - t0) / (t1 - t0), 0, 1);
  return x * x * (3 - 2 * x);
};

/** The stated motions every chained style is checked through. */
export const SIM_MOTIONS: SimMotion[] = [
  { name: "still", seconds: 3, at: () => ({}) },
  {
    // 60 degrees in 0.3 s, held; then to 60 the other way in 0.6 s, held
    name: "turn 60",
    seconds: 4,
    at: (t) => {
      const a = 60 * ramp(t, 0, 0.3) - 120 * ramp(t, 1.8, 2.4);
      return { bones: { neck: { y: a * 0.4 }, head: { y: a * 0.6 } } };
    },
  },
  {
    name: "nod 30",
    seconds: 3,
    at: (t) => {
      const a = 30 * (ramp(t, 0, 0.25) - ramp(t, 0.5, 0.75));
      return { bones: { head: { x: a } } };
    },
  },
  {
    name: "look down 40",
    seconds: 3,
    at: (t) => {
      const a = 40 * ramp(t, 0, 0.4);
      return { bones: { neck: { x: a * 0.5 }, head: { x: a * 0.5 } } };
    },
  },
  {
    // the whole body tips forward to lie face down
    name: "prone",
    seconds: 3,
    at: (t) => ({ bones: { hips: { x: 90 * ramp(t, 0, 1) } } }),
  },
  {
    // 3 cm up and down at 2.8 Hz for 8 s, then 2 s still
    name: "run bob",
    seconds: 10,
    at: (t) => ({
      root: [0, t < 8 ? 0.03 * Math.sin(2 * Math.PI * 2.8 * t) : 0, 0],
    }),
  },
];

export interface SimFacts {
  motion: string;
  /** Largest joint move from rest in world space while still, mm (still only). */
  still_mm: number;
  /** Largest bone length error, share of its length. */
  length_error: number;
  /** Joint samples (joints and bone middles, every frame) inside a collider by more than 0.2 mm. */
  inside: number;
  /**
   * Tip move relative to the head: peak (mm); when it stays within 5 mm of where it comes to rest
   * (seconds after the stated motion stops); overshoot share.
   */
  tip_peak_mm: number;
  settle_s: number;
  overshoot: number;
  /** Largest tip speed, m/s. */
  tip_speed: number;
  /** Largest change of the bend between neighbouring bones from its rest bend, degrees. */
  bend_deg: number;
  /** Mean tip move toward world down over the last 0.5 s, mm. */
  tip_down_mm: number;
  /** Largest tip offset from rest (relative to the head) over the last 0.25 s, mm. */
  end_mm: number;
}

export interface SimResult {
  /** One pose per frame (body angles as stated, hair bone angles from the simulation). */
  poses: Pose[];
  /** Per frame, per chain, joint world positions (root first). */
  joints: V3[][][];
  facts: SimFacts;
}

/** Bone angles setting the stated body angles on a rest pose (limits are not applied). */
function bodyPose(sk: Skeleton, m: SimMotion, t: number): Pose {
  const pose = restPose(sk);
  const s = m.at(t);
  for (const [n, a] of Object.entries(s.bones ?? {})) {
    const i = sk.byName.get(n);
    if (i === undefined)
      throw new Error(
        `hair simulation: motion ${m.name} names bone ${n}, not in the skeleton`,
      );
    pose.angles[i] = { x: a.x ?? 0, y: a.y ?? 0, z: a.z ?? 0 };
  }
  if (s.root) pose.root = s.root;
  return pose;
}

/** A collider in world space for a posed body. */
function posedCollider(sk: Skeleton, posed: Posed, c: HairCollider) {
  const w: Rigid = posed.world[sk.byName.get(c.bone)!];
  return {
    name: c.name,
    a: rApply(w, c.offset),
    b: c.tail ? rApply(w, c.tail) : undefined,
    r: c.radius,
  };
}

/**
 * Runs the chains through a motion. Per substep, for each joint after the root: inertia (its last
 * move less damping), a pull toward where the rest shape puts it from its parent (stiffness),
 * gravity relative to the head; then twice: bone length restored, the cone limit, out of every
 * collider, linked chains held. Bone rotations are the swings from rest (no twist).
 */
export function simulateHair(
  ph: HairPhysics,
  sk: Skeleton,
  m: SimMotion,
  opts: { fps?: number; substeps?: number } = {},
): SimResult {
  const fps = opts.fps ?? 60;
  const sub_ = opts.substeps ?? 2;
  const h = 1 / (fps * sub_);
  const head = sk.byName.get("head")!;
  const chains = ph.chains.map((c) => {
    const ids = c.joints.map((n) => {
      const i = sk.byName.get(n);
      if (i === undefined)
        throw new Error(
          `hair simulation: chain ${c.name} names bone ${n}, not in the skeleton`,
        );
      return i;
    });
    const bones = ids.map((i) => sk.bones[i]);
    // each bone's rest rotation relative to its parent's rest
    const rel = bones.map((b) =>
      qMul(qConj(sk.bones[b.parent].rest.q), b.rest.q),
    );
    const per = (x: number) => 1 - (1 - clamp(x, 0, 1)) ** (1 / sub_);
    return {
      c,
      ids,
      bones,
      rel,
      lens: bones.map((b) => b.length),
      stiff: bones.map((_, k) =>
        per(c.stiffness[k] ?? c.stiffness[c.stiffness.length - 1] ?? 0.3),
      ),
      damp: per(c.damping),
      rest: [bones[0].head, ...bones.map((b) => b.tail)] as V3[],
      restBend: [] as number[],
      x: [] as V3[],
      xp: [] as V3[],
      q: [] as Quat[],
    };
  });
  const byName = new Map(chains.map((c, i) => [c.c.name, i]));
  const links = chains.flatMap((ch, i) =>
    (ch.c.links ?? [])
      .map((n) => byName.get(n))
      .filter((j): j is number => j !== undefined && j > i)
      .map((j) => {
        const o = chains[j];
        const n = Math.min(ch.rest.length, o.rest.length);
        return {
          a: i,
          b: j,
          rest: Array.from({ length: n }, (_, k) =>
            dist(ch.rest[k], o.rest[k]),
          ),
        };
      }),
  );
  for (const ch of chains) {
    ch.restBend = ch.rest.map((p, k) =>
      k > 0 && k + 1 < ch.rest.length
        ? Math.acos(
            clamp(
              dot(norm(sub(p, ch.rest[k - 1])), norm(sub(ch.rest[k + 1], p))),
              -1,
              1,
            ),
          )
        : 0,
    );
    ch.x = ch.rest.map((p) => [...p] as V3);
    ch.xp = ch.rest.map((p) => [...p] as V3);
  }
  const down: V3 = [0, -1, 0];
  const Y: V3 = [0, 1, 0];
  const frames = Math.round(m.seconds * fps);
  const poses: Pose[] = [];
  const joints: V3[][][] = [];
  const headRestInv = rInv(sk.bones[head].rest);
  const restTips = chains.map((ch) =>
    rApply(headRestInv, ch.rest[ch.rest.length - 1]),
  );
  const facts: SimFacts = {
    motion: m.name,
    still_mm: 0,
    length_error: 0,
    inside: 0,
    tip_peak_mm: 0,
    settle_s: 0,
    overshoot: 0,
    tip_speed: 0,
    bend_deg: 0,
    tip_down_mm: 0,
    end_mm: 0,
  };
  // the time the stated motion stops changing (sampled)
  let lastMove = 0;
  {
    let prev = JSON.stringify(m.at(0));
    for (let k = 1; k <= frames; k++) {
      const s = JSON.stringify(m.at(k / fps));
      if (s !== prev) lastMove = k / fps;
      prev = s;
    }
  }
  const tipRel: V3[][] = chains.map(() => []);
  const tipWorld: V3[][] = chains.map(() => []);
  // rotations of each chain's bones from their joints; the frame rotation of the parent first
  const solveQ = (ch: (typeof chains)[number], posed: Posed) => {
    let Qp = posed.world[ch.bones[0].parent].q;
    const out: Quat[] = [];
    ch.bones.forEach((_, k) => {
      const Q0 = qMul(Qp, ch.rel[k]);
      const d0 = qRot(Q0, Y);
      const d1 = norm(sub(ch.x[k + 1], ch.x[k]));
      const Q = qMul(qFromTo(d0, d1), Q0);
      out.push(Q);
      Qp = Q;
    });
    return out;
  };
  let posed = forward(sk, bodyPose(sk, m, 0));
  for (let fr = 0; fr <= frames; fr++) {
    for (let s = 0; s < (fr === 0 ? 0 : sub_); s++) {
      const t = (fr - 1) / fps + (s + 1) * h;
      posed = forward(sk, bodyPose(sk, m, t));
      // the head's turn from its rest: gravity is felt only as the head leaves upright
      const Qh = qMul(posed.world[head].q, qConj(sk.bones[head].rest.q));
      const gdir = sub(down, qRot(Qh, down));
      const cols = ph.colliders.map((c) => posedCollider(sk, posed, c));
      for (const ch of chains) {
        // the root rides on the head
        const root = posed.world[ch.ids[0]].t;
        ch.xp[0] = ch.x[0];
        ch.x[0] = root;
        let Qp = posed.world[ch.bones[0].parent].q;
        for (let k = 0; k < ch.bones.length; k++) {
          const j = k + 1;
          const Q0 = qMul(Qp, ch.rel[k]);
          const target = add(ch.x[k], scl(qRot(Q0, Y), ch.lens[k]));
          const inertia = scl(sub(ch.x[j], ch.xp[j]), 1 - ch.damp);
          const g = scl(gdir, ch.c.gravity * h);
          const nx = add(
            add(add(ch.x[j], inertia), scl(sub(target, ch.x[j]), ch.stiff[k])),
            g,
          );
          ch.xp[j] = ch.x[j];
          ch.x[j] = nx;
          // the parent's rotation for the next bone, from where this joint went
          const d1 = norm(sub(ch.x[j], ch.x[k]));
          Qp = qMul(qFromTo(qRot(Q0, Y), d1), Q0);
        }
      }
      for (let it = 0; it < ITERATIONS; it++) {
        // linked chains: neighbouring joints within 0.7 to 1.3 of their rest distance
        for (const l of links) {
          const A = chains[l.a],
            B = chains[l.b];
          for (let k = 1; k < l.rest.length; k++) {
            const dd = dist(A.x[k], B.x[k]);
            const lo = 0.7 * l.rest[k],
              hi = 1.3 * l.rest[k];
            if (dd < 1e-9 || (dd >= lo && dd <= hi)) continue;
            const want = dd < lo ? lo : hi;
            const corr = scl(sub(B.x[k], A.x[k]), ((dd - want) / dd) * 0.5);
            A.x[k] = add(A.x[k], corr);
            B.x[k] = sub(B.x[k], corr);
          }
        }
        for (const ch of chains) {
          let Qp = posed.world[ch.bones[0].parent].q;
          for (let k = 0; k < ch.bones.length; k++) {
            const j = k + 1;
            const Q0 = qMul(Qp, ch.rel[k]);
            const d0 = qRot(Q0, Y);
            let d = norm(sub(ch.x[j], ch.x[k]));
            // the cone round the rest direction
            const cosMax = Math.cos((ch.c.maxAngle * Math.PI) / 180);
            const c0 = dot(d, d0);
            if (c0 < cosMax) {
              const side = norm(sub(d, scl(d0, c0)));
              const a = (ch.c.maxAngle * Math.PI) / 180;
              d =
                len(side) > 1e-9
                  ? add(scl(d0, Math.cos(a)), scl(side, Math.sin(a)))
                  : d0;
            }
            ch.x[j] = add(ch.x[k], scl(d, ch.lens[k]));
            // the bend this joint adds stays within the cone round the parent's direction too
            if (k > 0) {
              const dp = norm(sub(ch.x[k], ch.x[k - 1]));
              const dn = norm(sub(ch.x[j], ch.x[k]));
              const bend = Math.acos(clamp(dot(dp, dn), -1, 1));
              const lim = ch.restBend[k] + (ch.c.maxAngle * Math.PI) / 180;
              if (bend > lim) {
                const side = norm(sub(dn, scl(dp, dot(dn, dp))));
                if (len(side) > 1e-9)
                  ch.x[j] = add(
                    ch.x[k],
                    scl(
                      add(scl(dp, Math.cos(lim)), scl(side, Math.sin(lim))),
                      ch.lens[k],
                    ),
                  );
              }
            }
            // out of every collider: the joint and the bone's middle, then the length again; the
            // last pass pushes only across the bone (it swings round its parent joint), so the
            // length holds and the push stays
            const rj = ch.c.radius[k] ?? 0.005;
            const last = it === ITERATIONS - 1;
            for (let rep = 0; rep < (last ? 3 : 1); rep++) {
              for (const cl of cols) {
                const R = cl.r + rj;
                for (const w of [1, 0.5]) {
                  const p = add(ch.x[k], scl(sub(ch.x[j], ch.x[k]), w));
                  const near = cl.b ? segClosest(p, cl.a, cl.b).q : cl.a;
                  const off = sub(p, near);
                  const dd = len(off);
                  if (dd < R && dd > 1e-9) {
                    let push = scl(off, (R - dd) / dd / w);
                    if (last) {
                      const bd = norm(sub(ch.x[j], ch.x[k]));
                      push = sub(push, scl(bd, dot(push, bd)));
                    }
                    ch.x[j] = add(ch.x[j], push);
                  }
                }
              }
              ch.x[j] = add(
                ch.x[k],
                scl(norm(sub(ch.x[j], ch.x[k])), ch.lens[k]),
              );
            }
            const d2 = norm(sub(ch.x[j], ch.x[k]));
            Qp = qMul(qFromTo(d0, d2), Q0);
          }
        }
      }
    }
    if (fr === 0) posed = forward(sk, bodyPose(sk, m, 0));
    // the frame: hair bone angles from the joints
    const pose = bodyPose(sk, m, fr / fps);
    const frameJ: V3[][] = [];
    const cols = ph.colliders.map((c) => posedCollider(sk, posed, c));
    chains.forEach((ch, ci) => {
      const Qs = solveQ(ch, posed);
      let Qp = posed.world[ch.bones[0].parent].q;
      ch.bones.forEach((b, k) => {
        const Q0 = qMul(Qp, ch.rel[k]);
        pose.angles[b.index] = anglesOfQ(qMul(qConj(Q0), Qs[k]));
        Qp = Qs[k];
        const L = dist(ch.x[k], ch.x[k + 1]);
        facts.length_error = Math.max(
          facts.length_error,
          Math.abs(L - ch.lens[k]) / ch.lens[k],
        );
        if (k > 0) {
          const ang = (a: V3, b2: V3, c3: V3) =>
            (Math.acos(clamp(dot(norm(sub(b2, a)), norm(sub(c3, b2))), -1, 1)) *
              180) /
            Math.PI;
          facts.bend_deg = Math.max(
            facts.bend_deg,
            Math.abs(
              ang(ch.x[k - 1], ch.x[k], ch.x[k + 1]) -
                ang(ch.rest[k - 1], ch.rest[k], ch.rest[k + 1]),
            ),
          );
        }
        const rj = ch.c.radius[k] ?? 0.005;
        for (const w of [1, 0.5]) {
          const p = add(ch.x[k], scl(sub(ch.x[k + 1], ch.x[k]), w));
          for (const cl of cols) {
            const dd = cl.b ? segClosest(p, cl.a, cl.b).d : dist(p, cl.a);
            if (dd < cl.r + rj - 0.0002) facts.inside++;
          }
        }
      });
      frameJ.push(ch.x.map((p) => [...p] as V3));
      if (m.name === "still")
        ch.x.forEach((p, k) => {
          facts.still_mm = Math.max(facts.still_mm, dist(p, ch.rest[k]) * 1000);
        });
      const tip = ch.x[ch.x.length - 1];
      tipRel[ci].push(sub(rApply(rInv(posed.world[head]), tip), restTips[ci]));
      tipWorld[ci].push(tip);
    });
    poses.push(pose);
    joints.push(frameJ);
  }
  // tip facts: the longest chain's tip
  let ci = 0;
  chains.forEach((ch, i) => {
    const l = ch.lens.reduce((s, x) => s + x, 0);
    if (l > chains[ci].lens.reduce((s, x) => s + x, 0)) ci = i;
  });
  chains.forEach((_, i) => {
    for (let k = 1; k < tipWorld[i].length; k++)
      facts.tip_speed = Math.max(
        facts.tip_speed,
        dist(tipWorld[i][k], tipWorld[i][k - 1]) * fps,
      );
  });
  const rel = tipRel[ci];
  const mag = rel.map((v) => len(v) * 1000);
  let pk = 0;
  mag.forEach((x, k) => {
    if (x > mag[pk]) pk = k;
  });
  facts.tip_peak_mm = round1(mag[pk]);
  // settled: within 5 mm of where the tip comes to rest (a collider may hold it off the rest shape)
  const start = Math.round(lastMove * fps);
  const endAt = rel[rel.length - 1];
  let settled = rel.length - 1;
  while (settled > start && dist(rel[settled - 1], endAt) * 1000 <= 5)
    settled--;
  facts.settle_s = round2(Math.max(0, (settled - start) / fps));
  // overshoot: the largest move against the peak's direction after the peak
  const pd = mag[pk] > 1e-6 ? norm(rel[pk]) : ([0, 0, 0] as V3);
  let back = 0;
  for (let k = pk; k < rel.length; k++)
    back = Math.max(back, -dot(rel[k], pd) * 1000);
  facts.overshoot = mag[pk] > 1e-6 ? round2(back / mag[pk]) : 0;
  const lastN = Math.max(1, Math.round(0.5 * fps));
  const w0 = tipWorld[ci][0];
  let dn = 0;
  for (let k = tipWorld[ci].length - lastN; k < tipWorld[ci].length; k++)
    dn += (w0[1] - tipWorld[ci][k][1]) * 1000;
  // toward world down, compared with a stiff tip carried by the head (the rest tip posed)
  const lastPosedTip = rApply(posed.world[head], restTips[ci]);
  facts.tip_down_mm = round1(
    lastPosedTip[1] * 1000 - tipWorld[ci][tipWorld[ci].length - 1][1] * 1000,
  );
  void dn;
  const endN = Math.max(1, Math.round(0.25 * fps));
  for (let k = mag.length - endN; k < mag.length; k++)
    facts.end_mm = Math.max(facts.end_mm, round1(mag[k]));
  facts.still_mm = round2(facts.still_mm);
  facts.length_error = Math.round(facts.length_error * 1e5) / 1e5;
  facts.tip_speed = round2(facts.tip_speed);
  facts.bend_deg = round1(facts.bend_deg);
  return { poses, joints, facts };
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;

/** One line per motion for a reply. */
export function simLine(f: SimFacts): string {
  return `${f.motion}: tip peak ${f.tip_peak_mm} mm, back within 5 mm ${f.settle_s} s after the motion, overshoot ${Math.round(f.overshoot * 100)} %, tip down ${f.tip_down_mm} mm, length error ${Math.round(f.length_error * 1e4) / 100} %, ${f.inside} sample(s) in a collider, bend ${f.bend_deg} deg, tip speed ${f.tip_speed} m/s${f.motion === "still" ? `, still moved ${f.still_mm} mm` : ""}.`;
}
