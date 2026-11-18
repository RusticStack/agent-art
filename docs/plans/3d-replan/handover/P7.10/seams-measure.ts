import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { seamTone } from "../../../../../src/core3d/human/seams.ts";
for (const sex of ["female","male"] as const) {
  const f = loadBase(sex);
  for (const tone of [0.05, 0.5, 0.95]) {
    const t0 = performance.now();
    const m = paintSkin(f, { size: 1024, uv: f.carried.uv! }, { tone, underwear: process.argv.includes("--cloth") });
    const r = seamTone(f, m.baseColor, m.size);
    console.log(sex, tone, Math.round(performance.now()-t0), "ms", JSON.stringify(r));
  }
}
