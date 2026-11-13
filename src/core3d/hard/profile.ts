// A body from an outline seen from one side, with shaped depth so it is not a flat prism:
//   profile { outline, plane?, width, centre?, across?, swell?, views? }
// - outline: the side outline (a loop in its plane, or a traced ref), extruded `width` across
//   its plane, centred `centre` metres along the plane's normal (default 0: on the symmetry
//   plane for a side view).
// - across: the cross-section: "flat" | { chamfer: m } | { round: m } (on every edge of both
//   flat sides) | { taper: [width at the top, width at the bottom] } | { section: loop } (in the
//   plane square to the outline's u: x across, y up).
// - swell: [{ at, width }]: the width along the outline's u by stations (straight between).
// - views: more outlines from other views ({ outline, plane } or refs); the body is cut to
//   each one's extrusion through (a form from two or three views).
// Faces: <id>:side_<k> (outline side k, as the tracing overlay numbers it), <id>:side_<word>
// for the two flat sides (side_left on +X, ...), chamfer_<k>_<word> or round_<k>_<word> on
// the across edges, taper.<n>, section.<n>, swell.<n>, view<i>.<n>.

import type { Cad, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { LoopSpec, PlaneName, V2 } from "../kernel/exact/section.ts";
import { directionWord } from "../place/frame.ts";
import { planeAxes } from "./refs.ts";

export interface ProfileSpec {
  outline: LoopSpec;
  plane?: PlaneName;
  width: number;
  centre?: number;
  across?:
    | "flat"
    | { chamfer: number }
    | { round: number }
    | { taper: [number, number] }
    | { section: LoopSpec };
  swell?: { at: number; width: number }[];
  views?: { outline: LoopSpec; plane: PlaneName }[];
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const neg = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError("profile.spec", `profile "${id}": ${cause}`, "", retry);
}

function bounds(loop: LoopSpec): { min: V2; max: V2 } {
  const pts: V2[] = [loop.start];
  for (const s of loop.segments) {
    pts.push(s.to);
    if ("through" in s) pts.push(s.through);
  }
  return {
    min: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))],
    max: [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))],
  };
}

/** A tool through everything: `loop` in a frame (x along xDir, y along yWant), extruded both ways. */
function throughTool(
  cad: Cad,
  id: string,
  loop: LoopSpec,
  origin: Vec3,
  xDir: Vec3,
  yWant: Vec3,
  reach: number,
  role: string,
): Part {
  // the frame's y is normal x xDir: choose the normal so it runs along yWant
  let normal = cross(xDir, yWant);
  if (dot(cross(normal, xDir), yWant) < 0) normal = neg(normal);
  const t = Part.extrude(cad, {
    id,
    section: { ...loop, frame: { origin, normal, xDir } },
    distance: [reach, reach],
  });
  t.rename(
    (f) =>
      f.op === id
        ? `${id}:${role}.${f.role.replace(/^side\./, "").replace(/^cap\./, "")}`
        : null,
    { merge: true },
  );
  return t;
}

