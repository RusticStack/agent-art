// A facet graph lifted as a whole, not corner by corner. Every corner is seen, so it lies on its own
// view ray: one unknown (its depth) per corner. A few corners are fixed with certainty (seeds: a
// mirrored pair the graph agrees with, a corner on the centre plane, or a stated rule); every other
// corner follows from the graph: an edge along a known direction from a fixed corner fixes its far
// end, three fixed corners of a face fix the face's plane and its other corners, a face rule (level,
// vertical, parallel to another face) fixes a plane through one or two. The most certain fix is
// taken first. Every further constraint on a fixed corner is a check; one least-squares pass over
// all depths with all constraints (robust loss) follows, and each constraint's residual in px and
// metres is the measure of trust. One wrong assumption shows as a cluster of bad checks round it.
//
// The pool may hold several graphs: a side body and its mirrored copy (two parts), or a body across
// the centre plane (one part that is its own twin). Pairs link a corner to its twin; after the lift
// the far corners are mirrored onto the near side and merged.
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import type { FacetGraph } from "./facetgraph.ts";
import {
  liftOnPlane,
  liftPair,
  mirrorX,
  planeFit,
  projectB,
  rayOf,
  solve,
  type Plane,
  type Px,
} from "./symmetry.ts";

export type Axis = "x" | "y" | "z";
export const AXES: Record<Axis, V3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const D2 = (p: Px, q: Px) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const DEG = 180 / Math.PI;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;
const fmtV = (v: V3) => `[${v.map((x) => x.toFixed(2)).join(", ")}]`;

/** The vanishing point of a world direction, homogeneous (w = 0: at infinity). */
export function vanishing(B: Basis, d: V3): V3 {
  const a = dot(B.r, d);
  const b = dot(B.u, d);
  const c = dot(B.f, d);
  return [B.cx * c + B.F * a, B.cy * c - B.F * b, c];
}

/** Angle (deg, 0..90) between the picture line p-q and the line from its middle to the vanishing point of d. */
export function vpAngle(B: Basis, p: Px, q: Px, d: V3): number {
  const v = vanishing(B, d);
  const m: Px = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let dx: number;
  let dy: number;
  if (Math.abs(v[2]) > 1e-9) {
    dx = v[0] / v[2] - m[0];
    dy = v[1] / v[2] - m[1];
  } else {
    dx = v[0];
    dy = v[1];
  }
  const ex = q[0] - p[0];
  const ey = q[1] - p[1];
  const l = Math.hypot(ex, ey) * Math.hypot(dx, dy);
  if (l < 1e-12) return 90;
  return Math.acos(Math.min(1, Math.abs(ex * dx + ey * dy) / l)) * DEG;
}

export type EdgeLabel = {
  axis: Axis | "free";
  /** Angle to the label's vanishing point (to the nearest axis' for a free edge), deg. */
  deg: number;
  /** The nearest axis and its angle. */
  near: { axis: Axis; deg: number };
  stated: boolean;
  /** Allowed angle for this edge (the stated angle plus 1.5 px over half its length), deg. */
  allow: number;
};

/**
 * Edge labels from the camera: an edge whose picture line passes through the vanishing point of
 * x, y or z within `tolDeg` (plus 1.5 px over half the edge's length) runs along that axis; else
 * it is free. Stated labels (edge index -> axis or "free") win.
 */
export function labelEdges(
  g: FacetGraph,
  B: Basis,
  tolDeg = 2,
  stated: Map<number, Axis | "free"> = new Map(),
): EdgeLabel[] {
  return g.edges.map((e, i) => {
    const p = g.corners[e.a - 1].at;
    const q = g.corners[e.b - 1].at;
    const l = D2(p, q);
    const angs = (["x", "y", "z"] as Axis[])
      .map((axis) => ({ axis, deg: vpAngle(B, p, q, AXES[axis]) }))
      .sort((a, b) => a.deg - b.deg);
    const near = { axis: angs[0].axis, deg: r1(angs[0].deg) };
    const allow = tolDeg + Math.atan2(1.5, Math.max(1, l / 2)) * DEG;
    const st = stated.get(i);
    if (st) {
      const deg =
        st === "free"
          ? near.deg
          : r1(angs.find((a) => a.axis === st)?.deg ?? 90);
      return { axis: st, deg, near, stated: true, allow };
    }
    if (angs[0].deg <= allow)
      return { axis: angs[0].axis, deg: near.deg, near, stated: false, allow };
    return { axis: "free", deg: near.deg, near, stated: false, allow };
  });
}

// ---------------------------------------------------------------------------------------------
// The pool: the corners and edges of one or more graphs, with global numbers.

export type FaceRule = "level" | "vertical" | { parallel_to: number };

export type PoolGraph = {
  part: string;
  g: FacetGraph;
  labels: EdgeLabel[];
  /** Edge numbers (1-based) of edges parallel in space, per group. */
  parallel?: number[][];
  /** Face number (1-based) -> rule; parallel_to is a face number of the same graph. */
  faceRules?: Map<number, FaceRule>;
};

export type PoolCorner = {
  id: number;
  part: string;
  n: number;
  at: Px;
  name: string;
};
type PoolEdge = {
  a: number;
  b: number;
  label: EdgeLabel;
  name: string;
};
type PoolFace = { v: number[]; name: string; part: string; rule?: FaceRule };

export type Pool = {
  corners: PoolCorner[];
  edges: PoolEdge[];
  faces: PoolFace[];
  parallel: { edges: number[]; name: string }[];
  /** The first graph's part (the near side). */
  main: string;
};

/** The graphs as one pool; the first graph's names are bare (c3, e2, f1), the others' prefixed. */
export function makePool(graphs: PoolGraph[]): Pool {
  const corners: PoolCorner[] = [];
  const edges: PoolEdge[] = [];
  const faces: PoolFace[] = [];
  const parallel: Pool["parallel"] = [];
  graphs.forEach((G, gi) => {
    const pre = gi === 0 ? "" : `${G.part}.`;
    const base = corners.length;
    for (const c of G.g.corners)
      corners.push({
        id: corners.length,
        part: G.part,
        n: c.n,
        at: c.at,
        name: `${pre}c${c.n}`,
      });
    const ebase = edges.length;
    G.g.edges.forEach((e, k) =>
      edges.push({
        a: base + e.a - 1,
        b: base + e.b - 1,
        label: G.labels[k],
        name: `${pre}e${k + 1}`,
      }),
    );
    const fbase = faces.length;
    G.g.faces.forEach((f, k) => {
      const r = G.faceRules?.get(k + 1);
      faces.push({
        v: f.map((n) => base + n - 1),
        name: `${pre}f${k + 1}`,
        part: G.part,
        rule:
          r && typeof r === "object"
            ? { parallel_to: fbase + r.parallel_to - 1 }
            : r,
      });
    });
    (G.parallel ?? []).forEach((grp) =>
      parallel.push({
        edges: grp.map((n) => ebase + n - 1),
        name: grp.map((n) => `${pre}e${n}`).join("|"),
      }),
    );
  });
  return { corners, edges, faces, parallel, main: graphs[0]?.part ?? "" };
}

// ---------------------------------------------------------------------------------------------
// Seeds.

export type Box = { lo: V3; hi: V3 };

export type StatedSeed =
  | { corner: number; kind: "y"; y: number }
  | { corner: number; kind: "plane"; plane: Plane; name: string }
  | { corner: number; kind: "point"; at: V3; name: string }
  | { corner: number; kind: "twin"; twin: Px; name: string };

export type Seed = {
  kind: "pair" | "centre" | "stated" | "pairpx";
  /** Pool corner ids: [near, twin] for a pair of pool corners, [corner] else. */
  corners: number[];
  at: V3;
  twinPx?: Px;
  evidence: string;
  /** Picture px residual of the pair, when a pair. */
  residual_px?: number;
  /** Neighbour edges matched after mirroring. */
  match?: number;
  /** The key a later lift bans it by. */
  key: string;
  stated?: StatedSeed;
};

