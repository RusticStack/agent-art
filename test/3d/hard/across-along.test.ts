// An across shape that changes along the body: rows that follow the local top of a stepped and
// sloped outline (the bevel kept at each step), and keyed stations each with its own shape,
// stepped or blended. The body stays one body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();
function build(params: object) {
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d, [
    {
      id: "housing",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: params as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
/** Half the widest x of the mesh vertices at height y (within 0.1 mm), over z in [z0, z1]. */
function halfWidthAt(p: Part, y: number, z0 = -1, z1 = 1): number {
  const m = partMesh(cad, p);
  let w = 0;
  for (let i = 0; i < m.positions.length; i += 3) {
    const [x, yy, z] = [
      m.positions[i]!,
      m.positions[i + 1]!,
      m.positions[i + 2]!,
    ];
    if (Math.abs(yy - y) < 1e-4 && z >= z0 && z <= z1)
      w = Math.max(w, Math.abs(x));
  }
  return w;
}
// left plane: u = -z. Top 0.1 m for u < 0, a step down to 0.07 at u = 0, then a slope from
// u = 0.1 down to 0.05 at the front end u = 0.2
const stepped = {
  start: [-0.2, 0],
  segments: [
    { to: [0.2, 0] },
    { to: [0.2, 0.05] },
    { to: [0.1, 0.07] },
    { to: [0, 0.07] },
    { to: [0, 0.1] },
    { to: [-0.2, 0.1] },
  ],
  close: true,
};
const bevel = [
  [0.084, "bottom"],
  [0.084, -0.012],
  [0.06, "top"],
];

test("a stepped housing keeps its top bevel at each step, as one body", async () => {
  const r = await build({
    outline: stepped,
    width: 0.084,
    across: { shape: bevel, follow: "top" },
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("housing") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  // the high part (z > 0): 60 mm at its top, 84 mm 12 mm under it
  assert.ok(
    Math.abs(halfWidthAt(p, 0.1, 0.001, 0.2) - 0.03) < 2e-4,
    `${halfWidthAt(p, 0.1, 0.001, 0.2)}`,
  );
  assert.ok(
    Math.abs(halfWidthAt(p, 0.088, 0.001, 0.2) - 0.042) < 2e-4,
    `${halfWidthAt(p, 0.088, 0.001, 0.2)} ${halfWidthAt(p, 0.088)}`,
  );
  // the low part after the step (z in -0.1..0): the same bevel under its own top
  assert.ok(
    Math.abs(halfWidthAt(p, 0.07, -0.1, -0.001) - 0.03) < 2e-4,
    `${halfWidthAt(p, 0.07, -0.1, -0.001)}`,
  );
  assert.ok(Math.abs(halfWidthAt(p, 0.058, -0.1, -0.001) - 0.042) < 2e-4);
  // and at the sloped front end: 60 mm at its top (0.05)
  assert.ok(Math.abs(halfWidthAt(p, 0.05, -0.201, -0.199) - 0.03) < 2e-4);
  assert.ok(
    p.names().some((n) => n.replace(/#\d+$/, "") === "housing:side_left"),
  );
  assert.match(
    refLines(p).join(" "),
    /across shape along the body: \d+ piece\(s\) following the local top/,
  );
});

test("keyed stations: a stepped change of shape and a linear blend along the body", async () => {
  const box = {
    start: [-0.2, 0],
    segments: [{ to: [0.2, 0] }, { to: [0.2, 0.1] }, { to: [-0.2, 0.1] }],
    close: true,
  };
  const r = await build({
    outline: box,
    width: 0.084,
    across: {
      stations: [
        { at: -0.2, shape: bevel },
        {
          at: 0,
          shape: [
            [0.06, "bottom"],
            [0.06, "top"],
          ],
        },
      ],
    },
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("housing") as Part;
  assert.ok(p.measure().solids === 1);
  assert.ok(Math.abs(halfWidthAt(p, 0, 0.001, 0.2) - 0.042) < 2e-4);
  assert.ok(Math.abs(halfWidthAt(p, 0, -0.2, -0.001) - 0.03) < 2e-4);
  const lin = await build({
    outline: box,
    width: 0.084,
    across: {
      blend: "linear",
      stations: [
        { at: -0.2, shape: bevel },
        {
          at: 0.2,
          shape: [
            [0.05, "bottom"],
            [0.05, -0.012],
            [0.03, "top"],
          ],
        },
      ],
    },
  });
  assert.ok(lin.ok, lin.error?.message ?? "");
  const q = lin.results.get("housing") as Part;
  // u = -0.2 is z = +0.2 (84 wide), u = 0.2 is z = -0.2 (50 wide)
  assert.ok(Math.abs(halfWidthAt(q, 0, 0.199, 0.201) - 0.042) < 2e-4);
  assert.ok(Math.abs(halfWidthAt(q, 0, -0.201, -0.199) - 0.025) < 2e-4);
  assert.match(
    refLines(q).join(" "),
    /2 station\(s\) blended at -0\.2, 0\.2 m/,
  );
});

test("a boss that lands on the bevel edge is moved onto its face with fit, in the same build", async () => {
  const box = {
    start: [-0.2, 0],
    segments: [{ to: [0.2, 0] }, { to: [0.2, 0.1] }, { to: [-0.2, 0.1] }],
    close: true,
  };
  const steps = (fit: boolean) => [
    {
      id: "housing",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: {
        outline: box,
        width: 0.084,
        across: { shape: bevel },
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "nut",
      kind: "boss",
      solid: "w",
      stage: "features",
      params: {
        face: "housing:side_left",
        outline: { circle: 0.01 },
        height: 0.002,
        at: [{ rel: "offset_from", point: [0.042, 0.085, 0], by: [0, 0] }],
        ...(fit ? { fit: true } : {}),
      } as unknown as JsonObject,
      inputs: ["housing"],
      names: [],
    },
  ];
  const run = (fit: boolean) =>
    new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
      addOps(
        createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc,
        steps(fit) as never,
      ).doc,
    );
  const no = await run(false);
  assert.ok(!no.ok);
  const yes = await run(true);
  assert.ok(yes.ok, yes.error?.message ?? "");
  assert.match(
    featureReply(yes.results.get("nut") as Part) ?? "",
    /moved 2\.\d+ mm toward -Y \(down\) onto its face \(fit\)/,
  );
});
