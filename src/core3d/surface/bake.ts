// Baked maps on a UV layout, our own (technology.md section 5a): region id, face id, position,
// normal (object space), occlusion (rays from each texel) and curvature (from the angles between
// faces: convex edges positive, concave negative). Seams are padded: every map is grown past the
// chart borders by `pad` texels, so a texture filtered at a border does not pick up the backdrop.

import { kernels } from "../backends/kernels.ts";
import type { Kernels } from "../backends/kernels.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { Bvh } from "./bvh.ts";
import { statedFrame } from "./normalmap.ts";
import { cover, padFrom, padSources } from "./raster.ts";
import { bodyOf } from "./select.ts";
import { topology } from "./topology.ts";
import type { Topology } from "./topology.ts";
import type { UVLayout } from "./unwrap.ts";

export interface BakeOptions {
  /**
   * Rays per texel (default 16), how far they look (metres, default a tenth of the model's
   * diagonal), one sample per `step` x `step` texels (default 1, 2 above 2048 texels), and `smooth`:
   * the ray noise averaged out over this many texels round each one (default 2; 0 keeps the raw
   * rays), only with texels of the same face and chart facing the same way, so creases stay sharp.
   * false: no occlusion map.
   */
  occlusion?:
    | { rays?: number; distance?: number; step?: number; smooth?: number }
    | false;
  curvature?: {
    /** How far from an edge the curvature reaches, millimetres (default 1.25: a 1.5 mm chamfer reads as edge, a 3 mm boss keeps a middle; at least one texel). */
    width_mm?: number;
    /** The same in metres (older form; `width_mm` wins). */
    radius?: number;
    /** Inside one face, edges folding less than this (degrees, default 15) are its tessellation and do not count. */
    inside?: number;
    /**
     * Facet edges of a faceted body: folds less than this (degrees, default 20) between facets of
     * one body (inside one face or between two of its faces) do not count, so a faceted form is not
     * lit at every facet border. 0 marks every fold over `inside`.
     */
    facets?: number;
  };
  /** Padding past chart borders, texels (default 16: the gaps between charts fill, so filtered and mipmapped textures do not pull in a neighbour). */
  pad?: number;
  /** Body owners from the recipe, for the region (body) map. */
  owners?: Map<string, string>;
  /** Seed of the ray directions (default 1). */
  seed?: number;
  /**
   * Stated corner normals (9 numbers per triangle, `look/shading.ts`) and their tangents (12 per
   * triangle, `cornerTangents`): the bake's normal, rays and tangent frame follow them. Without
   * them the normal is smooth inside each face and sharp across face borders, as before.
   */
  normals?: ArrayLike<number>;
  tangents?: ArrayLike<number>;
  /** The stated normals' key, carried on the bake (`Bake.shading`). */
  shading?: string;
}

export interface Bake {
  size: number;
  /** Per texel: 1 where a triangle covers its centre. */
  covered: Uint8Array;
  /** Per texel: 1 where a map has a value (covered or padding). */
  filled: Uint8Array;
  /** Per texel: triangle (nearest, in the padding), -1 outside. */
  tri: Int32Array;
  /** Per texel: face, the mesh's region index (-1 outside). */
  face: Int32Array;
  /** Per texel: body index into `bodies` (-1 outside). */
  region: Int32Array;
  bodies: string[];
  faceNames: string[];
  /** Metres, 3 per texel. */
  position: Float32Array;
  /** Unit, 3 per texel, object space; smooth inside a face, sharp across face borders. */
  normal: Float32Array;
  /** 1 open, 0 closed in. Empty when not baked. */
  occlusion: Float32Array;
  /** -1 (concave) to 1 (convex). */
  curvature: Float32Array;
  pad: number;
  ms: Record<string, number>;
  /** Triangles too thin to hold a texel centre (given one texel each). */
  thin: number;
  /** Texel centres in two triangles (0 for a valid layout). */
  overlaps: number;
  /** How the occlusion and curvature were baked: rays per texel, smoothing in texels, curvature reach in millimetres. */
  settings: { rays: number; smooth: number; curvature_mm: number };
  /** With stated normals: the tangent per texel (x, y, z, w), the frame maps are drawn in. */
  tangent?: Float32Array;
  /** With stated normals: their key. A map baked without it was made for the faces' own normals. */
  shading?: string;
}

