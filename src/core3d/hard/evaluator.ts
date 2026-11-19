// The hard-surface evaluator: every exact kind in one map, registered in a fixed order so a
// document that uses forms, features, patterns, placement and finish evaluates in one call.
// Order (a later kind of the same name wins): the kernel's own kinds, forms (their `mirror`
// replaces the kernel's), features, patterns, cable, glass and the hardware kit, then `finish`. Every kind that yields a part is
// wrapped by `afterFinish`, so a step after a finish that removes finish faces is refused with
// the moveOp call that puts the finish last. `place` yields placed parts, not a solid, and is
// added unwrapped.

import { loadCad } from "../backends/cad.ts";
import type { Cad } from "../backends/cad.ts";
import type {
  EvalArgs,
  EvalOutput,
  Evaluator,
  RebuildReport,
} from "../doc/rebuild.ts";
import { HardBuilder, buildReply } from "./build.ts";
import type { BuildOptions, BuildReport, PartialOptions } from "./build.ts";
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
import { kitKinds } from "./kit.ts";
import { patternKinds } from "./patterns.ts";
import { roundDetailKinds } from "./round-detail.ts";
import { surfaceDetailKinds } from "./surface-detail.ts";
import { profileKinds } from "./profile.ts";
import { turnedKinds } from "./turned.ts";
import { roundFeatureKinds } from "./round-features.ts";
import { refContext, withRefs } from "./refs.ts";
import { perBody } from "./bodies.ts";
import type { RefContext, RefOptions } from "./refs.ts";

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
  "kit",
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
): Evaluator<HardValue> & { refs: RefContext | undefined } {
  const refd = withRefs(
    cad,
    perBody({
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
      ...kitKinds(cad),
      // each finish step runs on a new library instance: the build's instance only grows
      ...renewedFinishKinds(cad),
    } as unknown as Parameters<typeof withRefs>[1]),
    opts,
  );
  const solid = afterFinish(refd) as unknown as Record<string, Kind>;
  const place = placeKind<Part>((p) => partMesh(cad, p)) as unknown as Kind;
  // a step during which the library instance stopped (abort, memory fault) is refused as
  // `library.lost` with its step; the parts of that instance are not read again
  const guarded: Record<string, Kind> = {};
  for (const [k, fn] of Object.entries({ ...solid, place }))
    guarded[k] = (a0) => {
      // mesh rules (`place/mesh.ts`) are read when the document is meshed, not by a kind
      const a =
        a0.params && typeof a0.params === "object" && "mesh" in a0.params
          ? withoutMesh(a0)
          : a0;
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
    // the parts the refs know (a result made in a worker is recorded as if it ran here)
    refs: refContext(refd),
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

function withoutMesh(a: EvalArgs<HardValue>): EvalArgs<HardValue> {
  const { mesh: _m, ...params } = a.params as Record<string, unknown>;
  const p = params as EvalArgs<HardValue>["params"];
  return { ...a, params: p, op: { ...a.op, params: p as never } };
}

/** How a document's hard-surface rebuild runs (`rebuildHard`). */
export interface RebuildHardOptions extends PartialOptions {
  /** Stop at the first refusal (the old behaviour); default: every refusal listed. */
  stopAtFirst?: boolean;
  /** Check mode: placement and size checks of every statement, no cut or join. */
  check?: boolean;
  /** The builder to reuse (its cache): one per document and library instance. */
  builder?: HardBuilder;
  /** "later": a draft without the finish statements; the reply says the finish is owed. */
  finish?: "later" | "now";
}

/** A builder's report in the shape of the document's rebuild report (the first refusal is its error). */
function asRebuildReport(b: BuildReport): RebuildReport<HardValue> {
  const first = b.refusals.find((x) => x.class === "refused");
  const report: RebuildReport<HardValue> = {
    ok: !first,
    ran: b.ran.map((x) => x.id),
    reused: b.reused.length,
    results: b.results,
    names: b.names,
    ms: b.ms,
  };
  if (first)
    report.error = {
      id: first.id,
      message: `${first.cause}${first.place ? ` Where: ${first.place}` : ""}${first.fix ? ` Fix: ${first.fix}` : ""}`,
    };
  return report;
}

/**
 * Rebuilds a document's hard surface through the builder (`build.ts`): every refusal listed
 * (`build`, its reply `lines`), the model of what built, the cache of `o.builder` reused;
 * `o.stopAtFirst` stops at the first refusal as the rebuild did before, `o.check` runs check
 * mode. `report` keeps the old shape: its `error` is the first refusal. When the library
 * instance stops (`library.lost`), a new instance is started and the whole document rebuilt
 * once on it; `restarted` says where the first one stopped. `fresh` loads the new instance
 * (default: a new library instance, not the cached one).
 */
export async function rebuildHard(
  cad: Cad,
  doc: AssetDoc,
  opts: BuildOptions = {},
  fresh: () => Promise<Cad> = () => loadCad({ fresh: true }),
  o: RebuildHardOptions = {},
): Promise<{
  report: RebuildReport<HardValue>;
  build: BuildReport;
  lines: string[];
  cad: Cad;
  builder: HardBuilder;
  restarted: string | null;
}> {
  const how = {
    check: o.check,
    stopAtFirst: o.stopAtFirst,
    ...(o.only ? { only: o.only } : {}),
    ...(o.upto !== undefined ? { upto: o.upto } : {}),
    ...(o.finish ? { finish: o.finish } : {}),
  };
  let builder = o.builder ?? new HardBuilder(cad, opts);
  let build = await builder.build(doc, how);
  const lost = build.refusals.find(
    (x) => x.code === "library.lost" || LOST.test(x.cause),
  );
  if (!lost)
    return {
      report: asRebuildReport(build),
      build,
      lines: buildReply(build),
      cad,
      builder,
      restarted: null,
    };
  try {
    builder.dispose();
  } catch {
    // the stopped instance's parts
  }
  const next = await fresh();
  builder = new HardBuilder(next, opts);
  build = await builder.build(doc, how);
  const report = asRebuildReport(build);
  return {
    report,
    build,
    lines: buildReply(build),
    cad: next,
    builder,
    restarted: `${lost.cause} A new library instance was started and the document rebuilt on it${report.error ? `; it failed again at "${report.error.id}"` : ""}.`,
  };
}