export function buildProfile(cad: Cad, id: string, spec: ProfileSpec): Part {
  if (!spec || !spec.outline || !Array.isArray(spec.outline.segments))
    bad(
      id,
      "no outline.",
      'give outline: { ref: "<traced outline>" } or a loop { start, segments }',
    );
  const w = spec.width;
  if (!(w > 0))
    bad(
      id,
      `width ${w} m is not above 0.`,
      "give width in metres, for example 0.03",
    );
  const plane = spec.plane ?? "left";
  if (!PLANES[plane])
    bad(
      id,
      `plane "${plane}" is not a plane name.`,
      "use left, right, front, back, top or bottom",
    );
  const c0 = spec.centre ?? 0;
  const ax = planeAxes(plane);
  const b = bounds(spec.outline);
  const reach =
    2 * Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], w) + 0.01;
  const p = Part.extrude(cad, {
    id,
    section: { ...spec.outline, plane, at: c0 },
    distance: [w / 2, w / 2],
  });
  const word = (n: Vec3) => directionWord(n);
  const capEnd = `side_${word(ax.n)}`;
  const capStart = `side_${word(neg(ax.n))}`;
  p.rename(
    (f) =>
      f.op !== id
        ? null
        : f.role === "cap.end"
          ? `${id}:${capEnd}`
          : f.role === "cap.start"
            ? `${id}:${capStart}`
            : `${id}:${f.role.replace(/^side\./, "")}`,
    { merge: true },
  );
  try {
    const across = spec.across ?? "flat";
    if (across !== "flat" && typeof across === "object") {
      if ("chamfer" in across || "round" in across) {
        const kind = "chamfer" in across ? "chamfer" : "fillet";
        const size = "chamfer" in across ? across.chamfer : across.round;
        if (!(size > 0 && size < w / 2))
          bad(
            id,
            `across ${kind === "chamfer" ? "chamfer" : "round"} ${fmt(size)} m does not fit a width of ${fmt(w)} m.`,
            `give a size above 0 and below ${fmt(w / 2)} m`,
          );
        const faces = [`${id}:${capEnd}`, `${id}:${capStart}`];
        const ok = p.finishSet(
          kind,
          id,
          p.edges({ faces }).items.map((e) => ({ edge: e.name, size })),
        );
        if (!ok) {
          const lim = p.limits(p.edges({ faces }).items.map((e) => e.name));
          const small = Math.min(...lim.map((l) => l.allows));
          bad(
            id,
            `the library refused the across ${kind === "chamfer" ? "chamfer" : "round"} of ${fmt(size)} m.`,
            Number.isFinite(small) && small > 1e-5
              ? `give at most ${fmt(Math.floor(small * 0.9 * 1e5) / 1e5)} m (the shortest side allows that)`
              : "give a smaller size, or merge the outline's shortest sides (clean)",
          );
        }
        const pre = kind === "chamfer" ? "chamfer" : "round";
        p.rename(
          (f) => {
            if (f.op !== id || !f.role.startsWith(`${kind}.`)) return null;
            const parts = f.role
              .slice(kind.length + 1)
              .split("|")
              .map((x) => x.split(":").pop()!);
            const side = parts.find((x) => /^side_\d+$/.test(x)) ?? parts[0];
            const flat = parts.find((x) => x === capEnd || x === capStart);
            return flat
              ? `${id}:${pre}_${side.replace(/^side_/, "")}_${flat.replace(/^side_/, "")}`
              : `${id}:${pre}_${side}`;
          },
          { merge: true },
        );
      } else if ("taper" in across) {
        const [wt, wb] = across.taper;
        if (!(wt > 0 && wb > 0))
          bad(
            id,
            "taper widths must be above 0.",
            "give taper: [w_top, w_bottom] in metres",
          );
        const loop: LoopSpec = {
          start: [c0 - wb / 2, b.min[1] - 1e-4],
          segments: [
            { to: [c0 + wb / 2, b.min[1] - 1e-4] },
            { to: [c0 + wt / 2, b.max[1] + 1e-4] },
            { to: [c0 - wt / 2, b.max[1] + 1e-4] },
          ],
          close: true,
        };
        const uc = (b.min[0] + b.max[0]) / 2;
        p.intersect(
          throughTool(cad, id, loop, mul(ax.u, uc), ax.n, ax.v, reach, "taper"),
        );
      } else if ("section" in across) {
        const uc = (b.min[0] + b.max[0]) / 2;
        p.intersect(
          throughTool(
            cad,
            id,
            across.section,
            mul(ax.u, uc),
            ax.n,
            ax.v,
            reach,
            "section",
          ),
        );
      } else
        bad(
          id,
          `across ${JSON.stringify(across)} is not a profile.`,
          'use "flat", { chamfer: m }, { round: m }, { taper: [w_top, w_bottom] } or { section: loop }',
        );
    }
    if (spec.swell?.length) {
      const st = [...spec.swell].sort((x, y) => x.at - y.at);
      if (st.some((s) => !(s.width > 0)))
        bad(
          id,
          "every swell station needs a width above 0.",
          "give swell: [{ at: 0.02, width: 0.03 }, ...]",
        );
      const lo = Math.min(b.min[0], st[0].at) - 0.001;
      const hi = Math.max(b.max[0], st[st.length - 1].at) + 0.001;
      const pts: V2[] = [[lo, c0 + st[0].width / 2]];
      for (const s of st) pts.push([s.at, c0 + s.width / 2]);
      pts.push([hi, c0 + st[st.length - 1].width / 2]);
      pts.push([hi, c0 - st[st.length - 1].width / 2]);
      for (const s of [...st].reverse()) pts.push([s.at, c0 - s.width / 2]);
      pts.push([lo, c0 - st[0].width / 2]);
      const loop: LoopSpec = {
        start: pts[0],
        segments: pts.slice(1).map((to) => ({ to })),
        close: true,
      };
      p.intersect(
        throughTool(cad, id, loop, [0, 0, 0], ax.u, ax.n, reach, "swell"),
      );
    }
    (spec.views ?? []).forEach((v, i) => {
      const f = PLANES[v.plane];
      if (!f)
        bad(
          id,
          `view ${i}: plane "${v.plane}" is not a plane name.`,
          "use left, right, front, back, top or bottom",
        );
      const vx = planeAxes(v.plane);
      p.intersect(
        throughTool(
          cad,
          id,
          v.outline,
          [0, 0, 0],
          vx.u,
          vx.v,
          reach,
          `view${i}`,
        ),
      );
    });
  } catch (e) {
    p.dispose();
    throw e;
  }
  return p;
}

/** The profile kind for a document evaluator. */
export function profileKinds(cad: Cad) {
  return {
    profile: (a: EvalArgs<unknown>): EvalOutput<Part> => {
      const p = buildProfile(cad, a.op.id, a.params as unknown as ProfileSpec);
      return { value: p, names: [...new Set(p.names())] };
    },
  };
}

export const PROFILE_HELP = [
  'profile: a body from a side outline with shaped depth. { outline: { ref: "receiver" }, width: 0.03, across: { chamfer: 0.004 } }. outline: a traced ref (placed where it was traced, plane from its view) or a loop with plane. width across the plane, centre along its normal (default 0). across: "flat", { chamfer: m } or { round: m } on both flat sides, { taper: [w_top, w_bottom] }, { section: loop (x across, y up) }. swell: [{ at: <u metres or { ref }>, width }]. views: [{ ref: "receiver_top" }] cuts it to other views\' outlines.',
  "Faces: <id>:side_<k> (traced side k), side_left / side_right (the flat sides), chamfer_<k>_<side> or round_<k>_<side>, taper.<n>, section.<n>, swell.<n>, view<i>.<n>.",
].join("\n");
