// One document for a whole craft: the second generated craft as a body list (hull from views with a
// canopy bump, pod with a stepped nozzle and a recessed intake, the wing as a bridge from the hull's
// chine into the pod, the fin as a plate with dihedral), mirrored, joined and compared per view in
// one call of the soft evaluator.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSoftEvaluator } from "../../../src/core3d/soft/evaluator.ts";
import { buildCraft, type CraftSpec } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { Rebuilder } from "../../../src/core3d/doc/rebuild.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "craft-")), {
  origin: true,
  v2: true,
});

export const CRAFT2: CraftSpec = {
  bodies: [
    {
      name: "hull",
      kind: "from_views",
      spec: {
        plan: "top_hull",
        profile: "left_hull",
        section: { family: "spine" },
        bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
      },
      outlines: ["top_hull", "left_hull"],
    },
    {
      name: "pod",
      kind: "from_views",
      mirror: true,
      spec: {
        plan: "top_pod",
        profile: "left_pod",
        centre: "own",
        section: { family: "hex" },
        ends: { front: { outline: "front_intake", depth: -0.3 } },
      },
      outlines: ["top_pod", "left_pod"],
    },
    {
      name: "wing",
      kind: "bridge",
      mirror: true,
      spec: {
        plan: "top_wing",
        thickness: "front_wing",
        section: { family: "lens" },
        from: { body: "hull", line: "chine.chine_l", blend: 0.6 },
        to: { body: "pod", blend: 0.4 },
        clamp: true,
      },
      outlines: ["top_wing"],
    },
    {
      name: "fin",
      kind: "plate",
      mirror: true,
      spec: {
        outline: [
          [3.2, 0.2, -3.2],
          [4.2, 0.2, -3.0],
          [4.2, 0.2, -2.5],
          [3.2, 0.2, -1.6],
        ],
        thickness: 0.08,
        dihedral: 70,
      },
      weld: { into: "pod", depth: 0.05 },
    },
  ],
  join: true,
};

test("a whole craft in one call: per body valid and its outlines, the joined model's numbers per view", async () => {
  const k = await MeshKernel.load();
  const r = buildCraft("craft", CRAFT2, { refs: set.refs, kernel: k });
  for (const b of r.craft.bodies) assert.ok(b.ok, `${b.name}: ${b.message}`);
  assert.ok(r.mesh.check?.ok, r.report.slice(0, 3).join(" / "));
  assert.match(
    r.report[0],
    /craft craft: 4 bodies \(3 mirrored\), 4 valid; joined: one closed, valid piece/,
  );
  assert.equal(r.craft.gaps.length, 4, "one silhouette per view");
  for (const g of r.craft.gaps) {
    assert.ok(g.median_m < 0.05, `${g.view} median ${g.median_m}`);
    assert.ok(g.overlap > 0.85, `${g.view} overlap ${g.overlap}`);
  }
  const hull = r.craft.bodies.find((b) => b.name === "hull")!;
  assert.equal(hull.gaps.length, 2);
  assert.ok(r.report.some((l) => /^wing \(bridge, mirrored\): valid/.test(l)));
});

test("craft as an evaluator kind; a body that needs a later one is refused by name", async () => {
  const ev = buildSoftEvaluator(await MeshKernel.load(), { refs: set.refs });
  const r = await new Rebuilder(ev).rebuild({
    ...set.doc,
    ops: [
      {
        id: "craft",
        kind: "craft",
        inputs: [],
        names: [],
        params: { ...CRAFT2, join: false } as never,
      },
    ],
  } as never);
  assert.ok(r.ok, r.error?.message ?? "");
  const bad: CraftSpec = { bodies: [CRAFT2.bodies[2], CRAFT2.bodies[0]] };
  assert.throws(
    () => buildCraft("c", bad, { refs: set.refs }),
    (e: unknown) =>
      isKernelError(e) &&
      /needs body "hull", which is not built before it/.test(String(e)),
  );
});
