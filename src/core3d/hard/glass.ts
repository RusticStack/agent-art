// Glass: a flat pane in an opening or a framed opening. The pane follows the opening's own
// outline (any outline the feature drew: rectangle, rounded, circle, many-sided) because it is
// cut from the opening itself: a slab square to the frame face, `inset` under it and
// `thickness` thick, keeps only what lies inside the opening. `gap` keeps the pane that far
// from the walls; `gasket` fills that gap with a rim a little thicker than the pane. The
// result is the body with the pane (and gasket) as regions <id>:pane and <id>:gasket; a pane
// with a gap and no gasket is a second solid. The role `pane` marks glass (`regionMaterials`).
// Curved panes are not made: a pane on a curved face would need the face offset inward by
// the inset (an offset surface) and thickened, which the kernel does not offer yet.

import type { Cad, Frame, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt, fmtP } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { SectionSpec } from "../kernel/exact/section.ts";

export interface GlassSpec {
  /** Id of the opening or framed feature step. */
  opening: string;
  /** The face the pane's depth is measured from (flat). Default `<opening>:rim` for a framed opening. */
  face?: string;
  /** Pane thickness, metres. */
  thickness: number;
  /** From the frame face down to the pane's outer surface, metres (default 0.001). */
  inset?: number;
  /** Pane to walls, metres (default 0; with a gasket 0.0008). */
  gap?: number;
  /** A rubber rim in the gap: true, or { lip } metres it stands past each pane surface (default 0.0004). */
  gasket?: boolean | { lip?: number };
}

export class GlassError extends KernelError {}

/** Region roles and the material they stand for. */
export const MATERIAL_ROLES: Record<string, string> = {
  pane: "glass",
  gasket: "rubber",
};

/** Regions of a part that carry a material by their role: `{ "<id>:pane": "glass" }`. */
export function regionMaterials(p: Part): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of p.faces().items) {
    const m = MATERIAL_ROLES[f.role];
    if (m) out[f.base] = m;
  }
  return out;
}

/** The box round every piece of a region (`<id>:pane` and its `#k` pieces), metres. */
export function regionBounds(
  p: Part,
  base: string,
): { min: Vec3; max: Vec3; size: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const f of p.faces().items) {
    if (f.base !== base) continue;
    const b = p.bounds(f.name);
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], b.min[k]);
      max[k] = Math.max(max[k], b.max[k]);
    }
  }
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
  };
}

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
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

/** A slab over the opening's extent: `from` to `to` metres under the frame face. */
function slab(
  cad: Cad,
  id: string,
  f: Frame,
  up: Vec3,
  c: [number, number],
  size: [number, number],
  from: number,
  to: number,
): Part {
  const o = add(add(add(f.origin, f.xDir, c[0]), up, c[1]), f.normal, -to);
  const [w, h] = size;
  return Part.extrude(cad, {
    id,
    section: {
      start: [-w / 2, -h / 2],
      segments: [
        { to: [w / 2, -h / 2], name: "s0" },
        { to: [w / 2, h / 2], name: "s1" },
        { to: [-w / 2, h / 2], name: "s2" },
      ],
      close: true,
      frame: { origin: o, normal: f.normal, xDir: f.xDir },
    } as SectionSpec,
    distance: to - from,
  });
}

/** The part of a slab inside the opening, every face named `<id>:<role>`; null when nothing is inside. */
function inside(slabPart: Part, body: Part, id: string, role: string): Part {
  slabPart.cut(body.copy());
  slabPart.rename(() => `${id}:${role}`, { merge: true });
  return slabPart;
}

export interface GlassResult {
  part: Part;
  text: string;
}

