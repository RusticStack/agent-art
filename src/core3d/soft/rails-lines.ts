// Lines on a rails body (soft/rails.ts): paint edges that are exact (cells cut on a z, x or y
// bound or on a line, not stepped across cells), and reliefs along a line: an engraved `groove`
// (panel lines, hatch outlines, ports), a `crease` that shows (a ridge or valley of two narrow
// facets), a raised `frame`. A line is stated in a view's plane (seen from above by default) or as
// points in metres carried onto the body; it is cut into the faces turned to that view
// (kernel/mesh/imprint.ts) and a relief lifts the cut band along the surface normal by its profile
// across the line. On a rail the same reliefs are made by rails added beside it (railReliefs).
// Axes: metres, Y up, the body faces +Z, its left is +X.
import {
  imprintLine,
  lineDistance,
  offsetLoops,
  type P2,
} from "../kernel/mesh/imprint.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import {
  paintCuts,
  VIEWS,
  withMaterial,
  type PaintPlace,
  type RailsPaint,
  type ViewLine,
  type ViewName,
} from "./rails-paint.ts";

/** A line on a body: [[x, z], ...] seen from above, { view, points }, or points [x, y, z] in metres. */
export type SurfaceLine =
  [number, number][] | [number, number, number][] | ViewLine;

/** An engraved line: a groove of two facets (a V) or three (walls and a floor). */
export interface RailsGroove {
  name?: string;
  line: SurfaceLine;
  /** The line closes on itself (a hatch outline, a port). */
  closed?: boolean;
  /** Across, metres (default 0.02). */
  width?: number;
  /** Metres (default 0.01). */
  depth?: number;
  /** 2: a V; 3 (default): two walls and a floor half the width. */
  facets?: 2 | 3;
  material?: string;
}

/** A crease that shows: a ridge (or `valley`) of two narrow facets along a rail or a line. */
export interface RailsCrease {
  name?: string;
  rail?: string;
  line?: SurfaceLine;
  closed?: boolean;
  /** The fold reached across it, degrees (default 20). */
  angle?: number;
  /** The two facets' width together, metres (default 0.03). */
  width?: number;
  valley?: boolean;
  /** On a rail: only from z to z (default its whole length). */
  from?: number;
  to?: number;
  material?: string;
}

/** A raised frame along a rail or a line: a flat top `width` wide standing `height` proud. */
export interface RailsFrame {
  name?: string;
  rail?: string;
  line?: SurfaceLine;
  closed?: boolean;
  /** Metres (default 0.04). */
  width?: number;
  /** Metres (default 0.02). */
  height?: number;
  /** How far each wall reaches out at its foot, metres (default a quarter of the height). */
  wall?: number;
  from?: number;
  to?: number;
  material?: string;
}

