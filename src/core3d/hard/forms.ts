// Hard-surface forms as recipe steps: a body from sections along a length, a bar of a drawn
// section along a path, a stack of housings, a union of many parts and a mirrored pair. Each
// kind returns one named exact part (`Part`) through the document's evaluator pattern.
//
// Kinds (params are plain JSON, metres, the axis convention of `architecture.md`):
// - body  { along, stations: [{ at, name?, section }], smooth? }
// - bar   { section, path: { points, radius?, radii? } | { start, segments }, start?, end? }
// - stack { blocks: [{ name, outline, plane?, at?, depth?, seat?, on?, offset?, height?, draft? }] }
// - union inputs: two or more parts; params unused
// - mirror input 0: a body, bar, stack, union or mirror step; mirrored across X = 0 and joined
// Help text with one worked example per kind: `FORMS_HELP`.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Cad, Frame, Vec3 } from "../backends/cad.ts";
import { BUILD_STORE_VERSION } from "./build-store.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { fmt, fmtP, KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { PathSpec } from "../kernel/exact/part.ts";
import { meshIndex } from "../kernel/exact/inside-mesh.ts";
import type { MeshIndex } from "../kernel/exact/inside-mesh.ts";
import {
  cross3,
  planeFrame,
  resolveSection,
  xDirFor,
} from "../kernel/exact/section.ts";
import { addRefLine } from "./refs.ts";
import type {
  CircleSpec,
  LoopSpec,
  PlaneName,
  Prim,
  SectionSpec,
  V2,
} from "../kernel/exact/section.ts";

// ---------- public types ----------

/** A rectangle centred on `centre` (default the origin); sides named bottom, right, top, left as seen in its plane. */
export interface RectSpec {
  rect: [number, number];
  centre?: V2;
  /** Round or cut all four corners. */
  corner?: { fillet?: number; chamfer?: number };
}

/** A section outline: a drawn loop, a circle or a rectangle, in the 2D coordinates of its plane. */
export type Outline = LoopSpec | CircleSpec | RectSpec;

export interface Station {
  /** Metres along the axis, or along the spine from its first point. */
  at: number;
  /** Letters, digits or `_`; default `s<index>`. Face names use it. */
  name?: string;
  section: Outline;
}

export interface BodySpec {
  /** `x`, `y` or `z` (sections in the left, top or front plane), or a spine of points. */
  along: "x" | "y" | "z" | { spine: Vec3[] };
  stations: Station[];
  /** One smooth surface through all stations instead of straight spans. */
  smooth?: boolean;
}

export type BarEnd = "cap" | { into: string; blend?: number };

export interface BarSpec {
  section: Outline;
  path: { points: Vec3[]; radius?: number; radii?: number[] } | PathSpec;
  start?: BarEnd;
  end?: BarEnd;
}

export interface BlockSpec {
  name: string;
  outline: Outline;
  /** Drawn in a named plane (default `left`), `depth` thick, centred `at` metres along the plane's normal. */
  plane?: PlaneName;
  at?: number;
  depth?: number;
  /** Moved along this face's normal until it rests on it (plane-drawn blocks). */
  seat?: string;
  /** Drawn on this flat face (its frame), standing `height` out of it. */
  on?: string;
  offset?: V2;
  height?: number;
  /** Degrees; narrows a block that stands on a face. */
  draft?: number;
}

export interface StackSpec {
  blocks: BlockSpec[];
}

export interface UnionSpec {
  /** Metres: a part that does not touch the rest is extended over a gap up to this and this far into it. */
  weld?: number;
  /** Stated welds: `part`'s flat sides facing `into` (within `gap`, default max(weld, by)) reach `by` metres into it. */
  into?: { part: string; into: string; by: number; gap?: number }[];
  /**
   * false: join every part in one library call or refuse (no chain of joins to name a part
   * that does not touch, no welds); the build uses it to join parts finished one by one.
   * true: the chain of joins only (one part after another, each checked), as before P2.19.
   */
  chain?: boolean;
  /**
   * Which bodies are joined into one solid. Default: none; every input stays a separate closed
   * body (overlaps allowed, hidden faces counted), apart from the stated welds (`into`), which
   * join the two parts they name. "all": every input joined into one solid (the cost is said).
   * A list of groups (`[["a", "b"], ["c", "d", "e"]]`): each group joined into one body.
   */
  union?: "all" | string[][];
}

/** A refused form: cause, place (names and metres) and what to change. */
export class FormError extends Error {
  readonly code: string;
  readonly place: string;
  readonly retry: string;
  constructor(code: string, cause: string, place: string, retry: string) {
    super(
      [cause, place ? `Where: ${place}.` : "", retry ? `Fix: ${retry}` : ""]
        .filter(Boolean)
        .join(" "),
    );
    this.name = "FormError";
    this.code = code;
    this.place = place;
    this.retry = retry;
    if (retry && /Fix: /.test(cause))
      this.message = [cause, place ? `Where: ${place}.` : ""]
        .filter(Boolean)
        .join(" ");
  }
}

// ---------- small vector helpers ----------

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const EPS = 1e-6;
/** Blocks and bar ends reach this far into the face they stand on, so the join shares volume. */
const OVERLAP = 0.0001;

// ---------- mirror across X = 0 ----------
// A mirrored build runs the same arithmetic in source space and maps every frame, point and
// outline at the kernel call: frame (o, n, x) -> (M o, M n, -M x), outline (u, v) -> (-u, v).
// With that frame rule y' = M y, so a point u x + v y maps to (-u) x' + v y' exactly.

const M = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

interface Space {
  mx: boolean;
  p(v: Vec3): Vec3;
  frame(f: Frame): Frame;
  uv(p: V2): V2;
}

const SPACES: Record<"src" | "mir", Space> = {
  src: { mx: false, p: (v) => v, frame: (f) => f, uv: (p) => p },
  mir: {
    mx: true,
    p: M,
    frame: (f) => ({
      origin: M(f.origin),
      normal: M(f.normal),
      xDir: [f.xDir[0], -f.xDir[1], -f.xDir[2]],
    }),
    uv: (p) => [-p[0], p[1]],
  },
};

// ---------- outlines ----------

function rectLoop(r: RectSpec): LoopSpec {
  const [w, h] = r.rect;
  if (!(w > 0 && h > 0))
    throw new FormError(
      "outline.size",
      `Rectangle ${fmt(w)} x ${fmt(h)} m has no area.`,
      "",
      "give both sizes above 0",
    );
  const [cx, cy] = r.centre ?? [0, 0];
  const loop: LoopSpec = {
    start: [cx - w / 2, cy - h / 2],
    segments: [
      { to: [cx + w / 2, cy - h / 2], name: "bottom" },
      { to: [cx + w / 2, cy + h / 2], name: "right" },
      { to: [cx - w / 2, cy + h / 2], name: "top" },
      { to: [cx - w / 2, cy - h / 2], name: "left" },
    ],
  };
  if (r.corner) {
    const lim = Math.min(w, h) / 2;
    const size = r.corner.fillet ?? r.corner.chamfer ?? 0;
    if (size >= lim)
      throw new FormError(
        "outline.size",
        `Corner ${fmt(size)} m does not fit a ${fmt(w)} x ${fmt(h)} m rectangle.`,
        "",
        `use a corner below ${fmt(lim * 0.98)} m`,
      );
    loop.corners = ["bottom", "right", "top", "left"].map((at) => ({
      at,
      ...r.corner,
    }));
  }
  return loop;
}

/** The outline as a kernel section spec (no plane yet). */
function specOf(o: Outline): LoopSpec | CircleSpec {
  if ("rect" in o) return rectLoop(o);
  return o;
}

/** Resolves an outline into 2D primitives; the outer loop only. */
function prims(o: Outline, label: string): Prim[] {
  try {
    const r = resolveSection({ ...specOf(o), plane: "front" } as SectionSpec);
    if (r.loops.length > 1)
      throw new FormError(
        "outline.hole",
        `${label} has holes.`,
        label,
        "draw the outline without holes; cut openings in a later step",
      );
    return r.loops[0];
  } catch (e) {
    if (e instanceof KernelError)
      throw new FormError(e.code, `${label}: ${e.message}`, "", "");
    throw e;
  }
}

/** Primitives back into a loop spec mapped by `uv` (circles stay circles). */
function loopOf(ps: Prim[], uv: (p: V2) => V2): LoopSpec | CircleSpec {
  if (ps.length === 1 && ps[0].kind === "circle")
    return {
      circle: { center: uv(ps[0].c), radius: ps[0].r },
      name: ps[0].name,
    };
  return {
    start: uv(ps[0].kind === "circle" ? ps[0].c : ps[0].a),
    segments: ps.map((p) =>
      p.kind === "arc"
        ? { to: uv(p.b), through: uv(p.m), name: p.name }
        : { to: uv((p as { b: V2 }).b), name: p.name },
    ),
  };
}

interface Poly {
  pts: V2[];
  /** Label of the edge from pts[i] to pts[i+1]. */
  labels: string[];
}

const ang2 = (c: V2, p: V2) => Math.atan2(p[1] - c[1], p[0] - c[0]);

