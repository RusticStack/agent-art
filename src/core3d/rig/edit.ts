// Weight edit by statement: smooth in a place, set or scale a bone's share in a place (a box, a
// sphere, a named region, a distance from a bone, a side), mirror one side onto the other, prune
// small shares, lock bones so later edits leave their shares alone. Each reply says how many
// vertices changed.

import type { V3 } from "./math.ts";
import { mirrorX } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { TriTree, edgeDistance, neighbours, vcount, vtx } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint, sideSwap } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, denseOf, packWeights } from "./weights.ts";

/** A place on the mesh. Every stated part must hold (they are combined by and). */
export interface WeightPlace {
  box?: [V3, V3];
  sphere?: { centre: V3; radius: number };
  /** Region names (a triangle's region name, its role after the colon, or a prefix up to a dot). */
  region?: string | string[];
  /** Within this many metres of a bone's segment. */
  near?: { bone: string; within: number };
  /** The body's left (x > 0) or right (x < 0). */
  side?: "left" | "right";
}

export type WeightEdit =
  | { op: "smooth"; where?: WeightPlace; passes?: number; strength?: number }
  | { op: "set"; bone: string; share: number; where: WeightPlace }
  | { op: "scale"; bone: string; factor: number; where: WeightPlace }
  | { op: "mirror"; from?: "left" | "right" }
  | { op: "prune"; below: number }
  | { op: "lock"; bones: string[] }
  | { op: "unlock"; bones?: string[] }
  /** Bones keep weight only in the place and within `reach` metres over the surface of it. */
  | { op: "confine"; bones: string[]; to: WeightPlace; reach?: number };

/** A mesh with optional region names per triangle (a RegionMesh fits). */
export interface RegionTriMesh extends TriMesh {
  region?: ArrayLike<number>;
  regions?: { name: string }[];
}

export interface EditResult {
  weights: Weights;
  /** One line per edit: what it did and how many vertices changed. */
  lines: string[];
  reply: string;
}

const regionMatch = (name: string, want: string): boolean => {
  if (name === want) return true;
  const role = name.includes(":") ? name.slice(name.indexOf(":") + 1) : name;
  return (
    role === want ||
    role.startsWith(`${want}.`) ||
    name.startsWith(`${want}:`) ||
    name.startsWith(`${want}.`)
  );
};

/** The vertices of a place, as a mask. Throws when a stated region matches nothing. */
export function placeMask(
  m: RegionTriMesh,
  sk: Skeleton,
  where: WeightPlace | undefined,
  what: string,
): Uint8Array {
  const nv = vcount(m);
  const mask = new Uint8Array(nv).fill(1);
  if (!where) return mask;
  if (where.region !== undefined) {
    const wants = Array.isArray(where.region) ? where.region : [where.region];
    if (!m.region || !m.regions)
      throw new Error(
        `${what}: the mesh has no regions; place it by box, sphere, near or side`,
      );
    const okR = m.regions.map((r) => wants.some((w) => regionMatch(r.name, w)));
    if (!okR.some(Boolean)) {
      const names = [...new Set(m.regions.map((r) => r.name))]
        .slice(0, 10)
        .join(", ");
      throw new Error(
        `${what}: region ${wants.join(", ")} matches nothing (regions: ${names})`,
      );
    }
    const inR = new Uint8Array(nv);
    const T = m.triangles;
    for (let t = 0; t < T.length / 3; t++)
      if (okR[m.region[t]]) for (let k = 0; k < 3; k++) inR[T[3 * t + k]] = 1;
    for (let v = 0; v < nv; v++) mask[v] &= inR[v];
  }
  const near = where.near
    ? { i: boneIndex(sk, where.near.bone, what), within: where.near.within }
    : null;
  if (where.sphere && !(where.sphere.radius > 0))
    throw new Error(`${what}: sphere radius must be above 0 m`);
  for (let v = 0; v < nv; v++) {
    if (!mask[v]) continue;
    const p = vtx(m, v);
    if (where.box) {
      const [a, b] = where.box;
      for (let q = 0; q < 3; q++)
        if (p[q] < Math.min(a[q], b[q]) || p[q] > Math.max(a[q], b[q]))
          mask[v] = 0;
    }
    if (where.sphere) {
      const c = where.sphere.centre;
      if (
        Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > where.sphere.radius
      )
        mask[v] = 0;
    }
    if (near) {
      const b = sk.bones[near.i];
      if (segmentPoint(p, b.head, b.tail).d > near.within) mask[v] = 0;
    }
    if (where.side === "left" && !(p[0] > 1e-6)) mask[v] = 0;
    if (where.side === "right" && !(p[0] < -1e-6)) mask[v] = 0;
  }
  return mask;
}

