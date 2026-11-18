// Hair bound to the body: skin weights (the head bone; long locks share the neck and upper chest
// below the nape, stated in DROP; a tail or braid with bones gets its own short chain under the
// head), morph offsets that follow the body's morphs (each hair vertex carries the offset of its
// nearest body point), its paint in its own UVs (one flat cell per facet in a strip beside the
// body's atlas), and the person (body and hair) written as one skinned glb with the rig export.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import { morphTargets, toRegionMesh } from "../../soft/fixed/index.ts";
import { writeGlb, type GlbResult } from "../../backends/gltf.ts";
import type { UVLayout } from "../../surface/unwrap.ts";
import type { Flattened } from "../../surface/layers.ts";
import type { SkinMaps } from "../skin.ts";
import type { Skeleton, BoneSpec } from "../../rig/skeleton.ts";
import { buildSkeleton, skeletonStatement } from "../../rig/skeleton.ts";
import type { Weights } from "../../rig/weights.ts";
import { INFLUENCES } from "../../rig/weights.ts";
import { glbRig } from "../../rig/glb.ts";
import type { Clip } from "../../rig/pose.ts";
import type { Hair } from "./build.ts";
import { ringShares } from "./loft.ts";
import { hairPhysics, type HairPhysics } from "./sim.ts";
import { type V3, sub, dist, closestTri, pt, clamp } from "./vec.ts";

/**
 * Shares of head, neck and upper chest for a lock vertex by how far it hangs below the nape line
 * (metres): at the nape all head; a hand below, the neck takes a share; past the shoulders the
 * upper chest carries half, so long hair follows the head and still sits on the back.
 */
export const DROP: [
  number,
  { head: number; neck: number; upper_chest: number },
][] = [
  [0, { head: 1, neck: 0, upper_chest: 0 }],
  [0.06, { head: 0.7, neck: 0.3, upper_chest: 0 }],
  [0.14, { head: 0.45, neck: 0.3, upper_chest: 0.25 }],
  [0.25, { head: 0.3, neck: 0.2, upper_chest: 0.5 }],
];

/** Hair this close to the body (metres) takes the body's weights under it. */
export const NEAR = 0.03;

function dropShares(d: number) {
  if (d <= 0) return DROP[0][1];
  for (let i = 1; i < DROP.length; i++)
    if (d <= DROP[i][0]) {
      const [a, sa] = DROP[i - 1],
        [b, sb] = DROP[i];
      const t = (d - a) / (b - a);
      return {
        head: sa.head + (sb.head - sa.head) * t,
        neck: sa.neck + (sb.neck - sa.neck) * t,
        upper_chest: sa.upper_chest + (sb.upper_chest - sa.upper_chest) * t,
      };
    }
  return DROP[DROP.length - 1][1];
}

/** The body's weights at a bound point, largest first. */
function bodyAt(
  w: Weights,
  at: { a: number; b: number; c: number; w: V3 },
): [number, number][] {
  const acc = new Map<number, number>();
  [at.a, at.b, at.c].forEach((bv, k) => {
    for (let i = 0; i < INFLUENCES; i++) {
      const j = w.joints[bv * INFLUENCES + i];
      const s = w.shares[bv * INFLUENCES + i] * at.w[k];
      if (j >= 0 && s > 0) acc.set(j, (acc.get(j) ?? 0) + s);
    }
  });
  return [...acc].sort((x, y) => y[1] - x[1]);
}

/** Part of each hair vertex: the part most of its triangles belong to. */
function vertexParts(h: Hair): Int32Array {
  const nv = h.positions.length / 3;
  const votes: Map<number, number>[] = Array.from(
    { length: nv },
    () => new Map(),
  );
  h.record.forEach((r, t) => {
    const rec = h.records[r];
    if (rec.kind === "root") return;
    for (let k = 0; k < 3; k++) {
      const m = votes[h.triangles[t * 3 + k]];
      m.set(rec.part, (m.get(rec.part) ?? 0) + 1);
    }
  });
  return Int32Array.from(votes, (m) => {
    let best = -1,
      n = 0;
    for (const [p, c] of m) if (c > n) ((n = c), (best = p));
    return best;
  });
}

export interface HairRig {
  /** The body's skeleton with the hair bones added after its own (body indices unchanged). */
  skeleton: Skeleton;
  /** Per hair vertex, four bones of `skeleton` and shares. */
  weights: Weights;
  /** The hair bones added: name, parent, rest head and tail. */
  bones: BoneSpec[];
  lines: string[];
}

