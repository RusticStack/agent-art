// Chained hair through the simulated motions (sim.ts): the hair and the body posed frame by frame
// from the simulation's bone angles, and measured the way a game shows them. Per motion: the
// hair inside the body (cm3, and the deepest vertex), self-crossings inside a piece, skin seen
// through the back of the hair on a 9 by 11 ray grid, how much a ring's section changes, and the
// simulation's own facts (bend, tip swing and settling, collider contacts).
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import type { MeshLib } from "../../backends/mesh.ts";
import { loadMesh } from "../../backends/mesh.ts";
import type { Skeleton } from "../../rig/skeleton.ts";
import type { Weights } from "../../rig/weights.ts";
import { forward, skinPositions } from "../../rig/pose.ts";
import { rApply } from "../../rig/math.ts";
import { crossings } from "../../rig/measure.ts";
import type { Hair } from "./build.ts";
import { hairRig } from "./bind.ts";
import {
  type HairPhysics,
  type SimFacts,
  type SimMotion,
  SIM_MOTIONS,
  hairPhysics,
  simulateHair,
} from "./sim.ts";
import {
  type V3,
  pt,
  sub,
  cross,
  norm,
  dot,
  closestTri,
  rayTri,
} from "./vec.ts";

export interface SwingRow {
  hair: string;
  motion: string;
  /** Largest hair volume inside the body in a sampled frame (all pieces), cm3. */
  inside_cm3: number;
  /** Deepest hair vertex inside the body, mm. */
  deepest_mm: number;
  /** Most triangle pairs crossing inside one piece in a frame. */
  crossings: number;
  /** Most rays of the 9 by 11 grid behind the head that reach the skin without hair, in a frame. */
  cover_miss: number;
  /** Largest change of a ring's section area, share. */
  ring_change: number;
  /** Where the deepest vertex was: piece, loft ring, the body bone it entered, the time. */
  where: string;
  sim: SimFacts;
}

/** Connected pieces of a mesh (triangle lists). */
function pieces(T: ArrayLike<number>, nv: number): number[][] {
  const parent = Int32Array.from({ length: nv }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let t = 0; t < T.length; t += 3) {
    const a = find(T[t]);
    parent[find(T[t + 1])] = a;
    parent[find(T[t + 2])] = a;
  }
  const by = new Map<number, number[]>();
  for (let t = 0; t < T.length / 3; t++) {
    const r = find(T[t * 3]);
    if (!by.has(r)) by.set(r, []);
    by.get(r)!.push(t);
  }
  return [...by.values()];
}

/**
 * Runs bound hairs through the simulated motions. `rig` is the body's skeleton and weights
 * (baseRig). Every `every`-th frame is measured (default 6: ten a second).
 */
