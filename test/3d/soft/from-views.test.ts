// Bodies from views: a skin from the plan, profile and front outlines of a generated craft's four
// renders; stations chosen at the outlines' corners; sections stated, blended, bound by the
// envelope or by default; a pod off the centre plane; checks and errors in the reply.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildSoftEvaluator } from "../../../src/core3d/soft/evaluator.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { Rebuilder } from "../../../src/core3d/doc/rebuild.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { craftReferences, TRUTH } from "./viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "fromviews-"));
const set = craftReferences(tmp(), { origin: true });

/** Section of a mesh at z: [min x, max x, min y, max y] of the vertices within dz. */
function sectionBox(pos: Float64Array, z: number, dz = 0.06) {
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

test("hull from plan, profile and envelope: closed, on both outlines, stations at the corners", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      envelope: "front_hull",
      section: { family: "spine", shoulder: 0.6, spine: 0.25 },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const info = b.views!;
  for (const g of info.checks) {
    assert.ok(g.median_m <= 0.03, `${g.outline} median ${g.median_m}`);
    assert.ok(g.within >= 0.95, `${g.outline} within ${g.within}`);
  }
  // the true section corners at z -3, 1, 4 are stations (within 0.15 m)
  for (const z of [-3, 1, 4])
    assert.ok(
      info.stations.some((s) => Math.abs(s.z - z) < 0.15),
      `station near z ${z}: ${info.stations.map((s) => s.z).join(" ")}`,
    );
  // size at a true station: half width, bottom, top
  const [x0, x1, y0, y1] = sectionBox(b.mesh.positions, 1);
  const tr = TRUTH.hull.stations[2];
  assert.ok(
    Math.abs(x1 - tr[1]) < 0.05 && Math.abs(-x0 - tr[1]) < 0.05,
    `half ${x0} ${x1}`,
  );
  assert.ok(
    Math.abs(y0 - tr[2]) < 0.05 && Math.abs(y1 - tr[3]) < 0.05,
    `y ${y0} ${y1}`,
  );
  assert.match(b.report[0], /stations z .* closed and valid/);
  assert.ok(b.report.some((l) => /^sections: .*spine/.test(l)));
  assert.ok(b.report.some((l) => /^envelope front_hull/.test(l)));
  assert.ok(b.report.some((l) => /point at the nose/.test(l)));
});

test("stated sections blend between their stations; default chamfer elsewhere", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      sections: [
        { at: -3, family: "box" },
        { at: 3, family: "diamond" },
      ],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const src = b.views!.stations.map((s) => s.source);
  assert.ok(src.includes("box") && src.includes("diamond"));
  assert.ok(
    src.some((s) => /% box \+ .*% diamond/.test(s)),
    src.join("|"),
  );
  const plain = buildFromViews(
    "hull2",
    { plan: "top_hull", profile: "left_hull" },
    { refs: set.refs },
  );
  assert.ok(plain.report.some((l) => /chamfer \(default\)/.test(l)));
});

test("a section traced in the front view gives its shape", () => {
  const b = buildFromViews(
    "hull",
    { plan: "top_hull", profile: "left_hull", section: { ref: "front_hull" } },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(b.report.some((l) => /ref front_hull/.test(l)));
});

test("a pod off the centre plane takes its own middle plane", () => {
  const b = buildFromViews(
    "pod",
    { plan: "top_pod", profile: "left_pod", section: { family: "hex" } },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok);
  assert.ok(
    Math.abs(b.views!.centre - TRUTH.pod.x) < 0.03,
    `${b.views!.centre}`,
  );
  assert.ok(b.report.some((l) => /own middle x 3\.2/.test(l)));
  for (const g of b.views!.checks) assert.ok(g.median_m < 0.02);
});

test("errors name the cause and the call that works", () => {
  const bad = (spec: object, re: RegExp) =>
    assert.throws(
      () => buildFromViews("x", spec as never, { refs: set.refs }),
      (e: unknown) => isKernelError(e) && re.test((e as Error).message),
    );
  bad(
    { plan: "left_hull", profile: "left_hull" },
    /plan "left_hull" is on a left view/,
  );
  bad(
    { plan: "top_hul", profile: "left_hull" },
    /No accepted outline is named "top_hul"/,
  );
  bad(
    { plan: "top_hull", profile: "left_hull", section: { family: "oval" } },
    /not one of box, chamfer/,
  );
});

test("the soft evaluator builds kind from_views from the reference set", async () => {
  const k = await MeshKernel.load();
  const ev = buildSoftEvaluator(k, { refs: set.doc });
  const r = await new Rebuilder(ev).rebuild({
    ...set.doc,
    ops: [
      {
        id: "pod",
        kind: "from_views",
        inputs: [],
        names: [],
        params: { plan: "top_pod", profile: "left_pod" },
      },
    ],
  } as never);
  assert.ok(r.ok, r.error?.message ?? "");
  assert.ok(r.results.get("pod")?.mesh.check?.ok);
});

test("without a stated origin the largest outline's centre stands for it, and the reply says so", () => {
  const s2 = craftReferences(tmp(), {});
  const b = buildFromViews(
    "hull",
    { plan: "top_hull", profile: "left_hull" },
    { refs: s2.refs },
  );
  assert.ok(b.mesh.check?.ok);
  assert.ok(b.report.some((l) => /outline bounds/.test(l)));
  for (const g of b.views!.checks)
    assert.ok(g.median_m <= 0.03, `${g.outline} ${g.median_m}`);
});
