// P1.8 proof: the generated weapon of boxes, references traced from it, a copy with the grip moved,
// the magazine resized and the sight missing; compare with pictures, then again with the grip fixed.
//   node docs/plans/3d-replan/handover/P1.8/proof.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { main } from "../../../../../src/core3d/compare/cli.ts";
import {
  PARTS,
  edited,
  modelOf,
  writeState,
  type PartBox,
} from "../../../../../test/3d/compare/cases.ts";

const out = path.resolve(process.argv[2] ?? "evidence/P1.8");
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out))
  if (/^(trace|compare)/.test(f)) fs.rmSync(path.join(out, f));
const get = (n: string) => PARTS.find((p) => p.name === n) as PartBox;
const grip = get("grip");
const mag = get("mag");
const wrong = edited(PARTS, {
  grip: {
    ...grip,
    min: [grip.min[0], grip.min[1], grip.min[2] - 0.01],
    max: [grip.max[0], grip.max[1], grip.max[2] - 0.01],
  },
  mag: { ...mag, min: [mag.min[0], mag.min[1] - 0.015, mag.min[2]] },
  sight: null,
});
const state = writeState(out, PARTS, ["left", "top"]);
const run = async (parts: PartBox[], name: string) => {
  const meshFile = path.join(out, `${name}.mesh.json`);
  fs.writeFileSync(meshFile, JSON.stringify(meshToJSON(modelOf(parts))));
  const t0 = performance.now();
  const text = await main([state, meshFile, "--out", out]);
  const ms = Math.round(performance.now() - t0);
  fs.writeFileSync(
    path.join(out, `${name}.reply.txt`),
    `${text}\n(${ms} ms)\n`,
  );
  console.log(`--- ${name} (${ms} ms)\n${text}`);
};
await run(wrong, "wrong");
await run(edited(wrong, { grip }), "grip-fixed");