/** Straight-edged version of a loop: arcs and circles become chords (30 degrees each at most). */
function polygon(ps: Prim[]): Poly {
  const pts: V2[] = [];
  const labels: string[] = [];
  for (const p of ps) {
    if (p.kind === "line") {
      pts.push(p.a);
      labels.push(p.name);
      continue;
    }
    const c = p.c;
    const a0 = p.kind === "circle" ? 0 : ang2(c, p.a);
    let sweep: number;
    if (p.kind === "circle") sweep = 2 * Math.PI;
    else {
      const d = ang2(c, p.b) - a0;
      sweep = p.ccw
        ? ((d % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
        : -(((-d % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
    }
    const n = Math.max(
      p.kind === "circle" ? 12 : 2,
      Math.ceil(Math.abs(sweep) / (Math.PI / 6)),
    );
    for (let k = 0; k < n; k++) {
      const t = a0 + (sweep * k) / n;
      pts.push([c[0] + p.r * Math.cos(t), c[1] + p.r * Math.sin(t)]);
      labels.push(n > 1 ? `${p.name}-${k}` : p.name);
    }
  }
  return { pts, labels };
}

const area2 = (pts: V2[]) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - a[1] * b[0];
  }
  return s / 2;
};

/** Splits the longest edges until the polygon has `n` corners. */
function grow(p: Poly, n: number): Poly {
  const pts = [...p.pts];
  const labels = [...p.labels];
  const count = new Map<string, number>();
  while (pts.length < n) {
    let best = 0;
    let bl = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > bl) {
        bl = l;
        best = i;
      }
    }
    const a = pts[best];
    const b = pts[(best + 1) % pts.length];
    const base = labels[best];
    const k = (count.get(base) ?? 1) + 1;
    count.set(base, k);
    pts.splice(best + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    labels.splice(best + 1, 0, `${base}-${k}`);
  }
  return { pts, labels };
}

/** Turns `q` to run the same way as `p` and starts it at the corner that best matches p's start. */
function align(p: Poly, q: Poly): Poly {
  let pts = [...q.pts];
  let labels = [...q.labels];
  if (Math.sign(area2(pts)) !== Math.sign(area2(p.pts))) {
    // reverse the corner order; edge i (i -> i+1) becomes the edge between the same two corners
    const n = pts.length;
    const rp: V2[] = [];
    const rl: string[] = [];
    for (let i = 0; i < n; i++) {
      rp.push(pts[(n - i) % n]);
      rl.push(labels[(2 * n - i - 1) % n]);
    }
    pts = rp;
    labels = rl;
  }
  const norm = (ps: V2[]) => {
    const c = ps.reduce((s, v) => [s[0] + v[0], s[1] + v[1]] as V2, [0, 0]);
    c[0] /= ps.length;
    c[1] /= ps.length;
    const s = Math.sqrt(Math.abs(area2(ps))) || 1;
    return ps.map((v) => [(v[0] - c[0]) / s, (v[1] - c[1]) / s] as V2);
  };
  const a = norm(p.pts);
  const b = norm(pts);
  const n = pts.length;
  let best = 0;
  let bc = Infinity;
  for (let s = 0; s < n; s++) {
    let c = 0;
    for (let i = 0; i < n; i++) {
      const v = b[(i + s) % n];
      c += (a[i][0] - v[0]) ** 2 + (a[i][1] - v[1]) ** 2;
    }
    if (c < bc - 1e-12) {
      bc = c;
      best = s;
    }
  }
  return {
    pts: pts.map((_, i) => pts[(i + best) % n]),
    labels: labels.map((_, i) => labels[(i + best) % n]),
  };
}

function polyLoop(p: Poly, uv: (v: V2) => V2): LoopSpec {
  return {
    start: uv(p.pts[0]),
    segments: p.pts.map((_, i) => ({
      to: uv(p.pts[(i + 1) % p.pts.length]),
      name: p.labels[i],
    })),
  };
}

// ---------- renaming ----------

/**
 * Renames face roles in place. `fn` gets the face index (library order, as `names()`), the
 * op and the role; it returns a new role or null to keep it. Pieces are numbered again.
 * Two faces may end with one name (the kernel's `rename` with merges allowed).
 */
function relabel(
  p: Part,
  fn: (i: number, op: string, role: string) => string | null,
): void {
  p.rename(
    (f) => {
      const role = fn(f.index, f.op, f.role);
      return role === null ? null : `${f.op}:${role}`;
    },
    { merge: true },
  );
}

const sideRole = (role: string): string | null =>
  role.startsWith("side.") ? role.slice(5) : null;

// ---------- results: reply line and mirror plan ----------

type Build = (sp: Space) => Part;

const plans = new WeakMap<Part, Build>();
const joinsOf = new WeakMap<Part, string[]>();
const weldsOf = new WeakMap<Part, string[]>();

/** One line per weld a union made ("cheek extended 0.30 mm into receiver (gap 0.12 mm, face ...)"). */
export const unionWelds = (p: Part): string[] => weldsOf.get(p) ?? [];

/** One line per result: size in metres, closed, named faces, what it joins to. */
export function formLine(id: string, p: Part): string {
  const m = p.measure();
  // the library's box is padded by its tolerance; the mesh gives the size to 0.1 mm
  const pos = p.mesh(0.0001, 0.2).positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], pos[i]);
    hi[i % 3] = Math.max(hi[i % 3], pos[i]);
  }
  const s = hi.map((v, k) => fmt(Number((v - lo[k]).toFixed(4))));
  const names = new Set(p.names()).size;
  const joins = joinsOf.get(p) ?? [];
  const welds = weldsOf.get(p) ?? [];
  return `${id}: ${s.join(" x ")} m, ${m.closed && m.solids === 1 ? "closed" : m.closed && m.solids > 1 ? `${m.solids} separate closed bodies` : `NOT closed (${m.solids} solids)`}, ${names} named faces${p.unnamedCount ? `, ${p.unnamedCount} unnamed` : ""}${joins.length ? `, joins ${joins.join(", ")}` : ""}${welds.length ? `; welds: ${welds.join("; ")}` : ""}`;
}

function finishPart(p: Part, build: Build, joins: string[]): EvalOutput<Part> {
  plans.set(p, build);
  joinsOf.set(p, joins);
  return { value: p, names: [...new Set(p.names())] };
}

/** Runs `fn`; disposes every part in `owned` when it throws. */
function guarded<T>(owned: Part[], fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    for (const p of owned) {
      try {
        p.dispose();
      } catch {
        /* already freed or absorbed */
      }
    }
    throw e;
  }
}

/** Input k as a part in this space: a copy, or the mirrored rebuild of its step. */
function inputIn(a: EvalArgs<unknown>, k: number, sp: Space): Part {
  const v = a.inputs[k]?.value;
  if (!(v instanceof Part))
    throw new FormError(
      "input",
      `${a.op.kind} "${a.op.id}": input ${k} ("${a.op.inputs[k] ?? "missing"}") is not an exact part.`,
      `inputs ${JSON.stringify(a.op.inputs)}`,
      "give the id of an earlier exact step",
    );
  if (!sp.mx) return v.copy();
  const plan = plans.get(v);
  if (!plan)
    throw new FormError(
      "mirror.input",
      `mirror "${a.op.id}": input "${a.op.inputs[k]}" is not a form step, so it cannot be rebuilt mirrored.`,
      "",
      "mirror a body, bar, stack, union or mirror step, or build the other half with its own step",
    );
  return plan(sp);
}

/** Face centre and normal in source space, read from a part built in `sp`. */
function faceIn(
  p: Part,
  name: string,
  sp: Space,
): { centre: Vec3; normal: Vec3; planar: boolean } {
  // a face a later join split into pieces: its largest piece stands for it
  const pieces = p
    .faces({ name: `${name}#*` })
    .items.filter((x) => x.base === name);
  const use =
    p.names().includes(name) || !pieces.length
      ? name
      : pieces.reduce((a, b) => (b.area > a.area ? b : a)).name;
  const f = p.faceMeasure(use);
  return { centre: sp.p(f.centre), normal: sp.p(f.normal), planar: f.planar };
}

/** The face's frame (FACE_FRAME_RULE) in source space. */
function frameIn(p: Part, name: string, sp: Space): Frame {
  const f = faceIn(p, name, sp);
  if (!f.planar)
    throw new FormError(
      "face.curved",
      `Face "${name}" is not flat.`,
      `centre ${fmtP(f.centre)} m`,
      "stand the block on a flat face",
    );
  return { origin: f.centre, normal: f.normal, xDir: xDirFor(f.normal) };
}

// ---------- body: sections along a length ----------

const AXIS_PLANE: Record<"x" | "y" | "z", PlaneName> = {
  x: "left",
  y: "top",
  z: "front",
};

/** Normal of the plane a polyline lies in (largest component positive), or null when straight. */
function polyNormal(pts: Vec3[]): Vec3 | null {
  const n: Vec3 = [0, 0, 0];
  for (let i = 1; i + 1 < pts.length; i++) {
    const c = cross3(sub(pts[i], pts[i - 1]), sub(pts[i + 1], pts[i]));
    const s = len(c);
    if (s < 1e-12) continue;
    // keep one turning sense
    const k = dot(c, n) < 0 ? -1 : 1;
    n[0] += (k * c[0]) / s;
    n[1] += (k * c[1]) / s;
    n[2] += (k * c[2]) / s;
  }
  if (len(n) < 1e-9) return null;
  const u = unit(n);
  const big = [0, 1, 2].reduce((b, i) =>
    Math.abs(u[i]) > Math.abs(u[b]) ? i : b,
  );
  return u[big] < 0 ? [-u[0], -u[1], -u[2]] : u;
}

/** Frame square to a direction: x along `across` (made square to it), else the face-frame rule. */
function squareFrame(origin: Vec3, dir: Vec3, across: Vec3 | null): Frame {
  const n = unit(dir);
  if (across) {
    const x = sub(across, [
      n[0] * dot(across, n),
      n[1] * dot(across, n),
      n[2] * dot(across, n),
    ]);
    if (len(x) > 1e-6) return { origin, normal: n, xDir: unit(x) };
  }
  return { origin, normal: n, xDir: xDirFor(n) };
}

function stationFrames(spec: BodySpec, id: string): Frame[] {
  const st = spec.stations;
  if (typeof spec.along === "string") {
    const plane = AXIS_PLANE[spec.along];
    if (!plane)
      throw new FormError(
        "body.along",
        `body "${id}": along "${String(spec.along)}" is not an axis.`,
        "",
        'use "x", "y", "z" or { spine: [[x,y,z], ...] }',
      );
    return st.map((s) => planeFrame(plane, s.at));
  }
  const pts = spec.along.spine;
  if (!Array.isArray(pts) || pts.length < 2)
    throw new FormError(
      "body.spine",
      `body "${id}": a spine needs at least two points.`,
      "",
      "give along: { spine: [[x,y,z], [x,y,z]] }",
    );
  const lens = pts.slice(1).map((p, i) => len(sub(p, pts[i])));
  const total = lens.reduce((s, v) => s + v, 0);
  const across = polyNormal(pts);
  return st.map((s) => {
    if (s.at < -1e-5 || s.at > total + 1e-5)
      throw new FormError(
        "body.station",
        `body "${id}": station "${s.name ?? s.at}" at ${fmt(s.at)} m is off the spine (length ${fmt(total)} m).`,
        `spine from ${fmtP(pts[0])} to ${fmtP(pts[pts.length - 1])} m`,
        `use stations from 0 to ${fmt(total)} m`,
      );
    let d = s.at;
    for (let i = 0; i < lens.length; i++) {
      const last = i === lens.length - 1;
      if (d <= lens[i] + EPS || last) {
        const t = Math.min(1, Math.max(0, d / lens[i]));
        const o = add(pts[i], sub(pts[i + 1], pts[i]), t);
        let dir = unit(sub(pts[i + 1], pts[i]));
        // at an inner corner the section is square to the mean direction
        if (Math.abs(d - lens[i]) < EPS && !last)
          dir = unit(add(dir, unit(sub(pts[i + 2], pts[i + 1]))));
        if (Math.abs(d) < EPS && i > 0)
          dir = unit(add(dir, unit(sub(pts[i], pts[i - 1]))));
        return squareFrame(o, dir, across);
      }
      d -= lens[i];
    }
    throw new Error("unreachable");
  });
}

