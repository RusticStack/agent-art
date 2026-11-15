// Join: several soft bodies (skins, blends, any closed region mesh) united into one hull.
// Before the union every body is reported with its own check. Regions and chines are kept, the
// seams between bodies become named lines (`<op>:seam.<a>.<b>`) and hard edges. A body stated
// with `mirror: true` is joined with its image across X = 0: a body wholly on one side gets its
// regions and lines prefixed by that side (`pod:left.span1.top`, `pod:right.span1.top`, with
// left and right words of the image swapped), so both copies keep their own names.
//
// Faceting of the joined hull: the seeded faceting with chines and seams kept as lines; by
// default region borders inside one body are not forced (only the borders between bodies), and
// every facet takes the region of the dense triangle under it, so the names survive.
import { facet as facetMesh } from "../kernel/mesh/facet.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { swapSide } from "../kernel/mesh/mirror.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { weldMap } from "../kernel/mesh/validity.ts";
import type { SeededOptions, SeededReport } from "../kernel/mesh/seeded.ts";
import { boxOf, dist, metres, PointGrid, pointOf } from "./geom.ts";
import type { NamedLine, SoftBody } from "./types.ts";
import {
  closestBetween,
  nearestOnMesh,
  weldPiece,
  type Closest,
} from "./weld.ts";
import type { CornerRule, StationRule } from "./facet-skin.ts";
import { bodySubmesh } from "../kernel/mesh/submesh.ts";
import { mainMaterial, withMaterial } from "./rails-paint.ts";

export interface JoinPart {
  /** The op id of the body (its regions are `<name>:...`). */
  name: string;
  body: SoftBody;
  /** Also join its mirror image across X = 0. */
  mirror?: boolean;
  /** Cut this body away from the union of the others (an intake mouth, a recess). */
  subtract?: boolean;
  /** Close this body toward a neighbour: a weld piece runs its nearest patch into that body. */
  into?: string;
  /** How deep the weld runs inside the neighbour, metres (default 0.05). */
  weld?: number;
  /** Set by the join on a weld piece: the body it belongs to (its regions are `<body>:weld`). */
  weldOf?: string;
  /**
   * With `into`: weld into these triangles of that body only (the regions of a body built in its
   * piece, `<name>:...`; rails bodies joined by shares are one piece under the first one's name).
   */
  intoRegions?: string;
}

const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

/** Swap the words left and right in a role (`top_left` -> `top_right`, `span1.left` -> `span1.right`). */
const swapWords = (s: string): string =>
  s.replace(/left|right/g, (w) => (w === "left" ? "right" : "left"));

/** A body's mirrored copy across X = 0, with its names made distinct from the original's. */
export function mirrorPair(name: string, body: SoftBody): [SoftBody, SoftBody] {
  const m = body.mesh;
  const { min, max } = boxOf(m.positions);
  const side: "left" | "right" | null =
    min[0] > 1e-6 ? "left" : max[0] < -1e-6 ? "right" : null;
  const P = Float64Array.from(m.positions);
  for (let i = 0; i < P.length; i += 3) P[i] = -P[i];
  const T = Uint32Array.from(m.triangles);
  for (let t = 0; t < T.length; t += 3) {
    const x = T[t + 1];
    T[t + 1] = T[t + 2];
    T[t + 2] = x;
  }
  const role = (n: string) => n.slice(n.indexOf(":") + 1);
  const pre = `${name}:`;
  const tag = (n: string, s: string) => `${pre}${s}.${role(n)}`;
  const origRegions = m.regions.map((r) =>
    side ? { ...r, name: tag(r.name, side) } : { ...r },
  );
  const copyRegions = m.regions.map((r) =>
    side
      ? {
          ...r,
          name: tag(swapWords(r.name), side === "left" ? "right" : "left"),
        }
      : { ...r, name: swapSide(r.name) },
  );
  const lineName = (l: NamedLine, s: string | null, swap: boolean) => {
    const r = swap ? swapWords(role(l.name)) : role(l.name);
    return s ? `${pre}${s}.${r}` : `${pre}${r}${swap ? ".m" : ""}`;
  };
  const other = side === "left" ? "right" : side === "right" ? "left" : null;
  const orig: SoftBody = {
    ...body,
    mesh: { ...m, regions: origRegions },
    lines: body.lines.map((l) => ({ ...l, name: lineName(l, side, false) })),
    landmarks: body.landmarks.map((l) => ({
      ...l,
      name: side ? `${side}.${l.name}` : l.name,
    })),
  };
  const copy: SoftBody = {
    mesh: {
      positions: P,
      triangles: T,
      region: Uint32Array.from(m.region),
      regions: copyRegions,
      hardEdges: Uint32Array.from(m.hardEdges),
    },
    lines: body.lines.map((l) => ({
      ...l,
      name: lineName(l, other, true),
      points: l.points.map((p): Vec3 => [-p[0], p[1], p[2]]),
    })),
    landmarks: body.landmarks.map((l) => ({
      ...l,
      name: other ? `${other}.${l.name}` : `${l.name}.m`,
      at: [-l.at[0], l.at[1], l.at[2]] as Vec3,
    })),
    report: [],
  };
  return [orig, copy];
}

