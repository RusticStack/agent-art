// Statements on a frozen mesh, many per call, in order. Each kind is told by its first key:
//   { region: ... }   named region            (names.ts)
//   { landmark: ... } named landmark          (names.ts)
//   { mirror: ... }   recompute mirror pairs  (names.ts)
//   { sculpt: ... }   move vertices           (sculpt.ts)
//   { handle: ... }   proportion handle       (handles.ts)
//   { morph: ... }    morphs                  (morphs.ts)
//   { carry: ... }    set carried data (uv per face corner, or a per-vertex array)
// Anything that would change connectivity is not a statement here; such kinds are refused
// on a frozen body (evaluator.ts).
import { KernelError } from "../../kernel/exact/errors.ts";
import type { Vec3 } from "../../kernel/mesh/types.ts";
import { cloneFixed, fail, type FixedMesh, fcount, vcount } from "./mesh.ts";
import {
  type LandmarkStatement,
  type MirrorStatement,
  type RegionStatement,
  stateLandmark,
  stateMirror,
  stateRegion,
} from "./names.ts";
import { type SculptStatement, sculptFixed } from "./sculpt.ts";
import { type HandleStatement, handleFixed } from "./handles.ts";
import { type MorphStatement, morphFixed, morphsLine } from "./morphs.ts";

export interface CarryStatement {
  /** "uv" (6 numbers per face: u, v per corner) or the name of a per-vertex array. */
  carry: string;
  /** Numbers per vertex for a per-vertex array (default 1). */
  stride?: number;
  data: number[];
}

export type FixedStatement =
  | RegionStatement
  | LandmarkStatement
  | MirrorStatement
  | SculptStatement
  | HandleStatement
  | MorphStatement
  | CarryStatement;

export interface FixedResult {
  fixed: FixedMesh;
  /** Reply lines, most important first: the hash line, then one or more per statement, then morphs. */
  report: string[];
}

const KINDS = [
  "region",
  "landmark",
  "mirror",
  "sculpt",
  "handle",
  "morph",
  "carry",
] as const;

export function kindOf(s: FixedStatement): (typeof KINDS)[number] {
  const k = KINDS.find((x) => x in (s as object));
  if (!k)
    throw fail(
      "fixed.statement",
      `a statement needs one of ${KINDS.join(", ")} (got keys ${Object.keys(s as object).join(", ") || "none"})`,
      "fixed",
      '{ sculpt: "inflate", where: { region: "left_cheek" }, radius: 0.02, amount: 0.004 }',
    );
  return k;
}

function carry(f: FixedMesh, s: CarryStatement): string[] {
  if (s.carry === "uv") {
    if (s.data.length !== fcount(f) * 6)
      throw fail(
        "fixed.carry",
        `uv has ${s.data.length} numbers; it needs 6 per face (${fcount(f) * 6})`,
        "fixed",
        "give u, v per face corner in face id order",
      );
    f.carried.uv = Float32Array.from(s.data);
    return [`carried uv: ${fcount(f)} faces.`];
  }
  const stride = s.stride ?? 1;
  if (!(stride >= 1) || s.data.length !== stride * vcount(f))
    throw fail(
      "fixed.carry",
      `${s.carry} has ${s.data.length} numbers; it needs stride x vertices = ${stride} x ${vcount(f)}`,
      "fixed",
      "give one row of `stride` numbers per vertex id",
    );
  f.carried.perVertex[s.carry] = { stride, data: Float32Array.from(s.data) };
  return [`carried ${s.carry}: ${stride} per vertex.`];
}

/** The first reply line of every frozen-mesh reply. */
export function hashLine(f: FixedMesh): string {
  return `frozen ${f.hash}: ${vcount(f)} vertices, ${fcount(f)} faces (connectivity unchanged)${f.recording ? `; morph ${f.recording.name} is being made` : ""}.`;
}

/**
 * Applies statements in order to a copy of `f`. A failing statement stops the call with its
 * number; the input is never changed. `other` is the second frozen mesh for a morph difference.
 */
export function applyFixed(
  f: FixedMesh,
  statements: FixedStatement[],
  other?: FixedMesh,
): FixedResult {
  const g = cloneFixed(f);
  const lines: string[] = [];
  statements.forEach((s, i) => {
    try {
      const k = kindOf(s);
      if (k === "region") lines.push(...stateRegion(g, s as RegionStatement));
      else if (k === "landmark")
        lines.push(...stateLandmark(g, s as LandmarkStatement));
      else if (k === "mirror")
        lines.push(...stateMirror(g, s as MirrorStatement));
      else if (k === "sculpt")
        lines.push(...sculptFixed(g, s as SculptStatement));
      else if (k === "handle")
        lines.push(...handleFixed(g, s as HandleStatement));
      else if (k === "morph")
        lines.push(...morphFixed(g, s as MorphStatement, other));
      else lines.push(...carry(g, s as CarryStatement));
    } catch (e) {
      if (e instanceof KernelError)
        throw new KernelError(
          e.code,
          `statement ${i + 1} (${Object.keys(s as object)[0]}): ${e.message}`,
          "",
          "",
        );
      throw e;
    }
  });
  if (g.triangles !== f.triangles || g.positions.length !== f.positions.length)
    throw new Error("fixed: connectivity changed (a bug: report it)");
  return { fixed: g, report: [hashLine(g), ...lines, morphsLine(g)] };
}

export type { Vec3 };