const NAME = /^[A-Za-z0-9_]{1,24}$/;

/** A unit axis as a signed axis name ("+Z", "-X"), or its numbers when it is not on an axis. */
function axisName(v: Vec3): string {
  const k = [0, 1, 2].find((i) => Math.abs(Math.abs(v[i]) - 1) < 1e-9);
  if (k === undefined) return `(${v.map((x) => fmt(x)).join(", ")})`;
  return `${v[k] > 0 ? "+" : "-"}${"XYZ"[k]}`;
}

/** Display chord and angle the look and feature checks mesh exact faces at. */
export const DISPLAY_CHORD = 0.0002;
export const DISPLAY_ANGLE_DEG = 17;

/**
 * Reply lines of a body: which way its sections' axes run (a wrong-handed section is the
 * commonest slip with along "x"), and for a round body its true round faces.
 */
export function bodyLines(id: string, spec: BodySpec, p: Part): string[] {
  const out: string[] = [];
  if (typeof spec.along === "string" && AXIS_PLANE[spec.along]) {
    const f = planeFrame(AXIS_PLANE[spec.along], 0);
    out.push(
      `sections in the ${AXIS_PLANE[spec.along]} plane: section x runs along ${axisName(f.xDir)}, section y along ${axisName(cross3(f.normal, f.xDir))}, stations at along ${spec.along}`,
    );
  }
  const names = new Set(p.names().map((n) => n.replace(/#\d+$/, "")));
  const rounds = [...names].filter(
    (n) =>
      n.startsWith(`${id}:`) && /(^|\.)round$/.test(n.slice(id.length + 1)),
  );
  if (rounds.length) {
    const faces = p.faces({}).items.filter((f) => rounds.includes(f.base));
    const kinds = [
      ...new Set(
        faces.map((f) =>
          f.surface === "CYLINDRE"
            ? "cylinder"
            : f.surface === "CONE"
              ? "cone"
              : "curved",
        ),
      ),
    ];
    out.push(
      `round: ${rounds.map((n) => `"${n}"`).join(", ")} (${kinds.join(", ")}, exact), ends "${id}:end_a" and "${id}:end_b"; shown at a ${fmt(DISPLAY_CHORD)} m chord and ${DISPLAY_ANGLE_DEG} degrees; patterns go round it (groove_rings, teeth, knurl)`,
    );
  }
  return out;
}

function buildBody(cad: Cad, id: string, spec: BodySpec, sp: Space): Part {
  const st = spec.stations;
  if (!Array.isArray(st) || st.length < 2)
    throw new FormError(
      "body.stations",
      `body "${id}" needs at least two stations; it has ${Array.isArray(st) ? st.length : 0}.`,
      "",
      "give stations: [{ at: 0, section }, { at: 0.1, section }]",
    );
  const names = st.map((s, i) => s.name ?? `s${i}`);
  names.forEach((n, i) => {
    if (!NAME.test(n))
      throw new FormError(
        "body.station",
        `body "${id}": station name "${n}" is not allowed.`,
        `station ${i}`,
        "use letters, digits or _ (at most 24)",
      );
  });
  if (new Set(names).size !== names.length)
    throw new FormError(
      "body.station",
      `body "${id}": two stations share a name.`,
      names.join(", "),
      "give each station its own name",
    );
  for (let i = 1; i < st.length; i++)
    if (!(st[i].at > st[i - 1].at + EPS))
      throw new FormError(
        "body.station",
        `body "${id}": station "${names[i]}" at ${fmt(st[i].at)} m does not come after "${names[i - 1]}" at ${fmt(st[i - 1].at)} m.`,
        `along ${typeof spec.along === "string" ? spec.along : "the spine"}`,
        `list stations in increasing order, each at least 0.000001 m after the one before`,
      );
  const frames = stationFrames(spec, id).map(sp.frame);
  const ps = st.map((s, i) => prims(s.section, `station "${names[i]}"`));
  // every station a circle: a round body. The library lofts two circles into one true
  // cylinder (or cone) face, so it stays round and patterns go round it. (Before, circles
  // were cut into 12 chords here and the body was a 12-sided prism.) A polygon is drawn only
  // when the section states one.
  const round = ps.every((p) => p.length === 1 && p[0].kind === "circle");
  // drawn the same way (same count and kinds): kept as drawn, arcs and all
  const same =
    round ||
    ps.every(
      (p) =>
        p.length === ps[0].length &&
        p.every((q, k) => q.kind === ps[0][k].kind) &&
        ps[0][0].kind !== "circle",
    );
  const sections: SectionSpec[] = same
    ? ps.map((p, i) => ({ ...loopOf(p, sp.uv), frame: frames[i] }))
    : (() => {
        const polys = ps.map(polygon);
        const n = Math.max(...polys.map((p) => p.pts.length));
        const out: Poly[] = [];
        polys.forEach((p, i) => {
          const g = grow(p, n);
          out.push(i === 0 ? g : align(out[i - 1], g));
        });
        return out.map((p, i) => ({ ...polyLoop(p, sp.uv), frame: frames[i] }));
      })();

  const loft = (secs: SectionSpec[], ruled: boolean, what: string) => {
    try {
      return Part.loft(cad, { id, sections: secs, ruled });
    } catch (e) {
      if (e instanceof KernelError)
        throw new FormError(
          e.code,
          `body "${id}" ${what}: ${e.message}`,
          "",
          "check that the sections do not cross themselves and that neighbouring sections are not turned against each other",
        );
      throw e;
    }
  };
  // round bodies: the side is `round` (one face per span, `<a>-<b>.round` with more than two
  // stations unless smooth), the ends `end_a` and `end_b`
  const one = round && (spec.smooth || st.length === 2);
  const sideName = (span: string, role: string) =>
    round
      ? one
        ? "round"
        : `${span}.round`
      : `${span}.${sideRole(role) ?? role}`;
  const START = round ? "end_a" : "start";
  const END = round ? "end_b" : "end";
  if (spec.smooth) {
    const p = loft(sections, false, "smooth");
    relabel(p, (_i, op, role) =>
      op !== id
        ? null
        : role === "cap.start"
          ? START
          : role === "cap.end"
            ? END
            : round
              ? "round"
              : sideRole(role),
    );
    return p;
  }
  const spans: Part[] = [];
  return guarded(spans, () => {
    for (let i = 0; i + 1 < sections.length; i++) {
      const p = loft(
        [sections[i], sections[i + 1]],
        true,
        `span ${names[i]}-${names[i + 1]}`,
      );
      const span = `${names[i]}-${names[i + 1]}`;
      relabel(p, (_k, _op, role) =>
        role === "cap.start"
          ? i === 0
            ? START
            : `${span}.inner`
          : role === "cap.end"
            ? i === sections.length - 2
              ? END
              : `${span}.inner`
            : sideName(span, role),
      );
      spans.push(p);
    }
    const body = spans[0];
    for (let i = 1; i < spans.length; i++) body.join(spans[i]);
    return body;
  });
}

// ---------- bar: a section along a path ----------

export interface Leg {
  name: string;
  pts: Vec3[];
}

export interface BuiltPath {
  path: PathSpec;
  legs: Leg[];
  dir0: Vec3;
  across: Vec3 | null;
}

function arcPoints(a: Vec3, m: Vec3, b: Vec3, n = 8): Vec3[] {
  // circle through three points
  const ab = sub(b, a);
  const am = sub(m, a);
  const nrm = cross3(am, ab);
  const nn = dot(nrm, nrm);
  if (nn < 1e-18) return [a, m, b];
  const c = add(
    a,
    add(
      cross3(nrm, am).map((v) => (v * dot(ab, ab)) / (2 * nn)) as Vec3,
      cross3(ab, nrm).map((v) => (v * dot(am, am)) / (2 * nn)) as Vec3,
    ),
  );
  const out: Vec3[] = [];
  const r = len(sub(a, c));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    // quadratic blend through a, m, b, pushed back onto the circle
    const q = add(
      add(a.map((v) => v * (1 - t) * (1 - 2 * t)) as Vec3, m, 4 * t * (1 - t)),
      b,
      t * (2 * t - 1),
    );
    out.push(add(c, unit(sub(q, c)), r));
  }
  return out;
}

/** A bar's path: points with rounded corners (or a drawn path), checked against the section. Cables use it too. */
export function buildPath(
  id: string,
  spec: BarSpec["path"],
  halfHeight: number,
  extend: [number, number],
): BuiltPath {
  if ("segments" in spec) {
    const pts = [spec.start, ...spec.segments.map((s) => s.to)];
    const legs: Leg[] = spec.segments.map((s, i) =>
      "through" in s
        ? { name: `bend${i}`, pts: arcPoints(pts[i], s.through, s.to) }
        : { name: `leg${i}`, pts: [pts[i], s.to] },
    );
    const s0 = spec.segments[0];
    const dir0 = unit(sub("through" in s0 ? s0.through : s0.to, spec.start));
    return { path: spec, legs, dir0, across: polyNormal(pts) };
  }
  const pts = spec.points;
  if (!Array.isArray(pts) || pts.length < 2)
    throw new FormError(
      "bar.path",
      `bar "${id}": the path needs at least two points.`,
      "",
      "give path: { points: [[x,y,z], [x,y,z]], radius }",
    );
  for (let i = 1; i < pts.length; i++)
    if (len(sub(pts[i], pts[i - 1])) < EPS)
      throw new FormError(
        "bar.path",
        `bar "${id}": path points ${i - 1} and ${i} are the same.`,
        `at ${fmtP(pts[i])} m`,
        `remove point ${i}`,
      );
  const n = pts.length;
  const p = pts.map((v) => [...v] as Vec3);
  const d0 = unit(sub(p[1], p[0]));
  const dn = unit(sub(p[n - 1], p[n - 2]));
  p[0] = add(p[0], d0, -extend[0]);
  p[n - 1] = add(p[n - 1], dn, extend[1]);
  const across = polyNormal(p);
  // corner sizes
  const corners = p.slice(1, -1).map((c, j) => {
    const i = j + 1;
    const a = unit(sub(c, p[i - 1]));
    const b = unit(sub(p[i + 1], c));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    const r = spec.radii?.[j] ?? spec.radius ?? 0;
    return { i, c, a, b, turn, r, t: r * Math.tan(turn / 2) };
  });
  for (const k of corners) {
    if (k.turn < 1e-6) continue;
    if (k.turn > Math.PI - 1e-3)
      throw new FormError(
        "bar.path",
        `bar "${id}": the path turns back on itself at point ${k.i}.`,
        `at ${fmtP(k.c)} m`,
        "move the point so the path turns less than 180 degrees",
      );
    if (!(k.r > halfHeight * 1.02)) {
      const need = halfHeight * 1.05;
      throw new FormError(
        "bar.tight",
        `bar "${id}": the bend at point ${k.i} has radius ${fmt(k.r)} m, too tight for the section (half height ${fmt(halfHeight)} m).`,
        `at ${fmtP(k.c)} m, turning ${fmt((k.turn * 180) / Math.PI)} degrees`,
        `give a radius of at least ${fmt(need)} m, or a section at most ${fmt(k.r > 0 ? (2 * k.r) / 1.05 : 0)} m high in the bend`,
      );
    }
  }
  corners.forEach((k, j) => {
    if (k.turn < 1e-6) return;
    const before = len(sub(k.c, p[k.i - 1])) * (j === 0 ? 1 : 0.5);
    const after =
      len(sub(p[k.i + 1], k.c)) * (j === corners.length - 1 ? 1 : 0.5);
    const room = Math.min(before, after);
    if (k.t > room + EPS) {
      const largest = room / Math.tan(k.turn / 2);
      throw new FormError(
        "bar.radius",
        `bar "${id}": the bend at point ${k.i} needs ${fmt(k.t)} m of straight path on each side; there is ${fmt(room)} m.`,
        `at ${fmtP(k.c)} m, radius ${fmt(k.r)} m`,
        largest > halfHeight * 1.02
          ? `use a radius of at most ${fmt(largest * 0.99)} m at point ${k.i}, or move the neighbouring points apart`
          : `move the neighbouring points apart: the section needs a radius above ${fmt(halfHeight * 1.02)} m, which does not fit here`,
      );
    }
  });
  const segments: PathSpec["segments"] = [];
  const legs: Leg[] = [];
  let cur = p[0];
  corners.forEach((k) => {
    if (k.turn < 1e-6) return;
    const A = add(k.c, k.a, -k.t);
    const B = add(k.c, k.b, k.t);
    const bis = unit(sub(k.b, k.a));
    const mid = add(k.c, bis, k.r / Math.cos(k.turn / 2) - k.r);
    if (len(sub(A, cur)) > EPS) {
      segments.push({ to: A });
      legs.push({ name: `leg${k.i - 1}`, pts: [cur, A] });
    }
    segments.push({ to: B, through: mid });
    legs.push({ name: `bend${k.i}`, pts: arcPoints(A, mid, B) });
    cur = B;
  });
  if (len(sub(p[n - 1], cur)) > EPS) {
    segments.push({ to: p[n - 1] });
    legs.push({ name: `leg${n - 2}`, pts: [cur, p[n - 1]] });
  }
  return { path: { start: p[0], segments }, legs, dir0: d0, across };
}

function distToPolyline(q: Vec3, pts: Vec3[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const ab = sub(pts[i + 1], a);
    const t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / (dot(ab, ab) || 1)));
    best = Math.min(best, len(sub(q, add(a, ab, t))));
  }
  return best;
}