/** Is p inside the closed mesh? (ray parity along a slightly tilted +X ray) */
export function insideMesh(m: RegionMesh, p: Vec3): boolean {
  const d: Vec3 = [1, 0.000123, 0.000457];
  let hits = 0;
  const P = m.positions;
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const a = pointOf(P, T[t]);
    const b = pointOf(P, T[t + 1]);
    const c = pointOf(P, T[t + 2]);
    // Moller-Trumbore
    const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const h: Vec3 = [
      d[1] * e2[2] - d[2] * e2[1],
      d[2] * e2[0] - d[0] * e2[2],
      d[0] * e2[1] - d[1] * e2[0],
    ];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-18) continue;
    const f = 1 / det;
    const s: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
    if (u < 0 || u > 1) continue;
    const q: Vec3 = [
      s[1] * e1[2] - s[2] * e1[1],
      s[2] * e1[0] - s[0] * e1[2],
      s[0] * e1[1] - s[1] * e1[0],
    ];
    const v = f * (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]);
    if (v < 0 || u + v > 1) continue;
    const tt = f * (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]);
    if (tt > 1e-9) hits++;
  }
  return hits % 2 === 1;
}

/** Chains of edges (vertex pairs) into polylines. */
function chains(edges: [number, number][]): number[][] {
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
    (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
  }
  const used = new Set<string>();
  const k = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const out: number[][] = [];
  const starts = [...adj.keys()].sort(
    (a, b) =>
      (adj.get(a)!.length === 2 ? 1 : 0) - (adj.get(b)!.length === 2 ? 1 : 0),
  );
  for (const s of starts)
    for (const n0 of adj.get(s)!) {
      if (used.has(k(s, n0))) continue;
      const run = [s, n0];
      used.add(k(s, n0));
      let cur = n0;
      for (;;) {
        const nb = adj.get(cur)!;
        if (nb.length !== 2) break;
        const nx = nb.find((x) => !used.has(k(cur, x)));
        if (nx === undefined) break;
        used.add(k(cur, nx));
        run.push(nx);
        cur = nx;
      }
      out.push(run);
    }
  return out;
}

export interface JoinReport {
  bodies: { name: string; triangles: number; ok: boolean; message: string }[];
  seams: { name: string; length: number }[];
}

/** Where a seated body was set into another (soft/seat.ts): the box of its overlap zone, metres. */
export interface SeatZone {
  pair: [string, string];
  min: Vec3;
  max: Vec3;
  /** The seated body is mirrored: its copy's zone is the mirror image. */
  mirror?: boolean;
}

/** Shells of a union smaller than this share of the whole volume are pieces, not bodies. */
export const PIECE_SHARE = 0.002;

/**
 * Unites the parts into one solid named `op`. Each part's own check is reported first; a part
 * that is not valid is refused before the union, by name. `zones`: the overlap zones of seated
 * bodies; a separate piece of the union under PIECE_SHARE of its volume that lies within one is
 * absorbed (left out, the reply names it).
 */
