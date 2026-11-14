// A raked cut end (T4): `rake` degrees on a planform cut; the face's top skin points move out along
// the plan by (top - mid) x tan(rake), its bottom ones by (bot - mid) x tan(rake); its inset rim and
// recess floor lean with it. The generated craft's pod front (inset and recess) and rear (plain).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { planformReferences, planformSpec } from "./planformcraft.ts";

const set = planformReferences(fs.mkdtempSync(path.join(os.tmpdir(), "rake-")));

const raked = (size: number | undefined) => {
  const spec = planformSpec(size ? { size } : undefined) as {
    cuts: { name: string; rake?: number }[];
  };
  const rakes: Record<string, number> = { pod_front: 20, pod_rear: 15 };
  return buildPlanform(
    "body",
    {
      ...spec,
      cuts: spec.cuts.map((c) => ({ ...c, rake: rakes[c.name] })),
    } as never,
    { refs: set.refs },
  );
};

/** The vertices of a region, [x, y, z]. */
function regionPts(m: ReturnType<typeof raked>["mesh"], name: string) {
  const r = m.regions.findIndex((g) => g.name === name);
  assert.ok(r >= 0, `no region ${name}`);
  const seen = new Set<number>();
  for (let t = 0; t < m.triangles.length / 3; t++)
    if (m.region[t] === r)
      for (let k = 0; k < 3; k++) seen.add(m.triangles[t * 3 + k]);
  return [...seen].map((v) => [
    m.positions[v * 3],
    m.positions[v * 3 + 1],
    m.positions[v * 3 + 2],
  ]);
}

for (const [label, size] of [
  ["panel", 0.25],
  ["smooth", undefined],
] as const)
  test(`raked pod ends on the ${label} skin: the faces lean by the stated angle, the body stays valid`, () => {
    const b = raked(size);
    assert.ok(b.mesh.check?.ok, b.report[0]);
    const text = b.report.join("\n");
    assert.match(text, /cut pod_front: .*raked 20 deg \(its top leaning out\)/);
    // the plain rear face (outward -z at z -2.8): every point at z = -2.8 - (y - mid) tan 15, where
    // mid is the middle of its column (one x)
    const t15 = Math.tan((15 * Math.PI) / 180);
    const rear = regionPts(b.mesh, "body:cut.pod_rear");
    // (a column's points lie within a millimetre in x: the cut's plan line is not quite square)
    const cols: number[][][] = [];
    for (const p of [...rear].sort((a, b) => a[0] - b[0])) {
      const last = cols[cols.length - 1];
      if (last && p[0] - last[last.length - 1][0] < 0.005) last.push(p);
      else cols.push([p]);
    }
    let worst = 0;
    let lean = 0;
    for (const c of cols) {
      const ys = c.map((p) => p[1]);
      const mid = (Math.max(...ys) + Math.min(...ys)) / 2;
      // (the column's plan place, z at its middle height: within 5 mm of -2.8, where the plan's
      // points fall)
      const z0 = c[0][2] + (c[0][1] - mid) * t15;
      assert.ok(Math.abs(z0 + 2.8) < 0.006, `rear column at z ${z0}`);
      for (const p of c) {
        worst = Math.max(worst, Math.abs(p[2] + (p[1] - mid) * t15 - z0));
        lean = Math.max(lean, Math.abs(p[2] + 2.8));
      }
    }
    assert.ok(
      worst < 1e-5,
      `the rear face leaves its raked plane by ${worst} m`,
    );
    assert.ok(lean > 0.01, `the rear face leans by only ${lean} m`);
    // the front face with its rim and recess: its top leans out past z 1.2, its bottom in
    const front = regionPts(b.mesh, "body:cut.pod_front");
    const top = front.reduce((a, p) => (p[1] > a[1] ? p : a));
    const bot = front.reduce((a, p) => (p[1] < a[1] ? p : a));
    assert.ok(top[2] > 1.2 + 0.01, `front top at z ${top[2]}`);
    assert.ok(bot[2] < 1.2 - 0.01, `front bottom at z ${bot[2]}`);
  });
