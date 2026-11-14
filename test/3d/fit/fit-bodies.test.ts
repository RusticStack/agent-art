// Fit that sees small parts: an outline compared with one body's silhouette alone, a one-sided
// outline against a mirrored body (the copy not counted), and a handle that would hide its body
// inside the others refused unless stated.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fitToViews, hiddenShare } from "../../../src/core3d/fit/views.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  concat,
  craftParts,
  craftReferences,
  TRUTH,
  wholeCraft,
} from "../soft/viewcraft.ts";

const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "fit-bodies-")),
  {
    origin: true,
  },
);

test("a one-sided outline by body against a mirrored body: the copy is not counted", () => {
  const r = fitToViews({
    handles: [
      { name: "pod.height", value: 0.15, min: -0.6, max: 0.4, body: "pod" },
    ],
    build: (v) => wholeCraft(craftParts({ podY: v["pod.height"] })),
    refs: set.refs,
    outlines: [{ outline: "front_pod", body: ["pod", "fin"], mirrored: true }],
  });
  assert.ok(
    Math.abs(r.values["pod.height"] - TRUTH.pod.y) < 0.02,
    r.lines.join("\n"),
  );
  assert.match(
    r.lines.join("\n"),
    /front_pod vs pod\+fin \(\+x side only: the mirror copy not counted\)/,
  );
  assert.ok(r.after[0].overlap > 0.9, r.lines.join("\n"));
});

// a small body the whole silhouette has no room for: the best place for it is inside the hull
const stub = (x: number): RegionMesh => {
  const c = craftParts().canopy.mesh;
  const P = Float64Array.from(c.positions);
  for (let i = 0; i < P.length; i += 3) {
    P[i] = P[i] * 0.3 + x;
    P[i + 1] = (P[i + 1] - 0.9) * 0.3 + 0.2;
    P[i + 2] = P[i + 2] * 0.3;
  }
  return {
    ...c,
    positions: P,
    regions: c.regions.map((r) => ({
      ...r,
      name: `stub:${r.name.split(":")[1] ?? "body"}`,
      op: "stub",
    })),
  };
};

test("a handle that hides its body inside the others is refused unless stated", () => {
  const base = wholeCraft(craftParts());
  const build = (v: Record<string, number>) =>
    concat([base, stub(v["stub.x"])]);
  assert.ok(hiddenShare(build({ "stub.x": 0 }), "stub") > 0.9);
  assert.ok(hiddenShare(build({ "stub.x": 6 }), "stub") < 0.1);
  const run = (hidden: boolean) =>
    fitToViews({
      handles: [
        { name: "stub.x", value: 6, min: 0, max: 6, body: "stub", hidden },
      ],
      build,
      refs: set.refs,
      outlines: [{ outline: "silhouette", picture: "pic_top" }],
      maxEvaluations: 60,
    });
  const no = run(false);
  assert.ok(hiddenShare(build(no.values), "stub") <= 0.9, no.lines.join("\n"));
  assert.ok(
    no.lines.some((l) =>
      /^stub\.x: \d+ value\(s\) refused that hide stub inside the other bodies/.test(
        l,
      ),
    ),
    no.lines.join("\n"),
  );
  const yes = run(true);
  assert.ok(hiddenShare(build(yes.values), "stub") > 0.9, yes.lines.join("\n"));
});
