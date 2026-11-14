// The hard-surface evaluator: every exact kind in one map, registered in a fixed order so a
// document that uses forms, features, patterns, placement and finish evaluates in one call.
// Order (a later kind of the same name wins): the kernel's own kinds, forms (their `mirror`
// replaces the kernel's), features, patterns, cable and glass, then `finish`. Every kind that yields a part is
// wrapped by `afterFinish`, so a step after a finish that removes finish faces is refused with
// the moveOp call that puts the finish last. `place` yields placed parts, not a solid, and is
// added unwrapped.

import { loadCad } from "../backends/cad.ts";
import type { Cad } from "../backends/cad.ts";
import { Rebuilder } from "../doc/rebuild.ts";
import type {
  EvalArgs,
  EvalOutput,
  Evaluator,
  RebuildReport,
} from "../doc/rebuild.ts";
import type { AssetDoc } from "../doc/types.ts";
import { libraryLost } from "../kernel/exact/errors.ts";

/** The message start of a `library.lost` refusal. */
const LOST = /^The CAD library stopped/;
import { exactEvaluator } from "../kernel/exact/evaluator.ts";
import { Part } from "../kernel/exact/part.ts";
import { placeKind } from "../place/evaluator.ts";
import type { PlacedValue } from "../place/evaluator.ts";
import { partMesh } from "../place/geometry.ts";
import { featureKinds } from "./features.ts";
import { cableKinds } from "./cable.ts";
import { afterFinish, renewedFinishKinds } from "./finish.ts";
import { formKinds } from "./forms.ts";
import { glassKinds } from "./glass.ts";
import { patternKinds } from "./patterns.ts";
import { roundDetailKinds } from "./round-detail.ts";
import { surfaceDetailKinds } from "./surface-detail.ts";
import { profileKinds } from "./profile.ts";
import { turnedKinds } from "./turned.ts";
import { roundFeatureKinds } from "./round-features.ts";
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
        ...turnedKinds(cad),
        ...roundFeatureKinds(cad),
        ...featureKinds(cad),
        ...patternKinds(cad),
        ...roundDetailKinds(cad),
        ...surfaceDetailKinds(cad),
        ...cableKinds(cad),
        ...glassKinds(cad),
        // each finish step runs on a new library instance: the build's instance only grows
        ...renewedFinishKinds(cad),
      } as unknown as Parameters<typeof withRefs>[1],
      opts,
    ),
  ) as unknown as Record<string, Kind>;
  const place = placeKind<Part>((p) => partMesh(cad, p)) as unknown as Kind;
  // a step during which the library instance stopped (abort, memory fault) is refused as
  // `library.lost` with its step; the parts of that instance are not read again
  const guarded: Record<string, Kind> = {};
  for (const [k, fn] of Object.entries({ ...solid, place }))
    guarded[k] = (a) => {
      const lost = (e: unknown): never => {
        throw libraryLost(e, `step "${a.op.id}" (${a.op.kind})`);
      };
      try {
        const r = fn(a);
        return r instanceof Promise ? r.catch(lost) : r;
      } catch (e) {
        return lost(e);
      }
    };
  return {
    kinds: guarded,
    release: (v) => {
      if (!(v instanceof Part)) return;
      try {
        v.dispose();
      } catch {
        // a part of a library instance that stopped: nothing left to free
      }
    },
  };
}

/**
 * Rebuilds a document on a hard evaluator; when the library instance stops during the
 * rebuild (`library.lost`), a new instance is started and the whole document rebuilt once on
 * it. `restarted` says where the first instance stopped. `fresh` loads the new instance
 * (default: a new library instance, not the cached one).
 */
export async function rebuildHard(
  cad: Cad,
  doc: AssetDoc,
  opts: RefOptions = {},
  fresh: () => Promise<Cad> = () => loadCad({ fresh: true }),
): Promise<{
  report: RebuildReport<HardValue>;
  cad: Cad;
  rebuilder: Rebuilder<HardValue>;
  restarted: string | null;
}> {
  let rb = new Rebuilder<HardValue>(buildEvaluator(cad, opts));
  let report = await rb.rebuild(doc);
  if (!report.error || !LOST.test(report.error.message))
    return { report, cad, rebuilder: rb, restarted: null };
  const why = report.error.message.split(" Where:")[0]!;
  try {
    rb.dispose();
  } catch {
    // the stopped instance's parts
  }
  const next = await fresh();
  rb = new Rebuilder<HardValue>(buildEvaluator(next, opts));
  report = await rb.rebuild(doc);
  return {
    report,
    cad: next,
    rebuilder: rb,
    restarted: `${why} A new library instance was started and the document rebuilt on it${report.error ? `; it failed again at "${report.error.id}"` : ""}.`,
  };
}
