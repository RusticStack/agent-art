// Use helper for P3.2r (not product code): several gridded crops of several pictures on one sheet,
// so stations can be read off more than one view with one picture opened.
//   node docs/plans/3d-replan/handover/P3.2r/crops.ts <out.png> <picture>:<x>,<y>,<w>,<h>:<zoom>[:<grid px>] ...
// Grid labels are the picture's own pixels. Crops are laid out in rows up to 1600 px wide.
import sharp from "sharp";

const [out, ...specs] = process.argv.slice(2);
type Tile = { buf: Buffer; w: number; h: number };
const tiles: Tile[] = [];
for (const s of specs) {
  const i = s.lastIndexOf(":", s.lastIndexOf(":") - 1);
  const parts = s.split(":");
  // picture paths may hold a drive colon: take the last 2 or 3 fields as rect, zoom, grid
  const hasGrid = /^\d+$/.test(parts[parts.length - 1]) && parts.length >= 4;
  const grid = hasGrid ? Number(parts.pop()) : 0;
  const zoom = Number(parts.pop());
  const rectText = parts.pop()!;
  const pic = parts.join(":");
  void i;
  const meta = await sharp(pic).metadata();
  // "all" is the whole picture; a rect is clamped to the picture
  const r0 =
    rectText === "all"
      ? [0, 0, meta.width ?? 1, meta.height ?? 1]
      : rectText.split(",").map(Number);
  const rect = [
    Math.max(0, r0[0]),
    Math.max(0, r0[1]),
    Math.min(r0[2], (meta.width ?? 1) - Math.max(0, r0[0])),
    Math.min(r0[3], (meta.height ?? 1) - Math.max(0, r0[1])),
  ];
  const [x, y, w, h] = rect;
  const W = Math.round(w * zoom);
  const H = Math.round(h * zoom);
  const step = grid || (w > 400 ? 50 : w > 150 ? 20 : 10);
  const pad = 26;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W + pad}" height="${H + pad}">`;
  svg += `<rect x="0" y="0" width="${W + pad}" height="${pad}" fill="#111"/><rect x="0" y="0" width="${pad}" height="${H + pad}" fill="#111"/>`;
  for (let gx = Math.ceil(x / step) * step; gx <= x + w; gx += step) {
    const X = pad + (gx - x) * zoom;
    svg += `<line x1="${X}" y1="${pad}" x2="${X}" y2="${H + pad}" stroke="#0ff" stroke-opacity="0.45" stroke-dasharray="3,3"/>`;
    svg += `<text x="${X + 2}" y="17" font-size="13" fill="#fff" font-family="monospace">${gx}</text>`;
  }
  for (let gy = Math.ceil(y / step) * step; gy <= y + h; gy += step) {
    const Y = pad + (gy - y) * zoom;
    svg += `<line x1="${pad}" y1="${Y}" x2="${W + pad}" y2="${Y}" stroke="#0ff" stroke-opacity="0.45" stroke-dasharray="3,3"/>`;
    svg += `<text x="1" y="${Y - 2}" font-size="11" fill="#fff" font-family="monospace">${gy}</text>`;
  }
  svg += "</svg>";
  const crop = await sharp(pic)
    .extract({ left: x, top: y, width: w, height: h })
    .resize(W, H, { kernel: "nearest" })
    .png()
    .toBuffer();
  const buf = await sharp({
    create: {
      width: W + pad,
      height: H + pad,
      channels: 3,
      background: "#000",
    },
  })
    .composite([
      { input: crop, left: pad, top: pad },
      { input: Buffer.from(svg), left: 0, top: 0 },
    ])
    .png()
    .toBuffer();
  tiles.push({ buf, w: W + pad, h: H + pad });
}
// rows up to 1600 px
const rows: Tile[][] = [[]];
let rw = 0;
for (const t of tiles) {
  if (rw + t.w > 1600 && rows[rows.length - 1].length) {
    rows.push([]);
    rw = 0;
  }
  rows[rows.length - 1].push(t);
  rw += t.w + 6;
}
const width = Math.max(...rows.map((r) => r.reduce((a, t) => a + t.w + 6, 0)));
const height = rows.reduce((a, r) => a + Math.max(...r.map((t) => t.h)) + 6, 0);
const comp: sharp.OverlayOptions[] = [];
let oy = 0;
for (const r of rows) {
  let ox = 0;
  for (const t of r) {
    comp.push({ input: t.buf, left: ox, top: oy });
    ox += t.w + 6;
  }
  oy += Math.max(...r.map((t) => t.h)) + 6;
}
await sharp({ create: { width, height, channels: 3, background: "#333" } })
  .composite(comp)
  .png()
  .toFile(out);
console.log(`${out} ${width}x${height}`);
