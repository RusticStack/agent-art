// P3.2y private runner (not product code): the P3.2w runner (one craft call on a tracing document,
// numbers, 8-view sheets) plus the perspective picture's camera: fitted once with craftCamera from
// the outline mask and 2 or 3 part polygons, stored, and then every run draws the craft through that
// stored camera beside and over the picture. Everything it writes goes to <out>, which must be the
// package's private scratch folder. Nothing here names or describes the pictures.
// Run: node docs/plans/3d-replan/handover/P3.2y/run.ts <doc> <views.json> <traces.json> <craft.json> <out> [cam.json]
// cam.json: { picture, outline: "<mask png>", parts: [{ body, polygons: [[[x, y], ...], ...] }],
//             basis: "<file>", fit: true | false }   (fit: true fits and writes the basis file)
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";
import { viewFrame } from "../../../../../src/core3d/ref/views.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { compareOutlines } from "../../../../../src/core3d/compare/outlines.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { craftCamera } from "../../../../../src/core3d/ref/craftcam.ts";
import {
  depthRender,
  meshEdges,
  overlaySvg,
  shadedRender,
} from "../../../../../src/core3d/ref/depth.ts";
import {
  decode,
  encodePng,
  renderCrop,
  type Raster,
} from "../../../../../src/core3d/backends/picture.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";
import { maskFromPolygon } from "../../../../../src/core3d/ref/mask.ts";
// one mask from several polygons (a mirrored body is one body in the craft)
const union = (ps: [number, number][][], W: number, H: number): Uint8Array => {
  const m = new Uint8Array(W * H);
  for (const p of ps) {
    const c = maskFromPolygon(p, W, H);
    for (let i = 0; i < m.length; i++) if (c.a[i]! >= 0.5) m[i] = 255;
  }
  return m;
};
import {
  makeMesh,
  type RegionMesh,
  type Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";

const [docFile, viewsFile, tracesFile, craftFile, out, camFile] =
  process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; origin: [number, number] }