/** A twin-side line from a corner: unit direction and its far end. */
type Seg = { dir: Px; far: Px; name: string };

export type SeedOptions = {
  /** Px a twin may lie off the twin line (3). */
  within?: number;
  /** Largest pair residual, px (1.5). */
  maxRes?: number;
  /** Matching neighbour edges a pair needs (2). */
  minMatch?: number;
  /** Angle a mirrored neighbour edge may be off, deg (4). */
  matchDeg?: number;
  /** The body box: a pair's lift must lie in it. */
  box?: Box | null;
  /** +1 or -1: the side of x the near corners lie on. */
  side: number;
  /** Store corners and lines as twin candidates (when no twin graph is in the pool). */
  store?: {
    corners: { n: number; at: Px }[];
    lines: { n: number; a: Px; b: Px }[];
  };
  /** Corners of this part may be their own twin (a body across the centre plane). */
  centre?: boolean;
  joinPx?: number;
  /** Pairs ruled out by an earlier lift ("<near id>,<twin id or x,y>"). */
  banned?: Set<string>;
};

export type SeedResult = {
  seeds: Seed[];
  rejected: string[];
};

const inBox = (b: Box | null | undefined, p: V3) =>
  !b || [0, 1, 2].every((k) => p[k] >= b.lo[k] && p[k] <= b.hi[k]);

function boxText(b: Box): string {
  return `x ${b.lo[0].toFixed(1)}..${b.hi[0].toFixed(1)}, y ${b.lo[1].toFixed(1)}..${b.hi[1].toFixed(1)}, z ${b.lo[2].toFixed(1)}..${b.hi[2].toFixed(1)} m`;
}

/** Perpendicular distance of q from the twin line (toward the x vanishing point) through p, px. */
function offTwinLine(B: Basis, p: Px, q: Px): { off: number; along: number } {
  const v = vanishing(B, AXES.x);
  let dir: Px;
  if (Math.abs(v[2]) > 1e-9) {
    const vp: Px = [v[0] / v[2], v[1] / v[2]];
    const l = D2(vp, p) || 1;
    dir = [(vp[0] - p[0]) / l, (vp[1] - p[1]) / l];
  } else {
    const l = Math.hypot(v[0], v[1]) || 1;
    dir = [v[0] / l, v[1] / l];
  }
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  return {
    off: Math.abs(dx * dir[1] - dy * dir[0]),
    along: dx * dir[0] + dy * dir[1],
  };
}

/** Metres a lifted point moves when one of its picture marks moves 1 px (worst of the shifts). */
function pairSens(B: Basis, a: Px, b: Px, X: V3): number {
  let w = 0;
  for (const [da, db] of [
    [
      [1, 0],
      [0, 0],
    ],
    [
      [0, 1],
      [0, 0],
    ],
    [
      [0, 0],
      [1, 0],
    ],
    [
      [0, 0],
      [0, 1],
    ],
  ] as [Px, Px][]) {
    const Y = liftPair(
      B,
      [a[0] + da[0], a[1] + da[1]],
      [b[0] + db[0], b[1] + db[1]],
    ).at;
    w = Math.max(w, len(sub(Y, X)));
  }
  return w;
}

function depthPerPx(B: Basis, X: V3): number {
  return Math.max(1e-9, dot(sub(X, B.P), B.f)) / B.F;
}

/**
 * Seeds: mirrored pairs the graph agrees with (matching neighbour edges after mirroring, the lift
 * inside the body box on the near side), corners on the centre plane (two of their edges mirror
 * each other), and stated seeds. Everything else that looked like a pair is listed with the reason.
 */
