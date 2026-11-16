// One statement for the pair: `doc.surface.detail.features` names what is detail, and one
// document gives both builds. The detailed build is the document as it is; the plain build is a
// copy with the named features dropped:
// - "<op id>": the whole statement (a cut, a pocket, a fastener, a kit item). Statements that take
//   it as input take its own first input instead; a body with no input is left out of the unions
//   that take it.
// - "<op id>.<key>": one detail inside a statement's params (a profile's `ridges`, `band`,
//   `panel`, `border`): that key is removed from the copy.
// The hard layer is not edited for this; a statement flag (`as: "map"` on a kit item, `detail:
// true` on a profile detail) read at build time would say the same in place (see the handover).

import type { AssetDoc, JsonObject, Operation } from "../doc/types.ts";
import { meshRulesOf } from "../place/mesh.ts";
import type { StatedRule } from "../place/mesh.ts";

export interface DetailSpec {
  /** What is detail: op ids, or "<op id>.<params key>" for a detail inside a statement. */
  features: string[];
  /** How far off the plain surface the bake looks, mm (default 3). */
  cage_mm?: number;
  /** Occlusion rays and reach of the bake (`bakeDetail`), or false. */
  occlusion?: { rays?: number; distance?: number; smooth?: number } | false;
  /** Detail deeper than this is a "keep as geometry" candidate (default 1.5 mm). */
  keep?: { mm?: number; texels?: number };
}

export interface PlainDoc {
  /** The document without the detail: build it for the plain mesh. */
  doc: AssetDoc;
  /** What was dropped, in words. */
  dropped: string[];
  /** Statements that name a face of a dropped one (the build will refuse them). */
  orphans: string[];
  text: string;
}

/**
 * Mesh rules of dropped statements kept in the plain document, so both builds mesh their shared
 * bodies alike (`bakeDetail` pairs stay aligned): each dropped statement's rules, with the bodies
 * they meant in the detailed document, go to the next statement kept (at the front of its own
 * rules), or to the last one kept when none follows; run order is kept.
 */
function carryMeshRules(
  doc: AssetDoc,
  ops: Operation[],
  whole: Set<string>,
): void {
  const carries = doc.ops.some(
    (o) => whole.has(o.id) && !!o.params && "mesh" in o.params,
  );
  if (!carries) return;
  const rules = meshRulesOf(doc.ops);
  const kept = new Set(ops.map((o) => o.id));
  const order = doc.ops.map((o) => o.id);
  const moved = new Map<string, { front: JsonObject[]; back: JsonObject[] }>();
  for (const [i, id] of order.entries()) {
    if (!whole.has(id)) continue;
    const mine = rules.filter((r) => r.from === id);
    if (!mine.length) continue;
    const next = order.slice(i + 1).find((x) => kept.has(x));
    const prev = [...order.slice(0, i)].reverse().find((x) => kept.has(x));
    const to = next ?? prev;
    if (!to) continue;
    const slot = moved.get(to) ?? { front: [], back: [] };
    moved.set(to, slot);
    (next ? slot.front : slot.back).push(...mine.map(asJson));
  }
  for (const o of ops) {
    const slot = moved.get(o.id);
    if (!slot) continue;
    // the statement's own rules keep meaning its own bodies (resolved as in the detailed document)
    const own = rules.filter((r) => r.from === o.id).map(asJson);
    (o.params as JsonObject).mesh = [...slot.front, ...own, ...slot.back];
  }
}

const asJson = (r: StatedRule): JsonObject =>
  ({
    match: r.match,
    ...(r.tolerance !== undefined ? { tolerance: r.tolerance } : {}),
    ...(r.angle !== undefined ? { angle: r.angle } : {}),
  }) as JsonObject;

/** The plain document: the detailed one with the features named in `features` dropped. */
export function plainDoc(doc: AssetDoc, features: string[]): PlainDoc {
  if (!Array.isArray(features) || !features.length)
    throw new Error(
      'detail: features is empty; name what is detail, e.g. { features: ["grooves", "fg.ridges"] } (op ids, or an op id and a params key)',
    );
  const ids = new Set(doc.ops.map((o) => o.id));
  let ops: Operation[] = doc.ops.map((o) => ({
    ...o,
    params: JSON.parse(JSON.stringify(o.params ?? {})) as JsonObject,
    inputs: [...(o.inputs ?? [])],
  }));
  const dropped: string[] = [];
  const whole = new Set<string>();
  for (const f of features) {
    if (ids.has(f)) {
      whole.add(f);
      continue;
    }
    const dot = f.indexOf(".");
    const op = dot > 0 ? f.slice(0, dot) : "";
    const key = dot > 0 ? f.slice(dot + 1) : "";
    const o = ops.find((x) => x.id === op);
    if (!o)
      throw new Error(
        `detail: "${f}" is neither a statement nor "<statement>.<key>"; statements: ${[...ids].slice(0, 30).join(", ")}`,
      );
    const p = o.params as JsonObject;
    if (!(key in p))
      throw new Error(
        `detail: statement "${op}" has no "${key}" in its params (it has ${Object.keys(p).join(", ") || "none"})`,
      );
    delete p[key];
    dropped.push(`${op}.${key} (${o.kind} detail)`);
  }
  // whole statements, in run order: their takers take their first input instead
  for (const id of doc.ops.map((o) => o.id)) {
    if (!whole.has(id)) continue;
    const o = ops.find((x) => x.id === id)!;
    const to = o.inputs[0];
    ops = ops.filter((x) => x.id !== id);
    for (const x of ops) {
      if (!x.inputs.includes(id)) continue;
      const next: string[] = [];
      for (const i of x.inputs) {
        const r = i === id ? to : i;
        if (r !== undefined && !next.includes(r)) next.push(r);
      }
      x.inputs = next;
    }
    dropped.push(
      `${id} (${o.kind}${to ? `; its takers take ${to}` : "; a body, left out of what took it"})`,
    );
  }
  carryMeshRules(doc, ops, whole);
  const orphans: string[] = [];
  for (const x of ops) {
    const s = JSON.stringify(x.params);
    for (const id of whole)
      if (s.includes(`"${id}:`) || s.includes(`"${id}.`))
        orphans.push(`${x.id} names a face of ${id}`);
  }
  const plain: AssetDoc = { ...doc, ops };
  return {
    doc: plain,
    dropped,
    orphans,
    text: `detail: the plain build drops ${dropped.join(", ")}${orphans.length ? `; WARNING: ${orphans.join("; ")} (the plain build refuses it: name a face of the plain body instead)` : ""}`,
  };
}
