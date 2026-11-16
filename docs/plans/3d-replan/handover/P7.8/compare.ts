// P7.8 before and after (development time): rows of [label, P7.7 picture, P7.8 picture], each
// scaled to one height and set side by side.
// node compare.ts <out.png> "<label>|<before.png>|<after.png>" ...
import sharp from "sharp";

const [out, ...rows] = process.argv.slice(2);
const H = 520,
  LAB = 26;
const tiles: { input: Buffer; left: number; top: number }[] = [];
let W = 0,
  y = 0;
for (const r of rows) {
  const [label, a, b] = r.split("|");
  let x = 0;
  const svg = `<svg width="1800" height="${LAB}"><text x="6" y="19" font-family="Arial" font-size="16">${label}: P7.7 (left), P7.8 (right)</text></svg>`;
  tiles.push({ input: Buffer.from(svg), left: 0, top: y });
  for (const f of [a, b]) {
    const img = await sharp(f).resize({ height: H }).png().toBuffer();
    const m = await sharp(img).metadata();
    tiles.push({ input: img, left: x, top: y + LAB });
    x += (m.width ?? 0) + 12;
  }
  W = Math.max(W, x, 1800);
  y += LAB + H + 10;
}
await sharp({ create: { width: W, height: y, channels: 3, background: { r: 255, g: 255, b: 255 } } })
  .composite(tiles)
  .png()
  .toFile(out);
console.log(`wrote ${out} (${W} x ${y})`);
