// A turned body in one statement: a profile of stations along an axis, each segment between two
// stations round (a true cylinder or cone face) or faceted with N flats, with chamfered or
// stepped ends, solid or bored.
//
//   turned {
//     axis: [A, B],                     // two points (metres, or picture points)
//     stations: [{ at, d } | { at, r }],// at: metres from A toward B, or a picture point (taken
//                                       // onto the axis); d a diameter, r a radius (numbers or
//                                       // picture spans: a span across the body is its diameter)
//     segments?: [{ facets?, turn?, ends?, bore? } | null],  // per segment k, in order
//     bore?: { d } | { r }              // the whole body hollow
//   }
//
// Two stations at the same `at` make a step (a flat ring between two segments). Segment k runs
// between the k-th pair of stations that lie apart. `facets: N` makes the segment an N-sided
// prism whose stated size is across the flats; `turn` turns it (degrees; default a flat on top).
// `ends: { chamfer, chamfer_a, chamfer_b, step: [inset, length], step_a, step_b }`.
// Angle 0 round the axis points up (+Y; +Z when the axis is vertical); the reply says where 90
// points. Faces (stated in the reply): <id>:seg<k>.round, <id>:seg<k>.flat<j>,
// <id>:seg<k>.end_a / end_b (the segment's end rings or caps), seg<k>.chamfer_a / chamfer_b
// (.<j> on a faceted one), seg<k>.step_a / step_b, seg<k>.shoulder_a / shoulder_b, and
// seg<k>.bore (or <id>:bore for the whole body).

import type { Cad, Frame, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt, fmtP } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { CircleSpec, LoopSpec, V2 } from "../kernel/exact/section.ts";
import { addRefLine } from "./refs.ts";

export interface TurnedStation {
  at: number | Vec3;
  d?: number;
  r?: number;
}

export interface TurnedEnds {
  chamfer?: number;
  chamfer_a?: number;
  chamfer_b?: number;
  /** [inset, length]: the end is `inset` smaller in radius over `length`. */
  step?: [number, number];
  step_a?: [number, number];
  step_b?: [number, number];
}

export interface TurnedSegment {
  facets?: number;
  turn?: number;
  ends?: TurnedEnds;
  /** A hollow segment; `core` (a diameter) keeps a round core through it (a barrel inside a sleeve). */
  bore?: { d?: number; r?: number; core?: number };
}

export interface TurnedSpec {
  axis: [Vec3, Vec3];
  stations: TurnedStation[];
  segments?: (TurnedSegment | null)[];
  bore?: { d?: number; r?: number };
}

/** The axis of a turned body, kept per library instance and body id for features round it. */
export interface TurnedAxis {
  /** Start point, unit direction, length (metres). */
  a: Vec3;
  u: Vec3;
  length: number;
  /** Unit direction of angle 0 and of angle 90. */
  up: Vec3;
  side: Vec3;
  /** Per segment: start and end along the axis, radii, flats (0 for round). */
  segs: { s0: number; s1: number; r0: number; r1: number; facets: number }[];
}

const axes = new WeakMap<Cad, Map<string, TurnedAxis>>();