export function joinBodies(
  k: MeshKernel,
  op: string,
  parts: JoinPart[],
  opts: { zones?: SeatZone[] } = {},
): SoftBody & { join: JoinReport } {
  if (parts.length < 1)
    throw fail(
      "join.parts",
      "join needs at least one body",
      op,
      "give parts: [{ name, body }, ...]",
    );
  const all: {
    name: string;
    body: SoftBody;
    cut: boolean;
    owner?: string;
  }[] = [];
  const welds: string[] = [];
  const withWelds: JoinPart[] = [...parts];
  for (const p of parts) {
    if (p.into === undefined) continue;
    const t = parts.find((q) => q.name === p.into);
    if (!t)
      throw fail(
        "join.into",
        `body ${p.name} is to be welded into "${p.into}", which is not among the bodies`,
        `${op}, body ${p.name}`,
        `into: one of ${parts.map((q) => q.name).join(", ")}`,
      );
    const w = p.weld ?? 0.05;
    const full = t.body.mesh;
    const target = p.intoRegions ? bodySubmesh(full, p.intoRegions) : full;
    if (!target)
      throw fail(
        "join.into",
        `body ${p.name} is to be welded into "${p.intoRegions}" in ${p.into}'s piece, which has no triangles of it`,
        `${op}, body ${p.name}`,
        `into: one of ${parts.map((q) => q.name).join(", ")}`,
      );
    const r = weldPiece(k, p.body.mesh, target, w, p.name, (_m, q) =>
      insideMesh(full, q),
    );
    const at = (v: Vec3) => `(${v.map((x) => x.toFixed(2)).join(", ")})`;
    const named = p.intoRegions ?? p.into;
    if (!r.piece) {
      welds.push(`${p.name} into ${named}: already overlapping, no weld`);
      continue;
    }
    // the weld piece takes its body's material (the one on most of its area)
    const mat = mainMaterial(p.body.mesh);
    if (mat)
      r.piece.regions = r.piece.regions.map((g) => ({
        ...g,
        name: withMaterial(g.name, mat),
      }));
    welds.push(
      `${p.name} into ${named}${p.intoRegions ? ` (its triangles in ${p.into}'s piece)` : ""}: gap ${metres(r.closest.gap)} between ${at(r.closest.onA)} and ${at(r.closest.onB)} m, welded ${metres(w)} deep (the weld piece is part of ${p.name}: region ${p.name}:weld${mat ? `, material ${mat}` : ""})`,
    );
    withWelds.push({
      name: `${p.name}_weld`,
      body: { mesh: r.piece, lines: [], landmarks: [], report: [] },
      mirror: p.mirror,
      weldOf: p.name,
    });
  }
  parts = withWelds;
  for (const p of parts) {
    // a weld piece takes its body's name: its regions are `<body>:weld` (mirrored `<body>:left.weld`)
    const owner = p.weldOf;
    if (p.mirror) {
      const [a, b] = mirrorPair(owner ?? p.name, p.body);
      all.push(
        { name: p.name, body: a, cut: !!p.subtract, owner },
        {
          name: `${p.name}.m`,
          body: b,
          cut: !!p.subtract,
          owner: owner && `${owner}.m`,
        },
      );
    } else all.push({ name: p.name, body: p.body, cut: !!p.subtract, owner });
  }
  const bodies = all;
  if (!all.some((b) => !b.cut))
    throw fail(
      "join.parts",
      "every body is a cut; nothing to cut from",
      op,
      "give at least one body without subtract",
    );
  const report: JoinReport = { bodies: [], seams: [] };
  for (const b of bodies) {
    const c = k.check(b.body.mesh);
    report.bodies.push({
      name: b.name,
      triangles: b.body.mesh.triangles.length / 3,
      ok: c.ok,
      message: c.message,
    });
    if (!c.ok)
      throw fail(
        "join.body",
        `body ${b.name} is not a valid closed solid before the join: ${c.message}`,
        `${op}, body ${b.name}`,
        "fix that body (its own statement reports why) and join again",
      );
  }
  // which body each region belongs to (by object identity of the region list)
  const regionBody = new Map<string, number>();
  bodies.forEach((b, i) =>
    b.body.mesh.regions.forEach((r) => regionBody.set(r.name, i)),
  );
  const dupe = bodies.flatMap((b, i) =>
    b.body.mesh.regions
      .filter((r) => regionBody.get(r.name) !== i)
      .map((r) => r.name),
  );
  // a weld piece counts as its body: no seam between them, its seam with the neighbour is the body's
  bodies.forEach((b, i) => {
    if (!b.owner) return;
    const o = bodies.findIndex((x) => x.name === b.owner);
    if (o >= 0) b.body.mesh.regions.forEach((r) => regionBody.set(r.name, o));
    void i;
  });
  if (dupe.length)
    throw fail(
      "join.names",
      `two bodies share region names (${dupe.slice(0, 3).join(", ")})`,
      op,
      "give every body its own op name",
    );
  const adds = bodies.filter((b) => !b.cut).map((b) => b.body.mesh);
  const cuts = bodies.filter((b) => b.cut).map((b) => b.body.mesh);
  let mesh =
    adds.length === 1
      ? adds[0]
      : k.combineMany("union", adds, op, { pieces: 1 });
  if (cuts.length)
    mesh = k.combineMany("difference", [mesh, ...cuts], op, { pieces: 1 });
  if (mesh === adds[0])
    mesh = { ...mesh, hardEdges: Uint32Array.from(mesh.hardEdges) };
  // a sliver shell of no volume where two bodies only graze each other is left out
  const sliverWords: string[] = [];
  if (mesh.check && !mesh.check.ok) {
    const d = dropSliverShells(mesh, (n) => {
      const i = regionBody.get(n);
      return i === undefined ? n.slice(0, n.indexOf(":")) : bodies[i].name;
    });
    if (d.dropped.length) {
      mesh = d.mesh;
      mesh.check = k.check(mesh, { pieces: 1 });
      sliverWords.push(
        `slivers left out of the union: ${d.dropped.map((s) => `${s.triangles} triangles of no volume (${s.volume.toExponential(1)} m3, ${metres(s.size)} across) where ${s.bodies.join(" and ")} graze at (${s.at.map((x) => x.toFixed(2)).join(", ")}) m`).join("; ")}`,
      );
    }
  }
  // small pieces in a seated body's overlap zone (a sliver of either body, a pocket between them)
  if (mesh.check && !mesh.check.ok && opts.zones?.length) {
    const zones = opts.zones.flatMap((z) =>
      z.mirror
        ? [
            z,
            {
              ...z,
              pair: [`${z.pair[0]}.m`, z.pair[1]] as [string, string],
              min: [-z.max[0], z.min[1], z.min[2]] as Vec3,
              max: [-z.min[0], z.max[1], z.max[2]] as Vec3,
            },
          ]
        : [z],
    );
    const d = absorbPieces(mesh, zones, PIECE_SHARE, (n) => {
      const i = regionBody.get(n);
      return i === undefined ? n.slice(0, n.indexOf(":")) : bodies[i].name;
    });
    if (d.absorbed.length) {
      mesh = d.mesh;
      mesh.check = k.check(mesh, { pieces: 1 });
      sliverWords.push(
        `pieces absorbed in the overlap zone of a seat: ${d.absorbed.map((s) => `${s.triangles} triangles (${s.kind}, ${s.volume.toExponential(1)} m3, ${(s.share * 100).toPrecision(2)} % of the volume, under ${PIECE_SHARE * 100} %) of ${s.bodies.join(" and ")} at (${s.at.map((x) => x.toFixed(2)).join(", ")}) m, where ${s.zone[0]} sits on ${s.zone[1]}`).join("; ")}`,
      );
    }
  }
  // seams: edges where triangles of two bodies meet
  const weld = weldMap(mesh);
  const V = mesh.positions.length / 3;
  const first = new Map<number, number>();
  const seamEdges = new Map<string, [number, number][]>();
  const T = mesh.triangles;
  for (let t = 0; t < T.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[t * 3 + e];
      const b = T[t * 3 + ((e + 1) % 3)];
      const wa = weld[a];
      const wb = weld[b];
      const key = Math.min(wa, wb) * V + Math.max(wa, wb);
      const o = first.get(key);
      if (o === undefined) {
        first.set(key, t);
        continue;
      }
      const ba = regionBody.get(mesh.regions[mesh.region[o]].name);
      const bb = regionBody.get(mesh.regions[mesh.region[t]].name);
      if (ba === undefined || bb === undefined || ba === bb) continue;
      const [x, y] = ba < bb ? [ba, bb] : [bb, ba];
      const nm = `${op}:seam.${bodies[x].name}.${bodies[y].name}`;
      (seamEdges.get(nm) ?? seamEdges.set(nm, []).get(nm)!).push([a, b]);
    }
  const lines: NamedLine[] = [];
  const hard: number[] = Array.from(mesh.hardEdges);
  for (const [name, edges] of seamEdges) {
    for (const [a, b] of edges) hard.push(Math.min(a, b), Math.max(a, b));
    const runs = chains(edges.map(([a, b]) => [weld[a], weld[b]]));
    let total = 0;
    runs.forEach((run, i) => {
      const pts = run.map((v) => pointOf(mesh.positions, v));
      for (let q = 0; q + 1 < pts.length; q++)
        total += dist(pts[q], pts[q + 1]);
      lines.push({
        name: runs.length > 1 ? `${name}#${i + 1}` : name,
        kind: "seam",
        points: pts,
      });
    });
    report.seams.push({ name, length: total });
  }
  mesh.hardEdges = Uint32Array.from(hard);
  // input lines: keep the stretches not swallowed by another body
  bodies.forEach((b, i) => {
    for (const l of b.body.lines) {
      const keep = l.points.map(
        (p) => !bodies.some((o, j) => j !== i && insideMesh(o.body.mesh, p)),
      );
      const runs: Vec3[][] = [];
      let cur: Vec3[] = [];
      l.points.forEach((p, q) => {
        if (keep[q]) cur.push(p);
        else {
          if (cur.length > 1) runs.push(cur);
          cur = [];
        }
      });
      if (cur.length > 1) runs.push(cur);
      runs.forEach((r, q) =>
        lines.push({
          ...l,
          name: runs.length > 1 ? `${l.name}#${q + 1}` : l.name,
          points: r,
        }),
      );
    }
  });
  const c = mesh.check;
  const out: SoftBody & { join: JoinReport } = {
    mesh,
    lines,
    landmarks: bodies.flatMap((b) => b.body.landmarks),
    report: [
      `join ${op}: ${c?.ok ? "closed and valid" : `NOT valid: ${c?.message}`}, ${mesh.triangles.length / 3} triangles, ${mesh.regions.length} regions from ${bodies.length} bodies.`,
      `bodies before the union: ${report.bodies.map((b) => `${b.name} ${b.ok ? "valid" : "not valid"} (${b.triangles} triangles)`).join("; ")}.`,
      report.seams.length
        ? `seams: ${report.seams.map((s) => `${s.name.slice(op.length + 1)} ${metres(s.length)}`).join("; ")}.`
        : "seams: none (the bodies do not touch).",
      ...(welds.length ? [`welds: ${welds.join("; ")}.`] : []),
      ...sliverWords.map((w) => `${w}.`),
    ],
    join: report,
    structure: {
      kind: "join",
      op,
      parts: parts.map((p) => ({ ...p })),
    },
  };
  if (!c?.ok) {
    const f = c?.faults[0];
    const gaps = floating(bodies.filter((b) => !b.cut));
    if (gaps.length) {
      // a weld that stopped short: the depth that would reach is the stated one plus the gap left
      const base = (n: string) => n.replace(/\.m$/, "").replace(/_weld$/, "");
      const welded = parts.find(
        (p) => p.into !== undefined && p.name === base(gaps[0].name),
      );
      const deep = welded
        ? Math.ceil(((welded.weld ?? 0.05) + gaps[0].gap + 0.02) * 100) / 100
        : 0.05;
      throw fail(
        "join.union",
        `the union is in more than one piece: ${gaps.map((g) => `${g.name} does not reach any other body; nearest is ${g.other}, ${metres(g.gap)} away between (${g.onA.map((x) => x.toFixed(2)).join(", ")}) and (${g.onB.map((x) => x.toFixed(2)).join(", ")}) m`).join("; ")}${welded ? `; the weld of ${welded.name} at ${metres(welded.weld ?? 0.05)} stopped ${metres(gaps[0].gap)} short, ${metres(deep)} would reach` : ""}`,
        `${op}, body ${gaps[0].name}`,
        welded
          ? `weld deeper: { name: "${welded.name}", into: "${welded.into}", weld: ${deep} }`
          : `move ${gaps[0].name} onto ${gaps[0].other}, or weld it: { name: "${gaps[0].name}", into: "${gaps[0].other}", weld: 0.05 }`,
      );
    }
    // the bodies at the fault: the region's own body and the nearest other body there
    const bodyOfRegion = (n: string) => {
      const i = regionBody.get(n);
      return i === undefined ? null : i;
    };
    const own = f ? bodyOfRegion(f.region) : null;
    let other: { name: string; d: number } | null = null;
    if (f && own !== null)
      for (let i = 0; i < bodies.length; i++) {
        if (i === own || bodies[i].cut || bodies[i].owner) continue;
        const d = nearestDist(bodies[i].body.mesh, f.at as Vec3);
        if (!other || d < other.d) other = { name: bodies[i].name, d };
      }
    const pair =
      own !== null && other
        ? `${bodies[own].name} and ${other.name} (${metres(other.d)} from it)`
        : null;
    throw fail(
      "join.union",
      `the union of ${bodies.map((b) => b.name).join(", ")} is not valid: ${c?.message}${pair ? `; the fault lies where ${pair} meet` : ""}`,
      f
        ? `${op}, region ${f.region} at (${f.at.map((x) => x.toFixed(3)).join(", ")}) m`
        : op,
      pair && other
        ? `move ${other.name} at least 0.03 m further into ${bodies[own!].name} there, or out of it, so they overlap clearly or not at all (they graze); or join without ${other.name} to check`
        : "move the bodies so they overlap clearly (not just touch) where they meet, or join fewer at once",
    );
  }
  return out;
}

const nearestDist = (m: RegionMesh, p: Vec3): number => nearestOnMesh(m, p).d;

/** The shells of a mesh (triangles joined over shared corners): triangles, volume and box. */
function shellsOf(
  mesh: RegionMesh,
): { tris: number[]; vol: number; lo: Vec3; hi: Vec3 }[] {
  const weld = weldMap(mesh);
  const T = mesh.triangles;
  const P = mesh.positions;
  const nT = T.length / 3;
  const parent = new Int32Array(nT).map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const byVert = new Map<number, number>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const w = weld[T[t * 3 + e]];
      const o = byVert.get(w);
      if (o === undefined) byVert.set(w, t);
      else parent[root(t)] = root(o);
    }
  const shells = new Map<
    number,
    { tris: number[]; vol: number; lo: Vec3; hi: Vec3 }
  >();
  for (let t = 0; t < nT; t++) {
    const r = root(t);
    let s = shells.get(r);
    if (!s) {
      s = {
        tris: [],
        vol: 0,
        lo: [Infinity, Infinity, Infinity],
        hi: [-Infinity, -Infinity, -Infinity],
      };
      shells.set(r, s);
    }
    s.tris.push(t);
    const [a, b, c] = [0, 1, 2].map((k) => pointOf(P, T[t * 3 + k]));
    s.vol +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) -
        a[1] * (b[0] * c[2] - b[2] * c[0]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6;
    for (const p of [a, b, c])
      for (let k = 0; k < 3; k++) {
        s.lo[k] = Math.min(s.lo[k], p[k]);
        s.hi[k] = Math.max(s.hi[k], p[k]);
      }
  }
  return [...shells.values()].sort((x, y) => y.tris.length - x.tris.length);
}

