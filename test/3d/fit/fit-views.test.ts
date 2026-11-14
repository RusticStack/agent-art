// Fit to all views at once: a pod's height and a fin's tilt, both wrong in the model, come back
// from the front and side outlines of the generated craft; the reply names each value changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fitToViews } from "../../../src/core3d/fit/views.ts";
import {
  craftParts,
  craftReferences,
  TRUTH,
  wholeCraft,
} from "../soft/viewcraft.ts";

test("pod height and fin tilt recovered from the front and side outlines", () => {
  const set = craftReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "fit-views-")),
    { origin: true },
  );
  const r = fitToViews({
    handles: [
      { name: "pod.height", value: 0.15, min: -0.6, max: 0.4 },
      { name: "fin.tilt", value: 4, min: 0, max: 40, unit: "deg" },
    ],
    build: (v) =>
      wholeCraft(craftParts({ podY: v["pod.height"], fin: v["fin.tilt"] })),
    refs: set.refs,
    outlines: [
      { outline: "silhouette", picture: "pic_front" },
      { outline: "silhouette", picture: "pic_left" },
    ],
  });
  assert.ok(
    Math.abs(r.values["pod.height"] - TRUTH.pod.y) < 0.02,
    r.lines.join("\n"),
  );
  assert.ok(
    Math.abs(r.values["fin.tilt"] - TRUTH.fin.tilt) < 1,
    r.lines.join("\n"),
  );
  assert.match(r.lines[1], /^pod\.height: 0\.15 -> -0\.\d+ m$/);
  assert.match(r.lines[2], /^fin\.tilt: 4 -> \d+(\.\d+)? deg$/);
  for (let i = 0; i < r.after.length; i++)
    assert.ok(r.after[i].overlap >= r.before[i].overlap);
  assert.ok(r.evaluations <= 200);
});
