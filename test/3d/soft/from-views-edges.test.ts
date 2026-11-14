// Creases at the plan's edge and the edge's height: a crease whose top line is the plan outline is
// the section's outer point (no second point beside it, so no wall), its height from a side line;
// `edge` holds the outer point at a side line's height at every station (absolute, not scaled with
// the profile); two creases that swap places are refused with the stations and a z range that works.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "edges-")), {
  origin: true,
});
const base = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "lens" as const },
};

/** Heights of the vertices on the outer edge (x within 1.5 % of the widest) near station z. */
function edgeHeights(P: Float64Array, z: number): number[] {
  let xmax = 0;
  for (let i = 0; i < P.length; i += 3)
    if (Math.abs(P[i + 2] - z) < 0.3) xmax = Math.max(xmax, P[i]);
  const ys: number[] = [];
  for (let i = 0; i < P.length; i += 3)
    if (Math.abs(P[i + 2] - z) < 0.3 && P[i] >= 0.985 * xmax) ys.push(P[i + 1]);
  return ys;
}

test("a crease on the plan's edge is the outer point: one point at the edge, at the side line's height, to the last corner", () => {
  const b = buildFromViews(
    "hull",
    {
      ...base,
      creases: [
        {
          name: "edge",
          top: "top_hull",
          side: { offset_from: "left_hull", by: -0.4 },
        },
      ],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  assert.match(
    b.report.join("\n"),
    /crease edge: on the plan's edge at 33 station\(s\) \(it is the section's outer point there, no wall\)/,
  );
  // at z 1 the outer edge is one line: every vertex there lies at one height (no wall)
  const ys = edgeHeights(b.mesh.positions, 1);
  assert.ok(ys.length >= 1);
  assert.ok(
    Math.max(...ys) - Math.min(...ys) < 0.06,
    `edge heights ${Math.min(...ys)} to ${Math.max(...ys)}`,
  );
});

test("edge: the outer point holds a side line's height at every station, not scaled with the profile", () => {
  const b = buildFromViews(
    "hull",
    { ...base, edge: { offset_from: "left_hull", by: -0.5 } },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  const line = b.report.find((l) => l.startsWith("edge: the outer point"));
  assert.match(line ?? "", /absolute, not scaled with the profile/);
  // true hull top at z 1 is 1.05 (the spine): the edge sits 0.5 m under the profile's top there
  const ys = edgeHeights(b.mesh.positions, 1);
  const top = b.views!.stations.reduce((p, q) =>
    Math.abs(q.z - 1) < Math.abs(p.z - 1) ? q : p,
  ).top;
  for (const y of ys) assert.ok(Math.abs(y - (top - 0.5)) < 0.05, `${y}`);
});

test("two creases that swap places are refused with where and a z range; that range builds", () => {
  // two lines in the top view that cross (picture pixels: 100 px per metre, origin at 800, 750)
  const A = {
    picture: "pic_top",
    px: [
      [820, 450],
      [850, 1050],
    ] as [number, number][],
  };
  const B = {
    picture: "pic_top",
    px: [
      [850, 450],
      [820, 1050],
    ] as [number, number][],
  };
  let msg = "";
  assert.throws(
    () =>
      buildFromViews(
        "hull",
        {
          ...base,
          creases: [
            { name: "a", top: A },
            { name: "b", top: B },
          ],
        },
        { refs: set.refs },
      ),
    (e: unknown) => {
      msg = String(e);
      return isKernelError(e) && /creases a and b cross between z/.test(msg);
    },
  );
  const m = /"z": \[(-?[\d.]+), (-?[\d.]+)\]/.exec(msg);
  assert.ok(m, msg);
  const name = /keep (\w+) on one side/.exec(msg)![1];
  const b = buildFromViews(
    "hull",
    {
      ...base,
      creases: [
        {
          name: "a",
          top: A,
          ...(name === "a"
            ? { z: [Number(m[1]), Number(m[2])] as [number, number] }
            : {}),
        },
        {
          name: "b",
          top: B,
          ...(name === "b"
            ? { z: [Number(m[1]), Number(m[2])] as [number, number] }
            : {}),
        },
      ],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
});
