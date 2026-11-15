// The faceted planform skin as a panel layout. The plan is cut into regions by its layout lines:
// the plan's edge (resampled at the panel size), rows along the edge (offsets of the edge at
// shares of its closing distance, so where top and bottom close the rows run beside the edge and
// end on it), crease, spine and step lines, the station lines and outline lines of sculpting. Inside
// the innermost row the plan takes columns (at the stations and where the span blend bends) and
// rows across the length (where the profiles bend), so panels are long and straight. Every line
// keeps its corners. The plan is triangulated once with all of them as edges; then, in 3D (the
// lifted top and bottom), every free quad is split along its flatter diagonal while both triangles
// keep the stated least angle, and a triangle still under it loses the point that makes it thin
// (a free point first, then a row or line point, never a corner), and is triangulated again.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { triangulatePolygon, minAngle2 } from "./cdt.ts";
import {
  chooseStations,
  fanTip,
  hitsAtX,
  loopCrossings,
  stripDiagonals,
  stripKnuckles,
  type StationChoice,
} from "./strips.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { clearThin, type ClearResult, type NetChain } from "./network.ts";
import {
  segDist,
  type BorderSeg,
  type PlanField,
  type V2,
} from "./planform-field.ts";
import {
  insidePoly,
  type BorderPoint,
  type PlanMesh2,
} from "./planform-mesh.ts";

const EPS = 1e-9;
/** With strips, a face under this angle (degrees) loses a point; thinner panels are reported. */
const STRIP_LEAST = 5;
/** Knuckle tolerance along a strip, degrees: a facet turning back by more than this is one. */
export const KNUCKLE = 5;
/** A row share standing for the line where a designed edge's smaller corner meets its flat. */
export const CORNER_ROW = -1;
const DEG = 180 / Math.PI;

/** A layout line: a polyline on the plan; `hard` lines are edges of the skin (creases, spines). */
export interface LayoutLine {
  pts: V2[];
  hard: boolean;
  /** Index of the statement it came from (for the reply). */
  src: number;
  /** false: never taken onto a nearby line (a sculpted rim or step, whose two lines are meant close). */
  snap?: boolean;
  /** Its own point spacing (default the panel size) and its points never taken out (a sculpted rim). */
  step?: number;
  fixed?: boolean;
  /** A lengthwise column (a station line at a stated x): with strips it ends on the stations. */
  col?: boolean;
  /** It ends on the centre line (x 0): with strips it is not held off it. */
  toCentre?: boolean;
  /** A stated panel line (a canopy's foot): never bent onto a line beside it. */
  keep?: boolean;
  /** Its name in the reply (a crease, a spine's edge, a hollow's rim). */
  name?: string;
  /** A line of the top skin only (1) or the bottom only (-1): the other skin drops its points. */
  side?: 1 | -1;
}

export interface PanelOptions {
  /** Panel size across, metres (the least point spacing is a share of it). */
  size: number;
  /** Most a panel may leave the smooth skin, metres. */
  tol: number;
  /** Rows along the edge, as shares of the edge's closing distance r. */
  rows: number[];
  /** Least 3D angle aimed at, degrees (default 12). */
  angle?: number;
  /** Longest panel along the length, metres (default 4 x size). */
  long?: number;
  /** Rows at shares under this are kept on round edges only (default 0: every row everywhere). */
  roundOnly?: number;
  /** Widest panel across the span, metres (default 2 x size). */
  wide?: number;
  /** Per cut end, its recess and inset, metres: with strips a station stands that far behind it. */
  cutDepth?: Record<string, number>;
  /** Panels in strips between lengthwise lines, stations across them (default false here). */
  strips?: boolean;
  /** With strips: a flat face under this angle (degrees) is cleared by the last pass (default 10). */
  least?: number;
  /** With strips: lines nearer than this share of the size over a stretch are one (default 0.4). */
  merge?: number;
}

/** A layout line's kind (for pictures of the layout). */
export type LayoutKind = "hard" | "station" | "column" | "row" | "soft";

/** The strip layout's numbers for the reply. */
export interface StripStats {
  stations: number;
  bent: number;
  snapped: number;
  columns: number;
  strips: number;
  /** Panels (quads) per strip: least, median, most. */
  perStrip: [number, number, number];
  turned: number;
  kept: number;
  /** Fans at tips: where, triangles, points left out. */
  fans: { at: V2; tris: number; dropped: number }[];
  /** Mitre lines carried from inner corners. */
  mitres: V2[];
  /** Knuckles: facets turning back along a strip by over `knuckleTol` degrees. */
  knuckles: number;
  knuckleStrips: number;
  knuckleTol: number;
  knuckleAt: V2[];
  /** Largest and smallest panel (a strip quad or a lone triangle), m^2 of the top skin, and where. */
  largest: { area: number; at: V2 };
  smallest: { area: number; at: V2 };
  /** Triangles under 15 degrees: where and the lines meeting there. */
  thin: { deg: number; at: V2; lines: string[] }[];
  /** Height error left between two stations, metres. */
  err: number;
  /** The network's last pass. */
  net?: {
    merged: number;
    turned: number;
    ribs: number;
    least: number;
    limit: number;
    left: { deg: number; at: V2; lines: string[] }[];
    follows: string[];
  };
}

export interface PanelStats {
  points: number;
  rows: number;
  lines: number;
  columns: number;
  lengthRows: number;
  removed: number;
  added: number;
  flips: number;
  least3d: number;
  under10: number;
  under15: number;
  /** Where the least angle lies (plan point). */
  leastAt: V2;
  /** Lines that ran beside an earlier one and took its points: statement indices, point count. */
  snapped: { src: number; onto: number; points: number }[];
  /** Crossings that took a point of the first line beside them (nearer than the least gap). */
  crossings: number;
  /** How near a line must run to another to take its points, metres. */
  snap: number;
  /** The strip layout (with `strips`). */
  strip?: StripStats;
}

type Kind = "corner" | "border" | "row" | "line" | "grid" | "added";
const RANK: Record<Kind, number> = {
  added: 0,
  grid: 1,
  row: 2,
  line: 3,
  border: 4,
  corner: 9,
};

interface Pt {
  p: V2;
  kind: Kind;
}

const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const orient2 = (a: V2, b: V2, c: V2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Whether open segments ab and cd cross (touching at a shared end does not count). */
function segsCross(a: V2, b: V2, c: V2, d: V2): boolean {
  const d1 = orient2(a, b, c);
  const d2 = orient2(a, b, d);
  const d3 = orient2(c, d, a);
  const d4 = orient2(c, d, b);
  const e = 1e-14;
  return (
    ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) &&
    ((d3 > e && d4 < -e) || (d3 < -e && d4 > e))
  );
}

/** A polyline resampled at about `step`, its corners (turns over `cornerDeg`) kept. */
export function resampleKeepCorners(
  l: V2[],
  step: number,
  cornerDeg = 8,
): V2[] {
  if (l.length < 2) return l.slice();
  const keep = [0];
  for (let i = 1; i + 1 < l.length; i++) {
    const a = l[i - 1];
    const b = l[i];
    const c = l[i + 1];
    const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let t = Math.abs(t2 - t1);
    if (t > Math.PI) t = 2 * Math.PI - t;
    if (t * DEG > cornerDeg) keep.push(i);
  }
  keep.push(l.length - 1);
  const out: V2[] = [l[0]];
  for (let k = 0; k + 1 < keep.length; k++) {
    const run = l.slice(keep[k], keep[k + 1] + 1);
    const len: number[] = [0];
    for (let i = 1; i < run.length; i++)
      len.push(len[i - 1] + dist(run[i], run[i - 1]));
    const L = len[len.length - 1];
    const n = Math.max(1, Math.round(L / step));
    let j = 0;
    for (let s = 1; s <= n; s++) {
      const at = (L * s) / n;
      while (j < run.length - 2 && len[j + 1] < at) j++;
      const t = (at - len[j]) / Math.max(1e-12, len[j + 1] - len[j]);
      out.push([
        run[j][0] + t * (run[j + 1][0] - run[j][0]),
        run[j][1] + t * (run[j + 1][1] - run[j][1]),
      ]);
    }
  }
  return out;
}

/**
 * The panel layout of a half plan, triangulated. `border` is the outer loop (counter-clockwise,
 * centre-line points at x 0), `holes` clockwise loops; each point carries the edge of the segment
 * that starts at it.
 */
