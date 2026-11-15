// A pillowed profile: one outline (grip, strut and foot with concave fillets) made one closed
// solid whose thickness falls from the middle to the outline in flat steps, thinner where the
// swell says, with the reach reduced where the body is narrow; the middle keeps the flat sides'
// names so a feature lands on it.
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
import { triangulate } from "../../../src/core3d/hard/shaped.ts";
import { sweep } from "../../../src/core3d/hard/wavefront.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const PIECE = {
  start: [0, 0],
  segments: [
    { to: [0.032, 0], name: "top" },
    { to: [0.05, -0.035], name: "back" },
    { to: [0.2, -0.05], name: "strut_top" },
    { to: [0.2, -0.066], name: "strut_end" },
    { to: [0.075, -0.08], name: "strut_low" },
    { to: [0.055, -0.1], name: "foot_back" },
    { to: [0.02, -0.108], name: "foot_low" },
    { to: [0.012, -0.098], name: "toe" },
  ],
  close: true,
  corners: [
    { at: "back", fillet: 0.015 },
    { at: "strut_low", fillet: 0.008 },
  ],
};
const make = (extra: Partial<ProfileSpec>) =>
  buildProfile(cad, "g", {
    outline: PIECE,
    plane: "left",
    width: 0.03,
    across: { pillow: { edge: 0.016, reach: 0.009 } },
    ...extra,
  } as unknown as ProfileSpec);

/** Thickness across x at a point (u, v) of the left plane: a thin rod through the part. */
function thickAt(p: Part, u: number, v: number): number {
  const rod = Part.extrude(cad, {
    id: "rod",
    section: {
      start: [-0.0002, -0.0002],
      segments: [
        { to: [0.0002, -0.0002] },
        { to: [0.0002, 0.0002] },
        { to: [-0.0002, 0.0002] },
      ],
      close: true,
      frame: { origin: [-0.05, v, -u], xDir: [0, 0, 1], normal: [1, 0, 0] },
    } as never,
    distance: 0.1,
  });
  const c = p.copy();
  c.intersect(rod);
  const b = cad.bounds(c.shape, true);
  c.dispose();
  return b.max[0] - b.min[0];
}

test("pillow: one closed solid, thickest in the middle, falling to the edge thickness at the outline", () => {
  const p = make({});
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, "one closed solid");
  assert.ok(cad.isValid(p.shape));
  // the grip's middle is the full width, near the outline it is thinner
  assert.ok(
    Math.abs(thickAt(p, 0.025, -0.05) - 0.03) < 1e-4,
    `middle ${thickAt(p, 0.025, -0.05)}`,
  );
  const nearEdge = thickAt(p, 0.0075, -0.05);
  assert.ok(
    nearEdge < 0.026 && nearEdge > 0.016,
    `near the front edge ${nearEdge}`,
  );
  const names = new Set(p.faces({}).items.map((f) => f.base));
  for (const n of [
    "g:side_left",
    "g:side_right",
    "g:pillow_left",
    "g:pillow_right",
    "g:back.fillet",
    "g:strut_top",
  ])
    assert.ok(names.has(n), `${n} in ${[...names].join(", ")}`);
  // the middle of a body with no swell is one flat face each side
  assert.equal(
    p.faces({}).items.filter((f) => f.base === "g:side_left").length,
    1,
  );
  const line = refLines(p).join(" ");
  assert.match(
    line,
    /pillow: thickness 0\.03 m in the middle, 0\.016 m at the outline; falls over 0\.009 m .*3 round step/,
  );
  // the strut is narrower than twice the reach: its rings meet, the middle is the grip's
  assert.match(
    line,
    /The middle g:side_left is 1 face\(s\) \(\d+ % of the outline's area\)/,
  );
  p.dispose();
});