function buildBar(
  cad: Cad,
  a: EvalArgs<unknown>,
  spec: BarSpec,
  sp: Space,
): { part: Part; joins: string[] } {
  const id = a.op.id;
  const sec = prims(spec.section, `bar "${id}" section`);
  const poly = polygon(sec).pts;
  const radius = Math.max(...poly.map((q) => Math.hypot(q[0], q[1])));
  const pathPts =
    "segments" in spec.path
      ? [spec.path.start, ...spec.path.segments.map((s) => s.to)]
      : spec.path.points;
  const planar = !!pathPts && polyNormal(pathPts as Vec3[]) !== null;
  const halfHeight = planar
    ? Math.max(...poly.map((q) => Math.abs(q[1])))
    : radius;
  const inputs = a.inputs.map((_, k) => inputIn(a, k, sp));
  return guarded(inputs, () => {
    const host = (face: string): Part => {
      const h = inputs.find((p) =>
        p.names().some((n) => n === face || n.replace(/#\d+$/, "") === face),
      );
      if (!h)
        throw new FormError(
          "bar.into",
          `bar "${id}": no input has a face "${face}".`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          "name a face of one of the bar's inputs (list them with the input's names)",
        );
      return h;
    };
    const ends: [BarEnd, BarEnd] = [spec.start ?? "cap", spec.end ?? "cap"];
    const ext: [number, number] = [0, 0];
    const ptsArr = (pathPts ?? []) as Vec3[];
    ends.forEach((e, k) => {
      if (e === "cap") return;
      if ("segments" in spec.path)
        throw new FormError(
          "bar.into",
          `bar "${id}": an end flowing into a face needs a path of points.`,
          "",
          "give path: { points, radius }",
        );
      const f = faceIn(host(e.into), e.into, sp);
      const end = k === 0 ? ptsArr[0] : ptsArr[ptsArr.length - 1];
      const nb = k === 0 ? ptsArr[1] : ptsArr[ptsArr.length - 2];
      const dir = unit(sub(end, nb)); // pointing out of the bar at this end
      const off = dot(sub(end, f.centre), f.normal);
      if (f.planar && Math.abs(off) > radius + 0.001)
        throw new FormError(
          "bar.into",
          `bar "${id}": the ${k ? "end" : "start"} is ${fmt(Math.abs(off))} m from face "${e.into}".`,
          `point ${fmtP(end)} m; face centre ${fmtP(f.centre)} m`,
          `move the path's ${k ? "last" : "first"} point onto the face (within ${fmt(radius)} m)`,
        );
      const c = Math.max(0.3, Math.abs(dot(dir, f.normal)));
      ext[k] = (f.planar ? Math.max(0, off) : 0) + radius / c + 0.0005;
    });
    const bp = buildPath(id, spec.path, halfHeight, ext);
    const frame = squareFrame(bp.path.start, bp.dir0, bp.across);
    let bar: Part;
    try {
      bar = Part.sweep(cad, {
        id,
        section: { ...loopOf(sec, sp.uv), frame: sp.frame(frame) },
        path: {
          start: sp.p(bp.path.start),
          segments: bp.path.segments.map((s) =>
            "through" in s
              ? { to: sp.p(s.to), through: sp.p(s.through) }
              : { to: sp.p(s.to) },
          ),
        },
      });
    } catch (e) {
      if (e instanceof KernelError)
        throw new FormError(
          e.code,
          `bar "${id}": ${e.message}`,
          "",
          "use larger bend radii or a smaller section",
        );
      throw e;
    }
    // name side faces by section side and path piece: <side>.<leg|bend>
    const items = bar.faces().items;
    relabel(bar, (i, _op, role) => {
      if (role === "cap.start") return "start";
      if (role === "cap.end") return "end";
      const side = sideRole(role);
      if (side === null) return null;
      const c = sp.p(items[i].centre);
      let best = bp.legs[0];
      let bd = Infinity;
      for (const l of bp.legs) {
        const d = distToPolyline(c, l.pts);
        if (d < bd - 1e-9) {
          bd = d;
          best = l;
        }
      }
      return `${side}.${best.name}`;
    });
    // join: every input the bar flows into, then blends
    const joins: string[] = [];
    const used: Part[] = [];
    ends.forEach((e) => {
      if (e === "cap") return;
      const h = host(e.into);
      if (!used.includes(h)) used.push(h);
    });
    let result = bar;
    if (used.length) {
      result = used[0];
      try {
        result.join(bar);
        for (const h of used.slice(1)) result.join(h);
      } catch (e) {
        if (e instanceof KernelError && e.code === "boolean.pieces")
          throw new FormError(
            "bar.into",
            `bar "${id}" does not reach every face it flows into.`,
            e.place,
            "move the path's end points onto the faces",
          );
        throw e;
      }
      for (const h of used) joins.push(a.op.inputs[inputs.indexOf(h)]);
      for (const h of inputs) if (!used.includes(h)) h.dispose();
    } else for (const h of inputs) h.dispose();
    ends.forEach((e, k) => {
      if (e === "cap" || !e.blend) return;
      try {
        result.fillet({
          id,
          edges: { between: [`${id}:*`, e.into] },
          radius: e.blend,
        });
      } catch (err) {
        if (err instanceof KernelError)
          throw new FormError(
            "bar.blend",
            `bar "${id}": blend ${fmt(e.blend)} m at the ${k ? "end" : "start"} into "${e.into}" failed. ${err.message}`,
            "",
            "use the largest working size the message names, or a smaller blend",
          );
        throw err;
      }
    });
    return { part: result, joins };
  });
}

// ---------- stack: housings stacked and stepped ----------

function buildStack(
  cad: Cad,
  a: EvalArgs<unknown>,
  spec: StackSpec,
  sp: Space,
): { part: Part; joins: string[] } {
  const id = a.op.id;
  const blocks = spec.blocks;
  if (!Array.isArray(blocks) || !blocks.length)
    throw new FormError(
      "stack.blocks",
      `stack "${id}" has no blocks.`,
      "",
      'give blocks: [{ name: "base", outline: { rect: [0.1, 0.05] }, depth: 0.04 }]',
    );
  const seen = new Set<string>();
  for (const b of blocks) {
    if (!NAME.test(b.name ?? ""))
      throw new FormError(
        "stack.name",
        `stack "${id}": block name "${b.name}" is not allowed.`,
        "",
        "use letters, digits or _ (at most 24)",
      );
    if (seen.has(b.name))
      throw new FormError(
        "stack.name",
        `stack "${id}": two blocks are named "${b.name}".`,
        "",
        "give each block its own name",
      );
    seen.add(b.name);
  }
  const base = a.inputs.length ? inputIn(a, 0, sp) : null;
  const owned: Part[] = base ? [base] : [];
  return guarded(owned, () => {
    let acc: Part | null = base;
    const drawn = new Map<string, Frame & { centre: Vec3; planar: boolean }>();
    const full = (ref: string) => (ref.includes(":") ? ref : `${id}:${ref}`);
    const needAcc = (b: BlockSpec, ref: string): Part => {
      if (!acc)
        throw new FormError(
          "stack.face",
          `stack "${id}": block "${b.name}" stands on "${ref}", but nothing is built yet.`,
          "",
          "list the block it stands on first",
        );
      const n = full(ref);
      if (!acc.names().some((x) => x === n || x.replace(/#\d+$/, "") === n))
        throw new FormError(
          "stack.face",
          `stack "${id}": block "${b.name}" names face "${ref}", which does not exist.`,
          `faces of earlier blocks: ${[
            ...new Set(
              acc
                .names()
                .filter((x) => x.startsWith(id + ":"))
                .map((x) => x.slice(id.length + 1)),
            ),
          ]
            .slice(0, 24)
            .join(", ")}`,
          "name a face from that list",
        );
      return acc;
    };
    for (const b of blocks) {
      const ps = prims(b.outline, `block "${b.name}"`);
      let part: Part;
      if (b.on) {
        const host = needAcc(b, b.on);
        const h = b.height ?? 0;
        if (!(h > 0))
          throw new FormError(
            "stack.size",
            `stack "${id}": block "${b.name}" on "${b.on}" needs a height above 0.`,
            "",
            "give height in metres",
          );
        const f = drawn.get(full(b.on)) ?? frameIn(host, full(b.on), sp);
        const [ou, ov] = b.offset ?? [0, 0];
        const y = cross3(f.normal, f.xDir);
        const fr: Frame = {
          origin: add(add(f.origin, f.xDir, ou), y, ov),
          normal: f.normal,
          xDir: f.xDir,
        };
        // starts OVERLAP inside the face, so the join shares volume
        const back: Frame = {
          ...fr,
          origin: add(fr.origin, fr.normal, -OVERLAP),
        };
        part = Part.extrude(cad, {
          id,
          section: { ...loopOf(ps, sp.uv), frame: sp.frame(back) },
          distance: h + OVERLAP,
          ...(b.draft ? { draft: b.draft } : {}),
        });
      } else {
        const d = b.depth ?? 0;
        if (!(d > 0))
          throw new FormError(
            "stack.size",
            `stack "${id}": block "${b.name}" needs a depth above 0.`,
            "",
            "give depth in metres (its thickness across its plane)",
          );
        let fr = planeFrame(b.plane ?? "left", b.at ?? 0);
        if (b.seat) {
          const host = needAcc(b, b.seat);
          const f = drawn.get(full(b.seat)) ?? faceIn(host, full(b.seat), sp);
          // lowest point of the outline along the face normal (the outline is in fr)
          const y = cross3(fr.normal, fr.xDir);
          const poly = polygon(ps).pts;
          const low = Math.min(
            ...poly.map((q) =>
              dot(
                sub(add(add(fr.origin, fr.xDir, q[0]), y, q[1]), f.centre),
                f.normal,
              ),
            ),
          );
          const across = Math.abs(dot(f.normal, fr.normal));
          if (across > 0.999)
            throw new FormError(
              "stack.seat",
              `stack "${id}": block "${b.name}" is drawn in a plane parallel to face "${b.seat}"; it cannot rest on it.`,
              "",
              `stand it on the face with on: "${b.seat}" and a height instead`,
            );
          fr = { ...fr, origin: add(fr.origin, f.normal, -low - OVERLAP) };
        }
        part = Part.extrude(cad, {
          id,
          section: { ...loopOf(ps, sp.uv), frame: sp.frame(fr) },
          distance: [d / 2, d / 2],
        });
      }
      relabel(part, (_i, _op, role) =>
        role === "cap.start"
          ? `${b.name}.start`
          : role === "cap.end"
            ? `${b.name}.end`
            : `${b.name}.${sideRole(role) ?? role}`,
      );
      // faces as drawn, before later blocks split them: stable frames for blocks standing on them
      for (const it of part.faces().items)
        if (it.planar && !drawn.has(it.name)) {
          const f = faceIn(part, it.name, sp);
          drawn.set(it.name, {
            origin: f.centre,
            centre: f.centre,
            normal: f.normal,
            planar: true,
            xDir: xDirFor(f.normal),
          });
        }
      if (!acc) {
        acc = part;
        owned.push(part);
      } else {
        try {
          acc.join(part);
        } catch (e) {
          if (e instanceof KernelError && e.code === "boolean.pieces")
            throw new FormError(
              "stack.touch",
              `stack "${id}": block "${b.name}" does not touch the blocks before it.`,
              e.place,
              b.on || b.seat
                ? "check its offset: the outline must lie on the face"
                : `seat it on a face of an earlier block (seat: "<block>.<side>")`,
            );
          throw e;
        }
      }
    }
    return {
      part: acc as Part,
      joins: base ? [a.op.inputs[0]] : [],
    };
  });
}

// ---------- union and mirror ----------

type Box = { min: Vec3; max: Vec3 };
/** Share of box a inside box b (by volume of the boxes). */
function boxInside(a: Box, b: Box): number {
  let v = 1;
  let o = 1;
  for (let k = 0; k < 3; k++) {
    const len = Math.max(1e-9, a.max[k]! - a.min[k]!);
    v *= len;
    o *= Math.max(
      0,
      Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!),
    );
  }
  return o / v;
}
/**
 * A part a union joined that adds nothing (it lies wholly inside the others), with the axis
 * sign that would put it outside: the part turned end for end about one end along an axis (a
 * section axis given the wrong sign, the usual slip) and standing mostly outside the rest.
 */
function buriedLine(
  ref: string,
  own: Box,
  all: Box,
  cover?: { by?: string; shows?: number },
): string {
  const AX = ["X", "Y", "Z"];
  const tries: string[] = [];
  for (let k = 0; k < 3; k++) {
    const len = own.max[k]! - own.min[k]!;
    if (len < 0.005) continue;
    for (const end of [0, 1] as const) {
      const min = [...own.min] as Vec3;
      const max = [...own.max] as Vec3;
      if (end === 0) {
        min[k] = own.min[k]! - len;
        max[k] = own.min[k]!;
      } else {
        min[k] = own.max[k]!;
        max[k] = own.max[k]! + len;
      }
      if (boxInside({ min, max }, all) < 0.5)
        tries.push(
          `turned end for end along ${AX[k]} about its ${end === 0 ? "-" : "+"}${AX[k]} end (${fmt(own[end === 0 ? "min" : "max"][k]!)} m) it would reach ${fmt(end === 0 ? min[k]! : max[k]!)} m, mostly outside`,
        );
    }
  }
  const what =
    cover && (cover.by || cover.shows !== undefined)
      ? ` (${[cover.by ? `inside "${cover.by}"` : "", cover.shows !== undefined ? `${+(cover.shows * 100).toFixed(1)} % of its surface shows` : ""].filter(Boolean).join(", ")})`
      : "";
  return `warning: "${ref}" lies wholly inside the other parts${what} and adds nothing visible (it spans ${fmtP(own.min)} to ${fmtP(own.max)} m)${tries.length ? `; if an axis sign slipped (a body along y has section y along -Z): ${tries.slice(0, 2).join("; ")}` : ""}`;
}

/** The other part whose box holds most of part j's box (the part that likely covers it). */
function coverByBox(
  boxes: Box[],
  j: number,
  names: string[],
): string | undefined {
  let best = -1;
  let bv = 0;
  boxes.forEach((b, k) => {
    if (k === j || j < 0) return;
    const v = boxInside(boxes[j]!, b);
    if (v > bv) {
      bv = v;
      best = k;
    }
  });
  return best >= 0 ? names[best] : undefined;
}

/**
 * How much of a body's surface lies outside the others: points spread over its surface by
 * area (each mesh triangle split so no piece is longer than about a fortieth of the body's
 * size), each tested inside or on each near body. `shows` is the share of the area outside all
 * of them; `by` names the body holding most of the rest.
 */
export function surfaceCover(
  part: Part,
  others: { part: Part; name: string }[],
): { shows: number; by?: string } {
  const box = part.measure().bounds;
  const diag = Math.hypot(
    box.max[0] - box.min[0],
    box.max[1] - box.min[1],
    box.max[2] - box.min[2],
  );
  const m = part.mesh(Math.max(0.00005, diag / 400), 0.3);
  const P = m.positions;
  const T = m.triangles;
  const pts: Vec3[] = [];
  const area: number[] = [];
  let d = Math.max(0.0005, diag / 40);
  // keep the points to about 20,000
  for (let pass = 0; pass < 6; pass++) {
    pts.length = 0;
    area.length = 0;
    for (let t = 0; t < T.length; t += 3) {
      const a = [0, 1, 2].map((q) => P[T[t]! * 3 + q]!) as Vec3;
      const b = [0, 1, 2].map((q) => P[T[t + 1]! * 3 + q]!) as Vec3;
      const c = [0, 1, 2].map((q) => P[T[t + 2]! * 3 + q]!) as Vec3;
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const A =
        Math.hypot(
          ab[1]! * ac[2]! - ab[2]! * ac[1]!,
          ab[2]! * ac[0]! - ab[0]! * ac[2]!,
          ab[0]! * ac[1]! - ab[1]! * ac[0]!,
        ) / 2;
      if (!(A > 0)) continue;
      const L = Math.max(
        Math.hypot(...ab),
        Math.hypot(...ac),
        Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]),
      );
      const n = Math.min(40, Math.max(1, Math.ceil(L / d)));
      // n x n pieces: the centre of each (barycentric grid)
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n - i; j++)
          for (const up of j < n - i - 1 ? [0, 1] : [0]) {
            const u = up ? (i + 2 / 3) / n : (i + 1 / 3) / n;
            const v = up ? (j + 2 / 3) / n : (j + 1 / 3) / n;
            pts.push([
              a[0] + ab[0]! * u + ac[0]! * v,
              a[1] + ab[1]! * u + ac[1]! * v,
              a[2] + ab[2]! * u + ac[2]! * v,
            ]);
            area.push(A / (n * n));
          }
    }
    if (pts.length <= 20000) break;
    d *= 2;
  }
  const total = area.reduce((s, x) => s + x, 0);
  if (!(total > 0)) return { shows: 1 };
  const covered = pts.map(() => -1);
  const byArea = others.map(() => 0);
  others.forEach((o, k) => {
    const ask = pts.map((_, i) => i).filter((i) => covered[i]! < 0);
    if (!ask.length) return;
    const ins = insideBody(
      o.part,
      ask.map((i) => pts[i]!),
      false,
    );
    ask.forEach((i, q) => {
      if (ins[q]) {
        covered[i] = k;
        byArea[k] += area[i]!;
      }
    });
  });
  const out = covered.reduce((s, c, i) => s + (c < 0 ? area[i]! : 0), 0);
  let by: string | undefined;
  let best = 0;
  byArea.forEach((a, k) => {
    if (a > best) {
      best = a;
      by = others[k]!.name;
    }
  });
  return { shows: out / total, ...(by ? { by } : {}) };
}

const boxGapOf = (a: Box, b: Box): number =>
  Math.max(
    0,
    ...[0, 1, 2].map((k) =>
      Math.max(a.min[k]! - b.max[k]!, b.min[k]! - a.max[k]!),
    ),
  );

/**
 * The parts whose box stands apart from every other part's box (by more than 1 um), each with
 * the nearest part by box and the gap: the separate bodies' contact rule (cheap: no distance
 * between solids). A part whose box meets another's counts as touching it.
 */
export function apartByBox(
  boxes: Box[],
): { i: number; nearest: number; gap: number }[] {
  const out: { i: number; nearest: number; gap: number }[] = [];
  for (let i = 0; i < boxes.length; i++) {
    let best = -1;
    let gap = Infinity;
    for (let j = 0; j < boxes.length; j++) {
      if (j === i) continue;
      const g = boxGapOf(boxes[i]!, boxes[j]!);
      if (g < gap) {
        gap = g;
        best = j;
      }
    }
    if (best >= 0 && gap > 1e-6) out.push({ i, nearest: best, gap });
  }
  return out;
}

/** Face names of body A whose point lies inside body B, by the two input parts (kept across builds). */
const hiddenCache = new WeakMap<Part, WeakMap<Part, string[]>>();

/** True when `p` lies on a face of `b` (within 1 µm); call inside a library scope. */
function onFaceOf(b: Part, p: Vec3): boolean {
  const cad = b.cad;
  return cad.faces(b.shape).some((face) => {
    const box = cad.bounds(face);
    return (
      [0, 1, 2].every(
        (k) => p[k]! >= box.min[k]! - 1e-6 && p[k]! <= box.max[k]! + 1e-6,
      ) && cad.distanceToPoint(face, p) <= 1e-6
    );
  });
}

// ---- hidden faces kept on disk: per pair of bodies, by what each body is (its faces' names,
// points and areas), so a new process counts only the pairs a change touched ----
let pairDir: string | null = null;
let pairs: Map<string, string[]> | null = null;
let pairsDirty = false;
const PAIR_FILE = "hidden-pairs.json";
const PAIR_MAX = 20000;

/** The folder the build store keeps (null: counts kept in memory only). Set by the builder. */
export function setHiddenStore(dir: string | null): void {
  if (dir === pairDir) return;
  pairDir = dir;
  pairs = null;
}

function pairMap(): Map<string, string[]> | null {
  if (!pairDir) return null;
  if (pairs) return pairs;
  pairs = new Map();
  try {
    const j = JSON.parse(
      fs.readFileSync(path.join(pairDir, PAIR_FILE), "utf8"),
    ) as { version: string; pairs: [string, string[]][] };
    if (j.version === BUILD_STORE_VERSION) pairs = new Map(j.pairs);
  } catch {
    // no file yet, or unreadable: counted again
  }
  return pairs;
}

function savePairs(): void {
  if (!pairDir || !pairs || !pairsDirty) return;
  try {
    fs.mkdirSync(pairDir, { recursive: true });
    // the newest last: a full map drops the oldest pairs
    const list = [...pairs].slice(-PAIR_MAX);
    fs.writeFileSync(
      path.join(pairDir, PAIR_FILE),
      JSON.stringify({ version: BUILD_STORE_VERSION, pairs: list }),
    );
    pairsDirty = false;
  } catch {
    // a store that cannot be written: kept in memory
  }
}

/** What a body is, for the pair store: its faces' names, points and areas. */
const bodySigs = new WeakMap<Part, string>();
function bodySig(p: Part): string {
  const had = bodySigs.get(p);
  if (had) return had;
  const r = (v: number) => Math.round(v * 1e7);
  const s = createHash("sha1")
    .update(
      JSON.stringify(
        p
          .faces({})
          .items.map((f) => [
            f.name,
            ...f.centre.map(r),
            Math.round(f.area * 1e10),
          ]),
      ),
    )
    .digest("hex")
    .slice(0, 24);
  bodySigs.set(p, s);
  return s;
}

/** Each body's mesh index for the cheap inside test (by part; a changed part is a new part). */
const meshIndexes = new WeakMap<Part, MeshIndex>();
/** The chord of the prefilter's mesh (m): coarse, the band round the surface goes to the exact test. */
const PREFILTER_CHORD = 0.0001;
/** Points tested in this process: by the mesh alone, by the exact test (for the union's line). */
export const insideStats = { mesh: 0, exact: 0 };
/** Bodies whose mesh is not closed (every point of theirs goes to the exact test). */
const unsoundMeshes: string[] = [];

function meshIndexOf(b: Part): MeshIndex {
  const had = meshIndexes.get(b);
  if (had) return had;
  let idx: MeshIndex;
  try {
    const m = b.mesh(PREFILTER_CHORD, 0.5);
    // the mesh lies within its chord of a curved face; a flat face's triangles lie on it: within
    // 1 µm a point is on the face (a contact), as the exact test's own contact rule
    const near = 3 * PREFILTER_CHORD + 2e-6;
    idx = meshIndex(m, near, { band: 4e-6, on: 1e-6 });
  } catch {
    idx = { sound: false, near: 0, side: () => "unknown" };
  }
  if (!idx.sound) unsoundMeshes.push(b.names()[0]?.split(":")[0] ?? b.id);
  meshIndexes.set(b, idx);
  return idx;
}

/**
 * Inside `b` for each point: the mesh tells points away from the surface and points on its flat
 * faces, the exact test the rest. `strict`: a point on a face of `b` counts as not inside (else
 * as inside: inside or on). Call inside a library scope.
 */
function insideBody(b: Part, ps: Vec3[], strict: boolean): boolean[] {
  const idx = meshIndexOf(b);
  const out = ps.map(() => false);
  const ask: number[] = [];
  ps.forEach((p, k) => {
    const s = idx.side(p);
    if (s === "unknown") ask.push(k);
    else out[k] = s === "inside" || (s === "on" && !strict);
  });
  insideStats.mesh += ps.length - ask.length;
  insideStats.exact += ask.length;
  if (ask.length) {
    const ins = b.cad.insideAll(
      b.shape,
      ask.map((k) => ps[k]!),
    );
    ask.forEach((k, q) => {
      out[k] = !!ins[q] && !(strict && onFaceOf(b, ps[k]!));
    });
  }
  return out;
}

/** The names of `a`'s faces whose point lies inside `b` (a face hidden inside an overlap). */
function hiddenIn(a: Part, b: Part, bb: Box): string[] {
  const inBox = (p: Vec3) =>
    [0, 1, 2].every((k) => p[k]! >= bb.min[k]! && p[k]! <= bb.max[k]!);
  const out: string[] = [];
  const fs = a.faces({}).items.filter((f) => inBox(f.point));
  if (!fs.length) return out;
  const sc = b.cad.scope();
  try {
    sc.run(() => {
      // strictly inside: a point on one of b's faces (a contact) is not hidden
      const ins = insideBody(
        b,
        fs.map((f) => f.point),
        true,
      );
      fs.forEach((f, k) => {
        if (ins[k]) out.push(f.name);
      });
    });
  } finally {
    sc.free();
  }
  return out;
}

/**
 * The default union: no join. Every input stays a separate closed body in one part (a group),
 * with its names, faces and measures. Stated welds (`into`) and `union: [[...]]` groups join
 * only the parts they name. A part whose box stands apart from the others is welded toward the
 * nearest within `weld`, else kept apart and said. Faces hidden inside overlaps are counted.
 */
function separateBodies(
  a: EvalArgs<unknown>,
  parts: Part[],
  own: (i: number) => Part,
  mine: () => Part[],
  weld: number,
  welds: string[],
  report: (
    who: string,
    r: { face: string; into: string; gap: number; by: number }[],
  ) => void,
): Part {
  const t0 = performance.now();
  const P = a.params as unknown as UnionSpec;
  const ids = a.op.inputs;
  const n = parts.length;
  const src = a.inputs.map((x) => (x.value instanceof Part ? x.value : null));
  const changed = parts.map(() => false);
  // stated welds changed their parts
  for (const w of P.into ?? []) changed[ids.indexOf(w.part)] = true;
  const up = parts.map((_, i) => i);
  const find = (i: number): number =>
    up[i] === i ? i : (up[i] = find(up[i]!));
  const unite = (i: number, j: number) => {
    up[find(i)] = find(j);
  };
  for (const w of P.into ?? []) unite(ids.indexOf(w.part), ids.indexOf(w.into));
  if (Array.isArray(P.union))
    for (const g of P.union)
      for (const x of g.slice(1)) unite(ids.indexOf(g[0]!), ids.indexOf(x));
  // parts apart from every other (by box): welded toward the nearest within `weld`
  const boxes = parts.map((p) => p.box());
  const apart: string[] = [];
  for (const x of apartByBox(boxes)) {
    if (weld > 0 && x.gap <= weld) {
      let r: { face: string; into: string; gap: number; by: number }[] = [];
      try {
        r = own(x.i).weldInto(
          parts[x.nearest]!,
          weld,
          weld,
          `${a.op.id}_${ids[x.i]}`,
        );
      } catch {
        r = [];
      }
      if (r.length) {
        report(ids[x.i]!, r);
        changed[x.i] = true;
        boxes[x.i] = parts[x.i]!.box();
        continue;
      }
    }
    apart.push(
      `"${ids[x.i]}" stands ${(x.gap * 1000).toFixed(2)} mm from every other body (nearest "${ids[x.nearest]}")`,
    );
  }
  // the named joins: each group of parts joined into one body
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++)
    groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  const bodies: { part: Part; members: number[] }[] = [];
  const joined: string[] = [];
  for (const members of groups.values()) {
    let head = parts[members[0]!]!;
    if (members.length > 1) {
      try {
        head = own(members[0]!);
        head.joinMany(members.slice(1).map((k) => own(k)));
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        throw new FormError(
          "union.join",
          `union "${a.op.id}": joining ${members.map((k) => `"${ids[k]}"`).join(", ")} (a stated weld or group) failed: ${why.split(" Where:")[0]}`,
          members
            .map(
              (k) =>
                `"${ids[k]}" spans ${fmtP(boxes[k]!.min)} to ${fmtP(boxes[k]!.max)} m`,
            )
            .join("; "),
          "move them into clear overlap (at least 0.0001 m), or leave them out of the weld: separate bodies need no join",
        );
      }
      joined.push(members.map((k) => ids[k]).join(" + "));
    }
    bodies.push({ part: head, members });
  }
  // faces hidden inside an overlap: a face whose point lies inside another body
  const bb = bodies.map((b) =>
    b.members.length === 1 ? boxes[b.members[0]!]! : b.part.box(),
  );
  const hidden = bodies.map(() => new Set<string>());
  const st0 = { ...insideStats };
  const th = performance.now();
  let fromStore = 0;
  let counted = 0;
  for (let i = 0; i < bodies.length; i++)
    for (let j = 0; j < bodies.length; j++) {
      if (i === j || boxGapOf(bb[i]!, bb[j]!) > 0) continue;
      const one = (b: { members: number[] }) =>
        b.members.length === 1 && !changed[b.members[0]!]
          ? src[b.members[0]!]
          : null;
      const si = one(bodies[i]!);
      const sj = one(bodies[j]!);
      let names = si && sj ? hiddenCache.get(si)?.get(sj) : undefined;
      const store = pairMap();
      const key = store
        ? `${bodySig(bodies[i]!.part)}|${bodySig(bodies[j]!.part)}`
        : "";
      if (!names && store) {
        names = store.get(key);
        if (names) {
          // used again: kept among the newest
          store.delete(key);
          store.set(key, names);
          pairsDirty = true;
          fromStore++;
        }
      }
      if (!names) {
        names = hiddenIn(bodies[i]!.part, bodies[j]!.part, bb[j]!);
        if (store) {
          store.set(key, names);
          pairsDirty = true;
        }
        counted++;
        if (si && sj) {
          const m = hiddenCache.get(si) ?? new WeakMap<Part, string[]>();
          m.set(sj, names);
          hiddenCache.set(si, m);
        }
      }
      for (const x of names) hidden[i]!.add(x);
    }
  const byMesh = insideStats.mesh - st0.mesh;
  const byExact = insideStats.exact - st0.exact;
  savePairs();
  const unsound = unsoundMeshes.splice(0);
  const countLine = `counted in ${((performance.now() - th) / 1000).toFixed(1)} s (${counted} pair(s) counted, ${fromStore} read from the store; ${byMesh + byExact} point(s): ${byMesh} told by the mesh, ${byExact} by the exact test${unsound.length ? `; mesh not closed, every point exact: ${unsound.slice(0, 4).join(", ")}` : ""})`;
  const buried: string[] = [];
  const sunk: string[] = [];
  const counts: string[] = [];
  const mostly: string[] = [];
  let hiddenAll = 0;
  bodies.forEach((b, i) => {
    const all = b.part.faces({}).items.length;
    const h = hidden[i]!.size;
    hiddenAll += h;
    if (h) counts.push(`${ids[b.members[0]!]} ${h}`);
    // most of its faces inside the others, not all: how much shows
    if (all && h < all && h * 2 >= all)
      mostly.push(`${ids[b.members[0]!]} ${all - h} of ${all}`);
    // one point per face tells hidden faces, not a hidden body (a face can stand out away from
    // its point): a body with every face's point hidden is buried when every edge's middle is
    // inside or on the others too, else named for a look
    if (all && h === all) {
      // how much of its surface shows: area-weighted points over its whole surface (a point per
      // face misses a shaft whose one side face stands out of a housing past its middle)
      const near = bodies
        .map((o, k) => ({ o, k }))
        .filter(({ k }) => k !== i && boxGapOf(bb[i]!, bb[k]!) <= 1e-6);
      const cover = surfaceCover(
        b.part,
        near.map(({ o }) => ({ part: o.part, name: ids[o.members[0]!]! })),
      );
      const name = ids[b.members[0]!]!;
      if (cover.shows >= 0.5) return;
      if (cover.shows > 0.005) {
        mostly.push(
          `${name} ${Math.max(1, Math.round(cover.shows * 100))} % of its surface${cover.by ? ` (most of the rest inside "${cover.by}")` : ""}`,
        );
        return;
      }
      if (cover.shows <= 0.005)
        sunk.push(
          buriedLine(
            name,
            bb[i]!,
            bb.reduce(
              (s, x, k) =>
                k === i
                  ? s
                  : {
                      min: s.min.map((v, q) => Math.min(v, x.min[q]!)) as Vec3,
                      max: s.max.map((v, q) => Math.max(v, x.max[q]!)) as Vec3,
                    },
              {
                min: [Infinity, Infinity, Infinity] as Vec3,
                max: [-Infinity, -Infinity, -Infinity] as Vec3,
              },
            ),
            { by: cover.by, shows: cover.shows },
          ),
        );
    }
  });
  const g = Part.group(
    bodies.map((b) => b.part),
    parts[0]!.id,
  );
  for (const p of mine()) p.dispose();
  weldsOf.set(g, welds);
  for (const l of sunk) addRefLine(g, l);
  counts.sort(
    (x, y) => Number(y.split(" ").pop()) - Number(x.split(" ").pop()),
  );
  addRefLine(
    g,
    `union "${a.op.id}": ${bodies.length} separate closed bodies, not joined (an asset needs no join: overlapping bodies are kept whole)${joined.length ? `; joined as stated: ${joined.join("; ")}` : ""}; ${hiddenAll} face(s) hidden inside overlaps${counts.length ? ` (${counts.slice(0, 6).join(", ")}${counts.length > 6 ? ", ..." : ""})` : ""}, ${countLine}${buried.length ? `; every face of ${buried.slice(0, 6).join(", ")}${buried.length > 6 ? ", ..." : ""} has its point inside another body (look whether it shows)` : ""}${mostly.length ? `; mostly inside the others, faces that show: ${mostly.slice(0, 6).join(", ")}${mostly.length > 6 ? ", ..." : ""} (look whether it shows)` : ""}${apart.length ? `; apart, kept as their own bodies: ${apart.slice(0, 4).join("; ")}${apart.length > 4 ? "; ..." : ""} (give weld, or move it into contact)` : ""}; ${((performance.now() - t0) / 1000).toFixed(1)} s. Give union: "all" to join every body into one solid (a join of all of them), or welds by name (into, or union: [["a", "b"]])`,
  );
  return g;
}

