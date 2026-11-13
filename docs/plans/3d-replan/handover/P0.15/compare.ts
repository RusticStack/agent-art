// Private comparison: faceted head and hand renders beside crops of the picture (paths as arguments).
// Usage: node compare.ts <out png> <face crop> <hand crop> <head obj> <hand obj>
// The output holds picture content: write it only to the package's private folder.
import fs from "node:fs";
import sharp from "sharp";
import { render, viewAt } from "./lib.ts";
import type { V3 } from "./lib.ts";

const [outFile, faceCrop, handCrop, headObj, handObj] = process.argv.slice(2);
const readObj = (f: string) => {
  const P: V3[] = [], T: number[] = [];
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    const w = l.trim().split(/\s+/);
    if (w[0] === "v") P.push([+w[1], +w[2], +w[3]]);
    if (w[0] === "f") T.push(+w[1] - 1, +w[2] - 1, +w[3] - 1);
  }
  return { P, T };
};
const S = 420;
const tile = async (P: V3[], T: number[], az: number, el: number, c: V3, fit: number, roll: number, colour: V3) => {
  const v = viewAt(az, el);
  const rr = (roll * Math.PI) / 180;
  v.up = [Math.sin(rr), Math.cos(rr), 0];
  const img = render(P, T, v, S, c, fit, colour);
  return sharp(Buffer.from(img), { raw: { width: S, height: S, channels: 3 } }).png().toBuffer();
};
const h = readObj(headObj), k = readObj(handObj);
const crop = async (f: string) => sharp(f).resize({ height: S }).png().toBuffer();
const parts = [
  await crop(faceCrop),
  await tile(h.P, h.T, 32, 6, [0.01, 1.47, 0.07], 0.1, 12, [0.78, 0.6, 0.48]),
  await crop(handCrop),
  await tile(k.P, k.T, 70, 25, [0.433, 0.918, 0.216], 0.09, 0, [0.35, 0.36, 0.45]),
];
const widths = await Promise.all(parts.map(async (b) => (await sharp(b).metadata()).width!));
const W = widths.reduce((a, b) => a + b, 0);
let x = 0;
const comps = parts.map((b, i) => {
  const c = { input: b, left: x, top: 0 };
  x += widths[i];
  return c;
});
await sharp({ create: { width: W, height: S, channels: 3, background: { r: 255, g: 255, b: 255 } } }).composite(comps).png().toFile(outFile);
console.log("wrote", outFile, W, "x", S);