/**
 * Weights of one or more hairs on a body skeleton. A part with `bones` gets a chain along its
 * centre line (parent the head); its vertices follow the chain; other lock and braid vertices take
 * the DROP shares below the nape; the cap, masses, curls and beards follow the head. With `body`
 * (the body's triangles and weights), hair lying on the body (within NEAR of it, every kind but a
 * chain) takes the body's weights at its nearest point, so the nape and sideburns move with the
 * skin under them and never sink into the neck when the head turns.
 */
export function hairRig(
  hairs: Hair[],
  sk: Skeleton,
  body?: { triangles: ArrayLike<number>; weights: Weights },
): HairRig {
  const spec = skeletonStatement(sk);
  const added: BoneSpec[] = [];
  const chains: { hair: number; part: number; bones: number[]; pts: V3[] }[] =
    [];
  const head = sk.byName.get("head");
  if (head === undefined)
    throw new Error(
      "hair rig: the skeleton has no bone named head; use the base rig (baseRig)",
    );
  hairs.forEach((h, hi) =>
    h.parts.forEach((p, pi) => {
      if (!p.bones || !(p.path || p.joints)) return;
      // a loft states its joints; a clump or braid gets even bones along its path
      const n = p.joints
        ? p.joints.length - 1
        : Math.max(1, Math.min(4, p.bones));
      const pts = p.joints ?? p.path!;
      const lens = [0];
      for (let i = 1; i < pts.length; i++)
        lens.push(lens[i - 1] + dist(pts[i], pts[i - 1]));
      const L = lens[lens.length - 1];
      const at = (s: number): V3 => {
        const x = s * L;
        let i = 1;
        while (i < lens.length - 1 && lens[i] < x) i++;
        const t = (x - lens[i - 1]) / (lens[i] - lens[i - 1] || 1);
        return [0, 1, 2].map(
          (k) => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t,
        ) as V3;
      };
      const ids: number[] = [];
      for (let b = 0; b < n; b++) {
        const name = `hair_${hi}_${pi}_${b + 1}`;
        added.push({
          name,
          parent: b === 0 ? "head" : `hair_${hi}_${pi}_${b}`,
          head: p.joints ? p.joints[b] : at(b / n),
          tail: p.joints ? p.joints[b + 1] : at((b + 1) / n),
          limits: { x: [-60, 60], y: [-30, 30], z: [-60, 60] },
        });
        ids.push(sk.bones.length + added.length - 1);
      }
      chains.push({
        hair: hi,
        part: pi,
        bones: ids,
        pts: p.joints ?? [at(0), ...ids.map((_, b) => at((b + 1) / n))],
      });
    }),
  );
  const built = added.length
    ? buildSkeleton({ ...spec, bones: [...spec.bones, ...added] }).skeleton
    : sk;
  const neck = built.byName.get("neck") ?? head;
  const chest = built.byName.get("upper_chest") ?? neck;
  const total = hairs.reduce((s, h) => s + h.positions.length / 3, 0);
  const joints = new Int16Array(total * INFLUENCES).fill(-1);
  const shares = new Float64Array(total * INFLUENCES);
  let base = 0;
  const counts = { head: 0, drop: 0, chain: 0, body: 0, ring: 0 };
  hairs.forEach((h, hi) => {
    const nv = h.positions.length / 3;
    const parts = vertexParts(h);
    const near = body ? nearestBind(h, body.triangles) : null;
    // only hair hanging behind the ears rests on the neck and back; locks beside the face turn
    // with the head
    const backZ = h.frame.marks.earTop[2];
    const napeY = h.frame.points.find((p) => p.name === "nape")!.at[1];
    for (let v = 0; v < nv; v++) {
      const o = (base + v) * INFLUENCES;
      const p = pt(h.positions, v);
      const part = parts[v];
      const kind = part >= 0 ? h.parts[part].kind : "cap";
      const ch = chains.find((c) => c.hair === hi && c.part === part);
      const lx = h.loftX?.[v];
      if (lx !== undefined && !Number.isNaN(lx)) {
        // a loft: ring-rigid (every corner of a ring shares the same bones); a loft without a
        // chain takes the shares of the chains it follows at the same place
        const acc = new Map<number, number>();
        const own = (c: (typeof chains)[number], w: number) => {
          for (const [k, s] of ringShares(lx, c.bones.length)) {
            const b = k < 0 ? head : c.bones[k];
            acc.set(b, (acc.get(b) ?? 0) + s * w);
          }
        };
        if (ch) own(ch, 1);
        else
          for (const [fp, w] of h.parts[part]?.follow ?? []) {
            const c = chains.find((x) => x.hair === hi && x.part === fp);
            if (c) own(c, w);
          }
        if (!acc.size) acc.set(head, 1);
        const all = [...acc].sort((x, y) => y[1] - x[1]).slice(0, INFLUENCES);
        const sum = all.reduce((s, [, x]) => s + x, 0) || 1;
        all.forEach(([j, s], i) => {
          joints[o + i] = j;
          shares[o + i] = s / sum;
        });
        counts.ring++;
      } else if (ch) {
        // nearest chain segment, blended into its neighbour near the joints
        let best = 0,
          bs = 0,
          bd = Infinity;
        for (let i = 0; i + 1 < ch.pts.length; i++) {
          const a = ch.pts[i],
            b = ch.pts[i + 1];
          const ab = sub(b, a);
          const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-12;
          const s = clamp(
            ((p[0] - a[0]) * ab[0] +
              (p[1] - a[1]) * ab[1] +
              (p[2] - a[2]) * ab[2]) /
              l2,
            0,
            1,
          );
          const q: V3 = [a[0] + ab[0] * s, a[1] + ab[1] * s, a[2] + ab[2] * s];
          const d = dist(p, q);
          if (d < bd) ((bd = d), (best = i), (bs = s));
        }
        const own = ch.bones[best];
        const ws: [number, number][] = [];
        if (bs < 0.25) {
          const prev = best === 0 ? head : ch.bones[best - 1];
          const w = 0.5 + 2 * bs;
          ws.push([own, w], [prev, 1 - w]);
        } else ws.push([own, 1]);
        // below the nape a tail also rests on the neck and back (the DROP shares), so a turned
        // head swings it less and it does not sweep through the shoulders
        const s = dropShares(napeY - p[1]);
        const keep = 1 - s.neck - s.upper_chest;
        let all: [number, number][] = [
          ...ws.map(([b, w]) => [b, w * keep] as [number, number]),
          [neck, s.neck],
          [chest, s.upper_chest],
        ];
        // where the tail lies on the body it moves with the skin under it
        if (near && body && near[v].d < NEAR) {
          const t = near[v].d / NEAR;
          const acc = new Map<number, number>();
          for (const [b, w] of all) acc.set(b, (acc.get(b) ?? 0) + w * t);
          for (const [b, w] of bodyAt(body.weights, near[v]))
            acc.set(b, (acc.get(b) ?? 0) + w * (1 - t));
          all = [...acc].sort((x, y) => y[1] - x[1]);
        }
        let k = 0;
        for (const [b, w] of all)
          if (w > 1e-6 && k < INFLUENCES) {
            joints[o + k] = b;
            shares[o + k] = w;
            k++;
          }
        let sum = 0;
        for (let i = 0; i < k; i++) sum += shares[o + i];
        for (let i = 0; i < k; i++) shares[o + i] /= sum;
        counts.chain++;
      } else if (
        near &&
        body &&
        // on the scalp (and every cap, mass, curl or beard) and wherever hair lies on the body:
        // the body's weights under it
        (near[v].d < NEAR ||
          !(
            (kind === "lock" ||
              kind === "braid" ||
              kind === "clump" ||
              kind === "drape") &&
            p[1] < napeY &&
            p[2] < backZ
          ))
      ) {
        const top = bodyAt(body.weights, near[v]).slice(0, INFLUENCES);
        const sum = top.reduce((s, [, x]) => s + x, 0) || 1;
        top.forEach(([j, s], i) => {
          joints[o + i] = j;
          shares[o + i] = s / sum;
        });
        counts.body++;
      } else if (
        (kind === "lock" ||
          kind === "braid" ||
          kind === "clump" ||
          kind === "drape") &&
        p[1] < napeY &&
        p[2] < backZ
      ) {
        const s = dropShares(napeY - p[1]);
        let k = 0;
        for (const [b, w] of [
          [head, s.head],
          [neck, s.neck],
          [chest, s.upper_chest],
        ] as [number, number][])
          if (w > 0) {
            joints[o + k] = b;
            shares[o + k] = w;
            k++;
          }
        counts.drop++;
      } else {
        joints[o] = head;
        shares[o] = 1;
        counts.head++;
      }
    }
    base += nv;
  });
  return {
    skeleton: built,
    weights: { joints, shares },
    bones: added,
    lines: [
      `hair weights: ${counts.body ? `${counts.body} vertices take the body's weights under them (within ${NEAR * 1000} mm), ` : ""}${counts.head} vertices on the head bone, ${counts.drop} sharing head, neck and upper chest below the nape (DROP), ${counts.chain} on ${added.length} hair bone(s)${counts.ring ? `, ${counts.ring} loft vertices ring-rigid on their chains` : ""}${added.length ? ` (${added.map((b) => b.name).join(", ")})` : ""}.`,
    ],
  };
}

