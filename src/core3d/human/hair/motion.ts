// Hair in motion: the hair skinned with the body through head turns, tilts, looking down and up,
// and the expression morphs, measured (hair inside the body in cm3, self-crossings) and kept
// clean by a stated collision corrective: after skinning, hair that comes nearer the body than
// `clearance` is pushed out along the body's outward direction, and the push is spread to the
// neighbouring vertices so the clump bends instead of dimpling. Hanging clumps carry their own
// bone chains (`bones` on a clump, hairRig), so a tail or long hair follows the head and rests on
// the back; the corrective then slides it over the shoulder.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import { posed as posedMorphs, morphTargets } from "../../soft/fixed/index.ts";
import type { MeshLib } from "../../backends/mesh.ts";
import { loadMesh } from "../../backends/mesh.ts";
import type { Skeleton } from "../../rig/skeleton.ts";
import type { Weights } from "../../rig/weights.ts";
import { solvePose, forward, skinPositions } from "../../rig/pose.ts";
import { crossings, resolveContacts } from "../../rig/measure.ts";
import type { Hair } from "./build.ts";
import { hairRig, hairMorphs } from "./bind.ts";
import { landmarkAt } from "../../soft/fixed/index.ts";
import { type V3, pt, sub, cross, norm, dot, scl, closestTri } from "./vec.ts";

/** Closest point on the posed body's upper part (head to chest): signed distance, outward. */
export function bodyClosest(f: FixedMesh, P: Float64Array) {
  const lowY = (landmarkAt(f, "left_shoulder") as V3)[1] - 0.45;
  const T = f.triangles;
  const tris: [V3, V3, V3][] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const a = pt(P, T[t * 3]),
      b = pt(P, T[t * 3 + 1]),
      c = pt(P, T[t * 3 + 2]);
    if (Math.max(a[1], b[1], c[1]) > lowY) tris.push([a, b, c]);
  }
  const nrm = tris.map(([a, b, c]) => norm(cross(sub(b, a), sub(c, a))));
  return (p: V3) => {
    let bd = Infinity,
      bq: V3 = p,
      bi = 0;
    const ds = new Float64Array(tris.length);
    for (let i = 0; i < tris.length; i++) {
      const q = closestTri(p, tris[i][0], tris[i][1], tris[i][2]);
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      ds[i] = d;
      if (d < bd) ((bd = d), (bq = q), (bi = i));
    }
    // the side: the normals of every face that shares the closest point (an edge or a corner)
    let n: V3 = [0, 0, 0];
    for (let i = 0; i < tris.length; i++)
      if (ds[i] <= bd + 1e-10)
        n = [n[0] + nrm[i][0], n[1] + nrm[i][1], n[2] + nrm[i][2]];
    n = norm(n);
    void bi;
    let d = Math.sqrt(bd);
    let out = d > 1e-9 ? scl(sub(p, bq), 1 / d) : n;
    if (dot(sub(p, bq), n) < 0) {
      d = -d;
      out = scl(out, -1);
    }
    return { at: bq, d, out };
  };
}

/** A motion: bone rotations (degrees) and morph weights. */
export interface HairMotion {
  name: string;
  bones?: Record<string, { x?: number; y?: number; z?: number }>;
  morphs?: Record<string, number>;
}

/** The stated motions every style is checked through. */
export const HAIR_MOTIONS: HairMotion[] = [
  { name: "turn 60", bones: { neck: { y: 25 }, head: { y: 35 } } },
  { name: "turn 60 right", bones: { neck: { y: -25 }, head: { y: -35 } } },
  { name: "tilt", bones: { neck: { z: 15 }, head: { z: 20 } } },
  { name: "look down", bones: { neck: { x: 25 }, head: { x: 20 } } },
  { name: "look up", bones: { neck: { x: -20 }, head: { x: -20 } } },
  { name: "jaw open", morphs: { jaw_open: 1 } },
  { name: "smile", morphs: { smile: 1 } },
  { name: "brow up", morphs: { brow_up: 1 } },
  { name: "frown", morphs: { frown: 1 } },
];

/** The collision corrective: clearance (metres), push passes, spread rings. */
export const SETTLE = { clearance: 0.0015, passes: 4, spread: 2 };