export function proposeSeeds(
  pool: Pool,
  B: Basis,
  o: SeedOptions,
  stated: StatedSeed[] = [],
): SeedResult {
  const within = o.within ?? 3;
  const maxRes = o.maxRes ?? 1.5;
  const minMatch = o.minMatch ?? 2;
  const matchDeg = o.matchDeg ?? 4;
  const joinPx = o.joinPx ?? 8;
  const C = pool.corners;
  const nbr = (i: number) =>
    pool.edges
      .filter((e) => e.a === i || e.b === i)
      .map((e) => ({ e, k: e.a === i ? e.b : e.a }));
  const segsOfPool = (j: number): Seg[] =>
    nbr(j).map(({ e, k }) => {
      const d = D2(C[k].at, C[j].at) || 1;
      return {
        dir: [(C[k].at[0] - C[j].at[0]) / d, (C[k].at[1] - C[j].at[1]) / d],
        far: C[k].at,
        name: e.name,
      };
    });
  const segsOfStore = (t: Px): Seg[] => {
    const out: Seg[] = [];
    for (const l of o.store?.lines ?? [])
      for (const [p, q] of [
        [l.a, l.b],
        [l.b, l.a],
      ] as [Px, Px][]) {
        if (D2(p, t) > joinPx) continue;
        const d = D2(p, q) || 1;
        out.push({
          dir: [(q[0] - p[0]) / d, (q[1] - p[1]) / d],
          far: q,
          name: `line ${l.n}`,
        });
      }
    return out;
  };
  const size =
    o.box && o.box.hi
      ? Math.max(...[0, 1, 2].map((k) => o.box!.hi[k] - o.box!.lo[k]))
      : 10;
  /** Neighbour edges of corner i matched at its twin (picture at tAt, segments segs), with i lifted to X. */
  const matchAt = (
    i: number,
    X: V3,
    tAt: Px,
    segs: Seg[],
  ): { n: number; of: number; notes: string[] } => {
    const notes: string[] = [];
    let n = 0;
    const N = nbr(i);
    const h = 0.05 * size;
    const used = new Set<string>();
    for (const { e, k } of N) {
      const Lb = e.label;
      let best: { s: Seg; deg: number } | null = null;
      if (Lb.axis !== "free") {
        const A = AXES[Lb.axis];
        // the 3D sense of the edge: the one that moves toward its far corner in the picture
        const p0 = projectB(B, X);
        const p1 = projectB(B, add(X, mul(A, h)));
        if (!p0 || !p1) continue;
        const toK: Px = [C[k].at[0] - C[i].at[0], C[k].at[1] - C[i].at[1]];
        const s =
          (p1[0] - p0[0]) * toK[0] + (p1[1] - p0[1]) * toK[1] >= 0 ? 1 : -1;
        const MX = mirrorX(X);
        const q0 = projectB(B, MX);
        const q1 = projectB(B, add(MX, mul(mirrorX(A), s * h)));
        if (!q0 || !q1) continue;
        const ql = D2(q0, q1) || 1;
        const ex: Px = [(q1[0] - q0[0]) / ql, (q1[1] - q0[1]) / ql];
        for (const sg of segs) {
          if (used.has(sg.name)) continue;
          const c = sg.dir[0] * ex[0] + sg.dir[1] * ex[1];
          const deg = Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
          if (deg <= matchDeg + Lb.allow && (!best || deg < best.deg))
            best = { s: sg, deg };
        }
        if (best) {
          n++;
          used.add(best.s.name);
          notes.push(`${e.name} ${Lb.axis} ${r1(best.deg)} deg`);
        }
      } else {
        // free: the mirrored edge ends on the twin line of the far corner
        let bestOff = Infinity;
        let bs: Seg | null = null;
        for (const sg of segs) {
          if (used.has(sg.name)) continue;
          const { off } = offTwinLine(B, C[k].at, sg.far);
          const segLen = D2(sg.far, tAt);
          if (off <= Math.max(within, 0.06 * segLen) && off < bestOff) {
            // the far end lifts with the far corner on the near side
            const Y = liftPair(B, C[k].at, sg.far);
            if (Y.behind || Y.at[0] * o.side <= 0) continue;
            bestOff = off;
            bs = sg;
          }
        }
        if (bs) {
          n++;
          used.add(bs.name);
          notes.push(`${e.name} free ${r1(bestOff)} px`);
        }
      }
    }
    return { n, of: N.length, notes };
  };

  type Cand = {
    i: number;
    j: number | null;
    twin: Px;
    twinName: string;
    X: V3;
    res: number;
    match: { n: number; of: number; notes: string[] };
    box: boolean;
  };
  const best = new Map<number, Cand[]>();
  const seen = new Map<number, string>();
  for (const c of C) {
    if (c.part !== pool.main) continue;
    const cands: Cand[] = [];
    const tryTwin = (j: number | null, at: Px, name: string, segs: Seg[]) => {
      if (o.banned?.has(`${c.id},${j ?? at.join(",")}`)) return;
      const { off, along } = offTwinLine(B, c.at, at);
      if (off > within || Math.abs(along) < 4) return;
      const L = liftPair(B, c.at, at);
      if (L.behind) return;
      if (L.at[0] * o.side <= 0.02) return;
      if (L.residualPx > maxRes) {
        seen.set(
          c.id,
          seen.get(c.id) ??
            `${name} on its twin line, residual ${r2(L.residualPx)} px (over ${maxRes})`,
        );
        return;
      }
      const match = matchAt(c.id, L.at, at, segs);
      cands.push({
        i: c.id,
        j,
        twin: at,
        twinName: name,
        X: L.at,
        res: L.residualPx,
        match,
        box: inBox(o.box, L.at),
      });
    };
    const poolTw = C.filter(
      (t) => t.id !== c.id && (t.part !== c.part || o.centre),
    );
    for (const t of poolTw) tryTwin(t.id, t.at, t.name, segsOfPool(t.id));
    if (o.store && poolTw.length === 0)
      for (const s of o.store.corners)
        tryTwin(null, s.at, `store corner ${s.n}`, segsOfStore(s.at));
    cands.sort(
      (a, b) =>
        Number(b.box) - Number(a.box) || b.match.n - a.match.n || a.res - b.res,
    );
    best.set(c.id, cands);
  }
  const seeds: Seed[] = [];
  const rejected: string[] = [];
  const takenTwin = new Map<string, number>();
  const ok = (cd: Cand) => cd.box && cd.match.n >= minMatch;
  // most matches first, so a contested twin goes to the corner the graph agrees with most
  const order = [...best.entries()].sort((a, b) => {
    const A = a[1][0];
    const Bc = b[1][0];
    return (
      (Bc ? Bc.match.n : -1) - (A ? A.match.n : -1) ||
      (A?.res ?? 9) - (Bc?.res ?? 9)
    );
  });
  for (const [i, cands] of order) {
    const nm = C[i].name;
    if (!cands.length) {
      if (seen.has(i)) rejected.push(`${nm}: ${seen.get(i)}`);
      continue;
    }
    const good = cands.filter(ok);
    if (!good.length) {
      const b = cands[0];
      const why = !b.box
        ? `lifts outside the body box to ${fmtV(b.X)} m (box ${boxText(o.box!)})`
        : `${b.match.n} of ${b.match.of} neighbour edges match after mirroring${b.match.notes.length ? ` (${b.match.notes.join(", ")})` : ""}, needs ${minMatch}`;
      rejected.push(
        `${nm}: ${b.twinName} on its twin line (${r2(b.res)} px) but ${why}${cands.length > 1 ? `; ${cands.length - 1} other candidate${cands.length > 2 ? "s" : ""} fare no better` : ""}`,
      );
      continue;
    }
    const top = good[0];
    const rival = good.find(
      (g2) =>
        g2 !== top &&
        g2.match.n === top.match.n &&
        len(sub(g2.X, top.X)) > 0.05 * size,
    );
    if (rival) {
      rejected.push(
        `${nm}: two twins fit equally (${top.twinName} and ${rival.twinName}, ${top.match.n} edges each, lifts ${len(sub(rival.X, top.X)).toFixed(2)} m apart): not a seed; state one with "seeds":{"${nm}":{"twin":"<corner>"}}`,
      );
      continue;
    }
    const key = top.j !== null ? `p${top.j}` : top.twin.join(",");
    if (takenTwin.has(`p${i}`)) continue;
    if (takenTwin.has(key)) {
      rejected.push(
        `${nm}: its twin ${top.twinName} is already the twin of ${C[takenTwin.get(key)!].name}, which the graph agrees with more`,
      );
      continue;
    }
    takenTwin.set(key, i);
    if (top.j !== null) takenTwin.set(`p${i}`, top.j);
    seeds.push({
      kind: top.j !== null ? "pair" : "pairpx",
      corners: top.j !== null ? [i, top.j] : [i],
      at: top.X,
      twinPx: top.twin,
      residual_px: r2(top.res),
      match: top.match.n,
      key: `${i},${top.j ?? top.twin.join(",")}`,
      evidence: `pair with ${top.twinName} (${r2(top.res)} px); ${top.match.n} of ${top.match.of} neighbour edges match after mirroring (${top.match.notes.join(", ")}); inside the body box`,
    });
  }
  // a twin corner of the pool taken by a seed is not a seed itself
  const inSeed = new Set(seeds.flatMap((s) => s.corners));
  // corners on the centre plane: two of their edges are mirror images (the far end of one on the
  // twin line of the other's), and the lift on x = 0 lies in the box
  if (o.centre)
    for (const c of C) {
      if (inSeed.has(c.id) || o.banned?.has(`${c.id},centre`)) continue;
      const N = nbr(c.id);
      let found: string | null = null;
      for (let a = 0; a < N.length && !found; a++)
        for (let b = a + 1; b < N.length && !found; b++) {
          const ka = C[N[a].k].at;
          const kb = C[N[b].k].at;
          const { off, along } = offTwinLine(B, ka, kb);
          if (off > within || Math.abs(along) < 4) continue;
          const Y = liftPair(B, ka, kb);
          if (Y.behind || Y.residualPx > maxRes) continue;
          if (Math.abs(Y.at[0]) < 0.02) continue;
          found = `${N[a].e.name} and ${N[b].e.name} mirror each other (${r2(Y.residualPx)} px)`;
        }
      if (!found) continue;
      const X = liftOnPlane(B, c.at, { point: [0, 0, 0], normal: [1, 0, 0] });
      if (!X || !inBox(o.box, X)) {
        rejected.push(
          `${c.name}: ${found}, but its lift on the centre plane lies outside the body box`,
        );
        continue;
      }
      seeds.push({
        kind: "centre",
        key: `${c.id},centre`,
        corners: [c.id],
        at: X,
        evidence: `on the centre plane: ${found}`,
      });
      inSeed.add(c.id);
    }
  for (const s of stated) {
    const c = C[s.corner];
    let X: V3 | null = null;
    let ev = "";
    if (s.kind === "y") {
      X = liftOnPlane(B, c.at, { point: [0, s.y, 0], normal: [0, 1, 0] });
      ev = `stated: at height y = ${s.y} m`;
    } else if (s.kind === "plane") {
      X = liftOnPlane(B, c.at, s.plane);
      ev = `stated: on plane ${s.name}`;
    } else if (s.kind === "point") {
      const d = rayOf(B, c.at);
      const t = dot(sub(s.at, B.P), d);
      X = add(B.P, mul(d, t));
      ev = `stated: at ${s.name} (${len(sub(X, s.at)).toFixed(3)} m off its ray)`;
    } else {
      const L = liftPair(B, c.at, s.twin);
      X = L.behind ? null : L.at;
      ev = `stated: pair with ${s.name} (${r2(L.residualPx)} px)`;
    }
    if (!X) {
      rejected.push(
        `${c.name}: the stated seed does not lift (its ray misses it)`,
      );
      continue;
    }
    // a stated seed replaces a found one on the same corner
    for (let k = seeds.length - 1; k >= 0; k--)
      if (seeds[k].corners[0] === s.corner) seeds.splice(k, 1);
    seeds.push({
      kind: s.kind === "twin" ? "pairpx" : "stated",
      key: `${s.corner},stated`,
      corners: [s.corner],
      at: X,
      twinPx: s.kind === "twin" ? s.twin : undefined,
      evidence: ev,
      stated: s,
    });
  }
  return { seeds, rejected };
}

