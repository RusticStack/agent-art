// P3.2af generated check (not product code): the three P3.3n statements on one small craft of our
// own, judged by `closeups` against a "picture" that is a render of the same craft built with other
// numbers (no private picture). A swept wing (hull) and one pod on its left side that shares the
// wing's edge: a lip on the share, a rear with two lobes, a raked six-sided front with a flush rim.
//   node docs/plans/3d-replan/handover/P3.2af/gen.ts <out>
// Truth against model (what each statement's close-up should show):
//   lip: overhang 0.12 m, radius 0.06 m, recess 0.08 m, run on 0.8 m (model 0.05, 0.03, 0.04, 0.4)
//   lobes: radius 0.2 m, centres 0.36 m apart (model 0.16 m, 0.3 m apart)
//   rim: 0.05 m wide, inset 0.08 m (model 0.02 m, inset 0.05 m)
// Prints each statement's reply line from the model build and the sheets whose box holds its place.
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
import {
  buildRailsGroup,
  type RailsSpec,
} from "../../../../../src/core3d/soft/rails.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { renderModel } from "../../../../../src/core3d/compare/picture-sheet.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import {
  closeups,
  type CloseupsResult,
} from "../../../../../src/core3d/compare/closeups.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P3.2af/gen";
fs.mkdirSync(out, { recursive: true });
const W = 1000;
const H = 700;

function lookAt(P: V3, T: V3, fov: number): Basis {
  const nn = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = nn([T[0] - P[0], T[1] - P[1], T[2] - P[2]]);
  const r = nn([-f[2], 0, f[0]]);
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  return {
    P,
    r,
    u,
    f,
    F: H / 2 / Math.tan((fov * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  } as Basis;
}

const mats = {
  silver: { colour: "#c8ccd2", roughness: 0.4, metallic: 0.8 },
  dark: { colour: "#26282c", roughness: 0.8, metallic: 0 },
  brass: { colour: "#c8a050", roughness: 0.4, metallic: 0.8 },
  red: { colour: "#8a1c1c", roughness: 0.6, metallic: 0 },
};

// the wing: full span over the pod's shared stretch, swept back ahead of and behind it
const ZS = [-3, -2, -1.5, -1, 0, 1, 1.5, 2, 3];
const span = (z: number) =>
  Math.abs(z) <= 1 ? 1.2 : Math.max(0.5, 1.2 - 0.9 * (Math.abs(z) - 1));
const wing: RailsSpec = {
  rails: [
    { name: "top", points: ZS.map((z) => [0, 0.25, z] as Vec3) },
    { name: "wing_top", points: ZS.map((z) => [span(z), 0.1, z] as Vec3) },
    { name: "wing_bot", points: ZS.map((z) => [span(z), -0.1, z] as Vec3) },
    { name: "keel", points: ZS.map((z) => [0, -0.25, z] as Vec3) },
  ],
  stations: ZS,
  material: "silver",
};

interface Nums {
  lip: { overhang: number; radius: number; recess: number; length: number };
  lobeR: number;
  lobeGap: number;
  rim: number;
  inset: number;
}
// the pod's ring: its first and last rails become the wing's edge over the shared stretch; the
// inner side runs straight from in_bot up through the wing's edge, so the front face is six-sided
const ring: [string, number, number][] = [
  ["inner", 1.2, 0.1],
  ["in_top", 1.35, 0.4],
  ["out_top", 1.85, 0.4],
  ["out_side", 2.0, -0.05],
  ["out_bot", 1.85, -0.5],
  ["in_bot", 1.2, -0.5],
  ["inner_low", 1.2, -0.1],
];
const PZ = [-2.4, -2.0, -1.6, -1, 0, 1, 1.6, 2.2, 2.8];
function pod(n: Nums): RailsSpec {
  const cx = 1.6;
  const cy = -0.05;
  return {
    mirror: false,
    rails: ring.map(([name, x, y]) => ({
      name,
      points: PZ.map((z) => [x, y, z] as Vec3),
    })),
    stations: PZ,
    material: "silver",
    shares: {
      rail: "wing_top",
      of: "hull",
      from: -1,
      to: 1,
      lip: { ...n.lip, facets: 3, at: "front", material: "dark" },
    },
    paint: [
      { material: "red", end: "front", part: "recess" },
      { material: "dark", end: "front", part: "cap" },
      { material: "dark", end: "rear", part: "lobe" },
    ],
    ends: {
      front: {
        kind: "flat",
        rake: 40,
        sweep: 8,
        inset: n.inset,
        recess: 0.3,
        rim: { width: n.rim, flush: true, material: "brass" },
      },
      rear: {
        kind: "flat",
        lobe_blend: 0.8,
        lobes: [
          { centre: [cx - n.lobeGap / 2, cy], radius: n.lobeR, depth: 0.15 },
          { centre: [cx + n.lobeGap / 2, cy], radius: n.lobeR, depth: 0.15 },
        ],
      },
    } as never,
  };
}
const build = (n: Nums) =>
  buildRailsGroup([
    { op: "hull", spec: wing },
    { op: "pod", spec: pod(n) },
  ]);

const truthN: Nums = {
  lip: { overhang: 0.12, radius: 0.06, recess: 0.08, length: 0.8 },
  lobeR: 0.2,
  lobeGap: 0.36,
  rim: 0.05,
  inset: 0.08,
};
const modelN: Nums = {
  lip: { overhang: 0.05, radius: 0.03, recess: 0.04, length: 0.4 },
  lobeR: 0.16,
  lobeGap: 0.3,
  rim: 0.02,
  // with an inset of 0.05 m the model's mouth crosses the lip's rails on the inner side (a
  // self-intersection at z 2.62; see the note); a second argument sets it
  inset: Number(process.argv[3] ?? 0.05),
};
const truth = build(truthN);
const model = build(modelN);
for (const [nm, g] of [
  ["truth", truth],
  ["model", model],
] as const)
  console.log(
    `${nm}: ${g.mesh.triangles.length / 3} triangles, ${g.mesh.check?.ok ? "valid" : `NOT valid: ${g.mesh.check?.message}`}`,
  );
for (const l of model.words.filter((x) => /lip:|lobes|rim|mouth/.test(x)))
  console.log(`model reply: ${l.slice(0, 400)}`);

async function picture(name: string, m: RegionMesh, camera: object) {
  const r = renderModel(m, {
    camera: camera as never,
    width: W,
    height: H,
    materials: mats as never,
  });
  const f = path.join(out, `${name}.png`);
  await encodePng(r.raster, f);
  return f;
}
const top = {
  view: "top",
  mpp: 0.0075,
  origin: [W / 2 - 0.9 / 0.0075, H / 2] as [number, number],
};
const frontLeft = lookAt([4.2, 1.2, 6.5], [1.3, -0.05, 1], 30);
const rearLeft = lookAt([4.0, 1.4, -6.2], [1.4, -0.05, -1.4], 30);
const pics = [
  { name: "top", camera: top },
  { name: "front_left", camera: { basis: frontLeft } },
  { name: "rear_left", camera: { basis: rearLeft } },
];
const pictures = [];
for (const p of pics)
  pictures.push({
    name: p.name,
    file: await picture(`truth-${p.name}`, truth.mesh, p.camera),
    camera: p.camera,
    grid: [3, 2] as [number, number],
  });
const r: CloseupsResult = await closeups(model.mesh, {
  asset: "the generated lip, lobes and rim craft",
  pictures: pictures as never,
  out: path.join(out, "closeups"),
  materials: mats as never,
  parts: true,
});
console.log(r.lines.join("\n"));
process.exit(0);
