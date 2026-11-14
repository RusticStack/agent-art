// P3.2v private count (not product code): how many of an outline's corners the tool proposes
// within 3 px, from the picture's edges (suggest) and from the outline's own turns.
// Run: node docs/plans/3d-replan/handover/P3.2v/corner-count.ts <doc> <views.json> <outline>...
import fs from "node:fs";
import sharp from "sharp";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";
import { suggest } from "../../../../../src/core3d/ref/suggest.ts";
import { outlineTurns } from "../../../../../src/core3d/ref/cornerids.ts";
import type { Raster } from "../../../../../src/core3d/backends/picture.ts";
import type { Px } from "../../../../../src/core3d/ref/symmetry.ts";

const [docFile, viewsFile, ...names] = process.argv.slice(2);
const refs = refsOf(JSON.parse(fs.readFileSync(docFile, "utf8")));
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string }
>;
for (const name of names) {
  const o = refs.outlines.find((x) => x.name === name);
  if (!o) {
    console.log(`${name}: no such outline`);
    continue;
  }
  const pts: Px[] = (o.segments_px as number[][]).map((s) => [s[0], s[1]]);
  // the outline's corners: its vertices where it turns by 20 deg or more
  const corners = outlineTurns(pts, { minTurn: 20, span: 4 });
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const pad = 12;
  const rect: [number, number, number, number] = [
    Math.max(0, Math.floor(Math.min(...xs) - pad)),
    Math.max(0, Math.floor(Math.min(...ys) - pad)),
    Math.ceil(Math.max(...xs) - Math.min(...xs) + 2 * pad),
    Math.ceil(Math.max(...ys) - Math.min(...ys) + 2 * pad),
  ];
  const { data, info } = await sharp(views[o.picture].file)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  rect[2] = Math.min(rect[2], info.width - rect[0]);
  rect[3] = Math.min(rect[3], info.height - rect[1]);
  const r = {
    width: info.width,
    height: info.height,
    channels: 3,
    data: new Uint8Array(data),
  } as Raster;
  const fromPic = suggest(r, rect, { max: 200 }).corners.map((c) => c.at);
  const within = (list: Px[]) =>
    corners.filter((c) =>
      list.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) <= 3),
    ).length;
  console.log(
    `${name} (${o.picture}): ${corners.length} corners; proposed within 3 px from the picture's edges ${within(fromPic)}, from the outline's turns ${within(outlineTurns(pts))}, either ${within([...fromPic, ...outlineTurns(pts)])}`,
  );
}