/** The mesh without the triangles in `drop` (only the vertices still used kept). */
function withoutTris(mesh: RegionMesh, drop: Set<number>): RegionMesh {
  const T = mesh.triangles;
  const P = mesh.positions;
  const nT = T.length / 3;
  const tri: number[] = [];
  const reg: number[] = [];
  for (let t = 0; t < nT; t++) {
    if (drop.has(t)) continue;
    tri.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
    reg.push(mesh.region[t]);
  }
  const used = new Int32Array(P.length / 3).fill(-1);
  const pos: number[] = [];
  for (const v of tri)
    if (used[v] < 0) {
      used[v] = pos.length / 3;
      pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
    }
  const hard: number[] = [];
  for (let i = 0; i + 1 < mesh.hardEdges.length; i += 2) {
    const a = used[mesh.hardEdges[i]];
    const b = used[mesh.hardEdges[i + 1]];
    if (a >= 0 && b >= 0) hard.push(a, b);
  }
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri, (v) => used[v]),
    region: Uint32Array.from(reg),
    regions: mesh.regions,
    hardEdges: Uint32Array.from(hard),
  };
}

const bodiesOfShell = (
  mesh: RegionMesh,
  tris: number[],
  bodyOf: (region: string) => string,
) => [...new Set(tris.map((t) => bodyOf(mesh.regions[mesh.region[t]].name)))];

