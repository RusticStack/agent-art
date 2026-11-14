// A pod's section across the span: a designed box (flat top, hard shoulders, flat belly) on the
// planform body, stated or proposed from the front view, on the generated craft with box pods.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { closeDesigned } from "../../../src/core3d/soft/planform-field.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  truthBody,
  truthField,
} from "./planformcraft.ts";

let cached: References | null = null;
const refs = () =>
  (cached ??= planformReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "sections-")),
    truthBody({ box: true }),
  ).refs);

test("a designed edge closes top and bottom to the shoulder, each by its corner", () => {
  const g = {
    shoulder: 0.6,
    n: 8,
    n_bottom: 2,
    side: 0.1,
    r_top: 0.2,
    r_bottom: 0.3,
  };
  const at0 = closeDesigned(1, 0, 0, g);
  assert.ok(Math.abs(at0.top - 0.65) < 1e-9 && Math.abs(at0.bot - 0.55) < 1e-9);
  // a square corner: nearly full height a quarter of the way in
  const q = closeDesigned(1, 0, 0.05, g);
  assert.ok(q.top > 0.9, `top ${q.top}`);
  const full = closeDesigned(1, 0, 0.3, g);
  assert.ok(Math.abs(full.top - 1) < 1e-9 && Math.abs(full.bot) < 1e-9);
});

test("a stated section makes the pod a box: flat top, hard shoulder, near the truth", () => {
  const spec = {
    ...planformSpec(),
    sections: [{ name: "pod", span: "top_pod", ...BOX }],
  };
  const b = buildPlanform("body", spec as never, { refs: refs() });
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const text = b.report.join("\n");
  assert.match(
    text,
    /section pod across x [\d.]+ to [\d.]+ m \(stations in it flat/,
  );
  assert.match(
    text,
    /section pod at station top_pod .* bottom built at .*\(missed by/,
  );
  assert.match(
    text,
    /section pod meets the body inboard at x [\d.]+ m .* top slope -?[\d.]+ inside, -?[\d.]+ in the section \(a turn of \d+ deg\)/,
  );
  // flat top across the middle of the pod
  const z = -1;
  const h = (x: number) => b.planform.heights(x, z);
  assert.ok(Math.abs(h(2.85).top - h(3.15).top) < 0.01, "flat top");
  // the shoulder: the top falls little until near the side, then steeply
  const t0 = h(3).top;
  assert.ok(t0 - h(3.35).top < 0.06, `top at 3.35 ${h(3.35).top} vs ${t0}`);
  // against the truth across the pod
  const truth = truthField({ box: true }).field;
  let worst = 0;
  for (let x = 2.55; x <= 3.45; x += 0.05) {
    const a = h(x);
    const t = truth.heights(x, z);
    worst = Math.max(worst, Math.abs(a.top - t.top), Math.abs(a.bot - t.bot));
  }
  assert.ok(worst < 0.06, `section off the truth by ${worst}`);
});

test("section numbers proposed from the front view", () => {
  const spec = {
    ...planformSpec(),
    sections: [{ name: "pod", span: "top_pod", ref: "front_all" }],
  };
  const b = buildPlanform("body", spec as never, { refs: refs() });
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const line = b.report.find((l) => l.startsWith("section pod across"))!;
  assert.match(line, /proposed from front_all .* median [\d.]+ m/);
  const m = /shoulder ([\d.]+).*n ([\d.]+), n_bottom/.exec(line)!;
  assert.ok(Math.abs(Number(m[1]) - BOX.shoulder) < 0.15, line);
  assert.ok(Number(m[2]) >= 3, `corner n ${m[2]}`);
});

test("box pods with panels: no triangle under 10 degrees", () => {
  const spec = {
    // (on the default network the pod's rows 4 cm apart leave a 7.6 deg face between two stations;
    // it keeps the earlier layout until narrow row bands take shared short stations)
    ...planformSpec({ size: 0.25, strips: false }),
    sections: [{ name: "pod", span: "top_pod", ...BOX }],
  };
  const b = buildPlanform("body", spec as never, { refs: refs() });
  assert.ok(b.mesh.check?.ok, b.report[0]);
  assert.ok(b.planform.smallest >= 10, b.report[0]);
});