export class LineError extends Error {
  place: string;
  retry: string;
  constructor(cause: string, place: string, retry: string) {
    super(cause);
    this.place = place;
    this.retry = retry;
  }
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** A relief's profile across its line: [distance from the line, height off the surface], metres. */
type Profile = [number, number][];

export const grooveProfile = (g: RailsGroove): Profile => {
  const w = g.width ?? 0.02;
  const d = g.depth ?? 0.01;
  return (g.facets ?? 3) === 2
    ? [
        [0, -d],
        [w / 2, 0],
      ]
    : [
        [0, -d],
        [w / 4, -d],
        [w / 2, 0],
      ];
};
export const frameProfile = (f: RailsFrame): Profile => {
  const w = f.width ?? 0.04;
  const h = f.height ?? 0.02;
  const wall = f.wall ?? h / 4;
  return [
    [0, h],
    [w / 2, h],
    [w / 2 + Math.max(1e-4, wall), 0],
  ];
};
/** A crease's height at its line on a flat surface for its angle (each facet tilts half). */
export const creaseProfile = (c: RailsCrease): Profile => {
  const w = c.width ?? 0.03;
  const a = Math.min(170, Math.max(1, c.angle ?? 20));
  const h = (w / 2) * Math.tan((a * Math.PI) / 360) * (c.valley ? -1 : 1);
  return [
    [0, h],
    [w / 2, 0],
  ];
};
const heightAt = (pr: Profile, d: number): number => {
  if (d >= pr[pr.length - 1][0]) return 0;
  for (let i = 1; i < pr.length; i++)
    if (d <= pr[i][0]) {
      const [d0, h0] = pr[i - 1];
      const [d1, h1] = pr[i];
      return d1 - d0 < 1e-12 ? h1 : h0 + ((h1 - h0) * (d - d0)) / (d1 - d0);
    }
  return 0;
};

export interface LinesTri {
  v: [number, number, number];
  body: number;
  region: string;
  strip?: number;
  row?: number;
}

const projOf = (view: ViewName) => {
  const V = VIEWS[view];
  return (p: Vec3): P2 => [p[V.a], p[V.b]];
};

/** Is a line stated as points in metres (three numbers each)? */
const is3D = (L: SurfaceLine): L is [number, number, number][] =>
  Array.isArray(L) && L.length > 0 && (L[0] as number[]).length === 3;

export interface SurfaceLinesInput<T extends LinesTri> {
  op: string;
  body: number;
  /** Mirrored about x 0 (a half section, or a ring mirrored with one). */
  mirror: boolean;
  tris: T[];
  at: (v: number) => Vec3;
  add: (p: Vec3) => number;
  stations: number[];
  paints: RailsPaint[];
  /** The strips a paint band covers (null: all). */
  stripsOf: (p: RailsPaint) => Set<number> | null;
  /** A triangle's paint place (null: not a cell, its material stays). */
  place: (t: T) => PaintPlace | null;
  /** The painter, with lines in metres resolved to views. */
  paint: (
    resolved: Map<RailsPaint, ViewLine>,
  ) => (p: PaintPlace) => string | null;
  grooves: RailsGroove[];
  creases: RailsCrease[];
  frames: RailsFrame[];
}

export interface SurfaceLinesResult<T> {
  tris: T[];
  /** Vertex moves (reliefs), metres. */
  disp: Map<number, Vec3>;
  /** Edges along the lines (kept hard). */
  edges: [number, number][];
  /** Edges split: "a,b" to the vertices along it. */
  splits: Map<string, number[]>;
  words: string[];
}

/** Cuts the paints' bounds and lines and the reliefs' lines into one body's triangles. */
export function surfaceLines<T extends LinesTri>(
  I: SurfaceLinesInput<T>,
): SurfaceLinesResult<T> {
  let tris = I.tris;
  const words: string[] = [];
  // vertices from here on are made by the cuts
  let firstNew = 0;
  for (const t of tris)
    for (const v of t.v) firstNew = Math.max(firstNew, v + 1);
  const edges: [number, number][] = [];
  const splits = new Map<string, number[]>();
  const disp = new Map<number, Vec3>();
  const normalOf = (t: T): Vec3 => {
    const [a, b, c] = t.v.map(I.at);
    return cross(sub(b, a), sub(c, a));
  };
  const mine = (t: T) => t.body === I.body;
  // a line stated in metres: the view its faces turn to most (nearest faces of this body)
  const resolve = (L: SurfaceLine, what: string): ViewLine => {
    if (!Array.isArray(L)) {
      if (!VIEWS[L.view])
        throw new LineError(
          `rails ${I.op}: ${what} names view "${L.view}", not one of ${Object.keys(VIEWS).join(", ")}`,
          `${I.op}: ${what}`,
          '{ "view": "top", "points": [[0.2, 1], [0.4, 1.2]] }',
        );
      return L;
    }
    if (!is3D(L)) return { view: "top", points: L as [number, number][] };
    const own = tris.filter(mine);
    const n: Vec3 = [0, 0, 0];
    for (const p of L) {
      let best = Infinity;
      let bn: Vec3 = [0, 1, 0];
      for (const t of own) {
        const [a, b, c] = t.v.map(I.at);
        const m: Vec3 = [
          (a[0] + b[0] + c[0]) / 3,
          (a[1] + b[1] + c[1]) / 3,
          (a[2] + b[2] + c[2]) / 3,
        ];
        const d = len(sub(m, p));
        if (d < best) ((best = d), (bn = normalOf(t)));
      }
      const l = len(bn) || 1;
      for (let k = 0; k < 3; k++) n[k] += bn[k] / l;
    }
    const ax = [0, 1, 2].reduce((a, k) =>
      Math.abs(n[k]) > Math.abs(n[a]) ? k : a,
    );
    const view: ViewName =
      ax === 1
        ? n[1] >= 0
          ? "top"
          : "bottom"
        : ax === 0
          ? n[0] >= 0
            ? "left"
            : "right"
          : n[2] >= 0
            ? "front"
            : "back";
    const V = VIEWS[view];
    words.push(
      `${what}: points in metres carried onto ${I.op} along the ${view} view (the faces there turn to it most)`,
    );
    return { view, points: L.map((p) => [p[V.a], p[V.b]] as [number, number]) };
  };
  // the copies a mirrored body needs: as stated, and its mirror (unless the same line)
  const copies = (L: ViewLine): ViewLine[] => {
    if (!I.mirror) return [L];
    if (L.view === "left" || L.view === "right")
      return [
        { view: "left", points: L.points },
        { view: "right", points: L.points },
      ];
    const m = L.points.map((p) => [-p[0], p[1]] as [number, number]);
    const same =
      m.every((p) =>
        L.points.some(
          (q) => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9,
        ),
      ) && L.points.length === m.length;
    return same ? [L] : [L, { view: L.view, points: m }];
  };
  const facing = (view: ViewName, slack: number) => {
    const V = VIEWS[view];
    return (t: T) => {
      const n = normalOf(t);
      return n[V.axis] * V.sign >= -slack * len(n);
    };
  };
  // one cut: candidates carried through each imprint by their parent
  let cand: Uint8Array = new Uint8Array(0);
  let missed = 0;
  const cut = (
    proj: (p: Vec3) => P2,
    line: P2[],
    closed: boolean,
    pick: (k: number) => boolean,
    snap = 2e-4,
  ) => {
    const S = {
      tris: tris.map((t) => t.v),
      at: I.at,
      add: I.add,
    };
    const r = imprintLine(S, { proj, line, closed, snap }, pick);
    const next = r.tris.map((v, k) => ({ ...tris[r.parent[k]], v }) as T);
    if (cand.length) {
      const c2 = new Uint8Array(next.length);
      r.parent.forEach((p, k) => (c2[k] = cand[p]));
      cand = c2;
    }
    tris = next;
    missed += r.missed;
    edges.push(...r.edges);
    for (const [k, v] of r.splits) splits.set(k, v);
    return r;
  };
  /** Merges the two ends of each line edge shorter than `min` where no triangle turns over. */
  const collapseShort = (min: number, own: (t: T) => boolean) => {
    const parent = new Map<number, number>();
    const find = (v: number): number => {
      let r = v;
      while (parent.has(r)) r = parent.get(r)!;
      return r;
    };
    const P = (v: number) => I.at(v);
    const list = edges
      .map(([a, b]) => ({ a, b, l: len(sub(P(a), P(b))) }))
      .filter((e) => e.l < min)
      .sort((x, y) => x.l - y.l);
    if (!list.length) return;
    let alive = tris.map(() => true);
    let changed = 0;
    for (const e of list) {
      const a = find(e.a);
      const b = find(e.b);
      if (a === b || len(sub(P(a), P(b))) >= min) continue;
      const keep = Math.min(a, b);
      const drop = Math.max(a, b);
      let ok = true;
      const touched: number[] = [];
      tris.forEach((t, k) => {
        if (!ok || !alive[k] || !t.v.includes(drop)) return;
        touched.push(k);
        if (t.v.includes(keep)) return;
        if (!own(t)) {
          ok = false;
          return;
        }
        const v0 = t.v.map(P);
        const v1 = t.v.map((v) => (v === drop ? P(keep) : P(v)));
        const n0 = cross(sub(v0[1], v0[0]), sub(v0[2], v0[0]));
        const n1 = cross(sub(v1[1], v1[0]), sub(v1[2], v1[0]));
        if (dot(n0, n1) <= 0 || len(n1) < 1e-12) ok = false;
      });
      if (!ok) continue;
      parent.set(drop, keep);
      changed++;
      for (const k of touched) {
        const t = tris[k];
        if (t.v.includes(keep)) alive[k] = false;
        else
          tris[k] = {
            ...t,
            v: t.v.map((v) => (v === drop ? keep : v)) as [
              number,
              number,
              number,
            ],
          };
      }
    }
    if (!changed) return;
    const keepIx: number[] = [];
    alive.forEach((x, k) => x && keepIx.push(k));
    tris = keepIx.map((k) => tris[k]);
    if (cand.length) cand = Uint8Array.from(keepIx, (k) => cand[k]);
    alive = [];
    const mapped = edges
      .map(([a, b]) => [find(a), find(b)] as [number, number])
      .filter(([a, b]) => a !== b);
    edges.length = 0;
    edges.push(...mapped);
    for (const [k, chain] of splits) {
      const c = chain.map(find).filter((v, i, x) => i === 0 || v !== x[i - 1]);
      splits.set(k, c);
    }
  };
  const BIG = 1e3;
  // paints: their bounds and lines cut where they fall inside cells
  const resolved = new Map<RailsPaint, ViewLine>();
  let cutPaints = 0;
  for (const p of I.paints) {
    if (p.inside && is3D(p.inside as SurfaceLine))
      resolved.set(
        p,
        resolve(p.inside as SurfaceLine, `paint ${p.material} inside`),
      );
    if (!paintCuts(p, I.stations)) continue;
    cutPaints++;
    const strips = I.stripsOf(p);
    const inBandT = (t: T) =>
      mine(t) &&
      t.strip !== undefined &&
      (strips === null || strips.has(t.strip));
    const inBand = (k: number) => inBandT(tris[k]);
    const top = projOf("top");
    const side = projOf("left");
    const lineCut = (
      pts: P2[],
      proj: (p: Vec3) => P2,
      along: 0 | 1,
      mirrorA: boolean,
    ) => {
      // a bound line, extended past its ends along its own direction of reading (t)
      const s = [...pts].sort((a, b) => a[along] - b[along]);
      const full: P2[] = [];
      const ext = (q: P2, dir: number): P2 =>
        along === 0 ? [q[0] + dir * BIG, q[1]] : [q[0], q[1] + dir * BIG];
      let list = s;
      if (mirrorA) {
        // symmetric about a = 0 (the line read at |x|)
        const pos = s.filter((q) => q[0] >= 0);
        const m = [...pos].reverse().map((q) => [-q[0], q[1]] as P2);
        list = [...m, ...pos].filter(
          (q, i, a) =>
            i === 0 ||
            Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) > 1e-9,
        );
      }
      full.push(ext(list[0], -1), ...list, ext(list[list.length - 1], 1));
      cut(proj, full, false, inBand);
    };
    const bound = (b: number | [number, number][], axis: "z" | "x" | "y") => {
      if (typeof b === "number") {
        if (axis === "z") {
          if (
            b <= I.stations[0] + 1e-9 ||
            b >= I.stations[I.stations.length - 1] - 1e-9 ||
            I.stations.some((s) => Math.abs(s - b) < 1e-6)
          )
            return;
          cut(
            top,
            [
              [-BIG, b],
              [BIG, b],
            ],
            false,
            inBand,
          );
        } else if (axis === "x") {
          cut(
            top,
            [
              [b, -BIG],
              [b, BIG],
            ],
            false,
            inBand,
          );
          if (I.mirror && Math.abs(b) > 1e-9)
            cut(
              top,
              [
                [-b, -BIG],
                [-b, BIG],
              ],
              false,
              inBand,
            );
        } else
          cut(
            side,
            [
              [-BIG, b],
              [BIG, b],
            ],
            false,
            inBand,
          );
        return;
      }
      if (axis === "z")
        lineCut(
          b.map((q) => [q[0], q[1]] as P2),
          top,
          0,
          I.mirror,
        );
      else if (axis === "x") {
        lineCut(
          b.map((q) => [q[1], q[0]] as P2),
          top,
          1,
          false,
        );
        if (I.mirror)
          lineCut(
            b.map((q) => [-q[1], q[0]] as P2),
            top,
            1,
            false,
          );
      } else
        lineCut(
          b.map((q) => [q[0], q[1]] as P2),
          side,
          0,
          false,
        );
    };
    if (p.edge !== "cells") {
      for (const b of p.z ?? []) bound(b, "z");
      for (const b of p.x ?? []) bound(b, "x");
      for (const b of p.y ?? []) bound(b, "y");
    }
    if (p.inside) {
      const L =
        resolved.get(p) ??
        (Array.isArray(p.inside)
          ? { view: "top" as const, points: p.inside as [number, number][] }
          : p.inside);
      for (const c of copies(L)) {
        const f = facing(c.view, 0);
        cut(projOf(c.view), c.points, true, (k) => inBand(k) && f(tris[k]));
      }
    }
  }
  // paints again on every cell of this body, at each triangle's middle
  if (cutPaints || resolved.size) {
    const paint = I.paint(resolved);
    let pieces = 0;
    tris = tris.map((t) => {
      if (!mine(t)) return t;
      const pl = I.place(t);
      if (!pl) return t;
      const [a, b, c] = t.v.map(I.at);
      const m = paint({
        ...pl,
        c: [
          (a[0] + b[0] + c[0]) / 3,
          (a[1] + b[1] + c[1]) / 3,
          (a[2] + b[2] + c[2]) / 3,
        ],
        n: normalOf(t),
      });
      const i = t.region.lastIndexOf("~");
      const base = i < 0 ? t.region : t.region.slice(0, i);
      pieces++;
      return { ...t, region: m ? withMaterial(base, m) : base };
    });
    if (cutPaints)
      words.push(
        `paint edges exact: ${cutPaints} paint${cutPaints === 1 ? "" : "s"} cut into the cells on ${cutPaints === 1 ? "its" : "their"} bounds and lines (${tris.filter(mine).length} triangles in ${I.op} now; each piece keeps its cell's region; "edge": "cells" paints whole cells as before)`,
      );
    void pieces;
  }
  // reliefs along lines: grooves, creases, frames
  type Relief = {
    kind: "groove" | "crease" | "frame";
    name: string;
    line: SurfaceLine;
    closed: boolean;
    profile: Profile;
    material?: string;
    angle?: number;
  };
  const reliefs: Relief[] = [
    ...I.grooves.map((g, k) => ({
      kind: "groove" as const,
      name: g.name ?? `groove${k + 1}`,
      line: g.line,
      closed: !!g.closed,
      profile: grooveProfile(g),
      material: g.material,
    })),
    ...I.creases
      .filter((c) => c.line)
      .map((c, k) => ({
        kind: "crease" as const,
        name: c.name ?? `crease${k + 1}`,
        line: c.line!,
        closed: !!c.closed,
        profile: creaseProfile(c),
        material: c.material,
        angle: c.angle ?? 20,
      })),
    ...I.frames
      .filter((f) => f.line)
      .map((f, k) => ({
        kind: "frame" as const,
        name: f.name ?? `frame${k + 1}`,
        line: f.line!,
        closed: !!f.closed,
        profile: frameProfile(f),
        material: f.material,
      })),
  ];
  for (const R of reliefs) {
    const what = `${R.kind} ${R.name}`;
    const L0 = resolve(R.line, what);
    if (L0.points.length < 2)
      throw new LineError(
        `rails ${I.op}: ${what} needs two or more points`,
        `${I.op}: ${what}`,
        '"line": [[0.2, -1], [0.2, 1]]',
      );
    const outer = R.profile[R.profile.length - 1][0];
    const centre: [number, number][] = [];
    let touched = 0;
    for (const L of copies(L0)) {
      const proj = projOf(L.view);
      const f = facing(L.view, 0.02);
      cand = Uint8Array.from(tris, (t) => (mine(t) && f(t) ? 1 : 0));

      // the line itself where the profile breaks there, then each contour round it
      const ds = R.profile.map((q) => q[0]);
      for (const d of ds) {
        const loops =
          d < 1e-9 ? [L.points] : offsetLoops(L.points, d, R.closed);
        for (const lp of loops) {
          const r = cut(
            proj,
            lp as P2[],
            d < 1e-9 ? R.closed : true,
            (k) => cand[k] === 1,
            Math.min(1e-3, outer / 10),
          );
          if (d < 1e-9) centre.push(...r.edges);
        }
      }
      // short pieces along the lines (two crossings close together) closed up, so no sliver
      // lies against a line beside another
      collapseShort(Math.min(4e-3, outer / 4), (t) => mine(t));
      // lift: every vertex of the band by the profile at its distance, along its normal
      const vn = new Map<number, Vec3>();
      tris.forEach((t, k) => {
        if (!cand[k]) return;
        const n = normalOf(t);
        for (const v of t.v) {
          const a = vn.get(v) ?? [0, 0, 0];
          vn.set(v, [a[0] + n[0], a[1] + n[1], a[2] + n[2]]);
        }
      });
      for (const [v, n] of vn) {
        const d = lineDistance(proj(I.at(v)), L.points, R.closed);
        const h = heightAt(R.profile, d);
        if (Math.abs(h) < 1e-12) continue;
        const l = len(n) || 1;
        const o = disp.get(v) ?? [0, 0, 0];
        disp.set(v, [
          o[0] + (h * n[0]) / l,
          o[1] + (h * n[1]) / l,
          o[2] + (h * n[2]) / l,
        ]);
      }
      // the band's own region
      tris = tris.map((t, k) => {
        if (!cand[k]) return t;
        const [a, b, c] = t.v.map(I.at);
        const m: Vec3 = [
          (a[0] + b[0] + c[0]) / 3,
          (a[1] + b[1] + c[1]) / 3,
          (a[2] + b[2] + c[2]) / 3,
        ];
        if (lineDistance(proj(m), L.points, R.closed) >= outer - 1e-9) return t;
        touched++;
        const i = t.region.lastIndexOf("~");
        const mat = R.material ?? (i < 0 ? null : t.region.slice(i + 1));
        return {
          ...t,
          region: withMaterial(`${I.op}:${R.kind}.${R.name}`, mat),
        };
      });
      cand = new Uint8Array(0);
    }
    if (!touched)
      throw new LineError(
        `rails ${I.op}: ${what} does not cross ${I.op}'s faces turned to the ${L0.view} view`,
        `${I.op}: ${what}`,
        `state its points where the body is seen in the ${L0.view} view (${L0.view === "top" ? "[x, z]" : L0.view === "left" || L0.view === "right" ? "[z, y]" : "[x, y]"}), or as points [x, y, z] on the body`,
      );
    const P = R.profile;
    const shape =
      R.kind === "groove"
        ? `${r3(2 * P[P.length - 1][0])} m wide, ${r3(-P[0][1])} m deep in ${P.length === 2 ? "2 facets (a V)" : "3 facets (walls and a floor)"}`
        : R.kind === "frame"
          ? `${r3(2 * P[1][0])} m wide on top, ${r3(P[0][1])} m proud, walls ${r3(P[2][0] - P[1][0])} m out at the foot`
          : `${r3(2 * P[1][0])} m across, its line ${r3(Math.abs(P[0][1]))} m ${P[0][1] < 0 ? "in (a valley)" : "out (a ridge)"}`;
    let fold = "";
    if (R.kind === "crease") {
      const angs = foldsAlong(tris, centre, I.at, disp);
      fold = angs.length
        ? `; fold reached across it ${r1(angs[0])} to ${r1(angs[angs.length - 1])} deg (median ${r1(angs[Math.floor(angs.length / 2)])}, asked ${r1(R.angle!)})`
        : "; fold not measured (no edge on its line)";
    }
    words.push(
      `${what}: ${shape}, along a ${R.closed ? "closed " : ""}line of ${L0.points.length} points seen from the ${L0.view}${I.mirror ? " (and its mirror)" : ""}; ${touched} triangles in region ${I.op}:${R.kind}.${R.name}${fold}`,
    );
  }
  // every corner of a cut face moved a micrometre along its normal (a fixed amount per vertex),
  // so no edge lies exactly in the plane of a face beside it that it does not touch (the validity
  // test of an edge lying in a face's plane is ill-posed and finds false crossings)
  if (reliefs.length || cutPaints) {
    const vn = new Map<number, Vec3>();
    for (const t of tris) {
      if (!mine(t) || !t.v.some((v) => v >= firstNew)) continue;
      const n = normalOf(t);
      for (const v of t.v) {
        const a = vn.get(v) ?? [0, 0, 0];
        vn.set(v, [a[0] + n[0], a[1] + n[1], a[2] + n[2]]);
      }
    }
    for (const [v, n] of vn) {
      const l = len(n) || 1;
      const j = 1e-6 * ((((v * 2654435761) >>> 0) % 2001) / 1000 - 1);
      const o = disp.get(v) ?? [0, 0, 0];
      disp.set(v, [
        o[0] + (j * n[0]) / l,
        o[1] + (j * n[1]) / l,
        o[2] + (j * n[2]) / l,
      ]);
    }
  }
  if (missed)
    words.push(
      `warning: ${missed} piece${missed === 1 ? "" : "s"} of the lines could not be made mesh edges in ${I.op} (a line along a face's edge, or two lines crossing in one face)`,
    );
  return { tris, disp, edges, splits, words };
}

