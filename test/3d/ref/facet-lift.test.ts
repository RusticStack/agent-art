// A facet graph lifted as a whole: edges labelled along the axes from the camera, seeds only where
// the graph agrees with the mirror, the rest through edges and faces with every extra constraint a
// check, and the mirrored copy's graph merged in (outer side, top and inner side). Generated scene:
// the near pod shows its top and outer side, the far pod its top and inner side.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import { polyVolume } from "../soft/polyhedra.ts";
import { B, POD, podScene } from "./podscene.ts";

type V3 = [number, number, number];

/** A pod's box on the picture (the far pod when mirrored), grown by `pad` px. */
function podRect(mirror: boolean, pad = 14): number[] {
  const P = Object.values(POD.corners).map((p) =>
    projectB(B, [mirror ? -p[0] : p[0], p[1], p[2]])!,
  );
  const xs = P.map((p) => p[0]);
  const ys = P.map((p) => p[1]);
  const x0 = Math.round(Math.min(...xs) - pad);
  const y0 = Math.round(Math.min(...ys) - pad);
  return [
    x0,
    y0,
    Math.round(Math.max(...xs) + pad) - x0,
    Math.round(Math.max(...ys) + pad) - y0,
  ];
}

// the pod's corners in the solved frame (origin at the hull's rear top centre)
const TRUTH: V3[] = Object.values(POD.corners).map((p) => [
  p[0],
  p[1] - 0.5,
  p[2] + 3,
]);
const miss = (p: V3) =>
  Math.min(
    ...TRUTH.map((q) =>
      Math.hypot(Math.abs(p[0]) - q[0], p[1] - q[1], p[2] - q[2]),
    ),
  );
const lifted = (lines: string[]) =>
  lines
    .map((l) => /^(\S+) \[([^\]]+)\] m/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1], at: m[2].split(",").map(Number) as V3 }));

async function scene() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "facet-lift-"));
  const state = await podScene(dir);
  await run(state, { op: "lines" });
  // the far pod: line 12 is the shadow border under it; its inner vertical edge stops short
  // numbers in a call refer to the last picture: the join is read after the drop's picture
  await run(state, {
    op: "facets",
    part: "podfar",
    rect: podRect(true),
    drop_lines: [12],
  });
  const far = await run(state, {
    op: "facets",
    part: "podfar",
    join: [["c10", "c12"]],
  });
  assert.equal(far.ok, true, JSON.stringify(far));
  assert.equal(far.dangling, undefined, String(far.dangling));
  return state;
}

test("edges are labelled along z, x, y or free from the camera; a stated label wins", async () => {
  const state = await scene();
  const g = await run(state, {
    op: "facets",
    part: "pod",
    rect: podRect(false),
  });
  assert.equal(g.ok, true, JSON.stringify(g));
  const edges = String(g.edges).split(", ");
  // the pod's long edges run along z; its front ring has edges along x and y
  assert.ok(edges.filter((e) => / z /.test(e)).length >= 4, String(g.edges));
  assert.ok(
    edges.some((e) => / x /.test(e)),
    String(g.edges),
  );
  assert.ok(
    edges.some((e) => / y /.test(e)),
    String(g.edges),
  );
  const z = edges.find((e) => / z /.test(e))!.split(" ")[0];
  const s = await run(state, {
    op: "facets",
    part: "pod",
    labels: { [z]: "free" },
  });
  assert.match(
    String(s.edges),
    new RegExp(`${z} free \\([xyz] [0-9.]+\\) stated`),
  );
  const c = await run(state, {
    op: "facets",
    part: "pod",
    labels: { [z]: null },
  });
  assert.match(String(c.edges), new RegExp(`${z} z [0-9.]+(,|$)`));
  assert.ok(fs.existsSync(String(g.picture)));
});