/** Per hair vertex: the nearest point on the body (a face's corners, barycentric) and how far. */
export function nearestBind(
  h: Hair,
  T: ArrayLike<number>,
): { a: number; b: number; c: number; w: V3; d: number }[] {
  const B = h.frame.positions;
  const lowY = h.frame.marks.shoulder[1] - 0.45;
  const faces: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    if (
      Math.max(
        B[T[t * 3] * 3 + 1],
        B[T[t * 3 + 1] * 3 + 1],
        B[T[t * 3 + 2] * 3 + 1],
      ) > lowY
    )
      faces.push(t);
  const nv = h.positions.length / 3;
  const bind: { a: number; b: number; c: number; w: V3; d: number }[] = [];
  for (let v = 0; v < nv; v++) {
    const p = pt(h.positions, v);
    let bd = Infinity,
      bt = faces[0],
      bq: V3 = p;
    for (const t of faces) {
      const q = closestTri(
        p,
        pt(B, T[t * 3]),
        pt(B, T[t * 3 + 1]),
        pt(B, T[t * 3 + 2]),
      );
      const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      if (d < bd) ((bd = d), (bt = t), (bq = q));
    }
    const a = T[bt * 3],
      b = T[bt * 3 + 1],
      c = T[bt * 3 + 2];
    bind.push({
      a,
      b,
      c,
      w: bary(bq, pt(B, a), pt(B, b), pt(B, c)),
      d: Math.sqrt(bd),
    });
  }
  return bind;
}

