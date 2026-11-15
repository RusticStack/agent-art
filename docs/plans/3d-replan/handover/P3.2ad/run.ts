// P3.2ad use run (not product code): P3.3l/run.ts with a gap measure in every view.
// - The flat pictures stand on black: each one's outline is the mask of its non-black pixels
//   (any channel over `dark`, default 18), so every flat region gets gap numbers, not only the
//   perspective ones.
// - Regions come from a looks file: flat boxes in metres per picture, perspective boxes in px and
//   perspective body regions with a side ({ "name", "body", "side" }).
// - With "views8": true in the looks file, the 8-view studio sheet in colour (model-8views.png).
// An earlier build (a model.json) is drawn beside with its numbers. Picture paths come from the
// views and camera files (outside the repository); nothing here names them.
// Run: node docs/plans/3d-replan/handover/P3.2ad/run.ts <doc> <views.json> <traces.json> <craft.json> <out> <cam.json> <looks.json> [<earlier model.json> [<earlier label>]]
// looks.json: { "flat": [{ name, picture, box: [a0, b0, a1, b1] m }], "persp": [{ name, box:
// [x, y, w, h] px } | { name, body, side }], "dark": 18, "views8": false }
// Writes <out>/model.json, <out>/numbers.txt, <out>/persp-*.png, <out>/<picture>-*.png.
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { bodySubmesh } from "../../../../../src/core3d/kernel/mesh/submesh.ts";
import {
  materialCounts,
  materialLook,
} from "../../../../../src/core3d/soft/rails-paint.ts";
import {
  pictureSheet,
  type SheetRegion,
} from "../../../../../src/core3d/compare/picture-sheet.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { statements } from "../P3.2aa/stmts.ts";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

const [
  docFile,
  viewsFile,
  tracesFile,
  craftFile,
  out,
  camFile,
  looksFile,
  earlierFile,
  earlierLabel,
] = process.argv.slice(2);
if (!looksFile)
  throw new Error(
    "usage: run.ts <doc> <views.json> <traces.json> <craft.json> <out> <cam.json> <looks.json> [<earlier model.json> [label]]",
  );
fs.mkdirSync(out, { recursive: true });
type Pt = [number, number];
type Looks = {
  flat?: { name: string; picture: string; box: number[] }[];
  persp?: {
    name: string;
    box?: number[];
    body?: string;
    side?: "near" | "+x" | "-x" | "both";
  }[];
  dark?: number;
  views8?: boolean;
};
const looks: Looks = JSON.parse(fs.readFileSync(looksFile, "utf8"));
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; view: string; origin: Pt }
>;
const mpp: Record<string, number> = {};
for (const p of refs.pictures as {
  name: string;
  scale?: { metres_per_px: number };
}[])
  if (p.scale) mpp[p.name] = p.scale.metres_per_px;
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const t0 = Date.now();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const secs = (Date.now() - t0) / 1000;
const mesh = r.mesh;
fs.writeFileSync(
  path.join(out, "model.json"),
  JSON.stringify({
    positions: Array.from(mesh.positions),
    triangles: Array.from(mesh.triangles),
    region: Array.from(mesh.region),
    regions: mesh.regions.map((x) => x.name),
  }),
);
const earlier = earlierFile
  ? (() => {
      const e = JSON.parse(fs.readFileSync(earlierFile, "utf8"));
      return makeMesh({
        positions: e.positions,
        triangles: e.triangles,
        region: e.region,
        regionNames: e.regions,
      });
    })()
  : null;
const label = earlierLabel ?? "earlier";

const chk = checkMesh(mesh);
const fa = faceAngles(mesh.positions, mesh.triangles);
const st = statements(spec);
const names = (spec.bodies as { name: string }[]).map((b) => b.name);
const perBody = (m: RegionMesh) =>
  names.map((n) => {
    const s = bodySubmesh(m, n);
    if (!s) return { n, tri: 0, faces: 0, under10: 0 };
    const f = faceAngles(s.positions, s.triangles);
    return {
      n,
      tri: s.triangles.length / 3,
      faces: f.faces,
      under10: f.under10,
    };
  });
const mine = perBody(mesh);
const theirs = earlier ? perBody(earlier) : null;
const counts = (m: RegionMesh) =>
  [...materialCounts(m).entries()].map(([a, n]) => `${a} ${n}`).join(", ");
const lines = [
  `== judged numbers ==`,
  `build ${secs.toFixed(1)} s; triangles ${mesh.triangles.length / 3}${earlier ? ` (${label} ${earlier.triangles.length / 3})` : ""}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s)`,
  `least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}]; flat faces under 10 deg ${fa.under10}, under 5 deg ${fa.under5}, of ${fa.faces}`,
  `document: ${st.keys} statements, ${st.numbers} typed numbers, ${JSON.stringify(spec, null, 1).split("\n").length} lines as JSON`,
  `materials (triangles): ${counts(mesh)}`,
  `per body (triangles / flat faces / faces under 10 deg)${theirs ? `, ${label} beside` : ""}:`,
  ...mine.map(
    (b, i) =>
      `  ${b.n}: ${b.tri} / ${b.faces} / ${b.under10}${theirs ? `   (${label} ${theirs[i]!.tri} / ${theirs[i]!.faces} / ${theirs[i]!.under10})` : ""}`,
  ),
  "",
];

