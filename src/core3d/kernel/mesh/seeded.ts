// Faceting from seeds: a closed dense skin becomes flat triangular facets of a stated size and
// unevenness, closed and valid by construction.
//
// Method, in order:
// 1. Kept lines first. Creases (dense edges sharper than `creaseDeg`), region borders, hard and
//    locked edges, stated `lines`, the symmetry cut and the loops of zones are chains of dense
//    edges. Corners are fixed where lines meet, end or turn. Each chain is resampled at the
//    local facet size into straight segments before any seed is placed.
// 2. Zones. Tubes along stated `axes` are built as rings of n corners at the axis stations,
//    joined by quads split by the shorter diagonal, capped by a fan at the tip. Stated `facets`
//    are one flat polygon over their corners. A zone's loop is a kept line whose only samples
//    are the zone's corners, so seeded facets and zones share those corners.
// 3. Size field: the stated size (per mesh, per region or a function), varied by smooth noise
//    for `uneven`, capped where a part between two kept lines is narrow (lines sampled at most
//    2.5 times the width) or where the body is thin without a kept line between its sides
//    (half the thickness), then graded so it changes by at most 0.4 m per metre.
// 4. Seeds: Poisson-disk sampling on the dense vertices off the lines, in seeded random order,
//    never nearer than 0.75 of the size to another seed or line sample and never nearer than
//    0.55 of the size to a kept line.
// 5. Cells: every dense vertex is given the nearest seed or line sample reachable without
//    crossing a kept line (a line vertex: its sample along its own line).
// 6. Contraction: every dense vertex is collapsed into its cell's seed, nearest first. Each
//    collapse is an edge collapse that passes the link condition (the mesh stays a closed
//    manifold) and leaves the final triangle facing the way the skin faced; one that fails
//    keeps that dense vertex as an extra corner. No repair runs afterwards.
// 7. Flips to the larger smallest angle (never across a kept line, never across a fold of more
//    than 25 degrees), and with onVertices false a few relaxation steps of the seed corners on
//    the skin, each kept only if no angle round it gets smaller.
// 8. With a symmetry plane the half on the + side is faceted and mirrored: mirror-exact.
//
// Every facet is one triangle, so it is flat by definition; coplanar neighbours read as one
// larger facet. The result is checked by the kernel's validity check; if it is not valid the
// call refuses and names the largest smaller size that gives a valid result.

import type { RegionMesh, Vec3 } from "./types.ts";
import { checkMesh, weldMap } from "./validity.ts";
import { meshVolume } from "./query.ts";
import { swapSide } from "./mirror.ts";
import {
  Heap,
  TriTree,
  add,
  angles3,
  dist,
  dot,
  ekey,
  len,
  minAngleOf,
  noise3,
  norm,
  pt,
  rng,
  scale,
  sub,
  triN,
} from "./seeded-util.ts";
import type { AxisSpec, FacetSpec, Work, Zone } from "./seeded-zones.ts";
import {
  boundaryLoops,
  buildAdj,
  cutHalf,
  facetZone,
  nearestVertex,
  snapPath,
  tubeZone,
} from "./seeded-zones.ts";
import { mendSlivers } from "./seeded-slivers.ts";
import { findTubes, fitBone, flatPart, regionAxis } from "./seeded-axes.ts";
import { faultyCaps, repairCaps } from "./seeded-caps.ts";
import type { CapNote } from "./seeded-caps.ts";
import type { TubeNote } from "./seeded-axes.ts";

export type { AxisSpec, FacetSpec } from "./seeded-zones.ts";
export type { TubeNote } from "./seeded-axes.ts";
export type { CapNote } from "./seeded-caps.ts";

export type SizeSpec = number | Record<string, number> | ((p: Vec3) => number);

export interface SeededOptions {
  /** Facet size in metres (typical edge): one number, per region name ("*" for the rest), or a function of position. */
  size: SizeSpec;
  /** 0 (even) .. 1 (sizes vary about 2.2 times up and down). Default 0.5. */
  uneven?: number;
  /** Seed for the random placement. Default 1. */
  seed?: number;
  /** Dense edges sharper than this (degrees) are kept as lines. Default 30. */
  creaseDeg?: number;
  /** Extra edges to keep: pairs of vertex indices of the input. */
  lockedEdges?: ArrayLike<number>;
  /** Named polylines on the surface kept as facet edges; their points are corners. */
  lines?: { name?: string; points: Vec3[] }[];
  /** Hand-stated facets (corners in order); built first, seeds fill between them. */
  facets?: FacetSpec[];
  /** Tubes faceted as rings round these axes (points, a bone to fit, or a region to find the axis in). */
  axes?: AxisSpec[];
  /** Find tube-like parts and their axes from the form. Default: on when no axis is stated. */
  findTubes?: boolean;
  /** "caps": rebuild fan caps of the input that cross the rest (flat or domed), reported in caps. Default: refuse and name them. */
  repair?: "caps";
  /** Mirror plane (true: x = 0). The result is mirror-exact. */
  symmetry?: boolean | { normal?: Vec3; offset?: number };
  /** true: every corner is a vertex of the input. Default false. */
  onVertices?: boolean;
  /** Angle the reply measures against, degrees. Default 12. */
  minAngle?: number;
  /** Light for the facet tone. */
  light?: Vec3;
}

export interface SeededReport {
  facets: number;
  triangles: number;
  /** Smallest angle of any triangle, degrees; and of triangles on a kept line. */
  smallestAngle: number;
  smallestAngleAtLines: number;
  /** Triangles with an angle under minAngle. */
  underMinAngle: number;
  /** Largest and mean distance to the input, metres. */
  deviation: { max: number; mean: number };
  volumeRatio: number;
  /** Facet areas (coplanar triangles joined), m². */
  facetArea: { smallest: number; median: number; largest: number };
  /** Size used, metres: smallest and largest over the surface. */
  sizeUsed: { smallest: number; largest: number };
  /** Places where the size was cut below the stated size (thin or narrow parts). */
  thin: { region: string; size: number; stated: number; reason: string }[];
  /** Dense vertices the contraction kept as extra corners (0 when every collapse passed). */
  guardKept: number;
  /** Tubes faceted by rings: stated, fitted to a bone, found in a region, or found from the form. */
  tubes: TubeNote[];
  /** Share of the skin's area in flat parts (0..1); at 0.95 and above the reply says the size does not change the look. */
  flatShare: number;
  /** Fan caps of the input rebuilt by repair: "caps". */
  caps: CapNote[];
  /** Sliver removal: edges flipped, corners merged, triangles still under minAngle. */
  slivers: {
    flips: number;
    merges: number;
    moves: number;
    splits: number;
    left: number;
  };
  seeds: number;
  lineSamples: number;
  zones: {
    name: string;
    kind: string;
    corners?: number;
    rings?: number;
    planarity?: number;
  }[];
  ms: number;
  message: string;
}

const CW = 2.5; // line spacing at most this times the width of a narrow part
const CT = 0.5; // size at most this times the thickness where no kept line separates the sides
const GRADE = 0.6; // size change per metre
const RHO = 0.75; // seed spacing over size
const FLINE = 0.55; // seed distance from a kept line over size
const TILT = Math.cos((75 * Math.PI) / 180);
const FLIP_DIHEDRAL = 25;

