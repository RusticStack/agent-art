// Traced loops made safe for the kernel: tiny segments merged into their neighbours, joints
// that are almost tangent made tangent, and an exact offset of lines and arcs (lines move,
// arcs keep their centre and change radius, corners that open are rounded, segments that
// vanish are dropped). A loop that cannot be made valid is refused with the place and the
// reason; nothing is changed silently beyond the stated tolerance.

import { KernelError } from "./errors.ts";
import { resolveSection } from "./section.ts";
import type { LoopSpec, Prim, SegSpec, V2 } from "./section.ts";

type Line = { kind: "line"; a: V2; b: V2; name: string };
type Arc = {
  kind: "arc";
  a: V2;
  b: V2;
  c: V2;
  r: number;
  /** Anticlockwise round its centre. */
  ccw: boolean;
  name: string;
};
type Seg = Line | Arc;

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const unit = (a: V2): V2 => mul(a, 1 / (len(a) || 1));
const dist = (a: V2, b: V2) => len(sub(a, b));
const cross2 = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const dot2 = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
const P = (p: V2): V2 => [r7(p[0]), r7(p[1])];
const mm = (v: number) => `${(v * 1000).toFixed(2)} mm`;
const at = (p: V2) => `(${p[0].toFixed(4)}, ${p[1].toFixed(4)}) m`;

const FRONT = {
  origin: [0, 0, 0] as [number, number, number],
  xDir: [1, 0, 0] as [number, number, number],
  normal: [0, 0, 1] as [number, number, number],
};

const TAU = 2 * Math.PI;
const norm = (x: number) => ((x % TAU) + TAU) % TAU;
/** Signed sweep of an arc from a to b (positive anticlockwise). */
function sweepOf(s: Arc): number {
  const a0 = Math.atan2(s.a[1] - s.c[1], s.a[0] - s.c[0]);
  const a1 = Math.atan2(s.b[1] - s.c[1], s.b[0] - s.c[0]);
  return s.ccw ? norm(a1 - a0) || TAU : -(norm(a0 - a1) || TAU);
}
function midOf(s: Arc): V2 {
  const a0 = Math.atan2(s.a[1] - s.c[1], s.a[0] - s.c[0]);
  const t = a0 + sweepOf(s) / 2;
  return [s.c[0] + s.r * Math.cos(t), s.c[1] + s.r * Math.sin(t)];
}
/** Unit tangent at the start (k = 0) or end (k = 1) of a segment, in its running direction. */
function tangent(s: Seg, k: 0 | 1): V2 {
  if (s.kind === "line") return unit(sub(s.b, s.a));
  const p = k ? s.b : s.a;
  const r = unit(sub(p, s.c));
  return s.ccw ? [-r[1], r[0]] : [r[1], -r[0]];
}
function segLen(s: Seg): number {
  return s.kind === "line" ? dist(s.a, s.b) : Math.abs(sweepOf(s)) * s.r;
}

export function fromPrims(ps: Prim[]): Seg[] {
  return ps.map((p) =>
    p.kind === "line"
      ? { kind: "line", a: p.a, b: p.b, name: p.name }
      : p.kind === "arc"
        ? {
            kind: "arc",
            a: p.a,
            b: p.b,
            c: p.c,
            r: p.r,
            // the turn from its three points (a mirrored primitive may keep a stale flag)
            ccw: cross2(sub(p.m, p.a), sub(p.b, p.m)) > 0,
            name: p.name,
          }
        : (() => {
            throw new KernelError(
              "section.zero",
              "A circle has no joints to clean.",
              "",
              "",
            );
          })(),
  );
}

function toLoopSpec(segs: Seg[]): LoopSpec {
  const segments: SegSpec[] = segs.map((s) =>
    s.kind === "line"
      ? { to: P(s.b), name: s.name }
      : { to: P(s.b), through: P(midOf(s)), name: s.name },
  );
  return { start: P(segs[0].a), segments };
}

/** Signed area of the loop (positive anticlockwise), arcs by their chord plus segment area. */
function area(segs: Seg[]): number {
  let A = 0;
  for (const s of segs) {
    A += cross2(s.a, s.b) / 2;
    if (s.kind === "arc") {
      const th = sweepOf(s);
      A += (s.r * s.r * (th - Math.sin(th))) / 2;
    }
  }
  return A;
}

