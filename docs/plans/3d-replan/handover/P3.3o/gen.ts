// P3.3o generated check (not product code): the P3.3o statements on one small craft of our own,
// judged by `closeups` against a "picture" that is a render of the same craft built with other
// numbers (no private picture). A hull stated only by sections in metres (no guides), a crisp fold
// on its crown, a paint band ending on a curved line, a crease line and an engraved hatch on the
// deck, a frame along a rail, a disc with a rim and slats on its rear face, a tube loop standing on
// it each side (welded), and a canopy with a frame bow across it (lines on any body).
//   node docs/plans/3d-replan/handover/P3.3o/gen.ts <out>
// Truth against model (what each close-up should show):
//   hatch groove 0.04 m wide, 0.015 deep (model 0.025, 0.008); crease 30 deg (model 18)
//   paint edge: line from z 0.9 at the centre to 0.3 at the side (model 0.6 to 0.2)
//   disc r 0.26, rim 0.04 standing 0.02, 5 slats 0.05 wide (model r 0.2, rim 0.03 level, 4 slats 0.04)
//   fins: tube radius 0.04 (model 0.03); canopy bow 0.05 wide, 0.025 high (model 0.035, 0.015)
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { renderModel } from "../../../../../src/core3d/compare/picture-sheet.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import {
  closeups,
  type CloseupsResult,
} from "../../../../../src/core3d/compare/closeups.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P3.3o/gen";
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
  steel: { colour: "#8c9096", roughness: 0.4, metallic: 0.8 },
  black: { colour: "#101012", roughness: 0.8, metallic: 0 },
  red: { colour: "#8a1c1c", roughness: 0.6, metallic: 0 },
  glass: { colour: "#4a6a80", roughness: 0.1, metallic: 0 },
};

interface Nums {
  groove: { width: number; depth: number };
  crease: number;
  paint: [number, number];
  disc: { radius: number; rim: number; rimH: number };
  slats: { count: number; width: number };
  tube: number;
  bow: { width: number; height: number };
}

const ZS = [-2, -1, 0, 1.5, 2.5];
const half = (z: number) => {
  const s = 1 - 0.04 * z * z;
  return [
    { name: "top", x: 0, y: 0.6 * s },
    { name: "crown", x: 0.3 * s, y: 0.55 * s, fold: "crisp" },
    { name: "side", x: 0.5 * s, y: 0.1 },
    { name: "chine", x: 0.4 * s, y: -0.3 * s },
    { name: "keel", x: 0, y: -0.35 * s },
  ];
};

function craft(n: Nums) {
  return {
    bodies: [
      {
        name: "hull",
        kind: "rails",
        spec: {
          rails: [],
          sections: ZS.map((z) => ({ at: z, unit: "m", points: half(z) })),
          material: "silver",
          paint: [
            {
              material: "red",
              from: "side",
              to: "keel",
              z: [
                -1.5,
                [
                  [0, n.paint[0]],
                  [0.5, n.paint[1]],
                ],
              ],
            },
          ],
          grooves: [
            {
              name: "hatch",
              line: [
                [-0.12, -1.6],
                [0.12, -1.6],
                [0.12, -1.0],
                [-0.12, -1.0],
              ],
              closed: true,
              width: n.groove.width,
              depth: n.groove.depth,
              material: "dark",
            },
          ],
          creases: [
            {
              name: "deck",
              line: [
                [0.2, -1.9],
                [0.21, -1.0],
                [0.2, -0.2],
              ],
              angle: n.crease,
            },
          ],
          frames: [
            {
              rail: "side",
              width: 0.05,
              height: 0.02,
              from: -1.6,
              to: 1.8,
              material: "dark",
            },
          ],
          ends: {
            rear: {
              kind: "flat",
              disc: {
                radius: n.disc.radius,
                depth: 0.05,
                rim: {
                  width: n.disc.rim,
                  height: n.disc.rimH,
                  material: "steel",
                },
                centre: [0, 0.12],
                material: "dark",
              },
              slats: {
                count: n.slats.count,
                width: n.slats.width,
                depth: 0.03,
                material: "black",
              },
            },
          },
        },
      },
      {
        name: "fin",
        kind: "tube",
        mirror: true,
        weld: { into: "hull" },
        material: "dark",
        spec: {
          path: [
            [0.32, 0.4, -1.5],
            [0.36, 0.72, -1.25],
            [0.36, 0.75, -0.6],
            [0.32, 0.45, -0.35],
          ],
          radius: n.tube,
          facets: 8,
        },
      },
      {
        name: "canopy",
        kind: "canopy",
        material: "glass",
        lines: {
          frames: [
            {
              name: "bow",
              line: [
                [-0.2, 0.9],
                [0.2, 0.9],
              ],
              width: n.bow.width,
              height: n.bow.height,
              material: "dark",
            },
          ],
        },
        spec: {
          on: "hull",
          row: { rail: "crown", from: 0, to: 1.5 },
          height: 0.16,
          crown: [
            [1.5, 0],
            [0.9, 0.16],
            [0, 0.1],
          ],
          n: 1.2,
          facets: { across: 2 },
        },
      },
    ],
    join: true,
    compare: "none",
  };
}

const truthN: Nums = {
  groove: { width: 0.04, depth: 0.015 },
  crease: 30,
  paint: [0.9, 0.3],
  disc: { radius: 0.26, rim: 0.04, rimH: 0.02 },
  slats: { count: 5, width: 0.05 },
  tube: 0.04,
  bow: { width: 0.05, height: 0.025 },
};
const modelN: Nums = {
  groove: { width: 0.025, depth: 0.008 },
  crease: 18,
  paint: [0.6, 0.2],
  disc: { radius: 0.2, rim: 0.03, rimH: 0 },
  slats: { count: 4, width: 0.04 },
  tube: 0.03,
  bow: { width: 0.035, height: 0.015 },
};
const k = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "p33o" }).doc);
const build = (n: Nums) =>
  buildCraft("craft", craft(n) as never, { refs, kernel: k });
const truth = build(truthN);
const model = build(modelN);
for (const [nm, g] of [
  ["truth", truth],
  ["model", model],
] as const)
  console.log(
    `${nm}: ${g.mesh.triangles.length / 3} triangles, ${g.mesh.check?.ok ? "valid" : `NOT valid: ${g.mesh.check?.message}`}, ${g.mesh.check?.pieces} piece(s)`,
  );
for (const l of model.report.filter((x) =>
  /groove|crease|paint edges|guides derived|tube along|disc|slats|lines on|frame/.test(
    x,
  ),
))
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
const rearLeft = lookAt([2.2, 1.3, -4.0], [0.1, 0.25, -1.4], 34);
const topFront = lookAt([1.6, 2.6, 3.4], [0.0, 0.35, 0.0], 38);
const pics = [
  { name: "rear_left", camera: { basis: rearLeft } },
  { name: "top_front", camera: { basis: topFront } },
];
const pictures = [];
for (const p of pics)
  pictures.push({
    name: p.name,
    file: await picture(`truth-${p.name}`, truth.mesh, p.camera),
    camera: p.camera,
    grid: [2, 1] as [number, number],
  });
const r: CloseupsResult = await closeups(model.mesh, {
  asset: "the generated P3.3o craft",
  pictures: pictures as never,
  out: path.join(out, "closeups"),
  materials: mats as never,
  parts: false,
});
console.log(r.lines.join("\n"));
process.exit(0);