/** Facets a closed mesh from seeds. Throws with a size that works when the result would not be valid. */
export function seededFacet(
  input: RegionMesh,
  o: SeededOptions,
): { mesh: RegionMesh; report: SeededReport } {
  const t0 = performance.now();
  // an input that crosses itself cannot give a valid result: name the triangles, or rebuild
  // the fan caps involved when asked (never silently)
  let caps: CapNote[] = [];
  const full = checkMesh(input, { listLimit: 1e6 });
  if (full.counts["self-intersection"]) {
    const found = faultyCaps(input, full);
    if (o.repair === "caps" && found.length) {
      const fixed = repairCaps(input, full);
      caps = fixed.caps;
      input = fixed.mesh;
    }
    const again = caps.length ? checkMesh(input, { listLimit: 1e6 }) : full;
    if (again.counts["self-intersection"]) {
      const pairs = again.faults
        .filter((f) => f.kind === "self-intersection")
        .slice(0, 3)
        .map(
          (f) =>
            `triangles ${f.triangles.join(" and ")} at (${f.at.join(", ")}) m`,
        )
        .join("; ");
      const left = faultyCaps(input, again);
      throw new Error(
        `facet seeded: the input crosses itself in ${again.counts["self-intersection"]} places (${pairs}). ` +
          (left.length
            ? `${left.map((c) => `Triangles ${c.triangles[0]} to ${c.triangles[c.triangles.length - 1]} are a fan cap round vertex ${c.vertex} at (${c.at.join(", ")}) m with ${c.corners} corners`).join("; ")}. ` +
              (o.repair === "caps"
                ? 'repair "caps" found no flat or domed cap that stays clear; close that hole in the input.'
                : 'Call again with repair: "caps" to rebuild such caps flat or domed.')
            : "Fix the input first; the kernel's check lists every crossing."),
      );
    }
  }
  const first = attempt(input, o);
  first.report.caps = caps;
  if (caps.length)
    first.report.message += `; caps rebuilt: ${caps.map((c) => `vertex ${c.vertex} (${c.corners} corners) ${c.rebuilt}`).join(", ")}`;
  if (first.mesh.check?.ok) {
    first.report.ms = performance.now() - t0;
    return first;
  }
  const fault = first.mesh.check?.message ?? "not valid";
  // creases of an organic skin can tangle (eye and mouth corners): keep only sharper ones
  const cd = o.creaseDeg ?? 30;
  for (const more of [15, 30]) {
    if (cd + more > 75) break;
    let r: { mesh: RegionMesh; report: SeededReport } | null = null;
    try {
      r = attempt(input, { ...o, creaseDeg: cd + more });
    } catch {
      break;
    }
    if (!r.mesh.check?.ok) continue;
    const at = first.mesh.check?.faults[0]?.at;
    r.report.caps = caps;
    r.report.message +=
      `; creases kept from ${cd + more} deg, not ${cd}: at ${cd} they tangle` +
      (at ? ` near (${at.join(", ")}) m` : "") +
      " and the result crossed itself" +
      (caps.length
        ? `; caps rebuilt: ${caps.map((c) => `vertex ${c.vertex} (${c.corners} corners) ${c.rebuilt}`).join(", ")}`
        : "");
    r.report.ms = performance.now() - t0;
    return r;
  }
  for (const f of [0.7, 0.5, 0.35]) {
    let r: { mesh: RegionMesh } | null = null;
    try {
      r = attempt(input, { ...o, size: scaledSize(o.size, f) });
    } catch {
      break;
    }
    if (r.mesh.check?.ok)
      throw new Error(
        `facet seeded: at the stated size the result is not valid (${fault}). ${f} times the size works: call facet again with size ${describeSize(o.size, f)}.`,
      );
  }
  throw new Error(
    `facet seeded: the result is not valid at this size or down to 0.35 of it (${fault}). Check the input with the kernel's check, or state axes for thin tubes.`,
  );
}

function scaledSize(s: SizeSpec, f: number): SizeSpec {
  if (typeof s === "number") return s * f;
  if (typeof s === "function") return (p: Vec3) => s(p) * f;
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v * f]));
}

function describeSize(s: SizeSpec, f: number): string {
  if (typeof s === "number") return `${+(s * f).toFixed(4)} m`;
  if (typeof s === "function") return `${f} times the function`;
  return JSON.stringify(scaledSize(s, f));
}

interface Chain {
  verts: number[];
  closed: boolean;
  /** Only its end corners are samples (zone loops). */
  fixedOnly: boolean;
  kind: number;
}

const K_CREASE = 1;
const K_BORDER = 2;
const K_HARD = 4;
const K_LINE = 8;
const K_ZONE = 16;
const K_SYM = 32;