/** Points along the loop (arcs in chords of at most 10 degrees), for crossing checks. */
function polyline(segs: Seg[]): { p: V2; seg: number }[] {
  const out: { p: V2; seg: number }[] = [];
  segs.forEach((s, i) => {
    out.push({ p: s.a, seg: i });
    if (s.kind === "arc") {
      const sw = sweepOf(s);
      const n = Math.max(2, Math.ceil(Math.abs(sw) / (Math.PI / 18)));
      const a0 = Math.atan2(s.a[1] - s.c[1], s.a[0] - s.c[0]);
      for (let k = 1; k < n; k++) {
        const t = a0 + (sw * k) / n;
        out.push({
          p: [s.c[0] + s.r * Math.cos(t), s.c[1] + s.r * Math.sin(t)],
          seg: i,
        });
      }
    }
  });
  return out;
}

/** First crossing of two non-neighbouring pieces of the loop, or null. */
export function selfCrossing(segs: Seg[]): V2 | null {
  const pts = polyline(segs);
  const n = pts.length;
  const hit = (p: V2, p2: V2, q: V2, q2: V2): V2 | null => {
    const r = sub(p2, p);
    const s = sub(q2, q);
    const d = cross2(r, s);
    if (Math.abs(d) < 1e-18) return null;
    const t = cross2(sub(q, p), s) / d;
    const u = cross2(sub(q, p), r) / d;
    if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9)
      return add(p, mul(r, t));
    return null;
  };
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const x = hit(pts[i].p, pts[(i + 1) % n].p, pts[j].p, pts[(j + 1) % n].p);
      if (x) return x;
    }
  return null;
}

/**
 * Cleans a loop: segments shorter than `tol` are merged into their neighbours (the joint moves
 * to the short segment's middle), arc ends are moved onto the joint, and joints within
 * `tangentDeg` of tangent between a line and an arc are made tangent by moving the line's end
 * onto the arc's tangent (at most `tol`). Returns the loop and one line per change.
 */
export function cleanSegs(
  segsIn: Seg[],
  tol: number,
  tangentDeg = 3,
): { segs: Seg[]; notes: string[] } {
  let segs = segsIn.map((s) => ({ ...s }) as Seg);
  const notes: string[] = [];
  let merged = 0;
  for (let guard = 0; guard < 1000 && segs.length > 3; guard++) {
    const k = segs.findIndex((s) => segLen(s) < tol);
    if (k < 0) break;
    const s = segs[k];
    const m: V2 = mul(add(s.a, s.b), 0.5);
    const prev = segs[(k - 1 + segs.length) % segs.length];
    const next = segs[(k + 1) % segs.length];
    prev.b = m;
    next.a = m;
    segs.splice(k, 1);
    merged++;
  }
  if (merged) notes.push(`${merged} segment(s) under ${mm(tol)} merged`);
  // arcs whose ends moved: keep the centre on the bisector of the new chord at the same sagitta
  segs = segs.map((s) => {
    if (s.kind !== "arc") return s;
    const ra = dist(s.a, s.c);
    const rb = dist(s.b, s.c);
    if (Math.abs(ra - s.r) < 1e-7 && Math.abs(rb - s.r) < 1e-7) return s;
    const ch = dist(s.a, s.b);
    if (ch < 1e-9)
      return { kind: "line", a: s.a, b: s.b, name: s.name } as Line;
    const mid = mul(add(s.a, s.b), 0.5);
    const dir = unit(sub(s.c, mid));
    const h2 = Math.max(0, s.r * s.r - (ch / 2) * (ch / 2));
    const side = dot2(dir, sub(s.c, mid)) >= 0 ? 1 : -1;
    const c = add(mid, mul(dir, side * Math.sqrt(h2)));
    const r = dist(c, s.a);
    return { ...s, c, r };
  });
  // near-tangent line-arc joints: make them tangent
  let snapped = 0;
  const lim = Math.sin((tangentDeg * Math.PI) / 180);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const t = segs[(i + 1) % segs.length];
    const x = cross2(tangent(s, 1), tangent(t, 0));
    if (Math.abs(x) < 1e-9 || Math.abs(x) > lim) continue;
    if (dot2(tangent(s, 1), tangent(t, 0)) < 0) continue;
    // line into arc, or arc into line: move the line's far end so its direction is tangent
    const fix = (line: Line, arc: Arc, lineEndsAtArc: boolean) => {
      const joint = lineEndsAtArc ? line.b : line.a;
      const r = unit(sub(joint, arc.c));
      const tdir: V2 = [-r[1], r[0]];
      const far = lineEndsAtArc ? line.a : line.b;
      const L = dist(joint, far);
      const sgn = dot2(sub(far, joint), tdir) >= 0 ? 1 : -1;
      const nf = add(joint, mul(tdir, sgn * L));
      if (dist(nf, far) > tol) return false;
      if (lineEndsAtArc) line.a = nf;
      else line.b = nf;
      return true;
    };
    let ok = false;
    if (s.kind === "line" && t.kind === "arc") {
      ok = fix(s, t, true);
      if (ok) segs[(i - 1 + segs.length) % segs.length].b = s.a;
    } else if (s.kind === "arc" && t.kind === "line") {
      ok = fix(t, s, false);
      if (ok) segs[(i + 2) % segs.length].a = t.b;
    }
    if (ok) snapped++;
  }
  if (snapped) notes.push(`${snapped} near-tangent joint(s) made tangent`);
  return { segs, notes };
}

