// P3.3l use run (not product code): a craft document built and judged with the picture-camera
// sheet (compare/picture-sheet.ts) in place of P3.2ac/run.ts's own renderer: the perspective
// picture through its solved camera (beside, edges over, crops per box, per body and per traced
// part with their silhouette gaps), and every flat picture at its scale and origin (crops per box
// in metres). An earlier build (a model.json) is drawn beside with its numbers. Picture paths come
// from the views and camera files (outside the repository); nothing here names them.
// Run: node docs/plans/3d-replan/handover/P3.3l/run.ts <doc> <views.json> <traces.json> <craft.json> <out> <cam.json> <looks.json> [<earlier model.json> [<earlier label>]]
// looks.json as P3.2ac's ({ "flat": [{ name, picture, box: [a0, b0, a1, b1] m }], "persp": [{ name,
// box: [x, y, w, h] px }] }), plus optional "outlines": { "<picture>": ["<traced outline>", ...] }:
// traced px outlines whose union is that flat picture's mask (for the gap numbers).
// Writes <out>/model.json, <out>/numbers.txt, <out>/persp-*.png, <out>/<picture>-*.png.
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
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
import { materialCounts } from "../../../../../src/core3d/soft/rails-paint.ts";
import {
  pictureSheet,
  type SheetRegion,
} from "../../../../../src/core3d/compare/picture-sheet.ts";
import { statements } from "../P3.2aa/stmts.ts";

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
  persp?: { name: string; box: number[] }[];
  outlines?: Record<string, string[]>;
};
const looks: Looks = JSON.parse(fs.readFileSync(looksFile, "utf8"));
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; view: string; origin: Pt }
>;
const traces = JSON.parse(fs.readFileSync(tracesFile, "utf8")) as {
  outlines: { name: string; picture: string; px?: Pt[] }[];
};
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

// numbers: the whole, and per body its triangles and flat faces (a planar quad is one face)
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
  ...(earlier ? [`${label} materials (triangles): ${counts(earlier)}`] : []),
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
const bodyRegions: SheetRegion[] = names
  .filter((n) => bodySubmesh(mesh, n))
  .map((n) => ({ name: n, body: n }));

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
    ...(looks.persp ?? []).map((p) => ({
      name: `${p.name} box`,
      box: p.box as [number, number, number, number],
    })),
    ...bodyRegions,
    ...(cam.parts ?? []).map((p) => ({
      name: `${p.body} traced`,
      body: p.body,
      mask: p.polygons,
    })),
  ],
  ...ear,
  out,
  name: "persp",
  label: "this build",
});
lines.push("perspective picture:", ...persp.lines, "");

// every flat picture at its scale and origin; boxes in the view's axes (metres) as P3.2ac's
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
  const outlines = (looks.outlines?.[pic] ?? [])
    .map((n) => traces.outlines.find((o) => o.name === n)?.px)
    .filter((p): p is Pt[] => !!p && p.length > 2);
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
    ...(outlines.length ? { outline: outlines } : {}),
    regions,
    ...ear,
    out,
    name: pic,
    label: "this build",
  });
  lines.push(`flat picture ${pic}:`, ...s.lines, "");
}
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...lines, `evaluated in ${secs.toFixed(1)} s`, ...r.report].join("\n"),
);
console.log(lines.join("\n"));