function buildUnion(a: EvalArgs<unknown>, sp: Space): Part {
  if (a.inputs.length < 2)
    throw new FormError(
      "union.inputs",
      `union "${a.op.id}" needs two or more inputs; it has ${a.inputs.length}.`,
      "",
      'give inputs: ["<part a>", "<part b>", ...]',
    );
  const P = a.params as unknown as UnionSpec;
  const weld = P.weld ?? 0;
  if (!(weld >= 0 && weld <= 0.01))
    throw new FormError(
      "union.weld",
      `union "${a.op.id}": weld ${fmt(weld)} m is outside 0 to 0.01 m.`,
      "",
      "give weld in metres, for example 0.0005",
    );
  const mode = P.union;
  if (
    mode !== undefined &&
    mode !== "all" &&
    !(
      Array.isArray(mode) &&
      mode.every(
        (g) =>
          Array.isArray(g) &&
          g.length >= 2 &&
          g.every((x) => a.op.inputs.includes(x)),
      )
    )
  )
    throw new FormError(
      "union.union",
      `union "${a.op.id}": union must be "all" or a list of groups of two or more of its inputs.`,
      `inputs ${JSON.stringify(a.op.inputs)}`,
      `leave it out to keep the bodies separate; give union: "all" to join every body, or union: [["${a.op.inputs[0] ?? "a"}", "${a.op.inputs[1] ?? "b"}"]] to join only those`,
    );
  const welds: string[] = [];
  const mm = (v: number) => `${(v * 1000).toFixed(2)} mm`;
  const report = (
    who: string,
    r: { face: string; into: string; gap: number; by: number }[],
  ) => {
    for (const x of r)
      welds.push(
        `${who} extended ${mm(x.by)} into ${x.into.split(":")[0]} (gap ${mm(Math.max(0, x.gap))}, face ${x.face})`,
      );
  };
  // separate bodies (the default): the inputs as they are, copied only where a weld or a named
  // join changes them
  const direct = mode !== "all" && !sp.mx;
  const parts = a.inputs.map((x, k) =>
    direct && x.value instanceof Part ? x.value : inputIn(a, k, sp),
  );
  const owned = parts.map((p, k) => p !== a.inputs[k]!.value);
  const own = (i: number): Part => {
    if (!owned[i]) {
      parts[i] = parts[i]!.copy({ measures: true });
      owned[i] = true;
    }
    return parts[i]!;
  };
  const mine = () => parts.filter((_, k) => owned[k]);
  try {
    return buildUnionOf(a, P, mode, parts, own, mine, weld, welds, report);
  } catch (e) {
    for (const p of mine())
      try {
        p.dispose();
      } catch {
        // already used up by a join
      }
    throw e;
  }
}

