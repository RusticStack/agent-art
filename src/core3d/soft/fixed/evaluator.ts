// Fixed-topology kinds for the document's Rebuilder, beside the soft kinds:
//   freeze  params { hash?, tolerance? }        input 0: a soft body. With `hash`, a body whose
//                                               connectivity no longer matches is refused (an
//                                               earlier step changed it; morphs and weights would
//                                               no longer fit).
//   frozen  params { hash }                     no inputs: the mesh stored in the document's
//                                               `frozen` section (freezeIntoDoc); the hash must match.
//   fixed   params { statements, pose? }        input 0: a frozen body; input 1 (optional): a second
//                                               frozen body for { morph: "difference" }.
// `fixedTopologyKinds` also wraps every soft kind so it refuses a frozen input (they re-mesh or
// add faces) and names the fixed statement to use instead.
import type { EvalArgs, EvalOutput } from "../../doc/rebuild.ts";
import { setSection } from "../../doc/edit.ts";
import type { AssetDoc, EditResult, JsonObject } from "../../doc/types.ts";
import type { MeshKernel } from "../../kernel/mesh/index.ts";
import type { RefSource } from "../../ref/placed.ts";
import { softKinds } from "../evaluator.ts";
import type { SoftBody } from "../types.ts";
import { fixedFromJSON, fixedToJSON } from "./json.ts";
import {
  fail,
  type FixedMesh,
  freezeMesh,
  landmarkAt,
  toRegionMesh,
} from "./mesh.ts";
import { posed } from "./morphs.ts";
import { applyFixed, type FixedStatement, hashLine } from "./statements.ts";

/** A soft body that is frozen: its mesh is the posed shape, `fixed` the frozen mesh itself. */
export interface FixedBody extends SoftBody {
  fixed: FixedMesh;
  /** Morph weights the mesh is shown at. */
  pose: { [name: string]: number };
}

/** The soft body of a frozen mesh at a pose. */
export function fixedBody(
  f: FixedMesh,
  report: string[],
  pose: { [name: string]: number } = {},
): FixedBody {
  const P = posed(f, pose);
  return {
    mesh: toRegionMesh(f, P),
    lines: [],
    landmarks: f.landmarks.map((l) => ({
      name: l.name,
      at: landmarkAt(f, l.name, P),
    })),
    report,
    fixed: f,
    pose: { ...pose },
  };
}

export const isFixed = (v: unknown): v is FixedBody =>
  !!v && typeof v === "object" && "fixed" in v;

type Kind = (a: EvalArgs<SoftBody>) => EvalOutput<SoftBody>;

const STEER =
  'a frozen mesh keeps its connectivity: use kind "fixed" with sculpt, handle or morph statements, or edit the steps before the freeze';

/** The three fixed-topology kinds. `frozen` is the document's `frozen` section (for kind "frozen"). */
export function fixedKinds(
  opts: { frozen?: JsonObject | null } = {},
): Record<string, Kind> {
  const out = (b: FixedBody): EvalOutput<SoftBody> => ({
    value: b,
    names: [
      ...b.fixed.regions.map((r) => `${opName(b)}:${r.name}`),
      ...b.fixed.landmarks.map((l) => `${opName(b)}:${l.name}`),
    ],
  });
  const opName = (b: FixedBody) => b.mesh.regions[0]?.op ?? "frozen";
  return {
    freeze: (a) => {
      const v = a.inputs[0]?.value;
      if (!v)
        throw fail(
          "freeze.input",
          "freeze needs a body as input 1",
          a.op.id,
          'inputs: ["<a skin, blend or join>"]',
        );
      if (isFixed(v))
        return out(
          fixedBody(
            v.fixed,
            ["already frozen; ids kept.", hashLine(v.fixed)],
            v.pose,
          ),
        );
      const p = a.params as { hash?: string; tolerance?: number };
      const r = freezeMesh(v, { tolerance: p.tolerance });
      if (p.hash && p.hash !== r.fixed.hash)
        throw fail(
          "freeze.changed",
          `the body before the freeze now has connectivity ${r.fixed.hash}, the freeze states ${p.hash}: an earlier step changed its vertices or faces, so morphs, weights and UVs made on it would no longer fit`,
          a.op.id,
          `undo the earlier edit, or state hash "${r.fixed.hash}" to accept the new topology (its morphs must be made again)`,
        );
      return out(fixedBody(r.fixed, r.report));
    },
    frozen: (a) => {
      if (!opts.frozen)
        throw fail(
          "frozen.section",
          "the document has no frozen mesh",
          a.op.id,
          "freeze a body and store it with freezeIntoDoc, or use kind freeze on a body",
        );
      const f = fixedFromJSON(opts.frozen);
      const want = (a.params as { hash?: string }).hash;
      if (want && want !== f.hash)
        throw fail(
          "frozen.hash",
          `the stored frozen mesh has connectivity ${f.hash}, the step states ${want}`,
          a.op.id,
          `state hash "${f.hash}"`,
        );
      return out(fixedBody(f, [hashLine(f)]));
    },
    fixed: (a) => {
      const v = a.inputs[0]?.value;
      if (!isFixed(v))
        throw fail(
          "fixed.input",
          "fixed statements need a frozen body as input 1",
          a.op.id,
          'add a step { kind: "freeze", inputs: ["<the body>"] } and use it as input',
        );
      const o = a.inputs[1]?.value;
      if (a.inputs[1] && !isFixed(o))
        throw fail(
          "fixed.input",
          "input 2 must be a frozen body (for a morph difference)",
          a.op.id,
          "freeze it first",
        );
      const p = a.params as {
        statements?: FixedStatement[];
        pose?: { [k: string]: number };
      };
      const r = applyFixed(
        v.fixed,
        p.statements ?? [],
        isFixed(o) ? o.fixed : undefined,
      );
      return out(fixedBody(r.fixed, r.report, p.pose ?? {}));
    },
  };
}

/** Every soft kind, refusing frozen inputs, plus the fixed-topology kinds. */
export function fixedTopologyKinds(
  k: MeshKernel,
  opts: { refs?: RefSource; frozen?: JsonObject | null } = {},
): Record<string, Kind> {
  const soft = softKinds(k, { refs: opts.refs });
  const guarded: Record<string, Kind> = {};
  for (const [name, fn] of Object.entries(soft))
    guarded[name] = (a) => {
      const i = a.inputs.findIndex(
        (x) => isFixed(x.value) || !!x.value?.mesh.frozen,
      );
      if (i >= 0)
        throw fail(
          `${name}.frozen`,
          `${name} refused: input ${i + 1} (${a.inputs[i].ref}) is frozen and ${name} would change its connectivity`,
          a.op.id,
          STEER,
        );
      return fn(a);
    };
  return { ...guarded, ...fixedKinds({ frozen: opts.frozen }) };
}

/** Stores a frozen mesh in the document's `frozen` section (one-way per version: the recipe then reads it with kind "frozen"). */
export function freezeIntoDoc(doc: AssetDoc, f: FixedMesh): EditResult {
  return setSection(doc, "frozen", fixedToJSON(f));
}