/** The axis of turned body `id` built on this library instance, if any. */
export function turnedAxis(cad: Cad, id: string): TurnedAxis | undefined {
  return axes.get(cad)?.get(id);
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addk = (a: Vec3, b: Vec3, k: number): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mm = (v: number) => `${(v * 1000).toFixed(1)} mm`;

/** Up for an axis: +Y made square to it; +Z when the axis runs along Y. */
export function upFor(u: Vec3): Vec3 {
  const w: Vec3 = Math.abs(u[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
  return unit(sub(w, [u[0] * dot(w, u), u[1] * dot(w, u), u[2] * dot(w, u)]));
}

/** A world direction as words: the largest axis ("+Y"), or its numbers. */
export function dirWord(v: Vec3): string {
  const k = [0, 1, 2].reduce(
    (b, i) => (Math.abs(v[i]!) > Math.abs(v[b]!) ? i : b),
    0,
  );
  if (Math.abs(v[k]!) > 0.999) return `${v[k]! > 0 ? "+" : "-"}${"XYZ"[k]}`;
  return `(${v.map((x) => x.toFixed(3)).join(", ")})`;
}

function bad(id: string, cause: string, where: string, retry: string): never {
  throw new KernelError(
    "turned.spec",
    `turned "${id}": ${cause}`,
    where,
    retry,
  );
}

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number");

/** A piece of a segment: a ruled loft from (s0, r0) to (s1, r1) of the segment's section. */
interface Piece {
  s0: number;
  s1: number;
  r0: number;
  r1: number;
  role: string;
}

function radiusOf(
  id: string,
  v: { d?: number; r?: number },
  what: string,
): number {
  const r =
    typeof v.r === "number" ? v.r : typeof v.d === "number" ? v.d / 2 : NaN;
  if (!(r > 0))
    bad(
      id,
      `${what} has no size (d ${JSON.stringify(v.d)}, r ${JSON.stringify(v.r)}).`,
      "",
      "give d (the diameter, or a picture span across the body) or r (the radius) in metres",
    );
  return r;
}

export function buildTurned(cad: Cad, id: string, spec: TurnedSpec): Part {
  if (!spec || !Array.isArray(spec.axis) || spec.axis.length !== 2)
    bad(
      id,
      "no axis.",
      "",
      "give axis: [[x, y, z], [x, y, z]] (two points in metres, or two picture points { point, view, on })",
    );
  const [A, B] = spec.axis;
  if (!isVec3(A) || !isVec3(B))
    bad(
      id,
      `axis ${JSON.stringify(spec.axis)} is not two points.`,
      "",
      "give axis: [[0, 0, 0], [0, 0, 0.3]]",
    );
  const L = len(sub(B, A));
  if (!(L > 1e-6))
    bad(
      id,
      "the axis' two points are the same.",
      fmtP(A),
      "give two points apart along the body",
    );
  const u = unit(sub(B, A));
  const up = upFor(u);
  const side = cross(u, up);
  const st = spec.stations;
  if (!Array.isArray(st) || st.length < 2)
    bad(
      id,
      `needs at least two stations; it has ${Array.isArray(st) ? st.length : 0}.`,
      "",
      "give stations: [{ at: 0, d: 0.03 }, { at: 0.1, d: 0.03 }]",
    );
  const at = st.map((s, i) => {
    const v = s?.at;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (isVec3(v)) return dot(sub(v, A), u);
    return bad(
      id,
      `station ${i} has at ${JSON.stringify(v)}.`,
      "",
      "give at in metres from the axis' first point, or a picture point { point, view, on }",
    );
  });
  const rad = st.map((s, i) => radiusOf(id, s, `station ${i}`));
  for (let i = 1; i < at.length; i++)
    if (at[i]! < at[i - 1]! - 1e-5)
      bad(
        id,
        `station ${i} at ${fmt(at[i]!)} m comes before station ${i - 1} at ${fmt(at[i - 1]!)} m.`,
        `along the axis from ${fmtP(A)} m`,
        "list stations from the axis' first point on; two at the same place make a step",
      );
  // segments: pairs of stations that lie apart; a pair at one place is a step
  const segs: { s0: number; s1: number; r0: number; r1: number }[] = [];
  for (let i = 0; i + 1 < at.length; i++)
    if (at[i + 1]! - at[i]! > 1e-5)
      segs.push({ s0: at[i]!, s1: at[i + 1]!, r0: rad[i]!, r1: rad[i + 1]! });
  if (!segs.length)
    bad(
      id,
      "all stations lie at one place.",
      "",
      "give stations at least two places apart",
    );
  const opts = spec.segments ?? [];
  if (!Array.isArray(opts))
    bad(
      id,
      "segments must be a list (one entry per segment, null for a plain round one).",
      "",
      "give segments: [null, { facets: 6 }]",
    );
  if (opts.length > segs.length)
    bad(
      id,
      `${opts.length} segment entries for ${segs.length} segment(s).`,
      `segments run between stations that lie apart: ${segs.map((s, k) => `seg${k} ${fmt(s.s0)}..${fmt(s.s1)} m`).join(", ")}`,
      `give at most ${segs.length} entries`,
    );

  const frameAt = (s: number, turn: number): Frame => {
    const c = Math.cos((turn * Math.PI) / 180);
    const n = Math.sin((turn * Math.PI) / 180);
    // section x is angle `turn` round the axis; y is 90 degrees further
    const x = unit(addk([up[0] * c, up[1] * c, up[2] * c], side, n));
    return { origin: addk(A, u, s), normal: u, xDir: x };
  };
  const section = (r: number, facets: number): LoopSpec | CircleSpec => {
    if (!facets) return { circle: { center: [0, 0], radius: r } };
    // a flat centred on angle 0 (section x): corners at +-180/N
    const R = r / Math.cos(Math.PI / facets);
    const p = (k: number): V2 => {
      const a = ((2 * k - 1) * Math.PI) / facets;
      return [R * Math.cos(a), R * Math.sin(a)];
    };
    return {
      start: p(0),
      segments: Array.from({ length: facets }, (_, j) => ({
        to: p(j + 1),
        name: `f${j}`,
      })),
    };
  };

  const pieces: { piece: Piece; k: number; facets: number; turn: number }[] =
    [];
  const words: string[] = [];
  const faceNames: string[] = [];
  segs.forEach((g, k) => {
    const o = (opts[k] ?? {}) as TurnedSegment;
    const facets = o.facets === undefined ? 0 : Math.round(o.facets);
    if (facets !== 0 && !(facets >= 3 && facets <= 64))
      bad(
        id,
        `seg${k}: facets ${o.facets} is not 3 to 64.`,
        "",
        "give facets: 6 (hexagonal) or 8 (octagonal), or leave it out for round",
      );
    const turn = typeof o.turn === "number" ? o.turn : 0;
    const e = o.ends ?? {};
    const ca = e.chamfer_a ?? e.chamfer ?? 0;
    const cb = e.chamfer_b ?? e.chamfer ?? 0;
    const sa = e.step_a ?? e.step;
    const sb = e.step_b ?? e.step;
    const Lg = g.s1 - g.s0;
    const rAt = (s: number) => g.r0 + ((g.r1 - g.r0) * (s - g.s0)) / Lg;
    const list: Piece[] = [];
    let s0 = g.s0;
    let s1 = g.s1;
    const take = (v: number, what: string) => {
      if (!(v >= 0))
        bad(
          id,
          `seg${k}: ${what} ${v} is not a size.`,
          "",
          `give ${what} in metres`,
        );
      return v;
    };
    if (sa) {
      const [inset, l] = sa.map((v) => take(v, "step")) as [number, number];
      list.push({
        s0,
        s1: s0 + l,
        r0: rAt(s0) - inset,
        r1: rAt(s0 + l) - inset,
        role: "step_a",
      });
      s0 += l;
    }
    if (sb) {
      const [inset, l] = sb.map((v) => take(v, "step")) as [number, number];
      list.push({
        s0: s1 - l,
        s1,
        r0: rAt(s1 - l) - inset,
        r1: rAt(s1) - inset,
        role: "step_b",
      });
      s1 -= l;
    }
    if (take(ca, "chamfer") > 0) {
      list.push({
        s0,
        s1: s0 + ca,
        r0: rAt(s0) - ca,
        r1: rAt(s0 + ca),
        role: "chamfer_a",
      });
      s0 += ca;
    }
    if (take(cb, "chamfer") > 0) {
      list.push({
        s0: s1 - cb,
        s1,
        r0: rAt(s1 - cb),
        r1: rAt(s1) - cb,
        role: "chamfer_b",
      });
      s1 -= cb;
    }
    if (!(s1 - s0 > 1e-5))
      bad(
        id,
        `seg${k}: its ends (chamfers and steps) take ${fmt(Lg - (s1 - s0))} m of its ${fmt(Lg)} m.`,
        `seg${k} from ${fmt(g.s0)} to ${fmt(g.s1)} m along the axis`,
        `give ends that together stay under ${fmt(Lg * 0.9)} m`,
      );
    list.push({
      s0,
      s1,
      r0: rAt(s0),
      r1: rAt(s1),
      role: facets ? "flat" : "round",
    });
    for (const p of list)
      if (!(p.r0 > 1e-5 && p.r1 > 1e-5))
        bad(
          id,
          `seg${k}: its ${p.role} leaves a radius of ${fmt(Math.min(p.r0, p.r1))} m.`,
          `seg${k} radius ${fmt(g.r0)} to ${fmt(g.r1)} m`,
          "give a chamfer or step inset under the segment's radius",
        );
    list.sort((a, b) => a.s0 - b.s0);
    for (const p of list) pieces.push({ piece: p, k, facets, turn });
    const shape = facets
      ? `${facets} flats ${mm(2 * g.r0)}${g.r1 !== g.r0 ? ` to ${mm(2 * g.r1)}` : ""} across flats (${mm((2 * g.r0) / Math.cos(Math.PI / facets))} across corners)`
      : `round d ${mm(2 * g.r0)}${g.r1 !== g.r0 ? ` to ${mm(2 * g.r1)}` : ""}`;
    words.push(
      `seg${k} ${fmt(g.s0)}..${fmt(g.s1)} m ${shape}${ca || cb ? `, chamfer ${[ca, cb].map(mm).join(" / ")}` : ""}${sa || sb ? ", stepped ends" : ""}`,
    );
    const pre = `${id}:seg${k}`;
    faceNames.push(
      facets ? `${pre}.flat0..flat${facets - 1}` : `${pre}.round`,
      ...list
        .filter((p) => p.role !== "round" && p.role !== "flat")
        .map(
          (p) =>
            `${pre}.${p.role}${facets && p.role.startsWith("chamfer") ? ".<j>" : ""}`,
        ),
    );
  });

  // bores: per segment, or the whole body
  const bores: {
    s0: number;
    s1: number;
    r: number;
    name: string;
    core?: number;
  }[] = [];
  const minR = (k: number) =>
    Math.min(
      ...pieces
        .filter((p) => p.k === k)
        .flatMap((p) => [p.piece.r0, p.piece.r1]),
    );
  if (spec.bore) {
    const r = radiusOf(id, spec.bore, "bore");
    const lim = Math.min(...segs.map((_, k) => minR(k)));
    if (r >= lim - 2e-4)
      bad(
        id,
        `bore radius ${fmt(r)} m leaves no wall (the smallest radius is ${fmt(lim)} m).`,
        "",
        `give a bore radius under ${fmt(lim - 5e-4)} m`,
      );
    bores.push({
      s0: segs[0]!.s0 - 1e-3,
      s1: segs[segs.length - 1]!.s1 + 1e-3,
      r,
      name: "bore",
    });
  }
  segs.forEach((g, k) => {
    const b = (opts[k] ?? {})?.bore;
    if (!b) return;
    const r = radiusOf(id, b, `seg${k} bore`);
    const lim = minR(k);
    if (r >= lim - 2e-4)
      bad(
        id,
        `seg${k}: bore radius ${fmt(r)} m leaves no wall (its smallest radius is ${fmt(lim)} m).`,
        "",
        `give a bore radius under ${fmt(lim - 5e-4)} m`,
      );
    const core = (b as { core?: number }).core;
    if (core !== undefined && !(core > 0 && core / 2 < r - 2e-4))
      bad(
        id,
        `seg${k}: bore core ${JSON.stringify(core)} m does not fit inside a bore of ${fmt(2 * r)} m.`,
        "",
        `give core (a diameter) under ${fmt(2 * r - 5e-4)} m`,
      );
    const first = k === 0;
    const last = k === segs.length - 1;
    bores.push({
      s0: g.s0 - (first ? 1e-3 : 0),
      s1: g.s1 + (last ? 1e-3 : 0),
      r,
      name: `seg${k}.bore`,
      ...(core ? { core: core / 2 } : {}),
    });
  });

  const built: Part[] = [];
  const dispose = () => {
    for (const p of built)
      try {
        p.dispose();
      } catch {
        /* absorbed */
      }
  };
  try {
    for (const { piece: p, k, facets, turn } of pieces) {
      const g = segs[k]!;
      const q = Part.loft(cad, {
        id,
        sections: [
          { ...section(p.r0, facets), frame: frameAt(p.s0, turn) },
          { ...section(p.r1, facets), frame: frameAt(p.s1, turn) },
        ] as never,
        ruled: true,
      });
      const capName = (s: number) =>
        Math.abs(s - g.s0) < 1e-7
          ? "end_a"
          : Math.abs(s - g.s1) < 1e-7
            ? "end_b"
            : s - g.s0 < g.s1 - s
              ? "shoulder_a"
              : "shoulder_b";
      q.rename(
        (f) => {
          if (f.op !== id) return null;
          if (f.role === "cap.start") return `${id}:seg${k}.${capName(p.s0)}`;
          if (f.role === "cap.end") return `${id}:seg${k}.${capName(p.s1)}`;
          const j = /f(\d+)/.exec(f.role)?.[1];
          if (p.role === "flat") return `${id}:seg${k}.flat${j ?? 0}`;
          if (p.role === "round") return `${id}:seg${k}.round`;
          return `${id}:seg${k}.${p.role}${facets && j !== undefined ? `.${j}` : ""}`;
        },
        { merge: true },
      );
      built.push(q);
    }
    const body = built[0]!;
    for (let i = 1; i < built.length; i++) body.join(built[i]!);
    built.length = 1;
    for (const b of bores) {
      const t = Part.loft(cad, {
        id,
        sections: [
          { ...section(b.r, 0), frame: frameAt(b.s0, 0) },
          { ...section(b.r, 0), frame: frameAt(b.s1, 0) },
        ] as never,
        ruled: true,
      });
      t.rename(
        (f) =>
          f.op !== id
            ? null
            : f.role.startsWith("cap.")
              ? `${id}:${b.name}_end`
              : `${id}:${b.name}`,
        { merge: true },
      );
      body.cut(t);
      faceNames.push(`${id}:${b.name}`);
      if (b.core) {
        const k = b.name.replace(/\.bore$/, "");
        const c = Part.loft(cad, {
          id,
          sections: [
            { ...section(b.core, 0), frame: frameAt(b.s0, 0) },
            { ...section(b.core, 0), frame: frameAt(b.s1, 0) },
          ] as never,
          ruled: true,
        });
        c.rename(
          (f) =>
            f.op !== id
              ? null
              : f.role.startsWith("cap.")
                ? `${id}:${k}.core_end`
                : `${id}:${k}.core`,
          { merge: true },
        );
        body.join(c);
        faceNames.push(`${id}:${k}.core`);
      }
    }
    const m = body.measure();
    if (m.solids !== 1)
      bad(
        id,
        `the segments make ${m.solids} solids, not one.`,
        words.join("; "),
        "check that neighbouring segments touch (stations in order); a bore wider than its neighbour cuts the neighbour off: give the bore a core (bore: { d, core: <the neighbour's diameter> }) to keep a round core through it",
      );
    let map = axes.get(cad);
    if (!map) axes.set(cad, (map = new Map()));
    map.set(id, {
      a: A,
      u,
      length: L,
      up,
      side,
      segs: segs.map((g, k) => ({
        ...g,
        facets: pieces.find((p) => p.k === k)!.facets,
      })),
    });
    addRefLine(
      body,
      `turned: axis ${fmtP(A)} to ${fmtP(B)} m (${fmt(L)} m), at counts from the first point; angle 0 points ${dirWord(up)}, 90 points ${dirWord(side)}; ${segs.length} segment(s): ${words.join("; ")}`,
    );
    addRefLine(
      body,
      `faces: ${faceNames.join(", ")}; ends of a segment: seg<k>.end_a / end_b`,
    );
    return body;
  } catch (e) {
    dispose();
    throw e;
  }
}

export const TURNED_HELP =
  "turned: a turned body in one statement. { axis: [[0, 0, 0], [0, 0, 0.3]], stations: [{ at: 0, d: 0.03 }, { at: 0.1, d: 0.03 }, { at: 0.1, d: 0.04 }, { at: 0.14, d: 0.04 }], segments: [null, { facets: 6, ends: { chamfer: 0.002 } }] }. axis: two points (metres or picture points); at: metres from the first point, or a picture point taken onto the axis; d is a diameter (a picture span across the body), r a radius. Two stations at one place make a step. segments[k]: { facets: N (size across flats), turn: deg, ends: { chamfer | chamfer_a | chamfer_b: m, step | step_a | step_b: [inset, length] }, bore: { d, core? } (core: a round core kept through the bore, a barrel in a sleeve) }; bore on the body hollows it all. Faces: <id>:seg<k>.round, .flat<j>, .end_a, .end_b, .chamfer_a, .step_a, .shoulder_a, .bore; listed in the reply.";

/** The turned kind for a document evaluator. */
export function turnedKinds(cad: Cad) {
  return {
    turned: (a: EvalArgs<Part>): EvalOutput<Part> => {
      const p = buildTurned(cad, a.op.id, a.params as unknown as TurnedSpec);
      return { value: p, names: [...new Set(p.names())] };
    },
  };
}
