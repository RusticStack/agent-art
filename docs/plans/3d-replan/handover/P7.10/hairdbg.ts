import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES } from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { sexShapeStatements } from "../../../../../src/core3d/human/morphs.ts";
import { applyFixed } from "../../../../../src/core3d/soft/fixed/index.ts";
import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
const lib = await loadMesh();
const f0 = fixedFromJSON(JSON.parse(fs.readFileSync("C:/dev-overflow/claude-tmp/P7.10/orig/base-male.json","utf8")).frozen);
const all = sexShapeStatements(f0, "male");
for (const by of [[0,-0.003,0.001],[0,-0.0035,0.001],[0,-0.004,0.002],[0,-0.005,0.001]]) { const i = JSON.stringify(by);
  const g = applyFixed(f0, all.map((s: any, k) => k === 2 ? { ...s, by } : s)).fixed;
  const h = await buildHair(HAIR_STYLES.high_tail, g, { lib });
  console.log("only", i, h.reply.split("\n")[0]);
}
