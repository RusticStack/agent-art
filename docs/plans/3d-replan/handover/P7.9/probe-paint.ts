// P7.9 probe (development time): how much the scalp and beard paint change the skin map.
// Usage: node probe-paint.ts <hair style> <beard>
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import {
  buildHair,
  HAIR_STYLES,
  BEARDS,
  paintScalp,
  paintBeard,
} from "../../../../../src/core3d/human/hair/index.ts";

const f = loadBase("male");
const skin = paintSkin(f, { size: 512, uv: f.carried.uv! }, { tone: 0.55 });
const shift = (m: Uint8ClampedArray) => {
  let s = 0,
    n = 0;
  for (let i = 0; i < m.length; i += 4) {
    const d = Math.abs(m[i] - skin.baseColor[i]);
    s += d;
    if (d > 8) n++;
  }
  return `${n} texels changed, sum ${s}`;
};
const h = await buildHair(HAIR_STYLES[process.argv[2] ?? "swept_back"], f);
const a = paintScalp(f, skin, h.frame, h.statement.paint!, h.statement.colour);
console.log(a.lines.at(-1), shift(a.baseColor));
const b = await buildHair(BEARDS[process.argv[3] ?? "full_beard"], f);
const c = paintBeard(f, skin, b, b.statement.paint!);
console.log(c.lines.at(-1), shift(c.baseColor));