/**
 * Morph offsets of a hair from the body's morphs: each hair vertex carries the offset of its nearest
 * body point (the face under it, barycentric), so the hair follows face shapes and expressions.
 */
export function hairMorphs(
  h: Hair,
  f: FixedMesh,
  bodyMorphs: { name: string; offsets: ArrayLike<number> }[] = morphTargets(f),
): { name: string; offsets: Float64Array }[] {
  const nv = h.positions.length / 3;
  const bind = nearestBind(h, f.triangles);
  return bodyMorphs.map((m) => {
    const off = new Float64Array(nv * 3);
    bind.forEach(({ a, b, c, w }, v) => {
      for (let k = 0; k < 3; k++)
        off[v * 3 + k] =
          m.offsets[a * 3 + k] * w[0] +
          m.offsets[b * 3 + k] * w[1] +
          m.offsets[c * 3 + k] * w[2];
    });
    return { name: m.name, offsets: off };
  });
}

function bary(p: V3, a: V3, b: V3, c: V3): V3 {
  const v0 = sub(b, a),
    v1 = sub(c, a),
    v2 = sub(p, a);
  const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  const d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2];
  const d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
  const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2];
  const d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2];
  const den = d00 * d11 - d01 * d01 || 1e-18;
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w];
}

export interface PersonAtlas {
  size: number;
  /** Body UVs moved into the atlas (6 per body face). */
  bodyUV: Float32Array;
  /** Per hair: 6 per triangle. */
  hairUV: Float32Array[];
  baseColor: Uint8ClampedArray;
  orm: Uint8ClampedArray;
}

/**
 * The body's maps and the hairs' paint in one atlas: the body keeps its texels (top left), the
 * hair facets take flat 4-texel cells in a strip on the right (an eighth of the body's size). A
 * flat cell per facet keeps the faceted look in any viewer and carries the roughness too.
 */
