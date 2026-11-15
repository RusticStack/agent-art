// Through means through. A framed opening with depth "through" (mirrored or one-sided), on a
// plate, on a tapered body and inside a raised ring, is open: a ray through its centre meets
// nothing of the part and the surface's genus rises by one. The fault this reproduces: a
// mirrored frame's through cut stopped 1 mm past the far face, short of the far frame's rim
// (1.2 mm proud), so a 0.1 to 0.2 mm skin closed the opening and the build said "built".
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { throughLeft } from "../../../src/core3d/hard/features.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { docOf, genus, rayHits } from "./through-helpers.ts";
import type { S, Vec3 } from "./through-helpers.ts";

const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};
const cad = await loadCad();

const rect = {
  start: [-0.1, 0],
  segments: [{ to: [0.1, 0] }, { to: [0.1, 0.08] }, { to: [-0.1, 0.08] }],
  close: true,
};
const plate: S = {
  id: "p",
  kind: "profile",
  params: { outline: rect, width: 0.036 },
};
// sides lean in: 40 mm across at the bottom, 28 mm at the top
const tapered: S = {
  id: "p",
  kind: "profile",
  params: {
    outline: rect,
    width: 0.04,
    across: {
      stations: [-0.1, 0.1].map((at) => ({
        at,
        shape: [
          [0.04, "bottom"],
          [0.028, "top"],
        ],
      })),
    },
  },
};
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const RIM = { width: 0.003, height: 0.0012, depth: 0.0008 };
const ringLoop = (r: number, y = 0.04, z = 0) => ({
  start: [-r + -z, y],
  segments: [
    { to: [r - z, y], through: [-z, y + r] },
    { to: [-r - z, y], through: [-z, y - r] },
  ],
  close: true,
});

async function build(steps: S[]) {
  const b = new HardBuilder(cad, {});
  const r = await b.build(docOf(steps));
  const last = steps[steps.length - 1]!.id;
  const before = r.results?.get(steps[0]!.id);
  return { b, r, lines: buildReply(r), last, before };
}

/** Hits of a ray along X through (y, z), inside the part's span plus 5 mm. */
const across = (p: Part, y: number, z: number) => {
  const m = p.measure();
  const o: Vec3 = [m.bounds.max[0] + 0.005, y, z];
  return rayHits(cad, p, o, [-1, 0, 0], 0, m.bounds.size[0] + 0.01);
};

const CASES: { label: string; steps: S[]; y: number; z: number }[] = [
  {
    label: "mirrored frame on a plate",
    y: 0.04,
    z: 0,
    steps: [
      plate,
      {
        id: "h",
        kind: "framed",
        params: {
          face: "left",
          outline: { circle: 0.012 },
          rim: RIM,
          depth: "through",
          at: at(0.018, 0.04, 0),
        },
      },
    ],
  },
  {
    label: "one-sided frame on a plate",
    y: 0.04,
    z: 0,
    steps: [
      plate,
      {
        id: "h",
        kind: "framed",
        params: {
          face: "left",
          symmetry: "none",
          outline: { circle: 0.012 },
          rim: RIM,
          depth: "through",
          at: at(0.018, 0.04, 0),
        },
      },
    ],
  },
  {
    label: "mirrored frame on a tapered body",
    y: 0.03,
    z: 0.02,
    steps: [
      tapered,
      {
        id: "h",
        kind: "framed",
        params: {
          face: "left",
          outline: { circle: 0.012 },
          rim: RIM,
          depth: "through",
          at: at(0.0175, 0.03, 0.02),
        },
      },
    ],
  },
  {
    label: "mirrored frame inside a raised ring",
    y: 0.04,
    z: 0,
    steps: [
      plate,
      {
        id: "band",
        kind: "boss",
        params: {
          face: "left",
          outline: { loop: ringLoop(0.016) },
          holes: [{ loop: ringLoop(0.012) }],
          height: 0.002,
          at: at(0.018, 0.04, 0),
        },
      },
      {
        id: "h",
        kind: "framed",
        params: {
          face: "left",
          outline: { circle: 0.012 },
          rim: RIM,
          depth: "through",
          at: at(0.018, 0.04, 0),
        },
      },
    ],
  },
];

for (const c of CASES)
  test(`through means through: ${c.label}`, async () => {
    const { b, r, lines, last } = await build(c.steps);
    show(c.label, lines);
    assert.equal(
      r.refusals.filter((x) => x.class === "refused").length,
      0,
      lines.join("\n"),
    );
    const p = r.results!.get(last) as Part;
    const p0 = r.results!.get(c.steps[c.steps.length - 2]!.id) as Part;
    assert.ok(p.measure().closed, "closed");
    const hits = across(p, c.y, c.z);
    assert.deepEqual(
      hits,
      [],
      `a ray through the opening's centre meets the part at ${hits.map((t) => t.toFixed(5)).join(", ")} m`,
    );
    assert.equal(genus(cad, p), genus(cad, p0) + 1, "genus rises by one");
    b.dispose();
  });

test("the open check: a skin left across a cut is found, its face and thickness named", async () => {
  // two blind pockets, mirrored, 17.9 mm deep into a 36 mm plate: 0.2 mm left between them
  const { b, r } = await build([
    plate,
    {
      id: "k",
      kind: "pocket",
      params: {
        face: "left",
        outline: { circle: 0.012 },
        depth: 0.0179,
        at: at(0.018, 0.04, 0),
      },
    },
  ]);
  const p = r.results!.get("k") as Part;
  const left = throughLeft(partMesh(cad, p), [0.03, 0.04, 0], [-1, 0, 0], 0.06);
  assert.ok(left, "the skin is met");
  assert.match(left!.face, /^k:floor/);
  assert.ok(Math.abs(left!.thick - 0.0002) < 2e-5, `thickness ${left!.thick}`);
  assert.ok(Math.abs(left!.at[0] - 0.0001) < 2e-5, `at ${left!.at}`);
  // the plate without the pockets: open nowhere, the ray meets its side
  assert.equal(
    throughLeft(partMesh(cad, p), [0.03, 0.07, 0], [-1, 0, 0], 0.005),
    null,
  );
  b.dispose();
});
