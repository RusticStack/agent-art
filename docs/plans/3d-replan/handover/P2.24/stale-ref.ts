// P2.24: the smallest document that shows the stale traced outline. A profile by a traced outline
// (`outline: { ref }`) is built with the disk cache; the outline's points change (same name); the
// second build reuses the first part: 0 ran, the old volume. The statement's key hashes its params
// (the name), not the outline it names.
//   node docs/plans/3d-replan/handover/P2.24/stale-ref.ts <scratch dir>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../../../src/core3d/hard/build.ts";
import {
  addOutline,
  segsFromPx,
} from "../../../../../src/core3d/ref/refset.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const dir = process.argv[2] ?? "stale-ref";
fs.rmSync(path.join(dir, "disk"), { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const cad = await loadCad();
// a picture at 1 mm per px, and a square traced outline "plate", 40 then 60 px wide
const tracing = (w: number) => {
  let d: any = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  d = {
    ...d,
    references: {
      pictures: [
        {
          name: "pic",
          file: "pic.png",
          view: "left",
          mirrored: false,
          kind: "drawn",
          size_px: [200, 200],
          scale: {
            from: [0, 0],
            to: [100, 0],
            metres: 0.1,
            metres_per_px: 0.001,
          },
        },
      ],
      outlines: [],
    },
  };
  const px = [
    [50, 50, 50 + w, 50],
    [50 + w, 50, 50 + w, 90],
    [50 + w, 90, 50, 90],
    [50, 90, 50, 50],
  ];
  return addOutline(d, {
    name: "plate",
    picture: "pic",
    closed: true,
    made_by: "agent",
    simplify_px: 1,
    segments: segsFromPx(px),
  }).result.doc;
};
const doc = addOps(
  createDoc({ name: "s", solids: [{ name: "w", kind: "exact" }] }).doc,
  [
    {
      id: "plate",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: { outline: { ref: "plate" }, width: 0.01, across: "flat" },
      inputs: [],
      names: [],
    },
  ],
).doc;
for (const w of [40, 60]) {
  const b = new HardBuilder(cad, {
    refs: tracing(w),
    origin_px: [100, 100],
    disk: path.join(dir, "disk"),
  });
  const r = await b.build(doc);
  const p = r.results.get("plate");
  const v = p instanceof Part ? p.measure().volume : NaN;
  console.log(
    `outline ${w} x 40 px (${w * 0.4} cm3 expected): ${r.ran.length} ran; volume ${(v * 1e6).toFixed(2)} cm3`,
  );
}
