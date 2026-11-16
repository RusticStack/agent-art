// M2 proof (not product code): stacks the small sheets of a round into one picture to look at.
//   node montage.ts <round> <out name> name [name ...]
import { join } from "node:path";
import sharp from "sharp";

const [round, out, ...names] = process.argv.slice(2);
const DIR = join("C:\\dev-overflow\\claude-tmp\\M2\\evidence", round);
const W = 1000;
const parts = await Promise.all(
  names.map((n) =>
    sharp(join(DIR, `${n}_small.png`))
      .resize(W)
      .png()
      .toBuffer(),
  ),
);
const metas = await Promise.all(parts.map((p) => sharp(p).metadata()));
const H = metas.reduce((s, m) => s + (m.height ?? 0), 0);
let top = 0;
await sharp({
  create: { width: W, height: H, channels: 3, background: "#fff" },
})
  .composite(
    parts.map((p, i) => {
      const o = { input: p, left: 0, top };
      top += metas[i].height ?? 0;
      return o;
    }),
  )
  .png()
  .toFile(join(DIR, `${out}.png`));
console.log(join(DIR, `${out}.png`));
