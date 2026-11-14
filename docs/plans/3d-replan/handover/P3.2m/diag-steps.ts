// The stepped test hull: which corners have no mirror image (not product code).
// node docs/plans/3d-replan/handover/P3.2m/diag-steps.ts
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";

type V3 = [number, number, number];
const lines: Record<string, V3[]> = {
  spine: [
    [0, 1.2, 0],
    [0, 1.2, 5],
    [0, 0.6, 8],
  ],
  chine: [
    [1.1, 0.5, 0],
    [1.1, 0.5, 5],
    [0.4, 0.3, 8],
  ],
};
function alone(m: RegionMesh, label: string) {
  const P = m.positions;
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 1e5) + 0},${Math.round(y * 1e5) + 0},${Math.round(z * 1e5) + 0}`;
  const all = new Set<string>();
  for (let i = 0; i < P.length; i += 3) all.add(key(P[i], P[i + 1], P[i + 2]));
  const out: string[] = [];
  for (let i = 0; i < P.length; i += 3)
    if (!all.has(key(-P[i] + 0, P[i + 1], P[i + 2])))
      out.push([P[i], P[i + 1], P[i + 2]].map((x) => x.toFixed(4)).join(" "));
  console.log(label, out.length, out.slice(0, 8));
}
const plain = buildSkin("hull", {
  sections: [],
  through: ["spine", "chine"],
  lines,
  under: 0.6,
});
alone(plain.mesh, "plain");
const body = buildSkin("hull", {
  sections: [],
  through: ["spine", "chine"],
  lines,
  under: 0.6,
  steps: [
    {
      at: 1.2,
      corners: [
        [0, 1.6],
        [0.6, 1.6],
        [0.7, 0.2],
        [0, 0.2],
      ],
      name: "block",
    },
    { at: 2.6, name: "deck" },
  ],
});
alone(body.mesh, "stepped");
for (const p of (body.structure as { parts: { mesh: RegionMesh }[] }).parts)
  alone(p.mesh, "piece");
