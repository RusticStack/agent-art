// A bridge whose end meets the body's surface: `flush` moves the end's section so its top (bottom,
// or both) runs out of the body's surface at the seam with no step; the reply gives the step left
// at both ends, also without flush.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildBridge } from "../../../src/core3d/soft/bridge.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "flush-")), {
  origin: true,
  v3: true,
});
const hull = buildFromViews(
  "hull",
  { plan: "top_hull", profile: "left_hull", section: { family: "spine" } },
  { refs: set.refs },
);
const pod = buildFromViews(
  "pod",
  {
    plan: "top_pod",
    profile: "left_pod",
    centre: "own",
    section: { family: "hex" },
  },
  { refs: set.refs },
);
const wing = (flush?: "top" | "bottom" | "both") =>
  buildBridge(
    "wing",
    {
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
      from: { blend: 0.8, ...(flush ? { flush } : {}) },
      to: { blend: 0.4 },
      clamp: true,
    } as never,
    hull,
    pod,
    { refs: set.refs },
  );
const num = (l: string, re: RegExp) => Number(re.exec(l)![1]);

test("without flush the reply gives the step at both seams", () => {
  const b = wing();
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  const from = b.report.find((l) => l.startsWith("from end: step at the seam"));
  const to = b.report.find((l) => l.startsWith("to end: step at the seam"));
  assert.ok(from && to, b.report.join("\n"));
  assert.ok(num(from, /top ([\d.]+) m/) > 0.1, from);
});

test("flush top, bottom, both: the step at the root is gone, the body stays valid", () => {
  for (const f of ["top", "bottom", "both"] as const) {
    const b = wing(f);
    assert.ok(b.mesh.check?.ok, `${f}: ${b.report.join("\n")}`);
    const l = b.report.find((x) => x.startsWith(`from end flush (${f})`));
    assert.ok(l, b.report.join("\n"));
    const after = l.slice(l.indexOf("before, ") + 8);
    for (const m of after.matchAll(/(top|bottom) ([\d.]+) m/g))
      assert.ok(Number(m[2]) < 0.005, `${f}: ${l}`);
  }
});