const describe = (w: WeightPlace | undefined): string => {
  if (!w) return "everywhere";
  const parts: string[] = [];
  if (w.region !== undefined)
    parts.push(`region ${[w.region].flat().join("+")}`);
  if (w.box) parts.push(`box ${JSON.stringify(w.box)}`);
  if (w.sphere)
    parts.push(
      `sphere ${JSON.stringify(w.sphere.centre)} r ${w.sphere.radius} m`,
    );
  if (w.near) parts.push(`within ${w.near.within} m of ${w.near.bone}`);
  if (w.side) parts.push(`${w.side} side`);
  return parts.join(", ");
};

/** Puts the unlocked shares of vertex v back to fill 1 - locked, keeping their proportions. */
function refill(
  dense: Float64Array[],
  v: number,
  locked: Set<number>,
  keep: number,
): void {
  let lockedSum = 0,
    free = 0;
  for (let b = 0; b < dense.length; b++) {
    if (b === keep) continue;
    if (locked.has(b)) lockedSum += dense[b][v];
    else free += dense[b][v];
  }
  const room = Math.max(0, 1 - lockedSum - (keep >= 0 ? dense[keep][v] : 0));
  if (free > 1e-12) {
    const k = room / free;
    for (let b = 0; b < dense.length; b++)
      if (b !== keep && !locked.has(b)) dense[b][v] *= k;
  } else if (keep >= 0 && dense[keep][v] + lockedSum > 1e-12) {
    // nothing free to fill with: the kept bone takes the room
    const k = (1 - lockedSum) / (dense[keep][v] || 1);
    if (dense[keep][v] > 0) dense[keep][v] *= k;
  }
}

