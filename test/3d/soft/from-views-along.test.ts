// Bodies from views stationed along x or y: a thick swept wing of the second generated craft from
// its plan (top view) and its thickness profile (front view); chord, sweep, thickness, dihedral and
// the stepped trailing edge come from the outlines; stated thickness, family and dihedral without
// a profile; a fin along y.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { spanHalf } from "../../../src/core3d/soft/fvspan.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import { craftReferences, TRUTH2 } from "./viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fvalong-"));
const set = craftReferences(tmp(), { origin: true, v2: true });

/** Chord [te, le] and thickness [y0, y1] of a mesh at span x (vertices within dx). */
function at(pos: Float64Array, x: number, dx = 0.03) {
  let z0 = Infinity,
    z1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3)
    if (Math.abs(pos[i] - x) < dx) {
      z0 = Math.min(z0, pos[i + 2]);
      z1 = Math.max(z1, pos[i + 2]);
      y0 = Math.min(y0, pos[i + 1]);
      y1 = Math.max(y1, pos[i + 1]);
    }
  return { z0, z1, y0, y1 };
}

test("wing along x from plan and thickness profile: chord, sweep, thickness, dihedral, stepped edge", () => {
  const b = buildFromViews(
    "wing",
    {
      along: "x",
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const W = TRUTH2.wing;
  const s = (
    b as unknown as {
      span: {
        stations: {
          s: number;
          le: number;
          te: number;
          mid: number;
          thick: number;
        }[];
        steps: number[];
        checks: { median_m: number; within: number; outline: string }[];
        dihedral: number;
        sweep: number;
      };
    }
  ).span;
  // the step is found and kept as corners
  assert.equal(s.steps.length, 1, `steps ${s.steps}`);
  assert.ok(Math.abs(s.steps[0] - W.step.x) < 0.03, `step at ${s.steps[0]}`);
  // chord and thickness near the root and the tip
  const r = at(b.mesh.positions, 1.0);
  const f = (1.0 - W.root.x) / (W.tip.x - W.root.x);
  const le = W.root.le + f * (W.tip.le - W.root.le);
  assert.ok(Math.abs(r.z1 - le) < 0.05, `le ${r.z1} vs ${le}`);
  assert.ok(Math.abs(r.z0 - W.root.te) < 0.05, `te ${r.z0}`);
  const th = W.root.thick + f * (W.tip.thick - W.root.thick);
  assert.ok(Math.abs(r.y1 - r.y0 - th) < 0.04, `thick ${r.y1 - r.y0} vs ${th}`);
  const t = at(b.mesh.positions, 2.99);
  assert.ok(Math.abs(t.z0 - W.tip.te) < 0.05, `outboard te ${t.z0}`);
  // dihedral: the middle line falls 0.15 m over 2.1 m (-4.1 degrees)
  assert.ok(Math.abs(s.dihedral - -4.1) < 1.2, `dihedral ${s.dihedral}`);
  assert.ok(Math.abs(s.sweep - 33.7) < 3, `sweep ${s.sweep}`);
  for (const g of s.checks) {
    assert.ok(g.median_m <= 0.03, `${g.outline} median ${g.median_m}`);
    assert.ok(g.within >= 0.9, `${g.outline} within ${g.within}`);
  }
  assert.match(b.report[0], /along x: \d+ stations .* closed and valid/);
  assert.ok(b.report.some((l) => /steps in the plan kept as corners/.test(l)));
  assert.ok(b.report.some((l) => /dihedral -?\d/.test(l)));
});

test("wing along x with stated thickness, family, edge thickness and dihedral", () => {
  const b = buildFromViews(
    "wing",
    {
      along: "x",
      plan: "top_wing",
      thickness: { root: 0.08, tip: 0.08 },
      section: { family: "slab", le: 0.3, te: 0.2 },
      height: -0.1,
      dihedral: 10,
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const r = at(b.mesh.positions, 2.99);
  // the middle at the tip: -0.1 + tan(10 deg) * 2.1 = 0.27
  assert.ok(
    Math.abs((r.y0 + r.y1) / 2 - 0.27) < 0.05,
    `mid ${(r.y0 + r.y1) / 2}`,
  );
  assert.ok(b.report.some((l) => /dihedral 10 deg \(stated\)/.test(l)));
  // blunt edges: the slab's leading edge face
  const h = spanHalf({ family: "slab", le: 0.3, te: 0.2 });
  assert.equal(h[1].t, 0);
  assert.equal(h[1].h, 0.3);
});

test("fin along y from the side view; unknown family and axis refused", () => {
  const fin = buildFromViews(
    "fin",
    {
      along: "y",
      plan: "left_pod",
      thickness: 0.2,
    },
    { refs: set.refs },
  );
  assert.ok(fin.mesh.check?.ok, fin.mesh.check?.message ?? "");
  assert.match(fin.report[0], /along y/);
  assert.throws(
    () =>
      buildFromViews(
        "w",
        { along: "x", plan: "top_wing", section: { family: "box" } } as never,
        { refs: set.refs },
      ),
    (e: unknown) =>
      isKernelError(e) && /wing, wedge, lens, slab/.test(String(e)),
  );
  assert.throws(
    () =>
      buildFromViews("w", { along: "q", plan: "top_wing" } as never, {
        refs: set.refs,
      }),
    (e: unknown) => isKernelError(e) && /not one of z, x, y/.test(String(e)),
  );
});

test("plate dihedral: the plate turns about its root corner", () => {
  const flat = [
    [0.5, 0.2, -3],
    [1.5, 0.2, -2.8],
    [1.5, 0.2, -2.3],
    [0.5, 0.2, -1.6],
  ] as [number, number, number][];
  const b = buildPlate("fin", {
    outline: flat,
    thickness: 0.06,
    dihedral: -22,
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  let xMax = -Infinity;
  let yMin = Infinity;
  const P = b.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    xMax = Math.max(xMax, P[i]);
    yMin = Math.min(yMin, P[i + 1]);
  }
  // tip at x 0.5 + cos(22) and y 0.2 - sin(22) (less half the thickness)
  assert.ok(
    Math.abs(xMax - (0.5 + Math.cos((22 * Math.PI) / 180))) < 0.04,
    `x ${xMax}`,
  );
  assert.ok(
    Math.abs(yMin - (0.2 - Math.sin((22 * Math.PI) / 180))) < 0.05,
    `y ${yMin}`,
  );
});