export async function hairSwingCheck(
  hairs: Hair[],
  f: FixedMesh,
  rig: { skeleton: Skeleton; weights: Weights },
  opts: { lib?: MeshLib; motions?: SimMotion[]; every?: number } = {},
): Promise<{ rows: SwingRow[]; physics: HairPhysics; reply: string }> {
  const lib = opts.lib ?? (await loadMesh());
  const every = opts.every ?? 6;
  const hr = hairRig(hairs, rig.skeleton, {
    triangles: f.triangles,
    weights: rig.weights,
  });
  const ph = hairPhysics(hairs, hr, f, rig);
  const sk = hr.skeleton;
  // the body near the hair (the rest pose above the chest), kept by index for every pose
  const lowY =
    (f.positions as Float64Array).reduce(
      (m, _, i) => (i % 3 === 1 ? Math.max(m, f.positions[i]) : m),
      -Infinity,
    ) - 0.45;
  const near: number[] = [];
  for (let t = 0; t < f.triangles.length / 3; t++) {
    let y = -Infinity;
    for (let k = 0; k < 3; k++)
      y = Math.max(y, f.positions[f.triangles[t * 3 + k] * 3 + 1]);
    if (y > lowY) near.push(t);
  }
  const rows: SwingRow[] = [];
  let base = 0;
  const per = hairs.map((h) => {
    const nv = h.positions.length / 3;
    const w = {
      joints: hr.weights.joints.subarray(base * 4, (base + nv) * 4),
      shares: hr.weights.shares.subarray(base * 4, (base + nv) * 4),
    };
    base += nv;
    const parts = pieces(h.triangles, nv);
    // loft rings: six consecutive loft vertices
    // loft rings: the lofts are appended after the cap, six vertices a ring
    const rings: number[] = [];
    if (h.loftX) {
      let v0 = 0;
      while (v0 < nv && Number.isNaN(h.loftX[v0])) v0++;
      for (let v = v0; v + 5 < nv; v += 6) rings.push(v);
    }
    return { w, parts, rings };
  });
  const ringArea = (P: ArrayLike<number>, v0: number) => {
    let s: V3 = [0, 0, 0];
    const c = pt(P, v0);
    for (let k = 1; k + 1 < 6; k++) {
      const x = cross(sub(pt(P, v0 + k), c), sub(pt(P, v0 + k + 1), c));
      s = [s[0] + x[0], s[1] + x[1], s[2] + x[2]];
    }
    return Math.hypot(s[0], s[1], s[2]) / 2;
  };
  const head = sk.byName.get("head")!;
  for (const m of opts.motions ?? SIM_MOTIONS) {
    const sim = simulateHair(ph, sk, m);
    const acc = hairs.map((h) => ({
      hair: h.name,
      motion: m.name,
      inside_cm3: 0,
      deepest_mm: 0,
      crossings: 0,
      cover_miss: 0,
      ring_change: 0,
      where: "",
      sim: sim.facts,
    }));
    for (let k = 0; k < sim.poses.length; k += every) {
      const posed = forward(sk, sim.poses[k]);
      const B = skinPositions(
        { positions: f.positions, triangles: f.triangles } as never,
        sk,
        rig.weights,
        posed,
      ).positions;
      const body = lib.solid(
        B,
        f.triangles,
        new Uint32Array(f.triangles.length / 3),
      );
      const tris = near.map(
        (t) =>
          [0, 1, 2].map((i) => pt(B, f.triangles[t * 3 + i])) as [V3, V3, V3],
      );
      const nrm = tris.map(([a, b, c]) => norm(cross(sub(b, a), sub(c, a))));
      const ds = new Float64Array(tris.length);
      const depth = (p: V3) => {
        let bd = Infinity,
          bq: V3 = p;
        for (let i = 0; i < tris.length; i++) {
          const q = closestTri(p, tris[i][0], tris[i][1], tris[i][2]);
          const d =
            (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          ds[i] = d;
          if (d < bd) ((bd = d), (bq = q));
        }
        // the side from every face sharing the closest point (an edge or a corner)
        let n: V3 = [0, 0, 0];
        for (let i = 0; i < tris.length; i++)
          if (ds[i] <= bd + 1e-10)
            n = [n[0] + nrm[i][0], n[1] + nrm[i][1], n[2] + nrm[i][2]];
        if (dot(sub(p, bq), n) >= 0) return 0;
        let bi = 0;
        for (let i = 0; i < tris.length; i++) if (ds[i] <= bd) bi = i;
        lastTri = near[bi];
        return Math.sqrt(bd);
      };
      let lastTri = 0;
      const boneAt = (t: number) => {
        const v = f.triangles[t * 3];
        let best = 0,
          j = 0;
        for (let q = 0; q < 4; q++)
          if (rig.weights.shares[v * 4 + q] > best)
            ((best = rig.weights.shares[v * 4 + q]),
              (j = rig.weights.joints[v * 4 + q]));
        return sk.bones[j].name;
      };
      const frameInside = hairs.map(() => 0);
      hairs.forEach((h, i) => {
        const a = acc[i];
        const H = skinPositions(
          { positions: h.positions, triangles: h.triangles } as never,
          sk,
          per[i].w,
          posed,
        ).positions;
        per[i].parts.forEach((list, pi) => {
          const vs = new Set<number>();
          for (const t of list)
            for (let c = 0; c < 3; c++) vs.add(h.triangles[t * 3 + c]);
          const map = new Map<number, number>();
          const P: number[] = [];
          for (const v of vs) {
            map.set(v, P.length / 3);
            P.push(H[v * 3], H[v * 3 + 1], H[v * 3 + 2]);
          }
          const T = new Uint32Array(list.length * 3);
          list.forEach((t, j) => {
            for (let c = 0; c < 3; c++)
              T[j * 3 + c] = map.get(h.triangles[t * 3 + c])!;
          });
          const PP = Float64Array.from(P);
          a.crossings = Math.max(a.crossings, crossings(PP, T).count);
          let deep = 0,
            dv = -1,
            dt = 0;
          for (let v = 0; v < PP.length / 3; v++) {
            const d = depth(pt(PP, v));
            if (d > deep) ((deep = d), (dv = v), (dt = lastTri));
          }
          const mm = Math.round(deep * 10000) / 10;
          if (mm > a.deepest_mm) {
            a.deepest_mm = mm;
            const ov = [...vs][dv];
            const x = h.loftX?.[ov];
            a.where = `piece ${pi}${x === undefined || Number.isNaN(x) ? " (cap)" : ` ring ${x}`} in ${boneAt(dt)} at ${Math.round((k / 60) * 100) / 100} s`;
          }
          if (deep > 0) {
            try {
              const s = lib.solid(PP, T, new Uint32Array(T.length / 3));
              frameInside[i] +=
                lib.volume(lib.boolean(s, body, "intersection")) * 1e6;
            } catch {
              frameInside[i] += 99;
            }
          }
        });
        // all the pieces of the hair inside the body in this frame
        a.inside_cm3 = Math.max(
          a.inside_cm3,
          Math.round(frameInside[i] * 100) / 100,
        );
        // cover: rays from behind the head toward it, over the back of the head and the nape
        const hw = posed.world[head];
        let miss = 0;
        for (let yi = 0; yi < 11; yi++)
          for (let xi = 0; xi < 9; xi++) {
            const lx = -0.06 + (0.12 * xi) / 8;
            const ly = -0.02 + (0.16 * yi) / 10;
            const o = rApply(hw, [lx, ly, -0.3]);
            const tgt = rApply(hw, [lx, ly, 0]);
            const d = norm(sub(tgt, o));
            let hairT = Infinity;
            for (let t = 0; t < h.triangles.length; t += 3) {
              const s = rayTri(
                o,
                d,
                pt(H, h.triangles[t]),
                pt(H, h.triangles[t + 1]),
                pt(H, h.triangles[t + 2]),
              );
              if (s > 0 && s < hairT) hairT = s;
            }
            let bodyT = Infinity;
            for (const [p0, p1, p2] of tris) {
              const s = rayTri(o, d, p0, p1, p2);
              if (s > 0 && s < bodyT) bodyT = s;
            }
            if (bodyT < Infinity && !(hairT < bodyT)) miss++;
          }
        a.cover_miss = Math.max(a.cover_miss, miss);
        for (const v0 of per[i].rings) {
          const r0 = ringArea(h.positions, v0);
          if (r0 < 1e-7) continue;
          a.ring_change = Math.max(
            a.ring_change,
            Math.round(Math.abs(ringArea(H, v0) / r0 - 1) * 1000) / 1000,
          );
        }
      });
    }
    rows.push(...acc);
  }
  const worst = (
    k: "inside_cm3" | "deepest_mm" | "crossings" | "cover_miss" | "ring_change",
  ) => rows.reduce((a, r) => (r[k] > a[k] ? r : a), rows[0]);
  const wi = worst("inside_cm3"),
    wc = worst("cover_miss"),
    wr = worst("ring_change"),
    wx = worst("crossings");
  const reply = [
    `hair swing: ${hairs.map((h) => h.name).join(", ")} on ${ph.chains.length} chain(s) through ${(opts.motions ?? SIM_MOTIONS).length} simulated motions (every ${every}th frame measured): worst inside ${wi.inside_cm3} cm3 (${wi.motion}), deepest ${worst("deepest_mm").deepest_mm} mm (${worst("deepest_mm").where}); self-crossings in a piece ${wx.crossings} (${wx.motion}); skin through the back ${wc.cover_miss} of 99 rays (${wc.motion}); ring section change ${Math.round(wr.ring_change * 100)} % (${wr.motion}).`,
  ].join("\n");
  return { rows, physics: ph, reply };
}
