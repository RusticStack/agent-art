// Layouts of a pattern: where the copies of one feature sit on a face, in that face's frame
// (u along its across, v along its up, metres from the face centre) and how each copy is
// turned. Pure 2D: the face is reached only through the `LayoutFace` the caller gives (a test
// "is this point on the face", the face's edges as 2D polylines, and the pattern's centre).
//
// Layouts (`type`):
//   row     along a named edge (inset from it, margin at both ends) or from one point to another
//   across  copies spanning the face from side to side, repeated along a direction, raked
//   grid    rows x columns, pitch each way, optional stagger and skip list, optional angle
//   circle  count on a radius from a start angle (optional sweep), turned to face out
//   path    along a polyline or an arc on the face
//   points  copies at listed positions
// Count, pitch or both: count alone spreads the copies evenly over the room; pitch alone fits as
// many as the room takes, centred; both makes that row, centred.

import type { V2 } from "../kernel/exact/section.ts";

export type Layout =
  | {
      type: "row";
      edge?: string;
      from?: V2;
      to?: V2;
      count?: number;
      pitch?: number;
      /** Near side of each copy this far in from the edge (row along an edge). */
      inset?: number;
      /** Kept free at both ends, metres. */
      margin?: number;
      /** "path" (default): each copy turned to the path; "fixed": kept parallel. */
      orient?: "path" | "fixed";
    }
  | {
      type: "across";
      /** The copies repeat along this edge's direction (default the face's longer side). */
      edge?: string;
      /** Or along a direction word of the face: "across" or "up". */
      along?: "across" | "up";
      count?: number;
      pitch?: number;
      margin?: number;
      /** Rake: each copy turned this many degrees from square to the row. */
      angle?: number;
      /** Kept free at the two sides the copies run to, metres (default 0: side to side). */
      inset?: number;
    }
  | {
      type: "grid";
      rows: number;
      cols: number;
      /** Pitch along u (between columns) and v (between rows), or one number for both. */
      pitch: number | [number, number];
      /** true: every second row shifted half a pitch; or a shift in metres. */
      stagger?: boolean | number;
      /** [row, col] pairs left out (counted from 0, row 0 at the bottom, col 0 at the left). */
      skip?: [number, number][];
      /** The grid turned on the face, degrees. */
      angle?: number;
    }
  | {
      type: "circle";
      count: number;
      radius: number;
      /** Degrees from the face's across direction, anticlockwise seen from outside. */
      start?: number;
      /** Degrees covered (default 360: evenly round; less: first and last at the ends). */
      sweep?: number;
      /** true (default): each copy turned to face out from the centre. */
      radial?: boolean;
    }
  | {
      type: "path";
      /** A polyline from the pattern centre, metres, or an arc. */
      points?: V2[];
      closed?: boolean;
      arc?: { radius: number; from: number; to: number };
      count?: number;
      pitch?: number;
      margin?: number;
      orient?: "path" | "fixed";
    }
  | { type: "points"; points: (V2 | [number, number, number])[] };

export const LAYOUT_TYPES = [
  "row",
  "across",
  "grid",
  "circle",
  "path",
  "points",
] as const;

/** One copy: position on the face, turn in degrees, index (stable name) and, for across, its length. */
export interface Copy {
  i: number;
  at: V2;
  turn: number;
  /** across: the copy's length from side to side (replaces the outline's long size). */
  span?: number;
  /** Row and column for a grid. */
  rc?: [number, number];
}

export interface LayoutFace {
  /** The point (u, v) lies on the face. */
  on(q: V2): boolean;
  /** The edge as an ordered 2D polyline; throws with the nearest names when unknown. */
  edge(name: string): V2[];
  /** The pattern's centre (from its placement relations; default the face centre). */
  centre: V2;
  /** Face extent in u and v from the face centre. */
  extent: { u: [number, number]; v: [number, number] };
  /** Lines for the reply, when the layout changed what was asked (filled by the layout). */
  notes?: string[];
}

/** The copy's own size along its u (along the row) and v (across it), after its turn. */
export interface CopySize {
  u: number;
  v: number;
}

export class LayoutError extends Error {
  readonly retry: string;
  constructor(message: string, retry: string) {
    super(message);
    this.retry = retry;
  }
}