// ---------------------------------------------------------------------------------------------
// Propagation and the least-squares pass.

type Con = {
  name: string;
  kind: string;
  corners: number[];
  /** Evaluated as a check only: not used to fix corners or in the least-squares pass. */
  checkOnly?: boolean;
  /** The corners the check is about (default: all its corners). */
  about?: number[];
  /** Residual vector in metres for the current points. */
  res: (X: V3[]) => number[];
};

export type CornerLift = {
  id: number;
  name: string;
  at: V3 | null;
  how: string;
  /** Metres per px when fixed. */
  sens: number;
  /** Checks on this corner after the pass: constraint name, px, metres. */
  checks: { name: string; px: number; m: number }[];
  needs?: string;
};

export type LiftResult = {
  corners: CornerLift[];
  seeds: Seed[];
  rejected: string[];
  checks: {
    name: string;
    px: number;
    m: number;
    bad: boolean;
    corners: number[];
  }[];
  clusters: string[];
  /** Corner ids fixed by the propagation, in order. */
  order: number[];
  /** Twin corners (seed pairs and twins found by mirror images), pool ids. */
  twins: [number, number][];
  /** Camera labels the lift ruled out. */
  cleared?: string[];
  /** px over which a check is bad. */
  badPx: number;
};

/** The closest point on the ray through p to the line through Q along A, with the miss in metres. */
function rayToLine(
  B: Basis,
  p: Px,
  Q: V3,
  A: V3,
): { X: V3; miss: number; sin: number } | null {
  const d = rayOf(B, p);
  const a = unit(A);
  const w0 = sub(B.P, Q);
  const b = dot(d, a);
  const den = 1 - b * b;
  if (den < 1e-10) return null;
  const s = (b * dot(w0, a) - dot(w0, d)) / den;
  if (s <= 0) return null;
  const X = add(B.P, mul(d, s));
  const t = dot(sub(X, Q), a);
  const Y = add(Q, mul(a, t));
  return { X, miss: len(sub(X, Y)), sin: Math.sqrt(den) };
}

/** The plane through 3 or more points; null when they lie on a line. */
function planeOf(pts: V3[]): Plane | null {
  if (pts.length < 3) return null;
  const pl = planeFit(pts);
  // span across the normal: the points must not be (nearly) collinear
  let w = 0;
  for (const a of pts) for (const b of pts) w = Math.max(w, len(sub(a, b)));
  const c = pts.reduce((s, p) => add(s, p), [0, 0, 0] as V3);
  const m = mul(c, 1 / pts.length);
  let far = 0;
  const [p0, p1] = pts
    .flatMap((a) => pts.map((b) => [a, b] as [V3, V3]))
    .reduce((s, ab) =>
      len(sub(ab[0], ab[1])) > len(sub(s[0], s[1])) ? ab : s,
    );
  const ax = unit(sub(p1, p0));
  for (const p of pts) {
    const r = sub(p, m);
    far = Math.max(far, len(sub(r, mul(ax, dot(r, ax)))));
  }
  if (far < 0.08 * w) return null;
  return { point: pl.point, normal: pl.normal };
}

export type LiftOptions = {
  /** px over which a check is bad (2.5). */
  badPx?: number;
  box?: Box | null;
  /** Seeds whose constraints are checks only (a trial lift from fewer seeds). */
  checkSeeds?: Seed[];
  /** No least-squares pass (a trial lift). */
  noLS?: boolean;
  /** px within which a fixed corner's mirror image finds its twin (2). */
  mirrorPx?: number;
};