/** The fold across each edge of a line (angle between its two faces' normals), sorted. */
function foldsAlong<T extends LinesTri>(
  tris: T[],
  line: [number, number][],
  at: (v: number) => Vec3,
  disp: Map<number, Vec3>,
): number[] {
  const P = (v: number): Vec3 => {
    const p = at(v);
    const d = disp.get(v);
    return d ? [p[0] + d[0], p[1] + d[1], p[2] + d[2]] : p;
  };
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const want = new Set(line.map(([a, b]) => key(a, b)));
  const by = new Map<string, Vec3[]>();
  for (const t of tris)
    for (let e = 0; e < 3; e++) {
      const k = key(t.v[e], t.v[(e + 1) % 3]);
      if (!want.has(k)) continue;
      const [a, b, c] = t.v.map(P);
      const l = by.get(k) ?? [];
      l.push(cross(sub(b, a), sub(c, a)));
      by.set(k, l);
    }
  const out: number[] = [];
  for (const l of by.values()) {
    if (l.length !== 2) continue;
    const d = len(l[0]) * len(l[1]);
    if (d < 1e-24) continue;
    out.push(
      (Math.acos(Math.max(-1, Math.min(1, dot(l[0], l[1]) / d))) * 180) /
        Math.PI,
    );
  }
  return out.sort((a, b) => a - b);
}

