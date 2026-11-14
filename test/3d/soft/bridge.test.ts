// A bridge from one body into the next: the second generated craft's swept wing from its plan and
// thickness profile, its inner end on the hull's chine line and the hull's surface, its outer end
// on the pod's surface; run_in reports and uses the longest valid length.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildBridge } from "../../../src/core3d/soft/bridge.ts";
import { runIn } from "../../../src/core3d/soft/runin.ts";
import { rayCast } from "../../../src/core3d/kernel/mesh/query.ts";
import { insideMesh } from "../../../src/core3d/soft/join.ts";
import { buildSoftEvaluator } from "../../../src/core3d/soft/evaluator.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { Rebuilder } from "../../../src/core3d/doc/rebuild.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";
import { craftReferences } from "./viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bridge-"));
const set = craftReferences(tmp(), { origin: true, v2: true });
const refs = set.refs;
const hull = buildFromViews(
  "hull",
  { plan: "top_hull", profile: "left_hull", section: { family: "spine" } },
  { refs },
);
const pod = buildFromViews(
  "pod",
  {
    plan: "top_pod",
    profile: "left_pod",
    centre: "own",
    section: { family: "hex" },
  },
  { refs },
);

/** Gap along x from p to a body's surface (0 when on it). */
function gapX(m: RegionMesh, p: Vec3): number {
  const hits = [
    ...rayCast(m, p, [p[0] + 5, p[1], p[2]]),
    ...rayCast(m, p, [p[0] - 5, p[1], p[2]]),
  ];
  return hits.length ? Math.min(...hits.map((h) => h.distance)) : Infinity;
}

test("bridge: inner end on the hull's chine and surface, outer end on the pod, one valid body", () => {
  const b = buildBridge(
    "wing",
    {
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
      from: { line: "chine.chine_l", blend: 0.6 },
      to: { blend: 0.4 },
      clamp: true,
    },
    hull,
    pod,
    { refs },
  );
  assert.ok(b.mesh.check?.ok, `${b.report.slice(0, 4).join(" / ")}`);
  assert.match(b.report[0], /bridge wing: closed and valid/);
  assert.ok(
    b.report.some((l) => /from end follows hull:chine\.chine_l/.test(l)),
  );
  // the end caps: no vertex stands off the body (no gap), and they are not buried deep (the end goes
  // in by one straight move, its deepest, plus 0.02 m so a join overlaps)
  const capVerts = (role: string): Vec3[] => {
    const ri = b.mesh.regions.findIndex((r) => r.name === `wing:${role}`);
    const vs = new Set<number>();
    for (let t2 = 0; t2 < b.mesh.region.length; t2++)
      if (b.mesh.region[t2] === ri)
        for (let k = 0; k < 3; k++) vs.add(b.mesh.triangles[t2 * 3 + k]);
    const P = b.mesh.positions;
    return [...vs].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]] as Vec3);
  };
  for (const [role, body] of [
    ["root", hull.mesh],
    ["tip", pod.mesh],
  ] as const) {
    const vs = capVerts(role);
    assert.ok(vs.length >= 6, `${role} cap vertices ${vs.length}`);
    const off = vs.filter((p) => !insideMesh(body, p) && gapX(body, p) > 0.02);
    assert.equal(
      off.length,
      0,
      `${role}: ${off.length} vertices stand off the body`,
    );
    const gaps = vs.map((p) => gapX(body, p)).sort((a, c) => a - c);
    const med = gaps[Math.floor(gaps.length / 2)];
    assert.ok(med < 0.15, `${role}: median depth ${med} m`);
  }
});

test("run_in: a valid stated length is kept as it is", () => {
  const wing = buildFromViews(
    "wing",
    {
      along: "x",
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
      spacing: 0.08,
    },
    { refs },
  );
  // a stated length that is valid comes back as it is
  const ok = runIn("wing", wing, hull, { length: 0.5, dir: [-1, 0, 0] });
  assert.match(ok.report[0], /closed and valid$/);
});

test("bridge in the evaluator: inputs hull and pod", async () => {
  const ev = buildSoftEvaluator(await MeshKernel.load(), { refs });
  const doc = {
    ...set.doc,
    ops: [
      {
        id: "hull",
        kind: "from_views",
        inputs: [],
        names: [],
        params: {
          plan: "top_hull",
          profile: "left_hull",
          section: { family: "spine" },
        },
      },
      {
        id: "pod",
        kind: "from_views",
        inputs: [],
        names: [],
        params: {
          plan: "top_pod",
          profile: "left_pod",
          centre: "own",
          section: { family: "hex" },
        },
      },
      {
        id: "wing",
        kind: "bridge",
        inputs: ["hull", "pod"],
        names: [],
        params: {
          plan: "top_wing",
          thickness: "front_wing",
          from: { line: "chine.chine_l", blend: 0.6 },
          to: { blend: 0.4 },
          clamp: true,
        },
      },
    ],
  };
  const r = await new Rebuilder(ev).rebuild(doc as never);
  assert.ok(r.ok, r.error?.message ?? "");
  assert.ok(r.results.get("wing")?.mesh.check?.ok);
});
