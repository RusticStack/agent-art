// Proof sheets for the mesh kernel (not product code). Run from the worktree root:
//   node docs/plans/3d-replan/handover/P1.3/proof.ts <outDir>
// Writes facet-budgets.png, exact-cut-by-skin.png, validity-faults.png and prints times and counts.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  MeshKernel,
  box,
  checkMesh,
  lookMesh,
  makeMesh,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import type {
  Primitive,
  RegionMesh,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildCaseA } from "../../../../../test/3d/kernel/cases.ts";

const out = process.argv[2] ?? "evidence/P1.3";
mkdirSync(out, { recursive: true });
const k = await MeshKernel.load();
const studio = new Studio();
const time = <T>(label: string, f: () => T): T => {
  const t0 = performance.now();
  const r = f();
  const tris = (r as { triangles?: Uint32Array }).triangles?.length;
  console.log(
    `${label}: ${(performance.now() - t0).toFixed(0)} ms${tris ? `, ${tris / 3} triangles` : ""}`,
  );
  return r;
};

/** Several meshes side by side along X, gap in metres; regions renamed per mesh so colours differ. */
function sideBySide(list: RegionMesh[], gap: number): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  let x = 0;
  list.forEach((m, i) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let v = 0; v < m.positions.length; v += 3) {
      lo = Math.min(lo, m.positions[v]);
      hi = Math.max(hi, m.positions[v]);
    }
    const off = pos.length / 3;
    for (let v = 0; v < m.positions.length; v += 3)
      pos.push(m.positions[v] - lo + x, m.positions[v + 1], m.positions[v + 2]);
    for (const v of m.triangles) tri.push(v + off);
    for (const r of m.region) reg.push(r + names.length);
    names.push(...m.regions.map((r) => `m${i}.${r.name}`));
    x += hi - lo + gap;
  });
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

async function sheet(
  m: RegionMesh,
  file: string,
  views: string[],
  colours = lookMesh(m),
) {
  const s = await studio.sheet(colours, { views, colors: true });
  writeFileSync(path.join(out, file), s.png);
  console.log(`sheet ${file}: ${s.width}x${s.height}`);
}

// 1. blended organic body faceted at three budgets
const CASE_C: Primitive[] = [
  { kind: "capsule", name: "body", a: [-3, 0, 0], b: [3, 0, 0.2], radius: 0.9 },
  {
    kind: "capsule",
    name: "wing",
    a: [0, -3.2, -0.1],
    b: [0, 3.2, -0.1],
    radius: 0.35,
  },
  {
    kind: "capsule",
    name: "pod",
    a: [1.2, 0, 0.6],
    b: [2.0, 0, 0.7],
    radius: 0.55,
  },
];
const fine = time("field (3 capsules, 0.04 m)", () =>
  k.field({
    op: "hull",
    primitives: CASE_C,
    smoothness: 0.6,
    resolution: 0.04,
  }),
);
const cut = time("difference (box intake)", () =>
  k.difference(
    fine,
    box("intake", [-3, -0.25, 0.5], [-2.2, 0.25, 1.2], "cut"),
    "c",
  ),
);
const budgets = [300, 600, 1500].map((b) => {
  const r = k.facet(cut, { budget: b });
  console.log(
    `facet ${b}: ${r.stats.ms.toFixed(0)} ms, ${r.stats.triangles} triangles, volume ${(r.stats.volumeChange * 100).toFixed(1)}%, smallest facet ${r.stats.smallestFacet.toFixed(3)} m, ${r.mesh.check?.message}`,
  );
  return r.mesh;
});
// the bodies lie along X: stack them along Y instead (rotate the strip by laying them out on Y)
const strip = sideBySide(
  budgets.map((m) => rotZ(m)),
  1.2,
);
await sheet(strip, "facet-budgets.png", ["front", "top", "front_left"]);
await sheet(budgets[1], "facet-600-closeup.png", [
  "front_left",
  "left",
  "top",
  "back_right",
]);