export function buildGlass(
  cad: Cad,
  id: string,
  body: Part,
  spec: GlassSpec,
): GlassResult {
  const t0 = performance.now();
  const op = spec.opening;
  const faces = body.faces().items;
  const walls = faces.filter(
    (x) =>
      x.op === op &&
      (x.role.startsWith("wall.") || x.role.startsWith("rim.in")),
  );
  if (!walls.length)
    throw new GlassError(
      "glass.opening",
      `glass "${id}": the body has no opening "${op}" (no faces ${op}:wall.*).`,
      `openings in the body: ${[...new Set(faces.filter((x) => x.role.startsWith("wall.")).map((x) => x.op))].join(", ") || "none"}`,
      "give opening: the id of an opening or framed step on input 0",
    );
  const faceName =
    spec.face ??
    (faces.some((x) => x.base === `${op}:rim`) ? `${op}:rim` : undefined);
  if (!faceName)
    throw new GlassError(
      "glass.face",
      `glass "${id}": an opening needs face: the face it was cut in, to measure the inset from.`,
      `opening "${op}"`,
      `give face: "<the host face of ${op}>"`,
    );
  const fm = faces.find((x) => x.base === faceName || x.name === faceName);
  if (!fm)
    throw new GlassError(
      "glass.face",
      `glass "${id}": no face "${faceName}".`,
      `opening "${op}"`,
      "give face: a flat face of the body round the opening",
    );
  if (!fm.planar)
    throw new GlassError(
      "glass.curved",
      `glass "${id}": face "${faceName}" is curved; panes are flat.`,
      `face centre ${fmtP(fm.centre)} m`,
      "give face: a flat face round the opening, or a framed opening (its rim is flat); a curved pane needs an offset surface the kernel does not have yet",
    );
  const thick = spec.thickness;
  if (!(thick > 0))
    throw new GlassError(
      "glass.size",
      `glass "${id}": thickness must be above 0 m.`,
      "",
      "give thickness: 0.002",
    );
  const inset = spec.inset ?? 0.001;
  const gasket = spec.gasket ?? false;
  const gap = spec.gap ?? (gasket ? 0.0008 : 0);
  const lip =
    typeof gasket === "object" ? (gasket.lip ?? 0.0004) : gasket ? 0.0004 : 0;
  const f0 = body.frameOn(fm.name);
  // the frame at the face's plane, centred over the opening
  const up = cross(f0.normal, f0.xDir);
  let lo: [number, number] = [Infinity, Infinity];
  let hi: [number, number] = [-Infinity, -Infinity];
  for (const w of walls) {
    const b = body.bounds(w.name);
    for (const x of [b.min[0], b.max[0]])
      for (const y of [b.min[1], b.max[1]])
        for (const z of [b.min[2], b.max[2]]) {
          const q: Vec3 = [
            x - f0.origin[0],
            y - f0.origin[1],
            z - f0.origin[2],
          ];
          const u = dot(q, f0.xDir);
          const v = dot(q, up);
          lo = [Math.min(lo[0], u), Math.min(lo[1], v)];
          hi = [Math.max(hi[0], u), Math.max(hi[1], v)];
        }
  }
  const margin = 0.0002;
  const c: [number, number] = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
  const size: [number, number] = [
    hi[0] - lo[0] + 2 * margin,
    hi[1] - lo[1] + 2 * margin,
  ];
  const from = inset;
  const to = inset + thick;
  let pane: Part;
  try {
    pane = inside(slab(cad, id, f0, up, c, size, from, to), body, id, "pane");
  } catch (e) {
    throw new GlassError(
      "glass.place",
      `glass "${id}": no opening at ${fmt(from)} to ${fmt(to)} m under "${faceName}": ${(e as Error).message}`,
      `opening "${op}", ${fmt(hi[0] - lo[0])} x ${fmt(hi[1] - lo[1])} m`,
      "lower the inset or the thickness so the pane lies inside the opening",
    );
  }
  const parts: Part[] = [];
  let ring: Part | null = null;
  if (gap > 0) {
    // the gap: the outer `gap` of the opening's cross-section, a hollow ring by shell
    const g0 = inside(
      slab(cad, `${id}_g`, f0, up, c, size, from - lip, to + lip),
      body,
      id,
      "gasket",
    );
    const caps = g0
      .faces()
      .items.filter(
        (x) =>
          x.planar && Math.abs(Math.abs(dot(x.normal, f0.normal)) - 1) < 1e-6,
      )
      .map((x) => x.name);
    try {
      g0.shell({ id: `${id}_g`, thickness: gap, open: caps });
    } catch (e) {
      g0.dispose();
      pane.dispose();
      throw new GlassError(
        "glass.gap",
        `glass "${id}": a gap of ${fmt(gap)} m does not fit the opening: ${(e as Error).message}`,
        `opening "${op}"`,
        "give a smaller gap",
      );
    }
    g0.rename(() => `${id}:gasket`, { merge: true });
    pane.cut(g0.copy());
    pane.rename(() => `${id}:pane`, { merge: true });
    ring = g0;
  }
  const result = body.copy();
  parts.push(result, pane);
  if (ring && gasket) parts.push(ring);
  else ring?.dispose();
  const joined = Part.compound(parts);
  const m = joined.measure();
  const pb = regionBounds(joined, `${id}:pane`);
  const text = `glass ${id}: pane in "${op}", ${fmt(thick)} m thick, ${fmt(inset)} m under "${faceName}", ${gap ? `gap ${fmt(gap)} m` : "no gap"}${gasket ? `, gasket ${fmt(lip)} m proud of each side` : ""}; pane box ${fmtP(pb.size)} m; region ${id}:pane is glass; ${m.solids} solid${m.solids === 1 ? "" : "s"}${gap && !gasket ? " (the pane stands free in its gap)" : ""}, ${m.closed ? "closed" : "NOT closed"}, ${((performance.now() - t0) / 1000).toFixed(2)} s.`;
  replies.set(joined, text);
  return { part: joined, text };
}

const replies = new WeakMap<Part, string>();

/** The reply line of the glass step that made a part. */
export function glassReply(p: Part): string | undefined {
  return replies.get(p);
}

/** The glass kind for a document evaluator: input 0 the body with the opening. */
export function glassKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  return {
    glass: (a: A): EvalOutput<Part> => {
      const body = a.inputs[0]?.value as Part | undefined;
      if (!body)
        throw new GlassError(
          "glass.input",
          `glass "${a.op.id}" needs input 0: the body with the opening.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          'give inputs: ["<id of the opening or framed step>"]',
        );
      const r = buildGlass(
        cad,
        a.op.id,
        body,
        a.params as unknown as GlassSpec,
      );
      return { value: r.part, names: [...new Set(r.part.names())] };
    },
  } satisfies Record<string, (a: A) => EvalOutput<Part>>;
}

/** Help for the glass kind, with a worked example. */
export const GLASS_HELP = [
  "glass (stage features; input 0 the body with an opening or framed step; metres): a flat pane that follows the opening's outline.",
  'Example: { opening: "win", thickness: 0.002, inset: 0.001, gap: 0.0008, gasket: true }. face: the flat face the inset is measured from (default <opening>:rim for a framed opening; needed for an opening).',
  "Regions: <id>:pane (glass) and <id>:gasket (rubber, fills the gap, lip 0.0004 m past each pane side). A gap without a gasket leaves the pane a free second solid. Curved faces are refused: a curved pane needs an offset surface.",
].join("\n");