/**
 * Shells of a union that hold no volume: where two bodies graze, the union can leave a separate
 * shell of a few triangles whose volume is nil (under 1 cm3 and under 5 cm across). They are left
 * out; the largest shell is always kept. `bodyOf` names the body of a region.
 */
export function dropSliverShells(
  mesh: RegionMesh,
  bodyOf: (region: string) => string,
): {
  mesh: RegionMesh;
  dropped: {
    triangles: number;
    volume: number;
    size: number;
    at: Vec3;
    bodies: string[];
  }[];
} {
  const list = shellsOf(mesh);
  if (list.length < 2) return { mesh, dropped: [] };
  const drop = new Set<number>();
  const dropped: ReturnType<typeof dropSliverShells>["dropped"] = [];
  for (const s of list.slice(1)) {
    const size = Math.hypot(
      s.hi[0] - s.lo[0],
      s.hi[1] - s.lo[1],
      s.hi[2] - s.lo[2],
    );
    if (Math.abs(s.vol) >= 1e-6 || size >= 0.05) continue;
    for (const t of s.tris) drop.add(t);
    dropped.push({
      triangles: s.tris.length,
      volume: Math.abs(s.vol),
      size,
      at: [0, 1, 2].map((k) => (s.lo[k] + s.hi[k]) / 2) as Vec3,
      bodies: bodiesOfShell(mesh, s.tris, bodyOf),
    });
  }
  if (!drop.size) return { mesh, dropped };
  return { mesh: withoutTris(mesh, drop), dropped };
}

