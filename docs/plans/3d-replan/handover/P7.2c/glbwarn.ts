import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin, skinGlb } from "../../../../../src/core3d/human/skin.ts";
const f = loadBase("female");
const m = paintSkin(f, { size: 256, uv: f.carried.uv! }, { tone: 0.5 });
const r = skinGlb(f, m, { name: "x" });
console.log(r.reply);
console.log(JSON.stringify((r as unknown as { warnings?: string[] }).warnings ?? []));
