// P3.3k use run (not product code): P3.2ab/run.ts with the model drawn in its materials (the
// craft's colours on the triangles, glass see-through) and the triangles per material in the
// numbers. As P3.2ab/run.ts: numbers, model, 8 views, close-ups, perspective beside the picture, plus:
// - <out>/flat-<picture>.png: per flat picture the picture, the model beside it and over it at the
//   picture's scale and origin;
// - <out>/fc-<name>.png: the same for a box of a flat picture (close-ups), boxes in metres;
// - <out>/pc-<name>.png: the perspective picture and the model through its camera, one box of both
//   side by side (close-ups through the perspective camera), boxes in picture pixels.
// Picture paths come from the views and camera files (outside the repository); nothing here names them.
// Run: node docs/plans/3d-replan/handover/P3.3k/run.ts <doc> <views.json> <traces.json> <craft.json> <out> <regions.json> <cam.json|-> <close.json> [looks.json]
// looks.json: { "flat": [{ "name": "pod_top", "picture": "above", "box": [a0, b0, a1, b1] }],
//               "persp": [{ "name": "pod", "box": [x, y, w, h] }], "only": "all" | "quick" }
// A flat box is in the view's axes in metres: top x, z; left z, y; front and back x, y.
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
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { craftInPicture } from "../../../../../src/core3d/ref/craftview.ts";
import { statements } from "../P3.2aa/stmts.ts";
import { drawnPolylines } from "../../../../../src/core3d/soft/drawn.ts";
import {
  materialCounts,
  materialLook,
} from "../../../../../src/core3d/soft/rails-paint.ts";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

const [
  docFile,
  viewsFile,
  tracesFile,
  craftFile,
  out,
  regionsFile,
  camArg,
  closeFile,
  looksFile,
] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

type Looks = {
  flat?: { name: string; picture: string; box: number[] }[];
  persp?: { name: string; box: number[] }[];
  only?: "all" | "quick";
};
const looks: Looks = looksFile
  ? JSON.parse(fs.readFileSync(looksFile, "utf8"))
  : {};
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; view: string; origin: [number, number] }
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
const chk = checkMesh(mesh);
const fa = faceAngles(mesh.positions, mesh.triangles);
const st = statements(spec);
const regions = JSON.parse(fs.readFileSync(regionsFile, "utf8"));
const form = formMeasure(mesh, refs, regions, { origin_px });
const medians = r.report
  .filter((l) => /^(left|front|top|back) \S+: median/.test(l))
  .map((l) => l.replace(/, \d+ % within.*overlap (\d+) %/, ", overlap $1 %"));
const summary = [
  `== judged numbers ==`,
  `build ${secs.toFixed(1)} s; triangles ${mesh.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s)`,
  `least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}]; flat faces under 10 deg ${fa.under10}, under 5 deg ${fa.under5}, of ${fa.faces}`,
  `document: ${st.keys} statements, ${st.numbers} typed numbers, ${JSON.stringify(spec, null, 1).split("\n").length} lines as JSON`,
  `materials (triangles): ${[...materialCounts(mesh).entries()].map(([a, n]) => `${a} ${n}`).join(", ")}`,
  ...medians,
  ...form.lines,
];
const lines = [`evaluated in ${secs.toFixed(1)} s`, ...r.report];
const studio = new Studio();
const drawn = (r as { drawn?: Parameters<typeof drawnPolylines>[0] }).drawn;
const seams = drawn ? drawnPolylines(drawn, mesh, 0.006) : [];
const look = (views?: unknown, extra?: object) =>
  ({
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
    ...(seams.length ? { seams } : {}),
    ...(views ? { views } : {}),
    ...(extra ?? {}),
    colors: true,
  }) as never;
