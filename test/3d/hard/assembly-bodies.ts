// A generated assembly for build-cost tests: a long base with bodies standing into it, some of
// them shaped pieces (offset-ring pillow with ridges on a band, a loop, a round border, a
// chamfered border, a pillowed grip with a panel and a band). Every body overlaps the base.
// `assembly({ shaped, plain, ... })` gives the statements; `assemblyDoc` the document.
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/index.ts";

export type Step = {
  id: string;
  kind: string;
  inputs?: string[];
  params: unknown;
};

const STAGE: Record<string, string> = {
  profile: "form",
  body: "form",
  bar: "form",
  stack: "form",
  union: "features",
  finish: "finish",
};

export const assemblyDoc = (steps: Step[]): AssetDoc =>
  addOps(
    createDoc({ name: "asm", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (STAGE[s.kind] ?? "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;

export const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});

type Seg = { to: number[]; through?: number[]; name?: string };
type Outline = { start: number[]; segments: Seg[]; [k: string]: unknown };

/** The outline moved by (du, dv) in its plane. */
export function shift(o: Outline, du: number, dv: number): Outline {
  const m = (p: number[]) => [p[0]! + du, p[1]! + dv];
  return {
    ...o,
    start: m(o.start),
    segments: o.segments.map((s) => ({
      ...s,
      to: m(s.to),
      ...(s.through ? { through: m(s.through) } : {}),
    })),
  };
}

const P = (id: string, params: object): Step => ({
  id,
  kind: "profile",
  params: { plane: "left", ...params },
});

const HANDLE: Outline = {
  start: [0, 0],
  segments: [
    { to: [0.055, 0], name: "top" },
    { to: [0.065, -0.08], name: "back" },
    { to: [0.035, -0.086], name: "low" },
    { to: [0, 0], through: [0.008, -0.04], name: "front" },
  ],
};
const GUARD_OUTER: Outline = {
  start: [0, 0],
  segments: [
    { to: [0.07, 0], name: "low" },
    { to: [0.07, 0.035], name: "back" },
    { to: [0.012, 0.035], name: "top" },
    { to: [0, 0], through: [-0.005, 0.017], name: "front" },
  ],
};
const GUARD_INNER: Outline = {
  start: [0.012, 0.008],
  segments: [
    { to: [0.062, 0.008] },
    { to: [0.062, 0.027] },
    { to: [0.016, 0.027] },
    { to: [0.012, 0.008], through: [0.006, 0.0175] },
  ],
};
const PAD: Outline = {
  start: [0.012, -0.058],
  segments: [
    { to: [0.022, -0.063], name: "toe" },
    { to: [0.022, 0.063], through: [0.036, 0], name: "rear" },
    { to: [0.012, 0.058], name: "heel" },
    { to: [0.012, -0.058], through: [0.019, 0], name: "front" },
  ],
};
const HOUSING: Outline = {
  start: [0, -0.015],
  segments: [
    { to: [0.12, -0.015], name: "low" },
    { to: [0.12, 0.03], name: "back" },
    { to: [0.022, 0.03], name: "top" },
    { to: [0, 0.012], name: "nose" },
    { to: [0, -0.015], name: "front" },
  ],
};
const GRIP: Outline = {
  start: [0, 0],
  segments: [
    { to: [0.03, 0], name: "top" },
    { to: [0.052, -0.04], name: "back" },
    { to: [0.19, -0.052], name: "strut_top" },
    { to: [0.19, -0.07], name: "strut_end" },
    { to: [0.07, -0.084], name: "strut_low" },
    { to: [0.05, -0.104], name: "heel" },
    { to: [0.018, -0.11], name: "low" },
    { to: [0, 0], through: [0.004, -0.055], name: "front" },
  ],
  corners: [
    { at: "back", fillet: 0.016 },
    { at: "strut_low", fillet: 0.01 },
  ],
};

export interface ShapedValues {
  /** Ridge count on the first handle. */
  ridges?: number;
  /** The first guard's round section. */
  loopRound?: number;
  /** The pad's border width. */
  padBorder?: number;
  /** The first housing's border width. */
  housingBorder?: number;
  /** The grip's panel offset. */
  gripPanel?: number;
}

/** The eight shaped pieces (ids sh0..sh7), placed along the base. */
export function shapedPieces(v: ShapedValues = {}): Step[] {
  return [
    P("sh0", {
      width: 0.024,
      outline: shift(HANDLE, 0, 0.005),
      across: { pillow: { edge: 0.015, reach: 0.005 } },
      ridges: {
        on: "both",
        along: ["front"],
        inset: 0.0015,
        count: v.ridges ?? 11,
        width: 0.0032,
        height: 0.0016,
        length: [0.013, 0.009],
        lean: 30,
        band: { width: 0.008, height: 0.0012 },
      },
    }),
    P("sh1", {
      width: 0.014,
      outline: shift(GUARD_OUTER, 0.08, -0.045),
      loop: {
        inner: shift(GUARD_INNER, 0.08, -0.045),
        section: { round: v.loopRound ?? 0.004 },
      },
    }),
    P("sh2", {
      width: 0.04,
      outline: shift(PAD, 0.15, -0.075),
      border: { width: v.padBorder ?? 0.006, drop: 0.005, profile: "round" },
    }),
    P("sh3", {
      width: 0.036,
      outline: shift(HOUSING, 0.22, -0.04),
      border: {
        width: v.housingBorder ?? 0.006,
        drop: 0.003,
        stretches: [{ sides: ["nose"], width: 0.009 }],
      },
    }),
    P("sh4", {
      width: 0.024,
      outline: shift(HANDLE, 0.36, 0.005),
      across: { pillow: { edge: 0.015, reach: 0.005 } },
      ridges: {
        on: "both",
        along: ["front"],
        inset: 0.0015,
        count: 9,
        width: 0.0032,
        height: 0.0016,
        length: 0.011,
        lean: 20,
      },
    }),
    P("sh5", {
      width: 0.032,
      outline: shift(GRIP, 0.44, 0.005),
      across: { pillow: { edge: 0.019, reach: 0.007 } },
      panel: {
        offset: v.gripPanel ?? 0.008,
        from: "low",
        to: "top",
        depth: 0.0008,
        corner: 0.003,
      },
      band: {
        along: ["back", "back.fillet", "strut_top"],
        width: 0.005,
        raise: 0.0008,
      },
    }),
    P("sh6", {
      width: 0.014,
      outline: shift(GUARD_OUTER, 0.3, 0.012),
      loop: {
        inner: shift(GUARD_INNER, 0.3, 0.012),
        section: { chamfer: 0.003 },
      },
    }),
    P("sh7", {
      width: 0.036,
      outline: shift(HOUSING, 0.42, 0.03),
      border: { width: 0.005, drop: 0.002 },
    }),
  ];
}

/**
 * The plain bodies (base, blocks on top, plates across the sides, pins through) and a pocket on
 * every fourth block, `plain` bodies in all with the base (at most 32).
 */
export function plainBodies(plain = 32, blockTop = 0.035): Step[] {
  const out: Step[] = [
    P("base", {
      width: 0.03,
      outline: rect(-0.02, -0.02, 0.68, 0.02),
      across: { chamfer: 0.001 },
    }),
  ];
  const ids: string[] = [];
  // 17 blocks on top, 8 pins through, 6 plates across
  for (let k = 0; k < 17; k++) {
    const u = k < 12 ? 0.005 + k * 0.024 : 0.56 + (k - 12) * 0.024;
    const w = 0.02 + (k % 3) * 0.004;
    out.push(
      P(`b${k}`, {
        width: w,
        outline: rect(u, 0.015, u + 0.016, k === 0 ? blockTop : 0.035),
        across: { chamfer: 0.001 },
      }),
    );
    ids.push(`b${k}`);
    if (k % 4 === 1)
      out.push({
        id: `pk${k}`,
        kind: "pocket",
        inputs: [`b${k}`],
        params: {
          face: "left",
          outline: { rect: [0.008, 0.008] },
          depth: 0.001,
          at: [
            {
              rel: "offset_from",
              point: [w / 2, 0.026, -(u + 0.008)],
              by: [0, 0],
            },
          ],
        },
      });
  }
  for (let k = 0; k < 8; k++) {
    const c = { circle: { center: [0.03 + k * 0.08, 0], radius: 0.003 } };
    out.push({
      id: `pin${k}`,
      kind: "body",
      params: {
        along: "x",
        stations: [
          { at: -0.02, name: "a", section: c },
          { at: 0.02, name: "b", section: c },
        ],
      },
    });
  }
  for (let k = 0; k < 6; k++) {
    const u = 0.06 + k * 0.1;
    out.push(
      P(`pl${k}`, {
        width: 0.036,
        outline: rect(u, -0.008, u + 0.03, 0.008),
        across: { chamfer: 0.001 },
      }),
    );
  }
  // keep `plain` bodies (the base first)
  const bodies = out.filter((s) => s.kind !== "pocket");
  const keep = new Set(bodies.slice(0, plain).map((s) => s.id));
  return out.filter((s) =>
    s.kind === "pocket" ? keep.has(s.inputs![0]!) : keep.has(s.id),
  );
}

/** The ids of the bodies a union takes: a pocket's id stands for its body. */
export function headsOf(steps: Step[]): string[] {
  const taken = new Set(
    steps.filter((s) => s.kind === "pocket").map((s) => s.inputs![0]!),
  );
  return steps
    .filter((s) => s.kind !== "union" && s.kind !== "finish")
    .filter((s) => !taken.has(s.id))
    .map((s) => s.id);
}

export interface AssemblyOptions extends ShapedValues {
  /** Shaped pieces (0 to 8, default 8). */
  shaped?: number;
  /** Plain bodies with the base (default 32). */
  plain?: number;
  /** The first top block's top (a late change of a plain body). */
  blockTop?: number;
  /** The union's params. */
  union?: Record<string, unknown>;
  /** The finish chamfer (0: no finish). */
  finish?: number;
}

export function assembly(o: AssemblyOptions = {}): Step[] {
  const steps = [
    ...plainBodies(o.plain ?? 32, o.blockTop),
    ...shapedPieces(o).slice(0, o.shaped ?? 8),
  ];
  const out: Step[] = [
    ...steps,
    { id: "asm", kind: "union", inputs: headsOf(steps), params: o.union ?? {} },
  ];
  if (o.finish !== 0)
    out.push({
      id: "fin",
      kind: "finish",
      inputs: ["asm"],
      params: {
        clamp: true,
        rules: [{ chamfer: o.finish ?? 0.0006, edges: "outer" }],
      },
    });
  return out;
}
