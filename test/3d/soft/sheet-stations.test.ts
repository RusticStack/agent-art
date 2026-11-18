// Sheets with one station: a pointed outline (no width at its base and its tip) laid with one
// station had no triangles; the leaflets or blade vanished without a word. One station still lays
// a pointed blade (two stations are used) and the reply says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSheets } from "../../../src/core3d/soft/sheet.ts";

test("pointed leaflets with one station are still laid, and the reply says why", () => {
  const r = buildSheets("n", {
    length: 0.12,
    width: 0.004,
    stations: 2,
    leaflets: {
      count: 6,
      length: 0.04,
      width: 0.12,
      shape: "lance",
      stations: 1,
    },
  });
  const m = /leaflets (\d+) = (\d+) x (\d+)/.exec(r.report.join("\n"));
  assert.ok(m, r.report.join("\n"));
  assert.equal(Number(m[2]), 12);
  assert.ok(Number(m[3]) > 0, `leaflets laid with ${m[3]} triangles each`);
  assert.match(
    r.report.join("\n"),
    /pointed at both ends: laid with 2 stations/,
  );
});

test("a pointed blade with one station keeps its triangles", () => {
  const r = buildSheets("g", {
    length: 0.3,
    width: 0.02,
    shape: "lance",
    stations: 1,
  });
  assert.ok(r.mesh.triangles.length / 3 > 0);
});

test("a blade with a broad base and one station is laid as stated", () => {
  const r = buildSheets("s", {
    length: 0.3,
    width: 0.02,
    shape: "strap",
    stations: 1,
  });
  assert.doesNotMatch(r.report.join("\n"), /laid with 2 stations/);
  assert.ok(r.mesh.triangles.length / 3 > 0);
});