function attempt(
  input: RegionMesh,
  o: SeededOptions,
): { mesh: RegionMesh; report: SeededReport } {
  const t0 = performance.now();
  const uneven = Math.max(0, Math.min(1, o.uneven ?? 0.5));
  const seed = o.seed ?? 1;
  const creaseDeg = o.creaseDeg ?? 30;
  const minAngle = o.minAngle ?? 12;
  const onVertices = !!o.onVertices;

  // ---- 0. weld and check the input
  const pre = checkMesh(input, { skipSelfIntersection: true });
  if (pre.counts.open || pre.counts.winding || pre.counts["zero-area"])
    throw new Error(
      `facet seeded: the input must be closed and valid first: ${pre.message}.`,
    );
  const weld = weldMap(input);
  const compact = new Int32Array(input.positions.length / 3).fill(-1);
  let W: Work = { P: [], T: [], R: [] };
  for (let v = 0; v < weld.length; v++)
    if (weld[v] === v) {
      compact[v] = W.P.length / 3;
      W.P.push(
        input.positions[v * 3],
        input.positions[v * 3 + 1],
        input.positions[v * 3 + 2],
      );
    }
  const cid = (v: number) => compact[weld[v]];
  for (let t = 0; t < input.triangles.length / 3; t++) {
    W.T.push(
      cid(input.triangles[t * 3]),
      cid(input.triangles[t * 3 + 1]),
      cid(input.triangles[t * 3 + 2]),
    );
    W.R.push(input.region[t]);
  }
  const inputW: Work = { P: W.P.slice(), T: W.T.slice(), R: W.R.slice() };
  const inputTree = new TriTree(inputW.P, inputW.T);
  const keepPairs: number[] = [];
  for (const list of [input.hardEdges, o.lockedEdges ?? []])
    for (let i = 0; i + 1 < list.length; i += 2)
      keepPairs.push(cid(list[i]), cid(list[i + 1]));

  // edge length of the skin
  const lens: number[] = [];
  for (let t = 0; t < W.T.length / 3; t++)
    for (let k = 0; k < 3; k++)
      lens.push(
        dist(pt(W.P, W.T[t * 3 + k]), pt(W.P, W.T[t * 3 + ((k + 1) % 3)])),
      );
  lens.sort((a, b) => a - b);
  const h = lens[Math.floor(lens.length / 2)];
  const floor = 2 * h;

  const names = input.regions.map((r) => r.name);
  const sizeOf = sizeFunction(o.size, names);

  // ---- 1. symmetry: keep the + half
  let plane: { n: Vec3; d: number } | null = null;
  if (o.symmetry) {
    const s = o.symmetry === true ? {} : o.symmetry;
    plane = { n: norm(s.normal ?? [1, 0, 0]), d: s.offset ?? 0 };
    W = cutHalf(W, plane.n, plane.d, 0.2 * h);
    if (W.T.length === 0)
      throw new Error(
        "facet seeded: nothing on the + side of the symmetry plane.",
      );
  }

  // ---- 2. zones
  let adj = buildAdj(W);
  let tree = new TriTree(W.P, W.T);
  const zones: Zone[] = [];
  const taken = new Set<number>();
  const banned = new Uint8Array(W.P.length / 3);
  const tubes: TubeNote[] = [];
  const axisLength = (pts: Vec3[]) => {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    return L;
  };
  for (const ax of o.axes ?? []) {
    let spec: AxisSpec = ax;
    let note: TubeNote;
    if (!ax.points && ax.region !== undefined) {
      const ri = names.indexOf(ax.region);
      if (ri < 0)
        throw new Error(
          `facet seeded: axis region "${ax.region}" is not a region of the mesh (regions: ${names.slice(0, 6).join(", ")}).`,
        );
      const r = regionAxis(W, adj, h, ri, ax.region);
      spec = { ...ax, name: ax.name ?? ax.region, points: r.points };
      note = {
        name: spec.name as string,
        from: "region",
        length: r.length,
        radius: r.radius,
        points: r.points.length,
      };
    } else if (ax.bone && ax.points) {
      const pts = fitBone(W, adj, h, tree, ax.points, ax.name ?? "bone", taken);
      spec = { ...ax, points: pts };
      note = {
        name: ax.name ?? "bone",
        from: "bone",
        length: axisLength(pts),
        radius: 0,
        points: pts.length,
      };
    } else {
      if (!ax.points)
        throw new Error(
          `facet seeded: axis "${ax.name ?? "axis"}" needs points, or a region name to find its axis in.`,
        );
      note = {
        name: ax.name ?? "axis",
        from: "stated",
        length: axisLength(ax.points),
        radius: 0,
        points: ax.points.length,
      };
    }
    const z = tubeZone(W, tree, spec, (p) => sizeOf(p, 0), onVertices, taken);
    for (const t of z.remove) taken.add(t);
    zones.push(z);
    tubes.push(note);
  }
  for (const f of o.facets ?? []) {
    const z = facetZone(W, adj, tree, f, h, taken, banned);
    for (const t of z.remove) taken.add(t);
    zones.push(z);
  }
  // tubes found from the form when no axis is stated (or when asked); not on a body of flat
  // faces, whose prisms already read faceted
  if (
    o.findTubes ??
    (!(o.axes && o.axes.length) &&
      flatPart(
        W,
        adj,
        Array.from({ length: W.T.length / 3 }, (_, t) => t),
      ) < 0.95)
  ) {
    const found = findTubes(W, adj, h, taken);
    found.axes.forEach((ax, i) => {
      const note = found.notes[i];
      try {
        const z = tubeZone(W, tree, ax, (p) => sizeOf(p, 0), onVertices, taken);
        for (const t of z.remove) taken.add(t);
        zones.push(z);
      } catch (e) {
        note.skipped = (e as Error).message
          .replace(/^facet seeded: /, "")
          .split(";")[0];
      }
      tubes.push(note);
    });
  }
  if (taken.size) {
    const T: number[] = [];
    const R: number[] = [];
    for (let t = 0; t < W.T.length / 3; t++)
      if (!taken.has(t)) {
        T.push(W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]);
        R.push(W.R[t]);
      }
    W = { P: W.P, T, R };
  }
  // close every hole (symmetry cut, zones) with a temporary fan round an apex
  const loops = boundaryLoops(W);
  const nDense = W.P.length / 3;
  const isApex = new Uint8Array(nDense + loops.length);
  const fanStart = W.T.length / 3;
  const loopEdgeKind = new Map<number, number>();
  const fixedCorner = new Set<number>();
  for (const z of zones) for (const v of z.fixed) fixedCorner.add(v);
  const loopZone: number[] = [];
  for (const loop of loops) {
    let c: Vec3 = [0, 0, 0];
    for (const v of loop) c = add(c, pt(W.P, v));
    c = scale(c, 1 / loop.length);
    const apex = W.P.length / 3;
    W.P.push(c[0], c[1], c[2]);
    isApex[apex] = 1;
    const zi = zones.findIndex((z) => z.fixed.some((v) => loop.includes(v)));
    loopZone.push(zi);
    const isZone = zi >= 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      W.T.push(a, b, apex);
      W.R.push(-1);
      loopEdgeKind.set(ekey(a, b), isZone ? K_ZONE : K_SYM);
    }
  }
  const nV = W.P.length / 3;
  adj = buildAdj(W);
  const nT = W.T.length / 3;
  const isFan = (t: number) => t >= fanStart;
  const vtx = (v: number) => pt(W.P, v);
  const refN: Vec3[] = [];
  for (let t = 0; t < nT; t++)
    refN.push(norm(triN(W.P, W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2])));
  tree = new TriTree(
    W.P,
    W.T,
    Array.from({ length: fanStart }, (_, i) => i),
  );
  const inMesh = new Uint8Array(nV);
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) inMesh[W.T[t * 3 + k]] = 1;

  // ---- 3. kept edges
  const kept = new Map<number, number>();
  const mark = (a: number, b: number, k: number) => {
    const key = ekey(a, b);
    if (!adj.edgeTris.has(key)) return false;
    kept.set(key, (kept.get(key) ?? 0) | k);
    return true;
  };
  for (const [key, k] of loopEdgeKind) kept.set(key, k);
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180);
  const creaseKeys: number[] = [];
  for (const [key, ts] of adj.edgeTris) {
    if (ts.length !== 2 || isFan(ts[0]) || isFan(ts[1])) continue;
    if (W.R[ts[0]] !== W.R[ts[1]])
      kept.set(key, (kept.get(key) ?? 0) | K_BORDER);
    if (dot(refN[ts[0]], refN[ts[1]]) < cosCrease) creaseKeys.push(key);
  }
  // creases: drop short isolated bits (noise of the skin)
  {
    const cAdj = new Map<number, number[]>();
    for (const key of creaseKeys) {
      const a = Math.floor(key / 4194304);
      const b = key % 4194304;
      for (const [x, y] of [
        [a, b],
        [b, a],
      ]) {
        const l = cAdj.get(x);
        if (l) l.push(y);
        else cAdj.set(x, [y]);
      }
    }
    const seen = new Set<number>();
    for (const key of creaseKeys) {
      if (seen.has(key)) continue;
      const comp: number[] = [];
      const stack = [key];
      seen.add(key);
      while (stack.length) {
        const e = stack.pop() as number;
        comp.push(e);
        for (const v of [Math.floor(e / 4194304), e % 4194304])
          for (const w of cAdj.get(v) ?? []) {
            const k2 = ekey(v, w);
            if (!seen.has(k2)) {
              seen.add(k2);
              stack.push(k2);
            }
          }
      }
      let L = 0;
      let mid: Vec3 = [0, 0, 0];
      for (const e of comp) {
        const a = vtx(Math.floor(e / 4194304));
        const b = vtx(e % 4194304);
        L += dist(a, b);
        mid = a;
      }
      if (L >= 0.5 * sizeOf(mid, 0) || comp.length >= 6)
        for (const e of comp) kept.set(e, (kept.get(e) ?? 0) | K_CREASE);
    }
  }
  for (let i = 0; i < keepPairs.length; i += 2)
    mark(keepPairs[i], keepPairs[i + 1], K_HARD);
  const forced = new Set<number>(fixedCorner);
  const lineBan = new Uint8Array(nV);
  for (let v = 0; v < nV; v++) if (isApex[v]) lineBan[v] = 1;
  for (const z of zones) for (const v of z.fixed) lineBan[v] = 0;
  for (const ln of o.lines ?? []) {
    if (!ln.points || ln.points.length < 2)
      throw new Error(
        `facet seeded: line "${ln.name ?? "line"}" needs at least 2 points.`,
      );
    const ids = ln.points.map((p) => nearestVertex(W, tree, p));
    for (let i = 0; i + 1 < ids.length; i++) {
      const path = snapPath(W, adj, ids[i], ids[i + 1], h, lineBan);
      if (!path)
        throw new Error(
          `facet seeded: line "${ln.name ?? "line"}": no path between points ${i} and ${i + 1}.`,
        );
      for (let j = 0; j + 1 < path.length; j++)
        mark(path[j], path[j + 1], K_LINE);
    }
    for (const v of ids) forced.add(v);
  }

  // ---- 4. line graph, corners, chains
  const lineNb: number[][] = Array.from({ length: nV }, () => []);
  for (const key of kept.keys()) {
    const a = Math.floor(key / 4194304);
    const b = key % 4194304;
    lineNb[a].push(b);
    lineNb[b].push(a);
  }
  const onLine = (v: number) => lineNb[v].length > 0;
  const corner = new Uint8Array(nV);
  for (let v = 0; v < nV; v++)
    if (onLine(v) && (lineNb[v].length !== 2 || forced.has(v))) corner[v] = 1;
  // zone loops: their samples are exactly the zone corners
  for (const v of fixedCorner) corner[v] = 1;

  // size field first (corners by turning need the local size)
  const sBase = new Float64Array(nV).fill(Infinity);
  const regionsAt: number[][] = Array.from({ length: nV }, () => []);
  for (let t = 0; t < fanStart; t++)
    for (let k = 0; k < 3; k++) regionsAt[W.T[t * 3 + k]].push(W.R[t]);
  let sMed = 0;
  {
    const vals: number[] = [];
    for (let v = 0; v < nV; v++) {
      if (!inMesh[v] || isApex[v] || regionsAt[v].length === 0) continue;
      let s = Infinity;
      for (const r of new Set(regionsAt[v])) s = Math.min(s, sizeOf(vtx(v), r));
      sBase[v] = s;
      vals.push(s);
    }
    vals.sort((a, b) => a - b);
    sMed = vals[Math.floor(vals.length / 2)] ?? 1;
    if (vals.length && vals[0] < floor)
      throw new Error(
        `facet seeded: size ${+vals[0].toFixed(4)} m is finer than the skin allows (its edges are about ${+h.toFixed(4)} m); the smallest size that works is ${+floor.toFixed(4)} m, or mesh the skin finer.`,
      );
  }
  const nz = noise3(seed, 3 * sMed);
  const s = new Float64Array(nV).fill(Infinity);
  for (let v = 0; v < nV; v++)
    if (sBase[v] < Infinity)
      s[v] = sBase[v] * Math.exp(uneven * Math.log(2.2) * nz(vtx(v)));
  // zone loops: their spacing is the corner spacing
  for (const z of zones) {
    const f = z.fixed;
    for (let i = 0; i < f.length; i++) {
      const d = dist(vtx(f[i]), vtx(f[(i + 1) % f.length]));
      s[f[i]] = Math.min(s[f[i]], d);
      s[f[(i + 1) % f.length]] = Math.min(s[f[(i + 1) % f.length]], d);
    }
  }

  // turning corners on lines
  {
    const turn = new Float64Array(nV);
    for (let v = 0; v < nV; v++) {
      if (!onLine(v) || corner[v] || lineNb[v].length !== 2) continue;
      if (lineNb[v].some((x) => (kept.get(ekey(v, x)) ?? 0) & K_ZONE)) continue;
      const w = Math.max(2 * h, 0.3 * (s[v] < Infinity ? s[v] : sMed));
      const ends = lineNb[v].map((first) => walk(v, first, w));
      const a = sub(vtx(v), ends[0]);
      const b = sub(ends[1], vtx(v));
      const la = len(a);
      const lb = len(b);
      if (la === 0 || lb === 0) continue;
      turn[v] =
        (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))) * 180) /
        Math.PI;
    }
    for (let v = 0; v < nV; v++) {
      if (turn[v] < 40) continue;
      const w = Math.max(2 * h, 0.3 * (s[v] < Infinity ? s[v] : sMed));
      // local maximum within the window
      let isMax = true;
      for (const first of lineNb[v]) {
        let prev = v;
        let cur = first;
        let L = dist(vtx(v), vtx(cur));
        while (L < w && !corner[cur] && lineNb[cur].length === 2) {
          if (turn[cur] > turn[v] || (turn[cur] === turn[v] && cur < v)) {
            isMax = false;
            break;
          }
          const nx = lineNb[cur][0] === prev ? lineNb[cur][1] : lineNb[cur][0];
          prev = cur;
          cur = nx;
          L += dist(vtx(prev), vtx(cur));
        }
        if (!isMax) break;
      }
      if (isMax) corner[v] = 1;
    }
  }
  function walk(v: number, first: number, w: number): Vec3 {
    let prev = v;
    let cur = first;
    let L = dist(vtx(v), vtx(cur));
    while (L < w && !corner[cur] && lineNb[cur].length === 2) {
      const nx = lineNb[cur][0] === prev ? lineNb[cur][1] : lineNb[cur][0];
      prev = cur;
      cur = nx;
      L += dist(vtx(prev), vtx(cur));
    }
    return vtx(cur);
  }

  const chains: Chain[] = [];
  const chainOf = new Int32Array(nV).fill(-1);
  const posOnChain = new Int32Array(nV).fill(-1);
  {
    const usedEdge = new Set<number>();
    const make = (verts: number[], closed: boolean) => {
      let kind = 0;
      for (let i = 0; i + 1 < verts.length; i++)
        kind |= kept.get(ekey(verts[i], verts[i + 1])) ?? 0;
      const fixedOnly = (kind & K_ZONE) !== 0;
      const id = chains.length;
      chains.push({ verts, closed, fixedOnly, kind });
      verts.forEach((v, i) => {
        if (!corner[v]) {
          chainOf[v] = id;
          posOnChain[v] = i;
        }
      });
    };
    for (let c = 0; c < nV; c++) {
      if (!corner[c]) continue;
      for (const first of lineNb[c]) {
        if (usedEdge.has(ekey(c, first))) continue;
        const verts = [c];
        let prev = c;
        let cur = first;
        usedEdge.add(ekey(c, first));
        while (!corner[cur]) {
          verts.push(cur);
          const nx = lineNb[cur][0] === prev ? lineNb[cur][1] : lineNb[cur][0];
          usedEdge.add(ekey(cur, nx));
          prev = cur;
          cur = nx;
        }
        verts.push(cur);
        make(verts, false);
      }
    }
    // loops without a corner: start at their lowest vertex id
    for (let v = 0; v < nV; v++) {
      if (!onLine(v) || corner[v] || chainOf[v] >= 0) continue;
      corner[v] = 1;
      const verts = [v];
      let prev = v;
      let cur = lineNb[v][0];
      while (cur !== v) {
        verts.push(cur);
        const nx = lineNb[cur][0] === prev ? lineNb[cur][1] : lineNb[cur][0];
        prev = cur;
        cur = nx;
      }
      verts.push(v);
      make(verts, true);
    }
  }

  // ---- 5. size caps: narrow parts between lines, thin parts without a line between the sides
  const thinNotes = new Map<
    string,
    { size: number; stated: number; reason: string }
  >();
  const noteThin = (v: number, size: number, reason: string) => {
    if (!(size < 0.6 * sBase[v])) return;
    const r = regionsAt[v][0];
    const name = r !== undefined && r >= 0 ? names[r] : "(cut)";
    const prev = thinNotes.get(name);
    if (!prev || size < prev.size)
      thinNotes.set(name, { size, stated: sBase[v], reason });
  };
  // chart (part between kept lines) of each triangle
  const chart = new Int32Array(nT).fill(-1);
  {
    let id = 0;
    for (let t = 0; t < fanStart; t++) {
      if (chart[t] >= 0) continue;
      chart[t] = id;
      const stack = [t];
      while (stack.length) {
        const u = stack.pop() as number;
        for (let k = 0; k < 3; k++) {
          const key = ekey(W.T[u * 3 + k], W.T[u * 3 + ((k + 1) % 3)]);
          if (kept.has(key)) continue;
          for (const x of adj.edgeTris.get(key) ?? [])
            if (chart[x] < 0 && !isFan(x)) {
              chart[x] = id;
              stack.push(x);
            }
        }
      }
      id++;
    }
  }
  // width of narrow parts, measured from each line vertex across its part
  {
    const D = new Float64Array(nV).fill(Infinity);
    const src = new Int32Array(nV).fill(-1);
    const heap = new Heap();
    for (let v = 0; v < nV; v++)
      if (chainOf[v] >= 0) {
        D[v] = 0;
        src[v] = v;
        heap.push(0, v);
      }
    while (heap.size) {
      const v = heap.pop();
      if (heap.lastKey > D[v]) continue;
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (onLine(w) || isApex[w]) continue;
        const nd = D[v] + adj.el[i];
        if (nd < D[w]) {
          D[w] = nd;
          src[w] = src[v];
          heap.push(nd, w);
        }
      }
    }
    const chainLen = chains.map((c) => {
      let L = 0;
      for (let i = 0; i + 1 < c.verts.length; i++)
        L += dist(vtx(c.verts[i]), vtx(c.verts[i + 1]));
      return L;
    });
    const arc = new Float64Array(nV);
    chains.forEach((c) => {
      let L = 0;
      c.verts.forEach((v, i) => {
        if (i) L += dist(vtx(c.verts[i - 1]), vtx(v));
        if (chainOf[v] >= 0) arc[v] = L;
      });
    });
    const ends = chains.map((c) => [c.verts[0], c.verts[c.verts.length - 1]]);
    const adjacentChains = (a: number, b: number) =>
      ends[a].some((x) => ends[b].includes(x));
    const width = new Float64Array(nV).fill(Infinity);
    for (const [key] of adj.edgeTris) {
      const x = Math.floor(key / 4194304);
      const y = key % 4194304;
      if (kept.has(key)) continue;
      const a = src[x];
      const b = src[y];
      if (a < 0 || b < 0 || a === b) continue;
      const w = D[x] + D[y] + dist(vtx(x), vtx(y));
      const ca = chainOf[a];
      const cb = chainOf[b];
      let counts = false;
      if (ca !== cb) counts = !adjacentChains(ca, cb);
      else {
        let gap = Math.abs(arc[a] - arc[b]);
        if (chains[ca].closed) gap = Math.min(gap, chainLen[ca] - gap);
        counts = gap > 3 * w && gap > 2 * sBase[a];
      }
      if (!counts) continue;
      if (w < width[a]) width[a] = w;
      if (w < width[b]) width[b] = w;
    }
    for (let v = 0; v < nV; v++)
      if (width[v] < Infinity && CW * width[v] < s[v]) {
        s[v] = CW * width[v];
        noteThin(v, s[v], "narrow part between kept lines");
      }
  }
  // thickness where both sides belong to the same part (no kept line between them)
  for (let t = 0; t < fanStart; t++) {
    const a = W.T[t * 3];
    const b = W.T[t * 3 + 1];
    const c = W.T[t * 3 + 2];
    const cen = scale(add(add(vtx(a), vtx(b)), vtx(c)), 1 / 3);
    // the first wall the inward ray leaves the body through (not a dent of the skin next to it)
    const touches = (u: number) => {
      for (let k = 0; k < 3; k++) {
        const x = W.T[u * 3 + k];
        if (x === a || x === b || x === c) return true;
      }
      return false;
    };
    const dir = scale(refN[t], -1);
    const hit = tree.ray(
      cen,
      dir,
      1e-9,
      Infinity,
      (u) => u === t || touches(u) || dot(refN[u], dir) <= 0,
    );
    if (!hit || chart[hit.tri] !== chart[t]) continue;
    const cap = Math.max(floor, CT * hit.t);
    for (const v of [a, b, c])
      if (cap < s[v]) {
        s[v] = cap;
        noteThin(v, cap, "thin part (no kept line between its sides)");
      }
  }
  for (let v = 0; v < nV; v++) if (s[v] < floor) s[v] = floor;
  // grading
  {
    const heap = new Heap();
    for (let v = 0; v < nV; v++) if (s[v] < Infinity) heap.push(s[v], v);
    while (heap.size) {
      const v = heap.pop();
      if (heap.lastKey > s[v]) continue;
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (isApex[w]) continue;
        const ns = s[v] + GRADE * adj.el[i];
        if (ns < s[w]) {
          s[w] = ns;
          heap.push(ns, w);
        }
      }
    }
  }

  // ---- 6. resample the chains
  const isSample = new Uint8Array(nV);
  const label = new Int32Array(nV).fill(-1);
  const lineKey = new Float64Array(nV);
  for (let v = 0; v < nV; v++)
    if (corner[v]) {
      isSample[v] = 1;
      label[v] = v;
    }
  let lineSamples = 0;
  // a chain much shorter than the size between two corners: one corner merges into the other
  // (input lines that touch or cross twice within a fraction of a facet would leave slivers)
  const mergedInto = new Int32Array(nV).fill(-1);
  const findC = (x: number) => {
    while (mergedInto[x] >= 0) x = mergedInto[x];
    return x;
  };
  const mergeLen = new Float64Array(nV);
  for (const c of chains) {
    if (c.closed || c.fixedOnly) continue;
    const a0 = findC(c.verts[0]);
    const a1 = findC(c.verts[c.verts.length - 1]);
    if (a0 === a1) continue;
    let L = 0;
    for (let i = 0; i + 1 < c.verts.length; i++)
      L += dist(vtx(c.verts[i]), vtx(c.verts[i + 1]));
    if (L >= 0.3 * Math.min(s[a0], s[a1])) continue;
    // corners on the symmetry plane or a zone loop stay where they are
    const onLoop = (x: number) =>
      lineNb[x].some(
        (y) => ((kept.get(ekey(x, y)) ?? 0) & (K_SYM | K_ZONE)) !== 0,
      );
    const l0 = onLoop(a0);
    const l1 = onLoop(a1);
    const f0 = forced.has(a0) || (l0 && !l1);
    const f1 = forced.has(a1) || (l1 && !l0);
    if (f0 && f1) continue;
    const [keep, drop] = f1 ? [a1, a0] : [a0, a1];
    mergedInto[drop] = keep;
    mergeLen[drop] = L;
  }
  for (let v = 0; v < nV; v++)
    if (corner[v] && mergedInto[v] >= 0) {
      isSample[v] = 0;
      label[v] = findC(v);
      lineKey[v] = mergeLen[v];
    }
  for (const c of chains) {
    const V = c.verts;
    const arc: number[] = [0];
    const u: number[] = [0];
    for (let i = 1; i < V.length; i++) {
      const d = dist(vtx(V[i - 1]), vtx(V[i]));
      arc.push(arc[i - 1] + d);
      u.push(u[i - 1] + d / ((s[V[i - 1]] + s[V[i]]) / 2));
    }
    const U = u[u.length - 1];
    let N = c.fixedOnly ? 1 : Math.max(1, Math.round(U));
    if (c.closed) N = Math.max(N, 3);
    const idx: number[] = [0];
    let j = 1;
    for (let k = 1; k < N; k++) {
      const target = (U * k) / N;
      while (j < V.length - 1 && u[j] < target) j++;
      const pick = j > 1 && target - u[j - 1] < u[j] - target ? j - 1 : j;
      if (pick > idx[idx.length - 1] && pick < V.length - 1) idx.push(pick);
    }
    idx.push(V.length - 1);
    for (const i of idx) {
      if (findC(V[i]) !== V[i]) continue;
      if (!isSample[V[i]]) lineSamples++;
      isSample[V[i]] = 1;
      label[V[i]] = V[i];
    }
    for (let q = 0; q + 1 < idx.length; q++) {
      const i0 = idx[q];
      const i1 = idx[q + 1];
      const mid = (arc[i0] + arc[i1]) / 2;
      for (let i = i0 + 1; i < i1; i++) {
        const near = arc[i] <= mid ? i0 : i1;
        label[V[i]] = findC(V[near]);
        lineKey[V[i]] = Math.abs(arc[i] - arc[near]);
      }
    }
  }

  // ---- 7. seeds
  const rand = rng(seed * 7919 + 17);
  const dLine = new Float64Array(nV).fill(Infinity);
  {
    const heap = new Heap();
    for (let v = 0; v < nV; v++)
      if (onLine(v)) {
        dLine[v] = 0;
        heap.push(0, v);
      }
    while (heap.size) {
      const v = heap.pop();
      if (heap.lastKey > dLine[v]) continue;
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (isApex[w]) continue;
        const nd = dLine[v] + adj.el[i];
        if (nd < dLine[w]) {
          dLine[w] = nd;
          heap.push(nd, w);
        }
      }
    }
  }
  const dSeed = new Float64Array(nV).fill(Infinity);
  const stamp = new Int32Array(nV).fill(-1);
  const localD = new Float64Array(nV);
  let stampId = 0;
  const spread = (from: number) => {
    const id = stampId++;
    const heap = new Heap();
    stamp[from] = id;
    localD[from] = 0;
    heap.push(0, from);
    while (heap.size) {
      const v = heap.pop();
      const d = heap.lastKey;
      if (d > localD[v]) continue;
      if (d < dSeed[v]) dSeed[v] = d;
      if (d > RHO * 1.3 * s[v]) continue;
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (isApex[w]) continue;
        const nd = d + adj.el[i];
        if (stamp[w] !== id || nd < localD[w]) {
          stamp[w] = id;
          localD[w] = nd;
          heap.push(nd, w);
        }
      }
    }
  };
  for (let v = 0; v < nV; v++) if (isSample[v]) spread(v);
  const cand: number[] = [];
  for (let v = 0; v < nV; v++)
    if (inMesh[v] && !isApex[v] && !onLine(v)) cand.push(v);
  for (let i = cand.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [cand[i], cand[j]] = [cand[j], cand[i]];
  }
  const isSeed = new Uint8Array(nV);
  let seeds = 0;
  for (const v of cand) {
    const jitter = 1 + 0.2 * uneven * (2 * rand() - 1);
    if (dSeed[v] < RHO * s[v] * jitter) continue;
    if (dLine[v] < FLINE * s[v]) continue;
    isSeed[v] = 1;
    label[v] = v;
    seeds++;
    spread(v);
  }
  // a curved part between kept lines too small for a seed (a fan closing a hole, a dimple) would
  // be spanned from one of its line corners and cut through the skin next to it: it keeps the
  // vertex farthest from its lines as a corner
  {
    // a loop, not a spread: one argument per triangle overflows the stack on a whole craft
    let nC = 0;
    for (const c of chart) if (c + 1 > nC) nC = c + 1;
    const has = new Uint8Array(nC);
    const far = new Int32Array(nC).fill(-1);
    const nrm: Vec3[] = Array.from({ length: nC }, () => [0, 0, 0] as Vec3);
    const cen: Vec3[] = Array.from({ length: nC }, () => [0, 0, 0] as Vec3);
    const cnt = new Float64Array(nC);
    for (let t = 0; t < fanStart; t++) {
      const c = chart[t];
      if (c < 0) continue;
      nrm[c] = add(
        nrm[c],
        triN(W.P, W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]),
      );
      for (let k = 0; k < 3; k++) {
        const v = W.T[t * 3 + k];
        cen[c] = add(cen[c], vtx(v));
        cnt[c]++;
        if (isSeed[v]) has[c] = 1;
        if (
          !onLine(v) &&
          !isApex[v] &&
          (far[c] < 0 || dLine[v] > dLine[far[c]])
        )
          far[c] = v;
      }
    }
    const spreadOf = new Float64Array(nC);
    const off = new Float64Array(nC);
    for (let t = 0; t < fanStart; t++) {
      const c = chart[t];
      if (c < 0 || has[c] || far[c] < 0) continue;
      const n = norm(nrm[c]);
      const m = scale(cen[c], 1 / cnt[c]);
      for (let k = 0; k < 3; k++) {
        const p = vtx(W.T[t * 3 + k]);
        spreadOf[c] = Math.max(spreadOf[c], dist(p, m));
        off[c] = Math.max(off[c], Math.abs(dot(sub(p, m), n)));
      }
    }
    for (let c = 0; c < nC; c++) {
      if (has[c] || far[c] < 0 || !(off[c] > 0.15 * spreadOf[c])) continue;
      const v = far[c];
      isSeed[v] = 1;
      label[v] = v;
      seeds++;
    }
  }

  // ---- 8. cells: flood from seeds and line vertices, never across a kept line
  const key = new Float64Array(nV).fill(Infinity);
  const done = new Uint8Array(nV);
  const offOrder: number[] = [];
  {
    const heap = new Heap();
    for (let v = 0; v < nV; v++)
      if (isSeed[v]) {
        key[v] = 0;
        heap.push(0, v);
      }
    for (let v = 0; v < nV; v++) {
      if (!onLine(v)) continue;
      const S = label[v];
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (onLine(w) || isApex[w] || isSeed[w]) continue;
        const k = dist(vtx(w), vtx(S));
        if (k < key[w]) {
          key[w] = k;
          label[w] = S;
          heap.push(k, w);
        }
      }
    }
    while (heap.size) {
      const v = heap.pop();
      if (done[v] || heap.lastKey > key[v]) continue;
      done[v] = 1;
      if (!isSeed[v]) offOrder.push(v);
      const S = label[v];
      for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
        const w = adj.nb[i];
        if (done[w] || onLine(w) || isApex[w]) continue;
        const k = dist(vtx(w), vtx(S));
        if (k < key[w]) {
          key[w] = k;
          label[w] = S;
          heap.push(k, w);
        }
      }
    }
  }

  // ---- 9. contraction
  const T = Int32Array.from(W.T);
  const alive = new Uint8Array(nT).fill(1);
  const vt: number[][] = adj.vt.map((l) => l.slice());
  const finalized = new Uint8Array(nV);
  const into = new Int32Array(nV).map((_, i) => i);
  for (let v = 0; v < nV; v++)
    if (isSample[v] || isSeed[v] || isApex[v]) finalized[v] = 1;
  const dest = (x: number) => (finalized[x] ? x : label[x] >= 0 ? label[x] : x);
  const nbrs = (x: number) => {
    const out = new Set<number>();
    for (const t of vt[x])
      for (let k = 0; k < 3; k++) if (T[t * 3 + k] !== x) out.add(T[t * 3 + k]);
    return out;
  };
  const collapse = (v: number, S: number): boolean => {
    const both: number[] = [];
    for (const t of vt[v])
      if (T[t * 3] === S || T[t * 3 + 1] === S || T[t * 3 + 2] === S)
        both.push(t);
    if (both.length !== 2) return false;
    const opp = both.map((t) => {
      for (let k = 0; k < 3; k++)
        if (T[t * 3 + k] !== v && T[t * 3 + k] !== S) return T[t * 3 + k];
      return -1;
    });
    if (opp[0] === opp[1]) return false;
    const nv = nbrs(v);
    const ns = nbrs(S);
    let common = 0;
    for (const x of nv) if (ns.has(x)) common++;
    if (common !== 2 || !ns.has(opp[0]) || !ns.has(opp[1])) return false;
    // the final triangles must face the way the skin faced
    for (const t of vt[v]) {
      if (both.includes(t) || isFan(t)) continue;
      const y = [0, 1, 2].map((k) =>
        T[t * 3 + k] === v ? S : dest(T[t * 3 + k]),
      );
      if (y[0] === y[1] || y[1] === y[2] || y[0] === y[2]) continue;
      if (y.some((x) => isApex[x])) continue;
      const n = triN(W.P, y[0], y[1], y[2]);
      const l = len(n);
      if (l < 1e-14) return false;
      if (dot(n, refN[t]) / l < TILT) return false;
    }
    for (const t of both) {
      alive[t] = 0;
      for (let k = 0; k < 3; k++) {
        const x = T[t * 3 + k];
        if (x === v) continue;
        const l = vt[x];
        const i = l.indexOf(t);
        if (i >= 0) l.splice(i, 1);
      }
    }
    for (const t of vt[v]) {
      if (!alive[t]) continue;
      for (let k = 0; k < 3; k++) if (T[t * 3 + k] === v) T[t * 3 + k] = S;
      vt[S].push(t);
    }
    vt[v] = [];
    into[v] = S;
    return true;
  };
  // nearest first over lines and surface; a collapse that cannot pass yet waits for the
  // collapses round it and is tried again while any pass makes progress
  const pending: number[] = [];
  for (let v = 0; v < nV; v++) {
    if (finalized[v] || !inMesh[v]) continue;
    if (label[v] < 0 || label[v] === v) {
      finalized[v] = 1;
      continue;
    }
    pending.push(v);
  }
  const keyOf = (v: number) => (onLine(v) ? lineKey[v] : key[v]);
  pending.sort((a, b) => keyOf(a) - keyOf(b) || a - b);
  let work = pending;
  for (let pass = 0; pass < 50 && work.length; pass++) {
    const next: number[] = [];
    for (const v of work) if (!collapse(v, label[v])) next.push(v);
    if (next.length === work.length) break;
    work = next;
  }
  // what is left: any finalized neighbour (along its own line for a line vertex), else kept
  let guardKept = 0;
  for (let pass = 0; pass < 10 && work.length; pass++) {
    const next: number[] = [];
    for (const v of work) {
      let ok = false;
      for (const x of nbrs(v)) {
        if (!finalized[x] || isApex[x]) continue;
        if (onLine(v) && !kept.has(ekey(v, x))) continue;
        const keep = label[v];
        label[v] = x;
        ok = collapse(v, x);
        if (ok) break;
        label[v] = keep;
      }
      if (!ok) next.push(v);
    }
    if (next.length === work.length) break;
    work = next;
  }
  for (const v of work) {
    finalized[v] = 1;
    guardKept++;
  }
  const rep = (x: number) => {
    while (into[x] !== x) x = into[x];
    return x;
  };

  // ---- 10. assemble: seeded triangles, zone triangles
  let outT: number[] = [];
  let outR: number[] = [];
  const zoneTri: number[] = [];
  for (let t = 0; t < fanStart; t++)
    if (alive[t]) {
      outT.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
      outR.push(W.R[t]);
      zoneTri.push(0);
    }
  loops.forEach((loop, li) => {
    const zi = loopZone[li];
    if (zi < 0) return;
    const fin: number[] = [];
    for (const v of loop) {
      const r = rep(v);
      if (fin[fin.length - 1] !== r) fin.push(r);
    }
    while (fin.length > 1 && fin[0] === fin[fin.length - 1]) fin.pop();
    const tris = zones[zi].finish(fin);
    for (let i = 0; i < tris.length; i += 3) {
      outT.push(tris[i], tris[i + 1], tris[i + 2]);
      outR.push(zones[zi].region);
      zoneTri.push(1);
    }
  });
  let keptOut = new Set<number>();
  for (const [k2] of kept) {
    const a = rep(Math.floor(k2 / 4194304));
    const b = rep(k2 % 4194304);
    if (a !== b && !isApex[a] && !isApex[b]) keptOut.add(ekey(a, b));
  }
  const P = W.P.slice();

  // ---- 11. flips and relaxation
  const movable = new Uint8Array(P.length / 3);
  if (!onVertices)
    for (let v = 0; v < nV; v++) if (isSeed[v] && rep(v) === v) movable[v] = 1;
  flipPass(P, outT, keptOut, zoneTri);
  if (!onVertices) {
    for (let it = 0; it < 3; it++) {
      relax(P, outT, movable, tree, s);
      flipPass(P, outT, keptOut, zoneTri);
    }
  }

  // ---- 11b. slivers: flips and merges under the angle limit (kept only if the result is valid)
  const fixedOut = new Uint8Array(P.length / 3);
  // line ends and junctions, stated points, zone corners and plane corners never move; a corner
  // where one line only turns may slide along that line
  for (let v = 0; v < nV; v++)
    if (
      isApex[v] ||
      forced.has(v) ||
      (corner[v] &&
        mergedInto[v] < 0 &&
        (lineNb[v].length !== 2 ||
          lineNb[v].some(
            (y) => ((kept.get(ekey(v, y)) ?? 0) & (K_SYM | K_ZONE)) !== 0,
          )))
    )
      fixedOut[v] = 1;
  const chainsByEnds = new Map<number, number[]>();
  const chainsAtCorner = new Map<number, number[]>();
  chains.forEach((c, i) => {
    const e0 = c.verts[0];
    const e1 = c.verts[c.verts.length - 1];
    const key = ekey(e0, e1);
    const l = chainsByEnds.get(key);
    if (l) l.push(i);
    else chainsByEnds.set(key, [i]);
    for (const e of new Set([e0, e1])) {
      const m = chainsAtCorner.get(e);
      if (m) m.push(i);
      else chainsAtCorner.set(e, [i]);
    }
  });
  const plain = {
    T: outT.slice(),
    R: outR.slice(),
    Z: zoneTri.slice(),
    K: new Set(keptOut),
    P: P.slice(),
  };
  const slivers = mendSlivers(
    P,
    outT,
    outR,
    zoneTri,
    keptOut,
    fixedOut,
    minAngle,
    {
      // a line corner slides to dense vertices of its own chain, between its line neighbours
      along: (v, a, b) => {
        const out: Vec3[] = [];
        const list =
          chainOf[v] >= 0 ? [chainOf[v]] : (chainsAtCorner.get(v) ?? []);
        for (const c of list) {
          const V = chains[c].verts;
          if (chains[c].fixedOnly) continue;
          const step = chains[c].closed ? V.length - 1 : V.length;
          for (const i0 of [V.indexOf(v), V.lastIndexOf(v)])
            for (const dir of [-1, 1]) {
              if (i0 < 0) continue;
              for (let j = 1; j < V.length; j++) {
                let i = i0 + dir * j;
                if (chains[c].closed) i = ((i % step) + step) % step;
                if (i < 0 || i >= V.length) break;
                const w = V[i];
                if (w === v || w === a || w === b || corner[w] || isSample[w])
                  break;
                out.push(pt(W.P, w));
              }
            }
        }
        // at most 12 places, evenly picked
        if (out.length <= 12) return out;
        return Array.from(
          { length: 12 },
          (_, i) => out[Math.floor((i * out.length) / 12)],
        );
      },
      split: (a, b) => {
        const cands = new Set<number>();
        if (chainOf[a] >= 0) cands.add(chainOf[a]);
        if (chainOf[b] >= 0) cands.add(chainOf[b]);
        for (const c of chainsByEnds.get(ekey(a, b)) ?? []) cands.add(c);
        for (const c of cands) {
          const ch = chains[c];
          if (ch.fixedOnly) continue;
          const V = ch.closed ? ch.verts.slice(0, -1) : ch.verts;
          const ia = V.indexOf(a);
          const ib = V.indexOf(b);
          if (ia < 0 || ib < 0) continue;
          const lo = Math.min(ia, ib);
          const hi = Math.max(ia, ib);
          let run = V.slice(lo, hi + 1);
          const blocked = (r: number[]) =>
            r.slice(1, -1).some((v) => isSample[v] || corner[v]);
          if (blocked(run) && ch.closed)
            run = [...V.slice(hi), ...V.slice(0, lo + 1)];
          if (run.length < 3 || blocked(run)) continue;
          let L = 0;
          const arc = [0];
          for (let i = 1; i < run.length; i++)
            arc.push((L += dist(pt(W.P, run[i - 1]), pt(W.P, run[i]))));
          let best = -1;
          let bd = Infinity;
          for (let i = 1; i + 1 < run.length; i++) {
            const d = Math.abs(arc[i] - L / 2);
            if (d < bd) {
              bd = d;
              best = run[i];
            }
          }
          return best;
        }
        return -1;
      },
      onSkin: (_v, p) => {
        const hit = onVertices ? null : tree.closest(p);
        if (!hit) return null;
        return onVertices ? null : hit.point;
      },
    },
  );
  let built = build(outT, outR, zoneTri, keptOut);
  if (
    !built.mesh.check?.ok &&
    slivers.flips + slivers.merges + slivers.moves + slivers.splits > 0
  ) {
    P.length = plain.P.length;
    for (let i = 0; i < P.length; i++) P[i] = plain.P[i];
    built = build(plain.T, plain.R, plain.Z, plain.K);
    slivers.flips = 0;
    slivers.merges = 0;
    slivers.moves = 0;
    slivers.splits = 0;
  }
  const { mesh, map } = built;
  keptOut = built.keptOut;

  function build(
    outT: number[],
    outR: number[],
    zoneTri: number[],
    keptOut: Set<number>,
  ): {
    mesh: RegionMesh;
    map: Int32Array;
    keptOut: Set<number>;
  } {
    // ---- 12. mirror
    const regions = input.regions.map((r) => ({ ...r }));
    if (plane) {
      const n0 = P.length / 3;
      const used = new Uint8Array(n0);
      for (const v of outT) used[v] = 1;
      const mirror = new Int32Array(n0).fill(-1);
      const onPlane = (v: number) =>
        Math.abs(dot(pt(P, v), plane.n) - plane.d) < 1e-12;
      for (let v = 0; v < n0; v++) {
        if (!used[v]) continue;
        if (onPlane(v)) {
          mirror[v] = v;
          continue;
        }
        const p = pt(P, v);
        const sd = dot(p, plane.n) - plane.d;
        const q = sub(p, scale(plane.n, 2 * sd));
        for (let a = 0; a < 3; a++)
          if (Math.abs(plane.n[a]) === 1)
            q[a] = 2 * plane.d * plane.n[a] - p[a];
        mirror[v] = P.length / 3;
        P.push(q[0], q[1], q[2]);
      }
      const byName = new Map(regions.map((r, i) => [r.name, i]));
      const nTri = outT.length / 3;
      for (let t = 0; t < nTri; t++) {
        outT.push(
          mirror[outT[t * 3]],
          mirror[outT[t * 3 + 2]],
          mirror[outT[t * 3 + 1]],
        );
        const nm = swapSide(regions[outR[t]].name);
        let r = byName.get(nm);
        if (r === undefined) {
          r = regions.length;
          regions.push({ name: nm, op: regions[outR[t]].op });
          byName.set(nm, r);
        }
        outR.push(r);
        zoneTri.push(zoneTri[t]);
      }
      const kk = [...keptOut];
      for (const k2 of kk) {
        const a = mirror[Math.floor(k2 / 4194304)];
        const b = mirror[k2 % 4194304];
        if (a >= 0 && b >= 0) keptOut.add(ekey(a, b));
      }
    }

    // ---- 13. compact and build the mesh
    const map = new Int32Array(P.length / 3).fill(-1);
    const Pout: number[] = [];
    for (const v of outT)
      if (map[v] < 0) {
        map[v] = Pout.length / 3;
        Pout.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      }
    outT = outT.map((v) => map[v]);
    const hard: number[] = [];
    for (const k2 of keptOut) {
      const a = map[Math.floor(k2 / 4194304)];
      const b = map[k2 % 4194304];
      if (a >= 0 && b >= 0) hard.push(Math.min(a, b), Math.max(a, b));
    }
    // only edges that exist
    const edgeSet = new Set<number>();
    for (let t = 0; t < outT.length; t += 3)
      for (let k = 0; k < 3; k++)
        edgeSet.add(ekey(outT[t + k], outT[t + ((k + 1) % 3)]));
    const hardOut: number[] = [];
    for (let i = 0; i < hard.length; i += 2)
      if (edgeSet.has(ekey(hard[i], hard[i + 1])))
        hardOut.push(hard[i], hard[i + 1]);
    outR = outR.slice();
    const mesh: RegionMesh = {
      positions: Float64Array.from(Pout),
      triangles: Uint32Array.from(outT),
      region: Uint32Array.from(outR),
      regions,
      hardEdges: Uint32Array.from(hardOut),
    };
    mesh.check = checkMesh(mesh);
    return { mesh, map, keptOut };
  }

  // ---- 14. report
  const report = measure(
    mesh,
    input,
    inputTree,
    minAngle,
    edgesOfKept(keptOut, map),
  );
  let sLo = Infinity;
  let sHi = 0;
  for (let v = 0; v < nV; v++)
    if (s[v] < Infinity && inMesh[v] && !isApex[v]) {
      sLo = Math.min(sLo, s[v]);
      sHi = Math.max(sHi, s[v]);
    }
  const thin = [...thinNotes].map(([region, x]) => ({
    region,
    size: +x.size.toFixed(4),
    stated: +x.stated.toFixed(4),
    reason: x.reason,
  }));
  // share of the skin in flat faces: neighbouring triangles within 1 degree of one plane, in
  // groups of at least 0.5 % of the area
  let flatShare = 0;
  {
    const parent = new Int32Array(fanStart).map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) x = parent[x] = parent[parent[x]];
      return x;
    };
    const cosFlat = Math.cos(Math.PI / 180);
    for (const [, ts] of adj.edgeTris) {
      if (ts.length !== 2 || isFan(ts[0]) || isFan(ts[1])) continue;
      if (dot(refN[ts[0]], refN[ts[1]]) >= cosFlat)
        parent[find(ts[0])] = find(ts[1]);
    }
    const area = new Map<number, number>();
    let all = 0;
    for (let t = 0; t < fanStart; t++) {
      const a = len(triN(W.P, W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2])) / 2;
      all += a;
      const r = find(t);
      area.set(r, (area.get(r) ?? 0) + a);
    }
    for (const a of area.values()) if (a >= 0.005 * all) flatShare += a;
    flatShare = all ? flatShare / all : 0;
  }
  const full: SeededReport = {
    ...report,
    sizeUsed: { smallest: sLo, largest: sHi },
    thin,
    guardKept,
    tubes,
    caps: [],
    flatShare,
    slivers,
    seeds,
    lineSamples,
    zones: zones.map((z) => ({
      name: z.name,
      kind: z.kind,
      ...(z.corners ? { corners: z.corners, rings: z.rings } : {}),
      ...(z.planarity !== undefined ? { planarity: z.planarity } : {}),
    })),
    ms: performance.now() - t0,
    message: "",
  };
  full.message =
    (flatShare >= 0.95
      ? `The form is made of flat faces (${Math.round(flatShare * 100)} % of its area): the size only changes how they are split into triangles, not the look.\n`
      : "") +
    `${full.facets} facets, ${full.triangles} triangles; smallest angle ${full.smallestAngle.toFixed(1)} deg ` +
    `(${full.smallestAngleAtLines.toFixed(1)} on kept lines); deviation max ${(full.deviation.max * 1000).toFixed(1)} mm, ` +
    `mean ${(full.deviation.mean * 1000).toFixed(1)} mm; volume ratio ${full.volumeRatio.toFixed(3)}; ` +
    `${mesh.check?.ok ? "valid" : mesh.check?.message}` +
    (tubes.length
      ? `; tubes: ${tubes.map((x) => `${x.name} (${x.from}${x.skipped ? `, not used: ${x.skipped}` : ""})`).join(", ")}`
      : "") +
    (thin.length
      ? `; size cut on ${thin.map((x) => `${x.region} to ${x.size} m`).join(", ")}`
      : "");
  return { mesh, report: full };
}

