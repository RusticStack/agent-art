// P0.14 route D2, step 1 helper: read the body's outline off the orthographic top and side views
// (dark background, threshold) at stations along the slice. Not product code.
// Run: P014_PICTURES=<list> node docs/plans/3d-replan/handover/P0.14/measure-d2.ts
import sharp from "sharp";
import { pictures } from "./common.ts";

const pics = pictures();
type Img = { g: (x: number, y: number) => number; w: number; h: number };
async function load(f: string): Promise<Img> {
  const { data, info } = await sharp(f).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { g: (x, y) => data[y * info.width + x], w: info.width, h: info.height };
}
/** Horizontal extent of the craft (nose to tail) and pixels per metre from the real length 21.5 m. */
export async function extent(f: string) {
  const im = await load(f);
  let x0 = 1e9, x1 = -1;
  for (let x = 0; x < im.w; x++) for (let y = 0; y < im.h; y++) if (im.g(x, y) > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  return { im, x0, x1, ppm: (x1 - x0) / 21.5 };
}
for (const [k, cy] of [["top", 437], ["side", 440]] as const) {
  const { im, x0, x1, ppm } = await extent(pics[k]);
  console.log(k, "nose x", x0, "tail x", x1, "px/m", ppm.toFixed(2));
  const rows: string[] = [];
  for (let s = 0; s <= 10.41; s += 0.4) {
    const x = Math.round(x0 + s * ppm);
    let c = cy;
    for (let d = 0; d < 80; d++) { if (im.g(x, cy + d) > 40) { c = cy + d; break; } if (im.g(x, cy - d) > 40) { c = cy - d; break; } }
    let a = c, b = c;
    while (a > 0 && im.g(x, a - 1) > 25) a--;
    while (b < im.h - 1 && im.g(x, b + 1) > 25) b++;
    rows.push(`${s.toFixed(1)} [${a},${b}]`);
  }
  console.log(rows.join("  "));
}
