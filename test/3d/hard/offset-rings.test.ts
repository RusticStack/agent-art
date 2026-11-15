// A pillow made of offset rings of the outline: on sharp-cornered, concave and narrow-neck
// outlines every facet is a clean piece (no angle under half the sharpest outline corner, no
// crease fan), the middle is one flat face, rings meet where the body is narrow, and a pocket
// on the middle builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { loopArea, sweep } from "../../../src/core3d/hard/wavefront.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type V2 = [number, number];

const loop = (pts: V2[]) => ({
  start: pts[0]!,
  segments: pts.slice(1).map((p, i) => ({ to: p, name: `s${i}` })),
  close: true,
});
// a sharp tip (about 22 degrees), a concave notch and a narrow neck between two blocks
const SHARP: V2[] = [
  [0, 0],
  [0.1, 0.02],
  [0, 0.04],
];
const NOTCH: V2[] = [
  [0, 0],
  [0.06, 0],
  [0.06, 0.05],
  [0.035, 0.02],
  [0, 0.05],
];
const NECK: V2[] = [
  [0, 0],
  [0.04, 0],
  [0.04, 0.015],
  [0.06, 0.015],
  [0.06, 0],
  [0.1, 0],
  [0.1, 0.04],
  [0.06, 0.04],
  [0.06, 0.025],
  [0.04, 0.025],
  [0.04, 0.04],
  [0, 0.04],
];

function angles(poly: V2[]): number[] {
  const n = poly.length;
  return poly.map((b, i) => {
    const a = poly[(i - 1 + n) % n]!;
    const c = poly[(i + 1) % n]!;
    const u: V2 = [a[0] - b[0], a[1] - b[1]];
    const v: V2 = [c[0] - b[0], c[1] - b[1]];
    const d =
      (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v));
    return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
  });
}

test("offset rings: every facet is a clean piece and the facets tile the border", () => {
  for (const [name, pts, reach] of [
    ["sharp", SHARP, 0.006],
    ["notch", NOTCH, 0.008],
    ["neck", NECK, 0.008],
  ] as const) {
    const ccw =
      loopArea(pts as V2[]) > 0
        ? (pts as V2[])
        : (pts as V2[]).slice().reverse();
    const r = sweep(
      [{ pts: ccw, w: ccw.map(() => reach), src: ccw.map((_, i) => i) }],
      [0.25, 0.6, 1],
    );
    const least = Math.min(...angles(ccw));
    let area = r.top.reduce((a, l) => a + loopArea(l), 0);
    for (const f of r.facets) {
      const p = f.pts.map((q) => [q[0], q[1]] as V2);
      const a = loopArea(p);
      assert.ok(a > -1e-15, `${name}: a facet turned over (${a})`);
      area += a;
      if (a < 1e-12) continue;
      // facets keep at least half the sharpest outline corner: no sliver fans
      const lone = Math.min(
        ...angles(
          p.filter(
            (q, i) =>
              Math.hypot(
                q[0] - p[(i + 1) % p.length]![0],
                q[1] - p[(i + 1) % p.length]![1],
              ) > 1e-9,
          ),
        ),
      );
      assert.ok(
        lone >= least / 2 - 1,
        `${name}: a facet angle of ${lone.toFixed(1)} deg (sharpest corner ${least.toFixed(1)})`,
      );
    }
    assert.ok(
      Math.abs(area - loopArea(ccw)) < 1e-10,
      `${name}: facets and middle cover the outline`,
    );
    if (name === "neck")
      assert.equal(r.top.length, 2, "the rings meet in the neck: two middles");
  }
});

for (const [name, pts] of [
  ["sharp", SHARP],
  ["notch", NOTCH],
  ["neck", NECK],
] as const)
  test(`pillow on a ${name} outline: one closed valid solid, the middle one flat face per piece`, () => {
    const p = buildProfile(cad, "g", {
      outline: loop(pts as V2[]),
      plane: "left",
      width: 0.024,
      across: { pillow: { edge: 0.012, reach: 0.006, steps: 3 } },
    } as unknown as ProfileSpec);
    const m = p.measure();
    assert.ok(m.closed && m.solids === 1 && cad.isValid(p.shape));
    const mids = p.faces({}).items.filter((f) => f.base === "g:side_left");
    assert.equal(mids.length, name === "neck" ? 2 : 1);
    // the middle is flat: every point of it lies at half the width
    for (const f of mids) {
      const b = p.bounds(f.name);
      assert.ok(
        Math.abs(b.min[0] - 0.012) < 1e-7 && Math.abs(b.max[0] - 0.012) < 1e-7,
      );
    }
    const line = refLines(p).join(" ");
    assert.match(line, /in 3 round step\(s\) of offset rings/);
    assert.match(
      line,
      new RegExp(`The middle g:side_left is ${name === "neck" ? 2 : 1} face`),
    );
    p.dispose();
  });

test("pillow: a pocket on the middle face builds", async () => {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "g",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: {
        outline: loop(NOTCH),
        plane: "left",
        width: 0.024,
        across: { pillow: { edge: 0.012, reach: 0.006 } },
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "pk",
      kind: "pocket",
      solid: "w",
      stage: "features",
      params: {
        face: "g:side_left",
        at: [{ rel: "offset_from", point: [0.012, 0.01, -0.015], by: [0, 0] }],
        outline: { rounded: [0.012, 0.006, 0.002] },
        depth: 0.001,
      } as unknown as JsonObject,
      inputs: ["g"],
      names: [],
    },
  ] as never).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("pk") as Part;
  assert.ok(p.measure().closed);
  assert.ok(p.names().some((n) => n.startsWith("pk:floor")));
});
