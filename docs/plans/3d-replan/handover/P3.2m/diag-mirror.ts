// Mirror and crease checks of the sliver steps on the generated hull (not product code).
// node docs/plans/3d-replan/handover/P3.2m/diag-mirror.ts
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { remeshFlats } from "../../../../../src/core3d/soft/flat-remesh.ts";
import { creaseSegments } from "../../../../../src/core3d/soft/slivers.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";

const k = await MeshKernel.load();
const hull = buildSkin("hull", {
  sections: [
    { at: 0, w: 1.6, h: 0.8, round: 0.05 },
    { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
  ],
  ends: { end: { kind: "point", length: 1 } },
});
const side = buildSkin("pod", {
  spine: { start: [0.75, -0.1, 0.3] },
  sections: [
    { at: 0, w: 0.4, h: 0.35, round: 0.06 },
    { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
  ],
  ends: { start: "dome" },
});
const ship = joinBodies(k, "ship", [
  { name: "hull", body: hull },
  { name: "pod", body: side, mirror: true },
]);

function unmirrored(m: RegionMesh): number {
  const P = m.positions;
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 1e5) + 0},${Math.round(y * 1e5) + 0},${Math.round(z * 1e5) + 0}`;
  const all = new Set<string>();
  for (let i = 0; i < P.length; i += 3) all.add(key(P[i], P[i + 1], P[i + 2]));
  let n = 0;
  for (let i = 0; i < P.length; i += 3)
    if (!all.has(key(-P[i] + 0, P[i + 1], P[i + 2]))) {
      n++;
      console.log("  alone", P[i], P[i + 1], P[i + 2]);
    }
  return n;
}
const raw = facetBody(k, hull, { size: 0.15, slivers: 0 });
console.log("raw unmirrored", unmirrored(raw.mesh));
const fl = remeshFlats(raw.mesh);
console.log(
  "remesh unmirrored",
  unmirrored(fl.mesh),
  fl.patches,
  fl.inserted,
  fl.splits,
);
const f = facetBody(k, hull, { size: 0.15 });
console.log("facet unmirrored", unmirrored(f.mesh));

type V3 = [number, number, number];
function toSeg(p: V3, a: V3, b: V3): number {
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1;
  const s = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1] + (p[2] - a[2]) * e[2]) / l,
    ),
  );
  return Math.hypot(
    p[0] - a[0] - e[0] * s,
    p[1] - a[1] - e[1] * s,
    p[2] - a[2] - e[2] * s,
  );
}
const r2 = facetBody(k, ship, { size: 0.15, slivers: 0 });
{
  // the triangles along the lost crease in the raw mesh
  const m = r2.mesh;
  const P = m.positions;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const v = [0, 1, 2].map((i) => m.triangles[t * 3 + i]);
    const near = v.some(
      (i) =>
        Math.hypot(
          P[i * 3] - 0.783,
          P[i * 3 + 1] + 0.182,
          P[i * 3 + 2] - 0.087,
        ) < 0.002,
    );
    if (near)
      console.log(
        "raw tri",
        m.regions[m.region[t]].name,
        JSON.stringify(
          v.map((i) =>
            [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].map((x) => +x.toFixed(4)),
          ),
        ),
      );
  }
}
const f2 = facetBody(k, ship, { size: 0.15 });
const a = creaseSegments(r2.mesh);
const b = creaseSegments(f2.mesh);
for (const [p, q] of a) {
  let worst = 0;
  for (const s of [0, 0.25, 0.5, 0.75, 1]) {
    const x: V3 = [
      p[0] + (q[0] - p[0]) * s,
      p[1] + (q[1] - p[1]) * s,
      p[2] + (q[2] - p[2]) * s,
    ];
    let best = Infinity;
    for (const [u, v] of b) best = Math.min(best, toSeg(x, u as V3, v as V3));
    worst = Math.max(worst, best);
  }
  if (worst > 2e-3)
    console.log(
      "lost crease",
      p.map((x) => x.toFixed(3)),
      q.map((x) => x.toFixed(3)),
      worst.toFixed(4),
    );
}
