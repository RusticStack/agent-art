// Proof helper (not product code): enlarge one region of an overlay picture for looking.
//   node zoom.ts <in.png> <x,y,w,h in the overlay's pixels> <zoom> <out.png>
import sharp from "sharp";
const [, , input, rect, zoom, out] = process.argv;
const [x, y, w, h] = rect.split(",").map(Number);
const z = Number(zoom);
await sharp(input)
  .extract({ left: x, top: y, width: w, height: h })
  .resize(Math.round(w * z), Math.round(h * z), { kernel: "nearest" })
  .png()
  .toFile(out);
console.log(out);
