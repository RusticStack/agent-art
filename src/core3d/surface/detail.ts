// Detail stated once as geometry, delivered as maps: the usual high-to-low bake. For each texel of
// the plain (low) mesh's layout a ray runs along the low surface's normal, both ways within a cage
// (from `cage_mm` outside the low surface to `cage_mm` inside it), and meets the detailed (high)
// mesh. Out of the hit come:
// - a tangent-space normal map in the convention of `normalmap.ts` (glTF: X +u, Y toward -v, Z
//   out), the high surface's normal seen in the low surface's frame;
// - a height map, metres (positive out of the low surface, negative into it);
// - occlusion cast by rays from the high surface against the high mesh, so a groove floor is dark;
// - the high mesh's region at each texel (an id: a groove floor or an insert takes its own colour).
//
// Bodies pair by name: a low body bakes only the high body of the same name, so a neighbour part
// is never baked onto it. A high body with no low body of its name bakes onto the nearest low body
// (said in the reply). Results are cached by a hash of both meshes, the layout and the options.

import { createHash } from "node:crypto";
import path from "node:path";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { cornerNormals } from "./bake.ts";
import { Bvh } from "./bvh.ts";
import { statedFrame, tangentFrame, uvAxes } from "./normalmap.ts";
import { cover, padFrom, padSources } from "./raster.ts";
import { bodyOf, opOfName } from "./select.ts";
import { readStore, writeStore } from "./store.ts";
import { topology } from "./topology.ts";
import type { UVLayout } from "./unwrap.ts";

type V3 = [number, number, number];

export interface DetailOptions {
  /** The low (plain) mesh's UV layout: the maps are on it. */
  layout: UVLayout;
  /** How far outside and inside the low surface a ray looks for the high one, mm (default 3). */
  cage_mm?: number;
  /**
   * The cage kept within the low body's own room (default "measure"): inward no deeper than the
   * wall (the low mesh's other side along the ray), outward no further than the free gap to the
   * low mesh's next surface, so a ray in a thin hollow body (a bored tube, a shell) never bakes
   * the far wall through a hole. A number states the wall, mm; false: the plain cage.
   */
  wall_mm?: number | "measure" | false;
  /** Occlusion from the high surface: rays per texel (default 16), reach in metres (default a tenth of the high mesh's diagonal), smoothing in texels over one id (default 1). false: none. */
  occlusion?: { rays?: number; distance?: number; smooth?: number } | false;
  /** Detail deeper (or higher) than this is listed as "keep as geometry" (default 1.5 mm; or `texels`). */
  keep?: { mm?: number; texels?: number };
  /** A texel whose height is off the low surface by more than this belongs to a feature, mm (default 0.05). */
  feature_mm?: number;
  /** Body owners of the low mesh's regions (from its recipe). */
  owners?: Map<string, string>;
  /** Body owners of the high mesh's regions (default `owners`). */
  highOwners?: Map<string, string>;
  /** Padding past chart borders, texels (default 16, as `bake`). */
  pad?: number;
  /** Seed of the occlusion rays (default 1). */
  seed?: number;
  /** A folder to keep the result in (a new process reuses it); default memory only. */
  store?: string;
  /**
   * Stated corner normals of the low mesh (9 per triangle) and their tangents (12 per triangle):
   * rays run along them and the normal map is drawn in their frame, the one the export writes.
   */
  normals?: Float32Array;
  tangents?: Float32Array;
}

export interface DetailFeature {
  /** The high face most of its texels show (a detail face when it has one). */
  name: string;
  texels: number;
  /** Width across, texels and mm (twice its widest inside distance). */
  width_texels: number;
  width_mm: number;
  /** Deepest (or highest) off the low surface, mm. */
  depth_mm: number;
  /** Its centre, mm. */
  at_mm: V3;
}

export interface DetailBake {
  size: number;
  density: number;
  /** RGBA8 tangent-space normal map (glTF: X +u, Y toward -v, Z out), 128,128,255 where flat. */
  normal: Uint8ClampedArray;
  /** Metres per texel: positive out of the low surface, negative into it. */
  height: Float32Array;
  /** 1 open, 0 closed in; null when not baked. */
  occlusion: Float32Array | null;
  /** Per texel: the high mesh's region index at the hit (-1: none). */
  id: Int32Array;
  /** The high mesh's region names (`id` indexes them). */
  idNames: string[];
  /** The id names that are not faces of the low mesh: the detail's own faces. */
  detailNames: string[];
  covered: number;
  /** Covered texels whose ray met no high surface within the cage (left flat). */
  noHit: number;
  /** Covered texels of low bodies with no high body to bake (left flat). */
  noBody: number;
  largest_mm: number;
  steepest: number;
  features: DetailFeature[];
  /** The narrowest feature, texels (null: no feature). */
  smallest_texels: number | null;
  /** Features deeper than the keep limit, grouped by the statement that made them. */
  keep: { feature: string; depth_mm: number; count: number }[];
  pairs: { low: string; high: string[]; how: string }[];
  warnings: string[];
  seconds: number;
  /** "new", "memory" or "disk". */
  from: string;
  key: string;
  text: string;
}