/** Every corner of the pool lifted from the seeds through the graph, then one least-squares pass. */
export function liftPool(
  pool: Pool,
  B: Basis,
  seedRes: SeedResult,
  o: LiftOptions = {},
): LiftResult {
  const C = pool.corners;
  const n = C.length;
  const rays = C.map((c) => rayOf(B, c.at));
  const X: (V3 | null)[] = C.map(() => null);
  const sens = new Array(n).fill(Infinity);
  const how: string[] = C.map(() => "");
  const order: number[] = [];
  const cons: Con[] = [];
  const badPx = o.badPx ?? 2.5;
  // ---- constraints ----
  const seedCons = (s: Seed, checkOnly: boolean) => {
    const cons0 = cons.length;
    if (s.kind === "pair") {
      const [i, j] = s.corners;
      cons.push({
        name: `pair ${C[i].name}+${C[j].name}`,
        kind: "pair",
        corners: [i, j],
        res: (P) => sub(P[j], mirrorX(P[i])),
      });
    } else if (s.kind === "pairpx") {
      const i = s.corners[0];
      const d = rayOf(B, s.twinPx!);
      cons.push({
        name: `pair ${C[i].name}`,
        kind: "pair",
        corners: [i],
        res: (P) => {
          const v = sub(mirrorX(P[i]), B.P);
          return sub(v, mul(d, dot(v, d)));
        },
      });
    } else if (s.kind === "centre") {
      const i = s.corners[0];
      cons.push({
        name: `centre ${C[i].name}`,
        kind: "centre",
        corners: [i],
        res: (P) => [P[i][0]],
      });
    } else if (s.stated) {
      const st = s.stated;
      const i = s.corners[0];
      if (st.kind === "y")
        cons.push({
          name: `${C[i].name} y`,
          kind: "stated",
          corners: [i],
          res: (P) => [P[i][1] - st.y],
        });
      else if (st.kind === "plane")
        cons.push({
          name: `${C[i].name} on ${st.name}`,
          kind: "stated",
          corners: [i],
          res: (P) => [dot(sub(P[i], st.plane.point), st.plane.normal)],
        });
      else if (st.kind === "point")
        cons.push({
          name: `${C[i].name} at ${st.name}`,
          kind: "stated",
          corners: [i],
          res: (P) => sub(P[i], st.at),
        });
    }
    for (let k = cons0; k < cons.length; k++) cons[k].checkOnly = checkOnly;
  };
  for (const s of seedRes.seeds) seedCons(s, false);
  for (const s of o.checkSeeds ?? []) seedCons(s, true);
  for (const e of pool.edges) {
    if (e.label.axis === "free") continue;
    const A = AXES[e.label.axis];
    cons.push({
      name: `${e.name} along ${e.label.axis}`,
      kind: "axis",
      corners: [e.a, e.b],
      res: (P) => {
        const w = sub(P[e.b], P[e.a]);
        return sub(w, mul(A, dot(w, A)));
      },
    });
  }
  for (const grp of pool.parallel) {
    const es = grp.edges.map((k) => pool.edges[k]);
    cons.push({
      name: `parallel ${grp.name}`,
      kind: "parallel",
      corners: [...new Set(es.flatMap((e) => [e.a, e.b]))],
      res: (P) => {
        const u = unit(sub(P[es[0].b], P[es[0].a]));
        return es.slice(1).flatMap((e) => {
          const w = sub(P[e.b], P[e.a]);
          const s = dot(w, u) >= 0 ? 1 : -1;
          return sub(w, mul(u, s * len(w)));
        });
      },
    });
  }
  for (const f of pool.faces) {
    // flat: each corner against the plane of the face's other corners, so one corner off the
    // face is named by itself
    if (f.v.length >= 4)
      for (const i of f.v)
        cons.push({
          name: `${f.name} flat at ${C[i].name}`,
          kind: "planar",
          corners: f.v,
          about: [i],
          res: (P) => {
            const pl = planeFit(f.v.filter((k) => k !== i).map((k) => P[k]));
            return [dot(sub(P[i], pl.point), pl.normal)];
          },
        });
    const r = f.rule;
    if (r === "level")
      cons.push({
        name: `${f.name} level`,
        kind: "rule",
        corners: f.v,
        res: (P) => {
          const y0 = f.v.reduce((s, i) => s + P[i][1], 0) / f.v.length;
          return f.v.map((i) => P[i][1] - y0);
        },
      });
    else if (r === "vertical")
      cons.push({
        name: `${f.name} vertical`,
        kind: "rule",
        corners: f.v,
        res: (P) => {
          const pts = f.v.map((i) => P[i]);
          const pl = planeFit(pts);
          const w = Math.max(...pts.map((p) => len(sub(p, pl.point))));
          return [pl.normal[1] * w];
        },
      });
    else if (r && typeof r === "object") {
      const o2 = pool.faces[r.parallel_to];
      cons.push({
        name: `${f.name} parallel to ${o2.name}`,
        kind: "rule",
        corners: [...new Set([...f.v, ...o2.v])],
        res: (P) => {
          const a = planeFit(f.v.map((i) => P[i])).normal;
          const b = planeFit(o2.v.map((i) => P[i])).normal;
          const w = Math.max(
            ...f.v.map((i) => len(sub(P[i], P[f.v[0]]))),
            1e-3,
          );
          return mul(cross(a, b), w);
        },
      });
    }
  }
  // ---- propagation: the most certain fix first ----
  type Fix = {
    i: number;
    at: V3;
    sens: number;
    how: string;
    /** A twin found by the mirror image of this fixed corner. */
    twinOf?: number;
  };
  // twins found during the lift: the mirror image of a fixed corner lands on a corner of the pool
  const linked = new Set<string>(
    seedRes.seeds
      .filter((s) => s.kind === "pair")
      .map((s) => [...s.corners].sort((a, b) => a - b).join(",")),
  );
  const mirrorPx = o.mirrorPx ?? 2;
  const link = (a: number, b: number) => {
    const k = [a, b].sort((x, y) => x - y).join(",");
    if (linked.has(k)) return;
    linked.add(k);
    cons.push({
      name: `twin ${C[a].name}+${C[b].name}`,
      kind: "pair",
      corners: [a, b],
      res: (P) => sub(P[b], mirrorX(P[a])),
    });
  };
  const fixIt = (f: Fix) => {
    X[f.i] = f.at;
    sens[f.i] = f.sens;
    how[f.i] = f.how;
    order.push(f.i);
    if (f.twinOf !== undefined) link(f.twinOf, f.i);
  };
  for (const s of seedRes.seeds) {
    if (s.kind === "pair") {
      const [i, j] = s.corners;
      const sv = pairSens(B, C[i].at, C[j].at, s.at);
      if (!X[i]) fixIt({ i, at: s.at, sens: sv, how: `seed: ${s.evidence}` });
      if (!X[j]) {
        const r = rayToLine(B, C[j].at, mirrorX(s.at), [1, 0, 0]);
        fixIt({
          i: j,
          at: r ? r.X : mirrorX(s.at),
          sens: sv,
          how: `seed: twin of ${C[i].name}`,
        });
      }
    } else {
      const i = s.corners[0];
      if (X[i]) continue;
      const sv =
        s.kind === "pairpx"
          ? pairSens(B, C[i].at, s.twinPx!, s.at)
          : depthPerPx(B, s.at) * 2;
      fixIt({ i, at: s.at, sens: sv, how: `seed: ${s.evidence}` });
    }
  }
  const fixesFor = (): Fix[] => {
    const out: Fix[] = [];
    const known = (i: number) => X[i] !== null;
    for (let a = 0; a < n; a++) {
      if (!known(a) || Math.abs(X[a]![0]) < 0.02) continue;
      const q = projectB(B, mirrorX(X[a]!));
      if (!q) continue;
      for (let b = 0; b < n; b++) {
        if (b === a || known(b)) continue;
        const d = D2(C[b].at, q);
        if (d > mirrorPx) continue;
        const r = rayToLine(B, C[b].at, mirrorX(X[a]!), [1, 0, 0]);
        if (!r) continue;
        out.push({
          i: b,
          at: r.X,
          sens: sens[a] + d * depthPerPx(B, r.X),
          how: `twin of ${C[a].name} (its mirror image lands ${r2(d)} px from it)`,
          twinOf: a,
        });
      }
    }
    for (const e of pool.edges) {
      if (e.label.axis === "free") continue;
      for (const [a, b] of [
        [e.a, e.b],
        [e.b, e.a],
      ]) {
        if (!known(a) || known(b)) continue;
        const r = rayToLine(B, C[b].at, X[a]!, AXES[e.label.axis]);
        if (!r) continue;
        const dp = depthPerPx(B, r.X);
        out.push({
          i: b,
          at: r.X,
          sens: (sens[a] + dp) / Math.max(r.sin, 1e-3),
          how: `along ${e.label.axis} from ${C[a].name} (${e.name}), miss ${r2(r.miss / dp)} px`,
        });
      }
    }
    for (const grp of pool.parallel) {
      const es = grp.edges.map((k) => pool.edges[k]);
      const ref = es.find((e) => known(e.a) && known(e.b));
      if (!ref) continue;
      const A = unit(sub(X[ref.b]!, X[ref.a]!));
      for (const e of es)
        for (const [a, b] of [
          [e.a, e.b],
          [e.b, e.a],
        ]) {
          if (!known(a) || known(b)) continue;
          const r = rayToLine(B, C[b].at, X[a]!, A);
          if (!r) continue;
          const dp = depthPerPx(B, r.X);
          out.push({
            i: b,
            at: r.X,
            sens:
              (sens[a] + Math.max(sens[ref.a], sens[ref.b]) + dp) /
              Math.max(r.sin, 1e-3),
            how: `parallel to ${ref.name} from ${C[a].name} (${e.name}), miss ${r2(r.miss / dp)} px`,
          });
        }
    }
    for (const s of seedRes.seeds)
      if (s.kind === "pair") {
        const [i, j] = s.corners;
        for (const [a, b] of [
          [i, j],
          [j, i],
        ])
          if (known(a) && !known(b)) {
            const r = rayToLine(B, C[b].at, mirrorX(X[a]!), [1, 0, 0]);
            if (r)
              out.push({
                i: b,
                at: r.X,
                sens: sens[a],
                how: `twin of ${C[a].name}`,
              });
          }
      }
    for (const f of pool.faces) {
      const kn = f.v.filter(known);
      const un = f.v.filter((i) => !known(i));
      if (!un.length || !kn.length) continue;
      let plane: Plane | null = null;
      let what = "";
      if (kn.length >= 3) {
        plane = planeOf(kn.map((i) => X[i]!));
        what = `on ${f.name}'s plane (${kn.map((i) => C[i].name).join(", ")})`;
      }
      if (!plane && f.rule === "level") {
        plane = { point: X[kn[0]]!, normal: [0, 1, 0] };
        what = `on ${f.name}, level through ${C[kn[0]].name}`;
      }
      if (!plane && f.rule === "vertical" && kn.length >= 2) {
        const w = sub(X[kn[1]]!, X[kn[0]]!);
        const nrm = cross(w, [0, 1, 0]);
        if (len(nrm) > 1e-6) {
          plane = { point: X[kn[0]]!, normal: unit(nrm) };
          what = `on ${f.name}, vertical through ${C[kn[0]].name}, ${C[kn[1]].name}`;
        }
      }
      if (!plane && f.rule && typeof f.rule === "object") {
        const o2 = pool.faces[f.rule.parallel_to];
        const ok2 = o2.v.filter(known);
        const p2 = ok2.length >= 3 ? planeOf(ok2.map((i) => X[i]!)) : null;
        if (p2) {
          plane = { point: X[kn[0]]!, normal: p2.normal };
          what = `on ${f.name}, parallel to ${o2.name} through ${C[kn[0]].name}`;
        }
      }
      if (!plane) continue;
      const base = Math.max(...kn.map((i) => sens[i]));
      for (const i of un) {
        const at = liftOnPlane(B, C[i].at, plane);
        if (!at) continue;
        const sn = Math.abs(dot(rays[i], plane.normal));
        out.push({
          i,
          at,
          sens: (base + depthPerPx(B, at)) / Math.max(sn, 1e-3),
          how: what,
        });
      }
    }
    return out;
  };
  for (let guard = 0; guard < n; guard++) {
    // a fix outside the body box, or one that moves over 5 % of the box per px, is not taken
    // (and none nearer the camera than half the nearest seed: a plane through the eye)
    const nearest = Math.min(
      ...order.map((i) => dot(sub(X[i]!, B.P), B.f)),
      Infinity,
    );
    const fx = fixesFor().filter(
      (f) =>
        dot(sub(f.at, B.P), B.f) > 0.5 * nearest &&
        (!o.box || (inBox(o.box, f.at) && f.sens <= 0.05 * boxSize(o.box))),
    );
    if (!fx.length) break;
    fx.sort((a, b) => a.sens - b.sens);
    fixIt(fx[0]);
  }
  // fixed corners whose mirror images land on each other are twins: a check (and a link)
  for (let a = 0; a < n; a++) {
    if (!X[a] || Math.abs(X[a]![0]) < 0.02) continue;
    const q = projectB(B, mirrorX(X[a]!));
    if (!q) continue;
    for (let b = 0; b < n; b++)
      if (
        b !== a &&
        X[b] &&
        D2(C[b].at, q) <= mirrorPx &&
        X[b]![0] * X[a]![0] < 0
      )
        link(a, b);
  }
  // ---- one least-squares pass over the depths of the fixed corners, Cauchy loss ----
  const ids = order.slice();
  const pos = new Map(ids.map((i, k) => [i, k]));
  const live = cons.filter((c) => c.corners.every((i) => X[i] !== null));
  const fitted = live.filter((c) => !c.checkOnly);
  const lam = ids.map((i) => dot(sub(X[i]!, B.P), rays[i]));
  const pts = (l: number[]): V3[] =>
    C.map((_, i) =>
      pos.has(i) ? add(B.P, mul(rays[i], l[pos.get(i)!])) : (X[i] ?? [0, 0, 0]),
    );
  const depthM = (i: number) => depthPerPx(B, X[i]!);
  const sigma =
    badPx *
    (ids.length ? ids.reduce((s, i) => s + depthM(i), 0) / ids.length : 0.01);
  const resAll = (l: number[]) => {
    const P = pts(l);
    return fitted.map((c) => c.res(P));
  };
  const cost = (R: number[][]) =>
    R.reduce((s, r) => {
      const q = r.reduce((a, v) => a + v * v, 0);
      return s + sigma * sigma * Math.log(1 + q / (sigma * sigma));
    }, 0);
  let l = lam.slice();
  let R = resAll(l);
  let mu = 1e-3;
  if (ids.length && fitted.length && !o.noLS)
    for (let it = 0; it < 40; it++) {
      const w = R.map((r) => {
        const q = r.reduce((a, v) => a + v * v, 0);
        return 1 / (1 + q / (sigma * sigma));
      });
      const m = ids.length;
      const A = Array.from({ length: m }, () => new Array(m).fill(0));
      const g = new Array(m).fill(0);
      const h = 1e-6;
      const J: number[][][] = [];
      for (let k = 0; k < m; k++) {
        const l2 = l.slice();
        l2[k] += h * Math.max(1, Math.abs(l[k]));
        const dl = l2[k] - l[k];
        const R2 = resAll(l2);
        J.push(R2.map((r, ci) => r.map((v, vi) => (v - R[ci][vi]) / dl)));
      }
      for (let ci = 0; ci < R.length; ci++)
        for (let vi = 0; vi < R[ci].length; vi++) {
          for (let a = 0; a < m; a++) {
            const ja = J[a][ci][vi];
            if (!ja) continue;
            g[a] += w[ci] * ja * R[ci][vi];
            for (let b = 0; b < m; b++) A[a][b] += w[ci] * ja * J[b][ci][vi];
          }
        }
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const M = A.map((row, a) =>
          row.map((v, b) => (a === b ? v * (1 + mu) + 1e-12 : v)),
        );
        const step = solve(M, g);
        if (!step) break;
        const l2 = l.map((v, k) => v - step[k]);
        const R2 = resAll(l2);
        if (cost(R2) < cost(R)) {
          l = l2;
          R = R2;
          mu = Math.max(1e-7, mu / 3);
          improved = true;
          break;
        }
        mu *= 4;
      }
      if (!improved) break;
    }
  const P = pts(l);
  for (const i of ids) X[i] = P[i];
  // ---- checks ----
  const Pf = pts(l);
  const checks = live.map((c) => {
    const r = c.res(Pf);
    const m = Math.sqrt(
      r.reduce((a, v) => a + v * v, 0) / Math.max(1, r.length),
    );
    const dp = c.corners.reduce((s, i) => s + depthM(i), 0) / c.corners.length;
    const px = m / dp;
    return {
      name: c.name,
      px: r2(px),
      m: Math.round(m * 1000) / 1000,
      bad: px > badPx,
      ab: c.about ?? c.corners,
    };
  });
  const corners: CornerLift[] = C.map((c, i) => ({
    id: i,
    name: c.name,
    at: X[i],
    how: how[i],
    sens: sens[i],
    checks: checks
      .filter((k) => k.ab.includes(i))
      .map((k) => ({ name: k.name, px: k.px, m: k.m })),
  }));
  // ---- clusters of bad checks: connected corners; the assumption most of them share ----
  const bad = checks.filter((k) => k.bad);
  const clusters: string[] = [];
  if (bad.length) {
    const badCorners = new Set(bad.flatMap((k) => k.ab));
    const par = new Map<number, number>();
    const find = (a: number): number => {
      while (par.get(a) !== a) a = par.get(a)!;
      return a;
    };
    for (const i of badCorners) par.set(i, i);
    for (const k of bad)
      for (const i of k.ab) {
        const ra = find(k.ab[0]);
        const rb = find(i);
        if (ra !== rb) par.set(rb, ra);
      }
    const groups = new Map<number, number[]>();
    for (const i of badCorners)
      groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
    for (const grp of groups.values()) {
      const inG = bad.filter((k) => k.ab.some((i) => grp.includes(i)));
      // candidate assumptions: the bad constraints themselves and the fixes of their corners
      const score = new Map<string, { bad: number; all: number }>();
      const bump = (name: string, isBad: boolean) => {
        const s = score.get(name) ?? { bad: 0, all: 0 };
        s.all++;
        if (isBad) s.bad++;
        score.set(name, s);
      };
      for (const k of checks) {
        if (!k.ab.some((i) => grp.includes(i))) continue;
        bump(k.name, k.bad);
      }
      for (const i of grp) {
        const src = how[i].replace(/,? miss .*$/, "");
        const ks = checks.filter((k) => k.ab.includes(i));
        for (const k of ks) bump(`fix of ${C[i].name} (${src})`, k.bad);
      }
      const ranked = [...score.entries()]
        .filter(([, s]) => s.bad >= 1)
        .sort(
          (a, b) =>
            b[1].bad / b[1].all - a[1].bad / a[1].all || b[1].bad - a[1].bad,
        );
      const worst = inG.slice().sort((a, b) => b.px - a.px)[0];
      clusters.push(
        `${grp.map((i) => C[i].name).join(", ")}: ${inG.length} bad check${inG.length > 1 ? "s" : ""} (worst ${worst.name} ${worst.px} px, ${worst.m} m); likely wrong: ${ranked[0] ? `${ranked[0][0]} (bad in ${ranked[0][1].bad} of ${ranked[0][1].all} checks)` : "unclear"}`,
      );
    }
  }
  // ---- corners not reached: the cheapest single statement that would fix each ----
  for (const c of corners) {
    if (c.at) continue;
    c.needs = needsRule(pool, B, X, sens, c.id, o.box ?? null);
  }
  return {
    corners,
    seeds: seedRes.seeds,
    rejected: seedRes.rejected,
    checks: checks.map((k) => ({
      name: k.name,
      px: k.px,
      m: k.m,
      bad: k.bad,
      corners: k.ab,
    })),
    clusters,
    order,
    twins: [...linked].map((k) => k.split(",").map(Number) as [number, number]),
    badPx,
  };
}

