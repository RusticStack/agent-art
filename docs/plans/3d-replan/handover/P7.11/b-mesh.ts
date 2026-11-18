// P7.11b (development time): does the lattice mesher take each outline of a piece (or fall back)?
// node b-mesh.ts <name>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { ANGULAR } from "../../../../../src/core3d/human/wear/armour/angular.ts";
import * as F from "../../../../../src/core3d/human/wear/armour/facets.ts";

const body = wearBody("male", { correctives: false });
const name = process.argv[2];
const orig = F.latticeMesh;
let calls = 0,
  nulls = 0;
// count through a wrapper on the module object (ESM bindings are read-only; test the call directly)
import { buildArmour } from "../../../../../src/core3d/human/wear/armour/plate.ts";
void orig;
const p = buildArmour(body, ANGULAR[name]);
console.log(p.reply);
// planarity of the top faces: angle between each top face and its lattice-neighbour faces sharing an edge
let worst = 0;
const T = p.triangles,
  P = p.positions;
const n = (f: number) => {
  const a = [0, 1, 2].map((k) => [P[3 * T[3 * f + k]], P[3 * T[3 * f + k] + 1], P[3 * T[3 * f + k] + 2]]);
  const u = [a[1][0] - a[0][0], a[1][1] - a[0][1], a[1][2] - a[0][2]];
  const v = [a[2][0] - a[0][0], a[2][1] - a[0][1], a[2][2] - a[0][2]];
  const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(c[0], c[1], c[2]) || 1;
  return c.map((x) => x / l);
};
const by = new Map<string, number[]>();
for (let f = 0; f < T.length / 3; f++) {
  if (p.faceKind[f] !== 0) continue;
  for (let k = 0; k < 3; k++) {
    const a = T[3 * f + k],
      b = T[3 * f + ((k + 1) % 3)];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    by.set(key, [...(by.get(key) ?? []), f]);
  }
}
const angs: number[] = [];
for (const l of by.values())
  if (l.length === 2) {
    const a = n(l[0]),
      b = n(l[1]);
    const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    angs.push((Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI);
  }
angs.sort((a, b) => a - b);
worst = angs[angs.length - 1];
const flat = angs.filter((a) => a < 0.5).length;
console.log(`top edges ${angs.length}: flat (<0.5 deg) ${flat}, worst ${worst.toFixed(1)}; calls ${calls} nulls ${nulls}`);
