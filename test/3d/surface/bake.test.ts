// Baked maps: region and face ids, position and normal, occlusion lower in a pocket than on the
// open top, curvature positive on convex edges and negative in the pocket's floor corners,
// padding past the chart borders, and every map viewable on one sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { bake, bakeLine } from "../../../src/core3d/surface/bake.ts";
import { mapSheet, uvSheet } from "../../../src/core3d/surface/sheet.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, round, soft } from "./solids.ts";

const mean = (xs: number[]) =>
  xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

test("block: ids, position, occlusion in the pocket, curvature on convex and concave edges, padding", async (t) => {
  const { mesh } = await block();
  const l = unwrap(mesh, { density: 2000 });
  const b = bake(mesh, l, { occlusion: { rays: 24 } });
  t.diagnostic(bakeLine(b));
  assert.equal(b.overlaps, 0);
  const N = b.size * b.size;
  const faceTexels = (name: string) => {
    const f = b.faceNames.indexOf(name);
    assert.ok(f >= 0, name);
    const out: number[] = [];
    for (let i = 0; i < N; i++)
      if (b.covered[i] && b.face[i] === f) out.push(i);
    return out;
  };
  const top = faceTexels("blk:base.top");
  const floor = faceTexels("pk:floor");
  assert.ok(top.length > 1000 && floor.length > 100);
  // position: the top face lies at y = 0.05, the pocket floor 8 mm lower
  for (const i of top) assert.ok(Math.abs(b.position[i * 3 + 1] - 0.05) < 1e-6);
  for (const i of floor)
    assert.ok(Math.abs(b.position[i * 3 + 1] - 0.042) < 1e-6);
  for (const i of top) assert.ok(b.normal[i * 3 + 1] > 0.999);
  // body ids: pocket and boss faces belong to their own steps here (no recipe owners given)
  assert.deepEqual(b.bodies, ["blk", "bs", "fin", "pk", "pk2"]);
  // occlusion: the pocket floor is more closed in than the open top
  const occTop = mean(top.map((i) => b.occlusion[i]));
  const occFloor = mean(floor.map((i) => b.occlusion[i]));
  assert.ok(
    occFloor < occTop - 0.15,
    `floor ${occFloor.toFixed(2)} vs top ${occTop.toFixed(2)}`,
  );
  // curvature: convex at the outer chamfers, concave where the pocket floor meets its walls
  const cham = faceTexels("fin:chamfer.blk:base.right|blk:base.top");
  assert.ok(
    mean(cham.map((i) => b.curvature[i])) > 0.4,
    "outer chamfer convex",
  );
  const fx = floor.map((i) => b.position[i * 3]),
    fz = floor.map((i) => b.position[i * 3 + 2]);
  const [x0, x1, z0, z1] = [
    Math.min(...fx),
    Math.max(...fx),
    Math.min(...fz),
    Math.max(...fz),
  ];
  const floorEdge = floor.filter((i) => {
    const x = b.position[i * 3],
      z = b.position[i * 3 + 2];
    return Math.min(x - x0, x1 - x, z - z0, z1 - z) < 0.0006;
  });
  assert.ok(floorEdge.length > 10);
  assert.ok(
    mean(floorEdge.map((i) => b.curvature[i])) < -0.3,
    "pocket floor corner concave",
  );
  const tx = top.map((i) => b.position[i * 3]),
    tz = top.map((i) => b.position[i * 3 + 2]);
  const [a0, a1, c0, c1] = [
    Math.min(...tx),
    Math.max(...tx),
    Math.min(...tz),
    Math.max(...tz),
  ];
  const middle = top.filter((i) => {
    const x = b.position[i * 3],
      z = b.position[i * 3 + 2];
    const inOuter = Math.min(x - a0, a1 - x, z - c0, c1 - z) > 0.004;
    const nearPocket =
      x > x0 - 0.004 && x < x1 + 0.004 && z > z0 - 0.004 && z < z1 + 0.004;
    return inOuter && !nearPocket;
  });
  const flat = mean(middle.map((i) => Math.abs(b.curvature[i])));
  assert.ok(
    middle.length > 100 && flat < 0.02,
    `flat inside a face: ${middle.length} texels, mean |c| ${flat}`,
  );
  // padding: texels outside the charts got values, the backdrop beyond stays empty
  let padded = 0,
    empty = 0;
  for (let i = 0; i < N; i++) {
    if (b.filled[i] && !b.covered[i]) padded++;
    if (!b.filled[i]) empty++;
  }
  assert.ok(padded > 500 && empty > 0, `${padded} padded, ${empty} empty`);
  // the sheets decode
  const sheet = decodePNG(Buffer.from(mapSheet(b)));
  assert.ok(sheet.width > 1000 && sheet.height > 700);
  const uvs = decodePNG(Buffer.from(uvSheet(l)));
  assert.ok(uvs.width >= 800);
});

test("round and soft bodies bake: every covered texel has a unit normal and a body", async () => {
  for (const f of [round, soft]) {
    const { mesh } = await f();
    const l = unwrap(mesh, { size: 256 });
    const b = bake(mesh, l, { occlusion: { rays: 8 } });
    for (let i = 0; i < b.size * b.size; i++) {
      if (!b.covered[i]) continue;
      const n = Math.hypot(
        b.normal[i * 3],
        b.normal[i * 3 + 1],
        b.normal[i * 3 + 2],
      );
      assert.ok(Math.abs(n - 1) < 1e-3);
      assert.ok(b.region[i] >= 0 && b.face[i] >= 0);
    }
  }
});

test("bake is deterministic", async () => {
  const { mesh } = await soft();
  const l = unwrap(mesh, { size: 128 });
  const a = bake(mesh, l, { occlusion: { rays: 6 } });
  const c = bake(mesh, l, { occlusion: { rays: 6 } });
  assert.deepEqual(Array.from(a.occlusion), Array.from(c.occlusion));
  assert.deepEqual(Array.from(a.curvature), Array.from(c.curvature));
});
