// M4 (not product code): cut the look-reference crops named in a list file kept outside the
// repository (`{ files: { key: path }, crops: { name: { file, crop: [x, y, w, h], label } } }`).
//   node crops.ts <list.json> <out dir>
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [list, out] = process.argv.slice(2);
const T = JSON.parse(readFileSync(list, "utf8")) as {
  files: Record<string, string>;
  crops: Record<string, { file: string; crop: [number, number, number, number] }>;
};
mkdirSync(out, { recursive: true });
for (const [k, c] of Object.entries(T.crops)) {
  const [x, y, w, h] = c.crop;
  await sharp(T.files[c.file])
    .extract({ left: x, top: y, width: w, height: h })
    .png()
    .toFile(join(out, `${k}.png`));
}