>;
const origin_px = Object.fromEntries(
  Object.entries(views).map(([k, v]) => [k, v.origin]),
);
const refs = {
  ...refsOf(doc),
  files: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.file])),
};
for (const p of refs.pictures) if (views[p.name]) p.file = views[p.name].file;
const traces = JSON.parse(fs.readFileSync(tracesFile, "utf8")) as {
  outlines: {
    name: string;
    picture: string;
    px?: [number, number][];
    world?: Vec3[];
  }[];
};
for (const t of traces.outlines) {
  const px =
    t.px ??
    (t.world ?? []).map(
      (w) =>
        viewFrame(refs, t.picture, { origin_px }).projector.px(w) as [
          number,
          number,
        ],
    );
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  refs.outlines = refs.outlines.filter((o) => o.name !== t.name);
  refs.outlines.push({
    name: t.name,
    picture: t.picture,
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
}
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec & {
  bodies: { sheet?: boolean }[];
};
const k = await MeshKernel.load();
const t0 = Date.now();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const secs = ((Date.now() - t0) / 1000).toFixed(1);
const P = r.mesh.positions;
const T = r.mesh.triangles;
let minAng = 180;
let under5 = 0;
for (let t = 0; t < T.length; t += 3) {
  const v = [0, 1, 2].map((q) => [
    P[T[t + q] * 3],
    P[T[t + q] * 3 + 1],
    P[T[t + q] * 3 + 2],
  ]);
  let lo = 180;
  for (let q = 0; q < 3; q++) {
    const a = v[q];
    const b = v[(q + 1) % 3];
    const c = v[(q + 2) % 3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cos =
      (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
      ((Math.hypot(...u) || 1) * (Math.hypot(...w) || 1));
    lo = Math.min(
      lo,
      (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI,
    );
  }
  minAng = Math.min(minAng, lo);
  if (lo < 5) under5++;
}
const bodies = Object.fromEntries(
  spec.bodies
    .filter((b) => b.outlines?.length)
    .map((b) => [b.name, b.outlines as string[]]),
);
const cmp = await compareOutlines(r.mesh, refs, {
  bodies,
  out: path.join(out, "outlines"),
  origin_px,
});
const lines = [
  `evaluated in ${secs} s`,
  ...r.report,
  `model: ${T.length / 3} triangles, smallest face angle ${minAng.toFixed(2)} deg, ${under5} triangles under 5 deg`,
  "outline numbers:",
  ...cmp.lines,
];
fs.writeFileSync(
  path.join(out, "model.json"),
  JSON.stringify({ positions: Array.from(P), triangles: Array.from(T) }),
);

// the perspective picture's camera
if (camFile) {
  const cam = JSON.parse(fs.readFileSync(camFile, "utf8")) as {
    picture: string;
    outline: string;
    parts: { body: string; polygons: [number, number][][] }[];
    basis: string;
    fit?: boolean;
  };
  const pic = await decode(cam.picture);
  const W = pic.width;
  const H = pic.height;
  const m = await decode(cam.outline);
  const outline = new Uint8Array(W * H);
  for (let i = 0; i < outline.length; i++)
    outline[i] = m.data[i * m.channels]! >= 128 ? 255 : 0;
  let basis: Basis;
  if (cam.fit || !fs.existsSync(cam.basis)) {
    const c = await craftCamera(r.mesh, cam.picture, {
      outline,
      parts: cam.parts.map((p) => ({
        body: p.body,
        mask: union(p.polygons, W, H),
      })),
      side: "above",
      sheet: path.join(out, "camera-fit.png"),
    });
    basis = c.basis;
    fs.writeFileSync(
      cam.basis,
      JSON.stringify({ basis: c.basis, fov: c.fov, lines: c.lines }, null, 1),
    );
    lines.push("camera (fitted now):", ...c.lines);
  } else {
    const saved = JSON.parse(fs.readFileSync(cam.basis, "utf8"));
    basis = saved.basis;
    lines.push(`camera (stored): ${saved.lines.at(0)}`);
  }
  // the craft through the stored camera: beside and over the picture
  const E = meshEdges(r.mesh);
  const overFile = path.join(out, "persp-over.png");
  await renderCrop(
    cam.picture,
    { x: 0, y: 0, w: W, h: H },
    1,
    { left: 0, top: 0 },
    overlaySvg(E, basis, W, H, {}),
    overFile,
    true,
  );
  const shaded = shadedRender(r.mesh, basis, W, H);
  const besideRs = (rs: Raster[]): Raster => {
    const Wt = rs.reduce((s, x) => s + x.width, 0);
    const data = new Uint8Array(Wt * H * 3);
    let x0 = 0;
    for (const q of rs) {
      for (let y = 0; y < H; y++)
        for (let x = 0; x < q.width; x++)
          for (let c = 0; c < 3; c++)
            data[3 * (y * Wt + x0 + x) + c] =
              q.data[
                q.channels * (y * q.width + x) + Math.min(c, q.channels - 1)
              ]!;
      x0 += q.width;
    }
    return { width: Wt, height: H, channels: 3, data };
  };
  await encodePng(besideRs([pic, shaded]), path.join(out, "persp-beside.png"));
  // overlap of the craft's render with the outline through the stored camera
  const D = depthRender(E, basis, W, H);
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < W * H; i++) {
    const s = D.body[i]! >= 0;
    const o = outline[i]! >= 128;
    if (s && o) inter++;
    if (s || o) uni++;
  }
  lines.push(
    `through the stored camera: craft vs the outline overlap ${(inter / uni).toFixed(3)} `,
  );
}
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));

// sheets
const studio = new Studio();
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (await studio.sheet(fromRegionMesh(r.mesh, "clay"), shade)).png,
);
const sep = buildCraft(
  "craft",
  { origin_px, ...spec, join: false, compare: "none" },
  { refs },
);
const regionsOf = (m: RegionMesh, op: string): RegionMesh => {
  const keep = new Set(
    m.regions
      .map((x, i) =>
        x.name.startsWith(`${op}:`) || x.name.startsWith(`${op}.m:`) ? i : -1,
      )
      .filter((i) => i >= 0),
  );
  const tri: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (keep.has(m.region[t]))
      tri.push(
        m.triangles[t * 3],
        m.triangles[t * 3 + 1],
        m.triangles[t * 3 + 2],
      );
  return makeMesh({ positions: m.positions, triangles: tri });
};
for (const b of spec.bodies.filter((x) => x.sheet)) {
  const m = regionsOf(sep.mesh, b.name);
  if (!m.triangles.length) continue;
  fs.writeFileSync(
    path.join(out, `${b.name}-8views.png`),
    (await studio.sheet(fromRegionMesh(m, "clay"), shade)).png,
  );
}
void sharp;
await studio.close();