const rm = fromRegionMesh(mesh, "clay");
const ml = materialLook(mesh, r.craft.materials);
rm.faceColors = ml.faceColors;
rm.regionMaterials = ml.regionMaterials;
const AZ: Record<string, { az: number; el: number }> = {
  top: { az: 0, el: 90 },
  left: { az: 90, el: 0 },
  front: { az: 0, el: 0 },
  back: { az: 180, el: 0 },
};
// picture pixel of a view-axes point in metres (top: x right, z down; left: z left; front/back: y up)
const px = (pic: string, a: number, b: number): [number, number] => {
  const v = views[pic];
  const m = mpp[pic];
  const [ox, oy] = v.origin;
  if (v.view === "top") return [ox + a / m, oy + b / m];
  if (v.view === "left") return [ox - a / m, oy - b / m];
  if (v.view === "back") return [ox - a / m, oy - b / m];
  return [ox + a / m, oy - b / m];
};
const quick = looks.only === "quick";
if (!quick) {
  fs.writeFileSync(
    path.join(out, "model-8views.png"),
    (await studio.sheet(rm, look())).png,
  );
  const close = JSON.parse(fs.readFileSync(closeFile, "utf8"));
  fs.writeFileSync(
    path.join(out, "close.png"),
    (await studio.sheet(rm, look(close, { columns: 4 }))).png,
  );
  fs.writeFileSync(
    path.join(out, "persp.png"),
    (await studio.sheet(rm, look([{ name: "persp", az: 24, el: 18 }]))).png,
  );
  fs.writeFileSync(
    path.join(out, "top.png"),
    (await studio.sheet(rm, look(["top"]))).png,
  );
  for (const [name, v] of Object.entries(views)) {
    const s = await studio.sheet(
      rm,
      look([], {
        reference: {
          file: v.file,
          view: AZ[v.view],
          mpp: mpp[name],
          origin: v.origin,
          overlay: true,
        },
      }),
    );
    fs.writeFileSync(path.join(out, `flat-${name}.png`), s.png);
  }
}
for (const f of looks.flat ?? []) {
  const v = views[f.picture];
  const [a0, b0, a1, b1] = f.box;
  const p0 = px(f.picture, a0, b0);
  const p1 = px(f.picture, a1, b1);
  const x = Math.round(Math.min(p0[0], p1[0]));
  const y = Math.round(Math.min(p0[1], p1[1]));
  const w = Math.round(Math.abs(p1[0] - p0[0]));
  const h = Math.round(Math.abs(p1[1] - p0[1]));
  const s = await studio.sheet(
    rm,
    look([], {
      tile: 900,
      reference: {
        file: v.file,
        crop: [x, y, w, h],
        view: AZ[v.view],
        mpp: mpp[f.picture],
        origin: v.origin,
        overlay: true,
        hidden: "off",
      },
    }),
  );
  fs.writeFileSync(path.join(out, `fc-${f.name}.png`), s.png);
}
await studio.close();
if (camArg && camArg !== "-") {
  const cam = JSON.parse(fs.readFileSync(camArg, "utf8"));
  const beside = path.join(out, "persp-beside.png");
  const p = await craftInPicture(mesh, {
    picture: cam.picture,
    outline: cam.outline,
    parts: cam.parts,
    compare: cam.compare ?? cam.parts,
    store: cam.basis,
    fit: false,
    beside,
  });
  lines.push("perspective picture:", ...p.lines);
  const meta = await sharp(beside).metadata();
  const half = Math.floor(meta.width / 2);
  for (const c of looks.persp ?? []) {
    const [x, y, w, h] = c.box.map(Math.round);
    const a = await sharp(beside)
      .extract({ left: x, top: y, width: w, height: h })
      .png()
      .toBuffer();
    const b = await sharp(beside)
      .extract({ left: half + x, top: y, width: w, height: h })
      .png()
      .toBuffer();
    const scale = Math.max(1, Math.floor(900 / w));
    await sharp({
      create: {
        width: w * 2 * scale + 8,
        height: h * scale,
        channels: 3,
        background: "#202020",
      },
    })
      .composite([
        {
          input: await sharp(a)
            .resize({ width: w * scale })
            .toBuffer(),
          left: 0,
          top: 0,
        },
        {
          input: await sharp(b)
            .resize({ width: w * scale })
            .toBuffer(),
          left: w * scale + 8,
          top: 0,
        },
      ])
      .png()
      .toFile(path.join(out, `pc-${c.name}.png`));
  }
}
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...summary, "", ...lines].join("\n"),
);
console.log(summary.join("\n"));
