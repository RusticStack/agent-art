// P7.10 (development time): the old-to-new vertex map, from the base before the head remesh
// (hash 45862f2685f45beb) to the current one: for each old vertex the closest point of the new
// base (face, barycentric), per sex. Usage: node map-old.ts <folder with old-base-<sex>.json>
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { SurfaceGrid } from "../../../../../src/core3d/soft/remesh/closest.ts";
const dir = process.argv[2];
const out: Record<string, unknown> = { format: "agent-art.vertex-map", version: 1 };
for (const sex of ["female", "male"] as const) {
  const old = fixedFromJSON(JSON.parse(fs.readFileSync(path.join(dir, `old-base-${sex}.json`), "utf8")).frozen);
  const f = loadBase(sex);
  const grid = new SurfaceGrid(f.positions, f.triangles, undefined, 0.01);
  const n = old.positions.length / 3;
  const face = new Uint32Array(n), bary = new Float32Array(n * 3);
  let worst = 0;
  for (let v = 0; v < n; v++) {
    const c = grid.closest([old.positions[v * 3], old.positions[v * 3 + 1], old.positions[v * 3 + 2]]);
    face[v] = c.face;
    bary.set(c.bary, v * 3);
    worst = Math.max(worst, c.d);
  }
  out.from = old.hash;
  out.to = f.hash;
  out[sex] = { face: Buffer.from(face.buffer).toString("base64"), bary: Buffer.from(bary.buffer).toString("base64") };
  console.log(`${sex}: ${n} old vertices mapped, farthest ${(worst * 1000).toFixed(1)} mm`);
}
fs.writeFileSync(`src/core3d/human/data/vertex-map-${out.from}.json`, JSON.stringify(out));