export function personAtlas(
  f: FixedMesh,
  skin: SkinMaps,
  hairs: Hair[],
): PersonAtlas {
  const S0 = skin.size;
  const strip = Math.max(64, S0 / 8);
  const S = S0 + strip;
  const cell = 4;
  const cols = Math.floor(strip / cell),
    rows = Math.floor(S / cell);
  // one cell per distinct facet colour (triangles of one tone share a cell)
  const keyOf = (h: Hair, t: number) =>
    [h.colour[t * 3], h.colour[t * 3 + 1], h.colour[t * 3 + 2]]
      .map((x) => Math.round(clamp(x, 0, 1) * 255))
      .concat(Math.round(h.roughness * 255))
      .join(",");
  const keys = new Set<string>();
  for (const h of hairs)
    for (let t = 0; t < h.triangles.length / 3; t++) keys.add(keyOf(h, t));
  const need = keys.size;
  if (need > cols * rows)
    throw new Error(
      `person atlas: ${need} hair facets do not fit ${cols * rows} cells; use a larger skin map`,
    );
  const base = new Uint8ClampedArray(S * S * 4);
  const orm = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    orm[i * 4] = 255;
    orm[i * 4 + 1] = 150;
    base[i * 4 + 3] = 255;
    orm[i * 4 + 3] = 255;
  }
  for (let y = 0; y < S0; y++) {
    base.set(skin.baseColor.subarray(y * S0 * 4, (y + 1) * S0 * 4), y * S * 4);
    orm.set(skin.orm.subarray(y * S0 * 4, (y + 1) * S0 * 4), y * S * 4);
  }
  const uv0 = f.carried.uv;
  if (!uv0)
    throw new Error(
      "person atlas: the body has no UVs; load a base (it stores them)",
    );
  const k = S0 / S;
  const bodyUV = Float32Array.from(uv0, (x) => x * k);
  let next = 0;
  const cellOf = new Map<string, number>();
  const hairUV = hairs.map((h) => {
    const nt = h.triangles.length / 3;
    const uv = new Float32Array(nt * 6);
    for (let t = 0; t < nt; t++) {
      const key = keyOf(h, t);
      let n = cellOf.get(key);
      if (n === undefined) cellOf.set(key, (n = next++));
      const cx = S0 + (n % cols) * cell,
        cy = Math.floor(n / cols) * cell;
      const c = [h.colour[t * 3], h.colour[t * 3 + 1], h.colour[t * 3 + 2]].map(
        (x) => Math.round(clamp(x, 0, 1) * 255),
      );
      for (let yy = cy; yy < cy + cell; yy++)
        for (let xx = cx; xx < cx + cell; xx++) {
          const o = (yy * S + xx) * 4;
          base[o] = c[0];
          base[o + 1] = c[1];
          base[o + 2] = c[2];
          orm[o + 1] = Math.round(h.roughness * 255);
          orm[o + 2] = 0;
        }
      const mx = (cx + cell / 2) / S,
        my = (cy + cell / 2) / S,
        e = 0.6 / S;
      uv.set([mx - e, my - e, mx + e, my - e, mx, my + e], t * 6);
    }
    return uv;
  });
  return { size: S, bodyUV, hairUV, baseColor: base, orm };
}

export interface PersonGlbOptions {
  name?: string;
  /** The body's rig (baseRig(f) or its skeleton and weights): the file is skinned. */
  rig?: { skeleton: Skeleton; weights: Weights };
  clips?: Clip[];
  /** Body morph targets to write (default every morph of `f`). */
  morphs?: { name: string; offsets: ArrayLike<number> }[];
  /** Write the hair chains, springs and colliders into asset.extras.hairPhysics (default true with a rig and hair bones). */
  physics?: boolean;
}

/**
 * The person as one glb: the painted body and its hairs in one mesh (one material, the shared
 * atlas), the body's morphs with the hair's following offsets, and with `rig` the skeleton (hair
 * bones added), weights and clips.
 */
