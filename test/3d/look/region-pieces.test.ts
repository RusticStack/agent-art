// A face cut into pieces is named `name#k`; a region with a material on it `name~material`. Flat
// colours, close-ups and marks by `name` take every piece.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import {
  regionMatches,
  regionTriangles,
  type Mesh,
} from "../../../src/core3d/look/mesh.ts";
import { box } from "./solids.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

/** Three boxes side by side along x: two pieces of one face and a pad. */
function pieces(): Mesh {
  const parts = [-0.12, 0, 0.12].map((dx) => {
    const b = box(0.1, 0.1, 0.1);
    return Array.from(b.positions, (v, i) => v + (i % 3 === 0 ? dx : 0));
  });
  const b = box(0.1, 0.1, 0.1);
  const n = b.positions.length / 3;
  const T = b.indices.length / 3;
  return {
    positions: parts.flat(),
    indices: [0, 1, 2].flatMap((k) => Array.from(b.indices, (i) => i + k * n)),
    region: [0, 1, 2].flatMap((k) => new Array(T).fill(k)),
    regionNames: ["grip:panel#1", "grip:panel#2~rubber", "pad:face"],
  };
}

test("the matcher takes a face's pieces and its material suffix", () => {
  assert.ok(regionMatches("grip:panel#2", "grip:panel"));
  assert.ok(regionMatches("grip:panel~rubber", "grip:panel"));
  assert.ok(regionMatches("grip:panel.span1", "grip:panel"));
  assert.ok(regionMatches("grip:panel", "grip"));
  assert.ok(!regionMatches("grip:panelling", "grip:panel"));
  assert.ok(!regionMatches("gripx", "grip"));
  const m = pieces();
  assert.equal(regionTriangles(m, ["grip:panel"]).length, 24);
});

test("a flat colour on a face cut into pieces colours every piece; nothing skipped", async () => {
  const m = pieces();
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    edges: false,
    flat: [{ region: "grip:panel", colour: "#d02020" }],
    close: { region: "grip:panel" },
  });
  assert.deepEqual(s.skipped, []);
  // the close-up frames both pieces: 0.22 m wide, the pad left out
  assert.ok(s.close);
  assert.ok(Math.abs(s.close.max[0] - s.close.min[0] - 0.22) < 1e-6);
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const y = Math.round(t.y + t.h / 2);
  let red = 0;
  let grey = 0;
  for (let x = t.x; x < t.x + t.w; x++) {
    const i = (y * img.width + x) * 4;
    const [r, g, b] = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
    if (r > g + 60 && r > b + 60) red++;
    else if (Math.abs(r - g) < 12 && Math.abs(g - b) < 12 && r > 60) grey++;
  }
  // both pieces red across most of the row; the pad (outside the frame) at most a sliver
  assert.ok(red > t.w * 0.6, `red ${red} of ${t.w}`);
  assert.ok(grey < t.w * 0.1, `grey ${grey}`);
});