function buildUnionOf(
  a: EvalArgs<unknown>,
  P: UnionSpec,
  mode: UnionSpec["union"],
  parts: Part[],
  own: (i: number) => Part,
  mine: () => Part[],
  weld: number,
  welds: string[],
  report: (
    who: string,
    r: { face: string; into: string; gap: number; by: number }[],
  ) => void,
): Part {
  const mm = (v: number) => `${(v * 1000).toFixed(2)} mm`;
  {
    // stated welds first: { part, into, by } extends that part's facing sides into the other
    for (const w of P.into ?? []) {
      const i = a.op.inputs.indexOf(w.part);
      const j = a.op.inputs.indexOf(w.into);
      if (i < 0 || j < 0 || !(w.by > 0))
        throw new FormError(
          "union.into",
          `union "${a.op.id}": into needs two of its inputs and by above 0.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          `give into: [{ part: "${a.op.inputs[1] ?? "a"}", into: "${a.op.inputs[0] ?? "b"}", by: 0.0005 }]`,
        );
      const r = own(i).weldInto(
        parts[j]!,
        w.gap ?? Math.max(weld, w.by),
        w.by,
        `${a.op.id}_${w.part}`,
      );
      if (!r.length)
        throw new FormError(
          "union.into",
          `union "${a.op.id}": "${w.part}" has no flat side facing "${w.into}" within ${fmt(w.gap ?? Math.max(weld, w.by))} m.`,
          `"${w.part}" spans ${fmtP(parts[i].measure().bounds.min)} to ${fmtP(parts[i].measure().bounds.max)} m`,
          "give a larger gap, or move the part",
        );
      report(w.part, r);
    }
    if (mode !== "all")
      return separateBodies(a, parts, own, mine, weld, welds, report);
    const t0 = performance.now();
    const allLine = (p: Part) =>
      addRefLine(
        p,
        `union "${a.op.id}": all ${parts.length} parts joined into one solid (union: "all") in ${((performance.now() - t0) / 1000).toFixed(1)} s; leave union out to keep them as separate bodies (no join: a late change then costs only the changed body)`,
      );
    let acc = parts[0];
    const boxes = parts.map((p) => p.measure().bounds);
    const buried: string[] = [];
    // every part in one library call: one intersection pass and one validity check instead
    // of a chain that checks and keeps every partial result; when it is refused (parts that do
    // not touch, an invalid result), the chain below names the parts and welds gaps
    if ((parts.length > 2 && P.chain !== true) || P.chain === false) {
      try {
        const shares = acc.joinMany(parts.slice(1));
        const all = acc.measure().bounds;
        const partly: string[] = [];
        shares.forEach((s, k) => {
          // no face of it left (under 0.2 % of its area): it lies inside the others
          if (s < 0.002)
            buried.push(
              buriedLine(a.op.inputs[k + 1]!, boxes[k + 1]!, all, {
                by: coverByBox(boxes, k + 1, a.op.inputs),
                shows: s,
              }),
            );
          // most of its faces gone inside the others: how much is left
          else if (s < 0.5)
            partly.push(
              `"${a.op.inputs[k + 1]}" ${Math.max(1, Math.round(s * 100))} %`,
            );
        });
        if (partly.length)
          buried.push(
            `note: mostly inside the other parts, the share of its faces left after the join: ${partly.slice(0, 8).join(", ")}${partly.length > 8 ? ", ..." : ""} (look whether it shows)`,
          );
        weldsOf.set(acc, welds);
        for (const l of buried) addRefLine(acc, l);
        allLine(acc);
        return acc;
      } catch (e) {
        if (
          P.chain === false ||
          !(
            e instanceof KernelError &&
            (e.code === "boolean.pieces" || e.code === "boolean.failed")
          )
        )
          throw e;
      }
    }
    const pending = parts
      .slice(1)
      .map((p, k) => ({ p, ref: a.op.inputs[k + 1], welded: false }));
    // join in any order that keeps one piece: a part may touch only a later one
    const invalid = new Map<string, string>();
    let progress = true;
    while (pending.length && progress) {
      progress = false;
      for (let k = 0; k < pending.length; k++) {
        const c = pending[k];
        // a refused join leaves `acc` as it was (the kernel checks before it adopts the result)
        try {
          const before = acc.measure().volume;
          const own = c.p.measure();
          acc.join(c.p.copy());
          // every join leaves its partial results in the joined part's scope: kept small
          if (acc.scope.size > 200_000) {
            const fresh = acc.compact();
            acc.dispose();
            acc = fresh;
            parts[0] = fresh;
          }
          const gained = acc.measure().volume - before;
          if (own.volume > 1e-12 && gained < own.volume * 0.002)
            buried.push(
              buriedLine(c.ref, own.bounds, acc.measure().bounds, {
                by: coverByBox(boxes, a.op.inputs.indexOf(c.ref!), a.op.inputs),
              }),
            );
          else if (own.volume > 1e-12 && gained < own.volume * 0.5)
            buried.push(
              `note: "${c.ref}" lies mostly inside the other parts: ${Math.max(1, Math.round((gained / own.volume) * 100))} % of its volume stands outside them (look whether it shows)`,
            );
          c.p.dispose();
          pending.splice(k, 1);
          k--;
          progress = true;
        } catch (e) {
          // an invalid result is retried after more parts are joined, then refused by name
          if (!(
            e instanceof KernelError &&
            (e.code === "boolean.pieces" || e.code === "boolean.failed")
          ))
            throw e;
          if (e.code === "boolean.failed") invalid.set(c.ref, e.message);
          else invalid.delete(c.ref);
        }
      }
      // parts that do not touch: extended over a gap of at most `weld` into what is joined
      if (!progress && weld > 0)
        for (const c of pending) {
          if (c.welded) continue;
          c.welded = true;
          const r = c.p.weldInto(acc, weld, weld, `${a.op.id}_${c.ref}`);
          if (r.length) {
            report(c.ref, r);
            progress = true;
          }
        }
    }
    weldsOf.set(acc, welds);
    for (const l of buried) addRefLine(acc, l);
    if (!pending.length) allLine(acc);
    if (pending.length) {
      const b = acc.measure().bounds;
      const far = pending.map((c) => {
        const pb = c.p.measure().bounds;
        return `"${c.ref}" spans ${fmtP(pb.min)} to ${fmtP(pb.max)} m`;
      });
      // which body each stands nearest, and the gap: the move or the join that closes it
      const near = pending.map((c) => {
        const gap = acc.cad.distance(c.p.shape, acc.shape);
        const pb = c.p.measure().bounds;
        const boxGap = (k: number) => {
          const q = boxes[k]!;
          let s = 0;
          for (let i = 0; i < 3; i++) {
            const d = Math.max(
              q.min[i]! - pb.max[i]!,
              pb.min[i]! - q.max[i]!,
              0,
            );
            s += d * d;
          }
          return Math.sqrt(s);
        };
        const others = a.op.inputs
          .map((ref, k) => ({ ref, k }))
          .filter(
            (x) => x.ref !== c.ref && !pending.some((p) => p.ref === x.ref),
          )
          .sort((x, y) => boxGap(x.k) - boxGap(y.k));
        const to = others[0]?.ref ?? a.op.inputs[0]!;
        return `"${c.ref}" stands ${mm(gap)} from the rest, nearest "${to}": give join: "${to}" on "${c.ref}" (extends its sides facing "${to}" over the gap), or move it ${mm(gap)} toward it`;
      });
      for (const c of pending) c.p.dispose();
      const bad = pending.filter((c) => invalid.has(c.ref));
      if (bad.length)
        throw new FormError(
          "union.invalid",
          `union "${a.op.id}": joining ${bad.map((c) => `"${c.ref}"`).join(", ")} makes an invalid solid.`,
          `${invalid.get(bad[0]!.ref)}; ${far.join("; ")}`,
          "move it so its faces do not just touch the others (overlap by at least 0.0001 m), or keep it as a separate part",
        );
      throw new FormError(
        "union.touch",
        `union "${a.op.id}": ${pending.map((c) => `"${c.ref}"`).join(", ")} ${pending.length > 1 ? "do" : "does"} not touch the rest. ${near.join("; ")}.`,
        `the joined part spans ${fmtP(b.min)} to ${fmtP(b.max)} m; ${far.join("; ")}`,
        weld > 0
          ? `no flat side of ${pending.map((c) => `"${c.ref}"`).join(", ")} faces the rest within weld ${fmt(weld)} m; move it into contact, give a larger weld, or keep it as a separate part`
          : "give weld: 0.0005 (metres a gap may be closed), move each into contact (overlap by at least 0.0001 m), or keep it as a separate part",
      );
    }
    return acc;
  }
}

function buildMirror(a: EvalArgs<unknown>, sp: Space): Part {
  const src = inputIn(a, 0, sp);
  return guarded([src], () => {
    const other = inputIn(a, 0, sp.mx ? SPACES.src : SPACES.mir);
    relabel(other, (_i, _op, role) => `${role}.m`);
    const b = src.measure().bounds;
    try {
      src.join(other);
    } catch (e) {
      other.dispose();
      if (e instanceof KernelError && e.code === "boolean.pieces")
        throw new FormError(
          "mirror.touch",
          `mirror "${a.op.id}": the half and its mirror do not touch.`,
          `the half spans x ${fmt(b.min[0])} to ${fmt(b.max[0])} m`,
          "extend the half to x = 0 (overlap by at least 0.0001 m)",
        );
      throw e;
    }
    return src;
  });
}

// ---------- the kinds map ----------

/** The form operation kinds for a document evaluator (merge with `exactEvaluator(cad).kinds`). */
export function formKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  const P = <T>(a: A) => a.params as unknown as T;
  const make = (
    _a: A,
    fn: (sp: Space) => { part: Part; joins: string[] },
  ): EvalOutput<Part> => {
    const r = fn(SPACES.src);
    return finishPart(r.part, (sp) => fn(sp).part, r.joins);
  };
  return {
    body: (a: A) => {
      const r = make(a, (sp) => ({
        part: buildBody(cad, a.op.id, P<BodySpec>(a), sp),
        joins: [],
      }));
      for (const l of bodyLines(a.op.id, P<BodySpec>(a), r.value))
        addRefLine(r.value, l);
      return r;
    },
    bar: (a: A) => make(a, (sp) => buildBar(cad, a, P<BarSpec>(a), sp)),
    stack: (a: A) => make(a, (sp) => buildStack(cad, a, P<StackSpec>(a), sp)),
    union: (a: A) =>
      make(a, (sp) => ({ part: buildUnion(a, sp), joins: [...a.op.inputs] })),
    mirror: (a: A) =>
      make(a, (sp) => ({ part: buildMirror(a, sp), joins: [a.op.inputs[0]] })),
  } satisfies Record<string, (a: A) => EvalOutput<Part>>;
}

/** Help for the form kinds, one worked example each. */
export const FORMS_HELP = [
  "Form kinds (metres; sections drawn in their plane's 2D coordinates; faces named <step id>:<role>).",
  'body: sections along a length. { along: "z", stations: [{ at: 0, name: "a", section: { rect: [0.04, 0.03] } }, { at: 0.12, name: "b", section: { rect: [0.03, 0.02], centre: [0, 0.004] } }] }. along x, y, z draws sections in the left, top, front plane (section x, y run along -Z, +Y for x; +X, -Z for y; +X, +Y for z; the reply says it); along { spine: [[x,y,z], ...] } draws them square to the spine (x across the spine\'s plane). Straight between stations; smooth: true for one smooth surface. Sections may differ in point count. Faces: <a>-<b>.<side> per span, start, end. All stations circles: a round body, one true cylinder or cone face <id>:round (shown at a 0.0002 m chord), ends end_a and end_b; groove_rings, teeth and knurl go round it.',
  'bar: a section along a path. { section: { rect: [0.02, 0.022], corner: { fillet: 0.004 } }, path: { points: [[0,0,0], [0,0,0.2], [0,0.1,0.25]], radius: 0.03 }, start: { into: "grip:s1-s2.top", blend: 0.003 }, end: "cap" }. Section x runs across the path\'s plane, y in it. An end with into flows into that face of an input and joins it. Faces: <side>.leg<k> and <side>.bend<k>, start, end.',
  'stack: housings joined in one step. { blocks: [{ name: "base", outline: { rect: [0.3, 0.05] }, plane: "left", depth: 0.04 }, { name: "top", outline: { rect: [0.1, 0.03] }, depth: 0.03, seat: "base.top" }, { name: "boss", on: "top.top", outline: { circle: { center: [0, 0], radius: 0.008 } }, height: 0.005 }] }. seat moves a plane-drawn block onto a face; on draws it on the face (offset [across, up]). Faces: <block>.<side>, <block>.start, <block>.end.',
  'union: inputs ["a", "b", "c"] gathered into one part of separate closed bodies (not joined: an asset needs no join; overlaps allowed, the reply counts the hidden faces); names keep their source step. A finish on it finishes each body alone; a later change rebuilds only that body. A statement after the union works on the body whose faces it names. Joins only where stated: into: [{ part: "b", into: "a", by: 0.0005 }] (a weld), union: [["a", "b"]] (those joined into one body), union: "all" (every body joined into one solid; costs a join of all of them, said in the reply).',
  "mirror: input 0 (a form step) mirrored across X = 0 and joined to it; mirrored faces end in .m.",
].join("\n");
