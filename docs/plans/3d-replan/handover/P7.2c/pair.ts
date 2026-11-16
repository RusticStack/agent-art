// P7.2c proof (development time): a target crop beside our painted face at a matching turn.
// Usage: node pair.ts <target crop png> <out png> <sex> <azimuth> <spec JSON> [<spec JSON> ...]
import sharp from "sharp";
import { viewAt } from "../P7.1/render.ts";
import type { V3 } from "../P7.1/render.ts";
import { renderTex } from "../P7.2/paint.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/human/skin.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/index.ts";

const [target, out, sex, az, ...specs] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const n = landmarkAt(f, "nose_tip") as V3;
const c: V3 = [0, n[1] + 0.012, n[2] - 0.06];
const meta = await sharp(target).metadata();
const H = meta.height!, W = meta.width!;
const tiles: Buffer[] = [await sharp(target).raw().removeAlpha().toBuffer()];
for (const js of specs) {
  const m = paintSkin(f, { size: 2048, uv: f.carried.uv! }, JSON.parse(js) as SkinSpec);
  const t = renderTex(f.positions, f.triangles, f.carried.uv!, { size: m.size, rgba: m.baseColor }, viewAt(+az, 5), W, H, c, W / 0.2);
  tiles.push(Buffer.from(t.img));
}
const img = Buffer.alloc(W * tiles.length * H * 3);
tiles.forEach((b, k) => { for (let y = 0; y < H; y++) b.copy(img, (y * W * tiles.length + k * W) * 3, y * W * 3, (y + 1) * W * 3); });
await sharp(img, { raw: { width: W * tiles.length, height: H, channels: 3 } }).png().toFile(out);
console.log(out);