const meshHash = (h: ReturnType<typeof createHash>, m: RegionMesh) => {
  h.update(
    new Uint8Array(
      m.positions.buffer,
      m.positions.byteOffset,
      m.positions.byteLength,
    ),
  );
  h.update(
    new Uint8Array(
      m.triangles.buffer,
      m.triangles.byteOffset,
      m.triangles.byteLength,
    ),
  );
  h.update(
    new Uint8Array(m.region.buffer, m.region.byteOffset, m.region.byteLength),
  );
  h.update(JSON.stringify(m.regions.map((r) => r.name)));
};

const memory = new Map<string, DetailBake>();

/** The key of a detail bake: both meshes, the layout and the options. */
export function detailKey(
  low: RegionMesh,
  high: RegionMesh,
  o: DetailOptions,
): string {
  const h = createHash("sha1");
  meshHash(h, low);
  meshHash(h, high);
  const uv = o.layout.uv;
  h.update(new Uint8Array(uv.buffer, uv.byteOffset, uv.byteLength));
  h.update(
    JSON.stringify({
      s: o.layout.size,
      d: o.layout.density,
      c: o.cage_mm,
      ...(o.wall_mm !== undefined ? { w: o.wall_mm } : {}),
      oc: o.occlusion,
      k: o.keep,
      f: o.feature_mm,
      p: o.pad,
      seed: o.seed,
      ow: o.owners ? [...o.owners] : null,
      ho: o.highOwners ? [...o.highOwners] : null,
    }),
  );
  // stated normals (and so their tangents) are part of the key; without them the key is as before
  if (o.normals)
    h.update(
      new Uint8Array(
        o.normals.buffer,
        o.normals.byteOffset,
        o.normals.byteLength,
      ),
    );
  if (o.tangents) h.update("tangents");
  return h.digest("hex");
}

/**
 * Bakes the high mesh's detail onto the low mesh's layout: normal, height, occlusion and id maps,
 * and a reply that says what was covered, missed, how steep and how small, and what to keep as
 * geometry.
 */
export function bakeDetail(
  low: RegionMesh,
  high: RegionMesh,
  o: DetailOptions,
): DetailBake {
  if (!o || !o.layout)
    throw new Error(
      "bakeDetail: needs options.layout, the low mesh's UV layout (unwrap(low, ...)); call bakeDetail(low, high, { layout })",
    );
  const key = detailKey(low, high, o);
  const hit = memory.get(key);
  if (hit) return { ...hit, from: "memory" };
  const file = o.store ? path.join(o.store, `detail-${key}.bin`) : null;
  if (file) {
    const got = readStore<DetailBake>(file);
    if (got) {
      memory.set(key, got);
      return { ...got, from: "disk" };
    }
  }
  const r = run(low, high, o, key);
  memory.set(key, r);
  while (memory.size > 4) memory.delete(memory.keys().next().value!);
  if (file) writeStore(file, r);
  return r;
}

/** Distance from a point to triangle t of a mesh (closest point on the triangle), metres. */
function pointTriangle(m: RegionMesh, t: number, p: number[]): number {
  const P = m.positions,
    a = m.triangles[t * 3] * 3,
    b = m.triangles[t * 3 + 1] * 3,
    c = m.triangles[t * 3 + 2] * 3;
  const A = [P[a], P[a + 1], P[a + 2]],
    B = [P[b], P[b + 1], P[b + 2]],
    C = [P[c], P[c + 1], P[c + 2]];
  const sub = (u: number[], v: number[]) => [
    u[0] - v[0],
    u[1] - v[1],
    u[2] - v[2],
  ];
  const dot = (u: number[], v: number[]) =>
    u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(B, A),
    ac = sub(C, A),
    ap = sub(p, A);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  const at = (q: number[]) => Math.hypot(...sub(p, q));
  if (d1 <= 0 && d2 <= 0) return at(A);
  const bp = sub(p, B),
    d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(B);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return at([A[0] + ab[0] * v, A[1] + ab[1] * v, A[2] + ab[2] * v]);
  }
  const cp = sub(p, C),
    d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(C);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return at([A[0] + ac[0] * w, A[1] + ac[1] * w, A[2] + ac[2] * w]);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([
      B[0] + (C[0] - B[0]) * w,
      B[1] + (C[1] - B[1]) * w,
      B[2] + (C[2] - B[2]) * w,
    ]);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  return at([
    A[0] + ab[0] * v + ac[0] * w,
    A[1] + ab[1] * v + ac[1] * w,
    A[2] + ab[2] * v + ac[2] * w,
  ]);
}