/**
 * Seeds that agree with each other through the graph. Each found seed is tried alone: the graph is
 * lifted from it (and the stated seeds) and every other found seed is a check; the seed most
 * others agree with starts the set, and each further seed (most agreed first) joins only when it
 * adds no bad check. A seed that would is ruled out with the checks it breaks; the seeds are then
 * proposed again without it (its corner may find another twin), until nothing more is ruled out.
 * Stated seeds are never ruled out. Then one lift from the agreed seeds with the least-squares pass.
 */
export function liftGraph(
  pool: Pool,
  B: Basis,
  so: SeedOptions,
  stated: StatedSeed[],
  lo: LiftOptions = {},
  maxRounds = 6,
): LiftResult {
  const banned = new Set(so.banned ?? []);
  const dropped: string[] = [];
  const C = pool.corners;
  const nameOf = (s: Seed) => s.corners.map((i) => C[i].name).join(" + ");
  let sr = proposeSeeds(pool, B, { ...so, banned }, stated);
  let agreed: Seed[] = sr.seeds;
  for (let round = 0; round < maxRounds; round++) {
    const found = sr.seeds.filter((s) => !s.stated);
    const fixedS = sr.seeds.filter((s) => s.stated);
    if (found.length <= 1) {
      agreed = sr.seeds;
      break;
    }
    const trial = (seeds: Seed[], checkSeeds: Seed[] = []) =>
      liftPool(
        pool,
        B,
        { seeds: [...fixedS, ...seeds], rejected: [] },
        {
          ...lo,
          checkSeeds,
        },
      );
    const pairNames = new Set(
      found.flatMap((s) => [
        `pair ${nameOf(s).replace(" + ", "+")}`,
        `centre ${nameOf(s)}`,
      ]),
    );
    // support: the checks a seed alone explains (good) against those it breaks (bad, twice)
    const sup = found.map((s) => {
      const lr = trial(
        [s],
        found.filter((t) => t !== s),
      );
      const seedChecks = lr.checks.filter((c) => pairNames.has(c.name));
      const bad = lr.checks.filter((c) => c.bad).length;
      return {
        s,
        agree: seedChecks.filter((c) => !c.bad).length,
        bad,
        score: lr.checks.length - 3 * bad,
        reached: lr.corners.filter((c) => c.at).length,
      };
    });
    sup.sort(
      (a, b) =>
        b.score - a.score ||
        b.agree - a.agree ||
        b.reached - a.reached ||
        (b.s.match ?? 0) - (a.s.match ?? 0),
    );
    const base = [sup[0].s];
    const t0 = trial(base);
    let baseBad = new Set(t0.checks.filter((c) => c.bad).map((c) => c.name));
    let baseGood = t0.checks.length - baseBad.size;
    let ruled = 0;
    for (const t of sup.slice(1)) {
      const tr = trial([...base, t.s]);
      const nb = tr.checks.filter((c) => c.bad);
      const fresh = nb.filter((c) => !baseBad.has(c.name));
      const good = tr.checks.length - nb.length;
      // a seed joins when its own pair holds and it breaks few checks for those it adds (a wrong
      // label elsewhere may show once more corners are reached)
      const own = nb.some(
        (c) =>
          pairNames.has(c.name) &&
          c.corners.some((i) => t.s.corners.includes(i)),
      );
      if (!own && fresh.length <= 0.25 * Math.max(0, good - baseGood)) {
        base.push(t.s);
        baseBad = new Set(nb.map((c) => c.name));
        baseGood = good;
        continue;
      }
      if (t.s.stated) continue;
      banned.add(t.s.key);
      ruled++;
      dropped.push(
        `${nameOf(t.s)}: disagrees with the other seeds (with it ${fresh.length || nb.length - baseBad.size} more check${fresh.length === 1 ? "" : "s"} bad: ${(fresh.length
          ? fresh
          : nb
        )
          .sort((a, b) => b.px - a.px)
          .slice(0, 3)
          .map((c) => `${c.name} ${c.px} px`)
          .join(", ")}); it was ${t.s.evidence.split(";")[0]}`,
      );
    }
    agreed = [...fixedS, ...base];
    if (!ruled) break;
    sr = proposeSeeds(pool, B, { ...so, banned }, stated);
  }
  let lr = liftPool(pool, B, { seeds: agreed, rejected: sr.rejected }, lo);
  // a found pair that breaks an axis label which two or more other constraints keep is not a seed
  for (const s of agreed.slice()) {
    if (s.stated || agreed.length < 2) continue;
    const broken = lr.checks.filter(
      (c) => c.bad && / along [xyz]$/.test(c.name),
    );
    if (!broken.length) continue;
    const rest = agreed.filter((t) => t !== s);
    const lr2 = liftPool(pool, B, { seeds: rest, rejected: sr.rejected }, lo);
    const nBad = lr.checks.filter((c) => c.bad).length;
    const nBad2 = lr2.checks.filter((c) => c.bad).length;
    const healed = broken.filter((c) =>
      lr2.checks.some((d) => d.name === c.name && !d.bad),
    );
    if (!healed.length || nBad2 >= nBad) continue;
    if (
      lr2.corners.filter((c) => c.at).length <
      lr.corners.filter((c) => c.at).length
    )
      continue;
    const worst = healed.sort((a, b) => b.px - a.px)[0];
    // the label's corners are held by how many other good checks without the pair
    const keep = lr2.checks.filter(
      (d) =>
        !d.bad &&
        d.name !== worst.name &&
        d.corners.some((i) => worst.corners.includes(i)),
    ).length;
    if (keep < 2) continue;
    agreed = rest;
    lr = lr2;
    banned.add(s.key);
    dropped.push(
      `${nameOf(s)}: breaks the label ${worst.name} (${worst.px} px), which ${keep} other constraints keep; not a seed (it was ${s.evidence.split(";")[0]})`,
    );
  }
  // a label the camera proposed that the lift breaks is cleared when that leaves fewer bad checks
  const cleared: string[] = [];
  for (let k = 0; k < 8; k++) {
    const nBad = lr.checks.filter((c) => c.bad).length;
    const cand = lr.checks
      .filter((c) => c.bad && / along [xyz]$/.test(c.name))
      .sort((a, b) => b.px - a.px)
      .map((c) =>
        pool.edges.find((e) => `${e.name} along ${e.label.axis}` === c.name),
      )
      .find((e) => e && !e.label.stated);
    if (!cand) break;
    const was = { ...cand.label };
    cand.label.axis = "free";
    const lr2 = liftPool(pool, B, { seeds: agreed, rejected: sr.rejected }, lo);
    if (lr2.checks.filter((c) => c.bad).length < nBad) {
      const ck = lr.checks.find(
        (c) => c.name === `${cand.name} along ${was.axis}`,
      );
      cleared.push(
        `${cand.name}: the camera's ${was.axis} label (${was.deg} deg) breaks the lift (${ck?.px} px); taken as free ("labels":{"${cand.name}":"${was.axis}"} states it)`,
      );
      lr = lr2;
    } else {
      cand.label.axis = was.axis;
      break;
    }
  }
  lr.rejected.push(...dropped);
  lr.cleared = cleared;
  return lr;
}

