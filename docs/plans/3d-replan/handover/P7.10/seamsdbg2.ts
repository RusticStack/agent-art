import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { seamTone } from "./seamsdbg.ts";
const f = loadBase("female");
const m = paintSkin(f, { size: 1024, uv: f.carried.uv! }, { tone: 0.95 });
seamTone(f, m.baseColor, m.size);
const d = (globalThis as any).DIFFS as { d: number; at: number[] }[];
for (const x of d.slice(-30)) console.log(x.d.toFixed(1), x.at.map(v => v.toFixed(3)).join(","));
