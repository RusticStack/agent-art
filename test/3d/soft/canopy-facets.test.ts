// A faceted canopy: flat panels, its foot on an edge row the body's panels share (the foot follows
// the panels, no needles where it meets them), its height above the body or above a datum, its back
// sloping into a block behind it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import {
  buildCanopy,
  canopyFoot,
  topOf,
} from "../../../src/core3d/soft/canopy.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import type { V2 } from "../../../src/core3d/soft/planform-field.ts";
import { planformReferences, planformSpec } from "./planformcraft.ts";
// (the canopy of planform-canopy.test.ts, narrower: its foot clear of the root crease's start at
// [0.3, 3.5], see the note on lines ending beside the foot)
const CANOPY = {
  on: "body",
  outline: [
    [-0.22, 4.2],
    [0.22, 4.2],
    [0.24, 2.2],
    [-0.24, 2.2],
  ] as V2[],
  height: 0.22,
};

const set = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "canopy-facets-")),
);
// (its walls stand at about 80 degrees: a block, allowed here by asking; see the teardrop below)
const FACETED = { ...CANOPY, facets: { across: 3 }, walls: 85 };

const bodyWithFoot = () => {
  const { zs, ws } = canopyFoot(CANOPY.outline);
  const spec = planformSpec({ size: 0.25 });
  return buildPlanform(
    "body",
    {
      ...spec,
      facets: {
        ...spec.facets,
        lines: [
          { name: "canopy foot", pts: zs.map((z, j) => [ws[j], z] as V2) },
        ],
      },
    } as never,
    { refs: set.refs },
  );
};

test("a faceted canopy: flat panels, its foot on the body's panels along a shared edge row", () => {
  const body = bodyWithFoot();
  assert.ok(body.mesh.check?.ok, body.report[0]);
  const base = (x: number, z: number) => topOf(body.mesh, x, z);
  // the foot as the body built it (a crease ending beside it bends it a little)
  const foot = body.planform.plan.layout!.find(
    (l) => l.name === "canopy foot",
  )!.pts;
  const c = buildCanopy("canopy", { ...FACETED, foot }, base);
  assert.match(
    c.report[0],
    /its foot runs along the edge row body built for it/,
  );
  assert.ok(c.mesh.check?.ok, c.report[0]);
  assert.match(
    c.report[0],
    /faceted, \d+ stations across its length by 6 rows/,
  );
  const least = Number(/least angle ([\d.]+) deg/.exec(c.report[0])![1]);
  assert.ok(least >= 10, c.report[0]);
  // the foot's chords lie in the body's skin: the body's panels have an edge row there
  const zs = foot.map((p) => p[1]);
  const ws = foot.map((p) => p[0]);
  let worst = 0;
  for (let j = 0; j + 1 < zs.length; j++) {
    const a: V2 = [ws[j], zs[j]];
    const b: V2 = [ws[j + 1], zs[j + 1]];
    for (const t of [0.25, 0.5, 0.75]) {
      const x = a[0] + t * (b[0] - a[0]);
      const z = a[1] + t * (b[1] - a[1]);
      const want =
        base(a[0], a[1])! + t * (base(b[0], b[1])! - base(a[0], a[1])!);
      worst = Math.max(worst, Math.abs(base(x, z)! - want));
    }
  }
  assert.ok(worst < 1e-4, `the foot leaves the body's panels by ${worst} m`);
  assert.match(
    c.report[1],
    /height 0\.22 m above body's top under its centre line/,
  );
});

test("a faceted canopy above a datum, its back sloping into a block", () => {
  const body = bodyWithFoot();
  const base = (x: number, z: number) => topOf(body.mesh, x, z);
  const datum = base(0, 3.2)! + 0.05;
  const c = buildCanopy(
    "canopy",
    { ...FACETED, datum, back: { from: 3.0, z: 2.2, y: datum + 0.05 } },
    base,
  );
  assert.ok(c.mesh.check?.ok, c.report[0]);
  assert.match(c.report[1], /above the datum y/);
  assert.match(
    c.report[1],
    /its back slopes from z 3 down to y [\d.]+ at z 2\.2/,
  );
  // the crown: datum + height in front of the slope, the stated y at the back
  const P = c.mesh.positions;
  let crownMid = -Infinity;
  let crownBack = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    if (Math.abs(P[i]) > 1e-9) continue;
    if (Math.abs(P[i + 2] - 3.6) < 0.2) crownMid = Math.max(crownMid, P[i + 1]);
    if (Math.abs(P[i + 2] - 2.2) < 1e-6)
      crownBack = Math.max(crownBack, P[i + 1]);
  }
  assert.ok(Math.abs(crownMid - (datum + 0.22)) < 0.01, `crown ${crownMid}`);
  assert.ok(Math.abs(crownBack - (datum + 0.05)) < 1e-6, `back ${crownBack}`);
});

