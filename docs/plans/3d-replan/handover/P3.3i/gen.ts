// P3.3i generated proof (not product code): the generated box-pod craft built the clean hull way:
// the spine and the root crease (the flank break) as folds, the belly crease, the flank hollow and
// both character lines drawn on the panels, at large panels. Writes per build <out>/<name>/
// {numbers.txt, model-8views.png, close.png, persp.png} (drawn lines as thin dark lines) and
// <out>/truth/..., and <out>/table.txt (the P3.2aa table's columns).
// Run: node docs/plans/3d-replan/handover/P3.3i/gen.ts <out> [sizes, default 1.5,0.75]
import fs from "node:fs";
import path from "node:path";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { drawnPolylines } from "../../../../../src/core3d/soft/drawn.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "evidence/P3.3i/gen";
const sizes = (process.argv[3] ?? "1.5,0.75").split(",").map(Number);
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);

const route = (size: number) => {
  const s = planformSpec({ size, tol: size * 0.08 });
  return {
    bodies: [
      {
        name: "body",
        kind: "planform",
        spec: {
          ...s,
          cuts: s.cuts.map((c) => ({ name: c.name, from: c.from, to: c.to })),
          spines: s.spines.map((p) => ({ ...p, as: "fold" })),
          creases: s.creases.map((c) => ({
            ...c,
            as: c.name === "root" ? "fold" : "drawn",
          })),
          sections: [{ name: "pod", span: "top_pod", ...BOX }],
          sculpt: sculptSpec().map((x) => ({ ...x, as: "drawn" })),
        },
      },
    ],
  };
};
const regions = [
  { name: "pod", span: [2.5, 3.5], length: [-2.8, 1.2] },
  { name: "hull_top", span: [0, 0.8], length: [1, 6], height: [0, 1] },
  { name: "wing_root", span: [0.8, 2.5], length: [-3.3, 1] },
  { name: "tail", span: [0, 0.9], length: [-4.5, -1.5], height: [0, 1] },
];
const close = [
  {
    name: "nose",
    camera: { target: [0, 0.2, 4.2], az: 40, el: 25, distance: 6, fov: 30 },
  },
  {
    name: "wing_root",
    camera: { target: [1.3, 0, -1], az: 30, el: 35, distance: 5, fov: 30 },
  },
  {
    name: "notch",
    camera: { target: [2.3, 0, -0.4], az: 20, el: 35, distance: 4, fov: 30 },
  },
  {
    name: "pod_below",
    camera: { target: [3, -0.4, -0.8], az: 60, el: -35, distance: 7, fov: 35 },
  },
];
const k = await MeshKernel.load();
const studio = new Studio();
const look = (views: unknown, seams: Vec3[][], extra?: object) =>
  ({
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
    ...(views ? { views } : {}),
    ...(seams.length ? { seams } : {}),
    ...(extra ?? {}),
  }) as never;
const sheets = async (dir: string, mesh: RegionMesh, seams: Vec3[][]) => {
  fs.mkdirSync(dir, { recursive: true });
  const rm = fromRegionMesh(mesh, "clay");
  const put = async (name: string, v: unknown, extra?: object) =>
    fs.writeFileSync(
      path.join(dir, name),
      (await studio.sheet(rm, look(v, seams, extra))).png,
    );
  await put("model-8views.png", null);
  await put("close.png", close, { columns: 4 });
  await put("persp.png", [{ name: "persp", az: 24, el: 18 }]);
};
await sheets(path.join(out, "truth"), truth, []);
const table: string[] = [];
for (const size of sizes) {
  const name = `route-${size}`;
  const t0 = Date.now();
  let lines: string[];
  try {
    const r = buildCraft("craft", route(size) as never, { refs, kernel: k });
    const secs = (Date.now() - t0) / 1000;
    const m = r.mesh;
    const chk = checkMesh(m);
    const fa = faceAngles(m.positions, m.triangles);
    const nums = outlineNumbers(
      m,
      refs,
      ["left_all", "front_all", "top_all", "back_all"].map((o) => ({
        outline: o,
      })),
      { tolerance: 0.05 },
    ).lines;
    const form = formMeasure(m, refs, regions as never);
    const drawn = (r as { drawn?: Parameters<typeof drawnPolylines>[0] }).drawn;
    const seams = drawn ? drawnPolylines(drawn, m, 0.004) : [];
    lines = [
      `${name}: build ${secs.toFixed(1)} s; triangles ${m.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s); least flat face ${fa.least.toFixed(2)} deg; flat faces under 10 deg ${fa.under10}; drawn lines ${drawn?.length ?? 0}`,
      ...nums,
      ...form.lines.filter(
        (l) => /^\S+ \(x /.test(l) || /roughness \(model\)/.test(l),
      ),
      "",
      ...r.report,
    ];
    await sheets(path.join(out, name), m, seams);
  } catch (e) {
    lines = [`${name}: refused: ${(e as Error).message}`];
  }
  fs.mkdirSync(path.join(out, name), { recursive: true });
  fs.writeFileSync(path.join(out, name, "numbers.txt"), lines.join("\n"));
  const short = lines.slice(
    0,
    lines.indexOf("") > 0 ? lines.indexOf("") : lines.length,
  );
  table.push(...short);
  console.log(short.join("\n"));
}
await studio.close();
fs.writeFileSync(path.join(out, "table.txt"), table.join("\n"));
