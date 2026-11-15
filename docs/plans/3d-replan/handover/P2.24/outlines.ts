// P2.24: outlines stated by picture points, added to (or replacing in) a copy of the tracing state,
// as an agent states a traced outline: segments in the side picture's px, a line [x0, y0, x1, y1]
// or an arc through a middle point [x0, y0, x1, y1, xm, ym]. The tracing state is private.
//   node docs/plans/3d-replan/handover/P2.24/outlines.ts <in .asset.json> <out .asset.json> <outlines.json>
// outlines.json: [{ "name": "butt_pad2", "px": [[...], ...] }, ...] (closed loops, in order).
import fs from "node:fs";
import {
  addOutline,
  segsFromPx,
} from "../../../../../src/core3d/ref/refset.ts";

const [inFile, outFile, listFile] = process.argv.slice(2);
if (!listFile) {
  console.log("usage: outlines.ts <in> <out> <outlines.json>");
  process.exit(2);
}
let doc = JSON.parse(fs.readFileSync(inFile!, "utf8"));
const picture: string = doc.references.pictures[0].name;
const list: { name: string; px: number[][] }[] = JSON.parse(
  fs.readFileSync(listFile!, "utf8"),
);
for (const o of list) {
  const r = addOutline(doc, {
    name: o.name,
    picture,
    closed: true,
    made_by: "agent",
    simplify_px: 1,
    segments: segsFromPx(o.px),
  });
  doc = r.result.doc;
  const [bx, by, bw, bh] = r.outline.bounds_px;
  console.log(
    `${o.name}: ${o.px.length} segments, bounds (${bx}, ${by}) ${bw} x ${bh} px`,
  );
}
fs.writeFileSync(outFile!, JSON.stringify(doc));
