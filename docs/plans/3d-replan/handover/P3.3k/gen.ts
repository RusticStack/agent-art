// P3.3k generated proof (not product code): P3.3j's generated craft restated with the P3.3k forms.
// The hull a crowned section scaled into guides (plan half width in metres, top and bottom read
// off the side view), its wing two rails growing out of the section's side and chine, the nose a
// round end; the pods a section of stated points (a broad flat hood) in inner, outer, top and
// bottom guides, sharing the wing's tip with a blend, a deep raked and swept mouth, a recessed
// rear; a canopy on the hull's crown row faired onto the hull's rails behind it; colours. Writes
// <out>/craft.json, <out>/rails/{numbers.txt, model-8views.png, close.png, persp.png},
// <out>/truth/..., <out>/side-persp.png (truth | P3.3j | P3.3k) and <out>/table.txt.
// Run: node docs/plans/3d-replan/handover/P3.3k/gen.ts <out> <P3.3j craft.json> [<P3.3j persp.png>]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { drawnPolylines } from "../../../../../src/core3d/soft/drawn.ts";
import {
  materialCounts,
  materialLook,
} from "../../../../../src/core3d/soft/rails-paint.ts";
import type { MaterialSpec } from "../../../../../src/core3d/surface/materials.ts";
import { statements } from "../P3.2aa/stmts.ts";
import {
  SCULPT,
  TRUE,
  planformReferences,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const out = process.argv[2] ?? "evidence/P3.3k/gen";
const beforeFile = process.argv[3];
const beforePersp = process.argv[4];
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);

// the hull: a crowned section in the guides; the wing two rails out of its side and chine
const wing = (y: number, xin = 0): Vec3[] => [
  [1.68 - xin, y + 0.03, 0.15],
  [2.5, y, -0.6],
  [2.55, y, -1.4],
  [2.6, y, -2.2],
  [1.8 - xin, y + 0.03, -2.75],
];
const hull = {
  section: { preset: "crowned", crown: 0.12, shoulder: 0.3, chine: 0.2 },
  guides: {
    half_width: [
      [-4.5, 0.55],
      [-3.3, 0.75],
      [0.9, 0.85],
      [1.4, 0.9],
      [2.5, 0.62],
      [3.5, 0.48],
      [4.5, 0.34],
      [5.6, 0.15],
    ],
    top: { outline: "left_hull", edge: "top", to: 5.9 },
    bottom: { outline: "left_hull", edge: "bottom", to: 5.9 },
  },
  rails: [
    {
      name: "wing_top",
      after: "side",
      points: wing(0),
      with: [
        { rail: "side", from: 0.9, to: 6 },
        { rail: "side", from: -4.5, to: -3.3 },
      ],
    },
    {
      name: "wing_bot",
      after: "wing_top",
      points: wing(-0.22, 0.1),
      with: [
        { rail: "chine", from: 0.9, to: 6 },
        { rail: "chine", from: -4.5, to: -3.3 },
      ],
    },
  ],
  stations: [
    -4.5, -3.3, -2.75, -2.2, -1.4, -0.6, 0.15, 0.9, 1.4, 2.5, 3.5, 4.5, 5.2,
    5.6,
  ],
  ends: { front: { kind: "round", length: 0.4, steps: 3, side: 1.3 } },
  material: "bare_metal",
  drawn: [
    {
      name: "belly",
      line: TRUE.creases[1].pts,
      surface: "bottom",
      kind: "raised",
      by: 0.03,
    },
    {
      name: "hollow flank",
      line: [...SCULPT.hollow.outline, SCULPT.hollow.outline[0]],
      kind: "sunk",
      by: 0.04,
    },
    ...SCULPT.lines.map((l) => ({
      name: `character ${l.name}`,
      line: l.line,
      kind: "raised",
      by: l.height,
    })),
  ],
  outlines: ["top_all", "left_hull"],
};
// the pod: a broad flat hood, its inner side taking the wing's tip (first and last rails)
const pt = (name: string, u: number, v: number) => ({ name, u, v });
const pod = {
  mirror: false,
  section: {
    points: [
      pt("in_wing_top", 0, 0.76),
      pt("in_shoulder", 0.05, 0.96),
      pt("hood_in", 0.2, 1),
      pt("hood_out", 0.8, 1),
      pt("out_shoulder", 0.95, 0.96),
      pt("out_side", 1, 0.72),
      pt("out_low", 1, 0.2),
      pt("bilge_out", 0.85, 0),
      pt("bilge_in", 0.15, 0),
      pt("in_low", 0, 0.2),
      pt("in_wing_bot", 0, 0.5),
    ],
  },
  guides: {
    inner: [
      [-2.8, 2.6],
      [-2.2, 2.6],
      [-0.6, 2.5],
      [1.2, 2.5],
    ],
    outer: [
      [-2.8, 3.5],
      [1.2, 3.5],
    ],
    top: [
      [-2.8, 0.2],
      [1.2, 0.2],
    ],
    bottom: [
      [-2.8, -0.55],
      [-1.5, -0.65],
      [1.2, -0.65],
    ],
  },
  stations: [-2.8, -2.2, -1.4, -0.6, 0.3, 1.2],
  shares: { rail: "wing_top", of: "hull", from: -2.2, to: -0.6, blend: 0.1 },
  ends: {
    front: { kind: "flat", rake: 25, sweep: 15, inset: 0.06, recess: 0.35 },
    rear: { kind: "flat", inset: 0.05, recess: 0.2 },
  },
  material: "bare_metal",
  materials: {
    cowl: { colour: "#b3262d", roughness: 0.35, metallic: 0.3 },
    mouth: { colour: "#3a1012", roughness: 0.8, metallic: 0 },
  },
  paint: [
    { material: "cowl", from: "in_shoulder", to: "out_shoulder" },
    { material: "mouth", end: "front", part: "recess" },
    { material: "mouth", end: "front", part: "cap" },
    { material: "anodised", end: "rear", part: "all" },
  ],
  outlines: ["top_pod", "left_pod"],
};
const canopy = {
  on: "hull",
  row: { rail: "crown", from: 0.15, to: 2.5 },
  height: 0.25,
  crown: [
    [2.5, 0],
    [1.4, 0.25],
    [0.15, 0.2],
  ],
  n: 1.6,
  facets: { across: 3 },
  fair: { onto: ["crown", "top"], length: 1.4 },
  walls: 75,
};
const craft = {
  join: true,
  bodies: [
    { name: "hull", kind: "rails", spec: hull },
    { name: "pod", kind: "rails", spec: pod },
    { name: "canopy", kind: "canopy", spec: canopy, material: "glass" },
  ],
};
fs.writeFileSync(path.join(out, "craft.json"), JSON.stringify(craft, null, 1));

