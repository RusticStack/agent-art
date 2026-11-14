// Candidates on soft-shaded facets: on a low-contrast render with grain and dark spots, suggest
// with kind "facets" finds the visible facet borders as straight lines (85 % of their length
// within 2 px) with few false long lines; the corner finder alone finds far less.
import { test } from "node:test";
import assert from "node:assert/strict";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { suggest } from "../../../src/core3d/ref/suggest.ts";
import type { Raster } from "../../../src/core3d/backends/picture.ts";
import {
  compareCreases,
  type PictureLine,
} from "../../../src/core3d/compare/creases.ts";
import { hullMesh, renderFlat } from "./hull.ts";

const W = 1000;
const H = 600;
const B = camBasis(
  { az: 35, el: 22, roll: 0, distance: 10, fov: 35, sx: 0, sy: 0 },
  [0, 0, 0],
  W,
  H,
);
const truth = hullMesh();

function measure(lines: PictureLine[]) {
  const c = compareCreases(truth, B, W, H, lines, {
    near_px: 2,
    angle_deg: 6,
  });
  const cr = c.pieces.filter((p) => p.kind === "crease" && p.lengthPx >= 30);
  const all = cr.reduce((a, p) => a + p.lengthPx, 0);
  const on = cr.reduce((a, p) => a + p.lengthPx * p.covered, 0);
  // a false long line: inside the silhouette, 40 px or more, on no crease or outline
  const falseLong = c.lines.filter(
    (l) => l.inside && l.lengthPx >= 40 && l.covered < 0.3,
  ).length;
  return { share: on / all, falseLong, reply: c.reply };
}

const asLines = (r: ReturnType<typeof suggest>): PictureLine[] =>
  r.edges.map((e) => ({ name: `edge ${e.n}`, a: e.a, b: e.b }));

test("facets on a low-contrast grainy render: 85 % of border length within 2 px, few false long lines", (t) => {
  const raster = {
    width: W,
    height: H,
    channels: 3,
    data: renderFlat(truth, B, W, H, {
      contrast: 0.5,
      grain: 6,
      spots: 25,
      seed: 3,
    }),
  } as Raster;
  const f = suggest(raster, undefined, {
    max: 300,
    kind: "facets",
    sensitivity: 2,
    min_length: 20,
  });
  const m = measure(asLines(f));
  assert.ok(
    m.share >= 0.85,
    `${(m.share * 100).toFixed(0)} %\n${m.reply.join("\n")}`,
  );
  assert.ok(
    m.falseLong < 5,
    `${m.falseLong} false long lines\n${m.reply.join("\n")}`,
  );
  const c = suggest(raster, undefined, { max: 300 });
  const mc = measure(asLines(c));
  assert.ok(mc.share < m.share, `corners ${mc.share} vs facets ${m.share}`);
  t.diagnostic(
    `facets: ${(m.share * 100).toFixed(0)} % of crease length within 2 px, ${m.falseLong} false long lines; corners only: ${(mc.share * 100).toFixed(0)} %`,
  );
});
