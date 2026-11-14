// Sheets that do not stop on a wrong name: a close-up on a region that does not exist is skipped
// and named, and the sheet is still made; bodies or regions carry a stated flat colour.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import { box } from "./solids.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

function two(): Mesh {
  const a = box(0.1, 0.1, 0.1);
  const b = box(0.1, 0.1, 0.1);
  const positions = [
    ...Array.from(a.positions, (v, i) => v + (i % 3 === 0 ? -0.1 : 0)),
    ...Array.from(b.positions, (v, i) => v + (i % 3 === 0 ? 0.1 : 0)),
  ];
  const n = a.positions.length / 3;
  const indices = [...a.indices, ...Array.from(b.indices, (i) => i + n)];
  const region = [
    ...new Array(a.indices.length / 3).fill(0),
    ...new Array(b.indices.length / 3).fill(1),
  ];
  return { positions, indices, region, regionNames: ["hull:body", "pod:left"] };
}

test("a close-up on a missing region is skipped and named; the sheet is still made", async () => {
  const m = two();
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    close: { region: ["pod", "canopy"] },
  });
  assert.ok(s.png.length > 1000);
  assert.ok(s.close, "the found name is still framed");
  assert.equal(s.skipped.length, 1);
  assert.match(
    s.skipped[0],
    /^close canopy: no region of that name \(regions: hull:body, pod:left\)/,
  );
  const t = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    close: { region: "canopy" },
  });
  assert.equal(t.close, null);
  assert.match(t.skipped[0], /^close canopy/);
});

test("a body in a stated flat colour, the rest clay; a wrong name is skipped", async () => {
  const m = two();
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    edges: false,
    flat: [
      { region: "pod", colour: "#d02020" },
      { region: "wing", colour: [0, 0, 1] },
    ],
  });
  assert.deepEqual(
    s.skipped.map((x) => x.split(":")[0]),
    ["flat wing"],
  );
  const tile = s.tiles[0];
  const y = Math.round(tile.y + tile.h / 2);
  // the front view looks along -z: +x (the pod) is on the picture's left
  const img = await studio.decode(s.png);
  const row: number[][] = [];
  for (let x = tile.x; x < tile.x + tile.w; x += 10) {
    const i = (y * img.width + x) * 4;
    row.push([img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]]);
  }
  const red = row.filter((p) => p[0] > p[1] + 60 && p[0] > p[2] + 60).length;
  const grey = row.filter(
    (p) =>
      Math.abs(p[0] - p[1]) < 12 && Math.abs(p[1] - p[2]) < 12 && p[0] > 60,
  ).length;
  assert.ok(red >= 5, `red pixels ${red}`);
  assert.ok(grey >= 5, `grey pixels ${grey}`);
  await assert.rejects(
    studio.sheet(m, { flat: [{ region: "pod", colour: "reddish" }] }),
    /colour "reddish" must be/,
  );
});
