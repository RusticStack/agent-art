// P7.10 (development time): the left_brow region of the old and the new base (x range, most
// forward vertex), to see why the brow projection measure changed.
import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { landmarkAt, regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/mesh.ts";
const show = (name: string, f: FixedMesh) => {
  const P = f.positions;
  const vs = regionVertices(f, "left_brow");
  let x0 = 9, x1 = -9, zb = -9, at = -1;
  for (const v of vs) {
    x0 = Math.min(x0, P[v * 3]);
    x1 = Math.max(x1, P[v * 3]);
    if (P[v * 3 + 2] > zb) { zb = P[v * 3 + 2]; at = v; }
  }
  const e = landmarkAt(f, "left_eye");
  const fh = regionVertices(f, "forehead");
  let zf = -9;
  for (const v of fh) zf = Math.max(zf, P[v * 3 + 2]);
  console.log(`${name}: brow ${vs.length} vertices, x ${x0.toFixed(3)}..${x1.toFixed(3)}, front z ${zb.toFixed(3)} at x ${P[at * 3].toFixed(3)} y ${P[at * 3 + 1].toFixed(3)}; eye ${e.map((x) => x.toFixed(3))}; forehead front z ${zf.toFixed(3)}`);
};
for (const sex of ["female", "male"] as const) {
  show(`old ${sex}`, fixedFromJSON(JSON.parse(fs.readFileSync(process.argv[2] + `/old-base-${sex}.json`, "utf8")).frozen));
  show(`new ${sex}`, loadBase(sex));
}
