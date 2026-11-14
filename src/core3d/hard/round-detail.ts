// Detail that goes round a round face: grooved rings, teeth along the axis, a knurl. The round
// face is any true round side (a `body` of circle stations, a tube, a revolve); its axis,
// radius and length are fitted from the face, so a face made of pieces `#k` works too. Every
// copy's tool is made, all tools are joined into one tool and cut once.
//
// Kinds (inputs: the body; params metres and degrees):
// - groove_rings { on, count, pitch?, depth, width?, profile?: "square" | "v" | "round", at? }
//   rings round the axis, `pitch` apart (default spread evenly along the face), centred `at`
//   metres along the axis from the face's middle. Faces <id>.<i>:floor, <id>.<i>:wall.0 / .1.
// - teeth { on, count, depth, width?, profile?: "square" | "v", length?, at? }: `count` grooves
//   along the axis, evenly round it; `width` is the groove's share of the pitch round the face
//   (default 0.5); `length` along the axis (default the whole face). Faces <id>.<i>:floor,
//   <id>.<i>:wall.0 / .1. Rings already in the face are kept apart (rings: "apart", the
//   default: the teeth come in pieces between them, `gap` short of each) or cut across
//   (rings: "through").
// - knurl { on, pitch?, depth?, length?, at? }: V grooves along the axis and V rings across
//   them, `pitch` apart both ways (default 0.001 m, depth 0.0003 m): a field of small pyramids.
//   Faces <id>.a<i>:... (along) and <id>.r<i>:... (rings). At most KNURL_MAX grooves in all.

import type { Cad } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { LoopSpec, V2 } from "../kernel/exact/section.ts";
import { cross, nearestNames, partMesh, unit } from "../place/index.ts";
import type { Vec3 } from "../place/index.ts";
import { fitRound, radiusAt, renameOp } from "./patterns-wrap.ts";
import type { Round } from "./patterns-wrap.ts";
import { addRefLine } from "./refs.ts";
import { checking } from "./check-mode.ts";

export type RoundProfile = "square" | "v" | "round";

export interface GrooveRingsSpec {
  on: string;
  count: number;
  pitch?: number;
  depth: number;
  width?: number;
  profile?: RoundProfile;
  at?: number;
}

/** The groove between two teeth, seen down the axis. */
export type ToothProfile = "square" | "v" | "trapezoid" | "saw";
const TOOTH_PROFILES: ToothProfile[] = ["square", "v", "trapezoid", "saw"];

export interface TeethSpec {
  on: string;
  count: number;
  depth: number;
  width?: number;
  profile?: ToothProfile;
  /** Trapezoid: how far each wall leans out from square, degrees (default 20). */
  flank?: number;
  /** Radius rounding the groove's root (its floor corners), metres. */
  root?: number;
  length?: number;
  at?: number;
  /**
   * Rings already cut in the same face: "apart" (default) stops the teeth short of each ring by
   * `gap` (default a quarter of the ring's width, at least 0.0002 m), so the teeth come in pieces
   * between the rings; "through" cuts the teeth across the rings as they are.
   */
  rings?: "apart" | "through";
  gap?: number;
}

/**
 * The rings already cut in a round face: grooves that go all the way round, each as its span
 * along the axis (from the face's middle) and its name.
 */
function ringSpans(
  cad: Cad,
  body: Part,
  R: Round,
): { name: string; s0: number; s1: number }[] {
  const m = partMesh(cad, body);
  const [e1, e2] = across(R.axis);
  const P = m.positions;
  const T = m.triangles;
  const per = new Map<
    string,
    { s0: number; s1: number; bins: Set<number>; rMin: number }
  >();
  for (let t = 0; t < T.length / 3; t++) {
    const name = m.regions[m.region[t]!]?.name ?? "";
    const g = /^(.+\.\d+):(floor|wall\.\d+)(#\d+)?$/.exec(name);
    if (!g) continue;
    let e = per.get(g[1]!);
    if (!e) {
      e = { s0: Infinity, s1: -Infinity, bins: new Set(), rMin: Infinity };
      per.set(g[1]!, e);
    }
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]!;
      const d: Vec3 = [
        P[v * 3]! - R.centre[0],
        P[v * 3 + 1]! - R.centre[1],
        P[v * 3 + 2]! - R.centre[2],
      ];
      const s = d[0] * R.axis[0] + d[1] * R.axis[1] + d[2] * R.axis[2];
      const x = d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2];
      const y = d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2];
      const r = Math.hypot(x, y);
      e.s0 = Math.min(e.s0, s);
      e.s1 = Math.max(e.s1, s);
      e.rMin = Math.min(e.rMin, r);
      e.bins.add(
        Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * 12) % 12,
      );
    }
  }
  const L = R.along[1] - R.along[0];
  return [...per.entries()]
    .filter(
      ([, e]) =>
        e.bins.size === 12 &&
        e.s1 - e.s0 < 0.5 * L &&
        e.rMin > R.radius * 0.5 &&
        e.rMin < R.radius,
    )
    .map(([name, e]) => ({ name, s0: e.s0, s1: e.s1 }))
    .sort((a, b) => a.s0 - b.s0);
}