/**
 * Pieces of a union in a seated body's overlap zone: shells other than the largest whose volume is
 * under `share` of the largest's and whose box lies within a zone. A piece with volume is a sliver
 * of either body cut off where they meet; a pocket (negative volume) is a void closed between them.
 * Both are left out: the sliver lies inside the overlap, the pocket is filled.
 */
export function absorbPieces(
  mesh: RegionMesh,
  zones: SeatZone[],
  share: number,
  bodyOf: (region: string) => string,
): {
  mesh: RegionMesh;
  absorbed: {
    triangles: number;
    kind: "a sliver" | "a pocket";
    volume: number;
    share: number;
    at: Vec3;
    bodies: string[];
    zone: [string, string];
  }[];
} {
  const list = shellsOf(mesh);
  if (list.length < 2) return { mesh, absorbed: [] };
  const whole = Math.abs(list[0].vol) || 1;
  const drop = new Set<number>();
  const absorbed: ReturnType<typeof absorbPieces>["absorbed"] = [];
  for (const s of list.slice(1)) {
    const sh = Math.abs(s.vol) / whole;
    if (sh >= share) continue;
    const z = zones.find((z) =>
      [0, 1, 2].every(
        (k) => s.lo[k] >= z.min[k] - 1e-6 && s.hi[k] <= z.max[k] + 1e-6,
      ),
    );
    if (!z) continue;
    for (const t of s.tris) drop.add(t);
    absorbed.push({
      triangles: s.tris.length,
      kind: s.vol < 0 ? "a pocket" : "a sliver",
      volume: Math.abs(s.vol),
      share: sh,
      at: [0, 1, 2].map((k) => (s.lo[k] + s.hi[k]) / 2) as Vec3,
      bodies: bodiesOfShell(mesh, s.tris, bodyOf),
      zone: z.pair,
    });
  }
  if (!drop.size) return { mesh, absorbed };
  return { mesh: withoutTris(mesh, drop), absorbed };
}
/**
 * Bodies that touch no other: for each, the nearest other body, the gap and where (metres). Groups
 * of touching bodies are found first, so a body is named only when its group stays apart.
 */
