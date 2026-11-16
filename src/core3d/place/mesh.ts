// The mesh of a built document: one chord tolerance and angle for the build, and mesh rules that
// statements carry for their own bodies or for bodies by name or pattern. This is the one path
// that meshes a hard-surface document for unwrap, bake, sheets and export.
//   statement params: mesh: { tolerance?, angle?, match? } | [ ... ]
//     without `match`: the statement's own bodies (a form statement its body, a feature the body
//     it was cut into, a union every body that leads into it); with `match`: body names or
//     patterns ("*" any run of characters), one or a list. A chamfer or round strip (a finish's)
//     is its own entry `<body>/chamfer` or `<body>/round`, the body of the edge it replaced:
//     match: "*/chamfer" (every chamfer strip), "frame/*" (the frame's strips); a rule on "frame"
//     alone leaves its strips at the build's setting or their own rule.
//   meshDocument(cad, part, doc, { tolerance: 0.0002, angle: 0.3 })
//     -> { mesh, perBody, lines, rules }
// Rules apply in run order; a later rule on the same body wins. Without any rule the mesh is the
// part's own mesh at the build's setting, as `partMesh` makes it. The rules never change a
// statement's result: the builder leaves `mesh` out of what it builds and caches.

import type { Cad } from "../backends/cad.ts";
import type { AssetDoc, Operation } from "../doc/types.ts";
import type { Part } from "../kernel/exact/part.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { bodyOfOps, meshBodies } from "../hard/mesh-bodies.ts";
import type { MeshRule } from "../hard/mesh-bodies.ts";
import { PlaceError } from "./errors.ts";

export interface DocumentMeshOptions {
  /** Chord tolerance of the build, metres (default 0.0002). */
  tolerance?: number;
  /** Angle between facets of the build, radians (default 0.3). */
  angle?: number;
  /** Rules given by the caller, after the statements' own. */
  bodies?: MeshRule[];
}

export interface StatedRule extends MeshRule {
  /** The statement that carries the rule. */
  from?: string;
}

export interface DocumentMesh {
  mesh: RegionMesh;
  perBody: {
    body: string;
    triangles: number;
    tolerance: number;
    angle: number;
  }[];
  lines: string[];
  /** The rules in force, in run order, each with its match resolved. */
  rules: StatedRule[];
}

const KEYS = new Set(["tolerance", "angle", "match"]);

const bad = (where: string, cause: string, retry: string) =>
  new PlaceError("place.mesh", `mesh rule refused: ${cause}`, where, retry);

function check(r: Record<string, unknown>, where: string): void {
  for (const k of Object.keys(r))
    if (!KEYS.has(k))
      throw bad(
        where,
        `mesh has no "${k}"; it takes tolerance (m), angle (rad) and match (body names or patterns)`,
        `mesh: { tolerance: 0.0005, angle: 0.5, match: "gear*" }`,
      );
  const t = r.tolerance;
  if (t !== undefined && !(typeof t === "number" && t > 0 && t <= 0.01))
    throw bad(
      where,
      `mesh tolerance ${JSON.stringify(t)} is not a chord in metres above 0 and at most 0.01`,
      `mesh: { tolerance: 0.0005 } (0.5 mm)`,
    );
  const a = r.angle;
  if (a !== undefined && !(typeof a === "number" && a > 0 && a <= 1.5))
    throw bad(
      where,
      `mesh angle ${JSON.stringify(a)} is not an angle in radians above 0 and at most 1.5`,
      `mesh: { angle: 0.5 }`,
    );
  if (t === undefined && a === undefined)
    throw bad(
      where,
      `mesh sets neither tolerance nor angle, so it does nothing`,
      `mesh: { tolerance: 0.0005, angle: 0.5 }`,
    );
  const m = r.match;
  if (
    m !== undefined &&
    !(
      (typeof m === "string" && m) ||
      (Array.isArray(m) &&
        m.length &&
        m.every((x) => typeof x === "string" && x))
    )
  )
    throw bad(
      where,
      `mesh match must be a body name or pattern, or a list of them`,
      `mesh: { match: ["gear*", "plate"], tolerance: 0.0005 }`,
    );
}

/** The bodies that lead into a statement: form statements up its inputs. */
function bodiesUnder(ops: Operation[]): (id: string) => string[] {
  const by = new Map(ops.map((o) => [o.id, o]));
  const own = bodyOfOps(ops);
  const memo = new Map<string, string[]>();
  const walk = (id: string, depth: number): string[] => {
    const got = memo.get(id);
    if (got) return got;
    const o = by.get(id.split(":")[0]!);
    let out: string[];
    if (!o || o.stage === "form" || !o.inputs?.length || depth > 1000)
      out = [own(id)];
    else
      out = [
        ...new Set(o.inputs.flatMap((i) => walk(i.split(":")[0]!, depth + 1))),
      ];
    memo.set(id, out);
    return out;
  };
  return (id) => walk(id, 0);
}

/** The mesh rules the statements carry, in run order, each with its bodies resolved. */
export function meshRulesOf(ops: Operation[]): StatedRule[] {
  const under = bodiesUnder(ops);
  const out: StatedRule[] = [];
  for (const o of ops) {
    const m = (o.params as Record<string, unknown> | undefined)?.mesh;
    if (m === undefined) continue;
    const list = Array.isArray(m) ? m : [m];
    list.forEach((r, i) => {
      const where = `statement "${o.id}"${list.length > 1 ? ` mesh ${i}` : ""}`;
      if (!r || typeof r !== "object" || Array.isArray(r))
        throw bad(
          where,
          `mesh must be { tolerance?, angle?, match? } or a list of them`,
          `mesh: { tolerance: 0.0005, angle: 0.5 }`,
        );
      const rr = r as Record<string, unknown>;
      check(rr, where);
      out.push({
        match: (rr.match as string | string[] | undefined) ?? under(o.id),
        ...(rr.tolerance !== undefined
          ? { tolerance: rr.tolerance as number }
          : {}),
        ...(rr.angle !== undefined ? { angle: rr.angle as number } : {}),
        from: o.id,
      });
    });
  }
  return out;
}

/** True when a statement carries mesh rules. */
const carries = (o: Operation) =>
  !!o.params && typeof o.params === "object" && "mesh" in o.params;

/** The document without mesh rules (what is built and cached); the same object when it has none. */
export function withoutMeshRules(doc: AssetDoc): AssetDoc {
  if (!doc.ops.some(carries)) return doc;
  return {
    ...doc,
    ops: doc.ops.map((o) => {
      if (!carries(o)) return o;
      const { mesh: _m, ...params } = o.params as Record<string, unknown>;
      return { ...o, params: params as Operation["params"] };
    }),
  };
}

/**
 * A built part of a document meshed at the build's setting with the statements' mesh rules
 * (`meshRulesOf`), then the caller's. `lines[0]` gives triangles per body; a rule that matches
 * no body is said with the nearest bodies and the statement that carries it.
 */
export function meshDocument(
  cad: Cad,
  part: Part,
  doc: AssetDoc | { ops: Operation[] },
  opts: DocumentMeshOptions = {},
): DocumentMesh {
  const rules = [...meshRulesOf(doc.ops), ...(opts.bodies ?? [])];
  const r = meshBodies(
    cad,
    part,
    {
      tolerance: opts.tolerance ?? 0.0002,
      angle: opts.angle ?? 0.3,
      bodies: rules,
    },
    bodyOfOps(doc.ops),
  );
  return { ...r, rules };
}
