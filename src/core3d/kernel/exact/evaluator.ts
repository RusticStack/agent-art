// The exact kernel as the asset document's evaluator: one function per operation kind.
// Every function works on copies of its inputs, so a cached result never changes; every
// result reports its face names; `release` frees a result the rebuild cache drops.
//
// Params (metres, as the Part methods take them):
// - extrude { section, distance, draft? }, revolve { section, axis, angle? }, loft { sections, ruled? },
//   sweep { section, path }: no inputs, or one input whose faces a section names with `on`.
// - shell { thickness, open }, chamfer { edges, distance, sizes? }, fillet { edges, radius, sizes? }: input 0 is the body.
// - cut, join, intersect: input 0 is the body, input 1 the tool or other part; params unused.
// - rename { map }: input 0; map from full name or role to the new role.
// - transform { move?, turn?, about? } or { matrix }: input 0, moved rigidly, names unchanged.
// - mirror { plane?, suffix?, join? }: input 0 mirrored (roles + suffix, default ".m"); with
//   join: true the half and its image as one solid.
//
// Names reported: every face name of the result, every piece alias, and each of these again
// as `<name>@<op id>`, so a name two operations report stays addressable per operation.

import type { Cad } from "../../backends/cad.ts";
import type { EvalArgs, EvalOutput, Evaluator } from "../../doc/rebuild.ts";
import { KernelError } from "./errors.ts";
import { Part } from "./part.ts";
import type { MirrorPlane, Motion, PathSpec } from "./part.ts";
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

/** The names an operation reports: faces, piece aliases, and each as `<name>@<op>`. */
export function reportedNames(p: Part, opId: string): string[] {
  const own = [...new Set([...p.names(), ...Object.keys(p.aliases())])];
  return [...own, ...own.map((n) => `${n}@${opId}`)];
}

/**
 * Names that more than one operation reports (from `reportedNames` per op), one line each:
 * which ops, and the `name@op` form that picks one. Empty when no name is shared.
 */
export function sharedNames(byOp: Map<string, string[]>): string[] {
  const owners = new Map<string, string[]>();
  for (const [op, names] of byOp)
    for (const n of names) {
      if (n.includes("@")) continue;
      owners.set(n, [...(owners.get(n) ?? []), op]);
    }
  return [...owners]
    .filter(([, ops]) => ops.length > 1)
    .map(
      ([n, ops]) =>
        `"${n}" is reported by ${ops.join(", ")}; "${n}" means the last (${ops[ops.length - 1]}), "${n}@${ops[0]}" picks ${ops[0]}`,
    );
}

/** Runs `fn` on a copy of input 0; the copy is freed if `fn` fails. */
function onCopy(
  a: Args,
  fn: (p: Part) => void,
  out: (p: Part) => EvalOutput<Part>,
): EvalOutput<Part> {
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
  let opId = "";
  const out = (p: Part): EvalOutput<Part> => ({
    value: p,
    names: reportedNames(p, opId),
  });
  const onCopyOut = (a: Args, fn: (p: Part) => void) => onCopy(a, fn, out);
  const on = (a: Args) => a.inputs[0]?.value;
  const combine = (kind: "cut" | "join" | "intersect") => (a: Args) =>
    onCopyOut(a, (p) => {
      p[kind](input(a, 1).copy());
    });
  const kinds: Record<string, (a: Args) => EvalOutput<Part>> = {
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
      onCopyOut(a, (p) => {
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
      onCopyOut(a, (p) => {
        p.chamfer({
          id: a.op.id,
          edges: P(a).edges as EdgeQuery,
          distance: P(a).distance as number,
          sizes: P(a).sizes as Record<string, number> | undefined,
        });
      }),
    fillet: (a) =>
      onCopyOut(a, (p) => {
        p.fillet({
          id: a.op.id,
          edges: P(a).edges as EdgeQuery,
          radius: P(a).radius as number,
          sizes: P(a).sizes as Record<string, number> | undefined,
        });
      }),
    rename: (a) =>
      out(input(a, 0).renamed(P(a).map as Record<string, string>, a.op.id)),
    transform: (a) =>
      out(
        input(a, 0).transformed(
          (P(a).matrix as number[] | undefined) ?? (P(a) as Motion),
          a.op.id,
        ),
      ),
    mirror: (a) => {
      const opts = {
        suffix: P(a).suffix as string | undefined,
        id: a.op.id,
      };
      const plane = (P(a).plane as MirrorPlane | undefined) ?? "x";
      return out(
        P(a).join
          ? input(a, 0).withMirror(plane, opts)
          : input(a, 0).mirrored(plane, opts),
      );
    },
  };
  // every kind runs with `opId` set to its operation id (for the `name@op` forms)
  const tagged: Record<string, (a: Args) => EvalOutput<Part>> = {};
  for (const [k, f] of Object.entries(kinds))
    tagged[k] = (a) => {
      opId = a.op.id;
      return f(a);
    };
  return {
    kinds: tagged,
    release: (p) => {
      p.dispose();
    },
  };
}