/** Normals per triangle corner: averaged over the corner's neighbours in the same face within 50 degrees. */
export function cornerNormals(m: RegionMesh, topo: Topology): Float32Array {
  const T = m.triangles.length / 3;
  const R = m.regions.length;
  const acc = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const key = topo.weld[m.triangles[t * 3 + k]] * R + m.region[t];
      let a = acc.get(key);
      if (!a) acc.set(key, (a = [0, 0, 0]));
      for (let i = 0; i < 3; i++) a[i] += topo.normal[t * 3 + i] * topo.area[t];
    }
  const out = new Float32Array(T * 9);
  const cosLimit = Math.cos((50 * Math.PI) / 180);
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = acc.get(topo.weld[m.triangles[t * 3 + k]] * R + m.region[t])!;
      const l = Math.hypot(a[0], a[1], a[2]);
      const n = topo.normal.subarray(t * 3, t * 3 + 3);
      const ok =
        l > 0 && (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / l > cosLimit;
      for (let i = 0; i < 3; i++) out[t * 9 + k * 3 + i] = ok ? a[i] / l : n[i];
    }
  return out;
}

function hash(i: number, seed: number): number {
  let h = (i * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Texels per kernel call: about 15 MB of frames. */
const CHUNK = 131072;

/**
 * Writes the ray frame of texel `i` at `f[o..o+14]`: origin (lifted off the surface by `eps`),
 * normal, tangent a, bitangent b, and the cos and sin of the texel's turn. The sines and the
 * hypot are taken here, in JavaScript, for every kernel mode.
 */
function frameAt(
  f: Float64Array,
  o: number,
  i: number,
  position: Float32Array,
  normal: Float32Array,
  eps: number,
  seed: number,
): void {
  const px = position[i * 3],
    py = position[i * 3 + 1],
    pz = position[i * 3 + 2];
  const nx = normal[i * 3],
    ny = normal[i * 3 + 1],
    nz = normal[i * 3 + 2];
  // tangent frame: a = normalize(h x n), h = x axis (y axis when n is near x)
  const hx = Math.abs(nx) < 0.9 ? 1 : 0,
    hy = 1 - hx;
  let ax = hy * nz,
    ay = -hx * nz,
    az = hx * ny - hy * nx;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  const turn = hash(i, seed) * Math.PI * 2;
  f[o] = px + nx * eps;
  f[o + 1] = py + ny * eps;
  f[o + 2] = pz + nz * eps;
  f[o + 3] = nx;
  f[o + 4] = ny;
  f[o + 5] = nz;
  f[o + 6] = ax;
  f[o + 7] = ay;
  f[o + 8] = az;
  f[o + 9] = ny * az - nz * ay;
  f[o + 10] = nz * ax - nx * az;
  f[o + 11] = nx * ay - ny * ax;
  f[o + 12] = Math.cos(turn);
  f[o + 13] = Math.sin(turn);
}

/**
 * The occlusion bake's rays: per texel of `list`, how many of the directions `dirs` (3 numbers a
 * ray, in the texel's frame) hit nothing within `dist`. Runs on the kernels (native threads, or
 * WASM) when they load, else here; every mode gives the same counts. `k` overrides the process's
 * kernels (tests: null runs the TypeScript).
 */
export function occlusionOpen(
  bvh: Bvh,
  list: Int32Array,
  position: Float32Array,
  normal: Float32Array,
  dirs: Float64Array,
  eps: number,
  seed: number,
  dist: number,
  k: Kernels | null = kernels(),
  threads?: number,
): Uint32Array {
  const n = list.length;
  const open = new Uint32Array(n);
  const rays = dirs.length / 3;
  const frames = new Float64Array(Math.min(n, CHUNK) * 14);
  const tree = bvh.data();
  for (let c0 = 0; c0 < n; c0 += CHUNK) {
    const m = Math.min(CHUNK, n - c0);
    for (let j = 0; j < m; j++)
      frameAt(frames, j * 14, list[c0 + j], position, normal, eps, seed);
    if (k) {
      k.occlusion(
        tree,
        frames.subarray(0, m * 14),
        dirs,
        dist,
        open.subarray(c0, c0 + m),
        threads,
      );
      continue;
    }
    for (let j = 0; j < m; j++) {
      const o = j * 14;
      const ox = frames[o],
        oy = frames[o + 1],
        oz = frames[o + 2];
      const nx = frames[o + 3],
        ny = frames[o + 4],
        nz = frames[o + 5];
      const ax = frames[o + 6],
        ay = frames[o + 7],
        az = frames[o + 8];
      const bx = frames[o + 9],
        by = frames[o + 10],
        bz = frames[o + 11];
      const cs = frames[o + 12],
        sn = frames[o + 13];
      let opened = 0;
      for (let r = 0; r < rays; r++) {
        const u = dirs[r * 3] * cs - dirs[r * 3 + 1] * sn;
        const v = dirs[r * 3] * sn + dirs[r * 3 + 1] * cs;
        const w = dirs[r * 3 + 2];
        const dx = ax * u + bx * v + nx * w,
          dy = ay * u + by * v + ny * w,
          dz = az * u + bz * v + nz * w;
        if (!bvh.anyHit(ox, oy, oz, dx, dy, dz, dist)) opened++;
      }
      open[c0 + j] = opened;
    }
  }
  return open;
}

export function bake(
  m: RegionMesh,
  layout: UVLayout,
  opts: BakeOptions = {},
): Bake {
  const ms: Record<string, number> = {};
  let t0 = performance.now();
  const S = layout.size;
  const N = S * S;
  const topo = topology(m);
  // the coverage's weights are read by the position stage only: held in locals and dropped after
  // it, so they do not stay alive through occlusion, curvature and padding (8 bytes a texel)
  let w = null as { b1: Float32Array; b2: Float32Array } | null;
  const { tri, thin, overlaps } = ((c) => ((w = { b1: c.b1, b2: c.b2 }), c))(
    cover(layout),
  );
  const covered = new Uint8Array(N);
  for (let i = 0; i < N; i++) covered[i] = tri[i] >= 0 ? 1 : 0;
  const bodies = [
    ...new Set(m.regions.map((r) => bodyOf(r.name, opts.owners))),
  ].sort();
  const bodyIndex = new Map(bodies.map((b, i) => [b, i]));
  const bodyOfRegion = m.regions.map((r) =>
    bodyIndex.get(bodyOf(r.name, opts.owners))!,
  );
  ms.cover = performance.now() - t0;

  // position and normal
  t0 = performance.now();
  const position = new Float32Array(N * 3);
  const normal = new Float32Array(N * 3);
  const stated = opts.normals;
  if (stated && stated.length !== (m.triangles.length / 3) * 9)
    throw new Error(
      `bake: stated normals hold ${stated.length / 9} triangles, the mesh ${m.triangles.length / 3}; make them for this mesh (shadingNormals(mesh, spec))`,
    );
  const cn = stated ?? cornerNormals(m, topo);
  const tangent = stated && opts.tangents ? new Float32Array(N * 4) : undefined;
  const P = m.positions;
  const tr = m.triangles;
  for (let i = 0; i < N; i++) {
    const t = tri[i];
    if (t < 0) continue;
    const w1 = w!.b1[i],
      w2 = w!.b2[i],
      w0 = 1 - w1 - w2;
    const a = tr[t * 3] * 3,
      b = tr[t * 3 + 1] * 3,
      c = tr[t * 3 + 2] * 3;
    if (tangent) {
      const f = statedFrame(stated!, opts.tangents!, t, w0, w1, w2);
      for (let k = 0; k < 3; k++) {
        position[i * 3 + k] = P[a + k] * w0 + P[b + k] * w1 + P[c + k] * w2;
        normal[i * 3 + k] = f.n[k];
        tangent[i * 4 + k] = f.tg[k];
      }
      tangent[i * 4 + 3] = opts.tangents![t * 12 + 3] < 0 ? -1 : 1;
      continue;
    }
    let nl = 0;
    for (let k = 0; k < 3; k++) {
      position[i * 3 + k] = P[a + k] * w0 + P[b + k] * w1 + P[c + k] * w2;
      const n =
        cn[t * 9 + k] * w0 + cn[t * 9 + 3 + k] * w1 + cn[t * 9 + 6 + k] * w2;
      normal[i * 3 + k] = n;
      nl += n * n;
    }
    nl = Math.sqrt(nl) || 1;
    for (let k = 0; k < 3; k++) normal[i * 3 + k] /= nl;
  }
  w = null;
  ms.position = performance.now() - t0;

  // occlusion
  t0 = performance.now();
  const diag = Math.hypot(
    topo.max[0] - topo.min[0],
    topo.max[1] - topo.min[1],
    topo.max[2] - topo.min[2],
  );
  let occlusion = new Float32Array(0);
  if (opts.occlusion !== false) {
    const o = opts.occlusion ?? {};
    const rays = Math.max(1, Math.round(o.rays ?? 16));
    const dist = o.distance ?? diag / 10;
    const step = Math.max(1, Math.round(o.step ?? (S > 2048 ? 2 : 1)));
    if (!(dist > 0))
      throw new Error(
        `bake: occlusion distance ${dist} must be metres above 0`,
      );
    occlusion = new Float32Array(N);
    const bvh = new Bvh(m.positions, m.triangles);
    const eps = diag * 1e-5 + 1e-7;
    const seed = opts.seed ?? 1;
    // cosine-weighted directions on a spiral, turned per texel
    const dirs = new Float64Array(rays * 3);
    for (let r = 0; r < rays; r++) {
      const u = (r + 0.5) / rays;
      const rad = Math.sqrt(u);
      const phi = r * 2.399963229728653;
      dirs[r * 3] = rad * Math.cos(phi);
      dirs[r * 3 + 1] = rad * Math.sin(phi);
      dirs[r * 3 + 2] = Math.sqrt(1 - u);
    }
    // the texels that get rays: every covered one, or with step > 1 one per chart in each
    // step x step block (`from[i]`: the sample texel whose value texel i takes)
    let list: Int32Array;
    let from: Int32Array | null = null;
    if (step === 1) {
      let n = 0;
      for (let i = 0; i < N; i++) if (covered[i]) n++;
      list = new Int32Array(n);
      n = 0;
      for (let i = 0; i < N; i++) if (covered[i]) list[n++] = i;
    } else {
      from = new Int32Array(N).fill(-1);
      const picked: number[] = [];
      for (let by0 = 0; by0 < S; by0 += step)
        for (let bx0 = 0; bx0 < S; bx0 += step) {
          const done = new Map<number, number>();
          for (let y = by0; y < Math.min(S, by0 + step); y++)
            for (let x = bx0; x < Math.min(S, bx0 + step); x++) {
              const i = y * S + x;
              if (!covered[i]) continue;
              const ch = layout.chartOf[tri[i]];
              let v = done.get(ch);
              if (v === undefined) {
                v = i;
                done.set(ch, v);
                picked.push(i);
              }
              from[i] = v;
            }
        }
      list = Int32Array.from(picked);
    }
    const open = occlusionOpen(
      bvh,
      list,
      position,
      normal,
      dirs,
      eps,
      seed,
      dist,
    );
    const value = new Float32Array(N);
    for (let k = 0; k < list.length; k++) value[list[k]] = open[k] / rays;
    if (from === null) occlusion = value;
    else
      for (let i = 0; i < N; i++)
        if (from[i] >= 0) occlusion[i] = value[from[i]];
  }
  // the ray noise averaged out: a weighted mean over the texels round each one on the same face and
  // chart, facing the same way (normals within about 25 degrees)
  const smooth =
    opts.occlusion === false
      ? 0
      : Math.max(0, Math.round(opts.occlusion?.smooth ?? 2));
  if (smooth > 0 && occlusion.length) {
    const src = occlusion;
    const out = new Float32Array(N);
    const r = smooth;
    const wts: number[] = [];
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++)
        wts.push(Math.exp(-(dx * dx + dy * dy) / (0.5 * r * r + 0.5)));
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        if (!covered[i]) continue;
        const f = m.region[tri[i]],
          ch = layout.chartOf[tri[i]];
        const nx = normal[i * 3],
          ny = normal[i * 3 + 1],
          nz = normal[i * 3 + 2];
        let sw = 0,
          sv = 0,
          k = 0;
        for (let dy = -r; dy <= r; dy++)
          for (let dx = -r; dx <= r; dx++, k++) {
            const xx = x + dx,
              yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
            const j = yy * S + xx;
            if (
              !covered[j] ||
              m.region[tri[j]] !== f ||
              layout.chartOf[tri[j]] !== ch
            )
              continue;
            const d =
              nx * normal[j * 3] +
              ny * normal[j * 3 + 1] +
              nz * normal[j * 3 + 2];
            if (d < 0.9) continue;
            sw += wts[k];
            sv += wts[k] * src[j];
          }
        out[i] = sw > 0 ? sv / sw : src[i];
      }
    occlusion = out;
  }
  ms.occlusion = performance.now() - t0;

  // curvature from the edges between faces
  t0 = performance.now();
  const curvature = new Float32Array(N);
  const wmm = opts.curvature?.width_mm;
  if (wmm !== undefined && !(wmm > 0))
    throw new Error(
      `bake: curvature width_mm ${wmm} must be millimetres above 0`,
    );
  const radius =
    wmm !== undefined
      ? wmm / 1000
      : (opts.curvature?.radius ?? Math.max(0.00125, 1 / layout.density));
  if (!(radius > 0))
    throw new Error(`bake: curvature radius ${radius} must be metres above 0`);
  const facetAngle = ((opts.curvature?.facets ?? 20) * Math.PI) / 180;
  {
    const T = tr.length / 3;
    const segs: number[] = [];
    const ang: number[] = [];
    const minAngle = (2 * Math.PI) / 180;
    const tessAngle = ((opts.curvature?.inside ?? 15) * Math.PI) / 180;
    for (let t = 0; t < T; t++)
      for (let k = 0; k < 3; k++) {
        const q = topo.nb[t * 3 + k];
        if (q < t) continue; // each edge once (borders have q = -1)
        const d = topo.dihedral[t * 3 + k];
        if (Math.abs(d) < minAngle) continue;
        // inside one face, a small fold is the tessellation of a curved face, not an edge: summed
        // at its corners it would mark every vertex (dots along a cylinder)
        if (m.region[t] === m.region[q] && Math.abs(d) < tessAngle) continue;
        // in one body, a shallow fold is a facet border of one form (a faceted body), not an edge to wear
        if (
          Math.abs(d) < facetAngle &&
          bodyOfRegion[m.region[t]] === bodyOfRegion[m.region[q]]
        )
          continue;
        const a = tr[t * 3 + k] * 3,
          b = tr[t * 3 + ((k + 1) % 3)] * 3;
        segs.push(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2]);
        ang.push(d);
      }
    const E = ang.length;
    const cell = radius;
    const grid = new Map<number, number[]>();
    const key = (i: number, j: number, k: number) =>
      (Math.imul(i, 73856093) ^
        Math.imul(j, 19349663) ^
        Math.imul(k, 83492791)) |
      0;
    for (let e = 0; e < E; e++) {
      const len = Math.hypot(
        segs[e * 6 + 3] - segs[e * 6],
        segs[e * 6 + 4] - segs[e * 6 + 1],
        segs[e * 6 + 5] - segs[e * 6 + 2],
      );
      const n = Math.max(1, Math.ceil(len / (cell * 0.5)));
      let last = NaN;
      for (let s = 0; s <= n; s++) {
        const f = s / n;
        const x = segs[e * 6] + (segs[e * 6 + 3] - segs[e * 6]) * f;
        const y = segs[e * 6 + 1] + (segs[e * 6 + 4] - segs[e * 6 + 1]) * f;
        const z = segs[e * 6 + 2] + (segs[e * 6 + 5] - segs[e * 6 + 2]) * f;
        const k = key(
          Math.floor(x / cell),
          Math.floor(y / cell),
          Math.floor(z / cell),
        );
        if (k === last) continue;
        last = k;
        let l = grid.get(k);
        if (!l) grid.set(k, (l = []));
        if (l[l.length - 1] !== e) l.push(e);
      }
    }
    const mark = new Int32Array(E).fill(-1);
    const norm = Math.PI / 4;
    for (let i = 0; i < N; i++) {
      if (!covered[i]) continue;
      const x = position[i * 3],
        y = position[i * 3 + 1],
        z = position[i * 3 + 2];
      const ci = Math.floor(x / cell),
        cj = Math.floor(y / cell),
        ck = Math.floor(z / cell);
      let sum = 0;
      for (let di = -1; di <= 1; di++)
        for (let dj = -1; dj <= 1; dj++)
          for (let dk = -1; dk <= 1; dk++) {
            const l = grid.get(key(ci + di, cj + dj, ck + dk));
            if (!l) continue;
            for (const e of l) {
              if (mark[e] === i) continue;
              mark[e] = i;
              const ax = segs[e * 6],
                ay = segs[e * 6 + 1],
                az = segs[e * 6 + 2];
              const ex = segs[e * 6 + 3] - ax,
                ey = segs[e * 6 + 4] - ay,
                ez = segs[e * 6 + 5] - az;
              const L2 = ex * ex + ey * ey + ez * ez;
              let f =
                L2 > 0
                  ? ((x - ax) * ex + (y - ay) * ey + (z - az) * ez) / L2
                  : 0;
              f = f < 0 ? 0 : f > 1 ? 1 : f;
              const d = Math.hypot(
                x - ax - ex * f,
                y - ay - ey * f,
                z - az - ez * f,
              );
              if (d < radius) sum += ang[e] * (1 - d / radius);
            }
          }
      const c = sum / norm;
      curvature[i] = c > 1 ? 1 : c < -1 ? -1 : c;
    }
  }
  ms.curvature = performance.now() - t0;

  // ids and padding
  t0 = performance.now();
  const pad = Math.max(0, Math.round(opts.pad ?? 16));
  // one breadth-first pass finds each padded texel's source; every map copies from it
  const src = padSources(covered, S, pad);
  // padded in place: padding reads only filled texels (their source is themselves), so the copy
  // the map was padded from held the same values where it was read
  const triPad = tri;
  padFrom(triPad, 1, src);
  const face = new Int32Array(N).fill(-1);
  const region = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    const t = triPad[i];
    if (t < 0) continue;
    face[i] = m.region[t];
    region[i] = bodyOfRegion[m.region[t]];
  }
  const filled = padFrom(position, 3, src);
  padFrom(normal, 3, src);
  if (tangent) padFrom(tangent, 4, src);
  if (occlusion.length) padFrom(occlusion, 1, src);
  padFrom(curvature, 1, src);
  ms.pad = performance.now() - t0;
  return {
    size: S,
    covered,
    filled,
    tri: triPad,
    face,
    region,
    bodies,
    faceNames: m.regions.map((r) => r.name),
    position,
    normal,
    occlusion,
    curvature,
    pad,
    ms,
    thin,
    overlaps,
    settings: {
      rays:
        opts.occlusion === false
          ? 0
          : Math.max(1, Math.round(opts.occlusion?.rays ?? 16)),
      smooth,
      curvature_mm: +(radius * 1000).toFixed(3),
    },
    ...(tangent ? { tangent } : {}),
    ...(stated && opts.shading ? { shading: opts.shading } : {}),
  };
}

/** The reply line. */
export function bakeLine(b: Bake): string {
  const total = Object.values(b.ms).reduce((s, v) => s + v, 0);
  let cov = 0;
  for (let i = 0; i < b.covered.length; i++) cov += b.covered[i];
  const parts = Object.entries(b.ms)
    .map(([k, v]) => `${k} ${(v / 1000).toFixed(1)} s`)
    .join(", ");
  return `bake: ${b.size} x ${b.size} texels, ${cov} covered, ${b.bodies.length} bodies, ${b.faceNames.length} faces, padded ${b.pad} texels, ${(total / 1000).toFixed(1)} s (${parts})${b.occlusion.length ? `; occlusion ${b.settings.rays} rays a texel${b.settings.smooth ? `, smoothed over ${b.settings.smooth} texels` : ""}` : ", no occlusion"}; curvature reaches ${b.settings.curvature_mm} mm from an edge`;
}
