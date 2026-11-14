// P3.3f copy of the P3.3e close-up script with a strips switch (true: strips, false: the P3.3e layout).
// P3.3e diagnostic (not product code): close views of the generated box-pod craft's panel build
// (sections and sculpting) at the nose, the tail, the notch corner and the pod from below, beside
// the truth. Run: node docs/plans/3d-replan/handover/P3.3f/close.ts <out> [clean|noisy] [size] [strips true|false]
import fs from "node:fs";
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { handTracedRefs } from "../../../../../test/3d/ref/noisytrace.ts";

const out = process.argv[2] ?? "evidence/P3.3e/close";
const noisy = process.argv[3] === "noisy";
const size = Number(process.argv[4] ?? 0.25);
const strips = process.argv[5] !== "false";
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs: clean } = planformReferences(path.join(out, "refs"), truth);
const refs = noisy ? handTracedRefs(clean, 7) : clean;
const spec = {
  ...planformSpec({ size, strips }),
  sections: [{ name: "pod", span: "top_pod", ...BOX }],
  sculpt: sculptSpec(),
  fair: !noisy,
};
const b = buildPlanform("body", spec as never, { refs });
for (const l of b.report.filter((l) => /^(planform|gap to|strips|panels)/.test(l)))
  console.log(l);
const cams = [
  {
    name: "nose",
    camera: { target: [0, 0.2, 4.2], az: 40, el: 25, distance: 6, fov: 30 },
  },
  {
    name: "tail",
    camera: { target: [0, 0.2, -3.8], az: 150, el: 25, distance: 5, fov: 30 },
  },
  {
    name: "notch",
    camera: { target: [2.3, 0, -0.4], az: 20, el: 35, distance: 4, fov: 30 },
  },
  {
    name: "pod_below",
    camera: { target: [3, -0.4, -0.8], az: 60, el: -35, distance: 7, fov: 35 },
  },
];
const studio = new Studio();
const look = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
  views: cams,
} as never;
for (const [name, m] of [
  ["truth", truth],
  [`${noisy ? "noisy" : "clean"}-${strips ? "strips" : "p33e"}`, b.mesh],
] as const)
  fs.writeFileSync(
    path.join(out, `${name}-close.png`),
    (await studio.sheet(fromRegionMesh(m, "clay"), look)).png,
  );
await studio.close();
