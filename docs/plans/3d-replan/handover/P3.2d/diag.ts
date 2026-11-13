// Where the triangles under 12 degrees of a faceted join lie (diagnosis for seam mending).
//   node docs/plans/3d-replan/handover/P3.2d/diag.ts [size]
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { weldMap } from "../../../../../src/core3d/kernel/mesh/validity.ts";

const k = await MeshKernel.load();
const size = Number(process.argv[2] ?? 0.45);
const pod = buildSkin("pod", {
  sections: [
    { name: "tail", at: 0, w: 0.65, h: 0.55, round: 0.1 },
    { name: "lip", at: 2.8, w: 0.86, h: 0.74, round: 0.13 },
  ],
  spine: { start: [1.2, -0.2, -1.2] },
  ends: { start: { kind: "dome", length: 0.35 }, end: "flat" },
  detail: 0.04,
});
const hull = buildSkin("nose", {
  sections: [
    { name: "root", at: 0, w: 2.4, h: 1.4, round: 0 },
    { name: "fore", at: 4, w: 0.9, h: 0.5, round: 0 },
  ],
  spine: { start: [0, 0, -1.5] },
  ends: { start: "flat", end: { kind: "point", length: 1.3 } },
  detail: 0.06,
});
const j = joinBodies(k, "hull", [
  { name: "nose", body: hull },
  { name: "pod", body: pod, mirror: true },
]);
const f = facetBody(k, j, { size });
console.log(f.report.slice(0, 2).join("\n"));
const m = f.mesh;
const w = weldMap(m);
const P = m.positions;
const T = m.triangles;
const p = (v: number) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
const ang = (a: number[], b: number[], c: number[]) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const d = Math.hypot(...u) * Math.hypot(...v);
  return (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / d))) * 180) / Math.PI;
};
const hard = new Set<string>();
for (let i = 0; i < m.hardEdges.length; i += 2) {
  const a = w[m.hardEdges[i]];
  const b = w[m.hardEdges[i + 1]];
  hard.add(a < b ? `${a},${b}` : `${b},${a}`);
}
for (let t = 0; t < T.length / 3; t++) {
  const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
  const A = [ang(p(a), p(b), p(c)), ang(p(b), p(c), p(a)), ang(p(c), p(a), p(b))];
  const mn = Math.min(...A);
  if (mn >= 12) continue;
  const e = [[a, b], [b, c], [c, a]].map(([x, y]) => {
    const X = w[x];
    const Y = w[y];
    return `${Math.hypot(P[x * 3] - P[y * 3], P[x * 3 + 1] - P[y * 3 + 1], P[x * 3 + 2] - P[y * 3 + 2]).toFixed(3)}${hard.has(X < Y ? `${X},${Y}` : `${Y},${X}`) ? "H" : ""}`;
  });
  console.log(`t${t} ${m.regions[m.region[t]].name} angles ${A.map((x) => x.toFixed(1)).join("/")} edges ${e.join(" ")} at ${p(a).map((x) => x.toFixed(2)).join(",")}`);
}
