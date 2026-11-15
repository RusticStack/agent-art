// P3.3j copy of P3.3i's run (rails bodies build through the same craft document); P3.3i copy of the P3.2aa use run (not product code; drawn lines on the sheets as seams): one craft document built and judged the same way for every
// route. Writes <out>/numbers.txt (the craft reply, then the judged numbers), <out>/model.json,
// <out>/model-8views.png, <out>/close.png (nose, wing root, notch, pod from below),
// <out>/persp.png and <out>/top.png (single tiles for the side-by-side sheets), and with a camera
// config <out>/persp-beside.png.
// Run: node docs/plans/3d-replan/handover/P3.3j/run.ts <doc> <views.json> <traces.json> <craft.json> <out> <regions.json> [cam.json|-] [close.json]
// close.json: [{ "name": "nose", "camera": { "target": [x, y, z], "az": 40, "el": 25, "distance": 6, "fov": 30 } }, ...]
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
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

const [
  docFile,
  viewsFile,
  tracesFile,
  craftFile,
  out,
  regionsFile,
  camArg,
  closeFile,
] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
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
const rough = form.rows.map((row) => {
  const x = row as unknown as {
    name: string;
    model?: { roughness?: { mean: number; over10: number } };
  };
  return x;
});
const roughLines = form.lines.filter(
  (l) => /^\S+ \(x /.test(l) || /roughness \(model\)/.test(l),
);
const summary = [
  `== judged numbers ==`,
  `build ${secs.toFixed(1)} s; triangles ${mesh.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s)`,
  `least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}]; flat faces under 10 deg ${fa.under10}, under 5 deg ${fa.under5}, of ${fa.faces}`,
  `document: ${st.keys} statements, ${st.numbers} typed numbers`,
  ...medians,
  ...roughLines,
  form.lines[form.lines.length - 1],
];
void rough;
const lines = [
  `evaluated in ${secs.toFixed(1)} s`,
  ...r.report,
  "form measure:",
  ...form.lines,
];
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
  }) as never;
const rm = fromRegionMesh(mesh, "clay");
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (await studio.sheet(rm, look())).png,
);
const close = closeFile
  ? JSON.parse(fs.readFileSync(closeFile, "utf8"))
  : [
      {
        name: "nose",
        camera: { target: [0, 0.3, 7.5], az: 35, el: 25, distance: 7, fov: 30 },
      },
      {
        name: "wing_root",
        camera: {
          target: [1.6, 0.2, 1.2],
          az: 30,
          el: 35,
          distance: 6,
          fov: 30,
        },
      },
      {
        name: "notch",
        camera: { target: [3, 0, 0.5], az: 10, el: 40, distance: 5, fov: 30 },
      },
      {
        name: "pod_below",
        camera: {
          target: [4.2, -0.6, 0.5],
          az: 60,
          el: -35,
          distance: 9,
          fov: 35,
        },
      },
    ];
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
await studio.close();
if (camArg && camArg !== "-") {
  const cam = JSON.parse(fs.readFileSync(camArg, "utf8"));
  const p = await craftInPicture(mesh, {
    picture: cam.picture,
    outline: cam.outline,
    parts: cam.parts,
    compare: cam.compare ?? cam.parts,
    store: cam.basis,
    fit: false,
    beside: path.join(out, "persp-beside.png"),
  });
  lines.push("perspective picture:", ...p.lines);
}
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...summary, "", ...lines].join("\n"),
);
console.log(summary.join("\n"));