function edgesOfKept(keptOut: Set<number>, map: Int32Array): Set<number> {
  const out = new Set<number>();
  for (const k2 of keptOut) {
    const a = map[Math.floor(k2 / 4194304)];
    const b = map[k2 % 4194304];
    if (a >= 0 && b >= 0) out.add(ekey(a, b));
  }
  return out;
}

function sizeFunction(
  spec: SizeSpec,
  names: string[],
): (p: Vec3, region: number) => number {
  const check = (x: number, where: string) => {
    if (!(x > 0) || !Number.isFinite(x))
      throw new Error(
        `facet seeded: size ${where} must be a number of metres above 0, for example 0.3.`,
      );
    return x;
  };
  if (typeof spec === "number") {
    check(spec, "");
    return () => spec;
  }
  if (typeof spec === "function")
    return (p) =>
      check(spec(p), `at (${p.map((x) => x.toFixed(3)).join(", ")})`);
  const missing = names.filter((n) => !(n in spec) && !("*" in spec));
  if (missing.length)
    throw new Error(
      `facet seeded: no size for region ${missing.slice(0, 4).join(", ")}; add them or a "*" entry for the rest.`,
    );
  for (const [k, v] of Object.entries(spec)) check(v, `of "${k}"`);
  return (_p, r) =>
    r >= 0 && names[r] in spec ? spec[names[r]] : (spec["*"] ?? spec[names[0]]);
}

