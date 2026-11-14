// Fit handles of skins: part-level sizes and positions of a skin on a straight spine (all sections,
// the spine and the end lengths scale together), section handles on request, and the fit solver
// pulling two skins with wrong proportions onto outlines traced from the true ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { RebuildReport } from "../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
  Operation,
} from "../../../src/core3d/doc/types.ts";
import { fit, partHandles } from "../../../src/core3d/fit/index.ts";
import { MeshKernel, makeMesh } from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSoftEvaluator } from "../../../src/core3d/soft/evaluator.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../src/core3d/soft/skin.ts";
import type { SoftBody } from "../../../src/core3d/soft/types.ts";
import { ORIGIN, writeState } from "../compare/cases.ts";
import { partBoxes } from "./cases.ts";

const k = await MeshKernel.load();

type Shape = {
  hull: { w: number; h: number; len: number; z: number };
  pod: { w: number; h: number; len: number; x: number; z: number };
};

const TRUE: Shape = {
  hull: { w: 0.08, h: 0.05, len: 0.3, z: -0.15 },
  pod: { w: 0.04, h: 0.04, len: 0.14, x: 0.07, z: -0.12 },
};
const WRONG: Shape = {
  hull: { w: 0.066, h: 0.06, len: 0.25, z: -0.13 },
  pod: { w: 0.05, h: 0.034, len: 0.17, x: 0.085, z: -0.1 },
};

function hullSpec(s: Shape): SkinSpec {
  return {
    spine: { start: [0, 0, s.hull.z], dir: [0, 0, 1], length: s.hull.len },
    sections: [
      { name: "rear", at: 0, w: s.hull.w, h: s.hull.h },
      { name: "front", at: s.hull.len, w: s.hull.w, h: s.hull.h },
    ],
    detail: 0.01,
  };
}
function podSpec(s: Shape): SkinSpec {
  return {
    spine: { start: [s.pod.x, 0, s.pod.z], dir: [0, 0, 1], length: s.pod.len },
    sections: [
      {
        name: "rear",
        at: 0,
        shape: "polygon",
        points: [
          [-s.pod.w / 2, -s.pod.h / 2],
          [s.pod.w / 2, -s.pod.h / 2],
          [s.pod.w / 2, s.pod.h / 2],
          [-s.pod.w / 2, s.pod.h / 2],
        ],
      },
      {
        name: "front",
        at: s.pod.len,
        shape: "polygon",
        points: [
          [-s.pod.w / 2, -s.pod.h / 2],
          [s.pod.w / 2, -s.pod.h / 2],
          [s.pod.w / 2, s.pod.h / 2],
          [-s.pod.w / 2, s.pod.h / 2],
        ],
      },
    ],
    detail: 0.01,
  };
}

const opOf = (id: string, params: SkinSpec): Operation =>
  ({
    id,
    kind: "skin",
    solid: "craft",
    stage: "form",
    params: params as unknown as JsonObject,
    inputs: [],
    names: [],
  }) as unknown as Operation;

function docOf(s: Shape): AssetDoc {
  const doc = createDoc({
    name: "skinfit",
    solids: [{ name: "craft", kind: "skin" }],
  }).doc;
  return addOps(doc, [
    opOf("hull", hullSpec(s)),
    opOf("pod", podSpec(s)),
  ] as never).doc;
}

/** The skins side by side as one region mesh (regions keep their op). */
function meshOf(report: RebuildReport<SoftBody>): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const [, v] of report.results) {
    const m = v.mesh;
    const base = pos.length / 3;
    const r0 = names.length;
    pos.push(...m.positions);
    for (const t of m.triangles) tri.push(t + base);
    for (const r of m.region) reg.push(r + r0);
    names.push(...m.regions.map((r) => r.name));
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

test("skin handles: sizes scale every section, the spine and the ends; positions move the start", () => {
  const op = opOf("pod", {
    ...podSpec(TRUE),
    ends: { end: { kind: "point", length: 0.04 } },
  });
  const hs = partHandles(op, "pod", ["size", "position", "sections"]);
  const names = hs.map((h) => h.name);
  for (const n of [
    "pod.size.x",
    "pod.size.y",
    "pod.size.z",
    "pod.position.z",
    "pod.position.y",
    "pod.position.x",
    "pod.rear.at",
    "pod.front.at",
  ])
    assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  const by = (n: string) => hs.find((h) => h.name === n)!;
  assert.ok(Math.abs(by("pod.size.z").get(op.params) - 0.18) < 1e-9);
  const p2 = by("pod.size.x").set(op.params, 0.08);
  const b2 = buildSkin("pod", p2 as unknown as SkinSpec);
  let x0 = Infinity;
  let x1 = -Infinity;
  for (let i = 0; i < b2.mesh.positions.length; i += 3) {
    x0 = Math.min(x0, b2.mesh.positions[i]);
    x1 = Math.max(x1, b2.mesh.positions[i]);
  }
  assert.ok(Math.abs(x1 - x0 - 0.08) < 1e-6, `width ${x1 - x0}`);
  const p3 = by("pod.size.z").set(op.params, 0.36);
  const spec3 = p3 as unknown as SkinSpec & {
    spine: { length: number };
    ends: { end: { length: number } };
  };
  assert.ok(Math.abs(spec3.spine.length - 0.28) < 1e-9);
  assert.ok(Math.abs(spec3.ends.end.length - 0.08) < 1e-9);
  const p4 = by("pod.position.z").set(op.params, 0.5);
  assert.deepEqual(
    (p4 as unknown as { spine: { start: number[] } }).spine.start,
    [0.07, 0, 0.5],
  );
});

test("fit on skins: two skins with wrong proportions land on outlines traced from the true ones", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "skinfit-"));
  try {
    const views = ["left", "top", "front"];
    const rb = new Rebuilder(buildSoftEvaluator(k));
    const r = await rb.rebuild(docOf(TRUE));
    assert.ok(r.ok, JSON.stringify(r.error));
    const state = writeState(tmp, partBoxes(meshOf(r), ["hull", "pod"]), views);
    rb.dispose();
    const res = await fit(docOf(WRONG), {
      evaluator: buildSoftEvaluator(k),
      meshOf: meshOf as never,
      state,
      free: [{ part: "hull" }, { part: "pod" }],
      place: Object.fromEntries(views.map((v) => [`pic_${v}`, ORIGIN])),
    });
    assert.equal(res.compareAfter.off, 0, res.lines.join("\n"));
    const pod = res.doc.ops.find((o) => o.id === "pod")!.params as JsonObject;
    const start = (pod.spine as JsonObject).start as number[];
    assert.ok(Math.abs(start[0] - TRUE.pod.x) < 0.002, `pod x ${start[0]}`);
    assert.ok(Math.abs(start[2] - TRUE.pod.z) < 0.002, `pod z ${start[2]}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
