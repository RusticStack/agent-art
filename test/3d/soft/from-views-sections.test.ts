// Shaped sections: a hollow (concave) flank family; a pod's sections traced in the front and rear
// views in one statement (front at the nose, rear at the tail); a trailing edge of stated thickness.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { outlineNumbers } from "../../../src/core3d/compare/outlines.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "sec-")), {
  origin: true,
  v3: true,
});

test("hollow family: the flank under the edge curves in, the body is valid", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      section: { family: "hollow", hollow: 0.2, edge: 0.6 },
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  // at z 1: the outermost x at the edge's height is wider than at the hollow's height
  const st = b.views!.stations.reduce((p, q) =>
    Math.abs(q.z - 1) < Math.abs(p.z - 1) ? q : p,
  );
  const H = st.top - st.bottom;
  const P = b.mesh.positions;
  const widest = (y: number) => {
    let x = 0;
    for (let i = 0; i < P.length; i += 3)
      if (Math.abs(P[i + 2] - st.z) < 1e-3 && Math.abs(P[i + 1] - y) < 0.05 * H)
        x = Math.max(x, P[i]);
    return x;
  };
  const edge = widest(st.bottom + 0.6 * H);
  const hollow = widest(st.bottom + 0.6 * 0.62 * H);
  assert.ok(edge - hollow > 0.1 * st.half, `edge ${edge}, hollow ${hollow}`);
  assert.match(b.report.join("\n"), /hollow \(flank in 0\.2, edge 0\.6\)/);
});

test("pod sections from the front and rear views in one statement fit the front view better than a family", () => {
  const num = (section: Record<string, unknown>) => {
    const b = buildFromViews(
      "pod",
      { plan: "top_pod", profile: "left_pod", centre: "own", section },
      { refs: set.refs },
    );
    assert.ok(b.mesh.check?.ok, b.report.join("\n"));
    return {
      b,
      g: outlineNumbers(b.mesh, set.refs, [{ outline: "front_pod" }]).gaps[0],
    };
  };
  const traced = num({ front: "front_pod", rear: "back_pod" });
  const box = num({ family: "box" });
  assert.match(
    traced.b.report.join("\n"),
    /ref front_pod \(front\)|ref back_pod \(rear\)/,
  );
  assert.ok(
    traced.g.overlap > box.g.overlap,
    `traced ${traced.g.overlap}, box ${box.g.overlap}`,
  );
  assert.ok(traced.g.median_m <= box.g.median_m, `${traced.g.median_m}`);
});

test("a trailing edge of stated thickness: every station's trailing edge is that thick", () => {
  const b = buildFromViews(
    "wing",
    {
      along: "x",
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "wing", te_thick: 0.06 },
    } as never,
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  assert.match(b.report.join("\n"), /trailing edge 0\.06 m thick/);
  // at a mid span station the trailing edge (lowest z) spans 0.06 m in y
  const P = b.mesh.positions;
  const xs = [
    ...new Set(Array.from({ length: P.length / 3 }, (_, i) => P[i * 3])),
  ];
  const x = xs.sort((a, c) => a - c)[Math.floor(xs.length / 2)];
  let zmin = Infinity;
  for (let i = 0; i < P.length; i += 3)
    if (P[i] === x) zmin = Math.min(zmin, P[i + 2]);
  const ys: number[] = [];
  for (let i = 0; i < P.length; i += 3)
    if (P[i] === x && Math.abs(P[i + 2] - zmin) < 1e-6) ys.push(P[i + 1]);
  const th = Math.max(...ys) - Math.min(...ys);
  assert.ok(Math.abs(th - 0.06) < 0.005, `trailing edge ${th} m`);
});
