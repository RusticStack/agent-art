// P7.11b (development time): where a piece stands farthest from the body (balloon check).
// node b-far.ts <name>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { ANGULAR } from "../../../../../src/core3d/human/wear/armour/angular.ts";
import { ARMOUR } from "../../../../../src/core3d/human/wear/armour/library.ts";

const body = wearBody("male", { correctives: false });
const p = buildArmour(body, { ...ARMOUR, ...ANGULAR }[process.argv[2]]);
const d: { v: number; d: number; kind: number }[] = [];
const kindOfV = new Int32Array(p.positions.length / 3).fill(-1);
for (let f = 0; f < p.faceKind.length; f++) for (let k = 0; k < 3; k++) kindOfV[p.triangles[3 * f + k]] = p.faceKind[f];
for (let v = 0; v < p.positions.length / 3; v++) {
  const q: [number, number, number] = [p.positions[3 * v], p.positions[3 * v + 1], p.positions[3 * v + 2]];
  const c = body.tree.closest(q, 0.3);
  d.push({ v, d: Math.hypot(q[0] - c.point[0], q[1] - c.point[1], q[2] - c.point[2]), kind: kindOfV[v] });
}
d.sort((a, b) => b.d - a.d);
for (const x of d.slice(0, 8)) console.log((x.d * 1000).toFixed(1), "mm kind", x.kind, [0, 1, 2].map((k) => p.positions[3 * x.v + k].toFixed(3)).join(","));
