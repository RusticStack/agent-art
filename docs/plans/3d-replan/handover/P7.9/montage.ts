// P7.9 overview (development time): one row of a style sheet each (female or male), stacked.
// Usage: node montage.ts <out.png> <row 0|1|f (whole sheet)> <sheet.png> [sheet.png ...]
import sharp from "sharp";

const [out, row = "0", ...files] = process.argv.slice(2);
const parts: { input: Buffer; top: number; left: number }[] = [];
let y = 0;
for (const f of files) {
  const m = await sharp(f).metadata();
  const h = (m.height! - 22) / 2;
  const buf = await (
    row === "f"
      ? sharp(f)
      : sharp(f).extract({
          left: 0,
          top: 22 + Number(row) * h,
          width: 1200,
          height: Math.floor(h),
        })
  )
    .resize(900)
    .png()
    .toBuffer();
  const mm = await sharp(buf).metadata();
  parts.push({ input: buf, top: y, left: 0 });
  y += mm.height!;
}
await sharp({
  create: { width: 900, height: y, channels: 3, background: "#ffffff" },
})
  .composite(parts)
  .png()
  .toFile(out);
console.log(out);
