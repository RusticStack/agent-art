// Features on a round face, placed round its axis: lengthwise flutes and windows cut through a
// sleeve. A place round the axis is an angle (0 up, as the turned body's reply says) and a
// station: metres along a turned body's axis from its first point (`station`), or from the
// face's middle (`at`), or a picture point on the face (`point`, carried onto the face first).
//
// Kinds (input 0: the body):
// - flutes { on, count, depth, width, length?, at? | station?, angle?, ends?: "square" | "round" }
//   `count` grooves along the axis, evenly round it from `angle` (default 0), each `width` metres
//   wide at the face, `depth` deep at its middle (a flat floor), `length` long (default the face's
//   length less a width at each end), round or square ends. Faces <id>.<i>:floor / wall / end.
// - windows { on, count, width, length, at? | station? | point?, angle?, depth?, ends? }
//   `count` openings evenly round the axis, `width` round it (metres at the face), `length` along
//   it; `depth` "through" (default: through the wall into the bore) or metres. A cut that would
//   split the body is refused with the reason and the depth and width that would not.

import type { Cad } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { LoopSpec } from "../kernel/exact/section.ts";
import { partMesh } from "../place/index.ts";
import type { Vec3 } from "../place/index.ts";
import { radiusAt, renameOp } from "./patterns-wrap.ts";
import type { Round } from "./patterns-wrap.ts";
import { addRefLine } from "./refs.ts";
import { roundFace } from "./round-detail.ts";
import { checking } from "./check-mode.ts";
import { dirWord, turnedAxis, upFor } from "./turned.ts";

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
const mm = (v: number) => `${(v * 1000).toFixed(1)} mm`;
const deg = (r: number) => (r * 180) / Math.PI;
const rad = (d: number) => (d * Math.PI) / 180;
/** How far a tool starts outside the round face, metres. */
const OUT = 5e-4;

function bad(code: string, cause: string, where: string, retry: string): never {
  throw new KernelError(code as `${string}.${string}`, cause, where, retry);
}

/** A round face with the turned body's angle and station rule. */
export interface RoundFrame {
  R: Round;
  up: Vec3;
  side: Vec3;
  /** Face middle along the axis from the turned body's first point (0 when not turned). */
  mid: number;
  turned: boolean;
  /** Metres from the face's middle of a station along the turned axis. */
  fromStation(st: number): number;
  /** Angle (degrees) and metres from the face's middle of a world point. */
  placeOf(X: Vec3): { angle: number; s: number };
  /** The point on the face and the outward normal at (angle, s). */
  at(angle: number, s: number): { point: Vec3; n: Vec3; t: Vec3 };
  /** Share of a full turn the face covers (1 for a full round). */
  cover: number;
}