/** A rail relief: rails added either side of a rail, the band lifted by a profile across it. */
export interface RailRelief {
  kind: "crease" | "frame" | "groove";
  rail: string;
  name: string;
  profile: Profile;
  from?: number;
  to?: number;
  /** A crease: the fold to reach at the rail, degrees (its height is found per station). */
  angle?: number;
  valley?: boolean;
}

/**
 * Reliefs on rails: at each station the points `profile` distances along the section either side
 * of the rail become rails (named `<rail>_<kind>K` before it and `<rail>_<kind>K_b` after), and the
 * band between them is lifted along the section's outward normal at the rail by the profile's
 * heights; a crease's height is found so the section turns `angle` deg at the rail. Outside
 * from..to the added rails run together with the rail (no relief there).
 */
export function railReliefs(
  op: string,
  w: { names: string[]; P: Vec3[][]; zs: number[]; mirror: boolean },
  list: RailRelief[],
  insert: (pos: number, name: string, q: Vec3[]) => void,
): string[] {
  const words: string[] = [];
  for (const rr of list) {
    const i0 = w.names.indexOf(rr.rail);
    if (i0 < 0)
      throw new LineError(
        `rails ${op}: ${rr.kind} ${rr.name} names rail "${rr.rail}", which is not one of ${w.names.join(", ")}`,
        `${op}: ${rr.kind} ${rr.name}`,
        `"rail": "${w.names[Math.floor(w.names.length / 2)]}"`,
      );
    const R = w.names.length;
    const ds = rr.profile.map((q) => q[0]).filter((d) => d > 1e-9);
    const hs = rr.profile.filter((q) => q[0] > 1e-9).map((q) => q[1]);
    const h0 = rr.profile[0][0] < 1e-9 ? rr.profile[0][1] : 0;
    const first = w.mirror && i0 === 0;
    const last = w.mirror && i0 === R - 1;
    const before: Vec3[][] = ds.map(() => []);
    const after: Vec3[][] = ds.map(() => []);
    const lo = Math.min(rr.from ?? -Infinity, rr.to ?? Infinity);
    const hi = Math.max(rr.from ?? -Infinity, rr.to ?? Infinity);
    const reached: number[] = [];
    let narrowed = 0;
    w.P.forEach((ring, s) => {
      const z = w.zs[s];
      const p = ring[i0];
      const on = z >= lo - 1e-9 && z <= hi + 1e-9;
      // the full loop in the section plane (a mirrored half with its mirror)
      const loop: Vec3[] = w.mirror
        ? [
            ...ring,
            ...ring
              .slice(1, -1)
              .reverse()
              .map((q) => [-q[0], q[1], q[2]] as Vec3),
          ]
        : ring;
      let area = 0;
      for (let k = 0; k < loop.length; k++) {
        const a = loop[k];
        const b = loop[(k + 1) % loop.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      const N = loop.length;
      const prevOf = (k: number) => loop[(k - 1 + N) % N];
      const nextOf = (k: number) => loop[(k + 1) % N];
      const t = sub(nextOf(i0), prevOf(i0));
      let nrm: Vec3 = area >= 0 ? [t[1], -t[0], 0] : [-t[1], t[0], 0];
      const nl = Math.hypot(nrm[0], nrm[1]) || 1;
      nrm = [nrm[0] / nl, nrm[1] / nl, 0];
      // a point `d` along the loop from the rail, forward (+1) or back (-1), stopping short of the
      // neighbouring rail
      const walk = (dir: 1 | -1, d: number): Vec3 => {
        let k = i0;
        let left = d;
        for (let guard = 0; guard < N; guard++) {
          const a = loop[(k + N) % N];
          const b = loop[(k + dir + N) % N];
          const l = len(sub(b, a));
          if (l >= left || guard === N - 1) {
            const f = l > 1e-12 ? Math.min(1, left / l) : 0;
            return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), z];
          }
          left -= l;
          k += dir;
        }
        return p;
      };
      const room = (dir: 1 | -1) => len(sub(loop[(i0 + dir + N) % N], p));
      const dmax = ds[ds.length - 1];
      const scale = (dir: 1 | -1) => {
        const r = room(dir);
        if (dmax <= 0.45 * r) return 1;
        narrowed++;
        return (0.45 * r) / dmax;
      };
      const sb = first ? 1 : scale(-1);
      const sa = last ? 1 : scale(1);
      const offs = (dir: 1 | -1, sc: number) =>
        ds.map((d) => walk(dir, d * sc));
      const B = first ? [] : offs(-1, sb);
      const A = last ? [] : offs(1, sa);
      let h = on ? h0 : 0;
      if (on && rr.kind === "crease") {
        // the height that makes the section turn `angle` deg at the rail
        const a = B.length ? B[0] : ([-A[0][0], A[0][1], z] as Vec3);
        const b = A.length ? A[0] : ([-B[0][0], B[0][1], z] as Vec3);
        const turn = (hh: number) => {
          const q: Vec3 = [p[0] + hh * nrm[0], p[1] + hh * nrm[1], z];
          const u = sub(q, a);
          const v = sub(b, q);
          const c = u[0] * v[1] - u[1] * v[0];
          const ang =
            (Math.atan2(Math.abs(c), u[0] * v[0] + u[1] * v[1]) * 180) /
            Math.PI;
          // convex (outward) turns count positive
          const conv = (area >= 0 ? -c : c) < 0 ? 1 : -1;
          return ang * conv;
        };
        const target = (rr.angle ?? 20) * (rr.valley ? -1 : 1);
        const base = turn(0);
        if ((target > 0 && base >= target) || (target < 0 && base <= target))
          h = 0;
        else {
          const span = 2 * dmax * Math.max(sa, sb);
          let x0 = 0;
          let x1 = target > 0 ? span : -span;
          for (let it = 0; it < 60; it++) {
            const m = (x0 + x1) / 2;
            if ((turn(m) - target) * (target > 0 ? 1 : -1) < 0) x0 = m;
            else x1 = m;
          }
          h = (x0 + x1) / 2;
        }
        reached.push(Math.abs(turn(h)));
      }
      ring[i0] = [p[0] + h * nrm[0], p[1] + h * nrm[1], z];
      if (first || last) ring[i0] = [p[0], ring[i0][1], z];
      ds.forEach((_, k) => {
        const lift = (q: Vec3): Vec3 =>
          on
            ? [q[0] + hs[k] * nrm[0], q[1] + hs[k] * nrm[1], z]
            : ([...ring[i0]] as Vec3);
        before[k].push(first ? ([...ring[i0]] as Vec3) : lift(B[k]));
        after[k].push(last ? ([...ring[i0]] as Vec3) : lift(A[k]));
      });
    });
    // insert: before the rail the farthest first; after it the nearest first
    let pos = w.names.indexOf(rr.rail);
    const added: string[] = [];
    if (!first)
      for (let k = ds.length - 1; k >= 0; k--) {
        const nm = `${rr.rail}_${rr.kind}${k + 1}`;
        insert(pos, nm, before[k]);
        added.push(nm);
        pos++;
      }
    if (!last)
      for (let k = 0; k < ds.length; k++) {
        const nm = `${rr.rail}_${rr.kind}${k + 1}_b`;
        insert(pos + 1 + k, nm, after[k]);
        added.push(nm);
      }
    reached.sort((a, b) => a - b);
    const P = rr.profile;
    const shape =
      rr.kind === "crease"
        ? `${r3(2 * ds[0])} m across`
        : rr.kind === "frame"
          ? `${r3(2 * P[1][0])} m wide on top, ${r3(P[0][1])} m proud`
          : `${r3(2 * dmaxOf(P))} m wide, ${r3(-P[0][1])} m deep`;
    words.push(
      `${rr.kind} on rail ${rr.rail}: ${shape}${rr.from !== undefined || rr.to !== undefined ? ` from z ${r3(lo)} to ${r3(hi)}` : ""}; rails added ${added.join(", ")}${narrowed ? `; narrowed at ${narrowed} side${narrowed === 1 ? "" : "s"} of stations where the neighbouring rail is close (at most 0.45 of the way to it)` : ""}${reached.length ? `; fold reached across the section at the rail ${r1(reached[0])} to ${r1(reached[reached.length - 1])} deg (asked ${r1(Math.abs(rr.angle ?? 20))})` : ""}`,
    );
  }
  return words;
}

const dmaxOf = (p: Profile) => p[p.length - 1][0];