/** Flips edges to the larger smallest angle; never kept edges, zone triangles, or across folds. */
function flipPass(
  P: number[],
  T: number[],
  kept: Set<number>,
  zoneTri: number[],
): number {
  const nT = T.length / 3;
  const edgeTris = new Map<number, number[]>();
  const add2 = (t: number) => {
    for (let k = 0; k < 3; k++) {
      const key = ekey(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      const l = edgeTris.get(key);
      if (l) l.push(t);
      else edgeTris.set(key, [t]);
    }
  };
  const remove2 = (t: number) => {
    for (let k = 0; k < 3; k++) {
      const key = ekey(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      const l = edgeTris.get(key);
      if (!l) continue;
      const i = l.indexOf(t);
      if (i >= 0) l.splice(i, 1);
      if (l.length === 0) edgeTris.delete(key);
    }
  };
  for (let t = 0; t < nT; t++) add2(t);
  const cosFold = Math.cos((FLIP_DIHEDRAL * Math.PI) / 180);
  const triMin = (a: number, b: number, c: number) =>
    minAngleOf(pt(P, a), pt(P, b), pt(P, c));
  let flips = 0;
  const limit = 20 * nT;
  let changed = true;
  while (changed && flips < limit) {
    changed = false;
    for (const [key, ts] of [...edgeTris]) {
      if (ts.length !== 2 || kept.has(key)) continue;
      const [t1, t2] = ts;
      if (zoneTri[t1] || zoneTri[t2]) continue;
      const a = Math.floor(key / 4194304);
      const b = key % 4194304;
      // orient: t1 has a -> b
      let x1 = t1;
      let x2 = t2;
      const has = (t: number, p: number, q: number) => {
        for (let k = 0; k < 3; k++)
          if (T[t * 3 + k] === p && T[t * 3 + ((k + 1) % 3)] === q) return true;
        return false;
      };
      if (!has(x1, a, b)) [x1, x2] = [x2, x1];
      if (!has(x1, a, b) || !has(x2, b, a)) continue;
      const third = (t: number) => {
        for (let k = 0; k < 3; k++)
          if (T[t * 3 + k] !== a && T[t * 3 + k] !== b) return T[t * 3 + k];
        return -1;
      };
      const c = third(x1);
      const d = third(x2);
      if (c === d || edgeTris.has(ekey(c, d))) continue;
      const r1 = triN(P, a, b, c);
      const r2 = triN(P, b, a, d);
      // a zero-area triangle (three corners in a line) has no normal: it may always flip away
      const flat1 =
        len(r1) < 1e-12 * dot(sub(pt(P, a), pt(P, b)), sub(pt(P, a), pt(P, b)));
      const flat2 =
        len(r2) < 1e-12 * dot(sub(pt(P, a), pt(P, b)), sub(pt(P, a), pt(P, b)));
      if (flat1 && flat2) continue;
      const n1 = flat1 ? norm(r2) : norm(r1);
      const n2 = flat2 ? norm(r1) : norm(r2);
      if (dot(n1, n2) < cosFold) continue;
      const before = Math.min(triMin(a, b, c), triMin(b, a, d));
      const after = Math.min(triMin(a, d, c), triMin(d, b, c));
      if (after <= before + 0.5) continue;
      const avg = norm(add(n1, n2));
      const m1 = triN(P, a, d, c);
      const m2 = triN(P, d, b, c);
      if (dot(norm(m1), avg) < 0.5 || dot(norm(m2), avg) < 0.5) continue;
      remove2(x1);
      remove2(x2);
      T[x1 * 3] = a;
      T[x1 * 3 + 1] = d;
      T[x1 * 3 + 2] = c;
      T[x2 * 3] = d;
      T[x2 * 3 + 1] = b;
      T[x2 * 3 + 2] = c;
      add2(x1);
      add2(x2);
      flips++;
      changed = true;
    }
  }
  return flips;
}

/** Moves seed corners towards the middle of their neighbours, on the skin, if no angle round them shrinks. */
function relax(
  P: number[],
  T: number[],
  movable: Uint8Array,
  skin: TriTree,
  s: Float64Array,
): void {
  const nV = P.length / 3;
  const vt: number[][] = Array.from({ length: nV }, () => []);
  for (let t = 0; t < T.length / 3; t++)
    for (let k = 0; k < 3; k++) vt[T[t * 3 + k]].push(t);
  for (let v = 0; v < movable.length; v++) {
    if (!movable[v] || vt[v].length < 3) continue;
    const ring = new Set<number>();
    for (const t of vt[v])
      for (let k = 0; k < 3; k++)
        if (T[t * 3 + k] !== v) ring.add(T[t * 3 + k]);
    let c: Vec3 = [0, 0, 0];
    for (const x of ring) c = add(c, pt(P, x));
    c = scale(c, 1 / ring.size);
    const old = pt(P, v);
    const hit = skin.closest(c);
    if (!hit || dist(hit.point, old) > 0.5 * s[v]) continue;
    const minRound = () => {
      let m = 180;
      for (const t of vt[v])
        m = Math.min(
          m,
          minAngleOf(pt(P, T[t * 3]), pt(P, T[t * 3 + 1]), pt(P, T[t * 3 + 2])),
        );
      return m;
    };
    const normals = vt[v].map((t) =>
      norm(triN(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2])),
    );
    const before = minRound();
    P[v * 3] = hit.point[0];
    P[v * 3 + 1] = hit.point[1];
    P[v * 3 + 2] = hit.point[2];
    const after = minRound();
    const facing = vt[v].every(
      (t, i) =>
        dot(norm(triN(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2])), normals[i]) >
        0.8,
    );
    if (after < before || !facing) {
      P[v * 3] = old[0];
      P[v * 3 + 1] = old[1];
      P[v * 3 + 2] = old[2];
    }
  }
}

