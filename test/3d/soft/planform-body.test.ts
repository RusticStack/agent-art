// The planform body: one skin for hull, wings and pods from one plan outline and span stations,
// on a generated blended craft (truth stated by functions, rendered, traced back by its masks).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform, chordsAt } from "../../../src/core3d/soft/planform.ts";
import { spanBlend } from "../../../src/core3d/soft/planform-field.ts";
import { clipHalf } from "../../../src/core3d/soft/planform-mesh.ts";
import type { References, RefOutline } from "../../../src/core3d/ref/refset.ts";
import {
  PLAN_HALF,
  TRUE,
  planformReferences,
  planformSpec,
} from "./planformcraft.ts";
import { handTracedRefs } from "../ref/noisytrace.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "planform-"));
let cached: References | null = null;
const refs = () => (cached ??= planformReferences(dir()).refs);

const regionVerts = (
  m: {
    positions: Float64Array;
    triangles: Uint32Array;
    region: Uint32Array;
    regions: { name: string }[];
  },
  name: string,
) => {
  const ids = new Set<number>();
  const want = m.regions.findIndex((r) => r.name === name);
  for (let t = 0; t < m.region.length; t++)
    if (m.region[t] === want)
      for (let k = 0; k < 3; k++) ids.add(m.triangles[t * 3 + k]);
  return [...ids].map((v) => [
    m.positions[v * 3],
    m.positions[v * 3 + 1],
    m.positions[v * 3 + 2],
  ]);
};

test("span blend: flat holds the level, crease kinks, smooth does not overshoot", () => {
  const xs = [0, 1, 2];
  const vs = [1, 0.2, 0.8];
  for (let x = 0; x <= 2; x += 0.05) {
    const v = spanBlend(xs, vs, ["smooth", "smooth", "smooth"], x);
    assert.ok(v >= 0.2 - 1e-9 && v <= 1 + 1e-9, `no overshoot at ${x}: ${v}`);
  }
  // flat at the last station: level there
  const a = spanBlend(xs, vs, ["smooth", "smooth", "flat"], 1.99);
  assert.ok(Math.abs(a - 0.8) < 1e-3);
  // crease at the middle: slopes either side are the secants
  const l = spanBlend(xs, vs, ["smooth", "crease", "smooth"], 0.999);
  const r = spanBlend(xs, vs, ["smooth", "crease", "smooth"], 1.001);
  assert.ok(
    (0.2 - l) / 0.001 < -0.5 && (r - 0.2) / 0.001 > 0.5,
    "a kink at the crease station",
  );
});

test("the generated blended craft: one valid skin on its plan, profiles and front/rear envelope", () => {
  const b = buildPlanform("body", planformSpec() as never, { refs: refs() });
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const g = Object.fromEntries(b.planform.checks.map((c) => [c.view, c]));
  assert.ok(
    g.top.median_m <= 0.02 && g.top.overlap >= 0.98,
    `top ${g.top.median_m} ${g.top.overlap}`,
  );
  assert.ok(
    g.front.median_m <= 0.02 && g.front.overlap >= 0.93,
    `front ${g.front.median_m} ${g.front.overlap}`,
  );
  assert.ok(g.back.median_m <= 0.02, `back ${g.back.median_m}`);
  assert.ok(g.left.median_m <= 0.02, `left ${g.left.median_m}`);
  const hull = b.planform.stations.find((s) => s.name === "s0")!;
  assert.ok(hull.median <= 0.02, `hull section ${hull.median}`);
  assert.match(
    b.report.join("\n"),
    /views: the upper and lower envelope across the span from front_all and back_all/,
  );
  assert.match(b.report.join("\n"), /front and rear outlines agree/);
  // the notch between hull and pod ahead of the wing stays open: no vertex there
  const P = b.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    // ahead of the wing's leading edge (from [0.85, 0.9] to [2.5, -0.6]) and behind the pod's front
    const x = Math.abs(P[i]);
    const le = 0.9 - ((x - 0.85) / 1.65) * 1.5;
    const inNotch = x > 1.3 && x < 2.3 && P[i + 2] > le + 0.1 && P[i + 2] < 1.1;
    assert.ok(!inNotch, `vertex in the notch at ${P[i]}, ${P[i + 2]}`);
  }
  // one span crosses two chords (the hull's bulge and the wing)
  assert.equal(chordsAt(clipHalf(PLAN_HALF), 0.9).length, 2);
});

