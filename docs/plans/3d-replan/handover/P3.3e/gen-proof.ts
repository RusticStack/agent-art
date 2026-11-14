// Generated proof of P3.3e (P3.3d's proof run again on the repaired panel skin): the blended craft with box pods (flat tops, shoulders, cut fronts with
// intakes, dropped rears), a flank hollow and two character lines built as truth, its four views
// traced back (clean and with pixel noise), rebuilt as one planform body (smooth and as panels)
// with sections and sculpting; the P3.3c statement (no sections, no sculpting) as the before case.
// For each case: the truth's 8 views over the rebuild's 8 views, the numbers per view, the panels.
// Run: node docs/plans/3d-replan/handover/P3.3e/gen-proof.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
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

const out = process.argv[2] ?? "evidence/P3.3e/gen";
fs.mkdirSync(out, { recursive: true });
const { refs, truth } = planformReferences(
  path.join(out, "refs"),
  truthBody({ box: true, sculpt: true }),
);
const noisy = handTracedRefs(refs, 7);
const full = {
  sections: [{ name: "pod", span: "top_pod", ...BOX }],
  sculpt: sculptSpec(),
};
const cases = [
  {
    name: "before-P3.3c-facets",
    refs,
    facets: { size: 0.25 },
    fair: true,
    extra: {},
  },
  { name: "clean-smooth", refs, facets: undefined, fair: true, extra: full },
  {
    name: "clean-facets",
    refs,
    facets: { size: 0.25 },
    fair: true,
    extra: full,
  },
  {
    name: "noisy-smooth",
    refs: noisy,
    facets: undefined,
    fair: false,
    extra: full,
  },
  {
    name: "noisy-facets",
    refs: noisy,
    facets: { size: 0.25 },
    fair: false,
    extra: full,
  },
];
const studio = new Studio();
const look = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as never;
const truthPng = (await studio.sheet(fromRegionMesh(truth, "clay"), look)).png;
fs.writeFileSync(path.join(out, "truth-8views.png"), truthPng);
const label = async (png: Buffer, text: string) => {
  const m = await sharp(png).metadata();
  const bar = Buffer.from(
    `<svg width="${m.width}" height="40" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111"/><text x="10" y="28" fill="#fff" font-size="24" font-family="sans-serif">${text}</text></svg>`,
  );
  return sharp({
    create: {
      width: m.width!,
      height: m.height! + 40,
      channels: 3,
      background: "#111",
    },
  })
    .composite([
      { input: bar, top: 0, left: 0 },
      { input: png, top: 40, left: 0 },
    ])
    .png()
    .toBuffer();
};
const truthLab = await label(
  truthPng,
  `truth: ${truth.triangles.length / 3} triangles`,
);
const summary: string[] = [];
for (const c of cases) {
  const t0 = Date.now();
  const spec = { ...planformSpec(c.facets), ...c.extra, fair: c.fair };
  const b = buildPlanform("body", spec as never, { refs: c.refs });
  const ok = checkMesh(b.mesh);
  const nums = outlineNumbers(
    b.mesh,
    refs,
    ["top_all", "left_all", "front_all", "back_all"].map((o) => ({
      outline: o,
    })),
    { tolerance: 0.05 },
  ).lines;
  const text = [
    `${c.name}: ${b.mesh.triangles.length / 3} triangles, ${ok.ok ? "valid" : ok.message}, ${Date.now() - t0} ms`,
    "numbers against the clean truth outlines:",
    ...nums,
    "reply:",
    ...b.report,
  ];
  fs.writeFileSync(path.join(out, `${c.name}.txt`), text.join("\n") + "\n");
  summary.push(
    text[0],
    ...nums.map((l) => "  " + l),
    ...b.report
      .filter((l) =>
        /^(panels|gap to the smooth skin|section|hollow|character|warning)/.test(
          l,
        ),
      )
      .map((l) => "  " + l),
  );
  const png = (await studio.sheet(fromRegionMesh(b.mesh, "clay"), look)).png;
  const lab = await label(
    png,
    `rebuild ${c.name}: ${b.mesh.triangles.length / 3} triangles`,
  );
  const a = await sharp(truthLab).metadata();
  const r = await sharp(lab).metadata();
  await sharp({
    create: {
      width: Math.max(a.width!, r.width!),
      height: a.height! + r.height!,
      channels: 3,
      background: "#111",
    },
  })
    .composite([
      { input: truthLab, top: 0, left: 0 },
      { input: lab, top: a.height!, left: 0 },
    ])
    .png()
    .toFile(path.join(out, `${c.name}-truth-over-rebuild.png`));
  console.log(text[0]);
}
await studio.close();
fs.writeFileSync(path.join(out, "summary.txt"), summary.join("\n") + "\n");
console.log(summary.join("\n"));