const ear = earlier
  ? { earlier: { mesh: earlier, label, materials: r.craft.materials } }
  : {};

// the perspective picture through its solved camera
const cam = JSON.parse(fs.readFileSync(camFile, "utf8")) as {
  picture: string;
  outline: string;
  basis: string;
  parts?: { body: string; polygons: Pt[][] }[];
};
const persp = await pictureSheet(mesh, {
  picture: cam.picture,
  camera: { store: cam.basis },
  materials: r.craft.materials,
  outline: cam.outline,
  regions: [
    ...(looks.persp ?? []).map((p) =>
      p.box
        ? { name: p.name, box: p.box as [number, number, number, number] }
        : { name: p.name, body: p.body!, ...(p.side ? { side: p.side } : {}) },
    ),
    // the traced parts of the camera file: measured on their own masks
    // (the rear's trace takes the rear's separate shells too, where they exist)
    ...(cam.parts ?? []).map((p) => ({
      name: `${p.body} traced`,
      body:
        p.body === "rear"
          ? ["rear", "cowl", "mach_core", "mach_rod"].filter((n) =>
              bodySubmesh(mesh, n),
            )
          : p.body,
      mask: p.polygons,
    })),
  ],
  ...ear,
  out,
  name: "persp",
  label: "this build",
});
lines.push("perspective picture:", ...persp.lines, "");

// a flat picture's outline: its non-black pixels
const dark = looks.dark ?? 18;
const flatMask = async (file: string): Promise<Uint8Array> => {
  const { data, info } = await sharp(file)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // the background is the dark pixels joined to the picture's border; dark machinery inside the
  // craft stays inside
  const W = info.width;
  const H = info.height;
  const n = W * H;
  const isDark = (i: number) => {
    const c = i * info.channels;
    return Math.max(data[c], data[c + 1], data[c + 2]) <= dark;
  };
  const m = new Uint8Array(n).fill(255);
  const stack: number[] = [];
  const push = (i: number) => {
    if (m[i] === 255 && isDark(i)) {
      m[i] = 0;
      stack.push(i);
    }
  };
  for (let x = 0; x < W; x++) {
    push(x);
    push((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    push(y * W);
    push(y * W + W - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % W;
    if (x > 0) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (i >= W) push(i - W);
    if (i < n - W) push(i + W);
  }
  return m;
};
const px = (pic: string, a: number, b: number): Pt => {
  const v = views[pic]!;
  const m = mpp[pic]!;
  const [ox, oy] = v.origin;
  if (v.view === "top") return [ox + a / m, oy + b / m];
  if (v.view === "left" || v.view === "back") return [ox - a / m, oy - b / m];
  return [ox + a / m, oy - b / m];
};
for (const [pic, v] of Object.entries(views)) {
  if (!mpp[pic]) continue;
  const regions: SheetRegion[] = (looks.flat ?? [])
    .filter((f) => f.picture === pic)
    .map((f) => {
      const [a0, b0, a1, b1] = f.box as [number, number, number, number];
      const p0 = px(pic, a0, b0);
      const p1 = px(pic, a1, b1);
      return {
        name: f.name,
        box: [
          Math.round(Math.min(p0[0], p1[0])),
          Math.round(Math.min(p0[1], p1[1])),
          Math.round(Math.abs(p1[0] - p0[0])),
          Math.round(Math.abs(p1[1] - p0[1])),
        ],
      };
    });
  const s = await pictureSheet(mesh, {
    picture: v.file,
    camera: {
      view: (v.view === "top" ? "top" : v.view) as "top",
      mpp: mpp[pic]!,
      origin: v.origin,
    },
    materials: r.craft.materials,
    outline: await flatMask(v.file),
    regions,
    ...ear,
    out,
    name: pic,
    label: "this build",
  });
  lines.push(`flat picture ${pic}:`, ...s.lines, "");
}

if (looks.views8) {
  const studio = new Studio();
  const rm = fromRegionMesh(mesh, "clay");
  const ml = materialLook(mesh, r.craft.materials);
  rm.faceColors = ml.faceColors;
  rm.regionMaterials = ml.regionMaterials;
  fs.writeFileSync(
    path.join(out, "model-8views.png"),
    (
      await studio.sheet(rm, {
        edges: "feature",
        light: { key: "upper_front_left", ratio: 4 },
        colors: true,
      } as never)
    ).png,
  );
  await (studio as { close?: () => Promise<void> }).close?.();
  lines.push(`8 views in colour: ${path.join(out, "model-8views.png")}`, "");
}

fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...lines, `evaluated in ${secs.toFixed(1)} s`, ...r.report].join("\n"),
);
console.log(lines.join("\n"));
process.exit(0);