test("cut ends are one flat face with a recess; the rim is sharp", () => {
  const b = buildPlanform("body", planformSpec() as never, { refs: refs() });
  const front = regionVerts(b.mesh, "body:cut.pod_front");
  assert.ok(front.length > 8);
  const zs = front.map((p) => p[2]);
  const top = Math.max(...zs);
  assert.ok(Math.abs(top - 1.2) < 0.02, `face at z ${top}`);
  // two planes only: the face and the recess floor 0.08 m in
  for (const z of zs)
    assert.ok(
      Math.abs(z - top) < 1e-6 || Math.abs(z - (top - 0.08)) < 1e-6,
      `z ${z}`,
    );
  const rear = regionVerts(b.mesh, "body:cut.pod_rear");
  const zr = rear.map((p) => p[2]);
  assert.ok(Math.max(...zr) - Math.min(...zr) < 0.02, "the rear cut is flat");
  // the rear face keeps the pod's full section (0.2 to about -0.55 m), not a lip
  const yr = rear.map((p) => p[1]);
  assert.ok(Math.max(...yr) > 0.15, `rear face top ${Math.max(...yr)}`);
  assert.ok(Math.min(...yr) < -0.45, `rear face bottom ${Math.min(...yr)}`);
  const h = b.planform.heights(3, -2.8);
  assert.ok(h.top - h.bot > 0.6, `section at the cut ${h.top - h.bot}`);
  assert.ok(b.mesh.hardEdges.length > 0);
});

test("creases, ridges and the spine are kept as edges and raise the skin", () => {
  const b = buildPlanform("body", planformSpec() as never, { refs: refs() });
  const names = b.lines.map((l) => l.name);
  assert.ok(
    names.includes("body:crease.root_l") &&
      names.includes("body:crease.root_r"),
  );
  // the spine's top follows the hull profile's top
  const spine = regionVerts(b.mesh, "body:spine.spine");
  assert.ok(spine.length > 4);
  const at0 = spine.filter((p) => Math.abs(p[2]) < 0.3).map((p) => p[1]);
  assert.ok(
    Math.abs(Math.max(...at0) - TRUE.hullTop(0) - 0.12) < 0.04,
    `spine top ${Math.max(...at0)}`,
  );
});

test("facets: long flat panels, fewer triangles, no slivers below the stated angle in plan", () => {
  const smooth = buildPlanform("body", planformSpec() as never, {
    refs: refs(),
  });
  const f = buildPlanform("body", planformSpec({ size: 0.25 }) as never, {
    refs: refs(),
  });
  assert.ok(f.mesh.check?.ok, f.report[0]);
  assert.ok(
    f.planform.triangles * 3 < smooth.planform.triangles,
    `${f.planform.triangles} vs ${smooth.planform.triangles}`,
  );
  assert.ok(f.planform.faces < f.planform.triangles);
  assert.match(f.report[0], /flat faces \(facets: least size 0.25 m/);
  const g = Object.fromEntries(f.planform.checks.map((c) => [c.view, c]));
  assert.ok(g.top.median_m <= 0.02 && g.front.median_m <= 0.03);
});

test("hand traced outlines with pixel noise rebuild within a few centimetres", () => {
  const traced = handTracedRefs(refs(), 7);
  const b = buildPlanform(
    "body",
    { ...planformSpec({ size: 0.25 }), fair: false } as never,
    { refs: traced },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  for (const c of b.planform.checks)
    assert.ok(c.median_m <= 0.03, `${c.view} ${c.median_m}`);
});

test("views that disagree: both gaps stated, the mean taken, a compromise proposed", () => {
  const r = refs();
  const back = r.outlines.find((o) => o.name === "back_all")!;
  // the rear outline 20 px (0.2 m) lower
  const moved: RefOutline = {
    ...back,
    segments_px: back.segments_px.map((s) =>
      s.map((v, i) => (i % 2 ? v + 20 : v)),
    ),
    bounds_px: [
      back.bounds_px[0],
      back.bounds_px[1] + 20,
      back.bounds_px[2],
      back.bounds_px[3],
    ],
  };
  const r2 = {
    ...r,
    outlines: r.outlines.map((o) => (o === back ? moved : o)),
  };
  const b = buildPlanform("body", planformSpec() as never, { refs: r2 });
  const text = b.report.join("\n");
  assert.match(
    text,
    /front \(front_all\) and rear \(back_all\) outlines disagree by up to 0\.2/,
  );
  // a pod profile held against the views: the side profile wins there
  const held = planformSpec() as ReturnType<typeof planformSpec>;
  (held.span[2] as Record<string, unknown>).views = 0;
  const lifted = {
    ...r,
    outlines: r.outlines.map((o) =>
      o.name === "left_pod"
        ? {
            ...o,
            segments_px: o.segments_px.map((s) =>
              s.map((v, i) => (i % 2 ? v - 15 : v)),
            ),
          }
        : o,
    ),
  };
  const h = buildPlanform("body", held as never, { refs: lifted });
  assert.match(
    h.report.join("\n"),
    /station top_pod at x [\d.]+ m: the side profile left_pod has top .* compromise: "views": 0.5/,
  );
  const pod = h.planform.stations.find((s) => s.name === "top_pod")!;
  assert.ok(pod.median < 0.02, `held pod section ${pod.median}`);
});

test("a planform without stations says what to state", () => {
  assert.throws(
    () =>
      buildPlanform("body", { plan: "top_all", span: [] } as never, {
        refs: refs(),
      }),
    /span stations: a lengthwise profile/,
  );
});
