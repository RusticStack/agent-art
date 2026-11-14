// UV unwrap: charts end at region borders and hard edges, flat faces are undistorted at the
// stated texel density, round bands unroll into one strip each, packing keeps its margin, no
// texel lies in two triangles, the same mesh gives the same layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { cover } from "../../../src/core3d/surface/raster.ts";
import { unwrap, unwrapLine } from "../../../src/core3d/surface/unwrap.ts";
import type { UVLayout } from "../../../src/core3d/surface/unwrap.ts";
import { block, round, soft } from "./solids.ts";

/** Content boxes of the charts in texels, from the UVs. */
function chartBoxes(l: UVLayout): number[][] {
  const b = l.charts.map(() => [Infinity, Infinity, -Infinity, -Infinity]);
  for (let t = 0; t < l.chartOf.length; t++) {
    const c = b[l.chartOf[t]];
    for (let k = 0; k < 3; k++) {
      const x = l.uv[t * 6 + k * 2] * l.size,
        y = l.uv[t * 6 + k * 2 + 1] * l.size;
      c[0] = Math.min(c[0], x);
      c[1] = Math.min(c[1], y);
      c[2] = Math.max(c[2], x);
      c[3] = Math.max(c[3], y);
    }
  }
  return b;
}

/**
 * Charts lie inside the atlas with half the margin at the border, keep the margin from each other
 * (no texel of another chart within margin - 2 texels: texel centres of two charts whose content is
 * `margin` apart), and no texel lies in two triangles. Charts may sit in each other's holes.
 */
function assertPacked(l: UVLayout) {
  const b = chartBoxes(l);
  for (const c of b) {
    assert.ok(
      c[0] >= l.margin / 2 - 1e-6 && c[1] >= l.margin / 2 - 1e-6,
      "inside the border margin",
    );
    assert.ok(
      c[2] <= l.size - l.margin / 2 + 1e-6 &&
        c[3] <= l.size - l.margin / 2 + 1e-6,
    );
  }
  const c = cover(l);
  assert.equal(c.overlaps, 0, "no texel in two triangles");
  const S = l.size;
  const chart = new Int32Array(S * S).fill(-1);
  for (let i = 0; i < S * S; i++)
    if (c.tri[i] >= 0) chart[i] = l.chartOf[c.tri[i]];
  const r = Math.max(0, l.margin - 2);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const k = chart[y * S + x];
      if (k < 0) continue;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
          const o = chart[yy * S + xx];
          if (o >= 0 && o !== k)
            assert.fail(
              `charts ${k} and ${o} are closer than the margin at texel (${x}, ${y})`,
            );
        }
    }
}

/** A chart's triangles all belong to one region. */
function assertOneRegion(m: RegionMesh, l: UVLayout) {
  const reg = new Map<number, number>();
  for (let t = 0; t < l.chartOf.length; t++) {
    const r = reg.get(l.chartOf[t]);
    if (r === undefined) reg.set(l.chartOf[t], m.region[t]);
    else
      assert.equal(
        r,
        m.region[t],
        `chart ${l.chartOf[t]} crosses a region border`,
      );
  }
}

test("chamfered block with pockets and a boss: flat faces undistorted at the stated density, charts end at faces", async (t) => {
  const { mesh } = await block();
  const l = unwrap(mesh, { density: 2000, margin: 4, join: false, small: 0 });
  assertOneRegion(mesh, l);
  assertPacked(l);
  assert.ok(
    l.size >= 256 && (l.size & (l.size - 1)) === 0,
    `size ${l.size} a power of two`,
  );
  // every face of the block is planar or a cone (the boss chamfer): one chart per face
  assert.equal(l.charts.length, mesh.regions.length);
  for (const c of l.charts) {
    const name = mesh.regions[c.region].name;
    if (
      name.startsWith("blk:") ||
      name.startsWith("pk:") ||
      name.startsWith("pk2:")
    ) {
      assert.ok(c.stretch < 1.0005, `${name}: stretch ${c.stretch}`);
      // measured density on a flat face equals the stated one
      let uvA = 0;
      for (let tt = 0; tt < l.chartOf.length; tt++) {
        if (l.chartOf[tt] !== c.id) continue;
        const u = l.uv.subarray(tt * 6, tt * 6 + 6);
        uvA +=
          Math.abs(
            (u[2] - u[0]) * (u[5] - u[1]) - (u[4] - u[0]) * (u[3] - u[1]),
          ) / 2;
      }
      const d = l.size * Math.sqrt(uvA / c.area);
      assert.ok(Math.abs(d - 2000) < 2, `${name}: ${d} texels/m`);
    }
  }
  assert.ok(l.stats.worstStretch < 1.03, `worst ${l.stats.worstStretch}`);
  const line = unwrapLine(l);
  assert.match(
    line,
    /^unwrap: 49 charts on \d+ x \d+ texels at 2000 texels\/m/,
  );
  assert.match(line, /coverage \d+ %/);
  assert.match(line, /worst stretch 1\.0\d\d/);
  t.diagnostic(line);
});