/** Applies weight edits in order. */
export function editWeights(
  m: RegionTriMesh,
  sk: Skeleton,
  w: Weights,
  edits: WeightEdit[],
  opts: { floor?: number } = {},
): EditResult {
  const nv = vcount(m);
  const B = sk.bones.length;
  let dense = denseOf(w, nv, B);
  const locked = new Set<number>();
  const lines: string[] = [];
  const nb = neighbours(m);
  const before = () => dense.map((c) => Float64Array.from(c));
  const changed = (old: Float64Array[]) => {
    let n = 0;
    for (let v = 0; v < nv; v++)
      for (let b = 0; b < B; b++)
        if (Math.abs(old[b][v] - dense[b][v]) > 1e-4) {
          n++;
          break;
        }
    return n;
  };
  edits.forEach((e, idx) => {
    const what = `weight edit ${idx} (${e.op})`;
    const old = before();
    switch (e.op) {
      case "lock":
      case "unlock": {
        const list =
          e.op === "unlock" && !e.bones
            ? [...locked].map((i) => sk.bones[i].name)
            : (e.bones ?? []);
        for (const n of list) {
          const i = boneIndex(sk, n, what);
          if (e.op === "lock") locked.add(i);
          else locked.delete(i);
        }
        lines.push(
          `${e.op} ${list.join(", ")}: locked now ${[...locked].map((i) => sk.bones[i].name).join(", ") || "none"}`,
        );
        return;
      }
      case "set":
      case "scale": {
        const b = boneIndex(sk, e.bone, what);
        if (!sk.bones[b].deform)
          throw new Error(`${what}: ${e.bone} takes no skin (deform: false)`);
        if (locked.has(b))
          throw new Error(
            `${what}: ${e.bone} is locked; unlock it first ({ op: "unlock", bones: ["${e.bone}"] })`,
          );
        if (e.op === "set" && !(e.share >= 0 && e.share <= 1))
          throw new Error(`${what}: share must be 0..1`);
        if (e.op === "scale" && !(e.factor >= 0))
          throw new Error(`${what}: factor must be 0 or more`);
        const mask = placeMask(m, sk, e.where, what);
        let hit = 0;
        for (let v = 0; v < nv; v++) {
          if (!mask[v]) continue;
          hit++;
          let lockedSum = 0;
          for (const l of locked) lockedSum += dense[l][v];
          const target =
            e.op === "set" ? e.share : Math.min(1, dense[b][v] * e.factor);
          dense[b][v] = Math.min(target, Math.max(0, 1 - lockedSum));
          refill(dense, v, locked, b);
        }
        if (!hit)
          throw new Error(
            `${what}: the place (${describe(e.where)}) holds no vertex`,
          );
        const n = changed(old);
        lines.push(
          `${e.op} ${e.bone} ${e.op === "set" ? `to ${e.share}` : `by ${e.factor}`} in ${describe(e.where)}: ${n} of ${hit} vertices changed${n ? "" : ` (no other unlocked bone there takes the rest, so ${e.bone} keeps it all; set the other bone's share instead)`}`,
        );
        break;
      }
      case "smooth": {
        const mask = placeMask(m, sk, e.where, what);
        const passes = e.passes ?? 3,
          s = e.strength ?? 0.5;
        if (!(passes >= 1 && passes <= 200))
          throw new Error(`${what}: passes must be 1..200`);
        for (let it = 0; it < passes; it++) {
          const next = dense.map((c) => Float64Array.from(c));
          for (let v = 0; v < nv; v++) {
            if (!mask[v] || !nb[v].length) continue;
            for (let b = 0; b < B; b++) {
              if (locked.has(b)) continue;
              let sum = 0;
              for (const u of nb[v]) sum += dense[b][u];
              next[b][v] = (1 - s) * dense[b][v] + (s * sum) / nb[v].length;
            }
          }
          dense = next;
          for (let v = 0; v < nv; v++)
            if (mask[v]) refill(dense, v, locked, -1);
        }
        lines.push(
          `smooth ${passes} passes at ${s} in ${describe(e.where)}: ${changed(old)} vertices changed`,
        );
        break;
      }
      case "mirror": {
        const from = e.from ?? "left";
        const tree = new TriTree(m);
        const swap = sk.bones.map((b) => {
          const n = sideSwap(b.name);
          const j = n ? sk.byName.get(n) : undefined;
          return j ?? b.index;
        });
        let far = 0,
          n = 0;
        const src = dense.map((c) => Float64Array.from(c));
        for (let v = 0; v < nv; v++) {
          const p = vtx(m, v);
          const onTarget = from === "left" ? p[0] < -1e-6 : p[0] > 1e-6;
          if (!onTarget) continue;
          n++;
          const c = tree.closest(mirrorX(p));
          if (c.dist > 0.005) far++;
          for (let b = 0; b < B; b++) dense[b][v] = 0;
          for (let k = 0; k < 3; k++) {
            const u = m.triangles[3 * c.tri + k];
            for (let b = 0; b < B; b++)
              if (src[b][u] > 0) dense[swap[b]][v] += c.bary[k] * src[b][u];
          }
        }
        lines.push(
          `mirror ${from} to ${from === "left" ? "right" : "left"}: ${changed(old)} of ${n} vertices changed${far ? `; ${far} found no mirror vertex within 5 mm (the mesh is not symmetric there)` : ""}`,
        );
        break;
      }
      case "prune": {
        if (!(e.below > 0 && e.below < 1))
          throw new Error(`${what}: below must be between 0 and 1, e.g. 0.05`);
        for (let v = 0; v < nv; v++) {
          let any = false;
          for (let b = 0; b < B; b++)
            if (dense[b][v] > 0 && dense[b][v] < e.below && !locked.has(b)) {
              dense[b][v] = 0;
              any = true;
            }
          if (any) refill(dense, v, locked, -1);
        }
        lines.push(
          `prune shares under ${e.below}: ${changed(old)} vertices changed`,
        );
        break;
      }
      case "confine": {
        const list = (e.bones ?? []).map((n) => boneIndex(sk, n, what));
        if (!list.length)
          throw new Error(
            `${what}: name the bones, e.g. { op: "confine", bones: ["index_1.L"], to: { region: "left_index_1" }, reach: 0.01 }`,
          );
        const reach = e.reach ?? 0;
        if (!(reach >= 0 && reach < 1))
          throw new Error(`${what}: reach must be 0..1 m`);
        const mask = placeMask(m, sk, e.to, what);
        const seeds = new Map<number, number>();
        for (let v = 0; v < nv; v++) if (mask[v]) seeds.set(v, 0);
        if (!seeds.size)
          throw new Error(
            `${what}: the place (${describe(e.to)}) holds no vertex`,
          );
        const g = reach > 0 ? edgeDistance(m, nb, seeds, reach * 1.01) : null;
        let moved = 0;
        for (let v = 0; v < nv; v++) {
          if (mask[v]) continue;
          const d = g ? g[v] : Infinity;
          // full share inside the place, fading to none at `reach`
          const keep =
            d <= reach && reach > 0
              ? (() => {
                  const s = 1 - d / reach;
                  return s * s * (3 - 2 * s);
                })()
              : 0;
          let any = false;
          for (const b of list)
            if (dense[b][v] > 0 && !locked.has(b)) {
              const nx = dense[b][v] * keep;
              if (nx !== dense[b][v]) {
                moved += dense[b][v] - nx;
                dense[b][v] = nx;
                any = true;
              }
            }
          if (any) refill(dense, v, locked, -1);
        }
        lines.push(
          `confine ${list.map((i) => sk.bones[i].name).join(", ")} to ${describe(e.to)}${reach ? ` and ${(reach * 1000).toFixed(0)} mm round it` : ""}: ${changed(old)} vertices changed, ${moved.toFixed(2)} share moved to the other bones there`,
        );
        break;
      }
      default:
        throw new Error(
          `${what}: unknown op; use smooth, set, scale, mirror, prune, lock, unlock or confine`,
        );
    }
  });
  // keep the owner when an edit emptied a vertex
  const fallback = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    let best = -1,
      bs = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const b = w.joints[v * INFLUENCES + k];
      if (b >= 0 && w.shares[v * INFLUENCES + k] > bs)
        [best, bs] = [b, w.shares[v * INFLUENCES + k]];
    }
    fallback[v] = best;
  }
  const weights = packWeights(dense, nv, opts.floor ?? 0.01, fallback);
  return { weights, lines, reply: lines.join("\n") };
}