test("seeds are only pairs the graph agrees with; the rest follows through edges and faces, every corner within 3 cm", async () => {
  const state = await scene();
  const r = await run(state, {
    op: "facets",
    part: "pod",
    rect: podRect(false),
    drop_lines: [15],
    twin_part: "podfar",
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const seeds = r.seeds as string[];
  assert.ok(seeds.length >= 3, seeds.join("\n"));
  for (const s of seeds)
    assert.match(s, /neighbour edges match after mirroring/);
  // the outer side of the near pod and the inner side of the far pod lie on the same twin lines:
  // such pairs are not seeds, with the reason
  const not = (r.not_seeds ?? []) as string[];
  assert.ok(
    not.some((s) =>
      /disagrees with the other seeds|neighbour edges match/.test(s),
    ),
    not.join("\n"),
  );
  const pts = lifted(r.corners as string[]);
  assert.equal(pts.length, (r.corners as string[]).length, String(r.lift));
  for (const p of pts)
    assert.ok(miss(p.at) < 0.03, `${p.name} is ${miss(p.at).toFixed(3)} m off`);
  assert.match(String(r.lift), / 0 over /);
  assert.ok(
    (r.corners as string[]).some((c) =>
      /along [xyz] from|on \S+'s plane|twin of/.test(c),
    ),
  );
});

test("a wrong stated label shows as bad checks round it, named as the likely wrong assumption", async () => {
  const state = await scene();
  const r0 = await run(state, {
    op: "facets",
    part: "pod",
    rect: podRect(false),
    drop_lines: [15],
    twin_part: "podfar",
  });
  // state a z edge to run along x
  const z = String(r0.edges)
    .split(", ")
    .find((e) => / z /.test(e))!
    .split(" ")[0];
  const r = await run(state, {
    op: "facets",
    part: "pod",
    labels: { [z]: "x" },
  });
  assert.ok(r.bad_checks, JSON.stringify(r.lift));
  assert.ok(
    (r.clusters as string[]).some((c) => c.includes(`${z} along x`)),
    (r.clusters as string[]).join("\n"),
  );
});

test("a busy region keeps its strongest lines and offers the weaker ones by number", async () => {
  const state = await scene();
  const r = await run(state, {
    op: "facets",
    part: "pod",
    rect: podRect(false),
    max_lines: 6,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.line_choice), /kept the 6 strongest of \d+ lines/);
  const weaker = String(r.weaker_lines);
  const n = Number(/(\d+)/.exec(weaker)?.[1]);
  assert.ok(Number.isFinite(n), weaker);
  // a weaker line added by number joins the graph
  const a = await run(state, { op: "facets", part: "pod", add_lines: [n] });
  assert.match(String(a.line_choice), /kept the 7 strongest/);
  const all = await run(state, { op: "facets", part: "pod", max_lines: 99 });
  assert.equal(all.line_choice, undefined);
});

test("the far copy mirrored and merged: top seen in both agrees, inner side added, the body closes", async () => {
  const state = await scene();
  await run(state, {
    op: "facets",
    part: "pod",
    rect: podRect(false),
    drop_lines: [15],
    twin_part: "podfar",
  });
  const a = await run(state, { op: "facets", part: "pod", accept: true });
  assert.equal(a.ok, true, JSON.stringify(a));
  const m =
    /faces seen in both disagree by (\S+) ([0-9.]+) m median, ([0-9.]+) m worst/.exec(
      String(a.merged),
    );
  assert.ok(m, String(a.merged));
  assert.ok(Number(m[3]) < 0.02, String(a.merged));
  assert.match(String(a.merged), /[1-9]\d* faces from the far side/);
  const body = JSON.parse(fs.readFileSync(String(a.file), "utf8")).facets.pod;
  for (const [n, p] of Object.entries(body.corners as Record<string, V3>))
    assert.ok(miss(p) < 0.03, `${n} is ${miss(p).toFixed(3)} m off`);
  const b = buildFacets("pod", { ...body, close: "hull_of_open_border" });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const v = signedVolume(b.mesh.positions, b.mesh.triangles);
  // only the belly and the lower rear are hidden in both copies now
  assert.ok(
    v > 0.85 * polyVolume(POD) && v < 1.01 * polyVolume(POD),
    `${v} vs ${polyVolume(POD)}`,
  );
});
