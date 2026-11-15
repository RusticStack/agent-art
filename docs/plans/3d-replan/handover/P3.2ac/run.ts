// P3.2ac use run (not product code): P3.3k/run.ts with the perspective picture's camera drawn IN
// COLOUR (the craft's materials, own rasteriser below, since the camera sheet draws clay only):
// - <out>/persp-beside.png: the picture | the coloured model through its camera;
// - <out>/persp-over.png: the picture dimmed with the model's seen feature edges over it;
// - <out>/pc-<name>.png: per perspective box three panels: picture | model | edges over picture;
// - <out>/persp-clay.png: the camera sheet as the tool draws it (clay), with its overlap lines.
// As P3.3k/run.ts otherwise: numbers, model, 8 views, close-ups, flat sheets, plus:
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
import { meshEdges, overlaySvg } from "../../../../../src/core3d/ref/depth.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";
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
    path.join(out, "persp-model.png"),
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
  const p = await craftInPicture(mesh, {
    picture: cam.picture,
    outline: cam.outline,
    parts: cam.parts,
    compare: cam.compare ?? cam.parts,
    store: cam.basis,
    fit: false,
    beside: path.join(out, "persp-clay.png"),
  });
  lines.push("perspective picture:", ...p.lines);
  const basis = p.basis as Basis;
  const pm = await sharp(cam.picture).metadata();
  const W = pm.width as number;
  const H = pm.height as number;
  const picRgb = await sharp(cam.picture).removeAlpha().png().toBuffer();
  const model = await sharp(colourRender(basis, W, H), {
    raw: { width: W, height: H, channels: 3 },
  })
    .png()
    .toBuffer();
  const svg = overlaySvg(meshEdges(mesh), basis, W, H, {});
  const over = await sharp(picRgb)
    .modulate({ brightness: 0.55 })
    .composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
    .png()
    .toBuffer();
  const lab = (t: string, w: number) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="28"><rect width="${w}" height="28" fill="#111"/><text x="8" y="20" fill="#fff" font-size="18" font-family="sans-serif">${t}</text></svg>`,
    );
  const row = async (
    panels: { img: Buffer; title: string }[],
    w: number,
    h: number,
    file: string,
  ) => {
    const comp = [];
    for (let i = 0; i < panels.length; i++) {
      comp.push({ input: lab(panels[i]!.title, w), left: i * (w + 6), top: 0 });
      comp.push({
        input: await sharp(panels[i]!.img).resize(w, h).png().toBuffer(),
        left: i * (w + 6),
        top: 28,
      });
    }
    await sharp({
      create: {
        width: panels.length * (w + 6) - 6,
        height: h + 28,
        channels: 3,
        background: "#202020",
      },
    })
      .composite(comp)
      .png()
      .toFile(file);
  };
  await row(
    [
      { img: picRgb, title: "picture" },
      { img: model, title: "model (colour, picture camera)" },
    ],
    W,
    H,
    path.join(out, "persp-beside.png"),
  );
  await sharp(over).toFile(path.join(out, "persp-over.png"));
  for (const c of looks.persp ?? []) {
    const [x, y, w, h] = c.box.map(Math.round) as [
      number,
      number,
      number,
      number,
    ];
    const ex = (b: Buffer) =>
      sharp(b)
        .extract({ left: x, top: y, width: w, height: h })
        .png()
        .toBuffer();
    const scale = 600 / w;
    await row(
      [
        { img: await ex(picRgb), title: `picture: ${c.name}` },
        { img: await ex(model), title: "model" },
        { img: await ex(over), title: "edges over picture" },
      ],
      600,
      Math.round(h * scale),
      path.join(out, `pc-${c.name}.png`),
    );
  }
}

/** The mesh in its materials through the picture's camera: flat shaded, 2x supersampled. */
function colourRender(B: Basis, W: number, H: number): Buffer {
  const ss = 2;
  const w = W * ss;
  const h = H * ss;
  const P = mesh.positions;
  const T = mesh.triangles;
  const fc = ml.faceColors;
  const glassReg = new Set(
    Object.entries(ml.regionMaterials)
      .filter(([, v]) => v === "glass")
      .map(([k]) => k),
  );
  const L0 = [0.35, 0.8, 0.5];
  const ll = Math.hypot(...L0);
  const L = L0.map((v) => v / ll);
  const iz = new Float64Array(w * h);
  const col = new Float32Array(w * h * 3).fill(0.13);
  const pr = (i: number): [number, number, number] => {
    const vx = P[3 * i]! - B.P[0];
    const vy = P[3 * i + 1]! - B.P[1];
    const vz = P[3 * i + 2]! - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    return [
      ss * (B.cx + (B.F * (vx * B.r[0] + vy * B.r[1] + vz * B.r[2])) / z) - 0.5,
      ss * (B.cy - (B.F * (vx * B.u[0] + vy * B.u[1] + vz * B.u[2])) / z) - 0.5,
      z > 1e-9 ? 1 / z : -1,
    ];
  };
  for (let t = 0; t < T.length / 3; t++) {
    const ia = T[3 * t]!;
    const ib = T[3 * t + 1]!;
    const ic = T[3 * t + 2]!;
    const A = pr(ia);
    const Bv = pr(ib);
    const Cv = pr(ic);
    if (A[2] <= 0 || Bv[2] <= 0 || Cv[2] <= 0) continue;
    const u = [0, 1, 2].map((k) => P[3 * ib + k]! - P[3 * ia + k]!);
    const v = [0, 1, 2].map((k) => P[3 * ic + k]! - P[3 * ia + k]!);
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const nl = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    const toCam = [0, 1, 2].map((k) => B.P[k]! - P[3 * ia + k]!);
    const sgn =
      n[0]! * toCam[0]! + n[1]! * toCam[1]! + n[2]! * toCam[2]! < 0 ? -1 : 1;
    const lam = Math.max(
      0,
      (sgn * (n[0]! * L[0]! + n[1]! * L[1]! + n[2]! * L[2]!)) / nl,
    );
    const glass = glassReg.has(mesh.regions[mesh.region[t]!]!.name);
    const k = glass ? 0.55 + 0.6 * lam : 0.3 + 0.8 * lam;
    const c = [fc[3 * t]! * k, fc[3 * t + 1]! * k, fc[3 * t + 2]! * k];
    const area =
      (Bv[0] - A[0]) * (Cv[1] - A[1]) - (Cv[0] - A[0]) * (Bv[1] - A[1]);
    if (area === 0) continue;
    const minX = Math.max(0, Math.ceil(Math.min(A[0], Bv[0], Cv[0])));
    const maxX = Math.min(w - 1, Math.floor(Math.max(A[0], Bv[0], Cv[0])));
    const minY = Math.max(0, Math.ceil(Math.min(A[1], Bv[1], Cv[1])));
    const maxY = Math.min(h - 1, Math.floor(Math.max(A[1], Bv[1], Cv[1])));
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((Cv[0] - x) * (A[1] - y) - (A[0] - x) * (Cv[1] - y)) / area;
        const l2 = ((A[0] - x) * (Bv[1] - y) - (Bv[0] - x) * (A[1] - y)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const z = l0 * A[2] + l1 * Bv[2] + l2 * Cv[2];
        const i = y * w + x;
        if (z > iz[i]!) {
          iz[i] = z;
          col[3 * i] = c[0]!;
          col[3 * i + 1] = c[1]!;
          col[3 * i + 2] = c[2]!;
        }
      }
  }
  const data = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (let j = 0; j < ss; j++)
          for (let i = 0; i < ss; i++)
            s += col[3 * ((y * ss + j) * w + x * ss + i) + k]!;
        data[3 * (y * W + x) + k] = Math.min(
          255,
          Math.round((255 * s) / (ss * ss)),
        );
      }
  return data;
}
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...summary, "", ...lines].join("\n"),
);
console.log(summary.join("\n"));