function floating(
  bodies: { name: string; body: SoftBody }[],
): { name: string; other: string; gap: number; onA: Vec3; onB: Vec3 }[] {
  const n = bodies.length;
  const near: Closest[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const c = closestBetween(
        bodies[i].body.mesh,
        bodies[j].body.mesh,
        insideMesh,
      );
      near[i][j] = c;
      near[j][i] = { gap: c.gap, onA: c.onB, onB: c.onA };
    }
  // groups of touching bodies
  const group = bodies.map((_, i) => i);
  const root = (i: number): number =>
    group[i] === i ? i : (group[i] = root(group[i]));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (near[i][j].gap < 1e-4) group[root(i)] = root(j);
  const groups = new Set(bodies.map((_, i) => root(i)));
  if (groups.size < 2) return [];
  // the largest group is the main body; every other group is reported by its nearest member
  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) size.set(root(i), (size.get(root(i)) ?? 0) + 1);
  const main = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const out: {
    name: string;
    other: string;
    gap: number;
    onA: Vec3;
    onB: Vec3;
  }[] = [];
  for (const g of groups) {
    if (g === main) continue;
    let best: { i: number; j: number; c: Closest } | null = null;
    for (let i = 0; i < n; i++) {
      if (root(i) !== g) continue;
      for (let j = 0; j < n; j++)
        if (root(j) !== g && (!best || near[i][j].gap < best.c.gap))
          best = { i, j, c: near[i][j] };
    }
    if (best)
      out.push({
        name: bodies[best.i].name,
        other: bodies[best.j].name,
        gap: best.c.gap,
        onA: best.c.onA,
        onB: best.c.onB,
      });
  }
  return out;
}

export interface FacetBodyOptions extends Partial<SeededOptions> {
  size: SeededOptions["size"];
  /** "body" (default): only borders between bodies are kept lines; "all": every region border. */
  borders?: "body" | "all";
  /** "structured" (default for skins and joins of them with one size) or "seeded". */
  method?: "structured" | "seeded";
  /** Structured: corner overrides, per section or per named round. */
  corners?: CornerRule[];
  /** Structured: stations per span between stated sections. */
  stations?: StationRule[];
  /** Structured: seeded shift of inner stations and corner counts, 0 (default) .. 1. */
  unevenness?: number;
  /** Structured, sculpted skins: largest extra gap to the sculpted surface, metres (default 0.1 x size). */
  tolerance?: number;
  /** Structured: triangles with a corner under this many degrees are removed (default 5; 0: kept). */
  slivers?: number;
}

export { facetBody } from "./facet-body.ts";

/**
 * Seeded faceting of a soft body with its named lines kept (as hard edges). The facets keep the
 * region of the dense triangle under them.
 */
