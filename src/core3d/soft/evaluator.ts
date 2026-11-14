// The soft-body evaluator: the soft kinds for the document's Rebuilder, beside the hard-surface
// evaluator (a soft step yields a SoftBody, a hard step an exact Part, so the two are separate
// maps; a tool that mixes them meshes the exact parts and joins them here as `mesh` bodies).
// Kinds:
//   skin    params SkinSpec                                  no inputs
//   blend   params BlendSpec                                 no inputs
//   sculpt  params { ops: SculptOp[] }                       input 0: the body
//   join    params { parts?: { mirror?, subtract? }[] }      inputs: the bodies (each named by its op id)
//   band    params BandsSpec                                 input 0: the body
//   recess  params RecessesSpec                              input 0: the body
//   facet   params FacetBodyOptions                          input 0: the body
//   from_views params FromViewsSpec (outlines of the reference set by name; the set is an evaluator option)
//   run_in  params { length, dir?, flare? }                  input 0: the body, input 1: the body it runs into
//   continue params { length }                               input 0: the body, input 1: the body it continues into
//   bridge  params BridgeSpec (plan, thickness, from, to)    input 0: the first body, input 1: the second (optional)
//   craft   params CraftSpec (body list, join, compare)      no inputs (the whole craft in one call)
// Every kind works on copies, so cached results never change.
import type { EvalArgs, EvalOutput, Evaluator } from "../doc/rebuild.ts";
import type { JsonObject } from "../doc/types.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { buildBlend } from "./blend.ts";
import type { BlendSpec } from "./blend.ts";
import { facetBody, joinBodies } from "./join.ts";
import { buildFacets, type FacetsSpec } from "./facets.ts";
import type { FacetBodyOptions } from "./join.ts";
import { sculptAll } from "./sculpt.ts";
import type { SculptOp } from "./sculpt.ts";
import { buildSkin } from "./skin.ts";
import type { SkinSpec } from "./skin.ts";
import type { SoftBody } from "./types.ts";
import { addBands } from "./band.ts";
import type { BandsSpec } from "./band.ts";
import { cutRecesses } from "./recess.ts";
import { buildFromViews, type FromViewsSpec } from "./fromviews.ts";
import { buildPlanform, type PlanformSpec } from "./planform.ts";
import { continueInto, runIn, type RunInOptions } from "./runin.ts";
import { buildBridge, type BridgeSpec } from "./bridge.ts";
import { buildCraft, type CraftSpec } from "./craft.ts";
import { referencesOf, type RefSource } from "../ref/placed.ts";
import type { RecessesSpec } from "./recess.ts";

type Kind = (a: EvalArgs<SoftBody>) => EvalOutput<SoftBody>;

const namesOf = (b: SoftBody): string[] => [
  ...b.mesh.regions.map((r) => r.name),
  ...b.lines.map((l) => l.name),
  ...b.landmarks.map((l) => `${b.mesh.regions[0]?.op ?? ""}:${l.name}`),
];

const copy = (b: SoftBody): SoftBody => ({
  ...b,
  mesh: {
    ...b.mesh,
    positions: Float64Array.from(b.mesh.positions),
    triangles: Uint32Array.from(b.mesh.triangles),
    region: Uint32Array.from(b.mesh.region),
    regions: b.mesh.regions.map((r) => ({ ...r })),
    hardEdges: Uint32Array.from(b.mesh.hardEdges),
  },
  lines: b.lines.map((l) => ({
    ...l,
    points: l.points.map((p) => [...p] as typeof p),
  })),
  landmarks: b.landmarks.map((l) => ({ ...l })),
});

function inputBody(a: EvalArgs<SoftBody>, i: number): SoftBody {
  const v = a.inputs[i]?.value;
  if (!v)
    throw new KernelError(
      `${a.op.kind}.input`,
      `${a.op.kind} needs a body as input ${i + 1}`,
      a.op.id,
      `inputs: ["<an earlier skin, blend or join>"]`,
    );
  return copy(v);
}

/** The soft kinds, for an evaluator of their own or to be spread into another map. */
export function softKinds(
  k: MeshKernel,
  opts: { refs?: RefSource } = {},
): Record<string, Kind> {
  const out = (value: SoftBody): EvalOutput<SoftBody> => ({
    value,
    names: namesOf(value),
  });
  return {
    skin: (a) => out(buildSkin(a.op.id, a.params as unknown as SkinSpec)),
    blend: (a) => out(buildBlend(k, a.op.id, a.params as unknown as BlendSpec)),
    sculpt: (a) => {
      const body = inputBody(a, 0);
      const owner = body.mesh.regions[0]?.op ?? a.inputs[0].ref;
      const ops = ((a.params as JsonObject).ops ?? [
        a.params,
      ]) as unknown as SculptOp[];
      return out(sculptAll(body, owner, ops));
    },
    join: (a) => {
      const parts = ((a.params as JsonObject).parts ?? []) as {
        mirror?: boolean;
        subtract?: boolean;
      }[];
      return out(
        joinBodies(
          k,
          a.op.id,
          a.inputs.map((inp, i) => {
            const body = inputBody(a, i);
            return {
              name: body.mesh.regions[0]?.op ?? inp.ref,
              body,
              mirror: parts[i]?.mirror,
              subtract: parts[i]?.subtract,
            };
          }),
        ),
      );
    },
    facets: (a) => out(buildFacets(a.op.id, a.params as unknown as FacetsSpec)),
    band: (a) =>
      out(
        addBands(k, inputBody(a, 0), a.op.id, a.params as unknown as BandsSpec),
      ),
    recess: (a) =>
      out(
        cutRecesses(
          k,
          inputBody(a, 0),
          a.op.id,
          a.params as unknown as RecessesSpec,
        ),
      ),
    facet: (a) =>
      out(
        facetBody(k, inputBody(a, 0), a.params as unknown as FacetBodyOptions),
      ),
    run_in: (a) =>
      out(
        runIn(
          a.op.id,
          inputBody(a, 0),
          inputBody(a, 1),
          a.params as unknown as RunInOptions,
        ),
      ),
    bridge: (a) =>
      out(
        buildBridge(
          a.op.id,
          a.params as unknown as BridgeSpec,
          inputBody(a, 0),
          a.inputs[1] ? inputBody(a, 1) : null,
          {
            refs: opts.refs
              ? referencesOf(opts.refs)
              : { pictures: [], outlines: [] },
          },
        ),
      ),
    craft: (a) =>
      out(
        buildCraft(a.op.id, a.params as unknown as CraftSpec, {
          refs: opts.refs
            ? referencesOf(opts.refs)
            : { pictures: [], outlines: [] },
          kernel: k,
        }),
      ),
    continue: (a) =>
      out(
        continueInto(
          a.op.id,
          inputBody(a, 0),
          inputBody(a, 1),
          a.params as unknown as { length: number },
        ),
      ),
    planform: (a) =>
      out(
        buildPlanform(a.op.id, a.params as unknown as PlanformSpec, {
          refs: opts.refs
            ? referencesOf(opts.refs)
            : { pictures: [], outlines: [] },
        }),
      ),
    from_views: (a) =>
      out(
        buildFromViews(a.op.id, a.params as unknown as FromViewsSpec, {
          refs: opts.refs
            ? referencesOf(opts.refs)
            : { pictures: [], outlines: [] },
        }),
      ),
  };
}

/** An evaluator with only the soft kinds. */
export function buildSoftEvaluator(
  k: MeshKernel,
  opts: { refs?: RefSource } = {},
): Evaluator<SoftBody> {
  return { kinds: softKinds(k, opts) };
}