// ---------- offset ----------

/** Intersections of two offset segments' carriers (line or circle), nearest to `near` first. */
function meet(s: Seg, t: Seg, near: V2): V2[] {
  const out: V2[] = [];
  if (s.kind === "line" && t.kind === "line") {
    const r = sub(s.b, s.a);
    const q = sub(t.b, t.a);
    const d = cross2(r, q);
    if (Math.abs(d) > 1e-15)
      out.push(add(s.a, mul(r, cross2(sub(t.a, s.a), q) / d)));
  } else if (s.kind === "line" || t.kind === "line") {
    const L = (s.kind === "line" ? s : t) as Line;
    const C = (s.kind === "line" ? t : s) as Arc;
    const d = unit(sub(L.b, L.a));
    const f = sub(L.a, C.c);
    const b = dot2(f, d);
    const c = dot2(f, f) - C.r * C.r;
    const disc = b * b - c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      out.push(add(L.a, mul(d, -b - sq)), add(L.a, mul(d, -b + sq)));
    }
  } else {
    const A = s as Arc;
    const B = t as Arc;
    const d = dist(A.c, B.c);
    if (d > 1e-12 && d <= A.r + B.r && d >= Math.abs(A.r - B.r)) {
      const a = (A.r * A.r - B.r * B.r + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(0, A.r * A.r - a * a));
      const e = unit(sub(B.c, A.c));
      const m = add(A.c, mul(e, a));
      out.push(add(m, [-e[1] * h, e[0] * h]), add(m, [e[1] * h, -e[0] * h]));
    }
  }
  return out.sort((x, y) => dist(x, near) - dist(y, near));
}

/** True when a trimmed segment still runs the way it did (it did not vanish or reverse). */
function alive(s: Seg, orig: Seg, tol: number): boolean {
  if (segLen(s) < tol) return false;
  if (s.kind === "line") return dot2(sub(s.b, s.a), sub(orig.b, orig.a)) > 0;
  const o = orig as Arc;
  const sw = sweepOf(s as Arc);
  const so = sweepOf(o);
  // a miter may lengthen an arc a little; a trimmed-away arc wraps round to almost a full turn
  return Math.sign(sw) === Math.sign(so) && Math.abs(sw) <= Math.abs(so) + 0.5;
}

/**
 * Offsets a clean loop by `d` metres (positive grows). Lines move, arcs change radius about the
 * same centre, opening corners get a round of radius |d|, closing corners are trimmed, and a
 * segment that vanishes is dropped. Throws a KernelError with the place when the result would
 * cross itself or vanish.
 */
