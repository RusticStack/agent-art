// Map and UV sheets of the three generated test solids: node docs/plans/3d-replan/handover/P4.1/maps.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { bake, bakeLine } from "../../../../../src/core3d/surface/bake.ts";
import { mapSheet, uvSheet } from "../../../../../src/core3d/surface/sheet.ts";
import { unwrap, unwrapLine } from "../../../../../src/core3d/surface/unwrap.ts";
import { block, round, soft } from "../../../../../test/3d/surface/solids.ts";

const out = process.argv[2] ?? "evidence/P4.1";
fs.mkdirSync(out, { recursive: true });
for (const [name, f] of [
  ["block", block],
  ["round", round],
  ["soft", soft],
] as const) {
  const { mesh } = await f();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: { rays: 32 } });
  console.log(name, "|", unwrapLine(l), "|", bakeLine(b));
  fs.writeFileSync(path.join(out, `${name}-maps.png`), mapSheet(b, undefined, 512));
  fs.writeFileSync(path.join(out, `${name}-uv.png`), uvSheet(l));
}
