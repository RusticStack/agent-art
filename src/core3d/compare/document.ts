// A document in, its mesh form out, for the compare service and the fit solver: the assembled
// evaluator rebuilds it, and every part the document ends with is meshed with its named faces
// (exact parts) or as a box (placed parts). An exact part used as the input of a later exact step
// (a union, a feature) is not drawn again; one used only by placement steps is.
import { loadCad, type Cad } from "../backends/cad.ts";
import type { AssetDoc } from "../doc/types.ts";
import {
  Rebuilder,
  type Evaluator,
  type RebuildReport,
} from "../doc/rebuild.ts";
import { buildEvaluator, type HardValue } from "../hard/evaluator.ts";
import { Part } from "../kernel/exact/part.ts";
import { makeMesh, type RegionMesh } from "../kernel/mesh/types.ts";
import { isPlaced } from "../place/index.ts";
import { meshDocument, meshRulesOf } from "../place/mesh.ts";
import { compare, type CompareOptions, type CompareResult } from "./compare.ts";

type V3 = [number, number, number];

/**
 * The mesh form of a rebuilt document; `tolerance` is the chord tolerance in metres. Exact parts
 * are meshed as `meshDocument` meshes them: the statements' mesh rules apply.
 */
export function meshOfReport(
  cad: Cad,
  tolerance = 0.0002,
): (report: RebuildReport<unknown>, doc: AssetDoc) => RegionMesh {
  // per part, per set of rules (a changed rule rebuilds no part)
  const cache = new WeakMap<object, Map<string, RegionMesh>>();
  return (report, doc) => {
    const rulesKey = JSON.stringify(meshRulesOf(doc.ops));
    // exact parts that a later step turned into another exact part are inside that one
    const consumed = new Set<string>();
    for (const op of doc.ops) {
      const out = report.results.get(op.id);
      if (out instanceof Part) for (const i of op.inputs ?? []) consumed.add(i);
    }
    const pos: number[] = [];
    const tri: number[] = [];
    const reg: number[] = [];
    const names: string[] = [];
    const add = (m: RegionMesh) => {
      const base = pos.length / 3;
      const r0 = names.length;
      for (const v of m.positions) pos.push(v);
      for (const t of m.triangles) tri.push(t + base);
      for (const r of m.region) reg.push(r + r0);
      names.push(...m.regions.map((r) => r.name));
    };
    for (const [id, v] of report.results) {
      if (isPlaced(v)) {
        for (const p of v.result.parts)
          add(boxMesh(`${id}:${p.name}`, p as never));
      } else if (v instanceof Part && !consumed.has(id)) {
        const byRules = cache.get(v) ?? new Map<string, RegionMesh>();
        cache.set(v, byRules);
        let m = byRules.get(rulesKey);
        if (!m) {
          m = meshDocument(cad, v, doc, { tolerance, angle: 0.3 }).mesh;
          byRules.set(rulesKey, m);
        }
        add(m);
      }
    }
    if (!tri.length)
      throw new Error(
        "the rebuilt document has no part to compare: add a statement that makes a solid",
      );
    return makeMesh({
      positions: pos,
      triangles: tri,
      region: reg,
      regionNames: names,
    });
  };
}

function boxMesh(
  name: string,
  p: { centre: V3; size: V3; axes: [V3, V3, V3] },
): RegionMesh {
  const pos: number[] = [];
  for (let i = 0; i < 8; i++) {
    const s = [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5];
    for (let a = 0; a < 3; a++)
      pos.push(
        p.centre[a] +
          s[0] * p.size[0] * p.axes[0][a] +
          s[1] * p.size[1] * p.axes[1][a] +
          s[2] * p.size[2] * p.axes[2][a],
      );
  }
  const quads = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  const tri = quads.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]]);
  return makeMesh({ positions: pos, triangles: tri, regionNames: [name] });
}

/** The assembled evaluator with every kind, and the mesh form that goes with it. */
export async function documentEvaluator(cad?: Cad): Promise<{
  cad: Cad;
  evaluator: Evaluator<HardValue>;
  meshOf: (report: RebuildReport<unknown>, doc: AssetDoc) => RegionMesh;
}> {
  const c = cad ?? (await loadCad());
  return { cad: c, evaluator: buildEvaluator(c), meshOf: meshOfReport(c) };
}

/** Rebuild a document and give its mesh form; a failed rebuild says where. */
export async function documentMesh(
  doc: AssetDoc,
  cad?: Cad,
): Promise<{ mesh: RegionMesh; report: RebuildReport<HardValue> }> {
  const ev = await documentEvaluator(cad);
  const report = await new Rebuilder(ev.evaluator).rebuild(doc);
  if (!report.ok)
    throw new Error(
      `the document does not rebuild${report.error ? `: statement ${report.error.id}: ${report.error.message}` : ""}; fix that statement, then compare again`,
    );
  return { mesh: ev.meshOf(report, doc), report };
}

/** Compare a document (rebuilt with the assembled evaluator) against its references. */
export async function compareDocument(
  doc: AssetDoc,
  opts: CompareOptions & { cad?: Cad },
): Promise<CompareResult & { mesh: RegionMesh }> {
  const { mesh } = await documentMesh(doc, opts.cad);
  return { ...compare(mesh, opts), mesh };
}