export function personGlb(
  f: FixedMesh,
  skin: SkinMaps,
  hairs: Hair[],
  opts: PersonGlbOptions = {},
): GlbResult & {
  atlas: PersonAtlas;
  hairRig?: HairRig;
  physics?: HairPhysics;
} {
  const atlas = personAtlas(f, skin, hairs);
  const body = toRegionMesh(f);
  const nvB = f.positions.length / 3;
  const ntB = f.triangles.length / 3;
  const nvH = hairs.reduce((s, h) => s + h.positions.length / 3, 0);
  const ntH = hairs.reduce((s, h) => s + h.triangles.length / 3, 0);
  const positions = new Float64Array((nvB + nvH) * 3);
  positions.set(body.positions);
  const triangles = new Uint32Array((ntB + ntH) * 3);
  triangles.set(body.triangles);
  const region = new Uint32Array(ntB + ntH);
  region.set(body.region);
  const regions = [
    ...body.regions,
    ...hairs.map((h) => ({ name: `hair:${h.name}`, op: "hair" })),
  ];
  const uv = new Float32Array((ntB + ntH) * 6);
  uv.set(atlas.bodyUV);
  let vo = nvB,
    to = ntB;
  hairs.forEach((h, i) => {
    positions.set(h.positions, vo * 3);
    for (let t = 0; t < h.triangles.length; t++)
      triangles[to * 3 + t] = h.triangles[t] + vo;
    region.fill(body.regions.length + i, to, to + h.triangles.length / 3);
    uv.set(atlas.hairUV[i], to * 6);
    vo += h.positions.length / 3;
    to += h.triangles.length / 3;
  });
  const mesh = {
    positions,
    triangles,
    region,
    regions,
    hardEdges: new Uint32Array(0),
  };
  const bodyMorphs = opts.morphs ?? morphTargets(f);
  const hm = hairs.map((h) => hairMorphs(h, f, bodyMorphs));
  const morphs = bodyMorphs.map((m, j) => {
    const off = new Float64Array(positions.length);
    for (let i = 0; i < nvB * 3; i++) off[i] = m.offsets[i];
    let o = nvB * 3;
    hm.forEach((list) => {
      off.set(list[j].offsets, o);
      o += list[j].offsets.length;
    });
    return { name: m.name, offsets: off };
  });
  const layout = {
    size: atlas.size,
    density: 0,
    margin: 0,
    uv,
    chartOf: new Uint32Array(ntB + ntH),
    charts: [],
    regionNames: regions.map((r) => r.name),
    stats: {
      charts: 1,
      coverage: 0,
      densityRange: [1e9, 1e9],
      worstStretch: 1,
      worstChart: 0,
      joined: 0,
    },
  } as unknown as UVLayout;
  const flat = {
    size: atlas.size,
    baseColor: atlas.baseColor,
    metallicRoughness: atlas.orm,
    emissive: new Uint8ClampedArray(atlas.size * atlas.size * 4),
    applied: ["skin", "hair"],
    lost: [],
    materials: [],
    bare: [],
    materialOfRegion: new Int32Array(regions.length).fill(-1),
    touched: {},
    decals: [],
    height: null,
    normal: null,
    effects: [],
    notes: [],
    ms: 0,
  } as unknown as Flattened;
  let hr: HairRig | undefined;
  let rig;
  if (opts.rig) {
    hr = hairRig(hairs, opts.rig.skeleton, {
      triangles: f.triangles,
      weights: opts.rig.weights,
    });
    const joints = new Int16Array((nvB + nvH) * INFLUENCES);
    joints.set(opts.rig.weights.joints);
    joints.set(hr.weights.joints, nvB * INFLUENCES);
    const shares = new Float64Array((nvB + nvH) * INFLUENCES);
    shares.set(opts.rig.weights.shares);
    shares.set(hr.weights.shares, nvB * INFLUENCES);
    rig = glbRig(hr.skeleton, { joints, shares }, { clips: opts.clips ?? [] });
  }
  // the hair chains, springs and colliders for an engine (asset.extras.hairPhysics)
  const physics =
    hr && opts.rig && hr.bones.length && opts.physics !== false
      ? hairPhysics(hairs, hr, f, opts.rig)
      : undefined;
  const r = writeGlb(
    { mesh: mesh as never, layout, maps: flat, morphs },
    {
      name: opts.name ?? "person",
      texelFloor: 0,
      ...(rig ? { rig } : {}),
      ...(physics ? { extras: { hairPhysics: physics } } : {}),
    },
  );
  const flatNote = /^WARNING: no normal map[^\n]*$/m;
  const reply = r.reply
    .replace(
      flatNote,
      "no normal map, as meant: the faceted paint shades each facet flat",
    )
    .replace(/; (\d+) warning\(s\)/, (_m, n: string) =>
      +n > 1 ? `; ${+n - 1} warning(s)` : "",
    );
  return {
    ...r,
    reply: `${reply}\nhair: ${hairs.map((h) => `${h.name} ${h.triangles.length / 3} triangles`).join(", ")}; atlas ${atlas.size} px (hair cells in the right strip); ${morphs.length} morphs follow on the hair.${hr ? `\n${hr.lines.join("\n")}` : ""}${physics ? `\nhair physics: ${physics.chains.length} chain(s), ${physics.colliders.length} colliders in asset.extras.hairPhysics.` : ""}`,
    atlas,
    ...(hr ? { hairRig: hr } : {}),
    ...(physics ? { physics } : {}),
  };
}
