// P1.9 proof: the six-part block-out with wrong proportions, fitted to outlines generated from the
// true model in three views. Writes the compare replies before and after, the fit reply, both
// documents and the compare pictures before and after into <out>.
// Run: node docs/plans/3d-replan/handover/P1.9/proof.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import { compare } from "../../../../../src/core3d/compare/compare.ts";
import { comparePictures } from "../../../../../src/core3d/compare/picture.ts";
import { fit } from "../../../../../src/core3d/fit/index.ts";
import { ORIGIN, writeState } from "../../../../../test/3d/compare/cases.ts";
import {
  gunDoc,
  gunEvaluator,
  gunMeshOf,
  partBoxes,
  PART_NAMES,
  TRUE,
  type Gun,
} from "../../../../../test/3d/fit/cases.ts";

const out = path.resolve(process.argv[2] ?? "evidence/P1.9");
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const meshOf = gunMeshOf(cad);
const views = ["left", "top", "front"];

const rb = new Rebuilder(gunEvaluator(cad));
const truth = await rb.rebuild(gunDoc(TRUE));
const state = writeState(out, partBoxes(meshOf(truth), PART_NAMES), views);

const WRONG: Gun = {
  body: { len: 0.26, w: 0.046, h: 0.06, z: 0 },
  barrel: [0.016, 0.02, 0.12],
  grip: [0.026, 0.05, 0.075],
  gripInset: 0.07,
  mag: [0.03, 0.04, 0.085],
  magGap: 0.05,
  stock: [0.03, 0.04, 0.18],
  sight: [0.012, 0.06, 0.025],
  sightInset: 0.12,
};
const before = gunDoc(WRONG);
const res = await fit(before, {
  evaluator: gunEvaluator(cad),
  meshOf,
  state,
  free: PART_NAMES.map((part) => ({ part })),
});

const text: string[] = ["# fit reply", ...res.lines, ""];
for (const [name, doc] of [
  ["before", before],
  ["after", res.doc],
] as const) {
  const r = await rb.rebuild(doc);
  const mesh = meshOf(r);
  const place = Object.fromEntries(views.map((v) => [`pic_${v}`, ORIGIN]));
  const cmp = compare(mesh, { state, place, remember: false });
  text.push(
    `# compare ${name} (world origin at its true pixel)`,
    ...cmp.lines,
    "",
  );
  fs.writeFileSync(
    path.join(out, `${name}.asset.json`),
    JSON.stringify(doc, null, 1),
  );
  const pics = await comparePictures(mesh, cmp, {
    state,
    out: path.join(out, name),
  });
  text.push(`pictures ${name}: ${pics.join(", ")}`, "");
}
fs.writeFileSync(path.join(out, "replies.txt"), text.join("\n"));
console.log(text.join("\n"));
rb.dispose();