const boxSize = (b: Box) =>
  Math.max(...[0, 1, 2].map((i) => b.hi[i] - b.lo[i]));

function growBox(b: Box, k: number): Box {
  const s = Math.max(...[0, 1, 2].map((i) => b.hi[i] - b.lo[i]));
  return {
    lo: b.lo.map((v) => v - k * s) as V3,
    hi: b.hi.map((v) => v + k * s) as V3,
  };
}

/** The single statement that fixes an unreached corner most certainly (edge label, face rule, height). */
function needsRule(
  pool: Pool,
  B: Basis,
  X: (V3 | null)[],
  sens: number[],
  i: number,
  box: Box | null,
): string {
  const C = pool.corners;
  const opts: { text: string; sens: number }[] = [];
  for (const e of pool.edges) {
    if (e.a !== i && e.b !== i) continue;
    const k = e.a === i ? e.b : e.a;
    if (!X[k] || e.label.axis !== "free") continue;
    for (const ax of ["x", "y", "z"] as Axis[]) {
      const r = rayToLine(B, C[i].at, X[k]!, AXES[ax]);
      if (!r || (box && !inBox(growBox(box, 0.1), r.X))) continue;
      const deg = vpAngle(B, C[i].at, C[k].at, AXES[ax]);
      if (deg > 20) continue;
      opts.push({
        text: `"labels":{"${e.name}":"${ax}"} (it is ${r1(deg)} deg off the ${ax} vanishing point)`,
        sens:
          (sens[k] + depthPerPx(B, r.X)) / Math.max(r.sin, 1e-3) + deg * 0.01,
      });
    }
  }
  for (const f of pool.faces) {
    if (!f.v.includes(i)) continue;
    const kn = f.v.filter((k) => X[k]);
    if (!kn.length) continue;
    const at = liftOnPlane(B, C[i].at, { point: X[kn[0]]!, normal: [0, 1, 0] });
    if (at && (!box || inBox(growBox(box, 0.1), at)))
      opts.push({
        text: `"faces":{"${f.name}":"level"} (y ${X[kn[0]]![1].toFixed(2)} m through ${C[kn[0]].name})`,
        sens:
          (sens[kn[0]] + depthPerPx(B, at)) /
          Math.max(Math.abs(rayOf(B, C[i].at)[1]), 1e-3),
      });
    if (kn.length >= 2) {
      const nrm = cross(sub(X[kn[1]]!, X[kn[0]]!), [0, 1, 0]);
      if (len(nrm) > 1e-6) {
        const pl = { point: X[kn[0]]!, normal: unit(nrm) };
        const at2 = liftOnPlane(B, C[i].at, pl);
        if (at2 && (!box || inBox(growBox(box, 0.1), at2)))
          opts.push({
            text: `"faces":{"${f.name}":"vertical"}`,
            sens:
              (Math.max(sens[kn[0]], sens[kn[1]]) + depthPerPx(B, at2)) /
              Math.max(Math.abs(dot(rayOf(B, C[i].at), pl.normal)), 1e-3),
          });
      }
    }
  }
  // a height from the nearest fixed neighbour
  const nb = pool.edges
    .filter((e) => (e.a === i || e.b === i) && X[e.a === i ? e.b : e.a])
    .map((e) => (e.a === i ? e.b : e.a));
  if (nb.length) {
    const y = X[nb[0]]![1];
    opts.push({
      text: `"seeds":{"${C[i].name}":{"y":${y.toFixed(2)}}} (the height of ${C[nb[0]].name})`,
      sens: 1e3,
    });
  }
  if (!opts.length)
    return `no fixed neighbour: state a seed ("seeds":{"${C[i].name}":{"y":<m>}} or {"twin":[x,y]})`;
  opts.sort((a, b) => a.sens - b.sens);
  return opts[0].text;
}

