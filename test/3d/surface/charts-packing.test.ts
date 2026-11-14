// Charts and packing: a finish strip unfolds beside a face it runs along (no chart of its own), a
// small feature is one chart, an arc is straightened into a band within the stated stretch, the
// skyline packer fills (quarter turns allowed), the raster packer puts small charts into the holes
// of large ones, and every chart keeps the margin from every other.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { cover } from "../../../src/core3d/surface/raster.ts";
import { packRaster, packSkyline } from "../../../src/core3d/surface/pack.ts";
import {
  isStripName,
  unwrap,
  unwrapLine,
} from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

test("finish strips join the chart of a face they run along: fewer charts, no overlap, no stretch", async (t) => {
  const { mesh } = await block();
  const apart = unwrap(mesh, { density: 2000, join: false, small: 0 });
  const joined = unwrap(mesh, { density: 2000, small: 0 });
  const strips = mesh.regions.filter((r) => isStripName(r.name)).length;
  assert.ok(strips >= 10, `${strips} finish strips on the block`);
  assert.ok(
    joined.stats.joined >= strips * 0.6,
    `${joined.stats.joined} of ${strips} strips joined`,
  );
  assert.ok(
    joined.charts.length <= apart.charts.length - joined.stats.joined * 0.6,
    `${joined.charts.length} charts against ${apart.charts.length}`,
  );
  // a joined strip lies in a chart whose first region is a face, not a strip
  for (const c of joined.charts) {
    const base = mesh.regions[c.region].name;
    for (let tt = 0; tt < joined.chartOf.length; tt++) {
      if (joined.chartOf[tt] !== c.id) continue;
      const n = mesh.regions[mesh.region[tt]].name;
      if (n !== base) assert.ok(isStripName(n), `${n} in the chart of ${base}`);
    }
  }
  assert.ok(joined.stats.worstStretch < 1.03, unwrapLine(joined));
  assert.equal(cover(joined).overlaps, 0);
  assert.match(unwrapLine(joined), /finish strips joined to their faces/);
  t.diagnostic(`apart: ${unwrapLine(apart)}`);
  t.diagnostic(`joined: ${unwrapLine(joined)}`);
});

test("a small feature is one chart: the boss with its chamfer", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, { density: 2000, small: 0.02 });
  const charts = new Set<number>();
  for (let tt = 0; tt < l.chartOf.length; tt++) {
    const n = mesh.regions[mesh.region[tt]].name;
    if (n.startsWith("bs:") || /\.bs:/.test(n)) charts.add(l.chartOf[tt]);
  }
  assert.equal(charts.size, 1, `boss in ${charts.size} charts`);
  assert.equal(cover(l).overlaps, 0);
});

/** A cone wall (frustum), radii 30 and 40 mm, 10 mm along the axis, in one region. */
function frustum(n = 48) {
  const pos: number[] = [];
  const tris: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pos.push(0.03 * Math.cos(a), 0, 0.03 * Math.sin(a));
    pos.push(0.04 * Math.cos(a), 0.01, 0.04 * Math.sin(a));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push(i * 2, j * 2, j * 2 + 1, i * 2, j * 2 + 1, i * 2 + 1);
  }
  return makeMesh({ positions: pos, triangles: tris, regionNames: ["c:wall"] });
}

test("an arc is straightened into a band where the stretch allows, not beyond", () => {
  const m = frustum();
  const arc = unwrap(m, { density: 4000, straighten: 1 });
  const band = unwrap(m, { density: 4000, straighten: 1.3 });
  const area = (b: number[]) => b[2] * b[3];
  assert.equal(band.stats.straightened, 1);
  assert.ok(
    area(band.charts[0].box) < 0.5 * area(arc.charts[0].box),
    `band box ${band.charts[0].box} against arc ${arc.charts[0].box}`,
  );
  assert.ok(band.stats.worstStretch <= 1.3 + 1e-6, unwrapLine(band));
  assert.equal(cover(band).overlaps, 0);
  // a limit under the arc's own stretch leaves it as it is
  const kept = unwrap(m, { density: 4000, straighten: 1.02 });
  assert.equal(kept.stats.straightened, 0);
  assert.ok(kept.stats.worstStretch < 1.01);
});

test("skyline packing: no two boxes overlap, quarter turns used, fills better than rows would", () => {
  const boxes: { w: number; h: number }[] = [];
  for (let i = 0; i < 60; i++)
    boxes.push({ w: 6 + ((i * 37) % 50), h: 4 + ((i * 11) % 9) });
  boxes.push({ w: 8, h: 120 }); // a tall strip: turned to lie down
  const side = 256;
  const at = packSkyline(boxes, side)!;
  assert.ok(at, "fits");
  const rect = (i: number) => {
    const b = boxes[i];
    const w = at[i].rot ? b.h : b.w,
      h = at[i].rot ? b.w : b.h;
    return [at[i].x, at[i].y, at[i].x + w, at[i].y + h];
  };
  let used = 0,
    bottom = 0;
  for (let i = 0; i < boxes.length; i++) {
    const a = rect(i);
    assert.ok(a[0] >= 0 && a[1] >= 0 && a[2] <= side && a[3] <= side);
    used += (a[2] - a[0]) * (a[3] - a[1]);
    bottom = Math.max(bottom, a[3]);
    for (let j = i + 1; j < boxes.length; j++) {
      const b = rect(j);
      const apart =
        a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
      assert.ok(apart, `boxes ${i} and ${j} overlap`);
    }
  }
  assert.ok(at[boxes.length - 1].rot, "the tall strip lies down");
  assert.ok(
    used / (side * bottom) > 0.8,
    `fill ${(used / (side * bottom)).toFixed(2)} of the used height`,
  );
  assert.equal(packSkyline([{ w: 300, h: 4 }], side), null);
});

test("raster packing: a small chart goes into the hole of a frame, the margin kept", () => {
  // a 100 x 100 frame with a 60 x 60 hole (8 triangles), and a 30 x 30 box: in 112 x 112 texels
  // they fit only with the box in the hole
  const o = [0, 0, 100, 0, 100, 100, 0, 100];
  const i = [20, 20, 80, 20, 80, 80, 20, 80];
  const tris: number[] = [];
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    tris.push(
      o[k * 2],
      o[k * 2 + 1],
      o[k1 * 2],
      o[k1 * 2 + 1],
      i[k1 * 2],
      i[k1 * 2 + 1],
    );
    tris.push(
      o[k * 2],
      o[k * 2 + 1],
      i[k1 * 2],
      i[k1 * 2 + 1],
      i[k * 2],
      i[k * 2 + 1],
    );
  }
  const at = packRaster(
    [
      { w: 100, h: 100, tris },
      { w: 30, h: 30, tris: [] },
    ],
    112,
    4,
    1,
  )!;
  assert.ok(at, "fits");
  const f = at[0],
    b = at[1];
  // the box lies inside the hole, at least the margin from the frame's inner edge
  assert.ok(
    b.x >= f.x + 20 + 4 - 1e-9 && b.x + 30 <= f.x + 80 - 4 + 1e-9,
    `box x ${b.x}, frame x ${f.x}`,
  );
  assert.ok(
    b.y >= f.y + 20 + 4 - 1e-9 && b.y + 30 <= f.y + 80 - 4 + 1e-9,
    `box y ${b.y}, frame y ${f.y}`,
  );
  assert.equal(
    packSkyline(
      [
        { w: 104, h: 104 },
        { w: 34, h: 34 },
      ],
      112,
    ),
    null,
  );
});
