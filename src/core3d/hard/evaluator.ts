// The hard-surface evaluator: every exact kind in one map, registered in a fixed order so a
// document that uses forms, features, patterns, placement and finish evaluates in one call.
// Order (a later kind of the same name wins): the kernel's own kinds, forms (their `mirror`
// replaces the kernel's), features, patterns, cable and glass, then `finish`. Every kind that yields a part is
// wrapped by `afterFinish`, so a step after a finish that removes finish faces is refused with
// the moveOp call that puts the finish last. `place` yields placed parts, not a solid, and is
// added unwrapped.

import type { Cad } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput, Evaluator } from "../doc/rebuild.ts";
import { exactEvaluator } from "../kernel/exact/evaluator.ts";
import { Part } from "../kernel/exact/part.ts";
import { placeKind } from "../place/evaluator.ts";
import type { PlacedValue } from "../place/evaluator.ts";
import { partMesh } from "../place/geometry.ts";
import { featureKinds } from "./features.ts";
import { cableKinds } from "./cable.ts";
import { afterFinish, finishKinds } from "./finish.ts";
import { formKinds } from "./forms.ts";
import { glassKinds } from "./glass.ts";
import { patternKinds } from "./patterns.ts";
import { profileKinds } from "./profile.ts";
import { withRefs } from "./refs.ts";
import type { RefOptions } from "./refs.ts";

export type { RefOptions };

/** What a hard-surface step yields: an exact part, or the parts a `place` step resolved. */
export type HardValue = Part | PlacedValue;

type Kind = (
  a: EvalArgs<HardValue>,
) => EvalOutput<HardValue> | Promise<EvalOutput<HardValue>>;

/** The kind groups in registration order, for replies and help. */
export const KIND_ORDER = [
  "kernel",
  "forms",
  "features",
  "patterns",
  "cable",
  "glass",
  "place",
  "finish",
] as const;

/**
 * One evaluator with every hard-surface kind. `release` frees a dropped part's library
 * objects; placed values hold none. `opts.refs` (a reference set or tracing document) lets
 * outline params name traced outlines (`{ ref }`, see `refs.ts`); `opts.origin_px` is the
 * picture pixel of the world origin per picture (default the picture centre).
 */
export function buildEvaluator(
  cad: Cad,
  opts: RefOptions = {},
): Evaluator<HardValue> {
  const solid = afterFinish(
    withRefs(
      cad,
      {
        ...exactEvaluator(cad).kinds,
        ...formKinds(cad),
        ...profileKinds(cad),
        ...featureKinds(cad),
        ...patternKinds(cad),
        ...cableKinds(cad),
        ...glassKinds(cad),
        ...finishKinds(cad),
      } as unknown as Parameters<typeof withRefs>[1],
      opts,
    ),
  ) as unknown as Record<string, Kind>;
  const place = placeKind<Part>((p) => partMesh(cad, p)) as unknown as Kind;
  return {
    kinds: { ...solid, place },
    release: (v) => {
      if (v instanceof Part) v.dispose();
    },
  };
}