export function panelMesh(
  field: PlanField,
  border0: BorderPoint[],
  holes0: BorderPoint[][],
  lines0: LayoutLine[],
  stationXs: number[],
  opts: PanelOptions,
):
  | (PlanMesh2 & {
      stats: PanelStats;
      hardChains: { src: number; pts: V2[] }[];
      layout: { kind: LayoutKind; pts: V2[]; name?: string }[];
      only: Int8Array;
    })
  | null {
  const size = opts.size;
  const minGap = Math.max(0.01, size * 0.3);
  const aim = opts.angle ?? 12;
  const strips = !!opts.strips;
  const long0 = opts.long ?? size * 4;
  // strips: stations across the length first (the loops take a point where a station crosses them)
  let stationChoice: StationChoice | null = null;
  // cut ends running across: [z, how far behind them no station stands]
  const cutBands: [number, number][] = [];
  const mitres: V2[] = [];
  if (strips) {
    const o0 = border0.map((b) => b.p);
    const h0 = holes0.map((l) => l.map((b) => b.p));
    const inP = (q: V2) =>
      insidePoly(q, o0) && !h0.some((h) => insidePoly(q, h));
    const zs0 = o0.map((p) => p[1]);
    // corners that turn by over 30 degrees (a pod's corners, a notch, a wing root) are stations
    const req: number[] = [];
    let area2 = 0;
    for (let i = 0; i < o0.length; i++) {
      const a = o0[i];
      const b = o0[(i + 1) % o0.length];
      area2 += a[0] * b[1] - b[0] * a[1];
    }
    const turnSign = area2 >= 0 ? 1 : -1;
    for (const L of [o0, ...h0])
      for (let i = 0; i < L.length; i++) {
        const a = L[(i - 1 + L.length) % L.length];
        const b = L[i];
        const c = L[(i + 1) % L.length];
        if (b[0] <= EPS && (a[0] <= EPS || c[0] <= EPS)) continue;
        const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
        let t = t2 - t1;
        while (t > Math.PI) t -= 2 * Math.PI;
        while (t < -Math.PI) t += 2 * Math.PI;
        if (Math.abs(t) * DEG > 30) req.push(b[1]);
        // an inner corner (the loop turns right on a counter-clockwise loop): its station is the
        // mitre line, carried from the corner along its bisector through the rows
        if (L === o0 && t * turnSign * DEG < -30) mitres.push(b);
      }
    // a cut end running across the length: a station behind it, past its recess, so the long panels
    // beside it do not run into the recess
    border0.forEach((b, i) => {
      if (!b.seg.cut) return;
      const c = border0[(i + 1) % border0.length].p;
      if (Math.abs(c[1] - b.p[1]) > Math.abs(c[0] - b.p[0])) return;
      const z = (b.p[1] + c[1]) / 2;
      const x = (b.p[0] + c[0]) / 2;
      const depth = opts.cutDepth?.[b.seg.cut] ?? 0;
      if (!(depth > 0)) return;
      const back = Math.max(0.6 * size, depth + 0.3 * size);
      for (const s of [1, -1])
        if (inP([x, z + s * 0.02])) {
          req.push(z + s * back);
          cutBands.push([z, back]);
        }
    });
    const ends = lines0.flatMap((l) =>
      l.pts.length ? [l.pts[0][1], l.pts[l.pts.length - 1][1]] : [],
    );
    // measured on the skin under the sculpting (ridges, spines, steps and hollows have their own
    // lines) and inside the edge's closing band (the rows follow the edge there)
    stationChoice = chooseStations(
      (x, z) => field.baseHeights(x, z),
      (q) => inP(q) && field.edge(q[0], q[1]).e > 0.999,
      Math.max(...o0.map((p) => p[0])),
      Math.min(...zs0),
      Math.max(...zs0),
      req,
      [...zs0, ...ends],
      { size, tol: opts.tol, long: long0, snapGap: minGap },
    );
  }
  const stZ = (stationChoice?.zs ?? []).filter(
    (z) =>
      !cutBands.some(
        ([c, b]) => Math.abs(z - c) > 1e-6 && Math.abs(z - c) < b - 1e-6,
      ),
  );
  const pts: Pt[] = [];
  const keyOf = new Map<string, number>();
  const kOf = (q: V2) => `${Math.round(q[0] * 1e6)},${Math.round(q[1] * 1e6)}`;
  const addPt = (q: V2, kind: Kind): number => {
    const k = kOf(q);
    const i = keyOf.get(k);
    if (i !== undefined) {
      if (RANK[kind] > RANK[pts[i].kind]) pts[i].kind = kind;
      return i;
    }
    keyOf.set(k, pts.length);
    pts.push({ p: [q[0], q[1]], kind });
    return pts.length - 1;
  };
  type Seg = BorderPoint["seg"];
  const isCentre = (a: V2, b: V2) => a[0] <= EPS && b[0] <= EPS;
  const sameSeg = (a: Seg, b: Seg) =>
    a.cut === b.cut &&
    a.edge.kind === b.edge.kind &&
    a.edge.r === b.edge.r &&
    a.edge.wall === b.edge.wall &&
    JSON.stringify(a.edge.design ?? null) ===
      JSON.stringify(b.edge.design ?? null);
  // 1. the loops: close corners merged, then resampled at the panel size
  const cleanLoop = (loop: BorderPoint[]): BorderPoint[] => {
    let l = loop.slice();
    const prot = (i: number) => {
      const b = l[i];
      const a = l[(i - 1 + l.length) % l.length];
      return b.p[0] <= EPS || !sameSeg(a.seg, b.seg);
    };
    for (let guard = 0; guard < 400 && l.length > 3; guard++) {
      let done = true;
      for (let i = 0; i < l.length; i++) {
        const j = (i + 1) % l.length;
        if (dist(l[i].p, l[j].p) >= minGap) continue;
        if (!prot(j)) {
          l = l.filter((_, k) => k !== j);
          done = false;
          break;
        }
        if (!prot(i)) {
          // the segment before i takes over
          l = l.filter((_, k) => k !== i);
          done = false;
          break;
        }
      }
      if (done) break;
    }
    // strips: points of the traced loop that hardly turn go (the loop stays within half the
    // tolerance of itself), so the edge's points are the stations' and the real corners
    if (strips)
      for (let guard = 0; guard < 2000 && l.length > 3; guard++) {
        let bi = -1;
        let bd = opts.tol * 0.5;
        for (let i = 0; i < l.length; i++) {
          if (prot(i)) continue;
          const a = l[(i - 1 + l.length) % l.length].p;
          const c = l[(i + 1) % l.length].p;
          if (dist(a, c) > long0) continue;
          const d = segDist(l[i].p, a, c);
          if (d < bd) ((bd = d), (bi = i));
        }
        if (bi < 0) break;
        l = l.filter((_, k) => k !== bi);
      }
    return l;
  };
  // strips: lines stated to reach the centre line end on a point of it there
  const centreZ = strips
    ? lines0.flatMap((l) =>
        l.toCentre
          ? [l.pts[0], l.pts[l.pts.length - 1]]
              .filter((p) => p[0] <= EPS)
              .map((p) => p[1])
          : [],
      )
    : [];
  // strips: the loop points that stand on a station (key -> the station's z)
  const stationKeys = new Map<string, number>();
  const resLoop = (loop: BorderPoint[]): { p: V2; seg: Seg; kind: Kind }[] => {
    const out: { p: V2; seg: Seg; kind: Kind }[] = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      out.push({ p: a.p, seg: a.seg, kind: "corner" });
      if (strips) {
        // a point where a station crosses the segment; a segment running across the length also
        // every panel size
        const dz = b.p[1] - a.p[1];
        const dx = b.p[0] - a.p[0];
        const ts: { t: number; kind: Kind; z?: number }[] = [];
        // (on the centre line also where a line stated to reach it ends: a spine's square end)
        const onC = a.p[0] <= EPS && b.p[0] <= EPS;
        for (const z of onC ? [...stZ, ...centreZ] : stZ) {
          const t = (z - a.p[1]) / (dz || 1e-300);
          if (!(t > 0 && t < 1)) continue;
          const L = Math.hypot(dx, dz);
          if (t * L < minGap * 0.5 || (1 - t) * L < minGap * 0.5) continue;
          if (ts.some((s) => Math.abs(s.t - t) * L < minGap * 0.5)) continue;
          ts.push({ t, kind: "corner", z });
        }
        if (Math.abs(dz) < Math.abs(dx)) {
          const n = Math.max(1, Math.round(dist(a.p, b.p) / size));
          for (let k = 1; k < n; k++) {
            const t = k / n;
            if (ts.some((s) => Math.abs(s.t - t) * dist(a.p, b.p) < minGap))
              continue;
            ts.push({ t, kind: "border" });
          }
        }
        ts.sort((u, w) => u.t - w.t);
        for (const s of ts)
          if (s.z !== undefined)
            stationKeys.set(kOf([a.p[0] + s.t * dx, s.z]), s.z);
        for (const s of ts)
          out.push({
            p: [a.p[0] + s.t * dx, s.z ?? a.p[1] + s.t * dz],
            seg: a.seg,
            kind: s.kind,
          });
        continue;
      }
      const n = Math.max(1, Math.round(dist(a.p, b.p) / size));
      for (let k = 1; k < n; k++)
        out.push({
          p: [
            a.p[0] + ((b.p[0] - a.p[0]) * k) / n,
            a.p[1] + ((b.p[1] - a.p[1]) * k) / n,
          ],
          seg: a.seg,
          kind: "border",
        });
    }
    return out;
  };
  const loopsR = [border0, ...holes0].map((l) => resLoop(cleanLoop(l)));
  // corners of the resampled loop: a vertex where the direction turns
  for (const L of loopsR)
    for (let i = 0; i < L.length; i++) {
      if (L[i].kind !== "corner") continue;
      const a = L[(i - 1 + L.length) % L.length].p;
      const b = L[i].p;
      const c = L[(i + 1) % L.length].p;
      const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
      let t = Math.abs(t2 - t1);
      if (t > Math.PI) t = 2 * Math.PI - t;
      const segChange = !sameSeg(
        L[(i - 1 + L.length) % L.length].seg,
        L[i].seg,
      );
      if (t * DEG < 4 && !segChange && b[0] > EPS && !stationKeys.has(kOf(b)))
        L[i].kind = "border";
    }
  // segments of the plan's edge (centre excluded) for distances
  const allSegs: (BorderSeg & { off: number[] })[] = [];
  // a row nearer the edge than `roundOnly` of its closing distance is kept on round edges only
  // (a round edge turns fastest there; a designed or sharp edge has its own corners)
  // a designed edge (a box section) also takes a row where its smaller corner meets its flat (the
  // top's or the belly's): the row share CORNER_ROW stands for that line, so top and bottom both
  // turn on a row, unless a stated row lies within 0.15 of the edge's r of it
  const cornerShare = (s: Seg): number => {
    const d = s.edge.design;
    if (s.edge.kind !== "designed" || !d || !(s.edge.r > 0)) return 0;
    const f = Math.min(d.r_top ?? s.edge.r, d.r_bottom ?? s.edge.r) / s.edge.r;
    return opts.rows.some((g) => g > 0 && Math.abs(g - f) < 0.15) ? 0 : f;
  };
  const offOf0 = (s: Seg, a: V2, b: V2, f: number) =>
    isCentre(a, b) ||
    s.cut ||
    s.edge.kind === "cut" ||
    (f >= 0 && f < (opts.roundOnly ?? 0) && s.edge.kind !== "round")
      ? 0
      : f === CORNER_ROW
        ? cornerShare(s) * s.edge.r
        : f * s.edge.r;
  const offOf = offOf0;
  for (const L of loopsR)
    for (let i = 0; i < L.length; i++) {
      const a = L[i];
      const b = L[(i + 1) % L.length];
      if (isCentre(a.p, b.p)) continue;
      allSegs.push({
        a: a.p,
        b: b.p,
        ...a.seg,
        off: opts.rows.map((f) => offOf(a.seg, a.p, b.p, f)),
      });
    }
  const outer = loopsR[0].map((b) => b.p);
  const holeP = loopsR.slice(1).map((l) => l.map((b) => b.p));
  const inPlan = (q: V2) =>
    insidePoly(q, outer) && !holeP.some((h) => insidePoly(q, h));
  // 2. rows along the edge: per loop vertex the meeting point of the two offset lines
  const insertOn = new Map<string, V2[]>(); // border points to add on a segment (loop, index)
  const rowChains: number[][] = [];
  const rowPolys: { L: number; pts: (V2 | null)[] }[] = [];
  opts.rows.forEach((f) => {
    loopsR.forEach((L, li) => {
      const n = L.length;
      const pos: (V2 | null)[] = [];
      for (let i = 0; i < n; i++) {
        const A = L[(i - 1 + n) % n];
        const B = L[i];
        const C = L[(i + 1) % n];
        const o0 = offOf(A.seg, A.p, B.p, f);
        const o1 = offOf(B.seg, B.p, C.p, f);
        if (o0 <= 0 && o1 <= 0) {
          pos.push(null);
          continue;
        }
        const d0: V2 = [B.p[0] - A.p[0], B.p[1] - A.p[1]];
        const d1: V2 = [C.p[0] - B.p[0], C.p[1] - B.p[1]];
        const l0 = Math.hypot(...d0) || 1;
        const l1 = Math.hypot(...d1) || 1;
        const n0: V2 = [-d0[1] / l0, d0[0] / l0];
        const n1: V2 = [-d1[1] / l1, d1[0] / l1];
        // offset lines: q.n0 = B.n0 + o0 and q.n1 = B.n1 + o1, written from B
        const det = n0[0] * n1[1] - n0[1] * n1[0];
        let q: V2;
        if (Math.abs(det) < 0.05) {
          const o = Math.max(o0, o1);
          q = [
            B.p[0] + ((n0[0] + n1[0]) / 2) * o,
            B.p[1] + ((n0[1] + n1[1]) / 2) * o,
          ];
        } else {
          const ux = (o0 * n1[1] - o1 * n0[1]) / det;
          const uz = (n0[0] * o1 - n1[0] * o0) / det;
          q = [B.p[0] + ux, B.p[1] + uz];
        }
        const off = Math.max(o0, o1);
        const far = dist(q, B.p);
        if (far > 2.6 * off) {
          pos.push(null);
          continue;
        }
        // on a segment that keeps no row (a cut end, the centre line): the row ends on it
        if (o0 <= 0 || o1 <= 0) {
          const [P0, P1] = o0 <= 0 ? [A.p, B.p] : [B.p, C.p];
          const t =
            ((q[0] - P0[0]) * (P1[0] - P0[0]) +
              (q[1] - P0[1]) * (P1[1] - P0[1])) /
            Math.max(1e-12, (P1[0] - P0[0]) ** 2 + (P1[1] - P0[1]) ** 2);
          const segLen = dist(P0, P1);
          if (
            t <= 0 ||
            t >= 1 ||
            t * segLen < minGap * 0.5 ||
            (1 - t) * segLen < minGap * 0.5
          ) {
            pos.push(null);
            continue;
          }
          const on: V2 = [
            P0[0] + t * (P1[0] - P0[0]),
            P0[1] + t * (P1[1] - P0[1]),
          ];
          if (on[0] < 0) {
            pos.push(null);
            continue;
          }
          const segIdx = o0 <= 0 ? (i - 1 + n) % n : i;
          const key = `${li},${segIdx}`;
          const list = insertOn.get(key) ?? [];
          list.push(on);
          insertOn.set(key, list);
          pos.push(on);
          continue;
        }
        // the row point must lie its offset away from every edge segment and inside the plan
        if (!inPlan(q) || q[0] < 0) {
          pos.push(null);
          continue;
        }
        let ok = true;
        for (const s of allSegs) {
          const d = segDist(q, s.a, s.b);
          const want = s.off[opts.rows.indexOf(f)];
          if (d < Math.min(off, want > 0 ? want : off) * 0.8 - 1e-6) {
            ok = false;
            break;
          }
        }
        pos.push(ok ? q : null);
      }
      rowPolys.push({ L: li, pts: pos });
    });
  });
  // insert the row ends that fall on cut and centre segments into the loops; two row ends nearer
  // than the least gap on one segment become one (the later row ends on the earlier's point)
  const endOnto = new Map<string, V2>();
  const loopsI = loopsR.map((L, li) => {
    const out: { p: V2; seg: Seg; kind: Kind }[] = [];
    L.forEach((b, i) => {
      out.push(b);
      const add = insertOn.get(`${li},${i}`);
      if (!add) return;
      const nx = L[(i + 1) % L.length].p;
      const sorted = [...new Map(add.map((q) => [kOf(q), q])).values()].sort(
        (u, w) => dist(u, b.p) - dist(w, b.p),
      );
      const kept: V2[] = [];
      for (const q of sorted) {
        if (!(dist(q, b.p) > 1e-6 && dist(q, nx) > 1e-6)) continue;
        const near = kept.find((k) => dist(k, q) < minGap);
        if (near) {
          endOnto.set(kOf(q), near);
          continue;
        }
        kept.push(q);
        out.push({ p: q, seg: b.seg, kind: "corner" });
      }
    });
    return out;
  });
  for (const rp of rowPolys)
    rp.pts = rp.pts.map((q) => (q && endOnto.get(kOf(q))) ?? q);
  // border points too near each other after the insertions: the plain resample point goes
  const loopsF = loopsI.map((L) => {
    let l = L.slice();
    for (let g = 0; g < 200; g++) {
      let done = true;
      for (let i = 0; i < l.length; i++) {
        const j = (i + 1) % l.length;
        if (dist(l[i].p, l[j].p) >= minGap) continue;
        const drop =
          l[j].kind === "border" ? j : l[i].kind === "border" ? i : -1;
        if (drop < 0) continue;
        if (drop === i && i > 0) l[i - 1] = { ...l[i - 1] };
        l = l.filter((_, k) => k !== drop);
        done = false;
        break;
      }
      if (done) break;
    }
    return l;
  });
  const loopIds: number[][] = loopsF.map((L) =>
    L.map((b) => addPt(b.p, b.kind === "corner" ? "corner" : "border")),
  );
  const segOfId = new Map<number, Seg>();
  loopsF.forEach((L, li) =>
    L.forEach((b, i) => segOfId.set(loopIds[li][i], b.seg)),
  );
  // row chains: runs of row points in loop order; consecutive points closer than minGap merged
  const rowPts: V2[][] = [];
  for (const rp of rowPolys) {
    const n = rp.pts.length;
    // start at a gap so a run is not split at index 0
    let s0 = rp.pts.findIndex((q) => q === null);
    const closed = s0 < 0;
    if (s0 < 0) s0 = 0;
    let cur: V2[] = [];
    const onB = (q: V2) => keyOf.has(kOf(q));
    const flush = () => {
      const c: V2[] = [];
      for (const q of cur)
        if (!c.length || dist(c[c.length - 1], q) >= minGap) c.push(q);
        else if (onB(q) && !onB(c[c.length - 1])) c[c.length - 1] = q;
      if (c.length > 1) rowPts.push(c);
      cur = [];
    };
    for (let k = 0; k <= n; k++) {
      const q = rp.pts[(s0 + k) % n];
      if (k === n && !closed) break;
      if (!q) {
        flush();
        continue;
      }
      // a row edge that turns against the edge it follows breaks the run
      const l = cur[cur.length - 1];
      if (l && dist(l, q) > 3 * size) flush();
      cur.push(q);
    }
    flush();
  }
  // strips: a station line (rib) per chord of the plan at each station: from the loop's point on
  // the station through that point's row points (so the band along the edge is quads), straight
  // across, and back out through the other end's row points to the loop
  const ribRuns: LayoutLine[] = [];
  const rowPtSet = new Set<string>();
  for (const c of rowPts) for (const q of c) rowPtSet.add(kOf(q));
  if (strips) {
    const rIdx = new Map<string, [number, number]>();
    loopsR.forEach((L, li) => L.forEach((b, i) => rIdx.set(kOf(b.p), [li, i])));
    const nL = loopsR.length;
    const rowsAt = (q: V2): V2[] => {
      const at = rIdx.get(kOf(q));
      if (!at) return [];
      const [li, i] = at;
      const L = loopsR[li];
      const n = L.length;
      const A = L[(i - 1 + n) % n];
      const B = L[i];
      const C = L[(i + 1) % n];
      const out: { q: V2; o: number }[] = [];
      opts.rows.forEach((f, fi) => {
        const p = rowPolys[fi * nL + li]?.pts[i];
        if (!p || !rowPtSet.has(kOf(p))) return;
        const o = Math.max(
          offOf(A.seg, A.p, B.p, f),
          offOf(B.seg, B.p, C.p, f),
        );
        if (o > 0 && dist(p, B.p) > minGap * 0.5) out.push({ q: p, o });
      });
      out.sort((u, w) => u.o - w.o);
      const res: V2[] = [];
      for (const r of out)
        if (!res.some((s) => dist(s, r.q) < minGap * 0.5)) res.push(r.q);
      return res;
    };
    const loopsP = loopsF.map((L) => L.map((b) => b.p));
    const nearestV = (q: V2): V2 | null => {
      let best: V2 | null = null;
      let bd = minGap;
      for (const L of loopsP)
        for (const p of L) {
          const d = dist(p, q);
          if (d < bd) ((bd = d), (best = p));
        }
      return best;
    };
    for (const z of stZ) {
      const cr = loopsP
        .flatMap((L) => loopCrossings(L, z).map((c) => c.p))
        .sort((a, b) => a[0] - b[0]);
      if (cr.length % 2) continue;
      for (let k = 0; k + 1 < cr.length; k += 2) {
        const A = nearestV(cr[k]);
        const B = nearestV(cr[k + 1]);
        if (!A || !B || dist(A, B) < minGap * 2) continue;
        let rA = rowsAt(A);
        let rB = rowsAt(B);
        // the row points must run from A to B in order along the chord
        const ux = (B[0] - A[0]) / dist(A, B);
        const uz = (B[1] - A[1]) / dist(A, B);
        const pr = (q: V2) => (q[0] - A[0]) * ux + (q[1] - A[1]) * uz;
        const okOrder = () => {
          const seq = [A, ...rA, ...rB.slice().reverse(), B];
          for (let i = 1; i < seq.length; i++)
            if (pr(seq[i]) - pr(seq[i - 1]) < minGap * 0.5) return false;
          return seq.every((q, i) =>
            i === 0 || i === seq.length - 1 ? true : inPlan(q),
          );
        };
        for (let g = 0; g < 8 && !okOrder(); g++) {
          if (rA.length >= rB.length && rA.length) rA = rA.slice(0, -1);
          else if (rB.length) rB = rB.slice(0, -1);
          else break;
        }
        if (!okOrder()) continue;
        ribRuns.push({
          pts: [A, ...rA, ...rB.slice().reverse(), B],
          hard: false,
          src: -2,
          snap: false,
          fixed: true,
          name: `station z ${Math.round(z * 1000) / 1000}`,
        });
      }
    }
  }
  // 3. layout lines: kept a little inside the edge (they cross the rows, sharing the crossing),
  // corners kept, resampled at the panel size
  const lineChains: {
    ids: number[];
    hard: boolean;
    src: number;
    name?: string;
    keep?: boolean;
    side?: 1 | -1;
  }[] = [];
  const margin = size * 0.35;
  const lineClear = (q: V2, toCentre = false, keep = false) => {
    if (!inPlan(q) || (!toCentre && q[0] < Math.min(size * 0.3, 0.05)))
      return false;
    // clear of the edge and of the outermost row (a stated fold or panel line by less: it stays
    // at any panel size)
    const clear = keep ? Math.min(size * 0.2, 0.05) : size * 0.2;
    for (const s of allSegs)
      if (
        segDist(q, s.a, s.b) <
        (s.off.some((o) => o > 0)
          ? Math.min(...s.off.filter((o) => o > 0))
          : 0) +
          clear
      )
        return false;
    return true;
  };
  const clearOfEdge = (q: V2) => {
    if (!inPlan(q) || q[0] < Math.min(size * 0.3, 0.05)) return false;
    for (const s of allSegs) {
      const d = segDist(q, s.a, s.b);
      if (d < (s.off.length ? Math.max(...s.off) : 0) + margin) return false;
    }
    return true;
  };
  const lineRuns: LayoutLine[] = [];
  for (const ln of lines0) {
    // dense samples, cut where the line leaves the clear inside
    const dense: V2[] = [];
    for (let i = 0; i + 1 < ln.pts.length; i++) {
      const a = ln.pts[i];
      const b = ln.pts[i + 1];
      const k = Math.max(1, Math.ceil(dist(a, b) / (size / 10)));
      for (let s = 0; s < k; s++)
        dense.push([
          a[0] + ((b[0] - a[0]) * s) / k,
          a[1] + ((b[1] - a[1]) * s) / k,
        ]);
    }
    if (ln.pts.length) dense.push(ln.pts[ln.pts.length - 1]);
    let cur: V2[] = [];
    const flush = () => {
      if (cur.length > 1) {
        // the line's own corners stay: re-insert stated points that fall in the run
        const run: V2[] = [cur[0]];
        for (let i = 1; i < cur.length; i++) {
          const q = cur[i];
          const own = ln.pts.find(
            (p) =>
              dist(p, q) < size / 20 && dist(p, run[run.length - 1]) > 1e-9,
          );
          run.push(own ?? q);
        }
        lineRuns.push({ ...ln, pts: run });
      }
      cur = [];
    };
    for (const q of dense) {
      if (lineClear(q, strips && !!ln.toCentre, !!ln.keep)) cur.push(q);
      else flush();
    }
    flush();
  }
  const resRuns = lineRuns
    // (strips: a line's points are its corners and where the stations cross it)
    .map((r) => ({
      ...r,
      pts: resampleKeepCorners(r.pts, r.step ?? (strips ? Infinity : size)),
    }))
    .filter(
      (r) =>
        r.pts.length > 1 && dist(r.pts[0], r.pts[r.pts.length - 1]) > minGap,
    );
  // a line that runs beside an earlier one (nearer than 0.3 x size, at most 5 cm: a top and a
  // bottom crease over each other) takes that line's points there: one layout line, no slivers
  const snapped: { src: number; onto: number; points: number }[] = [];
  for (let j = 0; j < resRuns.length; j++)
    for (let i = 0; i < j; i++) {
      if (
        resRuns[i].snap === false ||
        resRuns[j].snap === false ||
        resRuns[j].keep
      )
        continue;
      const A = resRuns[i].pts;
      let n = 0;
      const B = resRuns[j].pts.map((q) => {
        let bd = Math.min(size * 0.3, 0.05);
        let bp: V2 | null = null;
        for (let k = 0; k + 1 < A.length; k++) {
          const a = A[k];
          const b = A[k + 1];
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const L = dx * dx + dz * dz || 1;
          const t = Math.max(
            0,
            Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L),
          );
          const p: V2 = [a[0] + t * dx, a[1] + t * dz];
          const d = dist(p, q);
          if (d < bd) ((bd = d), (bp = p));
        }
        if (!bp) return q;
        n++;
        // onto the line's own point when that is near
        const v = A.find((p) => dist(p, bp!) < minGap);
        return v ? ([v[0], v[1]] as V2) : bp;
      });
      if (!n) continue;
      resRuns[j].pts = B.filter((q, k) => k === 0 || dist(q, B[k - 1]) > 1e-9);
      snapped.push({ src: resRuns[j].src, onto: resRuns[i].src, points: n });
    }
  for (let j = resRuns.length - 1; j >= 0; j--)
    if (resRuns[j].pts.length < 2) resRuns.splice(j, 1);
  // 4. columns and rows across the length inside the innermost row
  const xMax = Math.max(...outer.map((p) => p[0]));
  const zs = outer.map((p) => p[1]);
  const z0 = Math.min(...zs);
  const z1 = Math.max(...zs);
  const wide = opts.wide ?? size * 2;
  const long = opts.long ?? size * 4;
  const hAt = (q: V2) => field.heights(q[0], q[1]);
  const devCol = (xa: number, xb: number): number => {
    const xm = (xa + xb) / 2;
    let worst = 0;
    for (let z = z0; z <= z1; z += size / 2) {
      const a: V2 = [xa, z];
      const b: V2 = [xb, z];
      const m: V2 = [xm, z];
      if (!clearOfEdge(m) || !inPlan(a) || !inPlan(b)) continue;
      const ha = hAt(a);
      const hb = hAt(b);
      const hm = hAt(m);
      worst = Math.max(
        worst,
        Math.abs(hm.top - (ha.top + hb.top) / 2),
        Math.abs(hm.bot - (ha.bot + hb.bot) / 2),
      );
    }
    return worst;
  };
  const devRow = (za: number, zb: number): number => {
    const zm = (za + zb) / 2;
    let worst = 0;
    for (let x = 0; x <= xMax; x += size / 2) {
      const a: V2 = [x, za];
      const b: V2 = [x, zb];
      const m: V2 = [x, zm];
      if (!clearOfEdge(m) || !inPlan(a) || !inPlan(b)) continue;
      const ha = hAt(a);
      const hb = hAt(b);
      const hm = hAt(m);
      worst = Math.max(
        worst,
        Math.abs(hm.top - (ha.top + hb.top) / 2),
        Math.abs(hm.bot - (ha.bot + hb.bot) / 2),
      );
    }
    return worst;
  };
  const split = (
    list: number[],
    max: number,
    dev: (a: number, b: number) => number,
  ): number[] => {
    const out: number[] = [];
    const rec = (a: number, b: number, depth: number) => {
      if (
        depth < 12 &&
        b - a > 2 * size &&
        (b - a > max || dev(a, b) > opts.tol)
      ) {
        const m = (a + b) / 2;
        rec(a, m, depth + 1);
        rec(m, b, depth + 1);
      } else out.push(b);
    };
    const s = [...new Set(list)].sort((a, b) => a - b);
    out.push(s[0]);
    for (let i = 0; i + 1 < s.length; i++) rec(s[i], s[i + 1], 0);
    return out;
  };
  const cols = split(
    [0, ...stationXs.filter((x) => x > EPS && x < xMax), xMax],
    wide,
    devCol,
  );
  const lrows = split([z0, z1], long, devRow);
  // strips: the columns (stated station lines and the bisected columns) run from station to
  // station, ending on a station line; the station lines join the layout last
  let nCols = 0;
  const ribFollows: string[] = [];
  if (strips) {
    const ribs = ribRuns.map((r) => r.pts);
    const hardPar: [V2, V2][] = [];
    for (const r of resRuns)
      if (r.hard)
        for (let i = 0; i + 1 < r.pts.length; i++) {
          const a = r.pts[i];
          const b = r.pts[i + 1];
          const l = dist(a, b);
          if (l > 0 && Math.abs(b[1] - a[1]) / l > 0.8) hardPar.push([a, b]);
        }
    const trim = (x: number, lo: number, hi: number): V2[] | null => {
      const hz = ribs
        .flatMap((p) => hitsAtX(p, x))
        .filter((z) => z >= lo - 1e-6 && z <= hi + 1e-6)
        .sort((a, b) => a - b);
      if (hz.length < 2 || hz[hz.length - 1] - hz[0] < size) return null;
      return [
        [x, hz[0]],
        [x, hz[hz.length - 1]],
      ];
    };
    // a column piece: where it is clear of the edge and of a hard line running beside it
    const pieces = (x: number): [number, number][] => {
      const out: [number, number][] = [];
      let lo: number | null = null;
      let last = 0;
      for (let z = z0; z <= z1 + 1e-9; z += size / 10) {
        const q: V2 = [x, z];
        const ok =
          lineClear(q) &&
          !hardPar.some(([a, b]) => segDist(q, a, b) < size * 0.3);
        if (ok && lo === null) lo = z;
        if (!ok && lo !== null) {
          out.push([lo, last]);
          lo = null;
        }
        if (ok) last = z;
      }
      if (lo !== null) out.push([lo, last]);
      return out;
    };
    const colXs: number[] = [];
    for (let j = resRuns.length - 1; j >= 0; j--) {
      const r = resRuns[j];
      if (!r.col) continue;
      const zsR = r.pts.map((p) => p[1]);
      const t = trim(r.pts[0][0], Math.min(...zsR), Math.max(...zsR));
      if (t) {
        resRuns[j] = { ...r, pts: t };
        colXs.push(r.pts[0][0]);
      } else resRuns.splice(j, 1);
    }
    for (const x of cols) {
      if (x <= minGap || x >= xMax - minGap) continue;
      if (colXs.some((c) => Math.abs(c - x) < size * 0.5)) continue;
      for (const [lo, hi] of pieces(x)) {
        const t = trim(x, lo, hi);
        if (t)
          resRuns.push({
            pts: t,
            hard: false,
            src: -3,
            snap: false,
            col: true,
          });
      }
      colXs.push(x);
    }
    nCols = new Set(colXs).size;
    // the network (1a): a stated line running mostly across the length (over 45 degrees from it)
    // is a rib over that stretch: a station whose z lies within the piece's z range (or the least
    // gap of it) follows the piece instead of crossing it at a shallow angle
    const pieces2: { pts: V2[]; name: string }[] = [];
    for (const r of resRuns) {
      if (r.src <= -2 || r.col) continue;
      let cur: V2[] = [];
      const flush = () => {
        if (cur.length > 1 && dist(cur[0], cur[cur.length - 1]) > minGap)
          pieces2.push({
            pts: cur.slice().sort((a, b) => a[0] - b[0]),
            name: r.name ?? "a line",
          });
        cur = [];
      };
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const a = r.pts[i];
        const b = r.pts[i + 1];
        const across =
          Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) * Math.tan(45 / DEG);
        if (!across) {
          flush();
          continue;
        }
        if (!cur.length) cur.push(a);
        cur.push(b);
      }
      flush();
    }
    for (const rib of ribRuns) {
      const zr = Number(rib.name?.match(/z (-?[\d.]+)/)?.[1]);
      if (!Number.isFinite(zr)) continue;
      // the inner chord: between the last row point at either end
      const P = rib.pts;
      const xs = P.map((q) => q[0]);
      // (the longest of its segments: the rows sit near the ends)
      let lo = -1;
      let best = 0;
      for (let i = 1; i < P.length; i++)
        if (dist(P[i], P[i - 1]) > best)
          ((best = dist(P[i], P[i - 1])), (lo = i - 1));
      if (lo < 0) continue;
      const hi = lo + 1;
      const xl = Math.min(xs[lo], xs[hi]);
      const xr = Math.max(xs[lo], xs[hi]);
      const take = pieces2
        .filter((pc) => {
          const zs2 = pc.pts.map((q) => q[1]);
          return (
            Math.min(...zs2) - minGap <= zr &&
            Math.max(...zs2) + minGap >= zr &&
            pc.pts[0][0] > xl + minGap &&
            pc.pts[pc.pts.length - 1][0] < xr - minGap
          );
        })
        .sort((a, b) => a.pts[0][0] - b.pts[0][0]);
      const use: typeof take = [];
      for (const pc of take)
        if (
          !use.length ||
          pc.pts[0][0] > use[use.length - 1].pts.at(-1)![0] + minGap
        )
          use.push(pc);
      if (!use.length) continue;
      const mid = use.flatMap((pc) => pc.pts.map((q) => [q[0], q[1]] as V2));
      const inner = xs[lo] < xs[hi] ? mid : mid.slice().reverse();
      rib.pts = [...P.slice(0, lo + 1), ...inner, ...P.slice(hi)];
      ribFollows.push(...use.map((pc) => `${rib.name} follows ${pc.name}`));
    }
    resRuns.push(...ribRuns);
  }
  // crossings shared: line with line, line with row
  const polys: V2[][] = [...resRuns.map((r) => r.pts), ...rowPts];
  let snappedCrossings = 0;
  const nLines = resRuns.length;
  for (let i = 0; i < nLines; i++)
    for (let j = i + 1; j < polys.length; j++) {
      for (let guard = 0; guard < 60; guard++) {
        let hit = false;
        const A = polys[i];
        const B = polys[j];
        outer: for (let a = 0; a + 1 < A.length; a++)
          for (let c = 0; c + 1 < B.length; c++) {
            if (!segsCross(A[a], A[a + 1], B[c], B[c + 1])) continue;
            const r: V2 = [A[a + 1][0] - A[a][0], A[a + 1][1] - A[a][1]];
            const s: V2 = [B[c + 1][0] - B[c][0], B[c + 1][1] - B[c][1]];
            const den = r[0] * s[1] - r[1] * s[0];
            const t =
              ((B[c][0] - A[a][0]) * s[1] - (B[c][1] - A[a][1]) * s[0]) / den;
            const x: V2 = [A[a][0] + t * r[0], A[a][1] + t * r[1]];
            // a crossing beside a point of the first line (nearer than the least gap) takes that
            // point: the second line bends through it, so no two points sit a sliver apart
            const v = [A[a], A[a + 1]].find(
              (q) => dist(q, x) < minGap && dist(q, x) > 1e-9,
            );
            // a station line or column (laid out last) keeps its own point beside the crossing:
            // the earlier line bends through it (unless that line's points are fixed)
            const w =
              strips &&
              j < nLines &&
              resRuns[j].src <= -2 &&
              !resRuns[i].fixed &&
              !resRuns[i].keep &&
              !v
                ? [B[c], B[c + 1]].find(
                    (q) => dist(q, x) < minGap && dist(q, x) > 1e-9,
                  )
                : undefined;
            // a stated panel line (a canopy's foot) is never bent: the other line goes through its
            // point beside the crossing, or both take the crossing
            const keepB = j < nLines && !!resRuns[j].keep && !resRuns[i].keep;
            const w2 = keepB
              ? [B[c], B[c + 1]].find((q) => dist(q, x) < minGap)
              : undefined;
            if (keepB && w2) A.splice(a + 1, 0, [w2[0], w2[1]]);
            else if (keepB) {
              A.splice(a + 1, 0, x);
              B.splice(c + 1, 0, [x[0], x[1]]);
            } else if (w) A.splice(a + 1, 0, [w[0], w[1]]);
            else if (v) {
              B.splice(c + 1, 0, [v[0], v[1]]);
              snappedCrossings++;
            } else {
              A.splice(a + 1, 0, x);
              B.splice(c + 1, 0, [x[0], x[1]]);
            }
            hit = true;
            break outer;
          }
        if (!hit) break;
      }
    }
  // a row yields to a line that runs beside it: its points near the line go (the crossings stay)
  const lineSegs: [V2, V2][] = [];
  for (const r of resRuns)
    if (r.src > -2)
      for (let i = 0; i + 1 < r.pts.length; i++)
        lineSegs.push([r.pts[i], r.pts[i + 1]]);
  const crossKeys = new Set<string>();
  for (const r of resRuns) for (const q of r.pts) crossKeys.add(kOf(q));
  for (let k = 0; k < rowPts.length; k++)
    rowPts[k] = rowPts[k].filter(
      (q) =>
        crossKeys.has(kOf(q)) ||
        keyOf.has(kOf(q)) ||
        !lineSegs.some(([a, b]) => segDist(q, a, b) < size * 0.4),
    );
  for (const c of rowPts) {
    const ids: number[] = [];
    for (const q of c) {
      const onBorder = keyOf.get(kOf(q));
      const i = onBorder !== undefined ? onBorder : addPt(q, "row");
      if (ids.length && ids[ids.length - 1] === i) continue;
      ids.push(i);
    }
    if (ids.length > 1) rowChains.push(ids);
  }
  for (const r of resRuns) {
    const ids: number[] = [];
    for (const q of r.pts) {
      const i = addPt(q, r.fixed ? "corner" : "line");
      if (ids.length && ids[ids.length - 1] === i) continue;
      ids.push(i);
    }
    if (ids.length > 1)
      lineChains.push({
        ids,
        hard: r.hard,
        src: r.src,
        name: r.name,
        keep: r.keep,
        side: r.side,
      });
  }
  const allChainPts = (): V2[] => pts.map((p) => p.p);
  const near = (q: V2, r: number) => allChainPts().some((p) => dist(p, q) < r);
  const chainSegs = (): [V2, V2][] => {
    const out: [V2, V2][] = [];
    for (const c of [...rowChains, ...lineChains.map((l) => l.ids)])
      for (let i = 0; i + 1 < c.length; i++)
        out.push([pts[c[i]].p, pts[c[i + 1]].p]);
    return out;
  };
  if (!strips) {
    const cs = chainSegs();
    for (const x of cols)
      for (const z of lrows) {
        const q: V2 = [x, z];
        if (x <= EPS || !clearOfEdge(q)) continue;
        if (near(q, size * 0.45)) continue;
        if (cs.some(([a, b]) => segDist(q, a, b) < size * 0.4)) continue;
        addPt(q, "grid");
      }
  }
  // 5. chains that cross another chain or the loops are left out (loops, rows, hard, soft first)
  const loopSegs: [number, number][] = [];
  for (const l of loopIds)
    for (let i = 0; i < l.length; i++)
      loopSegs.push([l[i], l[(i + 1) % l.length]]);
  const chosen: {
    ids: number[];
    hard: boolean;
    src: number;
    row: boolean;
    name?: string;
    keep?: boolean;
    side?: 1 | -1;
  }[] = [];
  const taken: [number, number][] = [...loopSegs];
  const candidates = [
    // stated folds and panel lines first: no other line cuts them
    ...lineChains
      .filter((l) => l.hard && l.keep)
      .map((l) => ({ ...l, row: false })),
    ...lineChains
      .filter((l) => l.hard && !l.keep)
      .map((l) => ({ ...l, row: false })),
    ...rowChains.map((ids) => ({ ids, hard: false, src: -1, row: true })),
    ...lineChains.filter((l) => !l.hard).map((l) => ({ ...l, row: false })),
  ];
  let dropped = 0;
  for (const c of candidates) {
    // a chain is cut into pieces where it crosses what is taken
    let piece: number[] = [];
    const pieces: number[][] = [];
    for (let i = 0; i < c.ids.length; i++) {
      if (i > 0) {
        const a = pts[c.ids[i - 1]].p;
        const b = pts[c.ids[i]].p;
        const bad = taken.some(
          ([u, v]) =>
            u !== c.ids[i - 1] &&
            u !== c.ids[i] &&
            v !== c.ids[i - 1] &&
            v !== c.ids[i] &&
            segsCross(a, b, pts[u].p, pts[v].p),
        );
        if (bad) {
          if (piece.length > 1) pieces.push(piece);
          piece = [];
          dropped++;
        }
      }
      piece.push(c.ids[i]);
    }
    if (piece.length > 1) pieces.push(piece);
    for (const p of pieces) {
      chosen.push({ ...c, ids: p });
      for (let i = 0; i + 1 < p.length; i++) taken.push([p[i], p[i + 1]]);
    }
  }
  // a point lying on a chain's segment that it does not end joins that chain there
  {
    const lists = [
      ...loopIds.map((l) => ({ ids: l, closed: true })),
      ...chosen.map((c) => ({ ids: c.ids, closed: false })),
    ];
    const live = pts.map((_, i) => i).filter((i) => pts[i].kind !== "grid");
    for (const L of lists) {
      for (let guard = 0; guard < 200; guard++) {
        let hit = false;
        const n = L.ids.length;
        for (let i = 0; i < (L.closed ? n : n - 1) && !hit; i++) {
          const u = L.ids[i];
          const v = L.ids[(i + 1) % n];
          for (const w of live) {
            if (w === u || w === v) continue;
            if (segDist(pts[w].p, pts[u].p, pts[v].p) > 1e-5) continue;
            if (L.ids.includes(w)) continue;
            L.ids.splice(i + 1, 0, w);
            hit = true;
            break;
          }
        }
        if (!hit) break;
      }
    }
  }
  // a point where two chains cross (or a chain meets the loop) is a corner of the layout
  {
    // (only where the loop or a hard line is one of the two: rows and station lines give way)
    const count = new Map<number, number>();
    for (const l of loopIds) for (const i of l) count.set(i, 1);
    for (const c of chosen)
      if (c.hard)
        for (const i of new Set(c.ids)) count.set(i, (count.get(i) ?? 0) + 1);
    for (const [i, n] of count)
      if (n >= 2 && pts[i].kind !== "border") pts[i].kind = "corner";
    // and where a hard line turns (a hollow's corner): taking it out would cut across
    for (const c of chosen) {
      if (!c.hard) continue;
      for (let k = 1; k + 1 < c.ids.length; k++) {
        const a = pts[c.ids[k - 1]].p;
        const b = pts[c.ids[k]].p;
        const d = pts[c.ids[k + 1]].p;
        const u0 = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const u1 = Math.atan2(d[1] - b[1], d[0] - b[0]);
        let turn = Math.abs(u1 - u0);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        if (turn > (20 * Math.PI) / 180 && pts[c.ids[k]].kind !== "border")
          pts[c.ids[k]].kind = "corner";
      }
    }
  }
  // last guard: a chain segment that still crosses a loop or an earlier chain is left out
  const banned = new Set<string>();
  {
    const bk = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    const seen: [number, number][] = [];
    for (const l of loopIds)
      for (let i = 0; i < l.length; i++)
        seen.push([l[i], l[(i + 1) % l.length]]);
    const hardSegs: [V2, V2][] = [];
    for (const c of chosen)
      if (c.hard)
        for (let i = 0; i + 1 < c.ids.length; i++)
          hardSegs.push([pts[c.ids[i]].p, pts[c.ids[i + 1]].p]);
    for (const c of chosen)
      for (let i = 0; i + 1 < c.ids.length; i++) {
        const u = c.ids[i];
        const v = c.ids[i + 1];
        // a row or station segment running along a hard line gives way to it
        if (!c.hard) {
          const m: V2 = [
            (pts[u].p[0] + pts[v].p[0]) / 2,
            (pts[u].p[1] + pts[v].p[1]) / 2,
          ];
          if (hardSegs.some(([a, b]) => segDist(m, a, b) < size * 0.3)) {
            banned.add(bk(u, v));
            continue;
          }
        }
        const bad = seen.some(
          ([s, t]) =>
            s !== u &&
            s !== v &&
            t !== u &&
            t !== v &&
            segsCross(pts[u].p, pts[v].p, pts[s].p, pts[t].p),
        );
        if (bad) {
          banned.add(bk(u, v));
          dropped++;
        } else seen.push([u, v]);
      }
  }
  // 6. triangulate; drop the points that make thin triangles in 3D; flip to flatter diagonals
  const removed = new Set<number>();
  const H: { top: number; bot: number }[] = [];
  const hOf = (i: number) => (H[i] ??= hAt(pts[i].p));
  const angles = (a: number, b: number, c: number): number => {
    let m = 180;
    for (const s of ["top", "bot"] as const) {
      const P = [a, b, c].map((i) => [pts[i].p[0], hOf(i)[s], pts[i].p[1]]);
      for (let k = 0; k < 3; k++) {
        const o = P[k];
        const u = P[(k + 1) % 3].map((v, j) => v - o[j]);
        const w = P[(k + 2) % 3].map((v, j) => v - o[j]);
        const l = Math.hypot(...u) * Math.hypot(...w);
        const ang =
          l > 1e-18
            ? Math.acos(
                Math.max(
                  -1,
                  Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / l),
                ),
              ) * DEG
            : 0;
        m = Math.min(m, ang);
      }
    }
    return m;
  };
  const normal = (a: number, b: number, c: number, s: "top" | "bot"): Vec3 => {
    const P = [a, b, c].map((i) => [pts[i].p[0], hOf(i)[s], pts[i].p[1]]);
    const u = P[1].map((v, j) => v - P[0][j]);
    const w = P[2].map((v, j) => v - P[0][j]);
    const n: Vec3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const bend = (t1: number[], t2: number[]): number => {
    let m = 0;
    for (const s of ["top", "bot"] as const) {
      const n1 = normal(t1[0], t1[1], t1[2], s);
      const n2 = normal(t2[0], t2[1], t2[2], s);
      m = Math.max(
        m,
        Math.acos(
          Math.max(
            -1,
            Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]),
          ),
        ),
      );
    }
    return m * DEG;
  };
  // strips: a triangle whose neighbour across its longest edge lies in its plane (within 0.5 deg,
  // top and bottom) is half of one flat panel; the panel's corners are what is seen, so its angle
  // is the least corner angle of the quad (else its own least angle)
  const panelAngles = (ts: number[][]): number[] => {
    const own = ts.map((t) => angles(t[0], t[1], t[2]));
    if (!strips) return own;
    const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    const by = new Map<string, number[]>();
    ts.forEach((t, i) => {
      for (let e = 0; e < 3; e++) {
        const k = ek(t[e], t[(e + 1) % 3]);
        const l = by.get(k);
        if (l) l.push(i);
        else by.set(k, [i]);
      }
    });
    return ts.map((t, i) => {
      let best = -1;
      let bl = -1;
      for (let e = 0; e < 3; e++) {
        const l = dist(pts[t[e]].p, pts[t[(e + 1) % 3]].p);
        if (l > bl) ((bl = l), (best = e));
      }
      const u = t[best];
      const v = t[(best + 1) % 3];
      const o = (by.get(ek(u, v)) ?? []).find((j) => j !== i);
      if (o === undefined) return own[i];
      const w = t[(best + 2) % 3];
      const d = ts[o].find((x) => x !== u && x !== v)!;
      if (bend(t, ts[o]) > 0.5) return own[i];
      // the quad w, u, d, v: its corner angles, top and bottom
      const cyc = [w, u, d, v];
      let q1 = 180;
      for (const s of ["top", "bot"] as const)
        for (let k = 0; k < 4; k++) {
          const at = (j: number) => {
            const x = cyc[(k + j + 4) % 4];
            return [pts[x].p[0], hOf(x)[s], pts[x].p[1]];
          };
          const o = at(0);
          const a = at(-1).map((x, j) => x - o[j]);
          const b = at(1).map((x, j) => x - o[j]);
          const l = Math.hypot(...a) * Math.hypot(...b);
          q1 = Math.min(
            q1,
            l > 0
              ? Math.acos(
                  Math.max(
                    -1,
                    Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l),
                  ),
                ) * DEG
              : 0,
          );
        }
      return Math.max(own[i], q1);
    });
  };
  const holeTest = (q: V2) => holeP.some((h) => insidePoly(q, h));
  let flips = 0;
  const triangulate = (): {
    tris: [number, number, number][];
    fixed: Set<string>;
  } | null => {
    const ids: number[] = [];
    const local = new Map<number, number>();
    const use = (i: number) => {
      let l = local.get(i);
      if (l === undefined) {
        l = ids.push(i) - 1;
        local.set(i, l);
      }
      return l;
    };
    const loops = loopIds.map((l) => l.filter((i) => !removed.has(i)).map(use));
    const segs: [number, number][] = [];
    const fixed = new Set<string>();
    const fk = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    for (const l of loopIds) {
      const k = l.filter((i) => !removed.has(i));
      for (let i = 0; i < k.length; i++)
        fixed.add(fk(k[i], k[(i + 1) % k.length]));
    }
    for (const c of chosen) {
      // a row breaks where it lost a point; a line goes straight on over it
      const pairs: [number, number][] = [];
      if (c.row || !c.hard) {
        for (let i = 0; i + 1 < c.ids.length; i++)
          if (!removed.has(c.ids[i]) && !removed.has(c.ids[i + 1]))
            pairs.push([c.ids[i], c.ids[i + 1]]);
      } else {
        const k = c.ids.filter((i) => !removed.has(i));
        for (let i = 0; i + 1 < k.length; i++) pairs.push([k[i], k[i + 1]]);
      }
      for (const [u, v] of pairs) {
        if (banned.has(fk(u, v)) || fixed.has(fk(u, v)) || u === v) continue;
        segs.push([use(u), use(v)]);
        fixed.add(fk(u, v));
      }
      // a row point left without a segment is still a point of the layout
      for (const i of c.ids) if (!removed.has(i)) use(i);
    }
    pts.forEach((p, i) => {
      if (!removed.has(i) && (p.kind === "grid" || p.kind === "added")) use(i);
    });
    const P2: V2[] = ids.map((i) => pts[i].p);
    const p3: Vec3[] = P2.map((q) => [q[0], 0, q[1]]);
    const res = triangulatePolygon(P2, p3, loops, {
      goal: 0,
      segments: segs,
      budget: 0,
      minSegment: 0.0005,
    });
    if (!res) return null;
    const tris: [number, number, number][] = [];
    for (const [a, b, c] of res.tris) {
      if (a >= P2.length || b >= P2.length || c >= P2.length) return null;
      const q: V2 = [
        (P2[a][0] + P2[b][0] + P2[c][0]) / 3,
        (P2[a][1] + P2[b][1] + P2[c][1]) / 3,
      ];
      if (holeTest(q) || !insidePoly(q, outer)) continue;
      tris.push([ids[a], ids[b], ids[c]]);
    }
    return { tris, fixed };
  };
  // flips in 3D: the flatter diagonal while both keep the aim, else the larger least angle
  const optimise = (tris: [number, number, number][], fixed: Set<string>) => {
    const fk = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    for (let pass = 0; pass < 30; pass++) {
      const edge = new Map<string, number[]>();
      tris.forEach((t, ti) => {
        for (let e = 0; e < 3; e++) {
          const k = fk(t[e], t[(e + 1) % 3]);
          const l = edge.get(k);
          if (l) l.push(ti);
          else edge.set(k, [ti]);
        }
      });
      let changed = 0;
      const dirty = new Set<number>();
      for (const [k, l] of edge) {
        if (l.length !== 2 || fixed.has(k)) continue;
        const [t1, t2] = l;
        if (dirty.has(t1) || dirty.has(t2)) continue;
        const T1 = tris[t1];
        const T2 = tris[t2];
        // T1 = (a, b, c) with the edge a-b
        let e1 = 0;
        for (; e1 < 3; e1++) {
          const u = T1[e1];
          const v = T1[(e1 + 1) % 3];
          if (fk(u, v) === k) break;
        }
        const a = T1[e1];
        const b = T1[(e1 + 1) % 3];
        const c = T1[(e1 + 2) % 3];
        const d = T2.find((v) => v !== a && v !== b)!;
        const pa = pts[a].p;
        const pb = pts[b].p;
        const pc = pts[c].p;
        const pd = pts[d].p;
        // the new triangles (a, d, c) and (d, b, c) must be counter-clockwise in plan
        const s1 = orient2(pa, pd, pc);
        const s2 = orient2(pd, pb, pc);
        const s0 = orient2(pa, pb, pc);
        if (Math.sign(s1) !== Math.sign(s0) || Math.sign(s2) !== Math.sign(s0))
          continue;
        if (Math.abs(s1) < 1e-10 || Math.abs(s2) < 1e-10) continue;
        const q1 = Math.min(angles(a, b, c), angles(b, a, d));
        const q2 = Math.min(angles(a, d, c), angles(d, b, c));
        let flip = false;
        const good = Math.max(aim + 6, 20);
        if (q1 >= good && q2 >= good) {
          const b1 = bend([a, b, c], [b, a, d]);
          const b2 = bend([a, d, c], [d, b, c]);
          flip = b2 < b1 - 0.05;
        } else flip = q2 > q1 + 0.05;
        if (!flip) continue;
        tris[t1] = s0 > 0 ? [a, d, c] : [a, c, d];
        tris[t2] = s0 > 0 ? [d, b, c] : [d, c, b];
        dirty.add(t1);
        dirty.add(t2);
        changed++;
      }
      flips += changed;
      if (!changed) break;
    }
  };
  let res = triangulate();
  if (!res) {
    // the layout lines conflict: the soft lines go first, then the rows
    for (const c of chosen.slice())
      if (!c.hard && !c.row) chosen.splice(chosen.indexOf(c), 1);
    res = triangulate();
    if (!res) {
      for (const c of chosen.slice())
        if (c.row) chosen.splice(chosen.indexOf(c), 1);
      res = triangulate();
    }
    if (!res) return null;
  }
  // points where the panels still leave the smooth skin by over twice the tolerance
  const SAMPLES: [number, number, number][] = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.5, 0.5, 0],
    [0, 0.5, 0.5],
    [0.5, 0, 0.5],
  ];
  // (the last pass samples each panel on a grid of quarters)
  const DENSE: [number, number, number][] = [];
  for (let i = 0; i <= 4; i++)
    for (let j = 0; i + j <= 4; j++)
      if (!(i === 4 || j === 4 || i + j === 0))
        DENSE.push([i / 4, j / 4, (4 - i - j) / 4]);
  const gapOf = (
    t: [number, number, number],
    pp: (i: number) => V2 = (i) => pts[i].p,
    hh: (i: number) => { top: number; bot: number } = hOf,
    dense = false,
  ) => {
    let best = 0;
    let at: V2 = pp(t[0]);
    for (const w of dense ? DENSE : SAMPLES) {
      const q: V2 = [
        w[0] * pp(t[0])[0] + w[1] * pp(t[1])[0] + w[2] * pp(t[2])[0],
        w[0] * pp(t[0])[1] + w[1] * pp(t[1])[1] + w[2] * pp(t[2])[1],
      ];
      const h = hAt(q);
      // the gap across the skin, not straight up: the height difference times the cosine of the
      // skin's slope there (on a steep round edge a small gap is a large height difference)
      const E = 1e-3;
      const hx = hAt([q[0] + E, q[1]]);
      const hz = hAt([q[0], q[1] + E]);
      const cos = (a: number, bx: number, bz: number) =>
        1 / Math.sqrt(1 + ((bx - a) / E) ** 2 + ((bz - a) / E) ** 2);
      const e = Math.max(
        Math.abs(
          h.top -
            (w[0] * hh(t[0]).top + w[1] * hh(t[1]).top + w[2] * hh(t[2]).top),
        ) * cos(h.top, hx.top, hz.top),
        Math.abs(
          h.bot -
            (w[0] * hh(t[0]).bot + w[1] * hh(t[1]).bot + w[2] * hh(t[2]).bot),
        ) * cos(h.bot, hx.bot, hz.bot),
      );
      if (e > best) ((best = e), (at = q));
    }
    return { err: best, at };
  };
  let added = 0;
  // (strips: the stations and columns are chosen for the tolerance; no scattered points)
  for (let round = 0; round < (strips ? 0 : 6); round++) {
    const cand: { q: V2; err: number }[] = [];
    for (const t of res.tris) {
      const g = gapOf(t);
      if (g.err > opts.tol * 2) cand.push({ q: g.at, err: g.err });
    }
    if (!cand.length) break;
    cand.sort((a, b) => b.err - a.err);
    const live = () => pts.filter((_, i) => !removed.has(i)).map((p) => p.p);
    let n = 0;
    let L = live();
    const cs = chainSegs();
    for (const c of cand) {
      if (!clearOfEdge(c.q) && !inPlan(c.q)) continue;
      if (L.some((p) => dist(p, c.q) < size * 0.6)) continue;
      if (cs.some(([a, b]) => segDist(c.q, a, b) < size * 0.3)) continue;
      addPt(c.q, "added");
      L = [...L, c.q];
      n++;
    }
    if (!n) break;
    added += n;
    const r2 = triangulate();
    if (!r2) break;
    res = r2;
  }
  optimise(res.tris, res.fixed);
  // a thin triangle on a short edge (the end of a sculpted strip, a short cap) gets a point
  // beside that edge, at about the edge's length: kept when the layout has fewer thin triangles
  {
    const thinCount = (ts: number[][]) =>
      ts.filter((t) => angles(t[0], t[1], t[2]) < aim).length;
    for (let round = 0; round < (strips ? 0 : 3); round++) {
      let gained = 0;
      const cs = chainSegs();
      const thin = res.tris.filter((t) => angles(t[0], t[1], t[2]) < aim);
      for (const t of thin) {
        const P = t.map((i) => pts[i].p);
        const k = [0, 1, 2]
          .map((j) => ({ j, l: dist(P[j], P[(j + 1) % 3]) }))
          .sort((x, y) => x.l - y.l)[0];
        const a = P[k.j];
        const b = P[(k.j + 1) % 3];
        const c = P[(k.j + 2) % 3];
        const L = k.l;
        if (L > size * 0.6) continue;
        const m: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        let nx = -(b[1] - a[1]) / (L || 1);
        let nz = (b[0] - a[0]) / (L || 1);
        if ((c[0] - m[0]) * nx + (c[1] - m[1]) * nz < 0)
          ((nx = -nx), (nz = -nz));
        // out toward the far corner, half way or half a panel, at least the edge's height
        const D0 = Math.max(L * 0.87, Math.min(size * 0.5, dist(m, c) * 0.5));
        let q: V2 | null = null;
        for (const D of [D0, Math.max(L * 0.87, D0 * 0.6)]) {
          const p: V2 = [m[0] + nx * D, m[1] + nz * D];
          if (!inPlan(p) || !clearOfEdge(p)) continue;
          if (
            pts.some((o, i) => !removed.has(i) && dist(o.p, p) < D * 0.6) ||
            cs.some(([u, v]) => segDist(p, u, v) < D * 0.4)
          )
            continue;
          q = p;
          break;
        }
        if (!q) continue;
        const before = thinCount(res.tris);
        const i = addPt(q, "added");
        const r2 = triangulate();
        if (r2) {
          optimise(r2.tris, r2.fixed);
          if (thinCount(r2.tris) < before) {
            res = r2;
            added++;
            gained++;
            continue;
          }
        }
        removed.add(i);
      }
      if (!gained) break;
    }
  }
  const nrm = (t: number[]) =>
    (["top", "bot"] as const).map(
      (s) => normal(t[0], t[1], t[2], s) as [number, number, number],
    );
  // the hard lines' edges as they stand
  const hardEdges = (fixed: Set<string>): Set<string> => {
    const out = new Set<string>();
    for (const c of chosen)
      if (c.hard) {
        const k = c.ids.filter((i) => !removed.has(i));
        for (let i = 0; i + 1 < k.length; i++) {
          const key =
            k[i] < k[i + 1] ? `${k[i]},${k[i + 1]}` : `${k[i + 1]},${k[i]}`;
          if (fixed.has(key)) out.add(key);
        }
      }
    return out;
  };
  // the station lines' edges as they stand (a soft line breaks where it lost a point)
  const stationEdges = (fixed: Set<string>): Set<string> => {
    const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    const out = new Set<string>();
    for (const c of chosen)
      if (c.src === -2)
        for (let i = 0; i + 1 < c.ids.length; i++) {
          if (removed.has(c.ids[i]) || removed.has(c.ids[i + 1])) continue;
          const key = ek(c.ids[i], c.ids[i + 1]);
          if (fixed.has(key)) out.add(key);
        }
    return out;
  };
  // strips: the flatter diagonals first, then one diagonal per strip
  const settle = (r: {
    tris: [number, number, number][];
    fixed: Set<string>;
  }) => {
    optimise(r.tris, r.fixed);
    stripDiagonals(
      pts.map((p) => p.p),
      r.tris,
      r.fixed,
      stationEdges(r.fixed),
      angles,
      bend,
      aim,
      nrm,
      KNUCKLE,
      hardEdges(r.fixed),
    );
  };
  // thin triangles lose a point
  const stuck = new Set<string>();
  const tkey = (t: number[]) => [...t].sort((a, b) => a - b).join(",");
  if (strips) settle(res);
  for (let it = 0; it < 400; it++) {
    let worst = 180;
    let wt = null as [number, number, number] | null;
    const pa = panelAngles(res.tris);
    res.tris.forEach((t, ti) => {
      if (stuck.has(tkey(t))) return;
      const a = pa[ti];
      if (a < worst) ((worst = a), (wt = t));
    });
    // (strips: only slivers under the strip least angle go; thinner panels in a strip are reported)
    if (!wt || worst >= (strips ? STRIP_LEAST : aim)) break;
    // the candidates: the obtuse corner of a cap, or the two ends of the shortest edge of a needle
    const [a, b, c] = wt;
    const P = [a, b, c].map((i) => pts[i].p);
    const ang2 = [0, 1, 2].map((k) => {
      const o = P[k];
      const u = P[(k + 1) % 3];
      const w = P[(k + 2) % 3];
      const l = dist(o, u) * dist(o, w);
      return l > 0
        ? Math.acos(
            Math.max(
              -1,
              Math.min(
                1,
                ((u[0] - o[0]) * (w[0] - o[0]) +
                  (u[1] - o[1]) * (w[1] - o[1])) /
                  l,
              ),
            ),
          ) * DEG
        : 0;
    });
    const cands: number[] = [];
    const big = ang2.indexOf(Math.max(...ang2));
    if (ang2[big] > 120) cands.push(wt[big]);
    const e = [0, 1, 2]
      .map((k) => ({ k, l: dist(P[k], P[(k + 1) % 3]) }))
      .sort((x, y) => x.l - y.l)[0];
    cands.push(wt[e.k], wt[(e.k + 1) % 3]);
    cands.sort((x, y) => RANK[pts[x].kind] - RANK[pts[y].kind]);
    // last: any corner of it
    for (const v of [...wt].sort(
      (x, y) => RANK[pts[x].kind] - RANK[pts[y].kind],
    ))
      if (!cands.includes(v)) cands.push(v);
    let done = false;
    for (const v of cands) {
      if (
        pts[v].kind === "corner" ||
        pts[v].kind === "border" ||
        removed.has(v)
      )
        continue;
      // a line keeps at least two points
      const short = chosen.some((ch) => {
        if (!ch.ids.includes(v)) return false;
        return ch.ids.filter((i) => !removed.has(i)).length <= 2;
      });
      if (short && pts[v].kind === "line") continue;
      // a stated panel line another body sits on keeps its points (its chords are that body's foot)
      if (chosen.some((ch) => ch.keep && ch.ids.includes(v))) continue;
      // its neighbours: the taking-out must leave their triangles better than the worst one
      const near = new Set<number>();
      for (const t of res.tris)
        if (t.includes(v)) for (const i of t) if (i !== v) near.add(i);
      removed.add(v);
      const r2 = triangulate();
      let better = !!r2;
      if (r2) {
        const o = r2.tris.map((t) => t.slice()) as [number, number, number][];
        settle({ tris: o, fixed: r2.fixed });
        let m = 180;
        const po = panelAngles(o);
        o.forEach((t, ti) => {
          if (t.some((i) => near.has(i))) m = Math.min(m, po[ti]);
        });
        // or fewer thin triangles over the whole layout
        const thin = (ts: number[][]) =>
          panelAngles(ts).filter((a) => a < aim).length;
        better = m > worst + 1e-6 || thin(o) < thin(res.tris);
        if (better) r2.tris = o;
      }
      if (r2 && better) {
        res = r2;
        if (!strips) optimise(res.tris, res.fixed);
        done = true;
        break;
      }
      removed.delete(v);
    }
    // nothing to remove: the triangle is kept (stated in the reply)
    if (!done) stuck.add(tkey(wt));
  }
  // a line's points with every plan point lying on its stretches (a line ending on it splits it)
  const live = pts.filter((_, i) => !removed.has(i)).map((p) => p.p);
  const onLine = (l: V2[]): V2[] => {
    const out: V2[] = [];
    for (let i = 0; i < l.length; i++) {
      out.push(l[i]);
      if (i + 1 === l.length) break;
      const a = l[i];
      const b = l[i + 1];
      const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      if (L2 < 1e-14) continue;
      const mid: [number, V2][] = [];
      for (const q of live) {
        const t =
          ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / L2;
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        const dx = a[0] + t * (b[0] - a[0]) - q[0];
        const dz = a[1] + t * (b[1] - a[1]) - q[1];
        if (dx * dx + dz * dz < 1e-12) mid.push([t, q]);
      }
      mid.sort((x, y) => x[0] - y[0]);
      for (const [, q] of mid) out.push(q);
    }
    return out;
  };
  // the layout's lines as built (for pictures of the layout): kind and plan points
  const layout = chosen.map((c) => ({
    kind: (c.hard
      ? "hard"
      : c.src === -2
        ? "station"
        : c.src === -3
          ? "column"
          : c.row
            ? "row"
            : "soft") as LayoutKind,
    pts: onLine(c.ids.filter((i) => !removed.has(i)).map((i) => pts[i].p)),
    ...(c.name ? { name: c.name } : {}),
  }));
  // the network's last pass: a flat face under the least angle loses its short edge (or its far
  // edge turns, the line on it carried through the point), where the panels stay within the gap
  const lastPass = (): ClearResult => {
    const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    // the lift's heights: on a closing edge top and bottom meet in one point
    const closing = new Set<number>();
    for (const l of loopIds) {
      const k = l.filter((i) => !removed.has(i));
      k.forEach((i, j) => {
        const nx = k[(j + 1) % k.length];
        if (pts[i].p[0] <= EPS && pts[nx].p[0] <= EPS) return;
        const s = segOfId.get(i);
        if (!s || s.cut) return;
        const kd = s.edge.kind;
        const tall =
          kd === "designed" &&
          ((s.edge.design?.side ?? 0) >= 0.1 || field.designWall > 0);
        if (kd === "sharp" || kd === "round" || (kd === "designed" && !tall)) {
          closing.add(i);
          closing.add(nx);
        }
      });
    }
    // (the pass may add points: a rib's ends; one on the edge between closing points closes too)
    const P2 = pts.map((p) => p.p);
    const n0 = P2.length;
    const closeSegs: [V2, V2][] = [];
    for (const l of loopIds) {
      const k = l.filter((i) => !removed.has(i));
      k.forEach((i, j) => {
        const nx = k[(j + 1) % k.length];
        if (closing.has(i) && closing.has(nx))
          closeSegs.push([pts[i].p, pts[nx].p]);
      });
    }
    const HN = new Map<string, { top: number; bot: number }>();
    const lift = (i: number): [Vec3, Vec3] => {
      const p = P2[i];
      let h: { top: number; bot: number };
      let closes = closing.has(i);
      if (i < n0) h = hOf(i);
      else {
        const key = kOf(p);
        h = HN.get(key) ?? hAt(p);
        HN.set(key, h);
        closes = closeSegs.some(([a, b]) => segDist(p, a, b) < 1e-9);
      }
      if (closes) {
        const m = (h.top + h.bot) / 2;
        return [
          [p[0], m, p[1]],
          [p[0], m, p[1]],
        ];
      }
      return [
        [p[0], h.top, p[1]],
        [p[0], h.bot, p[1]],
      ];
    };
    // the lines as they stand: the loops, then each chosen line's runs of edges in the layout
    const chains: NetChain[] = [];
    const owner: number[] = [];
    loopIds.forEach((l, li) => {
      chains.push({
        ids: l.filter((i) => !removed.has(i)),
        closed: true,
        loop: true,
        name: "the plan's edge",
      });
      owner.push(-1 - li);
    });
    chosen.forEach((c, ci) => {
      const k = c.hard ? c.ids.filter((i) => !removed.has(i)) : c.ids;
      let run: number[] = [];
      const flush = () => {
        if (run.length > 1) {
          chains.push({
            ids: run,
            free: !c.hard,
            stay: !!c.keep,
            name:
              c.name ??
              (c.row
                ? "a row along the edge"
                : c.src === -3
                  ? "a column"
                  : c.hard
                    ? "a hard line"
                    : "a soft line"),
          });
          owner.push(ci);
        }
        run = [];
      };
      for (let i = 0; i + 1 < k.length; i++) {
        const ok =
          !removed.has(k[i]) &&
          !removed.has(k[i + 1]) &&
          res.fixed.has(ek(k[i], k[i + 1]));
        if (!ok) {
          flush();
          continue;
        }
        if (!run.length) run.push(k[i]);
        run.push(k[i + 1]);
      }
      flush();
    });
    // pinned: the plan's true corners (turning by over 30 degrees), where the centre line meets
    // the edge, and where the edge changes kind (a cut's ends)
    const pinned = new Set<number>();
    // (and every point of a stated panel line another body sits on)
    for (const c of chosen) if (c.keep) for (const i of c.ids) pinned.add(i);
    for (const l of loopIds) {
      const k = l.filter((i) => !removed.has(i));
      k.forEach((i, j) => {
        const a = pts[k[(j - 1 + k.length) % k.length]].p;
        const b = pts[i].p;
        const c = pts[k[(j + 1) % k.length]].p;
        const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
        let t = Math.abs(t2 - t1);
        if (t > Math.PI) t = 2 * Math.PI - t;
        const sa = segOfId.get(k[(j - 1 + k.length) % k.length]);
        const sb = segOfId.get(i);
        if (
          t * DEG > 30 ||
          (b[0] <= EPS && (a[0] > EPS || c[0] > EPS)) ||
          (sa && sb && !sameSeg(sa, sb))
        )
          pinned.add(i);
      });
    }
    const r = clearThin(P2, res.tris, chains, lift, {
      limit: opts.least ?? 10,
      tol: opts.tol,
      gapMax: opts.tol,
      gap: (t) =>
        gapOf(
          t as [number, number, number],
          (i) => P2[i],
          (i) => {
            const [a, b] = lift(i);
            return { top: a[1], bot: b[1] };
          },
          true,
        ).err,
      pinned: (i) => pinned.has(i),
    });
    for (const g of r.gone) removed.add(g);
    // the rib points join the plan's points (on the edge: they take the edge's segment)
    for (const i of r.added) {
      const onLoop = chains.find((c) => c.loop && c.ids.includes(i));
      pts.push({ p: P2[i], kind: onLoop ? "border" : "line" });
      keyOf.set(kOf(P2[i]), i);
      if (onLoop) {
        // the segment of the nearest older point before it on the edge
        const L = onLoop.ids;
        const k = L.indexOf(i);
        for (let s = 1; s < L.length; s++) {
          const prev = L[(k - s + L.length) % L.length];
          if (prev >= n0) continue;
          const sg = segOfId.get(prev);
          if (sg) segOfId.set(i, sg);
          break;
        }
      }
    }
    // the lines back: loops in place, each chosen line as its runs
    const newChosen: typeof chosen = [];
    chains.forEach((c, k) => {
      const o = owner[k];
      if (o < 0) loopIds[-1 - o] = c.ids;
      else newChosen.push({ ...chosen[o], ids: c.ids });
    });
    // owners are kept in order: chains of one line follow each other
    chosen.length = 0;
    chosen.push(...newChosen);
    res.fixed = new Set<string>();
    for (const c of chains) {
      const n = c.ids.length;
      for (let i = 0; i < (c.closed ? n : n - 1); i++)
        res.fixed.add(ek(c.ids[i], c.ids[(i + 1) % n]));
    }
    return r;
  };
  let net: ClearResult | null = null;
  // strips: one diagonal per strip, a fan at each tip, the numbers for the reply
  let strip: StripStats | undefined;
  if (strips && stationChoice) {
    const P = pts.map((p) => p.p);
    const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
    const hardE = new Set<string>();
    for (const c of chosen) {
      const k = c.hard ? c.ids.filter((i) => !removed.has(i)) : c.ids;
      for (let i = 0; i + 1 < k.length; i++) {
        if (removed.has(k[i]) || removed.has(k[i + 1])) continue;
        const key = ek(k[i], k[i + 1]);
        if (!res.fixed.has(key)) continue;
        if (c.hard) hardE.add(key);
      }
    }
    const sd = stripDiagonals(
      P,
      res.tris,
      res.fixed,
      stationEdges(res.fixed),
      angles,
      bend,
      aim,
      nrm,
      KNUCKLE,
      hardEdges(res.fixed),
    );
    // fans at the tips the plan tapers to (a corner under 75 degrees at the far ends)
    const fans: StripStats["fans"] = [];
    const loop0 = loopIds[0].filter((i) => !removed.has(i));
    for (const dir of [1, -1] as const) {
      let ti = -1;
      for (const i of loop0)
        if (ti < 0 || (P[i][1] - P[ti][1]) * dir > 0) ti = i;
      const k = loop0.indexOf(ti);
      const a = P[loop0[(k - 1 + loop0.length) % loop0.length]];
      const c = P[loop0[(k + 1) % loop0.length]];
      const b = P[ti];
      const u = [a[0] - b[0], a[1] - b[1]];
      const w = [c[0] - b[0], c[1] - b[1]];
      const cosA =
        (u[0] * w[0] + u[1] * w[1]) /
        (Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1]) || 1);
      if (Math.acos(Math.max(-1, Math.min(1, cosA))) * DEG > 75) continue;
      const inside = stZ.filter((z) => (b[1] - z) * dir > minGap);
      if (!inside.length) continue;
      const zLast = dir > 0 ? Math.max(...inside) : Math.min(...inside);
      const f = fanTip(P, res.tris, ti, zLast, dir, hardE);
      if (!f) continue;
      res.tris = f.tris;
      fans.push({ at: b, tris: f.fan, dropped: f.dropped });
    }
    net = lastPass();
    for (let i = P.length; i < pts.length; i++) P.push(pts[i].p);
    // knuckles along each strip, top and bottom skin
    let kn = 0;
    let knS = 0;
    const knAt: V2[] = [];
    // (the strips as they stand after the last pass: a merged panel leaves its strip there)
    const liveT = new Set(
      res.tris.map((t) => [...t].sort((x, y) => x - y).join(",")),
    );
    const liveOrder = sd.order
      .map((seq) => {
        const runs: number[][][] = [[]];
        for (const t of seq)
          if (liveT.has([...t].sort((x, y) => x - y).join(",")))
            runs[runs.length - 1].push(t);
          else if (runs[runs.length - 1].length) runs.push([]);
        return runs;
      })
      .flat();
    for (const s of ["top", "bot"] as const) {
      const r = stripKnuckles(
        liveOrder,
        (t) => normal(t[0], t[1], t[2], s) as [number, number, number],
        KNUCKLE,
        (t) => [
          (P[t[0]][0] + P[t[1]][0] + P[t[2]][0]) / 3,
          (P[t[0]][1] + P[t[1]][1] + P[t[2]][1]) / 3,
        ],
      );
      kn += r.count;
      knAt.push(...r.at);
      knS = Math.max(knS, r.strips);
    }
    // panels: a strip's quads and the lone triangles, by their top area
    const area = (t: number[]) => {
      const Q = t.map((i) => [P[i][0], hOf(i).top, P[i][1]]);
      const u = Q[1].map((v, j) => v - Q[0][j]);
      const w = Q[2].map((v, j) => v - Q[0][j]);
      return (
        Math.hypot(
          u[1] * w[2] - u[2] * w[1],
          u[2] * w[0] - u[0] * w[2],
          u[0] * w[1] - u[1] * w[0],
        ) / 2
      );
    };
    const mid = (ts: number[][]): V2 => {
      const vs = ts.flat();
      return [
        vs.reduce((s, i) => s + P[i][0], 0) / vs.length,
        vs.reduce((s, i) => s + P[i][1], 0) / vs.length,
      ];
    };
    const tk = (t: number[]) => [...t].sort((x, y) => x - y).join(",");
    const inStrip = new Set<string>();
    const panelsA: { area: number; at: V2 }[] = [];
    const live = new Set(res.tris.map(tk));
    for (const seq of sd.order)
      for (let i = 0; i + 1 < seq.length; i += 2) {
        if (!live.has(tk(seq[i])) || !live.has(tk(seq[i + 1]))) continue;
        inStrip.add(tk(seq[i]));
        inStrip.add(tk(seq[i + 1]));
        panelsA.push({
          area: area(seq[i]) + area(seq[i + 1]),
          at: mid([seq[i], seq[i + 1]]),
        });
      }
    for (const t of res.tris)
      if (!inStrip.has(tk(t))) panelsA.push({ area: area(t), at: mid([t]) });
    panelsA.sort((x, y) => x.area - y.area);
    // the lines through each point, for naming where thin triangles lie
    const names = new Map<number, Set<string>>();
    const nameOn = (i: number, n: string) => {
      const s = names.get(i) ?? new Set<string>();
      s.add(n);
      names.set(i, s);
    };
    for (const l of loopIds)
      for (const i of l) {
        const sg = segOfId.get(i);
        nameOn(i, sg?.cut ? `cut ${sg.cut}` : "the plan's edge");
      }
    for (const c of chosen)
      for (const i of c.ids)
        nameOn(
          i,
          c.name ??
            (c.row
              ? "a row along the edge"
              : c.src === -3
                ? "a column"
                : c.hard
                  ? "a hard line"
                  : "a soft line"),
        );
    const thin: StripStats["thin"] = [];
    for (const t of res.tris) {
      const a = angles(t[0], t[1], t[2]);
      if (a >= 15) continue;
      const count = new Map<string, number>();
      for (const i of t)
        for (const n of names.get(i) ?? [])
          count.set(n, (count.get(n) ?? 0) + 1);
      const ls = [...count.entries()]
        .sort((x, y) => y[1] - x[1])
        .map(([n]) => n)
        .slice(0, 2);
      thin.push({ deg: a, at: mid([t]), lines: ls });
    }
    thin.sort((x, y) => x.deg - y.deg);
    const per = sd.cells.slice().sort((x, y) => x - y);
    strip = {
      stations: stZ.length,
      bent: stationChoice.bent,
      snapped: stationChoice.snapped,
      columns: nCols,
      strips: sd.strips,
      perStrip: per.length
        ? [per[0], per[Math.floor(per.length / 2)], per[per.length - 1]]
        : [0, 0, 0],
      turned: sd.turned,
      kept: sd.kept,
      fans,
      mitres,
      knuckles: kn,
      knuckleStrips: knS,
      knuckleTol: KNUCKLE,
      knuckleAt: knAt,
      largest: panelsA[panelsA.length - 1] ?? { area: 0, at: [0, 0] },
      smallest: panelsA[0] ?? { area: 0, at: [0, 0] },
      thin,
      err: stationChoice.err,
      ...(net
        ? {
            net: {
              merged: net.merged,
              turned: net.turned,
              ribs: net.ribs,
              least: net.least,
              limit: opts.least ?? 10,
              left: net.left,
              follows: ribFollows,
            },
          }
        : {}),
    };
  }
  // the result in the shape the lift takes
  const used = new Map<number, number>();
  const outPts: V2[] = [];
  const idOf = (i: number) => {
    let k = used.get(i);
    if (k === undefined) {
      k = outPts.push(pts[i].p) - 1;
      used.set(i, k);
    }
    return k;
  };
  // the loops first (so every loop point exists)
  for (const l of loopIds) for (const i of l) if (!removed.has(i)) idOf(i);
  const tris: [number, number, number][] = res.tris.map(
    ([a, b, c]) => [idOf(a), idOf(b), idOf(c)] as [number, number, number],
  );
  const triUse = new Set<string>();
  for (const [a, b, c] of tris)
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      triUse.add(`${u},${v}`);
  const bound: PlanMesh2["bound"] = [];
  for (const l of loopIds) {
    const k = l.filter((i) => !removed.has(i));
    for (let i = 0; i < k.length; i++) {
      const u = idOf(k[i]);
      const v = idOf(k[(i + 1) % k.length]);
      // the boundary edge's direction as the triangles run it
      const seg = segOfId.get(k[i])!;
      if (triUse.has(`${u},${v}`)) bound.push({ u, v, seg });
      else if (triUse.has(`${v},${u}`)) bound.push({ u: v, v: u, seg });
    }
  }
  const hard: [number, number][] = [];
  const hardChains: { src: number; pts: V2[] }[] = [];
  for (const c of chosen) {
    if (!c.hard) continue;
    const k = c.ids.filter((i) => !removed.has(i));
    for (let i = 0; i + 1 < k.length; i++)
      hard.push([idOf(k[i]), idOf(k[i + 1])]);
    if (k.length > 1)
      hardChains.push({ src: c.src, pts: k.map((i) => pts[i].p) });
  }
  // per point: on lines of one skin only (1 top, -1 bottom), 0 on a line of both or none
  const only = new Int8Array(outPts.length);
  {
    const both = new Uint8Array(outPts.length);
    for (const c of chosen) {
      const k = c.ids.filter((i) => !removed.has(i)).map(idOf);
      const sd = c.side ?? 0;
      // rows and lines of both skins hold their points on both; station lines and columns are neutral
      const neutral = !c.hard && !c.row && !sd;
      for (const i of k) {
        if (neutral) continue;
        if (!sd) both[i] = 1;
        else if (only[i] && only[i] !== sd) both[i] = 1;
        else only[i] = sd;
      }
    }
    for (let i = 0; i < only.length; i++) if (both[i]) only[i] = 0;
  }
  let smallest2 = 180;
  for (const [a, b, c] of tris)
    smallest2 = Math.min(smallest2, minAngle2(outPts[a], outPts[b], outPts[c]));
  const dev = { err: 0, at: [0, 0] as V2 };
  for (const t of res.tris) {
    const g = gapOf(t);
    if (g.err > dev.err) ((dev.err = g.err), (dev.at = g.at));
  }
  let least3d = 180;
  let leastAt: V2 = [0, 0];
  let under10 = 0;
  let under15 = 0;
  for (const t of res.tris) {
    const a = angles(t[0], t[1], t[2]);
    if (a < least3d) {
      least3d = a;
      leastAt = [
        (pts[t[0]].p[0] + pts[t[1]].p[0] + pts[t[2]].p[0]) / 3,
        (pts[t[0]].p[1] + pts[t[1]].p[1] + pts[t[2]].p[1]) / 3,
      ];
    }
    if (a < 10) under10++;
    if (a < 15) under15++;
  }
  return {
    pts: outPts,
    tris,
    bound,
    hard,
    hardChains,
    layout,
    only,
    smallest2,
    rounds: 0,
    dev,
    stats: {
      points: outPts.length,
      rows: chosen.filter((c) => c.row).length,
      lines: chosen.filter((c) => !c.row).length,
      columns: cols.length,
      lengthRows: lrows.length,
      removed: removed.size,
      added,
      flips,
      least3d,
      under10,
      under15,
      leastAt,
      snapped,
      crossings: snappedCrossings,
      snap: Math.min(size * 0.3, 0.05),
      ...(strip ? { strip } : {}),
    },
  };
}