// ---------------------------------------------------------------------------------------------
// The far copy mirrored onto the near side and merged.

export type Merged = {
  /** Merged corner name -> point (near side). */
  corners: Record<string, V3>;
  /** Edges of the main graph (seen from the camera), by merged name. */
  edges: string[][];
  /** Faces from the other graphs (mirrored), not seen as loops from the camera. */
  faces: string[][];
  /** Lines: which far corners became which near ones. */
  notes: string[];
  /** Faces seen in both copies and how far they disagree, metres. */
  shared: { name: string; median: number; worst: number }[];
};

/**
 * The lifted pool on the near side as one corner set: far-side corners mirrored, corners that are
 * twins (a seed pair) or that coincide within `mergeM` metres become one; faces seen in both copies
 * are compared (their corners' distance before the merge).
 */
export function mergePool(
  pool: Pool,
  lift: LiftResult,
  side: number,
  mergeM: number,
): Merged {
  const C = pool.corners;
  const at = (i: number): V3 | null => {
    const p = lift.corners[i].at;
    if (!p) return null;
    return p[0] * side < -1e-6 ? mirrorX(p) : p;
  };
  // seen from the camera: corners of the main graph on the near side or on the centre plane
  const seenNear = (i: number) =>
    C[i].part === pool.main && (lift.corners[i].at?.[0] ?? 0) * side >= -0.01;
  const rep = C.map((_, i) => i);
  const find = (a: number): number =>
    rep[a] === a ? a : (rep[a] = find(rep[a]));
  const gap = new Map<string, number>();
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // the seen near corner names the merged one
    const keep = seenNear(ra) ? ra : rb;
    rep[keep === ra ? rb : ra] = keep;
  };
  for (const [i, j] of lift.twins) {
    const a = at(i);
    const b = at(j);
    if (a && b) gap.set(`${i},${j}`, len(sub(a, b)));
    unite(i, j);
  }
  const ids = C.map((_, i) => i).filter((i) => at(i));
  for (const i of ids)
    for (const j of ids) {
      if (j <= i || find(i) === find(j)) continue;
      const d = len(sub(at(i)!, at(j)!));
      if (d <= mergeM) {
        gap.set(`${i},${j}`, d);
        unite(i, j);
      }
    }
  const groups = new Map<number, number[]>();
  for (const i of ids) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  const corners: Record<string, V3> = {};
  const notes: string[] = [];
  for (const [r, mem] of groups) {
    const pts = mem.map((i) => at(i)!);
    corners[C[r].name] = mul(
      pts.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
      1 / pts.length,
    );
    if (mem.length > 1)
      notes.push(
        `${C[r].name} = ${mem
          .filter((i) => i !== r)
          .map((i) => C[i].name)
          .join(", ")}`,
      );
  }
  const nm = (i: number) => C[find(i)].name;
  const edges: string[][] = [];
  const have = new Set<string>();
  for (const e of pool.edges) {
    if (!seenNear(e.a) || !seenNear(e.b)) continue;
    if (!at(e.a) || !at(e.b)) continue;
    const a = nm(e.a);
    const b = nm(e.b);
    if (a === b) continue;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (have.has(k)) continue;
    have.add(k);
    edges.push([a, b]);
  }
  const keyOf = (v: string[]) => [...v].sort().join("|");
  const isSeen = (f: PoolFace) => f.v.every(seenNear);
  const mainFaces = new Set(
    pool.faces
      .filter((f) => isSeen(f) && f.v.every((i) => at(i)))
      .map((f) => keyOf(f.v.map(nm))),
  );
  const faces: string[][] = [];
  const shared: Merged["shared"] = [];
  const seenKeys = new Set<string>();
  for (const f of pool.faces) {
    if (!f.v.every((i) => at(i))) continue;
    const v = f.v.map(nm).filter((x, k, a) => a.indexOf(x) === k);
    if (v.length < 3) continue;
    const key = keyOf(v);
    if (isSeen(f)) continue;
    if (mainFaces.has(key)) {
      // seen in both: its corners' distance before the merge
      const ds = f.v
        .map((j) => {
          const i = C.findIndex(
            (_, k) => k !== j && seenNear(k) && find(k) === find(j),
          );
          return i >= 0 ? len(sub(at(i)!, at(j)!)) : 0;
        })
        .sort((a, b) => a - b);
      shared.push({
        name: f.name,
        median: Math.round(ds[ds.length >> 1] * 1000) / 1000,
        worst: Math.round(ds[ds.length - 1] * 1000) / 1000,
      });
      continue;
    }
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    faces.push(v);
  }
  return { corners, edges, faces, notes, shared };
}
