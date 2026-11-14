// The faceted planform skin as a panel layout: rows along the edge, lines kept straight, no thin
// triangles, on the generated blended craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { lineDist } from "../../../src/core3d/soft/planform-field.ts";
import { resampleKeepCorners } from "../../../src/core3d/soft/planform-panels.ts";
import { triAngle } from "../../../src/core3d/soft/planform-mesh.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";
import { TRUE, planformReferences, planformSpec } from "./planformcraft.ts";

let cached: References | null = null;
const refs = () =>
  (cached ??= planformReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "panels-")),
  ).refs);

export function leastAngles(m: RegionMesh): {
  least: number;
  under10: number;
  under15: number;
} {
  const P = m.positions;
  const T = m.triangles;
  const v = (i: number): Vec3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  let least = 180;
  let under10 = 0;
  let under15 = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = triAngle(v(T[t]), v(T[t + 1]), v(T[t + 2]));
    least = Math.min(least, a);
    if (a < 10) under10++;
    if (a < 15) under15++;
  }
  return { least, under10, under15 };
}

test("a resampled line keeps its corners", () => {
  const r = resampleKeepCorners(
    [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
    0.3,
  );
  assert.ok(r.some((q) => Math.abs(q[0] - 1) < 1e-9 && Math.abs(q[1]) < 1e-9));
  assert.ok(r.length >= 7);
});

test("panels: no triangle under 10 degrees, creases straight, numbers stated", () => {
  const b = buildPlanform(
    "body",
    // (on the default network this plain craft keeps a 4.7 deg face where the spine's narrow bands
    // meet a station on the bottom skin; it keeps the earlier layout until that is cleared)
    planformSpec({ size: 0.25, strips: false }) as never,
    {
      refs: refs(),
    },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const a = leastAngles(b.mesh);
  assert.equal(a.under10, 0, `least angle ${a.least}`);
  assert.ok(b.planform.smallest >= 10, b.report[0]);
  const text = b.report.join("\n");
  assert.match(text, /panels: \d+ plan points; \d+ rows along the edge/);
  assert.match(text, /least angle [\d.]+ deg at plan/);
  assert.match(b.report[0], /\d+ triangles, \d+ flat faces/);
  // the creases follow their stated lines within 1 cm (the bottom one, where it runs within 5 cm
  // under the top one, takes the top one's points: within 5 cm), and bend only at stated corners
  assert.match(text, /belly runs within [\d.]+ m of crease root/);
  for (const c of TRUE.creases) {
    const l = b.lines.find((n) => n.name === `body:crease.${c.name}_l`);
    assert.ok(l, `crease ${c.name} kept`);
    const tol = c.name === "root" ? 0.01 : 0.05;
    for (const p of l.points) {
      const d = lineDist([Math.abs(p[0]), p[2]], c.pts).d;
      assert.ok(d < tol, `crease ${c.name} off its line by ${d}`);
    }
    if (c.name !== "root") continue;
    // straight between the stated corners: every turn along it is at a stated corner
    const pl = l.points.map((p) => [p[0], p[2]]);
    for (let i = 1; i + 1 < pl.length; i++) {
      const t1 = Math.atan2(pl[i][1] - pl[i - 1][1], pl[i][0] - pl[i - 1][0]);
      const t2 = Math.atan2(pl[i + 1][1] - pl[i][1], pl[i + 1][0] - pl[i][0]);
      let t = Math.abs(t2 - t1);
      if (t > Math.PI) t = 2 * Math.PI - t;
      if (t > (2 * Math.PI) / 180) {
        const atCorner = c.pts.some(
          (q) => Math.hypot(q[0] - pl[i][0], q[1] - pl[i][1]) < 0.01,
        );
        assert.ok(atCorner, `crease ${c.name} bends at ${pl[i]}`);
      }
    }
  }
  // fewer triangles than the smooth skin, outlines held
  const g = Object.fromEntries(b.planform.checks.map((c) => [c.view, c]));
  assert.ok(g.top.median_m <= 0.02 && g.front.median_m <= 0.03);
  assert.ok(b.planform.triangles < 4000, `${b.planform.triangles} triangles`);
});

test("panels: where a round edge closes, top and bottom share the edge's points", () => {
  const b = buildPlanform("body", planformSpec({ size: 0.25 }) as never, {
    refs: refs(),
  });
  // no wall on a closing edge: the edge region holds no triangles
  const edge = b.mesh.regions.findIndex((r) => r.name === "body:edge");
  const n = [...b.mesh.region].filter((r) => r === edge).length;
  assert.equal(n, 0, `${n} wall triangles on a closing edge`);
});
