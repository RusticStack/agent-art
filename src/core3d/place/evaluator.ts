// Placement as a recipe step: operation kind `place`. Its params are a `PlaceSpec` (name, size,
// relations, one_side, symmetry); input 0 is the parent body, further inputs are earlier `place`
// steps whose parts it may name. The relations are stored, never the coordinates: each rebuild
// resolves them again from the parent as it is now.

import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import type { JsonObject, Placement } from "../doc/types.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { Geometry } from "./geometry.ts";
import type { PlaceResult, PlaceSpec, Placed } from "./relations.ts";
import { place } from "./relations.ts";

/** The value a `place` step yields. */
export interface PlacedValue {
  kind: "placed";
  result: PlaceResult;
}

export const isPlaced = (v: unknown): v is PlacedValue =>
  !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "placed";

/**
 * The `place` operation kind for a document evaluator. `meshOf` turns the parent's value into
 * a region mesh (for an exact part: `partMesh(cad, part)`); one geometry is kept per parent value.
 */
export function placeKind<R>(meshOf: (value: R) => RegionMesh) {
  const cache = new WeakMap<object, Geometry>();
  return (args: EvalArgs<R | PlacedValue>): EvalOutput<R | PlacedValue> => {
    const [parent, ...rest] = args.inputs;
    if (!parent || parent.value === undefined || isPlaced(parent.value))
      throw new Error(
        `place ${args.op.id}: input 0 must be the parent body. Retry: inputs ["<body op>", ...earlier place steps].`,
      );
    const pv = parent.value as R;
    let geo = cache.get(pv as object);
    if (!geo) {
      geo = new Geometry(meshOf(pv));
      cache.set(pv as object, geo);
    }
    const others: Placed[] = rest.flatMap((i) =>
      isPlaced(i.value) ? i.value.result.parts : [],
    );
    const spec = args.params as unknown as PlaceSpec;
    const result = place(geo, spec, others);
    return {
      value: { kind: "placed", result },
      names: result.parts.map((p) => `${args.op.id}:${p.name}`),
    };
  };
}

/** A resolved part as a document placement; `relation` keeps the relations that produced it. */
export function toPlacement(p: Placed, spec: PlaceSpec): Placement {
  return {
    position: p.centre,
    rotation: p.rotation,
    scale: 1,
    relation: JSON.parse(
      JSON.stringify({
        relations: spec.relations,
        ...(p.twinOf ? { mirrorOf: p.twinOf } : {}),
      }),
    ) as JsonObject,
  };
}