test("a craft: the strip-panel body and its faceted canopy share the foot row and join", async () => {
  const k = await MeshKernel.load();
  const r = buildCraft(
    "craft",
    {
      bodies: [
        { name: "body", kind: "planform", spec: planformSpec({ size: 0.25 }) },
        { name: "canopy", kind: "canopy", spec: FACETED },
      ],
      join: true,
    } as never,
    { refs: set.refs, kernel: k },
  );
  for (const b of r.craft.bodies) assert.ok(b.ok, `${b.name}: ${b.message}`);
  assert.ok(r.mesh.check?.ok, r.report.slice(0, 4).join(" / "));
  assert.match(r.report.join("\n"), /canopy canopy: faceted/);
});

test("a pointed teardrop canopy with a stated crown: low walls, its foot in the body's panels", () => {
  // the half outline pointed to the front, widest behind its middle, mirrored across x 0
  const half: V2[] = [
    [0, 4.3],
    [0.12, 3.9],
    [0.22, 3.4],
    [0.23, 2.9],
    [0.22, 2.2],
    [0, 2.2],
  ];
  const outline = [
    ...half,
    ...half
      .slice(1, -1)
      .reverse()
      .map(([x, z]) => [-x, z] as V2),
  ];
  const { zs, ws } = canopyFoot(outline);
  const spec = planformSpec({ size: 0.25 });
  const body = buildPlanform(
    "body",
    {
      ...spec,
      facets: {
        ...spec.facets,
        lines: [
          { name: "canopy foot", pts: zs.map((z, j) => [ws[j], z] as V2) },
        ],
      },
    } as never,
    { refs: set.refs },
  );
  assert.ok(body.mesh.check?.ok, body.report[0]);
  const base = (x: number, z: number) => topOf(body.mesh, x, z);
  const foot = body.planform.plan.layout!.find(
    (l) => l.name === "canopy foot",
  )!.pts;
  const TEAR = {
    on: "body",
    outline,
    height: 0.25,
    crown: { peak: 2.9, front: 15, back: 20 },
    n: 0.9,
    facets: { across: 3 },
  };
  const c = buildCanopy("canopy", { ...TEAR, foot }, base);
  assert.ok(c.mesh.check?.ok, c.report[0]);
  const steep = Number(/steepest panel ([\d.]+) deg/.exec(c.report[1])![1]);
  assert.ok(steep <= 70, c.report[1]);
  assert.match(c.report[1], /its crown peaks at z 2\.9 \(0\.25 m\)/);
  // the crown: 0.25 m over the body at the peak, low toward the pointed front
  const P = c.mesh.positions;
  let atPeak = -Infinity;
  let front = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    if (Math.abs(P[i]) > 1e-9) continue;
    if (Math.abs(P[i + 2] - 2.9) < 0.16) atPeak = Math.max(atPeak, P[i + 1]);
    if (P[i + 2] > 4.05) front = Math.max(front, P[i + 1] - base(0, P[i + 2])!);
  }
  assert.ok(atPeak - base(0, 2.9)! > 0.2, `peak ${atPeak}`);
  assert.ok(front < 0.12, `front ${front}`);
  // the foot's chords lie in the body's panels
  let worst = 0;
  for (let j = 0; j + 1 < foot.length; j++) {
    const a = foot[j];
    const b = foot[j + 1];
    for (const t of [0.25, 0.5, 0.75]) {
      const want =
        base(a[0], a[1])! + t * (base(b[0], b[1])! - base(a[0], a[1])!);
      worst = Math.max(
        worst,
        Math.abs(
          base(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))! - want,
        ),
      );
    }
  }
  assert.ok(worst < 1e-4, `the foot leaves the body's panels by ${worst} m`);
  // a block is refused with the reason and the call that works
  assert.throws(
    () =>
      buildCanopy(
        "canopy",
        { ...TEAR, crown: undefined, height: 0.4, n: 6, foot },
        base,
      ),
    /stand as a block .* allow it: "walls": \d+/,
  );
});