export function offsetSegs(
  segsIn: Seg[],
  d: number,
  tol: number,
  join: "round" | "miter" = "round",
): Seg[] {
  if (!d) return segsIn;
  const ccwLoop = area(segsIn) > 0;
  // outward is to the right of the running direction on an anticlockwise loop
  const s0 = ccwLoop ? d : -d;
  let base = segsIn.slice();
  for (let round = 0; round < 64; round++) {
    const off: (Seg | null)[] = base.map((s) => {
      if (s.kind === "line") {
        const t = unit(sub(s.b, s.a));
        const n: V2 = [t[1], -t[0]];
        return { ...s, a: add(s.a, mul(n, s0)), b: add(s.b, mul(n, s0)) };
      }
      // anticlockwise arc: centre on the left, so right (outward) is away from the centre
      const r = s.r + (s.ccw ? s0 : -s0);
      if (r < tol) return null;
      const k = r / s.r;
      return {
        ...s,
        r,
        a: add(s.c, mul(sub(s.a, s.c), k)),
        b: add(s.c, mul(sub(s.b, s.c), k)),
      };
    });
    const dead = off.findIndex((s) => s === null);
    if (dead >= 0) {
      if (base.length <= 3)
        throw new KernelError(
          "section.zero",
          `Offset ${mm(d)} leaves nothing of the outline.`,
          `round of radius ${mm((base[dead] as Arc).r)} at ${at((base[dead] as Arc).c)}`,
          `use an offset under ${mm((base[dead] as Arc).r)}`,
        );
      // the arc shrinks to nothing: its neighbours meet where it was
      base = dropSeg(base, dead);
      continue;
    }
    const segs = off as Seg[];
    const out: Seg[] = [];
    const n = segs.length;
    let vanished = -1;
    const starts: V2[] = segs.map((s) => s.a);
    const ends: V2[] = segs.map((s) => s.b);
    const joins: (Arc | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const s = segs[i];
      const t = segs[(i + 1) % n];
      const joint = base[i].b;
      if (dist(s.b, t.a) < 1e-9) continue;
      const turn = cross2(tangent(base[i], 1), tangent(base[(i + 1) % n], 0));
      const opens = s0 * turn > 0;
      if (dist(s.b, t.a) < Math.max(1e-6, Math.abs(s0) * 0.02)) {
        // a joint that was (almost) tangent: the ends meet in the middle
        const m = mul(add(s.b, t.a), 0.5);
        ends[i] = m;
        starts[(i + 1) % n] = m;
        continue;
      }
      if (opens && join === "miter") {
        const x = meet(s, t, joint)[0];
        if (x && dist(x, joint) < 4 * Math.abs(s0)) {
          ends[i] = x;
          starts[(i + 1) % n] = x;
          continue;
        }
      }
      if (opens || Math.abs(turn) < 1e-9) {
        // a gap: round it about the original joint
        joins[i] = {
          kind: "arc",
          a: s.b,
          b: t.a,
          c: joint,
          r: Math.abs(s0),
          ccw: turn > 0,
          name: `${s.name}.round`,
        };
        continue;
      }
      const x = meet(s, t, joint)[0];
      if (!x) {
        vanished = i;
        break;
      }
      ends[i] = x;
      starts[(i + 1) % n] = x;
    }
    if (vanished < 0)
      for (let i = 0; i < n; i++) {
        const s = { ...segs[i], a: starts[i], b: ends[i] } as Seg;
        if (!alive(s, segs[i], tol * 0.01)) {
          vanished = i;
          break;
        }
        out.push(s);
        if (joins[i]) out.push(joins[i]!);
      }
    if (vanished >= 0) {
      if (base.length <= 3)
        throw new KernelError(
          "section.zero",
          `Offset ${mm(d)} leaves nothing of the outline.`,
          `near ${at(base[vanished].a)}`,
          "use a smaller offset",
        );
      base = dropSeg(base, vanished);
      continue;
    }
    const x = selfCrossing(out);
    if (x)
      throw new KernelError(
        "section.crossing",
        `Offset ${mm(d)} makes the outline cross itself.`,
        `at ${at(x)} in the outline's plane`,
        `use a smaller offset (the outline is narrow there), or trace that part as its own outline`,
      );
    return out;
  }
  throw new KernelError(
    "section.zero",
    `Offset ${mm(d)} did not settle.`,
    "",
    "use a smaller offset",
  );
}

