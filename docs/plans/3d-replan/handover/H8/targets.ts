// H8 proof, item 1: the drawn target layout of every preset (1280 x 720, flat shapes and anchors)
// with its stated numbers and the drawn shapes' own cover shares. node targets.ts <out dir>
import { FP_TARGETS, targetAnchors, targetShares } from "../../../../../src/core3d/rig/fptarget.ts";
import { sheet, targetImg } from "./render8.ts";
import { writeFileSync } from "node:fs";

const out = process.argv[2];
const tiles = [];
const lines: string[] = [];
let k = 0;
for (const t of Object.values(FP_TARGETS)) {
  const im = await targetImg(t, 640, 360);
  const s = targetShares(t);
  const a = targetAnchors(t);
  const line = `${t.name}: drawn weapon ${(s.weapon * 100).toFixed(1)} % (range ${t.shares.weapon.map((x) => Math.round(x * 100)).join(" to ")}), arms ${(s.arms * 100).toFixed(1)} % (range ${t.shares.arms.map((x) => Math.round(x * 100)).join(" to ")}); yaw ${t.turn.yaw.join(" to ")}, pitch ${t.turn.pitch.join(" to ")}, roll ${t.turn.roll.join(" to ")}`;
  const anchors = Object.entries(a)
    .map(([n, f]) => `${n} (${f[0].toFixed(2)}, ${f[1].toFixed(2)})`)
    .join(", ");
  lines.push(line, `  anchors ${anchors}`);
  tiles.push({ im, left: (k % 2) * 650, top: 28 + Math.floor(k / 2) * 420, label: `${line}\n${anchors.slice(0, 110)}\n${anchors.slice(110)}` });
  const big = await targetImg(t);
  await sheet(`${out}/target-${t.name}.png`, [{ im: big, left: 0, top: 28, label: `${line}\nanchors ${anchors}` }], 1280, 28 + 720 + 60, `H8 target layout ${t.name}`);
  k++;
}
await sheet(`${out}/targets.png`, tiles, 1300, 28 + Math.ceil(k / 2) * 420, "H8 target layouts (frame x right, y up, -1..1); magenta weapon anchors, cyan hands, yellow forearm exits");
writeFileSync(`${out}/targets.txt`, lines.join("\n") + "\n");
console.log(lines.join("\n"));