function hashUnit(i: number, seed: number): number {
  let h = (i * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function run(
  low: RegionMesh,
  high: RegionMesh,
  o: DetailOptions,
  key: string,
): DetailBake {
  const t0 = performance.now();
  const layout = o.layout;
  const S = layout.size,
    N = S * S;
  if (layout.uv.length !== low.triangles.length * 2)
    throw new Error(
      `bakeDetail: the layout has ${layout.uv.length / 6} triangles, the low mesh ${low.triangles.length / 3}; unwrap the low mesh itself (unwrap(low, ...))`,
    );
  const cage_mm = o.cage_mm ?? 3;
  if (!(cage_mm > 0 && cage_mm <= 100))
    throw new Error(
      `bakeDetail: cage_mm ${cage_mm} must be above 0 and at most 100 (mm outside and inside the low surface a ray looks)`,
    );
  const cage = cage_mm / 1000;
  const texel_mm = 1000 / layout.density;
  const keepMm =
    o.keep?.texels !== undefined
      ? o.keep.texels * texel_mm
      : (o.keep?.mm ?? 1.5);
  const featureM = (o.feature_mm ?? 0.05) / 1000;
  const wallOpt = o.wall_mm ?? "measure";
  if (typeof wallOpt === "number" && !(wallOpt > 0))
    throw new Error(
      `bakeDetail: wall_mm ${wallOpt} must be mm above 0, "measure" (the default) or false`,
    );
  const lowTree =
    wallOpt === "measure" ? new Bvh(low.positions, low.triangles) : null;
  let roomIn = 0,
    roomOut = 0;

  // the low surface at each texel: position, smooth normal, its triangle
  const cov = cover(layout);
  const tri = cov.tri;
  const lt = topology(low);
  if (o.normals && o.normals.length !== (low.triangles.length / 3) * 9)
    throw new Error(
      `bakeDetail: stated normals hold ${o.normals.length / 9} triangles, the low mesh ${low.triangles.length / 3}; make them for the low mesh`,
    );
  const lcn = o.normals ?? cornerNormals(low, lt);
  const ltg = o.normals && o.tangents ? o.tangents : null;
  const lowOwners = o.owners;
  const highOwners = o.highOwners ?? o.owners;
  const lowBody = low.regions.map((r) => bodyOf(r.name, lowOwners));
  const highBody = high.regions.map((r) => bodyOf(r.name, highOwners));
  const lowBodies = [...new Set(lowBody)].sort();
  const highBodies = [...new Set(highBody)].sort();

  // the high mesh: one tree per body, and one over all of it for the occlusion
  const ht = topology(high);
  const hcn = cornerNormals(high, ht);
  const HT = high.triangles.length / 3;
  const trisOf = new Map<string, number[]>();
  for (let t = 0; t < HT; t++) {
    const b = highBody[high.region[t]];
    let l = trisOf.get(b);
    if (!l) trisOf.set(b, (l = []));
    l.push(t);
  }
  const trees = new Map<string, { bvh: Bvh; map: Int32Array }>();
  for (const [b, l] of trisOf) {
    const sub = new Uint32Array(l.length * 3);
    l.forEach((t, k) =>
      sub.set(high.triangles.subarray(t * 3, t * 3 + 3), k * 3),
    );
    trees.set(b, {
      bvh: new Bvh(high.positions, sub),
      map: Int32Array.from(l),
    });
  }
  // pairs: by name, else the nearest low body (the high body's box centre to the low surface)
  const lowTris = new Map<string, number[]>();
  for (let t = 0; t < low.triangles.length / 3; t++) {
    const b = lowBody[low.region[t]];
    let l = lowTris.get(b);
    if (!l) lowTris.set(b, (l = []));
    l.push(t);
  }
  const candidates = new Map<string, string[]>();
  const pairs: DetailBake["pairs"] = [];
  const nearestNote = new Map<string, string[]>();
  for (const b of lowBodies) candidates.set(b, []);
  for (const hb of highBodies) {
    if (candidates.has(hb)) {
      candidates.get(hb)!.unshift(hb);
      continue;
    }
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const t of trisOf.get(hb)!)
      for (let k = 0; k < 3; k++) {
        const v = high.triangles[t * 3 + k];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a], high.positions[v * 3 + a]);
          hi[a] = Math.max(hi[a], high.positions[v * 3 + a]);
        }
      }
    const c = lo.map((v, a) => (v + hi[a]) / 2);
    let best = "",
      bd = Infinity;
    for (const [lb, ts] of lowTris)
      for (const t of ts) {
        const d = pointTriangle(low, t, c);
        if (d < bd) {
          bd = d;
          best = lb;
        }
      }
    if (!best) continue;
    candidates.get(best)!.push(hb);
    let l = nearestNote.get(best);
    if (!l) nearestNote.set(best, (l = []));
    l.push(
      `${hb} (no low body of its name; nearest, its centre ${(bd * 1000).toFixed(1)} mm from that body's surface)`,
    );
  }
  for (const b of lowBodies) {
    const c = candidates.get(b)!;
    pairs.push({
      low: b,
      high: c,
      how: !c.length
        ? "no high body: left flat"
        : [c.includes(b) ? "by name" : "", ...(nearestNote.get(b) ?? [])]
            .filter(Boolean)
            .join("; "),
    });
  }

  const axes = uvAxes(low, layout, S);
  const normal = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    normal[i * 4] = 128;
    normal[i * 4 + 1] = 128;
    normal[i * 4 + 2] = 255;
    normal[i * 4 + 3] = 255;
  }
  const height = new Float32Array(N);
  const id = new Int32Array(N).fill(-1);
  const hitAt = new Float32Array(N * 3); // the high point (or the low one where no hit)
  const hitN = new Float32Array(N * 3); // the high surface's normal there
  const covered = new Uint8Array(N);
  let nCovered = 0,
    noHit = 0,
    noBody = 0,
    largest = 0,
    steep = 0;
  const P = low.positions,
    LT = low.triangles,
    HP = high.positions,
    HTr = high.triangles;
  for (let i = 0; i < N; i++) {
    const t = tri[i];
    if (t < 0) continue;
    covered[i] = 1;
    nCovered++;
    const w1 = cov.b1[i],
      w2 = cov.b2[i],
      w0 = 1 - w1 - w2;
    const a = LT[t * 3] * 3,
      b = LT[t * 3 + 1] * 3,
      c = LT[t * 3 + 2] * 3;
    const p = [0, 0, 0],
      n = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      p[k] = P[a + k] * w0 + P[b + k] * w1 + P[c + k] * w2;
      n[k] =
        lcn[t * 9 + k] * w0 + lcn[t * 9 + 3 + k] * w1 + lcn[t * 9 + 6 + k] * w2;
    }
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    for (let k = 0; k < 3; k++) n[k] /= nl;
    hitAt.set(p, i * 3);
    hitN.set(n, i * 3);
    const cands = candidates.get(lowBody[low.region[t]]) ?? [];
    if (!cands.length) {
      noBody++;
      continue;
    }
    // from the cage's outside along -n, the first high surface that faces the ray's start; a ray
    // along a shared edge of two high triangles can slip between them: tried again a hair aside
    // the cage within the low body's room: inward to its other side, outward to the next surface
    let inn = cage,
      out = cage;
    if (typeof wallOpt === "number") inn = Math.min(cage, wallOpt / 1000);
    else if (lowTree) {
      // the nearest plain surface each way; a ray along a shared edge can slip between two
      // triangles, so three rays a hair apart, the nearest kept
      const e = 1e-6,
        j = (texel_mm / 1000) * 0.02;
      const ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = [
        n[1] * ax[2] - n[2] * ax[1],
        n[2] * ax[0] - n[0] * ax[2],
        n[0] * ax[1] - n[1] * ax[0],
      ];
      const ul = Math.hypot(u[0], u[1], u[2]) || 1;
      const reach = (sg: number) => {
        let best = Infinity;
        for (const k of [0, 1, -1]) {
          const h = lowTree.firstHit(
            p[0] + sg * n[0] * e + (u[0] / ul) * j * k,
            p[1] + sg * n[1] * e + (u[1] / ul) * j * k,
            p[2] + sg * n[2] * e + (u[2] / ul) * j * k,
            sg * n[0],
            sg * n[1],
            sg * n[2],
            cage,
          );
          if (h.tri >= 0) best = Math.min(best, h.s + e);
        }
        return best;
      };
      const w = reach(-1);
      if (w < cage) {
        inn = w;
        roomIn++;
      }
      const g = reach(1);
      if (g < cage) {
        out = g;
        roomOut++;
      }
    }
    let ox = p[0] + n[0] * out,
      oy = p[1] + n[1] * out,
      oz = p[2] + n[2] * out;
    let bestS = Infinity,
      bestT = -1;
    for (let aside = 0; aside < 3 && bestT < 0; aside++) {
      if (aside) {
        const j = (texel_mm / 1000) * 0.013 * aside;
        const sx = Math.abs(n[0]) < 0.9 ? 1 : 0;
        const ux = sx ? 0 : n[2],
          uy = sx ? n[2] : 0,
          uz = sx ? -n[1] : -n[0];
        const ul = Math.hypot(ux, uy, uz) || 1;
        ox += (ux / ul) * j + (n[1] * uz - n[2] * uy) * j * 0.7;
        oy += (uy / ul) * j + (n[2] * ux - n[0] * uz) * j * 0.7;
        oz += (uz / ul) * j + (n[0] * uy - n[1] * ux) * j * 0.7;
      }
      for (const hb of cands) {
        const tr = trees.get(hb)!;
        let s0 = 0;
        for (let tries = 0; tries < 4; tries++) {
          const h = tr.bvh.firstHit(
            ox - n[0] * s0,
            oy - n[1] * s0,
            oz - n[2] * s0,
            -n[0],
            -n[1],
            -n[2],
            out + inn - s0,
          );
          if (h.tri < 0) break;
          const gt = tr.map[h.tri];
          // a back face (the ray started inside the high body): look past it
          const f = ht.normal;
          const facing =
            f[gt * 3] * n[0] + f[gt * 3 + 1] * n[1] + f[gt * 3 + 2] * n[2];
          if (facing > 0) {
            if (s0 + h.s < bestS) {
              bestS = s0 + h.s;
              bestT = gt;
            }
            break;
          }
          s0 += h.s + 1e-7;
        }
      }
    }
    if (bestT < 0) {
      noHit++;
      continue;
    }
    const hx = ox - n[0] * bestS,
      hy = oy - n[1] * bestS,
      hz = oz - n[2] * bestS;
    const h = out - bestS;
    height[i] = h;
    if (Math.abs(h) > largest) largest = Math.abs(h);
    id[i] = high.region[bestT];
    // barycentrics of the hit on the high triangle, its smooth normal there
    const A = HTr[bestT * 3] * 3,
      B = HTr[bestT * 3 + 1] * 3,
      C = HTr[bestT * 3 + 2] * 3;
    const e1 = [HP[B] - HP[A], HP[B + 1] - HP[A + 1], HP[B + 2] - HP[A + 2]];
    const e2 = [HP[C] - HP[A], HP[C + 1] - HP[A + 1], HP[C + 2] - HP[A + 2]];
    const q = [hx - HP[A], hy - HP[A + 1], hz - HP[A + 2]];
    const d11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2],
      d12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2],
      d22 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2],
      q1 = q[0] * e1[0] + q[1] * e1[1] + q[2] * e1[2],
      q2 = q[0] * e2[0] + q[1] * e2[1] + q[2] * e2[2];
    const den = d11 * d22 - d12 * d12 || 1;
    const v1 = (d22 * q1 - d12 * q2) / den,
      v2 = (d11 * q2 - d12 * q1) / den,
      v0 = 1 - v1 - v2;
    const m = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      m[k] =
        hcn[bestT * 9 + k] * v0 +
        hcn[bestT * 9 + 3 + k] * v1 +
        hcn[bestT * 9 + 6 + k] * v2;
    const ml = Math.hypot(m[0], m[1], m[2]) || 1;
    for (let k = 0; k < 3; k++) m[k] /= ml;
    hitAt.set([hx, hy, hz], i * 3);
    hitN.set(
      [
        ht.normal[bestT * 3],
        ht.normal[bestT * 3 + 1],
        ht.normal[bestT * 3 + 2],
      ],
      i * 3,
    );
    const fr = ltg
      ? statedFrame(lcn, ltg, t, w0, w1, w2)
      : tangentFrame(axes.subarray(t * 9, t * 9 + 9), n);
    if (!fr) continue;
    let tx = m[0] * fr.tg[0] + m[1] * fr.tg[1] + m[2] * fr.tg[2],
      ty = m[0] * fr.bt[0] + m[1] * fr.bt[1] + m[2] * fr.bt[2],
      tz = m[0] * n[0] + m[1] * n[1] + m[2] * n[2];
    // a normal turned away from the low surface cannot be drawn: laid on the horizon
    if (tz < 0.02) {
      tz = 0.02;
      const s = Math.sqrt((1 - tz * tz) / (tx * tx + ty * ty || 1));
      tx *= s;
      ty *= s;
    }
    const ang = (Math.acos(Math.min(1, tz)) * 180) / Math.PI;
    if (ang > steep) steep = ang;
    normal[i * 4] = Math.round((tx * 0.5 + 0.5) * 255);
    normal[i * 4 + 1] = Math.round((ty * 0.5 + 0.5) * 255);
    normal[i * 4 + 2] = Math.round((tz * 0.5 + 0.5) * 255);
  }

  // occlusion from the high surface, against the whole high mesh
  let occlusion: Float32Array | null = null;
  if (o.occlusion !== false) {
    const oc = o.occlusion ?? {};
    const rays = Math.max(1, Math.round(oc.rays ?? 16));
    const diag = Math.hypot(
      ht.max[0] - ht.min[0],
      ht.max[1] - ht.min[1],
      ht.max[2] - ht.min[2],
    );
    const dist = oc.distance ?? diag / 10;
    if (!(dist > 0))
      throw new Error(
        `bakeDetail: occlusion distance ${dist} must be metres above 0`,
      );
    const all = new Bvh(high.positions, high.triangles);
    const eps = diag * 1e-5 + 1e-7;
    const seed = o.seed ?? 1;
    const dirs: number[] = [];
    for (let r = 0; r < rays; r++) {
      const u = (r + 0.5) / rays;
      const rad = Math.sqrt(u);
      const phi = r * 2.399963229728653;
      dirs.push(rad * Math.cos(phi), rad * Math.sin(phi), Math.sqrt(1 - u));
    }
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!covered[i]) continue;
      const nx = hitN[i * 3],
        ny = hitN[i * 3 + 1],
        nz = hitN[i * 3 + 2];
      const hx = Math.abs(nx) < 0.9 ? 1 : 0,
        hy = 1 - hx;
      let ax = hy * nz,
        ay = -hx * nz,
        az = hx * ny - hy * nx;
      const al = Math.hypot(ax, ay, az) || 1;
      ax /= al;
      ay /= al;
      az /= al;
      const bx = ny * az - nz * ay,
        by = nz * ax - nx * az,
        bz = nx * ay - ny * ax;
      const turn = hashUnit(i, seed) * Math.PI * 2;
      const cs = Math.cos(turn),
        sn = Math.sin(turn);
      const ox = hitAt[i * 3] + nx * eps,
        oy = hitAt[i * 3 + 1] + ny * eps,
        oz = hitAt[i * 3 + 2] + nz * eps;
      let open = 0;
      for (let r = 0; r < rays; r++) {
        const u = dirs[r * 3] * cs - dirs[r * 3 + 1] * sn;
        const v = dirs[r * 3] * sn + dirs[r * 3 + 1] * cs;
        const w = dirs[r * 3 + 2];
        if (
          !all.anyHit(
            ox,
            oy,
            oz,
            ax * u + bx * v + nx * w,
            ay * u + by * v + ny * w,
            az * u + bz * v + nz * w,
            dist,
          )
        )
          open++;
      }
      raw[i] = open / rays;
    }
    // the ray noise averaged over texels of the same chart and id
    const sm = Math.max(0, Math.round(oc.smooth ?? 1));
    occlusion = raw;
    if (sm > 0) {
      occlusion = new Float32Array(N);
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const i = y * S + x;
          if (!covered[i]) continue;
          const ch = layout.chartOf[tri[i]];
          let s = 0,
            w = 0;
          for (let dy = -sm; dy <= sm; dy++)
            for (let dx = -sm; dx <= sm; dx++) {
              const xx = x + dx,
                yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
              const j = yy * S + xx;
              if (!covered[j] || id[j] !== id[i]) continue;
              if (layout.chartOf[tri[j]] !== ch) continue;
              const k = Math.exp(-(dx * dx + dy * dy) / (sm * sm + 0.5));
              s += raw[j] * k;
              w += k;
            }
          occlusion[i] = w > 0 ? s / w : raw[i];
        }
    }
  }

  // features: texels off the low surface, in connected pieces per chart; width from the inside distance
  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++)
    if (covered[i] && Math.abs(height[i]) > featureM) mask[i] = 1;
  const dt = new Float32Array(N);
  for (let i = 0; i < N; i++) dt[i] = mask[i] ? 1e9 : 0;
  const R2 = Math.SQRT2;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (!mask[i]) continue;
      let d = dt[i];
      d = Math.min(d, x > 0 ? dt[i - 1] + 1 : 1);
      d = Math.min(d, y > 0 ? dt[i - S] + 1 : 1);
      d = Math.min(d, x > 0 && y > 0 ? dt[i - S - 1] + R2 : 1);
      d = Math.min(d, x < S - 1 && y > 0 ? dt[i - S + 1] + R2 : 1);
      dt[i] = d;
    }
  for (let y = S - 1; y >= 0; y--)
    for (let x = S - 1; x >= 0; x--) {
      const i = y * S + x;
      if (!mask[i]) continue;
      let d = dt[i];
      d = Math.min(d, x < S - 1 ? dt[i + 1] + 1 : 1);
      d = Math.min(d, y < S - 1 ? dt[i + S] + 1 : 1);
      d = Math.min(d, x < S - 1 && y < S - 1 ? dt[i + S + 1] + R2 : 1);
      d = Math.min(d, x > 0 && y < S - 1 ? dt[i + S - 1] + R2 : 1);
      dt[i] = d;
    }
  const lowNames = new Set(low.regions.map((r) => r.name));
  const comp = new Int32Array(N).fill(-1);
  const features: DetailFeature[] = [];
  const stack: number[] = [];
  for (let i0 = 0; i0 < N; i0++) {
    if (!mask[i0] || comp[i0] >= 0) continue;
    const ch = layout.chartOf[tri[i0]];
    const k = features.length;
    comp[i0] = k;
    stack.push(i0);
    let count = 0,
      maxD = 0,
      depth = 0;
    const at = [0, 0, 0];
    const names = new Map<number, number>();
    while (stack.length) {
      const i = stack.pop()!;
      count++;
      if (dt[i] > maxD) maxD = dt[i];
      if (Math.abs(height[i]) > depth) depth = Math.abs(height[i]);
      for (let a = 0; a < 3; a++) at[a] += hitAt[i * 3 + a];
      if (id[i] >= 0) names.set(id[i], (names.get(id[i]) ?? 0) + 1);
      const x = i % S,
        y = (i - x) / S;
      for (const j of [
        x > 0 ? i - 1 : -1,
        x < S - 1 ? i + 1 : -1,
        y > 0 ? i - S : -1,
        y < S - 1 ? i + S : -1,
      ]) {
        if (j < 0 || !mask[j] || comp[j] >= 0) continue;
        if (layout.chartOf[tri[j]] !== ch) continue;
        comp[j] = k;
        stack.push(j);
      }
    }
    // its name: the commonest detail face (one the low mesh does not have), else the commonest
    let name = "",
      best = -1,
      nameAny = "",
      bestAny = -1;
    for (const [r, c] of names) {
      const nm = high.regions[r].name;
      if (c > bestAny) {
        bestAny = c;
        nameAny = nm;
      }
      if (!lowNames.has(nm) && c > best) {
        best = c;
        name = nm;
      }
    }
    const width = Math.max(1, 2 * maxD - 1);
    features.push({
      name: name || nameAny || "(no face)",
      texels: count,
      width_texels: +width.toFixed(1),
      width_mm: +(width * texel_mm).toFixed(2),
      depth_mm: +(depth * 1000).toFixed(2),
      at_mm: at.map((v) => +((v / count) * 1000).toFixed(1)) as V3,
    });
  }
  // pieces of a few texels are seams and noise, not features
  const real = features.filter((f) => f.texels >= 4);
  let smallest: DetailFeature | null = null;
  for (const f of real)
    if (!smallest || f.width_texels < smallest.width_texels) smallest = f;
  const warnings: string[] = [];
  const thin = real.filter((f) => f.width_texels < 2);
  if (thin.length)
    warnings.push(
      `WARNING: ${thin.length} feature piece${thin.length === 1 ? " is" : "s are"} under two texels wide at ${Math.round(layout.density)} texels/m (narrowest ${smallest!.width_mm} mm, ${smallest!.name}): it will not read in the map; raise the density to at least ${Math.ceil((2 / smallest!.width_texels) * layout.density)} texels/m, or keep it as geometry`,
    );
  // keep as geometry: deeper than the limit, grouped by the statement (op) that made them
  const keepBy = new Map<string, { depth: number; count: number }>();
  for (const f of real) {
    if (!(f.depth_mm > keepMm)) continue;
    const op = opOfName(f.name);
    const g = keepBy.get(op) ?? { depth: 0, count: 0 };
    g.depth = Math.max(g.depth, f.depth_mm);
    g.count++;
    keepBy.set(op, g);
  }
  const keep = [...keepBy].map(([feature, g]) => ({
    feature,
    depth_mm: g.depth,
    count: g.count,
  }));

  // padding past the chart borders
  const pad = Math.max(0, Math.round(o.pad ?? 16));
  const src = padSources(covered, S, pad);
  padFrom(height, 1, src);
  padFrom(id, 1, src);
  if (occlusion) padFrom(occlusion, 1, src);
  for (let i = 0; i < N; i++) {
    const s = src[i];
    if (s < 0 || s === i) continue;
    normal[i * 4] = normal[s * 4];
    normal[i * 4 + 1] = normal[s * 4 + 1];
    normal[i * 4 + 2] = normal[s * 4 + 2];
  }

  const seconds = +((performance.now() - t0) / 1000).toFixed(2);
  const usedIds = new Set<number>();
  for (let i = 0; i < N; i++) if (covered[i] && id[i] >= 0) usedIds.add(id[i]);
  const detailNames = [...usedIds]
    .map((r) => high.regions[r].name)
    .filter((n) => !lowNames.has(n))
    .sort();
  const lines: string[] = [];
  lines.push(
    `bake detail: ${S} x ${S} texels at ${Math.round(layout.density)} texels/m (${texel_mm.toFixed(3)} mm a texel), ${nCovered} covered, ${noHit} with no hit within the cage of ${cage_mm} mm${noBody ? `, ${noBody} on low bodies with no high body` : ""}; largest distance ${(largest * 1000).toFixed(2)} mm, steepest ${steep.toFixed(0)} degrees; ${real.length} feature pieces, smallest ${smallest ? `${smallest.width_texels} texels (${smallest.width_mm} mm, ${smallest.name})` : "none"}; ${detailNames.length} detail faces as ids; ${seconds} s`,
  );
  if (noHit > nCovered * 0.01)
    lines.push(
      `${noHit} texels (${((100 * noHit) / Math.max(1, nCovered)).toFixed(1)} %) found no high surface: raise cage_mm above ${cage_mm} if the detail stands further off the plain body`,
    );
  if (typeof wallOpt === "number")
    lines.push(
      `cage inward kept to the stated wall of ${wallOpt} mm (a ray never bakes past the plain body's other side)`,
    );
  else if (roomIn || roomOut)
    lines.push(
      `cage kept within the plain body's room (wall_mm "measure", the default): ${roomIn} texels reach inward only to the wall's other side (thinner than ${cage_mm} mm), ${roomOut} outward only to the next plain surface; so a hollow body is not baked through its holes onto the far wall (wall_mm: false for the plain cage)`,
    );
  lines.push(
    `pairs: ${pairs.map((p) => `${p.low} <- ${p.high.join(", ") || "nothing"} (${p.how})`).join("; ")}`,
  );
  if (keep.length)
    lines.push(
      `keep as geometry (deeper than ${+keepMm.toFixed(2)} mm; a map does not notch the outline): ${keep.map((k) => `${k.feature} (${k.depth_mm} mm, ${k.count} piece${k.count === 1 ? "" : "s"})`).join(", ")}`,
    );
  lines.push(...warnings);
  lines.push(
    `maps: normal (glTF tangent space: X +u, Y toward -v, Z out), height in metres, ${occlusion ? `occlusion from the high surface (${Math.max(1, Math.round((o.occlusion || {}).rays ?? 16))} rays a texel)` : "no occlusion"}, id (high faces); the low surface's outline is unchanged`,
  );
  return {
    size: S,
    density: layout.density,
    normal,
    height,
    occlusion,
    id,
    idNames: high.regions.map((r) => r.name),
    detailNames,
    covered: nCovered,
    noHit,
    noBody,
    largest_mm: +(largest * 1000).toFixed(3),
    steepest: +steep.toFixed(1),
    features: real,
    smallest_texels: smallest ? smallest.width_texels : null,
    keep,
    pairs,
    warnings,
    seconds,
    from: "new",
    key,
    text: lines.join("\n"),
  };
}