/** Removes segment k; its neighbours are joined at its middle. */
function dropSeg(segs: Seg[], k: number): Seg[] {
  const n = segs.length;
  const s = segs[k];
  const m: V2 = s.kind === "arc" ? midOf(s) : mul(add(s.a, s.b), 0.5);
  const out = segs.map((x) => ({ ...x }) as Seg);
  out[(k - 1 + n) % n].b = m;
  out[(k + 1) % n].a = m;
  out.splice(k, 1);
  return cleanSegs(out, 0).segs;
}

/** Options of a traced or drawn loop given to a form or a feature. */
export interface CleanOptions {
  /** Segments shorter than this are merged (metres, default 0.0002). */
  tol?: number;
  /** Grow (positive) or shrink (negative), metres. */
  offset?: number;
}

/**
 * A loop the kernel builds without failing: cleaned, offset by our own exact offset, checked
 * for crossings. Circles pass through (offset changes their radius). Returns the loop spec and
 * one note per change.
 */
export function robustLoop(
  loop: LoopSpec,
  opts: CleanOptions = {},
): { loop: LoopSpec; notes: string[] } {
  const tol = opts.tol ?? 0.0002;
  const { offset, ...rest } = loop;
  const d = (opts.offset ?? 0) + (offset ?? 0);
  const prims = resolveSection({ ...rest, frame: FRONT }).loops[0]!;
  if (prims.length === 1 && prims[0].kind === "circle")
    throw new KernelError(
      "section.zero",
      "A circle is not a loop to clean.",
      "",
      "give the circle by its diameter",
    );
  const c = cleanSegs(fromPrims(prims), tol);
  if (c.segs.length < 2)
    throw new KernelError(
      "section.zero",
      `The outline has no segment longer than ${mm(tol)}.`,
      "",
      "trace it larger or give a smaller tolerance",
    );
  const x0 = selfCrossing(c.segs);
  if (x0)
    throw new KernelError(
      "section.crossing",
      "The outline crosses itself.",
      `at ${at(x0)} in the outline's plane`,
      "adjust the traced sides that meet there",
    );
  // arcs again from their three points, so centre, radius and turn agree with the moved ends
  const again = fromPrims(
    resolveSection({ ...toLoopSpec(c.segs), frame: FRONT }).loops[0]!,
  );
  const segs = d ? offsetSegs(again, d, tol) : again;
  const notes = [...c.notes];
  if (d) notes.push(`offset ${mm(d)} (${segs.length} segments)`);
  return { loop: toLoopSpec(segs), notes };
}

function toPrims(segs: Seg[]): Prim[] {
  return segs.map((s) =>
    s.kind === "line"
      ? { kind: "line", a: s.a, b: s.b, name: s.name }
      : {
          kind: "arc",
          a: s.a,
          m: midOf(s),
          b: s.b,
          c: s.c,
          r: s.r,
          ccw: s.ccw,
          name: s.name,
        },
  );
}

/**
 * Resolved primitives offset by `d` (positive grows) with miter joins, one primitive per input
 * primitive when none vanishes (what a ruled draft between the two loops needs). Null when the
 * count changes or the offset fails.
 */
export function offsetPrims(
  prims: Prim[],
  d: number,
  join: "round" | "miter" = "round",
): Prim[] {
  if (prims.length === 1 && prims[0].kind === "circle") {
    const r = prims[0].r + d;
    if (!(r > 1e-6))
      throw new KernelError(
        "section.offset",
        `Offset ${mm(d)} leaves nothing of a circle of radius ${mm(prims[0].r)}.`,
        `circle at ${at(prims[0].c)}`,
        `use an offset above ${mm(-prims[0].r)}`,
      );
    return [{ ...prims[0], r }];
  }
  // sides the offset leaves shorter than a fifth of a millimetre (small rounds at corners
  // that open) are merged, so a later draft does not lose them
  const out = cleanSegs(offsetSegs(fromPrims(prims), d, 2e-4, join), 2e-4, 0);
  return resolveSection({ ...toLoopSpec(out.segs), frame: FRONT }).loops[0]!;
}

export function offsetPrimsMatched(prims: Prim[], d: number): Prim[] | null {
  if (prims.some((p) => p.kind === "circle")) return null;
  try {
    const out = offsetSegs(fromPrims(prims), d, 1e-7, "miter");
    return out.length === prims.length ? toPrims(out) : null;
  } catch {
    return null;
  }
}
