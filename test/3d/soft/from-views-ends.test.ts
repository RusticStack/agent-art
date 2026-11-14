// Stepped and stated ends on bodies from views: the second generated craft's pod, whose nozzle step
// at the rear is read from its plan and profile (no metres typed), and whose recessed intake front
// comes from the intake outline traced in the front view or from a stated step.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { craftReferences, TRUTH2 } from "./viewcraft.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fvends-"));
const set = craftReferences(tmp(), { origin: true, v2: true });
const P = TRUTH2.pod;

/** [min x, max x, min y, max y] of the vertices at z (within dz). */
function box(pos: Float64Array, z: number, dz = 0.02) {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3)
    if (Math.abs(pos[i + 2] - z) < dz) {
      x0 = Math.min(x0, pos[i]);
      x1 = Math.max(x1, pos[i]);
      y0 = Math.min(y0, pos[i + 1]);
      y1 = Math.max(y1, pos[i + 1]);
    }
  return [x0, x1, y0, y1];
}

test("pod: the nozzle step from plan and profile, the intake recess from its front outline", () => {
  const b = buildFromViews(
    "pod",
    {
      plan: "top_pod",
      profile: "left_pod",
      centre: "own",
      section: { family: "hex" },
      ends: { front: { outline: "front_intake", depth: -0.3 } },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const ends = b.report.find((l) => l.startsWith("ends:")) ?? "";
  assert.match(ends, /steps in the outlines kept as corners at z -3\.\d+/);
  assert.match(
    ends,
    /front end: 1 step\(s\): to front_intake, recessed 0\.3 m/,
  );
  // the nozzle: narrower than the shell, standing off it
  const noz = box(b.mesh.positions, -3.9, 0.12);
  const shell = box(b.mesh.positions, -3.3, 0.15);
  assert.ok(
    noz[1] - noz[0] < shell[1] - shell[0] - 0.15,
    `nozzle ${noz} shell ${shell}`,
  );
  // the intake: the inner wall's bottom 0.3 m back from the front, the intake's own width
  let zmax = -Infinity;
  const pos = b.mesh.positions;
  for (let i = 2; i < pos.length; i += 3) zmax = Math.max(zmax, pos[i]);
  // the cap at the intake's bottom (region pod:nose)
  const ri = b.mesh.regions.findIndex((r) => r.name === "pod:nose");
  let x0 = Infinity;
  let x1 = -Infinity;
  let zc = 0;
  for (let t = 0; t < b.mesh.region.length; t++)
    if (b.mesh.region[t] === ri)
      for (let k = 0; k < 3; k++) {
        const v = b.mesh.triangles[t * 3 + k];
        x0 = Math.min(x0, pos[v * 3]);
        x1 = Math.max(x1, pos[v * 3]);
        zc = pos[v * 3 + 2];
      }
  assert.ok(Math.abs(zc - (zmax - 0.3)) < 1e-6, `intake bottom at ${zc}`);
  const half = (x1 - x0) / 2;
  const want = P.half * 0.6 - P.intake.inset;
  assert.ok(Math.abs(half - want) < 0.06, `intake half ${half} vs ${want}`);
});

test("a stated step: inset and depth in metres; several steps", () => {
  const b = buildFromViews(
    "pod",
    {
      plan: "top_pod",
      profile: "left_pod",
      centre: "own",
      ends: {
        front: {
          step: [
            { inset: 0.04, depth: 0.1 },
            { inset: 0.05, depth: -0.25 },
          ],
        },
        rear: "flat",
      },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(
    b.report.some((l) =>
      /front end: 2 step\(s\): inset 0.04 m, out 0.1 m; inset 0.05 m, recessed 0.25 m/.test(
        l,
      ),
    ),
  );
});

test("a skin through lifted lines takes its default mesh spacing from its own size", () => {
  // a 2 m part 9 m behind the origin: top, side and bottom lines
  const line = (y: number, x: number): [number, number, number][] => [
    [x, y, -10.5],
    [x, y, -9.5],
    [x, y, -8.5],
  ];
  const spec = {
    through: ["top", "side", "bottom"],
    lines: { top: line(0.9, 0), side: line(0.5, 0.45), bottom: line(0.1, 0) },
    sections: [],
  } as unknown as SkinSpec;
  const b = buildSkin("engine", spec);
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const n = b.mesh.triangles.length / 3;
  assert.ok(n < 2500, `${n} triangles for a 2 m part`);
});
