// P3.2v private proof runner (not product code): a craft document (soft/craft.ts) evaluated on a
// tracing document, in one call, plus its sheets. Everything it writes goes to <out>, which must be
// the package's private scratch folder. Nothing here names or describes the pictures.
// Run: node docs/plans/3d-replan/handover/P3.2v/private-proof.ts <doc> <views.json> <traces.json> <craft.json> <out> [persp.png az el]
// traces.json: { outlines: [{ name, picture, px: [[x, y], ...] } | { name, picture, world: [[x, y, z], ...] }] }
//   (outlines traced as picture points, or stated in metres and projected into the picture)
// craft.json: a CraftSpec; bodies may carry "sheet": true for an 8-view sheet of their own.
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
import { mirrorPair } from "../../../../../src/core3d/soft/join.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  makeMesh,
  type RegionMesh,
  type Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";

const [docFile, viewsFile, tracesFile, craftFile, out, persp, az, el] =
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
// whole-model facts: smallest face angle, triangles under 5 degrees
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
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
fs.writeFileSync(
  path.join(out, "model.json"),
  JSON.stringify({ positions: Array.from(P), triangles: Array.from(T) }),
);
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
// per body (from the craft's own bodies, rebuilt without the join)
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
void mirrorPair;
if (persp) {
  const sh = await studio.sheet(fromRegionMesh(r.mesh, "clay"), {
    ...(shade as object),
    views: [{ az: Number(az), el: Number(el), name: "perspective" }],
    tile: 900,
    columns: 1,
  } as never);
  const pm = await sharp(sh.png).metadata();
  const pic = await sharp(persp)
    .resize({ height: pm.height ?? 900 })
    .png()
    .toBuffer();
  const qm = await sharp(pic).metadata();
  await sharp({
    create: {
      width: (qm.width ?? 0) + (pm.width ?? 0) + 8,
      height: pm.height ?? 900,
      channels: 3,
      background: "#222",
    },
  })
    .composite([
      { input: pic, left: 0, top: 0 },
      { input: sh.png, left: (qm.width ?? 0) + 8, top: 0 },
    ])
    .png()
    .toFile(path.join(out, "persp-beside.png"));
}
await studio.close();
