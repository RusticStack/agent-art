// P3.2aa (not product code): pictures side by side in one row, each with a label above it.
// Run: node docs/plans/3d-replan/handover/P3.2aa/side.ts <out.png> <label=picture.png> [label=picture.png ...]
import sharp from "sharp";

const [out, ...items] = process.argv.slice(2);
const H = 40;
const tiles = [];
for (const it of items) {
  const i = it.indexOf("=");
  const label = it.slice(0, i);
  const file = it.slice(i + 1);
  const m = await sharp(file).metadata();
  tiles.push({ label, file, w: m.width!, h: m.height! });
}
const W = tiles.reduce((s, t) => s + t.w, 0);
const Hm = Math.max(...tiles.map((t) => t.h));
const comp: sharp.OverlayOptions[] = [];
let x = 0;
for (const t of tiles) {
  const bar = Buffer.from(
    `<svg width="${t.w}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111"/><text x="10" y="28" fill="#fff" font-size="24" font-family="sans-serif">${t.label.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`,
  );
  comp.push(
    { input: bar, top: 0, left: x },
    { input: t.file, top: H, left: x },
  );
  x += t.w;
}
await sharp({
  create: { width: W, height: Hm + H, channels: 3, background: "#111" },
})
  .composite(comp)
  .png()
  .toFile(out);
console.log(`${out}: ${tiles.length} pictures, ${W} x ${Hm + H} px`);
