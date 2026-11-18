// H8 proof: the two weapons from four sides (left, right, above-behind as the player sees it, three
// quarter front), flat colours with facet light. node weaponsheet.ts <out.png>
import { background, draw, writeSheet } from "../H7/render.ts";
import type { Img } from "../H7/render.ts";
import { carbine, pistol } from "./weapons.ts";
import { DEG, add, qAxis, qMul, qRot } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { joinMeshes } from "../../../../../src/core3d/rig/grip.ts";

const out = process.argv[2];
const views: [string, number, number][] = [
  ["left side", 90, 0],
  ["right side", -90, 0],
  ["player view", 8, 18],
  ["front three quarter", 150, 15],
];
const tiles: { im: Img; left: number; top: number; label: string }[] = [];
let row = 0;
for (const g of [carbine(), pistol()]) {
  const m = joinMeshes([g.body, g.magazine!, g.bolt!]);
  const col = [...g.colours.body, ...g.colours.magazine, ...g.colours.bolt];
  const size = g.name === "carbine" ? 1.25 : 0.42;
  views.forEach(([name, yaw, pitch], k) => {
    const q = qMul(qAxis([1, 0, 0], pitch * DEG), qAxis([0, 1, 0], yaw * DEG));
    const P = new Float64Array(m.positions.length);
    const centre: V3 = g.name === "carbine" ? [0, -0.03, 0.17] : [0, -0.04, 0.07];
    for (let v = 0; v < P.length / 3; v++) {
      const p = qRot(q, [m.positions[3 * v] - centre[0], m.positions[3 * v + 1] - centre[1], m.positions[3 * v + 2] - centre[2]]);
      P.set(add(p, [0, 0, size]), 3 * v);
    }
    const im = draw(background(480, 300), P, m.triangles, 40, { colour: (t) => col[t] });
    tiles.push({ im, left: k * 490, top: 28 + row * 340, label: `${g.name} ${name}: ${g.tris} triangles` });
  });
  row++;
}
await writeSheet(out, tiles, 4 * 490, 28 + 2 * 340, "H8 weapons: real shapes (extruded profiles, prisms), four sides");
console.log("wrote", out);
