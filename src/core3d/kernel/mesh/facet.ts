// Faceting: a fine skin reduced to a facet budget, then flat shaded with a tone per facet.
//
// How borders and edges are kept:
// - Region borders are seams: every region gets its own copy of its border vertices, so the
//   reducer sees each border as two matching open borders and collapses both sides together.
//   A border vertex only ever collapses onto another vertex of the same border line, so the
//   border stays on its original line (it is thinned, never moved off it) and the rewelded
//   result stays closed. With `borders: "lock"` every border vertex stays.
// - Hard edges (the mesh's own and `lockedEdges`) have their vertices locked.
// - Planes stay planar: a vertex inside a planar region collapses onto a vertex of that region
//   or of its border, all in the plane.
// - Per-region budgets: a second pass reduces those regions alone with their border locked.
//
// `method` names the reduction. Only "quadric" (edge collapse by quadric error) is built; the
// field exists so a second method (for example planar regions with locked creases) can be added
// behind the same call, with the same options and stats.

import type { MeshLib } from "../../backends/mesh.ts";
import type { RegionMesh, Vec3 } from "./types.ts";
import { triNormal } from "./types.ts";
import { afterOp, refuseIfFrozen } from "./solid.ts";
import { checkMesh, weldMap } from "./validity.ts";
import type { ValidityReport } from "./validity.ts";
import { meshVolume } from "./query.ts";
import { seededFacet } from "./seeded.ts";
import type { SeededOptions, SeededReport } from "./seeded.ts";

export type FacetMethod = "quadric" | "seeded";

/** `method: "seeded"`: facets from seeds at a stated size (see `seeded.ts`). */
export interface SeededFacetOptions extends SeededOptions {
  method: "seeded";
}

export type FacetOptions = QuadricFacetOptions | SeededFacetOptions;

export interface QuadricFacetOptions {
  /** Total triangles wanted. */
  budget: number;
  /** Triangles per region name (reached when that region's border allows it). */
  regionBudgets?: Record<string, number>;
  /** Smallest facet size in metres (square root of twice the area); the budget drops until met. */
  minFacet?: number;
  method?: "quadric";
  /** "seam" (default): borders thinned along their line. "lock": every border vertex kept. */
  borders?: "seam" | "lock";
  /** More even triangles (the library's regularisation). Default false: larger, irregular facets. */
  regularize?: boolean;
  /** Extra edges kept sharp: pairs of vertex indices of the input. */
  lockedEdges?: ArrayLike<number>;
  /** Light direction for the facet tone (default from above, front, left). */
  light?: Vec3;
}

export interface FacetStats {
  method: FacetMethod;
  budget: number;
  triangles: number;
  regions: { name: string; got: number }[];
  /** Relative change of the enclosed volume. */
  volumeChange: number;
  /** Smallest facet size reached, metres. */
  smallestFacet: number;
  ms: number;
  /** Quadric method: rounds that locked the input round a fold or a doubled edge and reduced again (0: none needed). */
  foldRepairs?: number;
  /** Seeded method only: its full report. */
  seeded?: SeededReport;
}

