// Joins two shapes written with cad.toBytes with the library's boolean options (fuzzy value,
// glue, non-destructive) and says which result is valid; prints the largest edge and vertex
// tolerances of each input's faces near the other shape.
// Run: node docs/plans/3d-replan/handover/P2.12/fuse-options.ts <a.bin> <b.bin>
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";

const [fa, fb] = process.argv.slice(2);
let OC: any = null;
const cad = await loadCad({
  importer: async (name: string) => {
    const m: any =
      name === "replicad"
        ? await import("replicad")
        : await import("replicad-opencascadejs");
    if (name !== "replicad-opencascadejs") return m;
    return { default: async () => (OC = await m.default()) };
  },
});
const a = cad.fromBytes(new Uint8Array(fs.readFileSync(fa!))) as any;
const b = cad.fromBytes(new Uint8Array(fs.readFileSync(fb!))) as any;
const pr = () => new OC.Message_ProgressRange();

const maxTol = (s: any, kind: "edge" | "vertex") => {
  const ex = new OC.TopExp_Explorer(
    s,
    kind === "edge"
      ? OC.TopAbs_ShapeEnum.TopAbs_EDGE
      : OC.TopAbs_ShapeEnum.TopAbs_VERTEX,
    OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
  );
  let m = 0;
  while (ex.More()) {
    const c = ex.Current();
    const t =
      kind === "edge"
        ? OC.BRep_Tool.Tolerance(OC.TopoDS.Edge(c))
        : OC.BRep_Tool.Tolerance(OC.TopoDS.Vertex(c));
    if (t > m) m = t;
    ex.Next();
  }
  return m;
};
for (const [l, s] of [
  ["a", a],
  ["b", b],
] as const)
  console.log(
    `${l}: max edge tolerance ${maxTol(s, "edge").toExponential(2)} mm, vertex ${maxTol(s, "vertex").toExponential(2)} mm`,
  );

const tryFuse = (label: string, set: (f: any) => void) => {
  const f = new OC.BRepAlgoAPI_Fuse();
  const args = new OC.TopTools_ListOfShape();
  args.Append(a);
  const tools = new OC.TopTools_ListOfShape();
  tools.Append(b);
  f.SetArguments(args);
  f.SetTools(tools);
  set(f);
  const t = performance.now();
  f.Build(pr());
  const ok = f.IsDone();
  const s = ok ? f.Shape() : null;
  console.log(
    `${label}: done ${ok}, valid ${s ? cad.isValid(s) : "-"}, solids ${s ? cad.solidCount(s) : "-"}, ${Math.round(performance.now() - t)} ms`,
  );
};
tryFuse("plain", () => {});
for (const fz of [1e-5, 1e-4, 1e-3, 1e-2])
  tryFuse(`fuzzy ${fz} mm`, (f) => f.SetFuzzyValue(fz));
tryFuse("non-destructive", (f) => f.SetNonDestructive(true));
tryFuse("glue shift", (f) => f.SetGlue(OC.BOPAlgo_GlueEnum.BOPAlgo_GlueShift));
tryFuse("glue full", (f) => f.SetGlue(OC.BOPAlgo_GlueEnum.BOPAlgo_GlueFull));
tryFuse("obb", (f) => f.SetUseOBB(true));
