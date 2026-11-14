// Timing of the sculpted-skin faceting steps (diagnosis).
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody } from "../../../../../src/core3d/soft/join.ts";
import { sculptAll } from "../../../../../src/core3d/soft/sculpt.ts";

const k = await MeshKernel.load();
let t = Date.now();
const lap = (s: string) => {
  console.log(`${s}: ${Date.now() - t} ms`);
  t = Date.now();
};
const body = buildSkin("pod", {
  sections: [
    { name: "tail", at: 0, w: 0.5, h: 0.46, round: 0.08 },
    { name: "body", at: 1.2, w: 0.62, h: 0.58, round: 0.1 },
    { name: "lip", at: 2.0, w: 0.66, h: 0.62, round: 0.11 },
  ],
  ends: { start: { kind: "dome", length: 0.35 }, end: "flat" },
  detail: 0.05,
});
lap(`skin ${body.mesh.triangles.length / 3} tris`);
const broad = sculptAll(body, "pod", [{ op: "inflate", where: { point: [0, 0.3, 1.5] }, radius: 0.4, amount: 0.02 }]);
lap("sculpt broad");
const f = facetBody(k, broad, { size: 0.2 });
lap(`facet broad: ${f.methods[0].method} ${f.report.join(" | ")}`);
const dent = sculptAll(body, "pod", [{ op: "inflate", where: { point: [0, 0.3, 0.6] }, radius: 0.05, amount: -0.03 }]);
lap("sculpt dent");
const g = facetBody(k, dent, { size: 0.3, symmetry: true });
lap(`facet dent: ${g.methods[0].method} ${g.report[0]}`);
const g2 = facetBody(k, dent, { size: 0.3, symmetry: true, tolerance: 0.01 });
lap(`facet dent tol: ${g2.methods[0].method} ${g2.report[0]}`);
const creased = sculptAll(body, "pod", [
  { op: "crease", where: { stroke: [[-0.1, 0.25, 0.4], [0.1, 0.25, 0.4]] }, radius: 0.06, amount: 0.005, name: "cut" },
]);
lap("sculpt crease");
const c = facetBody(k, creased, { size: 0.2, symmetry: true });
lap(`facet crease: ${c.methods[0].method}`);