/** The round face `on` of `body`, with angle 0 up and stations as the turned body states them. */
export function roundFrame(
  cad: Cad,
  body: Part,
  on: string,
  label: string,
): RoundFrame {
  const R0 = roundFace(cad, body, on, label);
  const ta = turnedAxis(cad, on.split(":")[0] ?? "");
  let R = R0;
  // the turned body's axis direction, so stations count the same way as its own
  if (ta && dot(ta.u, R0.axis) < 0)
    R = {
      ...R0,
      axis: [-R0.axis[0], -R0.axis[1], -R0.axis[2]],
      along: [-R0.along[1], -R0.along[0]],
      ...(R0.taper !== undefined ? { taper: -R0.taper } : {}),
    };
  const up = ta && Math.abs(dot(ta.u, R.axis)) > 0.999 ? ta.up : upFor(R.axis);
  const side = cross(R.axis, up);
  const mid = ta ? dot(sub(R.centre, ta.a), ta.u) : 0;
  const placeOf = (X: Vec3) => {
    const d = sub(X, R.centre);
    return {
      angle: deg(Math.atan2(dot(d, side), dot(d, up))),
      s: dot(d, R.axis),
    };
  };
  const at = (angle: number, s: number) => {
    const c = Math.cos(rad(angle));
    const k = Math.sin(rad(angle));
    const n: Vec3 = addk([up[0] * c, up[1] * c, up[2] * c], side, k);
    const t = cross(R.axis, n);
    return { point: addk(addk(R.centre, R.axis, s), n, radiusAt(R, s)), n, t };
  };
  // how far round the face goes: the triangles' angles in 10 degree bins
  const m = partMesh(cad, body);
  const bins = new Set<number>();
  for (let i = 0; i < m.triangles.length; i += 3) {
    const r = m.regions[m.region[i / 3]!]?.name ?? "";
    if (r !== on && r.replace(/#\d+$/, "") !== on) continue;
    const v = m.triangles[i]!;
    const X: Vec3 = [
      m.positions[v * 3]!,
      m.positions[v * 3 + 1]!,
      m.positions[v * 3 + 2]!,
    ];
    bins.add(Math.floor((placeOf(X).angle + 180) / 10) % 36);
  }
  return {
    R,
    up,
    side,
    mid,
    turned: !!ta,
    fromStation: (st) => st - mid,
    placeOf,
    at,
    cover: bins.size / 36,
  };
}

/** Where along the axis (metres from the face's middle) and at what angle, from the params. */
function placeFrom(
  F: RoundFrame,
  p: { at?: unknown; station?: unknown; angle?: unknown },
  label: string,
): { angle: number; s: number; how: string } {
  const pt = Array.isArray(p.at)
    ? (p.at as { rel?: string; point?: Vec3 }[]).find(
        (r) => r && r.rel === "offset_from" && Array.isArray(r.point),
      )?.point
    : undefined;
  if (pt) {
    const q = F.placeOf(pt);
    return {
      angle: typeof p.angle === "number" ? p.angle : q.angle,
      s: q.s,
      how: "a point on the face",
    };
  }
  const angle = typeof p.angle === "number" ? p.angle : 0;
  if (typeof p.station === "number") {
    if (!F.turned)
      bad(
        "round.place",
        `${label}: station counts along a turned body's axis; this face is not a turned body's.`,
        "",
        "give at: metres from the face's middle along its axis",
      );
    return { angle, s: F.fromStation(p.station), how: "station" };
  }
  if (p.at !== undefined && typeof p.at !== "number")
    bad(
      "round.place",
      `${label}: at ${JSON.stringify(p.at)} is not a place.`,
      "",
      "give at: metres from the face's middle, station: metres along the turned axis, or at: { point, view, on }",
    );
  return {
    angle,
    s: (p.at as number | undefined) ?? 0,
    how: "the face's middle",
  };
}

const num = (v: unknown, name: string, label: string): number => {
  if (typeof v !== "number" || !(v > 0))
    bad(
      "round.size",
      `${label}: ${name} ${JSON.stringify(v)} is not a number above 0.`,
      "",
      `give ${name} in metres`,
    );
  return v;
};

/**
 * A cut tool along the axis at `angle`: an outline length x width (square or round ends) in
 * the plane square to the radius there, from just outside the face down to `floor` metres from
 * the axis.
 */
function radialTool(
  cad: Cad,
  op: string,
  F: RoundFrame,
  angle: number,
  s: number,
  length: number,
  width: number,
  floor: number,
  ends: "square" | "round",
): Part {
  const { n } = F.at(angle, s);
  const top =
    Math.max(radiusAt(F.R, s - length / 2), radiusAt(F.R, s + length / 2)) +
    OUT;
  const origin = addk(addk(F.R.centre, F.R.axis, s), n, top);
  const h = length / 2;
  const w = width / 2;
  // round ends: a slot along the axis (length over width), a round hole (the two equal), or a
  // slot round the axis (width over length: its ends round it are the round ones)
  const round = ends === "round";
  const loop: LoopSpec = !round
    ? {
        start: [-h, -w],
        segments: [
          { to: [h, -w], name: "wall" },
          { to: [h, w], name: "end" },
          { to: [-h, w], name: "wall" },
          { to: [-h, -w], name: "end" },
        ],
      }
    : Math.abs(length - width) < 1e-9
      ? {
          start: [-h, 0],
          segments: [
            { to: [h, 0], through: [0, -w], name: "wall" },
            { to: [-h, 0], through: [0, w], name: "wall" },
          ],
        }
      : length < width
        ? {
            start: [h, -w + h],
            segments: [
              { to: [h, w - h], name: "wall" },
              { to: [-h, w - h], through: [0, w], name: "end" },
              { to: [-h, -w + h], name: "wall" },
              { to: [h, -w + h], through: [0, -w], name: "end" },
            ],
          }
        : {
            start: [-h + w, -w],
            segments: [
              { to: [h - w, -w], name: "wall" },
              { to: [h - w, w], through: [h, 0], name: "end" },
              { to: [-h + w, w], name: "wall" },
              { to: [-h + w, -w], through: [-h, 0], name: "end" },
            ],
          };
  const tmp = `${op}__tool`;
  const t = Part.extrude(cad, {
    id: tmp,
    section: {
      ...loop,
      frame: { origin, normal: [-n[0], -n[1], -n[2]], xDir: F.R.axis },
    } as never,
    distance: top - floor,
  });
  renameOp(t, tmp, (role) => {
    const r = role.replace(/^side\./, "").replace(/#\d+$/, "");
    return {
      op,
      role: r === "cap.end" ? "floor" : r.startsWith("cap") ? "out" : r,
    };
  });
  return t;
}

/** What a tool's outline is, for the reply. */
function shapeWord(ends: "square" | "round", length: number, width: number) {
  if (ends === "square") return "square ends";
  if (Math.abs(length - width) < 1e-9) return "round holes";
  return length > width ? "round ends" : "round ends (round the axis)";
}

/** Cuts each tool in turn (tools round an axis may overlap near it, which a compound refuses). */
function cutTools(body: Part, tools: Part[]): void {
  for (const t of tools) body.cut(t);
}

export interface FlutesSpec {
  on: string;
  count: number;
  depth: number;
  width: number;
  length?: number;
  at?: number;
  station?: number;
  angle?: number;
  ends?: "square" | "round";
}

export function applyFlutes(
  cad: Cad,
  body: Part,
  id: string,
  p: FlutesSpec,
): string {
  const label = `flutes "${id}"`;
  const F = roundFrame(cad, body, p.on, label);
  const count = Math.round(num(p.count, "count", label));
  const depth = num(p.depth, "depth", label);
  const width = num(p.width, "width", label);
  const ends = p.ends ?? "round";
  if (ends !== "round" && ends !== "square")
    bad(
      "round.size",
      `${label}: ends "${ends}" is not "round" or "square".`,
      "",
      'give ends: "round" or "square"',
    );
  const { angle, s } = placeFrom(F, p, label);
  const L = F.R.along[1] - F.R.along[0];
  const length = p.length ?? Math.max(width, L - 2 * width);
  const r = Math.min(
    radiusAt(F.R, s - length / 2),
    radiusAt(F.R, s + length / 2),
  );
  const girth = 2 * Math.PI * r;
  if (count * width > girth * 0.95)
    bad(
      "round.size",
      `${label}: ${count} flutes ${mm(width)} wide need ${mm(count * width)} round a face ${mm(girth)} round.`,
      `face "${p.on}", radius ${mm(r)}`,
      `give width at most ${fmt(Math.floor(((girth * 0.8) / count) * 1e5) / 1e5)} m, or count at most ${Math.max(1, Math.floor((girth * 0.8) / width))}`,
    );
  if (width >= 1.8 * r || depth >= r * 0.8)
    bad(
      "round.size",
      `${label}: a flute ${mm(width)} wide and ${mm(depth)} deep does not fit a radius of ${mm(r)}.`,
      `face "${p.on}"`,
      `give width under ${fmt(1.6 * r)} m and depth under ${fmt(0.6 * r)} m`,
    );
  if (
    s - length / 2 < F.R.along[0] - 1e-6 ||
    s + length / 2 > F.R.along[1] + 1e-6
  )
    bad(
      "round.size",
      `${label}: flutes ${mm(length)} long at ${mm(s)} from the face's middle run past the face (${mm(L)} long).`,
      `face "${p.on}" from ${fmt(F.R.along[0])} to ${fmt(F.R.along[1])} m about its middle`,
      `give length at most ${fmt(Math.floor((L - 2 * Math.abs(s)) * 1e5) / 1e5)} m`,
    );
  // flat floor: `depth` under the face at the flute's middle line
  const floor = r - depth;
  const tools: Part[] = [];
  try {
    for (let i = 0; i < count; i++)
      tools.push(
        radialTool(
          cad,
          `${id}.${i}`,
          F,
          angle + (360 * i) / count,
          s,
          length,
          width,
          floor,
          ends,
        ),
      );
  } catch (e) {
    for (const t of tools) t.dispose();
    throw e;
  }
  if (!checking()) cutTools(body, tools);
  const line = `${count} flutes on "${p.on}" (radius ${mm(r)}), ${fmt(360 / count)} degrees apart from angle ${fmt(angle)}: ${mm(width)} wide, ${mm(depth)} deep, ${mm(length)} long, ${shapeWord(ends, length, width)}; faces ${id}.<i>:floor, :wall, :end`;
  addRefLine(body, line);
  return line;
}

export interface WindowsSpec {
  on: string;
  count: number;
  width: number;
  length: number;
  at?: number | unknown[];
  station?: number;
  angle?: number;
  depth?: number | "through";
  ends?: "square" | "round";
}

/** Inner radius of a bored body under the face at s (the bore's round face), or 0 when solid. */
function boreRadius(
  cad: Cad,
  body: Part,
  on: string,
  F: RoundFrame,
  s: number,
  word = "bore",
): number {
  const id = on.split(":")[0]!;
  const names = [
    ...new Set(body.names().map((n) => n.replace(/#\d+$/, ""))),
  ].filter(
    (n) => n.startsWith(`${id}:`) && new RegExp(`(^|[.:])${word}$`).test(n),
  );
  let best = 0;
  for (const n of names) {
    try {
      const B = roundFace(cad, body, n, word);
      const d = sub(B.centre, F.R.centre);
      const off = Math.hypot(
        ...sub(d, [
          F.R.axis[0] * dot(d, F.R.axis),
          F.R.axis[1] * dot(d, F.R.axis),
          F.R.axis[2] * dot(d, F.R.axis),
        ]),
      );
      const sb = dot(d, F.R.axis);
      if (
        off < 1e-4 &&
        s >= sb + B.along[0] - 1e-6 &&
        s <= sb + B.along[1] + 1e-6
      )
        best = Math.max(best, B.radius);
    } catch {
      /* not round */
    }
  }
  return best;
}

export function applyWindows(
  cad: Cad,
  body: Part,
  id: string,
  p: WindowsSpec,
): string {
  const label = `windows "${id}"`;
  const F = roundFrame(cad, body, p.on, label);
  const count = Math.round(num(p.count, "count", label));
  const width = num(p.width, "width", label);
  const length = num(p.length, "length", label);
  const ends = p.ends ?? "square";
  if (ends !== "round" && ends !== "square")
    bad(
      "round.size",
      `${label}: ends "${ends}" is not "round" or "square".`,
      "",
      'give ends: "round" (round holes when width equals length) or "square"',
    );
  const { angle, s, how } = placeFrom(F, p, label);
  const r = Math.min(
    radiusAt(F.R, s - length / 2),
    radiusAt(F.R, s + length / 2),
  );
  const girth = 2 * Math.PI * r;
  const bore = boreRadius(cad, body, p.on, F, s);
  const wall = bore ? r - bore : r;
  // a core kept through the bore (a barrel inside the sleeve): the floor stays just over it
  const core = bore ? boreRadius(cad, body, p.on, F, s, "core") : 0;
  const through = p.depth === undefined || p.depth === "through";
  if (!through && !(typeof p.depth === "number" && p.depth > 0))
    bad(
      "round.size",
      `${label}: depth ${JSON.stringify(p.depth)} is not "through" or metres.`,
      "",
      'give depth: "through" or metres',
    );
  // through a bored sleeve: the floor in the hollow, short of the far wall
  const floor = through
    ? bore
      ? core
        ? core + Math.min(3e-4, (bore - core) / 2)
        : 0
      : -r * 2
    : r - (p.depth as number);
  const L = F.R.along[1] - F.R.along[0];
  if (
    s - length / 2 < F.R.along[0] - 1e-6 ||
    s + length / 2 > F.R.along[1] + 1e-6
  )
    bad(
      "round.size",
      `${label}: windows ${mm(length)} long at ${mm(s)} from the face's middle run past the face (${mm(L)} long).`,
      `face "${p.on}"`,
      `give length at most ${fmt(Math.floor((L - 2 * Math.abs(s)) * 1e5) / 1e5)} m, or move them with at or station`,
    );
  // a flat-floored window of this width reaches the bore only where the floor is under it
  const tools: Part[] = [];
  try {
    for (let i = 0; i < count; i++)
      tools.push(
        radialTool(
          cad,
          `${id}.${i}`,
          F,
          angle + (360 * i) / count,
          s,
          length,
          width,
          floor,
          ends,
        ),
      );
  } catch (e) {
    for (const t of tools) t.dispose();
    throw e;
  }
  const trial = body.copy();
  let failed: unknown = null;
  try {
    cutTools(
      trial,
      tools.map((t) => t.copy()),
    );
  } catch (e) {
    failed = e;
  }
  const bridge = girth / count - width;
  let solids = 0;
  try {
    solids = failed ? 0 : trial.measure().solids;
  } finally {
    trial.dispose();
  }
  // the library fails on a cut that falls apart into strips (a window as long as its face)
  if (failed && bridge > 1e-4) {
    for (const t of tools) t.dispose();
    throw failed;
  }
  const before = body.measure().solids;
  if (failed || solids > before) {
    for (const t of tools) t.dispose();
    const why =
      bridge <= 1e-4
        ? `${count} windows ${mm(width)} wide leave no bridge round a face ${mm(girth)} round, so the sleeve falls apart`
        : !bore && through
          ? `the body is solid here (no bore), so a window "through" cuts it across`
          : `the cut leaves ${solids} solids`;
    const widthFix =
      bridge <= 1e-4
        ? `; or width at most ${fmt(Math.floor((girth / count) * 0.7 * 1e5) / 1e5)} m`
        : "";
    bad(
      "round.split",
      `${label}: the cut would split "${p.on.split(":")[0]}"${solids ? ` into ${solids} solids` : ""}: ${why}.`,
      `face "${p.on}", radius ${mm(r)}${bore ? `, bore ${mm(bore)} (wall ${mm(wall)})` : ", solid"}`,
      `give depth at most ${fmt(Math.floor(wall * 0.8 * 1e5) / 1e5)} m (a pocket that keeps a skin)${widthFix}${!bore ? "; or give the segment a bore (segments[k].bore: { d }) for windows through its wall" : ""}`,
    );
  }
  if (!checking()) cutTools(body, tools);
  const line = `${count} windows on "${p.on}" (radius ${mm(r)}${bore ? `, wall ${mm(wall)}` : ""}), ${fmt(360 / count)} degrees apart from angle ${fmt(Math.round(angle * 10) / 10)} (placed by ${how}; angle 0 points ${dirWord(F.up)}, 90 points ${dirWord(F.side)}): ${mm(width)} round x ${mm(length)} along, ${through ? (bore ? "through the wall" : "through") : `${mm(p.depth as number)} deep`}, ${shapeWord(ends, length, width)}; faces ${id}.<i>:wall, :end${through && bore ? "" : ", :floor"}`;
  addRefLine(body, line);
  return line;
}

/** The round-feature kinds for a document evaluator. */
export function roundFeatureKinds(cad: Cad) {
  const one =
    (kind: string, fn: (p: Part, id: string, params: never) => string) =>
    (a: EvalArgs<Part>): EvalOutput<Part> => {
      const src = a.inputs[0]?.value;
      if (!(src instanceof Part))
        bad(
          "round.input",
          `${kind} "${a.op.id}" needs input 0 to be an exact body.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          `give inputs: ["<body step>"]`,
        );
      const p = src.copy();
      try {
        fn(p, a.op.id, a.params as never);
      } catch (e) {
        p.dispose();
        throw e;
      }
      return { value: p, names: [...new Set(p.names())] };
    };
  return {
    flutes: one("flutes", (p, id, s) => applyFlutes(cad, p, id, s)),
    windows: one("windows", (p, id, s) => applyWindows(cad, p, id, s)),
  };
}

export const ROUND_FEATURES_HELP =
  'flutes { on: "<id>:seg<k>.round", count: 6, depth: 0.001, width: 0.003, length?, at? | station?, angle?, ends?: "round" | "square" }: grooves along the axis. windows { on, count: 3, width: 0.012, length: 0.03, at? | station? | at: { point, view, on }, angle?, depth?: "through" | m, ends?: "square" | "round" }: openings through a bored sleeve (ends "round" with width equal to length cuts round holes); a cut that would split the body is refused with the depth and width that would not. Angle 0 points up; station is metres along a turned body\'s axis. boss and pocket on a round face take at: { angle, station } or { angle, along } (along: metres from the face\'s middle).';
