import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { ARMOUR } from "../../../../../src/core3d/human/wear/armour/library.ts";
const body = wearBody("male", { correctives: false });
for (const n of process.argv.slice(2)) {
  const p = buildArmour(body, ARMOUR[n]);
  const P = p.positions, T = p.triangles;
  let vol = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const [a, b, c] = [0, 1, 2].map((k) => [P[3 * T[3 * f + k]], P[3 * T[3 * f + k] + 1], P[3 * T[3 * f + k] + 2]]);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const edges = new Map<string, number>();
  for (let f = 0; f < T.length / 3; f++) for (let k = 0; k < 3; k++) { const a = T[3*f+k], b = T[3*f+(k+1)%3]; const key = a < b ? a+","+b : b+","+a; edges.set(key, (edges.get(key) ?? 0) + 1); }
  let open = 0; for (const c of edges.values()) if (c !== 2) open++;
  console.log(n, "volume cm3", (vol * 1e6).toFixed(1), "open edges", open, "faces", T.length / 3);
}
