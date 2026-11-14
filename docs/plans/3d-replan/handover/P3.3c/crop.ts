// A crop of a picture with a labelled pixel grid (source pixels), for tracing by hand; with a
// polygon file, the traced points drawn over it.
// Run: node docs/plans/3d-replan/handover/P3.3c/crop.ts <in> <out> x y w h scale [grid] [polys.json]
import fs from "node:fs";
import sharp from "sharp";

const [, , inp, out, x, y, w, h, sc, gs, polys] = process.argv;
const X = +x;
const Y = +y;
const W = +w;
const H = +h;
const S = +sc;
const G = +(gs || 50);
let svg = `<svg width="${W * S}" height="${H * S}" xmlns="http://www.w3.org/2000/svg">`;
for (let gx = Math.ceil(X / G) * G; gx < X + W; gx += G)
  svg += `<line x1="${(gx - X) * S}" y1="0" x2="${(gx - X) * S}" y2="${H * S}" stroke="#0f0" stroke-opacity="0.5"/><text x="${(gx - X) * S + 2}" y="12" fill="#0f0" font-size="12">${gx}</text>`;
for (let gy = Math.ceil(Y / G) * G; gy < Y + H; gy += G)
  svg += `<line x1="0" y1="${(gy - Y) * S}" x2="${W * S}" y2="${(gy - Y) * S}" stroke="#0f0" stroke-opacity="0.5"/><text x="2" y="${(gy - Y) * S - 2}" fill="#0f0" font-size="12">${gy}</text>`;
if (polys) {
  const list = JSON.parse(fs.readFileSync(polys, "utf8")) as {
    px: [number, number][];
    color?: string;
  }[];
  for (const p of list)
    svg += `<polygon points="${p.px.map(([a, b]) => `${(a - X) * S},${(b - Y) * S}`).join(" ")}" fill="none" stroke="${p.color ?? "#f0f"}" stroke-width="2"/>`;
}
svg += "</svg>";
await sharp(inp)
  .extract({ left: X, top: Y, width: W, height: H })
  .resize(Math.round(W * S), Math.round(H * S))
  .composite([{ input: Buffer.from(svg) }])
  .png()
  .toFile(out);