export function seededFacetBody(
  k: MeshKernel | null,
  body: SoftBody,
  opts: FacetBodyOptions,
): SoftBody & { facet: SeededReport } {
  const m = body.mesh;
  const borders = opts.borders ?? "body";
  let input: RegionMesh = m;
  if (borders === "body") {
    // one region per body (the op prefix, plus a side tag for mirrored copies)
    const bodyOf = (n: string) => {
      const op = n.slice(0, n.indexOf(":"));
      const role = n.slice(n.indexOf(":") + 1);
      const side = /^(left|right)\./.exec(role)?.[1];
      // the side is the last dot part, so a symmetric facet swaps it on the mirrored half
      return side ? `${op}:body.${side}` : `${op}:body`;
    };
    const names = [...new Set(m.regions.map((r) => bodyOf(r.name)))];
    const idx = new Map(names.map((n, i) => [n, i]));
    input = {
      ...m,
      region: Uint32Array.from(
        m.region,
        (r) => idx.get(bodyOf(m.regions[r].name)) as number,
      ),
      regions: names.map((name) => ({
        name,
        op: name.slice(0, name.indexOf(":")),
      })),
    };
  }
  const {
    borders: _b,
    method: _m,
    corners: _c,
    stations: _s,
    unevenness: _u,
    tolerance: _t,
    ...seeded
  } = opts;
  void [_b, _m, _c, _s, _u, _t];
  // the seeded method needs no library: without the kernel it runs as the kernel's own route
  const r = k
    ? k.facet(input, { method: "seeded", ...seeded })
    : facetMesh(null as never, input, { method: "seeded", ...seeded });
  const fm = r.mesh;
  // carry the dense regions onto the facets: nearest dense triangle centroid to each facet centroid
  let mesh = fm;
  if (borders === "body") {
    const cents = new Float64Array((m.triangles.length / 3) * 3);
    let edge = 0;
    for (let t = 0; t < m.triangles.length / 3; t++) {
      const a = pointOf(m.positions, m.triangles[t * 3]);
      const b = pointOf(m.positions, m.triangles[t * 3 + 1]);
      const c = pointOf(m.positions, m.triangles[t * 3 + 2]);
      for (let q = 0; q < 3; q++) cents[t * 3 + q] = (a[q] + b[q] + c[q]) / 3;
      edge = Math.max(edge, dist(a, b));
    }
    const grid = new PointGrid(cents, Math.max(edge, 1e-4));
    const region = new Uint32Array(fm.triangles.length / 3);
    const used = new Map<number, number>();
    const regions: { name: string; op: string }[] = [];
    for (let t = 0; t < region.length; t++) {
      const a = pointOf(fm.positions, fm.triangles[t * 3]);
      const b = pointOf(fm.positions, fm.triangles[t * 3 + 1]);
      const c = pointOf(fm.positions, fm.triangles[t * 3 + 2]);
      const g: Vec3 = [
        (a[0] + b[0] + c[0]) / 3,
        (a[1] + b[1] + c[1]) / 3,
        (a[2] + b[2] + c[2]) / 3,
      ];
      // the dense triangle must be of the same body region as the facet
      const want = fm.regions[fm.region[t]].name;
      const near = grid.within(g, Math.max(edge, 1e-4) * 8);
      let best = -1;
      let bd = Infinity;
      for (const d of near) {
        if (input.regions[input.region[d]].name !== want) continue;
        const dd = Math.hypot(
          cents[d * 3] - g[0],
          cents[d * 3 + 1] - g[1],
          cents[d * 3 + 2] - g[2],
        );
        if (dd < bd) {
          bd = dd;
          best = d;
        }
      }
      if (best < 0) best = grid.nearest(g);
      const orig = m.region[best];
      let n = used.get(orig);
      if (n === undefined) {
        n = regions.length;
        used.set(orig, n);
        regions.push(m.regions[orig]);
      }
      region[t] = n;
    }
    mesh = { ...fm, region, regions };
  }
  const rep = r.stats.seeded as SeededReport;
  return {
    mesh,
    lines: body.lines,
    landmarks: body.landmarks,
    report: [
      `faceted: ${rep.facets} facets, ${rep.triangles} triangles, smallest angle ${rep.smallestAngle.toFixed(1)} deg, ${(mesh.check?.ok ?? fm.check?.ok) ? "closed and valid" : "NOT valid"}, volume ratio ${rep.volumeRatio.toFixed(3)}, largest deviation ${metres(rep.deviation.max)}.`,
      rep.message,
    ],
    facet: rep,
  };
}