const close = [
  {
    name: "nose",
    camera: { target: [0, 0.1, 5.2], az: 40, el: 25, distance: 4, fov: 30 },
  },
  {
    name: "wing_root",
    camera: { target: [1.3, 0, -1], az: 30, el: 35, distance: 5, fov: 30 },
  },
  {
    name: "mouth",
    camera: { target: [3, -0.2, 1.2], az: 25, el: 10, distance: 4, fov: 30 },
  },
  {
    name: "pod_below",
    camera: { target: [3, -0.4, -0.8], az: 60, el: -35, distance: 7, fov: 35 },
  },
  {
    name: "canopy",
    camera: { target: [0, 0.6, 0.5], az: 120, el: 25, distance: 5, fov: 30 },
  },
  {
    name: "wing_top",
    camera: { target: [2.2, 0.1, -1.4], az: -30, el: 45, distance: 4, fov: 30 },
  },
  {
    name: "rear",
    camera: { target: [3, -0.2, -2.8], az: 160, el: 15, distance: 4, fov: 30 },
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
const sheets = async (
  dir: string,
  mesh: RegionMesh,
  seams: Vec3[][],
  mats?: Record<string, MaterialSpec>,
) => {
  fs.mkdirSync(dir, { recursive: true });
  const rm = fromRegionMesh(mesh, "clay");
  if (mats) {
    const l = materialLook(mesh, mats);
    rm.faceColors = l.faceColors;
    rm.regionMaterials = l.regionMaterials;
  }
  const put = async (name: string, v: unknown, extra?: object) =>
    fs.writeFileSync(
      path.join(dir, name),
      (
        await studio.sheet(
          rm,
          look(v, seams, { ...extra, ...(mats ? { colors: true } : {}) }),
        )
      ).png,
    );
  await put("model-8views.png", null);
  await put("close.png", close, { columns: 4 });
  await put("persp.png", [{ name: "persp", az: 24, el: 18 }]);
};
if (!fs.existsSync(path.join(out, "truth", "persp.png")))
  await sheets(path.join(out, "truth"), truth, []);
const t0 = Date.now();
const r = buildCraft("craft", craft as never, { refs, kernel: k });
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
const drawn = (r as { drawn?: Parameters<typeof drawnPolylines>[0] }).drawn;
const seams = drawn ? drawnPolylines(drawn, m, 0.004) : [];
const st = statements(craft);
const size = (o: unknown) => JSON.stringify(o, null, 1).split("\n").length;
const before = beforeFile
  ? JSON.parse(fs.readFileSync(beforeFile, "utf8"))
  : null;
const sb = before ? statements(before) : null;
const counts = [...materialCounts(m).entries()]
  .map(([a, n]) => `${a} ${n}`)
  .join(", ");
const lines = [
  `P3.3k: build ${secs.toFixed(1)} s; triangles ${m.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s); least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}]; flat faces under 10 deg ${fa.under10}; drawn lines ${drawn?.length ?? 0}`,
  `document: P3.3k ${st.keys} statements, ${st.numbers} typed numbers, ${size(craft)} lines as JSON${sb ? `; P3.3j ${sb.keys} statements, ${sb.numbers} typed numbers, ${size(before)} lines as JSON` : ""}`,
  `materials (triangles): ${counts}`,
  ...nums,
  "",
  ...r.report,
];
await sheets(path.join(out, "rails"), m, seams, r.craft.materials);
await studio.close();
fs.writeFileSync(path.join(out, "rails", "numbers.txt"), lines.join("\n"));
fs.writeFileSync(
  path.join(out, "table.txt"),
  lines.slice(0, lines.indexOf("")).join("\n"),
);
// truth | P3.3j | P3.3k in perspective
const parts = [
  path.join(out, "truth", "persp.png"),
  ...(beforePersp && fs.existsSync(beforePersp) ? [beforePersp] : []),
  path.join(out, "rails", "persp.png"),
];
const imgs = await Promise.all(
  parts.map(async (p) => ({ p, meta: await sharp(p).metadata() })),
);
const W = imgs.reduce((a, i) => a + i.meta.width, 0);
const H = Math.max(...imgs.map((i) => i.meta.height));
let x = 0;
const comp = [];
for (const i of imgs) {
  comp.push({ input: i.p, left: x, top: 0 });
  x += i.meta.width;
}
await sharp({
  create: { width: W, height: H, channels: 3, background: "#202020" },
})
  .composite(comp)
  .png()
  .toFile(path.join(out, "side-persp.png"));
console.log(lines.join("\n"));