export interface KnurlSpec {
  on: string;
  pitch?: number;
  depth?: number;
  length?: number;
  at?: number;
}

/** Most grooves one knurl cuts (along plus rings); above it the reply says the pitch that fits. */
export const KNURL_MAX = 240;
/** How far a tool reaches out past the round face, metres. */
const OUT = 5e-4;

function bad(code: string, cause: string, where: string, retry: string): never {
  throw new KernelError(code as `${string}.${string}`, cause, where, retry);
}

/** The round face `on` of the body: fitted axis, radius and extent along the axis. */
export function roundFace(
  cad: Cad,
  body: Part,
  on: string,
  label: string,
): Round {
  if (typeof on !== "string" || !on)
    bad(
      "round.face",
      `${label}: no round face.`,
      "",
      'give on: "<body>:round" (the side of a body of circle stations)',
    );
  const m = partMesh(cad, body);
  const regions = new Set<number>();
  m.regions.forEach((r, i) => {
    if (r.name === on || r.name.replace(/#\d+$/, "") === on) regions.add(i);
  });
  if (!regions.size)
    bad(
      "query.name",
      `${label}: no face is named "${on}".`,
      `nearest faces: ${nearestNames(
        on,
        m.regions.map((r) => r.name.replace(/#\d+$/, "")),
      ).join(", ")}`,
      "use one of those names; a round body's side is <id>:round",
    );
  return fitRound(m, regions, label, { taper: true });
}

/** Two unit vectors square to the axis (the same rule as the fitted round). */
function across(axis: Vec3): [Vec3, Vec3] {
  const e1 = unit(
    Math.abs(axis[0]) < 0.9 ? cross(axis, [1, 0, 0]) : cross(axis, [0, 1, 0]),
  );
  return [e1, cross(axis, e1)];
}

const at3 = (R: Round, s: number): Vec3 => [
  R.centre[0] + R.axis[0] * s,
  R.centre[1] + R.axis[1] * s,
  R.centre[2] + R.axis[2] * s,
];

/** A ring groove tool: section in a plane through the axis (x radial, y along the axis), revolved. */
function ringTool(
  cad: Cad,
  op: string,
  R: Round,
  s: number,
  width: number,
  depth: number,
  profile: RoundProfile,
): Part {
  const [e1] = across(R.axis);
  const h = width / 2;
  // on a cone the face's radius at the ring; the outside reaches past the slope over the width
  const rs = radiusAt(R, s);
  const r0 = rs - depth;
  const r1 = rs + OUT + Math.abs(R.taper ?? 0) * h;
  const tmp = `${op}__tool`;
  const loop: LoopSpec =
    profile === "v"
      ? {
          start: [r0, s],
          segments: [
            { to: [r1, s - h - (OUT * h) / depth], name: "w0" },
            { to: [r1, s + h + (OUT * h) / depth], name: "out" },
            { to: [r0, s], name: "w1" },
          ],
        }
      : profile === "round"
        ? {
            start: [r1, s - h],
            segments: [
              { to: [radiusAt(R, s - h), s - h], name: "out0" },
              {
                to: [radiusAt(R, s + h), s + h],
                through: [rs - Math.min(depth, h), s],
                name: "floor",
              },
              { to: [r1, s + h], name: "out1" },
              { to: [r1, s - h], name: "out" },
            ],
          }
        : {
            start: [r0, s - h],
            segments: [
              { to: [r1, s - h], name: "w0" },
              { to: [r1, s + h], name: "out" },
              { to: [r0, s + h], name: "w1" },
              { to: [r0, s - h], name: "floor" },
            ],
          };
  const part = Part.revolve(cad, {
    id: tmp,
    section: {
      ...loop,
      frame: { origin: R.centre, normal: cross(e1, R.axis), xDir: e1 },
    } as never,
    axis: "y",
  });
  const map: Record<string, string> = {
    w0: "wall.0",
    w1: "wall.1",
    floor: "floor",
    out: "out",
    out0: "wall.0",
    out1: "wall.1",
  };
  renameOp(part, tmp, (role) => ({
    op,
    role: map[role.replace(/^side\./, "").replace(/#\d+$/, "")] ?? "floor",
  }));
  return part;
}

/** A groove along the axis at angle `th` round it: a prism from s0 to s1 (metres along the axis). */
function axialTool(
  cad: Cad,
  op: string,
  R: Round,
  th: number,
  half: number,
  s0: number,
  s1: number,
  depth: number,
  profile: ToothProfile,
  flank = 20,
): Part {
  const [e1] = across(R.axis);
  const tmp = `${op}__tool`;
  // the groove's section where the face's radius is `rad` (a cone: smaller at one end)
  const loopAt = (rad: number): LoopSpec => {
    const r0 = rad - depth;
    const r1 = rad + OUT;
    const p = (r: number, a: number): V2 => [r * Math.cos(a), r * Math.sin(a)];
    // the groove in its own frame: k across (tangent), r out from the axis
    const w = rad * Math.sin(half);
    const c: V2 = [Math.cos(th), Math.sin(th)];
    const t: V2 = [-Math.sin(th), Math.cos(th)];
    const q = (r: number, k: number): V2 => [
      c[0] * r + t[0] * k,
      c[1] * r + t[1] * k,
    ];
    const tan = Math.tan((Math.min(Math.max(flank, 0), 60) * Math.PI) / 180);
    // trapezoid: walls leaning out by the flank angle, the width at the face kept; a floor
    // narrower than a tenth of the groove becomes a V
    const fl = w - depth * tan;
    const loop: LoopSpec =
      profile === "v" || (profile === "trapezoid" && fl < w * 0.1)
        ? {
            start: p(r0, th),
            segments: [
              { to: p(r1, th - half), name: "w0" },
              { to: p(r1, th + half), name: "out" },
              { to: p(r0, th), name: "w1" },
            ],
          }
        : profile === "trapezoid"
          ? {
              start: q(r0, -fl),
              segments: [
                { to: q(r1, -fl - (r1 - r0) * tan), name: "w0" },
                { to: q(r1, fl + (r1 - r0) * tan), name: "out" },
                { to: q(r0, fl), name: "w1" },
                { to: q(r0, -fl), name: "floor" },
              ],
            }
          : profile === "saw"
            ? // one wall square to the face, the other ramping from its foot to the next tooth
              {
                start: q(r0, -w),
                segments: [
                  { to: q(r1, -w), name: "w0" },
                  { to: q(r1, -w + (2 * w * (r1 - r0)) / depth), name: "out" },
                  { to: q(r0, -w), name: "w1" },
                ],
              }
            : {
                // straight walls: the groove keeps its width (half of the arc at the face) inward
                start: q(r0, -w),
                segments: [
                  { to: q(r1, -w), name: "w0" },
                  { to: q(r1, w), name: "out" },
                  { to: q(r0, w), name: "w1" },
                  { to: q(r0, -w), name: "floor" },
                ],
              };
    return loop;
  };
  // a cone: the groove follows the face from one end to the other (a ruled loft between the
  // sections at both ends); a cylinder: one extrude
  const part = R.taper
    ? Part.loft(cad, {
        id: tmp,
        sections: [s0, s1].map((s) => ({
          ...loopAt(radiusAt(R, s)),
          frame: { origin: at3(R, s), normal: R.axis, xDir: e1 },
        })) as never,
        ruled: true,
      })
    : Part.extrude(cad, {
        id: tmp,
        section: {
          ...loopAt(R.radius),
          frame: { origin: at3(R, s0), normal: R.axis, xDir: e1 },
        } as never,
        distance: s1 - s0,
      });
  renameOp(part, tmp, (role) => {
    const r = role.replace(/^side\./, "").replace(/#\d+$/, "");
    return {
      op,
      role:
        r === "w0"
          ? "wall.0"
          : r === "w1"
            ? "wall.1"
            : r === "out"
              ? "out"
              : r.startsWith("cap")
                ? "end"
                : "floor",
    };
  });
  return part;
}

function cutAll(body: Part, tools: Part[]): void {
  // check mode: placed and checked, not cut
  if (!tools.length || checking()) return;
  body.cut(Part.compound(tools));
}

const num = (v: unknown, name: string, label: string, min = 0): number => {
  if (typeof v !== "number" || !(v > min))
    bad(
      "round.size",
      `${label}: ${name} ${JSON.stringify(v)} is not a number above ${min}.`,
      "",
      `give ${name} in metres, for example ${name === "count" ? 12 : 0.0005}`,
    );
  return v;
};

/** Extent along the axis: the face's own, or `length` centred at `at`, clipped to the face. */
function span(
  R: Round,
  length: number | undefined,
  at: number,
): [number, number] {
  const L = length ?? R.along[1] - R.along[0];
  return [Math.max(R.along[0], at - L / 2), Math.min(R.along[1], at + L / 2)];
}

export function applyGrooveRings(
  cad: Cad,
  body: Part,
  id: string,
  s: GrooveRingsSpec,
): string {
  const label = `groove_rings "${id}"`;
  const R = roundFace(cad, body, s.on, label);
  const count = Math.round(num(s.count, "count", label));
  const depth = num(s.depth, "depth", label);
  const L = R.along[1] - R.along[0];
  const pitch = s.pitch ?? L / (count + 1);
  const width = s.width ?? pitch / 2;
  const profile = s.profile ?? "square";
  if (depth >= R.radius * 0.9)
    bad(
      "round.size",
      `${label}: depth ${fmt(depth)} m reaches the axis of a ${fmt(R.radius)} m radius.`,
      "",
      `give depth at most ${fmt(R.radius * 0.5)} m`,
    );
  const at = s.at ?? 0;
  const first = at - (pitch * (count - 1)) / 2;
  const last = at + (pitch * (count - 1)) / 2;
  if (
    first - width / 2 < R.along[0] - 1e-6 ||
    last + width / 2 > R.along[1] + 1e-6
  ) {
    const fits = Math.floor((L - width) / pitch) + 1;
    bad(
      "round.size",
      `${label}: ${count} rings ${fmt(pitch)} m apart need ${fmt(pitch * (count - 1) + width)} m; the face is ${fmt(L)} m long.`,
      `face "${s.on}", radius ${fmt(R.radius)} m`,
      fits >= 1
        ? `give count at most ${fits}, or pitch at most ${fmt((L - width) / Math.max(1, count - 1))} m`
        : `give a width under ${fmt(L)} m`,
    );
  }
  const tools: Part[] = [];
  try {
    for (let i = 0; i < count; i++)
      tools.push(
        ringTool(
          cad,
          `${id}.${i}`,
          R,
          first + i * pitch,
          width,
          depth,
          profile,
        ),
      );
  } catch (e) {
    for (const t of tools) t.dispose();
    throw e;
  }
  cutAll(body, tools);
  const line = `${count} ${profile} rings ${fmt(width)} m wide, ${fmt(depth)} m deep, ${fmt(pitch)} m apart round "${s.on}" (radius ${fmt(R.radius)} m, ${fmt(L)} m long)`;
  addRefLine(body, line);
  return line;
}

export function applyTeeth(
  cad: Cad,
  body: Part,
  id: string,
  s: TeethSpec,
): string {
  const label = `teeth "${id}"`;
  const R = roundFace(cad, body, s.on, label);
  const count = Math.round(num(s.count, "count", label, 2));
  const depth = num(s.depth, "depth", label);
  const share = s.width ?? 0.5;
  if (!(share > 0 && share < 1))
    bad(
      "round.size",
      `${label}: width ${share} is not a share of the pitch between 0 and 1.`,
      "",
      "give width: 0.5",
    );
  if (depth >= R.radius * 0.9)
    bad(
      "round.size",
      `${label}: depth ${fmt(depth)} m reaches the axis.`,
      `radius ${fmt(R.radius)} m`,
      `give depth at most ${fmt(R.radius * 0.5)} m`,
    );
  const profile = s.profile ?? "square";
  if (!TOOTH_PROFILES.includes(profile))
    bad(
      "round.size",
      `${label}: profile "${profile}" is not a tooth profile.`,
      "",
      `use ${TOOTH_PROFILES.join(", ")}`,
    );
  const flank = s.flank ?? 20;
  if (!(flank >= 0 && flank <= 60))
    bad(
      "round.size",
      `${label}: flank ${flank} degrees is outside 0 to 60.`,
      "",
      "give flank: 20",
    );
  const [s0, s1] = span(R, s.length, s.at ?? 0);
  const half = (Math.PI / count) * share;
  const mode = s.rings ?? "apart";
  if (mode !== "apart" && mode !== "through")
    bad(
      "round.size",
      `${label}: rings "${mode}" is not "apart" or "through".`,
      "",
      'give rings: "apart" (stop short of the rings) or "through"',
    );
  // the teeth's pieces along the axis: the span less the rings it crosses, each grown by the gap
  let pieces: [number, number][] = [[s0, s1]];
  const crossed: string[] = [];
  if (mode === "apart") {
    for (const ring of ringSpans(cad, body, R)) {
      if (ring.s1 <= s0 || ring.s0 >= s1) continue;
      const gap = s.gap ?? Math.max(0.0002, (ring.s1 - ring.s0) / 4);
      const a = ring.s0 - gap;
      const b = ring.s1 + gap;
      crossed.push(ring.name);
      pieces = pieces.flatMap(([p, q]): [number, number][] =>
        b <= p || a >= q
          ? [[p, q]]
          : [
              ...(a > p ? [[p, a] as [number, number]] : []),
              ...(b < q ? [[b, q] as [number, number]] : []),
            ],
      );
    }
    // a piece shorter than the groove is deep is a stub: left out
    pieces = pieces.filter(([p, q]) => q - p >= Math.max(depth, 0.0003));
    if (!pieces.length)
      bad(
        "round.size",
        `${label}: the rings ${crossed.map((n) => `"${n}"`).join(", ")} leave no room for teeth ${fmt(s1 - s0)} m long.`,
        `teeth from ${fmt(s0)} to ${fmt(s1)} m along the axis`,
        'move the teeth with at and length, or give rings: "through"',
      );
  }
  const tools: Part[] = [];
  try {
    pieces.forEach(([p, q], k) => {
      for (let i = 0; i < count; i++)
        tools.push(
          axialTool(
            cad,
            `${id}.${k * count + i}`,
            R,
            (2 * Math.PI * i) / count,
            half,
            p,
            q,
            depth,
            profile,
            flank,
          ),
        );
    });
  } catch (e) {
    for (const t of tools) t.dispose();
    throw e;
  }
  cutAll(body, tools);
  let rootLine = "";
  if (s.root !== undefined) {
    num(s.root, "root", label);
    // the root: edges inside each groove (floor to wall, or the V's bottom), all at once,
    // halved while the library refuses
    const own = new RegExp(`^${id}\\.\\d+:`);
    const edges = body
      .edges({})
      .items.filter(
        (e) =>
          e.faces.every((f) => own.test(f)) &&
          e.faces[0].split(":")[0] === e.faces[1].split(":")[0] &&
          !e.faces.some((f) => /:out|:end/.test(f)) &&
          e.length > Math.min(...pieces.map(([p, q]) => q - p)) * 0.5,
      );
    let r = s.root;
    let ok = false;
    for (let k = 0; k < 4 && !ok && r >= 1e-5 && edges.length; k++) {
      ok = body.finishSet(
        "fillet",
        id,
        edges.map((e) => ({ edge: e.name, size: r })),
      );
      if (!ok) r = Math.floor((r / 2) * 1e6) / 1e6;
    }
    rootLine = ok
      ? `; root round ${fmt(r)} m on ${edges.length} edges${r < s.root ? ` (${fmt(s.root)} m refused by the library)` : ""}`
      : `; root round ${fmt(s.root)} m refused by the library down to ${fmt(r * 2)} m, roots left sharp`;
  }
  const line = `${count} ${profile} teeth round "${s.on}" (radius ${fmt(R.radius)} m), ${fmt(((2 * Math.PI) / count) * (180 / Math.PI))} degrees apart: grooves ${fmt(depth)} m deep, ${fmt((2 * Math.PI * R.radius * share) / count)} m wide at the face, ${fmt(s1 - s0)} m long${profile === "trapezoid" ? `, walls ${fmt(flank)} degrees` : ""}${crossed.length ? `; kept apart from ring(s) ${crossed.map((n) => `"${n}"`).join(", ")}: ${pieces.length} piece(s) ${pieces.map(([p, q]) => `${fmt(p)}..${fmt(q)}`).join(", ")} m along the axis (rings: "through" cuts across them)` : ""}${rootLine}`;
  addRefLine(body, line);
  return line;
}

export function applyKnurl(
  cad: Cad,
  body: Part,
  id: string,
  s: KnurlSpec,
): string {
  const label = `knurl "${id}"`;
  const R = roundFace(cad, body, s.on, label);
  const pitch = s.pitch ?? 0.001;
  const depth = s.depth ?? 0.0003;
  num(pitch, "pitch", label);
  num(depth, "depth", label);
  const [s0, s1] = span(R, s.length, s.at ?? 0);
  const around = Math.max(3, Math.round((2 * Math.PI * R.radius) / pitch));
  const rows = Math.max(1, Math.floor((s1 - s0) / pitch));
  if (around + rows > KNURL_MAX) {
    const need = (2 * Math.PI * R.radius + (s1 - s0)) / KNURL_MAX;
    bad(
      "round.count",
      `${label}: pitch ${fmt(pitch)} m makes ${around} grooves round and ${rows} rings: ${around + rows}, over the ${KNURL_MAX} one knurl cuts.`,
      `face "${s.on}", radius ${fmt(R.radius)} m, ${fmt(s1 - s0)} m long`,
      `give pitch at least ${fmt(Math.ceil(need * 1e5) / 1e5)} m, or a shorter length`,
    );
  }
  const tools: Part[] = [];
  try {
    for (let i = 0; i < around; i++)
      tools.push(
        axialTool(
          cad,
          `${id}.a${i}`,
          R,
          (2 * Math.PI * i) / around,
          Math.PI / around,
          s0,
          s1,
          depth,
          "v",
        ),
      );
    const first = (s0 + s1) / 2 - (pitch * (rows - 1)) / 2;
    for (let i = 0; i < rows; i++)
      tools.push(
        ringTool(cad, `${id}.r${i}`, R, first + i * pitch, pitch, depth, "v"),
      );
  } catch (e) {
    for (const t of tools) t.dispose();
    throw e;
  }
  // on a cone the lofted grooves and the rings cross each other inside one compound, which the
  // boolean drops; cut them in two passes there
  if (R.taper) {
    cutAll(body, tools.slice(0, around));
    cutAll(body, tools.slice(around));
  } else cutAll(body, tools);
  const line = `knurl on "${s.on}": ${around} V grooves round and ${rows} V rings, ${fmt(pitch)} m pitch, ${fmt(depth)} m deep, over ${fmt(s1 - s0)} m`;
  addRefLine(body, line);
  return line;
}

/** The round-detail kinds for a document evaluator. */
export function roundDetailKinds(cad: Cad) {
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
        // fine detail: a finish leaves its edges out by default
        p.fine.set(a.op.id, kind);
      } catch (e) {
        p.dispose();
        throw e;
      }
      return { value: p, names: [...new Set(p.names())] };
    };
  return {
    groove_rings: one("groove_rings", (p, id, s) =>
      applyGrooveRings(cad, p, id, s),
    ),
    teeth: one("teeth", (p, id, s) => applyTeeth(cad, p, id, s)),
    knurl: one("knurl", (p, id, s) => applyKnurl(cad, p, id, s)),
  };
}

export const ROUND_DETAIL_HELP = [
  'groove_rings: rings cut round a round face. { on: "coil:round", count: 3, depth: 0.0006, profile: "v" } (pitch default: spread along the face; width default half the pitch; at: metres along the axis from the face middle).',
  'teeth: grooves along the axis, evenly round it. { on: "coil:round", count: 24, depth: 0.0008 } (width: the groove\'s share of the pitch, default 0.5; profile "square" or "v"; length default the face; rings already in the face: kept apart by default, rings: "through" cuts across them).',
  'knurl: V grooves both ways, a field of small pyramids. { on: "cyl_end_1:round", pitch: 0.001, depth: 0.0003 } (at most ' +
    KNURL_MAX +
    " grooves in all).",
  "A round face is the side of a body whose stations are all circles (<id>:round, ends <id>:end_a and <id>:end_b), a tube, or any revolved side.",
].join("\n");
