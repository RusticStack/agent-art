// A facet body from the picture's own lines: the lines found once with fixed numbers, a part's
// corners and edges proposed from them with a lift rule each, repaired by number, accepted
// (marked and lifted), and built and closed as a facet body.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import { polyVolume, seenFaces } from "../soft/polyhedra.ts";
import { B, POD, podScene } from "./podscene.ts";

type V3 = [number, number, number];

/** The near pod's box on the picture, grown by `pad` px. */
function podRect(pad = 14): number[] {
  const P = Object.values(POD.corners).map((p) => projectB(B, p)!);
  const xs = P.map((p) => p[0]);
  const ys = P.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad;
  const y0 = Math.min(...ys) - pad;
  return [x0, y0, Math.max(...xs) + pad - x0, Math.max(...ys) + pad - y0];
}

test("lines keep their numbers; a pod's facet graph is proposed, accepted, lifted and closed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "facet-graph-"));
  const state = await podScene(dir);
  const l1 = await run(state, { op: "lines" });
  assert.equal(l1.ok, true, JSON.stringify(l1));
  const l2 = await run(state, { op: "lines", ignore: { "3": "reflection" } });
  assert.match(String(l2.lines), /kept/);
  assert.deepEqual(l2.ignored, ["line 3: reflection"]);
  assert.deepEqual(l1.longest, l2.longest);
  await run(state, { op: "lines", count: [3] });
  const g0 = await run(state, { op: "facets", part: "pod", rect: podRect() });
  assert.equal(g0.ok, true, JSON.stringify(g0));
  assert.ok(fs.existsSync(String(g0.picture)));
  // a line of the hull runs through the region and ends on nothing: dropped by its number
  const drop = [...String(g0.dangling ?? "").matchAll(/line (\d+)/g)].map((m) =>
    Number(m[1]),
  );
  const g = await run(state, { op: "facets", part: "pod", drop_lines: drop });
  assert.equal(g.dangling, undefined, String(g.dangling));
  const corners = g.corners as string[];
  // the seen pod: the corners of its seen faces
  const seen = new Set(seenFaces(POD, B.P as V3).flat());
  // (a side seen at a grazing angle shows no line of its own: one corner fewer at most)
  assert.ok(
    corners.length >= seen.size - 1 && corners.length <= seen.size,
    corners.join("\n"),
  );
  // without the far pod's graph the store's corners are the twin candidates: seeds only where the
  // store's lines round the twin agree; the rest through the graph (facet-lift.test.ts lifts both)
  assert.ok(
    corners.filter((c) => /seed: pair with store corner/.test(c)).length >= 3,
    corners.join("\n"),
  );
  const a = await run(state, { op: "facets", part: "pod", accept: true });
  assert.equal(a.ok, true, JSON.stringify(a));
  const lifted = JSON.parse(fs.readFileSync(String(a.file), "utf8"));
  const body = lifted.facets.pod;
  // every lifted corner on a corner of the pod (the solved frame has its origin at the hull's rear top centre)
  const truth = Object.values(POD.corners).map((p) => [
    p[0],
    p[1] - 0.5,
    p[2] + 3,
  ]);
  for (const [n, p] of Object.entries(body.corners as Record<string, V3>)) {
    const d = Math.min(
      ...truth.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])),
    );
    assert.ok(d < 0.03, `${n} is ${d.toFixed(3)} m from a pod corner`);
  }
  const b = buildFacets("pod", { ...body, close: "hull_of_open_border" });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  // the hidden side is the hull of the seen border: corners hidden on both sides are not known
  const v = signedVolume(b.mesh.positions, b.mesh.triangles);
  assert.ok(
    v > 0.6 * polyVolume(POD) && v < 1.01 * polyVolume(POD),
    `${v} vs ${polyVolume(POD)}`,
  );
});