export function facet(
  lib: MeshLib,
  input: RegionMesh,
  opts: FacetOptions,
): { mesh: RegionMesh; stats: FacetStats } {
  const t0 = performance.now();
  refuseIfFrozen("facet", input);
  if (opts.method === "seeded") {
    const { mesh, report } = seededFacet(input, opts);
    mesh.tone = facetTone(mesh, opts.light);
    const got = new Array(mesh.regions.length).fill(0);
    for (const r of mesh.region) got[r]++;
    return {
      mesh,
      stats: {
        method: "seeded",
        budget: 0,
        triangles: report.triangles,
        regions: mesh.regions.map((r, i) => ({ name: r.name, got: got[i] })),
        volumeChange: report.volumeRatio - 1,
        smallestFacet: Math.sqrt(2 * report.facetArea.smallest),
        ms: performance.now() - t0,
        seeded: report,
      },
    };
  }
  const method = opts.method ?? "quadric";
  if (method !== "quadric")
    throw new Error(
      `facet: method "${String(method)}" is not built; use "quadric" or "seeded".`,
    );
  if (!(opts.budget > 0))
    throw new Error(
      "facet: budget must be a number of triangles above 0, for example 600.",
    );

  const weld = weldMap(input);
  const T = input.triangles.length / 3;
  // one vertex copy per (welded vertex, region)
  const copyOf = new Map<number, number>();
  const home: number[] = []; // copy -> welded vertex
  const tris = new Uint32Array(T * 3);
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const w = weld[input.triangles[t * 3 + k]];
      const key = w * 65536 + input.region[t];
      let c = copyOf.get(key);
      if (c === undefined) {
        c = home.length;
        home.push(w);
        copyOf.set(key, c);
      }
      tris[t * 3 + k] = c;
    }
  const pos = new Float64Array(home.length * 3);
  home.forEach((w, c) => {
    for (let a = 0; a < 3; a++) pos[c * 3 + a] = input.positions[w * 3 + a];
  });
  const lockedWelded = new Uint8Array(input.positions.length / 3);
  const hard = [
    ...Array.from(input.hardEdges),
    ...Array.from(opts.lockedEdges ?? []),
  ].map((v) => weld[v]);
  for (const v of hard) lockedWelded[v] = 1;
  if (opts.borders === "lock") {
    const regionsAt = new Map<number, number>();
    for (let t = 0; t < T; t++)
      for (let k = 0; k < 3; k++) {
        const w = weld[input.triangles[t * 3 + k]];
        const r = regionsAt.get(w);
        if (r === undefined) regionsAt.set(w, input.region[t]);
        else if (r !== input.region[t]) lockedWelded[w] = 1;
      }
  }
  const lock = Uint8Array.from(home, (w) => lockedWelded[w]);
  const regionOf = Uint32Array.from(input.region);
  const fixed = opts.regionBudgets ?? {};
  const fixedIdx = input.regions
    .map((r, i) => (r.name in fixed ? i : -1))
    .filter((i) => i >= 0);

  const run = (budget: number) => {
    let out = lib.simplifyLocked(pos, tris, Math.max(4, budget), 1, lock, {
      regularize: !!opts.regularize,
    }).triangles;
    // regions with their own budget: reduce alone, border locked
    if (fixedIdx.length) {
      const regs = triRegions(out, tris, regionOf);
      const keep: number[] = [];
      const parts: Uint32Array[] = [];
      for (const r of fixedIdx) {
        const sub: number[] = [];
        regs.forEach(
          (rr, i) =>
            rr === r && sub.push(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]),
        );
        const want = fixed[input.regions[r].name];
        parts.push(
          sub.length / 3 > want
            ? lib.simplifyLocked(pos, Uint32Array.from(sub), want, 1, lock, {
                lockBorder: true,
                regularize: !!opts.regularize,
              }).triangles
            : Uint32Array.from(sub),
        );
      }
      regs.forEach(
        (rr, i) =>
          !fixedIdx.includes(rr) &&
          keep.push(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]),
      );
      out = Uint32Array.from([...keep, ...parts.flatMap((p) => Array.from(p))]);
    }
    return out;
  };

  // first run, then correct the budget for what the fixed regions gave back
  let target = opts.budget;
  let out = run(target);
  if (fixedIdx.length) {
    target += opts.budget - out.length / 3;
    out = run(target);
  }
  let smallest = minSize(pos, out);
  if (opts.minFacet)
    for (let i = 0; i < 12 && smallest < opts.minFacet && target > 8; i++) {
      target = Math.floor(target * 0.85);
      out = run(target);
      smallest = minSize(pos, out);
    }

  // The library's collapses can fold two triangles flat onto each other or leave an edge used
  // twice the same way. Such a collapse is refused by locking the input vertices round the
  // fault and reducing again; the lock grows each round. Faults the input already had are
  // left alone (counted from the input's own report when it has one).
  const inBad = input.check ? badCount(input.check) : 0;
  let mesh = assemble(out);
  let foldRepairs = 0;
  if (inBad === 0)
    for (let round = 0; round < 6; round++) {
      const rep = checkMesh(mesh, { listLimit: 1e6 });
      const faults = rep.faults.filter((f) => f.kind !== "floating");
      if (faults.length === 0) break;
      foldRepairs++;
      const reach = 1.5 * 2 ** round;
      const P = mesh.positions;
      for (const f of faults)
        for (const t of f.triangles) {
          const c = [0, 0, 0];
          let r = 0;
          for (let k = 0; k < 3; k++)
            for (let a = 0; a < 3; a++)
              c[a] += P[mesh.triangles[t * 3 + k] * 3 + a] / 3;
          for (let k = 0; k < 3; k++) {
            const v = mesh.triangles[t * 3 + k];
            r = Math.max(
              r,
              Math.hypot(
                P[v * 3] - c[0],
                P[v * 3 + 1] - c[1],
                P[v * 3 + 2] - c[2],
              ),
            );
          }
          const r2 = (reach * r) ** 2;
          for (let q = 0; q < home.length; q++) {
            const dx = pos[q * 3] - c[0];
            const dy = pos[q * 3 + 1] - c[1];
            const dz = pos[q * 3 + 2] - c[2];
            if (dx * dx + dy * dy + dz * dz <= r2) lock[q] = 1;
          }
        }
      out = run(target);
      smallest = minSize(pos, out);
      mesh = assemble(out);
    }
  mesh.tone = facetTone(mesh, opts.light);
  afterOp(mesh);
  const got = new Array(input.regions.length).fill(0);
  for (const r of mesh.region) got[r]++;
  const v0 = meshVolume(input);
  return {
    mesh,
    stats: {
      method,
      budget: opts.budget,
      triangles: mesh.region.length,
      regions: input.regions.map((r, i) => ({ name: r.name, got: got[i] })),
      volumeChange: v0 ? (meshVolume(mesh) - v0) / v0 : 0,
      smallestFacet: smallest,
      ms: performance.now() - t0,
      foldRepairs,
    },
  };

  function assemble(out: Uint32Array): RegionMesh {
    return reweld(input, out, tris, regionOf, home, hard);
  }
}

