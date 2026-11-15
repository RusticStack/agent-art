// P2.29 use run (not product code): the side picture's outline mask from a tracing document's
// closed outlines: every outline filled white, the named openings black again. The mask is a
// reading of the picture (the traced outlines), so the silhouette numbers of `closeups` measure the
// model against the tracing; parts that were never traced are background in it.
//   node docs/plans/3d-replan/handover/P2.29/mask.ts <doc .asset.json> <out.png> [opening,opening]
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const sharp = require("sharp");

const [docFile, outFile, openArg] = process.argv.slice(2);
if (!outFile) throw new Error("usage: mask.ts <doc> <out.png> [openings]");
const doc = JSON.parse(fs.readFileSync(docFile!, "utf8"));
const pic = doc.references.pictures[0];
const [W, H] = pic.size_px as [number, number];
const openings = new Set(
  (openArg ?? "foregrip_hole,guard_opening,stock_opening").split(","),
);
type Outline = { name: string; closed: boolean; segments_px: number[][] };
const pathOf = (o: Outline) => {
  let d = "";
  o.segments_px.forEach((s, i) => {
    if (i === 0) d += `M${s[0]} ${s[1]} `;
    // a three-point arc (start, end, a point on it): through its point, then its end
    if (s.length >= 6) d += `L${s[4]} ${s[5]} `;
    d += `L${s[2]} ${s[3]} `;
  });
  return `${d}Z`;
};
const all = doc.references.outlines as Outline[];
const fill = all.filter((o) => o.closed && !openings.has(o.name));
const holes = all.filter((o) => o.closed && openings.has(o.name));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="black"/>${fill.map((o) => `<path d="${pathOf(o)}" fill="white"/>`).join("")}${holes.map((o) => `<path d="${pathOf(o)}" fill="black"/>`).join("")}</svg>`;
await sharp(Buffer.from(svg)).greyscale().png().toFile(outFile);
console.log(
  `${outFile}: ${W} x ${H} px, ${fill.length} outlines filled, ${holes.length} openings left out`,
);
