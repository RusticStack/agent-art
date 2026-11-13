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
import { addRefLine, planeAxes } from "./refs.ts";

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

type Seg = { a: V2; to: V2; through?: V2; name?: string };

function radius3(a: V2, m: V2, b: V2): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const am = Math.hypot(m[0] - a[0], m[1] - a[1]);
  const mb = Math.hypot(b[0] - m[0], b[1] - m[1]);
  const area2 = Math.abs(
    (m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0]),
  );
  return area2 < 1e-15 ? Infinity : (ab * am * mb) / (2 * area2);
}

function meet(p: V2, q: V2, r: V2, s: V2): V2 | null {
  const d1: V2 = [q[0] - p[0], q[1] - p[1]];
  const d2: V2 = [s[0] - r[0], s[1] - r[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r[0] - p[0]) * d2[1] - (r[1] - p[1]) * d2[0]) / den;
  return [p[0] + d1[0] * t, p[1] + d1[1] * t];
}

/**
 * Corner arcs smaller than an across size, between two straight sides, made sharp corners:
 * the across chamfer or round cannot pass inside such an arc. Returns the loop and the count.
 */
function sharpenSmallArcs(
  loop: LoopSpec,
  size: number,
): { loop: LoopSpec; n: number } {
  const segs: Seg[] = [];
  let a = loop.start;
  for (const s of loop.segments) {
    segs.push({
      a,
      to: s.to,
      through: "through" in s ? s.through : undefined,
      name: s.name,
    });
    a = s.to;
  }
  if (Math.hypot(a[0] - loop.start[0], a[1] - loop.start[1]) > 1e-9)
    segs.push({ a, to: loop.start });
  let n = 0;
  for (let i = 0; i < segs.length && segs.length > 3;) {
    const s = segs[i]!;
    const prev = segs[(i - 1 + segs.length) % segs.length]!;
    const next = segs[(i + 1) % segs.length]!;
    if (
      s.through &&
      !prev.through &&
      !next.through &&
      radius3(s.a, s.through, s.to) < size
    ) {
      const x = meet(prev.a, prev.to, next.a, next.to);
      if (x) {
        prev.to = x;
        next.a = x;
        segs.splice(i, 1);
        n++;
        continue;
      }
    }
    i++;
  }
  if (!n) return { loop, n };
  return {
    loop: {
      start: segs[0]!.a,
      segments: segs.map((s) => ({
        to: s.to,
        ...(s.through ? { through: s.through } : {}),
        ...(s.name ? { name: s.name } : {}),
      })) as LoopSpec["segments"],
      close: true,
    },
    n,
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
  const ac = spec.across;
  const acSize =
    ac && typeof ac === "object"
      ? "chamfer" in ac
        ? ac.chamfer
        : "round" in ac
          ? ac.round
          : 0
      : 0;
  const word = (n: Vec3) => directionWord(n);
  const capEnd = `side_${word(ax.n)}`;
  const capStart = `side_${word(neg(ax.n))}`;
  const fresh = (sharp = acSize): Part => {
    const outline =
      sharp > 0 ? sharpenSmallArcs(spec.outline, sharp).loop : spec.outline;
    const q = Part.extrude(cad, {
      id,
      section: { ...outline, plane, at: c0 },
      distance: [w / 2, w / 2],
    });
    q.rename(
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
    return q;
  };
  let p = fresh();
  // a refused library finish can leave the part's edges changed (seen: a smaller size that
  // works on a fresh body fails after a refusal), so every retry starts from a fresh body
  let tried = false;
  const attempt = (
    kind: "chamfer" | "fillet",
    set: { edge: string; size: number }[] | number,
  ): boolean => {
    if (tried) {
      p.dispose();
      p = fresh(typeof set === "number" ? set : acSize);
    }
    tried = true;
    const list =
      typeof set === "number"
        ? p
            .edges({ faces: [`${id}:${capEnd}`, `${id}:${capStart}`] })
            .items.map((e) => ({ edge: e.name, size: set }))
        : set;
    return p.finishSet(kind, id, list);
  };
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
        const items = p.edges({ faces }).items;
        let ok = attempt(
          kind,
          items.map((e) => ({ edge: e.name, size })),
        );
        if (!ok) {
          // a short traced side: every edge gets the size its faces allow, up to the asked one
          const lim = p.limits(items.map((e) => e.name));
          const set = items
            .map((e, k) => ({
              edge: e.name,
              size: Math.min(size, Math.floor(lim[k].allows * 0.9 * 1e5) / 1e5),
            }))
            .filter((s) => s.size >= 1e-5);
          if (set.length === items.length && set.some((s) => s.size < size))
            ok = attempt(kind, set);
          const n = set.filter((s) => s.size < size).length;
          if (ok && n)
            addRefLine(
              p,
              `across ${fmt(size)} m: ${n} edge(s) along short sides take the size their faces allow (down to ${fmt(Math.min(...set.map((s) => s.size)))} m)`,
            );
        }
        // still refused (a tight corner the size cannot pass): the largest of a few halvings
        // that the library takes, said in the reply
        for (let s = size / 2; !ok && s >= 0.0005; s /= 2) {
          const t = Math.floor(s * 1e5) / 1e5;
          ok = attempt(kind, t);
          if (ok)
            addRefLine(
              p,
              `across ${kind === "chamfer" ? "chamfer" : "round"} ${fmt(size)} m refused by the library at a tight corner of the outline; ${fmt(t)} m used`,
            );
        }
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