function badCount(c: ValidityReport): number {
  return (
    c.counts.open +
    c.counts.winding +
    c.counts["zero-area"] +
    c.counts["self-intersection"]
  );
}

/** Copies back to their welded vertex, renumbered; regions by the triangles' first copy. */
function reweld(
  input: RegionMesh,
  out: Uint32Array,
  tris: Uint32Array,
  regionOf: Uint32Array,
  home: number[],
  hard: number[],
): RegionMesh {
  const regs = triRegions(out, tris, regionOf);
  const map = new Int32Array(input.positions.length / 3).fill(-1);
  const P: number[] = [];
  const triOut: number[] = [];
  const regOut: number[] = [];
  for (let i = 0; i < out.length / 3; i++) {
    const w = [0, 1, 2].map((k) => home[out[i * 3 + k]]);
    if (w[0] === w[1] || w[1] === w[2] || w[0] === w[2]) continue;
    for (const v of w) {
      if (map[v] < 0) {
        map[v] = P.length / 3;
        P.push(
          input.positions[v * 3],
          input.positions[v * 3 + 1],
          input.positions[v * 3 + 2],
        );
      }
      triOut.push(map[v]);
    }
    regOut.push(regs[i]);
  }
  const edgeSet = new Set<string>();
  for (let t = 0; t < triOut.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = triOut[t + k];
      const b = triOut[t + ((k + 1) % 3)];
      edgeSet.add(a < b ? `${a},${b}` : `${b},${a}`);
    }
  const hardOut: number[] = [];
  for (let e = 0; e < hard.length; e += 2) {
    const a = map[hard[e]];
    const b = map[hard[e + 1]];
    if (a >= 0 && b >= 0 && edgeSet.has(a < b ? `${a},${b}` : `${b},${a}`))
      hardOut.push(Math.min(a, b), Math.max(a, b));
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(triOut),
    region: Uint32Array.from(regOut),
    regions: input.regions.map((r) => ({ ...r })),
    hardEdges: Uint32Array.from(hardOut),
  };
}

/** Region of each output triangle: a triangle's copies all belong to one region. */
function triRegions(
  out: Uint32Array,
  tris: Uint32Array,
  regionOf: Uint32Array,
): Uint32Array {
  let n = 0;
  for (let i = 0; i < tris.length; i++) n = Math.max(n, tris[i] + 1);
  const regionOfCopy = new Uint32Array(n);
  for (let i = 0; i < tris.length; i++)
    regionOfCopy[tris[i]] = regionOf[Math.floor(i / 3)];
  return Uint32Array.from(
    { length: out.length / 3 },
    (_, i) => regionOfCopy[out[i * 3]],
  );
}

/** Tone per facet: 0.5 + 0.5 * cos(angle to the light); flat per facet. */
export function facetTone(
  m: RegionMesh,
  light: Vec3 = [0.35, 0.8, 0.5],
): Float32Array {
  const l = Math.hypot(...light);
  const L = light.map((x) => x / l);
  const T = m.triangles.length / 3;
  const tone = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    const n = triNormal(m, t);
    const a = Math.hypot(...n) || 1;
    tone[t] = 0.5 + (0.5 * (n[0] * L[0] + n[1] * L[1] + n[2] * L[2])) / a;
  }
  return tone;
}

function minSize(P: Float64Array, list: Uint32Array): number {
  let best = Infinity;
  for (let i = 0; i < list.length; i += 3) {
    const [a, b, c] = [list[i], list[i + 1], list[i + 2]];
    const u = [
      P[b * 3] - P[a * 3],
      P[b * 3 + 1] - P[a * 3 + 1],
      P[b * 3 + 2] - P[a * 3 + 2],
    ];
    const w = [
      P[c * 3] - P[a * 3],
      P[c * 3 + 1] - P[a * 3 + 1],
      P[c * 3 + 2] - P[a * 3 + 2],
    ];
    const cr = Math.hypot(
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    );
    best = Math.min(best, Math.sqrt(cr));
  }
  return best;
}
