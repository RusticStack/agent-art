// Renders the grey block under the hard key at several key elevations (top and oblique views),
// writes the sheets to <out>. Usage: node shadows.ts <out-folder>
import { writeFileSync } from "node:fs";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { greyBlock } from "../../../../../test/3d/look/greyblock.ts";
const out = process.argv[2];
const studio = new Studio();
const tm = await greyBlock("#9a9ca0", 0.3);
for (const el of [45, 15]) {
  const r = (el * Math.PI) / 180;
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: ["top", { az: 35, el: 35 } as never],
    tile: 700,
    edges: false,
    look: { preset: "hard_key", dir: [Math.cos(r), Math.sin(r), 0.0] },
  });
  writeFileSync(`${out}/hard-key-el${el}.png`, s.png);
  console.log(el, s.light);
}
await studio.close();