const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
const len = (a: V2, b: V2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const r3 = (v: number) => v.toFixed(3);

/** A polyline with stations by arc length. */
class Path {
  readonly pts: V2[];
  readonly acc: number[];
  readonly length: number;
  constructor(pts: V2[]) {
    this.pts = pts;
    this.acc = [0];
    for (let i = 1; i < pts.length; i++)
      this.acc.push(this.acc[i - 1]! + len(pts[i - 1]!, pts[i]!));
    this.length = this.acc[this.acc.length - 1]!;
  }
  at(s: number): { p: V2; t: V2 } {
    const L = Math.max(0, Math.min(this.length, s));
    let k = 1;
    while (k < this.pts.length - 1 && this.acc[k]! < L) k++;
    const a = this.pts[k - 1]!;
    const b = this.pts[k]!;
    const seg = this.acc[k]! - this.acc[k - 1]! || 1;
    const f = (L - this.acc[k - 1]!) / seg;
    const t: V2 = [(b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
    return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t };
  }
}

/**
 * Stations along a run of length `L` (after margins): count alone spreads evenly, pitch alone
 * fits as many copies of length `a` as the run takes (centred), both make that row centred.
 */
export function stations(
  L: number,
  a: number,
  count: number | undefined,
  pitch: number | undefined,
  what: string,
): { s: number[]; pitch: number } {
  if (count !== undefined && !(Number.isInteger(count) && count >= 1))
    throw new LayoutError(
      `${what}: count ${count} is not a whole number of at least 1.`,
      "give count: 6",
    );
  if (pitch !== undefined && !(pitch > 0))
    throw new LayoutError(
      `${what}: pitch ${pitch} must be above 0 metres.`,
      "give pitch: 0.01",
    );
  if (count === undefined && pitch === undefined)
    throw new LayoutError(
      `${what}: needs count, pitch or both.`,
      "give count: 6, or pitch: 0.01",
    );
  let n: number;
  let p: number;
  if (pitch === undefined) {
    n = count!;
    p = L / n;
  } else {
    p = pitch;
    n = count ?? Math.max(1, Math.floor((L - a) / p + 1e-9) + 1);
  }
  const span = (n - 1) * p;
  const s0 = (L - span) / 2;
  return { s: Array.from({ length: n }, (_, i) => s0 + i * p), pitch: p };
}

/** Where the copies of a layout sit. `size` is one copy's size (u along the row, v across it). */
export function layoutCopies(
  lay: Layout,
  face: LayoutFace,
  size: CopySize,
): Copy[] {
  if (!lay || !LAYOUT_TYPES.includes(lay.type as never))
    throw new LayoutError(
      `layout type ${JSON.stringify(lay?.type)} is unknown.`,
      `give layout.type one of ${LAYOUT_TYPES.join(", ")}`,
    );
  const c = face.centre;
  switch (lay.type) {
    case "row": {
      let pts: V2[];
      let inward: V2 | null = null;
      if (lay.edge) {
        pts = face.edge(lay.edge);
        // inward: from the edge's middle towards the face centre
        const mid = new Path(pts).at(new Path(pts).length / 2);
        const nrm: V2 = [-mid.t[1], mid.t[0]];
        const toC: V2 = [-mid.p[0], -mid.p[1]];
        inward =
          nrm[0] * toC[0] + nrm[1] * toC[1] >= 0 ? nrm : [-nrm[0], -nrm[1]];
      } else if (lay.from && lay.to) pts = [lay.from, lay.to];
      else
        throw new LayoutError(
          "row: needs edge, or from and to.",
          'give edge: "<face>|<face>" (an edge of the host face), or from: [u, v] and to: [u, v] (metres from the face centre)',
        );
      const path = new Path(pts);
      const m = lay.margin ?? 0;
      const L = path.length - 2 * m;
      if (!(L > 0))
        throw new LayoutError(
          `row: margin ${r3(m)} m at both ends leaves nothing of the ${r3(path.length)} m path.`,
          `give margin at most ${r3(path.length * 0.4)}`,
        );
      const fixed = lay.orient === "fixed";
      const st = stations(L, size.u, lay.count, lay.pitch, "row");
      const inset = lay.inset ?? 0;
      return st.s.map((s, i) => {
        const { p, t } = path.at(m + s);
        // inward side kept on the same side of the path everywhere
        let off: V2 = [0, 0];
        if (inward) {
          let nrm: V2 = [-t[1], t[0]];
          if (nrm[0] * inward[0] + nrm[1] * inward[1] < 0)
            nrm = [-nrm[0], -nrm[1]];
          const k = inset + size.v / 2;
          off = [nrm[0] * k, nrm[1] * k];
        }
        return {
          i,
          at: [p[0] + off[0], p[1] + off[1]] as V2,
          turn: fixed ? 0 : deg(Math.atan2(t[1], t[0])),
        };
      });
    }
    case "across": {
      let d: V2;
      if (lay.edge) {
        const e = face.edge(lay.edge);
        const a = e[0]!;
        const b = e[e.length - 1]!;
        const l = len(a, b) || 1;
        d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      } else if (lay.along === "up") d = [0, 1];
      else if (lay.along === "across") d = [1, 0];
      else {
        const wu = face.extent.u[1] - face.extent.u[0];
        const wv = face.extent.v[1] - face.extent.v[0];
        d = wu >= wv ? [1, 0] : [0, 1];
      }
      // the row runs through the centre along d; its length is where that line is on the face
      const reach = (o: V2, dir: V2) => {
        let lo = 0;
        let hi = 1e-4;
        const big =
          Math.hypot(
            face.extent.u[1] - face.extent.u[0],
            face.extent.v[1] - face.extent.v[0],
          ) * 2;
        while (hi < big && face.on([o[0] + dir[0] * hi, o[1] + dir[1] * hi]))
          ((lo = hi), (hi *= 1.6));
        for (let k = 0; k < 30; k++) {
          const mid = (lo + hi) / 2;
          if (face.on([o[0] + dir[0] * mid, o[1] + dir[1] * mid])) lo = mid;
          else hi = mid;
        }
        return lo;
      };
      let c: V2 = face.centre;
      if (!face.on(c)) {
        // the centre lies in a cut-out: the row goes on the longest free run along d
        const n: V2 = [-d[1], d[0]];
        const eu = face.extent.u;
        const ev = face.extent.v;
        const span = Math.hypot(eu[1] - eu[0], ev[1] - ev[0]);
        let best: { c: V2; len: number } | null = null;
        for (let i = -40; i <= 40; i++) {
          const off = (span / 2) * (i / 40);
          let run: number[] = [];
          for (let k = -200; k <= 200; k++) {
            const t = (span / 2) * (k / 200);
            const q: V2 = [
              c[0] + n[0] * off + d[0] * t,
              c[1] + n[1] * off + d[1] * t,
            ];
            if (face.on(q)) run.push(t);
            if (!face.on(q) || k === 200) {
              if (run.length > 1) {
                const len = run[run.length - 1]! - run[0]!;
                const mid = (run[0]! + run[run.length - 1]!) / 2;
                if (!best || len > best.len + 1e-9)
                  best = {
                    len,
                    c: [
                      c[0] + n[0] * off + d[0] * mid,
                      c[1] + n[1] * off + d[1] * mid,
                    ],
                  };
              }
              run = [];
            }
          }
        }
        if (!best)
          throw new LayoutError(
            "across: the pattern centre is not on the face, and no free run was found on it.",
            "give at: a point on the face (offset_from), or another face",
          );
        face.notes?.push(
          `across: the centre (${r3(c[0])}, ${r3(c[1])}) m lies off the face (in a cut-out); the row is on the largest free run, centred at (${r3(best.c[0])}, ${r3(best.c[1])}) m, ${r3(best.len)} m long. Give at to place it elsewhere.`,
        );
        c = best.c;
      }
      const back = reach(c, [-d[0], -d[1]]);
      const fwd = reach(c, d);
      const m = lay.margin ?? 0;
      const L = back + fwd - 2 * m;
      if (!(L > 0))
        throw new LayoutError(
          `across: margin ${r3(m)} m leaves nothing of the ${r3(back + fwd)} m run.`,
          `give margin at most ${r3((back + fwd) * 0.4)}`,
        );
      const rake = lay.angle ?? 0;
      if (!(Math.abs(rake) < 80))
        throw new LayoutError(
          `across: angle ${rake} deg must lie within -80 to 80.`,
          "give angle: 20",
        );
      // footprint along the row of a raked copy of width size.u
      const st = stations(
        L,
        size.u / Math.cos(rad(rake)),
        lay.count,
        lay.pitch,
        "across",
      );
      // copy direction: square to d, turned by the rake
      const sq = Math.atan2(d[1], d[0]) + Math.PI / 2 + rad(rake);
      const r: V2 = [Math.cos(sq), Math.sin(sq)];
      const inset = lay.inset ?? 0;
      return st.s.map((s, i) => {
        const k = -back + m + s;
        const p: V2 = [c[0] + d[0] * k, c[1] + d[1] * k];
        if (!face.on(p))
          throw new LayoutError(
            `across: copy ${i} at (${r3(p[0])}, ${r3(p[1])}) m is off the face.`,
            "use a convex face, or a row",
          );
        const a = reach(p, [-r[0], -r[1]]) - inset;
        const b = reach(p, r) - inset;
        const mid = (b - a) / 2;
        return {
          i,
          at: [p[0] + r[0] * mid, p[1] + r[1] * mid] as V2,
          // the copy's u runs along the row: its long side (v) along r
          turn: deg(sq) - 90,
          span: Math.max(0, a + b),
        };
      });
    }
    case "grid": {
      const { rows, cols } = lay;
      if (!(
        Number.isInteger(rows) &&
        rows >= 1 &&
        Number.isInteger(cols) &&
        cols >= 1
      ))
        throw new LayoutError(
          `grid: rows ${rows} and cols ${cols} must be whole numbers of at least 1.`,
          "give rows: 3, cols: 4",
        );
      const [pu, pv] =
        typeof lay.pitch === "number"
          ? [lay.pitch, lay.pitch]
          : (lay.pitch ?? []);
      if (!(pu! > 0 && pv! > 0))
        throw new LayoutError(
          "grid: pitch must be above 0.",
          "give pitch: 0.01 or pitch: [0.012, 0.01]",
        );
      const sh =
        lay.stagger === true
          ? pu! / 2
          : typeof lay.stagger === "number"
            ? lay.stagger
            : 0;
      const skip = new Set((lay.skip ?? []).map(([r, k]) => `${r},${k}`));
      const a = rad(lay.angle ?? 0);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const out: Copy[] = [];
      for (let r = 0; r < rows; r++)
        for (let k = 0; k < cols; k++) {
          const i = r * cols + k;
          if (skip.has(`${r},${k}`)) continue;
          const x =
            (k - (cols - 1) / 2) * pu! +
            (r % 2 ? sh : 0) -
            (rows > 1 ? sh / 2 : 0);
          const y = (r - (rows - 1) / 2) * pv!;
          out.push({
            i,
            at: [c[0] + x * ca - y * sa, c[1] + x * sa + y * ca],
            turn: lay.angle ?? 0,
            rc: [r, k],
          });
        }
      return out;
    }
    case "circle": {
      const n = lay.count;
      if (!(Number.isInteger(n) && n >= 1))
        throw new LayoutError(
          `circle: count ${n} must be a whole number of at least 1.`,
          "give count: 6",
        );
      if (!(lay.radius > 0))
        throw new LayoutError(
          "circle: radius must be above 0.",
          "give radius: 0.01",
        );
      const sweep = lay.sweep ?? 360;
      const full = Math.abs(sweep) >= 360 - 1e-9;
      const step = n === 1 ? 0 : full ? sweep / n : sweep / (n - 1);
      const radial = lay.radial ?? true;
      return Array.from({ length: n }, (_, i) => {
        const t = (lay.start ?? 0) + i * step;
        return {
          i,
          at: [
            c[0] + lay.radius * Math.cos(rad(t)),
            c[1] + lay.radius * Math.sin(rad(t)),
          ] as V2,
          turn: radial ? t : 0,
        };
      });
    }
    case "path": {
      let pts: V2[];
      if (lay.arc) {
        const { radius, from, to } = lay.arc;
        if (!(radius > 0))
          throw new LayoutError(
            "path: arc radius must be above 0.",
            "give arc: {radius: 0.02, from: 0, to: 180}",
          );
        const k = Math.max(8, Math.ceil(Math.abs(to - from) / 3));
        pts = Array.from({ length: k + 1 }, (_, j) => {
          const t = rad(from + ((to - from) * j) / k);
          return [
            c[0] + radius * Math.cos(t),
            c[1] + radius * Math.sin(t),
          ] as V2;
        });
      } else if (lay.points && lay.points.length >= 2) {
        pts = lay.points.map((p) => [c[0] + p[0], c[1] + p[1]] as V2);
        if (lay.closed) pts.push(pts[0]!);
      } else
        throw new LayoutError(
          "path: needs points (two or more) or an arc.",
          "give points: [[-0.02, 0], [0, 0.01], [0.02, 0]] or arc: {radius: 0.02, from: 0, to: 180}",
        );
      const path = new Path(pts);
      const m = lay.margin ?? 0;
      const L = path.length - 2 * m;
      if (!(L > 0))
        throw new LayoutError(
          `path: margin ${r3(m)} m leaves nothing of the ${r3(path.length)} m path.`,
          `give margin at most ${r3(path.length * 0.4)}`,
        );
      const st = stations(L, size.u, lay.count, lay.pitch, "path");
      return st.s.map((s, i) => {
        const { p, t } = path.at(m + s);
        return {
          i,
          at: p,
          turn: lay.orient === "fixed" ? 0 : deg(Math.atan2(t[1], t[0])),
        };
      });
    }
    case "points": {
      if (!Array.isArray(lay.points) || !lay.points.length)
        throw new LayoutError(
          "points: no points.",
          "give points: [[0, 0], [0.02, 0, 45]] (u, v, turn)",
        );
      return lay.points.map((p, i) => ({
        i,
        at: [c[0] + p[0], c[1] + p[1]] as V2,
        turn: p[2] ?? 0,
      }));
    }
  }
}

/** Outline points of a copy at its place, for fit and overlap tests. */
export function placePoints(pts: V2[], at: V2, turn: number): V2[] {
  const co = Math.cos(rad(turn));
  const si = Math.sin(rad(turn));
  return pts.map(
    ([x, y]) => [at[0] + x * co - y * si, at[1] + x * si + y * co] as V2,
  );
}