/**
 * The collision corrective on posed hair: vertices nearer the posed body than `clearance` move
 * out along its outward direction; each pass spreads the moves over `spread` rings of
 * neighbours (a share of their mean), so a clump bends over a shoulder. Returns the positions and
 * the largest move in metres.
 */
export function settleHair(
  hairP: ArrayLike<number>,
  triangles: ArrayLike<number>,
  f: FixedMesh,
  bodyP: Float64Array,
  opts: Partial<typeof SETTLE> & { rest?: Float64Array } = {},
): { positions: Float64Array; moved: number; pushed: number } {
  const o = { ...SETTLE, ...opts };
  // hair resting on the skin at rest (the scalp side) keeps its contact: its own target is the
  // rest distance, so only hair that came nearer than at rest is pushed
  const restD = opts.rest
    ? (() => {
        const c0 = bodyClosest(f, f.positions);
        return Float64Array.from(
          { length: hairP.length / 3 },
          (_, v) => c0(pt(opts.rest!, v)).d,
        );
      })()
    : null;
  const fr = { closest: bodyClosest(f, bodyP) };
  const nv = hairP.length / 3;
  const P = Float64Array.from(hairP);
  const nb: Set<number>[] = Array.from({ length: nv }, () => new Set());
  for (let t = 0; t < triangles.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k],
        b = triangles[t + ((k + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  const total = new Float64Array(nv * 3);
  let pushed = 0;
  for (let pass = 0; pass < o.passes; pass++) {
    const d = new Float64Array(nv * 3);
    const hit = new Uint8Array(nv);
    let any = 0;
    for (let v = 0; v < nv; v++) {
      const c = fr.closest(pt(P, v));
      const want = restD
        ? Math.min(o.clearance, restD[v] - 0.0003)
        : o.clearance;
      if (c.d < want - 0.0001) {
        const need = want - c.d;
        for (let k = 0; k < 3; k++) d[v * 3 + k] = c.out[k] * need;
        hit[v] = 1;
        any++;
      }
    }
    if (!any) break;
    pushed = Math.max(pushed, any);
    // spread the push to the neighbours (their share falls off ring by ring)
    let cur = d;
    for (let r = 0; r < o.spread; r++) {
      const nx = Float64Array.from(cur);
      for (let v = 0; v < nv; v++) {
        if (hit[v]) continue;
        let s0 = 0,
          s1 = 0,
          s2 = 0,
          n = 0;
        for (const w of nb[v]) {
          s0 += cur[w * 3];
          s1 += cur[w * 3 + 1];
          s2 += cur[w * 3 + 2];
          n++;
        }
        if (n) {
          nx[v * 3] = (s0 / n) * 0.6;
          nx[v * 3 + 1] = (s1 / n) * 0.6;
          nx[v * 3 + 2] = (s2 / n) * 0.6;
        }
      }
      cur = nx;
    }
    for (let i = 0; i < P.length; i++) {
      P[i] += cur[i];
      total[i] += cur[i];
    }
  }
  let moved = 0;
  for (let v = 0; v < nv; v++)
    moved = Math.max(
      moved,
      Math.hypot(total[v * 3], total[v * 3 + 1], total[v * 3 + 2]),
    );
  return { positions: P, moved, pushed };
}

export interface MotionRow {
  motion: string;
  /** Hair inside the body, cm3, after the corrective (before it in `raw_cm3`). */
  overlap_cm3: number;
  raw_cm3: number;
  /** Body triangle pairs that cross in this motion (a fold; the overlap there is not exact). */
  body_crossings: number;
  /** Hair triangle pairs that cross before the corrective. */
  raw_crossings: number;
  /** Hair triangle pairs that cross after the corrective. */
  crossings: number;
  /** Largest corrective move, mm. */
  moved_mm: number;
}

/**
 * Poses the body and the hairs through `motions` (default HAIR_MOTIONS) and measures each: the
 * hair's overlap with the body before and after the collision corrective, and its
 * self-crossings. `f` is the body with its morphs (withHumanMorphs), `rig` its skeleton and
 * weights (baseRig). Returns a row per hair and motion, the posed positions, and a reply.
 */
export async function hairMotionCheck(
  hairs: Hair[],
  f: FixedMesh,
  rig: { skeleton: Skeleton; weights: Weights },
  opts: { lib?: MeshLib; motions?: HairMotion[]; settle?: boolean } = {},
): Promise<{
  rows: (MotionRow & { hair: string })[];
  posed: { motion: string; body: Float64Array; hairs: Float64Array[] }[];
  reply: string;
}> {
  const lib = opts.lib ?? (await loadMesh());
  // every solid made below is freed when this call returns
  using _scope = lib.scope();
  const motions = opts.motions ?? HAIR_MOTIONS;
  const hr = hairRig(hairs, rig.skeleton, {
    triangles: f.triangles,
    weights: rig.weights,
  });
  const bodyMorphs = morphTargets(f);
  const hm = hairs.map((h) => hairMorphs(h, f, bodyMorphs));
  const rows: (MotionRow & { hair: string })[] = [];
  const corrected: string[] = [];
  // every hair's vertices skinned (one array per hair) for a pose
  const skinAll = (fw: ReturnType<typeof forward>) => {
    let base = 0;
    return hairs.map((h) => {
      const nv = h.positions.length / 3;
      const w = {
        joints: hr.weights.joints.subarray(base * 4, (base + nv) * 4),
        shares: hr.weights.shares.subarray(base * 4, (base + nv) * 4),
      };
      base += nv;
      return skinPositions(
        { positions: h.positions, triangles: h.triangles } as never,
        hr.skeleton,
        w,
        fw,
      ).positions;
    });
  };
  // per hair, the vertices with a share on a hair bone
  const chainVertices = (_n: number) => {
    const first = rig.skeleton.bones.length;
    let base = 0;
    return hairs.map((h) => {
      const nv = h.positions.length / 3;
      const ids: number[] = [];
      for (let v = 0; v < nv; v++)
        for (let k = 0; k < 4; k++)
          if (
            hr.weights.joints[(base + v) * 4 + k] >= first &&
            hr.weights.shares[(base + v) * 4 + k] > 0.05
          ) {
            ids.push(v);
            break;
          }
      base += nv;
      return ids;
    });
  };
  const countInside = (
    all: Float64Array[],
    ids: number[][],
    near: ReturnType<typeof bodyClosest>,
  ) => {
    let n = 0;
    all.forEach((P, i) => {
      for (const v of ids[i]) if (near(pt(P, v)).d < -0.001) n++;
    });
    return n;
  };
  const out: { motion: string; body: Float64Array; hairs: Float64Array[] }[] =
    [];
  for (const m of motions) {
    let B: Float64Array;
    let Hs: Float64Array[];
    if (m.bones) {
      const bones = { ...m.bones };
      let pose = solvePose(hr.skeleton, { name: m.name, bones });
      let fw = forward(hr.skeleton, pose.pose);
      B = skinPositions(
        { positions: f.positions, triangles: f.triangles } as never,
        hr.skeleton,
        rig.weights,
        fw,
      ).positions;
      // the chain corrective: each chain's first bone turns (x, z, in 10 degree steps up to 40)
      // to the angle that leaves the fewest chain vertices inside the posed body
      const roots = hr.bones
        .filter((b) => b.parent === "head")
        .map((b) => b.name);
      if (roots.length && opts.settle !== false) {
        const near = bodyClosest(f, B);
        const all = skinAll(fw);
        const onChain = chainVertices(roots.length);
        for (const name of roots) {
          let best = { x: 0, z: 0, n: countInside(all, onChain, near) };
          for (const x of [-40, -30, -20, -10, 0, 10, 20, 30, 40])
            for (const z of [-30, -15, 0, 15, 30]) {
              if (!x && !z) continue;
              const p2 = solvePose(hr.skeleton, {
                name: m.name,
                bones: { ...bones, [name]: { x, z } },
              });
              const n = countInside(
                skinAll(forward(hr.skeleton, p2.pose)),
                onChain,
                near,
              );
              if (n < best.n) best = { x, z, n };
            }
          if (best.x || best.z) bones[name] = { x: best.x, z: best.z };
        }
        pose = solvePose(hr.skeleton, { name: m.name, bones });
        fw = forward(hr.skeleton, pose.pose);
        corrected.push(
          Object.keys(bones)
            .filter((k) => roots.includes(k))
            .map((k) => `${k} x ${bones[k].x ?? 0} z ${bones[k].z ?? 0}`)
            .join(", "),
        );
      }
      let base = 0;
      Hs = hairs.map((h) => {
        const nv = h.positions.length / 3;
        const w = {
          joints: hr.weights.joints.subarray(base * 4, (base + nv) * 4),
          shares: hr.weights.shares.subarray(base * 4, (base + nv) * 4),
        };
        base += nv;
        return skinPositions(
          { positions: h.positions, triangles: h.triangles } as never,
          hr.skeleton,
          w,
          fw,
        ).positions;
      });
    } else {
      B = posedMorphs(f, m.morphs ?? {});
      Hs = hairs.map((h, i) => {
        const P = Float64Array.from(h.positions);
        for (const [name, w] of Object.entries(m.morphs ?? {})) {
          const off = hm[i].find((x) => x.name === name);
          if (!off)
            throw new Error(
              `hair motion: the body has no morph ${name}; load the base with withHumanMorphs`,
            );
          for (let k = 0; k < P.length; k++) P[k] += off.offsets[k] * w;
        }
        return P;
      });
    }
    const body = lib.solid(
      B,
      f.triangles,
      new Uint32Array(f.triangles.length / 3),
    );
    const inside = (P: Float64Array, T: Uint32Array) => {
      try {
        const s = lib.solid(P, T, new Uint32Array(T.length / 3));
        return lib.volume(lib.boolean(s, body, "intersection")) * 1e6;
      } catch {
        return NaN;
      }
    };
    const settled: Float64Array[] = [];
    // the body's own folds (its skin crossing itself) make the overlap there unreliable
    const bodyX = crossings(B, f.triangles).count;
    hairs.forEach((h, i) => {
      const raw = inside(Hs[i], h.triangles);
      const s =
        opts.settle === false
          ? { positions: Hs[i], moved: 0, pushed: 0 }
          : settleHair(Hs[i], h.triangles, f, B, { rest: h.positions });
      const after = inside(s.positions, h.triangles);
      // crossings the skinning left: pushed apart (the rig's contact resolver)
      let fin = s.positions;
      if (opts.settle !== false && crossings(fin, h.triangles).count)
        fin = resolveContacts(fin, h.triangles, { gap: 0.0005, iterations: 20 })
          .positions as Float64Array;
      s.positions = fin;
      settled.push(s.positions);
      rows.push({
        hair: h.name,
        motion: m.name,
        raw_cm3: Math.round(raw * 100) / 100,
        raw_crossings: crossings(Hs[i], h.triangles).count,
        body_crossings: bodyX,
        overlap_cm3: Math.round(after * 100) / 100,
        crossings: crossings(s.positions, h.triangles).count,
        moved_mm: Math.round(s.moved * 10000) / 10,
      });
    });
    out.push({ motion: m.name, body: B, hairs: settled });
  }
  const worst = rows.reduce(
    (a, r) => (r.overlap_cm3 > a.overlap_cm3 ? r : a),
    rows[0],
  );
  const crossed = rows.filter((r) => r.crossings > 0);
  const reply = [
    `hair motion: ${hairs.map((h) => h.name).join(", ")} through ${motions.length} motions; worst overlap ${worst.overlap_cm3} cm3 (${worst.hair}, ${worst.motion}; ${worst.raw_cm3} cm3 before the corrective, moved ${worst.moved_mm} mm); ${crossed.length ? `self-crossings in ${crossed.map((r) => `${r.hair} ${r.motion} (${r.crossings})`).join(", ")}` : "no self-crossings"}.`,
    `collision corrective: each hair chain's first bone turns to the angle (x, z, 10 degree steps) with the fewest chain vertices inside the body${corrected.some(Boolean) ? ` (${corrected.filter(Boolean).join("; ")})` : ""}; then hair nearer the body than ${SETTLE.clearance * 1000} mm moves out along the body's outward direction, spread over ${SETTLE.spread} rings of neighbours, ${SETTLE.passes} passes.`,
  ].join("\n");
  return { rows, posed: out, reply };
}
