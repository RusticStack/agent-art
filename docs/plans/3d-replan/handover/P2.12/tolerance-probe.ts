// The largest vertex and edge tolerances of a smooth-swelled profile, step by step: the swell
// tool alone, the body cut to it, and with an across round. A tolerance far above the library's
// 1e-7 m makes later joins on the body fail.
// Run: node docs/plans/3d-replan/handover/P2.12/tolerance-probe.ts [a.bin]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import type { LoopSpec } from "../../../../../src/core3d/kernel/exact/section.ts";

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
/** The largest tolerances (mm) and where the worst vertex is (m). */
export const tolOf = (s: any) => {
  let e = 0;
  let v = 0;
  let at = [0, 0, 0];
  const ex = new OC.TopExp_Explorer(
    s,
    OC.TopAbs_ShapeEnum.TopAbs_VERTEX,
    OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
  );
  while (ex.More()) {
    const x = OC.TopoDS.Vertex(ex.Current());
    const t = OC.BRep_Tool.Tolerance(x);
    if (t > v) {
      v = t;
      const p = OC.BRep_Tool.Pnt(x);
      at = [p.X() / 1000, p.Y() / 1000, p.Z() / 1000];
    }
    ex.Next();
  }
  const ee = new OC.TopExp_Explorer(
    s,
    OC.TopAbs_ShapeEnum.TopAbs_EDGE,
    OC.TopAbs_ShapeEnum.TopAbs_SHAPE,
  );
  while (ee.More()) {
    e = Math.max(e, OC.BRep_Tool.Tolerance(OC.TopoDS.Edge(ee.Current())));
    ee.Next();
  }
  return `vertex ${v.toExponential(2)} mm at (${at.map((x) => x.toFixed(4)).join(", ")}) m, edge ${e.toExponential(2)} mm`;
};

if (process.argv[2]) {
  const s = cad.fromBytes(new Uint8Array(fs.readFileSync(process.argv[2])));
  console.log(`file: ${tolOf(s)}`);
  process.exit(0);
}
const BAR = {
  start: [0, 0],
  segments: [{ to: [0.16, 0] }, { to: [0.16, 0.036] }, { to: [0, 0.036] }],
  close: true,
} as LoopSpec;
const ST = [
  { at: 0.01, width: 0.03 },
  { at: 0.05, width: 0.03 },
  { at: 0.08, width: 0.018 },
  { at: 0.11, width: 0.018 },
  { at: 0.13, width: 0.026 },
  { at: 0.15, width: 0.026 },
];
for (const n of [2, 3, 4, 5, 6])
  for (const across of ["flat", { round: 0.003 }, { round: 0.0007 }])
    try {
      const p = buildProfile(cad, "s", {
        outline: BAR,
        plane: "left",
        width: 0.03,
        across,
        swell: ST.slice(0, n),
      } as ProfileSpec);
      console.log(
        `${n} stations, ${JSON.stringify(across)}: ${tolOf(p.shape)}`,
      );
      p.dispose();
    } catch (e) {
      console.log(
        `${n} stations, ${JSON.stringify(across)}: ${(e as Error).message}`,
      );
    }