// 2. exact part meshed in and cut by a skin
const cad = await loadCad();
const { part } = buildCaseA(cad);
const exact = time("exact part meshed in (0.1 mm)", () =>
  k.fromExact(part, 0.0001),
);
const skin = time("skin cutter (field 2 mm)", () =>
  k.field({
    op: "scoop",
    primitives: [
      {
        kind: "ellipsoid",
        name: "blob",
        center: [0.3, 0.075, 0.02],
        radii: [0.06, 0.03, 0.05],
      },
      {
        kind: "sphere",
        name: "bump",
        center: [0.24, 0.07, 0.03],
        radius: 0.02,
      },
    ],
    smoothness: 0.01,
    resolution: 0.002,
  }),
);
const skinF = k.facet(skin, { budget: 300 }).mesh;
const exactCut = time("exact minus faceted skin", () =>
  k.difference(exact, skinF, "scoopcut"),
);
console.log(
  `exact cut: ${exactCut.regions.length} regions, ${exactCut.check?.message}`,
);
await sheet(exactCut, "exact-cut-by-skin.png", [
  "front_left",
  "top",
  "front",
  "back_right",
]);

// 3. validity faults, one sheet: hole, interpenetration, floating piece, flipped triangle
const b = box("hole", [0, 0, 0], [1, 1, 1]);
const hole = makeMesh({
  positions: b.positions,
  triangles: [...b.triangles].slice(6),
  region: [...b.region].slice(2),
  regionNames: b.regions.map((r) => r.name),
});
const cross = sideBySide(
  [box("a", [0, 0, 0], [1, 1, 1]), box("c", [0, 0.3, 0.2], [0.9, 1.3, 1.4])],
  -0.45,
);
const float = sideBySide(
  [
    box("main", [0, 0, 0], [1, 1, 1]),
    box("bit", [0, 0, 0], [0.15, 0.15, 0.15]),
  ],
  0.4,
);
const fb = box("flip", [0, 0, 0], [1, 1, 1]);
const ft = [...fb.triangles];
[ft[31], ft[32]] = [ft[32], ft[31]];
const flip = makeMesh({
  positions: fb.positions,
  triangles: ft,
  region: fb.region,
  regionNames: fb.regions.map((r) => r.name),
});
const cases = [hole, cross, float, flip];
for (const c of cases)
  console.log(
    `fault case: ${checkMesh(c, { pieces: c === cross ? 2 : 1 }).message}`,
  );
const faults = sideBySide(cases, 0.6);
// colour: grey, and red on every triangle that touches a reported fault point
const rep = checkMesh(faults, { pieces: 3, listLimit: 100 });
const col = lookMesh(faults);
for (let t = 0; t < faults.region.length; t++) {
  const ps = [0, 1, 2].map((q) => faults.triangles[t * 3 + q]);
  const near = rep.faults.some((f) =>
    ps.some(
      (v) =>
        Math.hypot(
          faults.positions[v * 3] - f.at[0],
          faults.positions[v * 3 + 1] - f.at[1],
          faults.positions[v * 3 + 2] - f.at[2],
        ) < 0.6,
    ),
  );
  const c = near ? [0.85, 0.15, 0.1] : [0.7, 0.7, 0.72];
  for (let a = 0; a < 3; a++) col.faceColors[t * 3 + a] = c[a];
}
await sheet(faults, "validity-faults.png", ["front_left", "back_right"], col);
console.log(
  `validity sheet: ${rep.message}; counts ${JSON.stringify(rep.counts)}`,
);
await studio.close();

function rotZ(m: RegionMesh): RegionMesh {
  // body runs along X; turn it so its nose points +Z (asset convention) and the strip runs along X
  const p = Float64Array.from(m.positions);
  for (let v = 0; v < p.length; v += 3) {
    const x = p[v];
    const z = p[v + 2];
    p[v] = -z;
    p[v + 2] = x;
  }
  return { ...m, positions: p };
}
