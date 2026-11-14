// Look sheets: a picture camera's tile keeps the picture's shape without a reference; a close-up
// by a mirrored body's name frames one copy, and "<body>:left" names a copy.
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

/** Boxes as one mesh with a region per box. */
function bodies(
  parts: {
    name: string;
    at: [number, number, number];
    size: [number, number, number];
  }[],
): Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  const region: number[] = [];
  parts.forEach((p, r) => {
    const b = box(p.size[0], p.size[1], p.size[2]);
    const o = pos.length / 3;
    for (let i = 0; i < b.positions.length; i += 3)
      pos.push(
        b.positions[i] + p.at[0],
        b.positions[i + 1] + p.at[1],
        b.positions[i + 2] + p.at[2],
      );
    for (const v of b.indices) idx.push(v + o);
    for (let t = 0; t < b.indices.length / 3; t++) region.push(r);
  });
  return {
    positions: Float32Array.from(pos),
    indices: Uint32Array.from(idx),
    region: Uint32Array.from(region),
    regionNames: parts.map((p) => p.name),
  } as Mesh;
}

const craft = bodies([
  { name: "hull:span1.top", at: [0, 0, 0], size: [1.2, 0.6, 6] },
  { name: "pod:left.span1.top", at: [2.5, 0, -1], size: [0.5, 0.5, 2] },
  { name: "pod:right.span1.top", at: [-2.5, 0, -1], size: [0.5, 0.5, 2] },
]);

test("a picture camera's tile keeps the picture's aspect without a reference", async () => {
  const camera = { fov: 30, az: 40, el: 20, distance: 14, aspect: 2 };
  const s = await studio.sheet(craft, {
    views: [{ name: "picture camera", camera }],
    tile: 800,
  });
  const t = s.tiles.find((x) => x.name === "picture camera")!;
  assert.equal(t.w, 800);
  assert.equal(t.h, 400);
});

test("a close-up by a mirrored body's name frames its left copy; <body>:right frames the other", async () => {
  const views = ["front_left"];
  const a = await studio.sheet(craft, {
    views,
    tile: 700,
    close: { region: "pod", pad: 0.1 },
  });
  assert.ok(
    a.close!.min[0] > 2 && a.close!.max[0] < 3,
    JSON.stringify(a.close),
  );
  const b = await studio.sheet(craft, {
    views,
    tile: 700,
    close: { region: "pod:right", pad: 0.1 },
  });
  assert.ok(b.close!.max[0] < -2, JSON.stringify(b.close));
  // a body across the centre is framed whole
  const c = await studio.sheet(craft, {
    views,
    tile: 700,
    close: { region: "hull" },
  });
  assert.ok(c.close!.min[0] < 0 && c.close!.max[0] > 0);
});