/** The reply's numbers. */
function measure(
  mesh: RegionMesh,
  input: RegionMesh,
  inputTree: TriTree,
  minAngle: number,
  keptEdges: Set<number>,
): Omit<
  SeededReport,
  | "sizeUsed"
  | "thin"
  | "guardKept"
  | "tubes"
  | "caps"
  | "flatShare"
  | "slivers"
  | "seeds"
  | "lineSamples"
  | "zones"
  | "ms"
  | "message"
> {
  const P = mesh.positions;
  const T = mesh.triangles;
  const nT = T.length / 3;
  let smallest = 180;
  let atLines = 180;
  let under = 0;
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3];
    const b = T[t * 3 + 1];
    const c = T[t * 3 + 2];
    const m = Math.min(...angles3(pt(P, a), pt(P, b), pt(P, c)));
    smallest = Math.min(smallest, m);
    if (m < minAngle) under++;
    if (
      keptEdges.has(ekey(a, b)) ||
      keptEdges.has(ekey(b, c)) ||
      keptEdges.has(ekey(c, a))
    )
      atLines = Math.min(atLines, m);
  }
  // facets: edge-adjacent triangles in one plane (within 0.5 degree)
  const parent = new Int32Array(nT).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const normals: Vec3[] = [];
  for (let t = 0; t < nT; t++)
    normals.push(norm(triN(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2])));
  const edgeT = new Map<number, number>();
  const cosFlat = Math.cos((0.5 * Math.PI) / 180);
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const key = ekey(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      const o = edgeT.get(key);
      if (o === undefined) edgeT.set(key, t);
      else if (dot(normals[t], normals[o]) > cosFlat && !keptEdges.has(key))
        parent[find(t)] = find(o);
    }
  const area = new Map<number, number>();
  for (let t = 0; t < nT; t++) {
    const r = find(t);
    area.set(
      r,
      (area.get(r) ?? 0) +
        len(triN(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2])) / 2,
    );
  }
  const areas = [...area.values()].sort((a, b) => a - b);
  // deviation: output samples to the input, input vertices to the output
  let max = 0;
  let sum = 0;
  let count = 0;
  for (let t = 0; t < nT; t++) {
    const A = pt(P, T[t * 3]);
    const B = pt(P, T[t * 3 + 1]);
    const C = pt(P, T[t * 3 + 2]);
    for (const q of [
      scale(add(add(A, B), C), 1 / 3),
      scale(add(A, B), 0.5),
      scale(add(B, C), 0.5),
      scale(add(C, A), 0.5),
    ]) {
      const hit = inputTree.closest(q);
      const d = hit ? hit.dist : 0;
      max = Math.max(max, d);
      sum += d;
      count++;
    }
  }
  const outTree = new TriTree(P, T);
  const IP = input.positions;
  for (let v = 0; v < IP.length / 3; v++) {
    const hit = outTree.closest(pt(IP, v));
    if (hit) max = Math.max(max, hit.dist);
  }
  const v0 = meshVolume(input);
  return {
    facets: areas.length,
    triangles: nT,
    smallestAngle: smallest,
    smallestAngleAtLines: atLines,
    underMinAngle: under,
    deviation: { max, mean: count ? sum / count : 0 },
    volumeRatio: v0 ? meshVolume(mesh) / v0 : 1,
    facetArea: {
      smallest: areas[0] ?? 0,
      median: areas[Math.floor(areas.length / 2)] ?? 0,
      largest: areas[areas.length - 1] ?? 0,
    },
  };
}