test("round body with rings: each round band unrolls into one strip as long as its circumference", async (t) => {
  const { mesh } = await round();
  const l = unwrap(mesh, { density: 3000, join: false, small: 0 });
  assertOneRegion(mesh, l);
  assertPacked(l);
  const bands = l.charts.filter((c) =>
    mesh.regions[c.region].name.startsWith("rod:round"),
  );
  assert.equal(
    bands.length,
    4,
    "four bands between three rings, one chart each",
  );
  for (const c of bands) {
    assert.ok(c.stretch < 1.02, `stretch ${c.stretch}`);
    // the long side of the strip is the circumference (2 pi 15 mm) at 3000 texels/m
    const circ = 2 * Math.PI * 0.015 * 3000;
    assert.ok(
      Math.abs(Math.max(c.box[2], c.box[3]) - circ) / circ < 0.02,
      `strip ${Math.max(c.box[2], c.box[3])} texels vs ${circ.toFixed(1)}`,
    );
    assert.equal(c.cuts, 1, "cut once where the band closes");
  }
  t.diagnostic(unwrapLine(l));
});

test("faceted soft body with creases: patches without overlap, every triangle placed, low stretch", async (t) => {
  const { mesh } = await soft();
  const l = unwrap(mesh, { size: 512, small: 0 });
  assertOneRegion(mesh, l);
  assertPacked(l);
  assert.ok(
    l.charts.length >= 2 && l.charts.length < mesh.triangles.length / 3 / 4,
    `${l.charts.length} charts`,
  );
  assert.ok(
    l.stats.worstStretch < 1.05,
    `worst stretch ${l.stats.worstStretch}`,
  );
  for (let i = 0; i < l.uv.length; i++) assert.ok(l.uv[i] > 0 && l.uv[i] < 1);
  t.diagnostic(unwrapLine(l));
});

test("a hard edge inside one region is a chart border; the same mesh gives the same layout", () => {
  // two coplanar quads side by side in one region, the middle edge hard
  const m = makeMesh({
    positions: [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0],
    triangles: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4],
    regionNames: ["p:plate"],
  });
  assert.equal(unwrap(m, { size: 64 }).charts.length, 1);
  const hard = { ...m, hardEdges: Uint32Array.from([1, 4]) };
  const a = unwrap(hard, { size: 64 });
  assert.equal(a.charts.length, 2);
  const b = unwrap(hard, { size: 64 });
  assert.deepEqual(Array.from(a.uv), Array.from(b.uv));
});

test("a triangle with two corners at one point keeps its true length (it does not set the density)", () => {
  // a 1 x 1 plate plus a sliver of length 0.1 whose first two corners coincide, in its own region
  const m = makeMesh({
    positions: [
      0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 2, 0, 0, 2, 0.1, 0,
    ],
    triangles: [0, 1, 2, 0, 2, 3, 4, 5, 6],
    regionNames: ["p:plate", "p:sliver"],
    region: [0, 0, 1],
  });
  const l = unwrap(m, { size: 64, margin: 2 });
  const sliver = l.charts.find((c) => l.regionNames[c.region] === "p:sliver")!;
  assert.ok(
    Math.max(sliver.box[2], sliver.box[3]) <= 0.1 * l.density + 4,
    `sliver box ${sliver.box}`,
  );
  assert.ok(l.density > 40, `density ${l.density}`);
});

test("density per region, size chosen to fit, and a size too small answered with the density that fits", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, {
    density: 2000,
    regions: [{ region: "pk", factor: 2 }],
  });
  const pk = l.charts.find((c) => mesh.regions[c.region].name === "pk:floor")!;
  const top = l.charts.find(
    (c) => mesh.regions[c.region].name === "blk:base.top",
  )!;
  assert.equal(pk.density, 4000);
  assert.equal(top.density, 2000);
  assert.throws(
    () => unwrap(mesh, { density: 20000, size: 256 }),
    /do not fit 256 x 256; at most \d+ texels\/m fits there/,
  );
  assert.throws(
    () => unwrap(mesh, { regions: [{ region: "nope" }] }),
    /region "nope" names no region/,
  );
});
