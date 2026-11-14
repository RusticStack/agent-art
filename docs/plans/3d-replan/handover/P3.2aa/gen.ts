// P3.2aa generated proof (not product code): the generated box-pod craft of P3.3e/P3.3g (truth from
// test/3d/soft/planformcraft.ts, its four renders traced back) built three ways and judged the same
// way: A the P3.3g proof statement (sections and sculpting, panels 0.25 m), B the planform with few
// lines (plan edge, spine, the root crease, the pod section; no character lines, hollow, belly crease,
// cut rims), C separate bodies (hull and pods as lofts, wings as bridges) from outlines stated in
// metres. Writes per way <out>/<way>/{numbers.txt, model-8views.png, close.png, persp.png, top.png}
// and <out>/truth-*.png. Run: node docs/plans/3d-replan/handover/P3.2aa/gen.ts <out> [B size] [B tol]
import fs from "node:fs";
import path from "node:path";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import { viewFrame } from "../../../../../src/core3d/ref/views.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { statements } from "./stmts.ts";

type V2 = [number, number];
const out = process.argv[2] ?? "evidence/P3.2aa/gen";
const bSize = Number(process.argv[3] ?? 0.75);
const bTol = Number(process.argv[4] ?? 0.06);
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);

// outlines stated in metres (what a user types from the pictures): hull and wing plans, the
// hull's side profile is the traced left_hull
const addWorld = (
  name: string,
  picture: string,
  pts: [number, number, number][],
) => {
  const px = pts.map((w) => viewFrame(refs, picture).projector.px(w) as V2);
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  refs.outlines.push({
    name,
    picture,
    closed: true,
    made_by: "polygon",
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
    segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
  } as never);
};
const half: V2[] = [
  [0, 6],
  [0.35, 4.5],
  [0.6, 2.5],
  [0.95, 1.4],
  [0.85, 0.9],
  [0.9, -1],
  [1.0, -3.3],
  [0.8, -4.5],
  [0, -4.5],
];
const full = [
  ...half,
  ...half
    .slice(1, -1)
    .reverse()
    .map(([x, z]) => [-x, z] as V2),
];
addWorld(
  "top_hull_m",
  "pic_top",
  full.map(([x, z]) => [x, 0, z]),
);
addWorld("top_wing_m", "pic_top", [
  [0.7, 0, 0.9],
  [2.7, 0, -0.6],
  [2.7, 0, -2.2],
  [0.8, 0, -3.3],
]);

const ways: Record<string, CraftSpec> = {
  A: {
    bodies: [
      {
        name: "body",
        kind: "planform",
        spec: {
          ...planformSpec({ size: 0.25 }),
          sections: [{ name: "pod", span: "top_pod", ...BOX }],
          sculpt: sculptSpec(),
        },
      },
    ],
  } as never,
  B: {
    bodies: [
      {
        name: "body",
        kind: "planform",
        spec: (() => {
          const s = planformSpec({ size: bSize, tol: bTol });
          return {
            ...s,
            cuts: s.cuts.map((c) => ({ name: c.name, from: c.from, to: c.to })),
            creases: s.creases.filter((c) => c.name === "root"),
            sections: [{ name: "pod", span: "top_pod", ...BOX }],
          };
        })(),
      },
    ],
  } as never,
  C: {
    join: true,
    bodies: [
      {
        name: "hull",
        kind: "from_views",
        spec: {
          plan: "top_hull_m",
          profile: "left_hull",
          centre: "plane",
          section: { family: "chamfer" },
          ends: { rear: "flat" },
          facets: { method: "panels", size: bSize * 2, tolerance: bTol },
        },
      },
      {
        name: "pod",
        kind: "from_views",
        mirror: true,
        spec: {
          plan: "top_pod",
          profile: "left_pod",
          centre: "own",
          section: { family: "designed", ...BOX },
          ends: { front: "flat", rear: "flat" },
          facets: { method: "panels", size: bSize * 2, tolerance: bTol },
        },
      },
      {
        name: "wing",
        kind: "bridge",
        mirror: true,
        spec: {
          plan: "top_wing_m",
          thick: { root: 0.22, tip: 0.22 },
          height: -0.12,
          section: { family: "wing" },
          from: { body: "hull", blend: 0.4, flush: "top" },
          to: { body: "pod", blend: 0.3, into: 0.05 },
          clamp: true,
          facets: { method: "panels", size: bSize * 2, tolerance: bTol },
        },
      },
    ],
  } as never,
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
const look = (views?: unknown, extra?: object) =>
  ({
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
    ...(views ? { views } : {}),
    ...(extra ?? {}),
  }) as never;
const sheets = async (dir: string, mesh: RegionMesh) => {
  fs.mkdirSync(dir, { recursive: true });
  const rm = fromRegionMesh(mesh, "clay");
  fs.writeFileSync(
    path.join(dir, "model-8views.png"),
    (await studio.sheet(rm, look())).png,
  );
  fs.writeFileSync(
    path.join(dir, "close.png"),
    (await studio.sheet(rm, look(close, { columns: 4 }))).png,
  );
  fs.writeFileSync(
    path.join(dir, "persp.png"),
    (await studio.sheet(rm, look([{ name: "persp", az: 24, el: 18 }]))).png,
  );
  fs.writeFileSync(
    path.join(dir, "top.png"),
    (await studio.sheet(rm, look(["top"]))).png,
  );
};
await sheets(path.join(out, "truth"), truth);
const table: string[] = [];
for (const [way, spec] of Object.entries(ways)) {
  const t0 = Date.now();
  let lines: string[];
  try {
    const r = buildCraft("craft", spec, { refs, kernel: k });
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
    const st = statements(spec);
    lines = [
      `${way}: build ${secs.toFixed(1)} s; triangles ${m.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s); least flat face ${fa.least.toFixed(2)} deg; flat faces under 10 deg ${fa.under10}; document ${st.keys} statements, ${st.numbers} typed numbers`,
      ...nums,
      ...form.lines.filter(
        (l) => /^\S+ \(x /.test(l) || /roughness \(model\)/.test(l),
      ),
      "",
      ...r.report,
    ];
    await sheets(path.join(out, way), m);
  } catch (e) {
    lines = [`${way}: refused: ${(e as Error).message}`];
  }
  fs.mkdirSync(path.join(out, way), { recursive: true });
  fs.writeFileSync(path.join(out, way, "numbers.txt"), lines.join("\n"));
  const short = lines.slice(
    0,
    lines.indexOf("") > 0 ? lines.indexOf("") : lines.length,
  );
  table.push(...short);
  console.log(short.join("\n"));
}
await studio.close();
fs.writeFileSync(path.join(out, "table.txt"), table.join("\n"));
