// P3.3a generated proof (not product code): the third generated craft from its four renders, one
// craft document using items 1 to 5: hull and pod sections traced in the front and rear views, the
// pod placed by its front outline, facets as panels on every view-driven body, joined; then the
// perspective picture (the truth rendered through a known camera), the camera fitted from its
// outline and two part masks, and the per-body numbers in that picture.
// Run: node docs/plans/3d-replan/handover/P3.3a/gen-proof.ts <out folder>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../../../src/core3d/ref/camera.ts";
import {
  depthRender,
  meshEdges,
  shadedRender,
} from "../../../../../src/core3d/ref/depth.ts";
import { craftInPicture } from "../../../../../src/core3d/ref/craftview.ts";
import {
  craftParts,
  craftReferences,
  wholeCraft,
} from "../../../../../test/3d/soft/viewcraft.ts";

const out = process.argv[2];
const facets = { method: "panels", size: 0.6, tolerance: 0.02 };
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "p33a-g-")), {
  origin: true,
  v3: true,
});
const k = await MeshKernel.load();
const CRAFT: CraftSpec = {
  bodies: [
    {
      name: "hull",
      kind: "from_views",
      spec: {
        plan: "top_hull",
        profile: "left_hull",
        section: { front: "front_hull", rear: "back_hull" },
        bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
      },
      outlines: ["top_hull", "left_hull", "front_hull"],
    },
    {
      name: "pod",
      kind: "from_views",
      mirror: true,
      place: { outline: "front_pod" },
      spec: {
        plan: "top_pod",
        profile: "left_pod",
        centre: "own",
        section: { front: "front_pod", rear: "back_pod" },
        ends: { front: { outline: "front_intake", depth: -0.3 } },
      },
      outlines: ["top_pod", "left_pod", "front_pod"],
    },
    {
      name: "wing",
      kind: "bridge",
      mirror: true,
      spec: {
        plan: "top_wing",
        thickness: "front_wing",
        section: { family: "lens" },
        from: { body: "hull", line: "chine.c4_l", blend: 0.6, flush: "top" },
        to: { body: "pod", blend: 0.4 },
        clamp: true,
      },
      outlines: ["top_wing"],
    },
    {
      name: "fin",
      kind: "from_views",
      mirror: true,
      spec: {
        along: "y",
        plan: "left_fin",
        thick: { root: 0.14, tip: 0.05 },
        section: { family: "wedge" },
        cant: "front_fin",
        x: 0.55,
        on: "hull",
      },
      outlines: ["left_fin", "front_fin"],
    },
    {
      name: "nacelle",
      kind: "from_views",
      mirror: true,
      spec: {
        plan: "top_nacelle",
        profile: "left_nacelle",
        centre: "own",
        section: { family: "lens" },
        on: "wing",
      },
      outlines: ["top_nacelle", "left_nacelle", "front_nacelle"],
    },
  ],
  join: true,
  facets: facets as never,
} as never;

const lines: string[] = [];
const t0 = Date.now();
const r = buildCraft("craft", CRAFT, { refs: set.refs, kernel: k });
lines.push(`craft in ${((Date.now() - t0) / 1000).toFixed(1)} s`, ...r.report);
fs.writeFileSync(
  path.join(out, "model.json"),
  JSON.stringify({
    positions: Array.from(r.mesh.positions),
    triangles: Array.from(r.mesh.triangles),
    region: Array.from(r.mesh.region),
    regions: r.mesh.regions.map((x) => x.name),
  }),
);
const studio = new Studio();
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (await studio.sheet(fromRegionMesh(r.mesh, "clay"), shade)).png,
);
const truth = wholeCraft(craftParts({ v3: true }));
fs.writeFileSync(
  path.join(out, "truth-8views.png"),
  (await studio.sheet(fromRegionMesh(truth, "clay"), shade)).png,
);
await studio.close();

// the perspective picture: the truth through a known camera
const W = 960;
const H = 600;
const centre = meshCentre({
  positions: truth.positions,
  indices: truth.triangles,
}).centre;
const cam = camBasis(
  { az: 40, el: 24, roll: 2, distance: 20, fov: 36, sx: 0, sy: 0 },
  centre,
  W,
  H,
);
const pic = path.join(out, "persp-truth.png");
await encodePng(shadedRender(truth, cam, W, H), pic);
const E = meshEdges(truth);
const D = depthRender(E, cam, W, H);
const maskOf = (want: (b: string) => boolean) => {
  const m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++)
    if (D.body[i]! >= 0 && want(E.bodies[D.body[i]!]!)) m[i] = 255;
  return m;
};
const store = path.join(out, "camera.json");
if (fs.existsSync(store)) fs.rmSync(store);
const p = await craftInPicture(r.mesh, {
  picture: pic,
  outline: maskOf(() => true),
  parts: ["fin", "nacelle"].map((b) => ({
    body: b,
    mask: maskOf((x) => x === b),
  })),
  compare: ["hull", "pod", "wing", "fin", "nacelle"].map((b) => ({
    body: b,
    mask: maskOf((x) => x === b),
  })),
  store,
  beside: path.join(out, "persp-beside.png"),
  over: path.join(out, "persp-over.png"),
});
lines.push(
  "perspective picture (the truth through az 40, el 24, fov 36):",
  ...p.lines,
);
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