test("pillow with a swell: the strut thinner than the grip, blended, its edges scaled with it", () => {
  const p = make({
    swell: [
      { at: 0.04, width: 0.03 },
      { at: 0.1, width: 0.016 },
    ],
  });
  assert.ok(p.measure().closed);
  const grip = thickAt(p, 0.025, -0.05);
  const strut = thickAt(p, 0.15, -0.058);
  const between = thickAt(p, 0.07, -0.058);
  assert.ok(Math.abs(grip - 0.03) < 3e-4, `grip ${grip}`);
  assert.ok(strut < 0.0165 && strut > 0.012, `strut ${strut}`);
  assert.ok(between < grip && between > strut, `blend ${between}`);
  assert.match(
    refLines(p).join(" "),
    /thickness 0\.03 m to 0\.016 m in the middle/,
  );
  p.dispose();
});

test("pillow: reach by stations and a straight curve; bad values are refused with the call that works", () => {
  const p = make({
    across: {
      pillow: {
        edge: 0.012,
        reach: [
          { at: 0.02, reach: 0.01 },
          { at: 0.12, reach: 0.004 },
        ],
        curve: "line",
        steps: 2,
      },
    } as never,
  });
  assert.ok(p.measure().closed);
  assert.match(refLines(p).join(" "), /in 2 line step/);
  p.dispose();
  assert.throws(
    () => make({ across: { pillow: { edge: 0.04, reach: 0.005 } } as never }),
    /pillow edge 0\.04 m is not between 0 and the width/,
  );
  // a hole takes the pillow on its own edge too
  const h = make({
    across: { pillow: { edge: 0.01, reach: 0.003 } } as never,
    holes: [{ circle: { center: [0.025, -0.05], radius: 0.004 } }],
  } as never);
  assert.ok(h.measure().closed && cad.isValid(h.shape));
  assert.ok(h.faces({}).items.some((f) => f.base === "g:hole0"));
  h.dispose();
});

test("offset rings in a bar narrower than twice the reach meet; triangulate covers a polygon", () => {
  const sq: [number, number][] = [
    [0, 0],
    [0.01, 0],
    [0.01, 0.004],
    [0, 0.004],
  ];
  const f = sweep(
    [{ pts: sq, w: [0.01, 0.01, 0.01, 0.01], src: [0, 1, 2, 3] }],
    [0.5, 1],
  );
  assert.equal(f.top.length, 0, "no middle left in a 4 mm bar");
  assert.ok(f.events >= 1);
  const L: [number, number][] = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
  ];
  const tris = triangulate(L);
  assert.equal(tris.length, 4);
  const area = tris.reduce((a, [i, j, k]) => {
    const [p, q, r] = [L[i]!, L[j]!, L[k]!];
    return (
      a + ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2
    );
  }, 0);
  assert.ok(Math.abs(area - 3) < 1e-12, `area ${area}`);
  // points in a line on a side (a split edge): no triangle of three points in a line
  const R: [number, number][] = [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [3, 1],
    [0, 1],
  ];
  for (const [i, j, k] of triangulate(R)) {
    const [p, q, r] = [R[i]!, R[j]!, R[k]!];
    const a = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    assert.ok(Math.abs(a) > 1e-9, `flat triangle ${i} ${j} ${k}`);
  }
});

test("pillow in a document: a pocket on the middle face; one closed solid", async () => {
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
        outline: PIECE,
        plane: "left",
        width: 0.03,
        across: { pillow: { edge: 0.016, reach: 0.008 } },
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "panel",
      kind: "pocket",
      solid: "w",
      stage: "features",
      params: {
        face: "g:side_left",
        at: [
          { rel: "offset_from", point: [0.0151, -0.05, -0.025], by: [0, 0] },
        ],
        outline: { rounded: [0.012, 0.03, 0.003] },
        depth: 0.001,
      } as unknown as JsonObject,
      inputs: ["g"],
      names: [],
    },
  ] as never).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("panel") as Part;
  assert.ok(p.measure().closed);
  assert.ok(p.names().some((n) => n.startsWith("panel:floor")));
});
