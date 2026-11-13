// The exact kernel as the asset document's evaluator: one function per operation kind.
// Every function works on copies of its inputs, so a cached result never changes; every
// result reports its face names; `release` frees a result the rebuild cache drops.
//
// Params (metres, as the Part methods take them):
// - extrude { section, distance, draft? }, revolve { section, axis, angle? }, loft { sections, ruled? },
//   sweep { section, path }: no inputs, or one input whose faces a section names with `on`.
// - shell { thickness, open }, chamfer { edges, distance, sizes? }, fillet { edges, radius, sizes? }: input 0 is the body.
// - cut, join, intersect: input 0 is the body, input 1 the tool or other part; params unused.

import type { Cad } from "../../backends/cad.ts";
import type { EvalArgs, EvalOutput, Evaluator } from "../../doc/rebuild.ts";
import { KernelError } from "./errors.ts";
import { Part } from "./part.ts";
import type { PathSpec } from "./part.ts";
import type { EdgeQuery } from "./query.ts";
import type { SectionSpec, V2 } from "./section.ts";

type Args = EvalArgs<Part>;

function input(a: Args, k: number): Part {
  const v = a.inputs[k]?.value;
  if (!v)
    throw new KernelError(
      "library",
      `${a.op.kind} "${a.op.id}" needs input ${k} to be an exact solid.`,
      `inputs ${JSON.stringify(a.op.inputs)}`,
      `give "${a.op.id}" ${k + 1} input${k ? "s" : ""}: the id of an earlier exact operation`,
    );
  return v;
}

const out = (p: Part): EvalOutput<Part> => ({
  value: p,
  names: [...new Set(p.names())],
});

/** Runs `fn` on a copy of input 0; the copy is freed if `fn` fails. */
function onCopy(a: Args, fn: (p: Part) => void): EvalOutput<Part> {
  const p = input(a, 0).copy();
  try {
    fn(p);
  } catch (e) {
    p.dispose();
    throw e;
  }
  return out(p);
}

export function exactEvaluator(cad: Cad): Evaluator<Part> {
  const P = (a: Args) => a.params as Record<string, unknown>;
  const on = (a: Args) => a.inputs[0]?.value;
  const combine = (kind: "cut" | "join" | "intersect") => (a: Args) =>
    onCopy(a, (p) => {
      p[kind](input(a, 1).copy());
    });
  return {
    kinds: {
      extrude: (a) =>
        out(
          Part.extrude(
            cad,
            {
              id: a.op.id,
              section: P(a).section as SectionSpec,
              distance: P(a).distance as number | [number, number],
              draft: P(a).draft as number | undefined,
            },
            on(a),
          ),
        ),
      revolve: (a) =>
        out(
          Part.revolve(
            cad,
            {
              id: a.op.id,
              section: P(a).section as SectionSpec,
              axis: P(a).axis as "x" | "y" | { through: V2; dir: V2 },
              angle: P(a).angle as number | undefined,
            },
            on(a),
          ),
        ),
      loft: (a) =>
        out(
          Part.loft(
            cad,
            {
              id: a.op.id,
              sections: P(a).sections as SectionSpec[],
              ruled: P(a).ruled as boolean | undefined,
            },
            on(a),
          ),
        ),
      sweep: (a) =>
        out(
          Part.sweep(
            cad,
            {
              id: a.op.id,
              section: P(a).section as SectionSpec,
              path: P(a).path as PathSpec,
            },
            on(a),
          ),
        ),
      shell: (a) =>
        onCopy(a, (p) => {
          p.shell({
            id: a.op.id,
            thickness: P(a).thickness as number,
            open: (P(a).open as string[]) ?? [],
          });
        }),
      cut: combine("cut"),
      join: combine("join"),
      intersect: combine("intersect"),
      chamfer: (a) =>
        onCopy(a, (p) => {
          p.chamfer({
            id: a.op.id,
            edges: P(a).edges as EdgeQuery,
            distance: P(a).distance as number,
            sizes: P(a).sizes as Record<string, number> | undefined,
          });
        }),
      fillet: (a) =>
        onCopy(a, (p) => {
          p.fillet({
            id: a.op.id,
            edges: P(a).edges as EdgeQuery,
            radius: P(a).radius as number,
            sizes: P(a).sizes as Record<string, number> | undefined,
          });
        }),
    },
    release: (p) => {
      p.dispose();
    },
  };
}
