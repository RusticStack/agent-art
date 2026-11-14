// P3.3a private build (not product code): one craft call on a tracing document and its numbers,
// no sheets. The P3.2y runner's set-up (views file with picture files and origins, extra outlines
// stated in picture pixels or metres). Writes <out>/numbers.txt, <out>/model.json (with regions) and
// an 8-view sheet; with a camera config also the perspective numbers and sheets (craftInPicture).
// Run: node docs/plans/3d-replan/handover/P3.3a/build.ts <doc> <views.json> <traces.json> <craft.json> <out> [cam.json]
import fs from "node:fs";
import path from "node:path";
import {
  refsOf,
  type References,
} from "../../../../../src/core3d/ref/refset.ts";
import { viewFrame } from "../../../../../src/core3d/ref/views.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { Vec3 } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { craftInPicture } from "../../../../../src/core3d/ref/craftview.ts";

/** The tracing document with the views' files and origins and the extra outlines. */
export function loadRefs(
  docFile: string,
  viewsFile: string,
  tracesFile: string,
): { refs: References; origin_px: Record<string, [number, number]> } {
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
    files: Object.fromEntries(
      Object.entries(views).map(([k, v]) => [k, v.file]),
    ),
  } as References;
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
  return { refs, origin_px };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const [docFile, viewsFile, tracesFile, craftFile, out, camFile] =
    process.argv.slice(2);
  fs.mkdirSync(out, { recursive: true });
  const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
  const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
  const k = await MeshKernel.load();
  const t0 = Date.now();
  const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
  const lines = [
    `evaluated in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
    ...r.report,
  ];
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
  fs.writeFileSync(
    path.join(out, "model-8views.png"),
    (
      await studio.sheet(fromRegionMesh(r.mesh, "clay"), {
        edges: "feature",
        light: { key: "upper_front_left", ratio: 4 },
      } as never)
    ).png,
  );
  await studio.close();
  // optional camera config: {picture, outline, basis (stored camera file), parts, compare?}
  if (camFile) {
    const cam = JSON.parse(fs.readFileSync(camFile, "utf8"));
    const p = await craftInPicture(r.mesh, {
      picture: cam.picture,
      outline: cam.outline,
      parts: cam.parts,
      compare: cam.compare ?? cam.parts,
      store: cam.basis,
      fit: cam.fit === true,
      beside: path.join(out, "persp-beside.png"),
      over: path.join(out, "persp-over.png"),
    });
    lines.push("perspective picture:", ...p.lines);
  }
  fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
  console.log(lines.join("\n"));
}
