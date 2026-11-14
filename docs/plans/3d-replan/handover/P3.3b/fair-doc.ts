// P3.3b (not product code): fair every outline of a tracing document. Loads the document as the
// P3.3a runner does (views file with picture files and origins, extra outlines in px or metres),
// fairs each traced outline (symmetric about the view's middle line where the trace is close to
// its mirror), applies corner corrections, writes a copy of the document with the fair outlines
// stored beside the traces, one overlay per outline and a table of corners and distances.
// Run: node docs/plans/3d-replan/handover/P3.3b/fair-doc.ts <doc> <views.json> <traces.json> <out-doc> <out-dir> [fixes.json]
// fixes.json: { "<outline>": { "move": {"2": [x, y]}, "add": [[x, y]], "remove": [3], "corners": 4, "symmetric": false } }
import fs from "node:fs";
import path from "node:path";
import { loadRefs } from "../P3.3a/build.ts";
import {
  editCorners,
  fairOf,
  type FairCall,
} from "../../../../../src/core3d/ref/fairop.ts";
import { drawFair, clampRect } from "../../../../../src/core3d/ref/draw.ts";
import { sampleSegments } from "../../../../../src/core3d/compare/project.ts";
import type { RefOutline } from "../../../../../src/core3d/ref/refset.ts";

const [docFile, viewsFile, tracesFile, outDoc, outDir, fixFile] =
  process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const fixes = fixFile
  ? (JSON.parse(fs.readFileSync(fixFile, "utf8")) as Record<
      string,
      FairCall & {
        move?: Record<string, [number, number]>;
        add?: [number, number][];
        remove?: number[];
      }
    >)
  : {};
const out: RefOutline[] = [];
const table: string[] = [
  "outline | picture | trace points | corners | pieces | largest px (m) | median px | symmetric",
];
for (const o of refs.outlines.filter((x) => !x.fair_of)) {
  const fx = fixes[o.name] ?? {};
  const call: FairCall = {
    axis: origin_px[o.picture]?.[0],
    ...(fx.corners !== undefined ? { corners: fx.corners } : {}),
    ...(fx.symmetric !== undefined ? { symmetric: fx.symmetric } : {}),
    ...(fx.tol !== undefined ? { tol: fx.tol } : {}),
  };
  let r;
  try {
    r = fairOf(refs, o.name, call, o.picture);
    if (fx.move || fx.add || fx.remove) {
      const at = editCorners(r.result.corners, fx);
      r = fairOf(
        refs,
        o.name,
        { ...call, at, symmetric: fx.symmetric ?? false },
        o.picture,
      );
    }
  } catch (e) {
    table.push(`${o.name} | ${o.picture} | failed: ${(e as Error).message}`);
    continue;
  }
  out.push(r.outline);
  const pic = refs.pictures.find((p) => p.name === o.picture)!;
  const mpp = pic.scale?.metres_per_px ?? 0;
  const f = r.outline.fair!;
  table.push(
    `${o.name} | ${o.picture} | ${o.segments_px.length} | ${f.corners_px.length} | ${f.pieces} | ${f.dist_px.max} (${(f.dist_px.max * mpp).toFixed(3)}) | ${f.dist_px.median} | ${f.axis_px !== undefined ? "yes" : "no"}`,
  );
  const xs = r.result.samples.map((p) => p[0]);
  const ys = r.result.samples.map((p) => p[1]);
  const pad = 30;
  const rect = clampRect(
    {
      x: Math.min(...xs) - pad,
      y: Math.min(...ys) - pad,
      w: Math.max(...xs) - Math.min(...xs) + 2 * pad,
      h: Math.max(...ys) - Math.min(...ys) + 2 * pad,
    },
    pic.size_px[0],
    pic.size_px[1],
  );
  const zoom = Math.max(1, Math.min(4, 1400 / Math.max(rect.w, rect.h)));
  await drawFair(
    pic.file,
    rect,
    zoom,
    sampleSegments(o.segments_px, 1) as [number, number][],
    r.result.samples,
    o.closed,
    r.result.corners,
    r.result.dist.at,
    path.join(outDir, `fair-${o.name}.png`),
  );
}
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const names = new Set(out.map((o) => o.name));
doc.references.outlines = [
  ...doc.references.outlines.filter((o: RefOutline) => !names.has(o.name)),
  ...out,
];
fs.writeFileSync(outDoc, JSON.stringify(doc));
fs.writeFileSync(path.join(outDir, "fair-table.txt"), table.join("\n"));
console.log(table.join("\n"));
