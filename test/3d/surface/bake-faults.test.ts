// Faults of the base bake, fixed: the occlusion's ray noise smoothed without blurring across faces,
// the curvature band's width in millimetres whatever the texel density, and the shallow folds
// between facets of one faceted body not marked as edges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake, bakeLine } from "../../../src/core3d/surface/bake.ts";
import { uvLabels, uvSheet } from "../../../src/core3d/surface/sheet.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, soft } from "./solids.ts";

const { mesh } = await block();

test("occlusion: smoothed over 2 texels by default, less noisy in the pocket, the pocket still darker than the open top", () => {
  const l = unwrap(mesh, { density: 2000 });
  const t0 = performance.now();
  const raw = bake(mesh, l, { occlusion: { rays: 8, smooth: 0 } });
  const tRaw = performance.now() - t0;
  const t1 = performance.now();
  const sm = bake(mesh, l, { occlusion: { rays: 8 } });
  const tSm = performance.now() - t1;
  assert.match(
    bakeLine(sm),
    /occlusion 8 rays a texel, smoothed over 2 texels/,
  );
  // noise: the mean step between side-by-side texels of the same face (the real change across a
  // pocket floor is slow; the ray noise jumps from texel to texel)
  const step = (b: typeof raw, faces: RegExp) => {
    let n = 0,
      s = 0;
    for (let i = 0; i + 1 < b.size * b.size; i++) {
      if (!b.covered[i] || !b.covered[i + 1] || b.face[i] !== b.face[i + 1])
        continue;
      if (!faces.test(b.faceNames[b.face[i]])) continue;
      n++;
      s += Math.abs(b.occlusion[i] - b.occlusion[i + 1]);
    }
    return { n, mean: s / n };
  };
  const mean = (b: typeof raw, face: string) => {
    let n = 0,
      s = 0;
    for (let i = 0; i < b.size * b.size; i++)
      if (b.covered[i] && b.faceNames[b.face[i]] === face) {
        n++;
        s += b.occlusion[i];
      }
    return s / n;
  };
  const pocket = /^pk:(floor|wall)/;
  const a = step(raw, pocket),
    b = step(sm, pocket);
  assert.ok(a.n > 500);
  assert.ok(
    b.mean < a.mean * 0.5,
    `texel to texel ${a.mean.toFixed(4)} raw, ${b.mean.toFixed(4)} smoothed`,
  );
  assert.ok(
    mean(sm, "pk:floor") < mean(sm, "blk:base.top") - 0.1,
    "the pocket floor stays darker than the open top",
  );
  assert.ok(
    Math.abs(mean(sm, "pk:floor") - mean(raw, "pk:floor")) < 0.02,
    "the same light on average",
  );
  // time: stated, not asserted beyond a loose bound
  assert.ok(
    tSm < tRaw * 3 + 2000,
    `raw ${tRaw.toFixed(0)} ms, smoothed ${tSm.toFixed(0)} ms`,
  );
});

test("curvature: the band's width in millimetres, the same at two densities", () => {
  const reach = (density: number, width: number) => {
    const l = unwrap(mesh, { density });
    const b = bake(mesh, l, {
      occlusion: false,
      curvature: { width_mm: width },
    });
    assert.match(bakeLine(b), new RegExp(`curvature reaches ${width} mm`));
    // the top face's texels by their distance in from the long chamfer edge (x = 28.5 mm)
    let near = 0,
      nearOn = 0,
      far = 0,
      farOn = 0;
    for (let i = 0; i < b.size * b.size; i++) {
      if (!b.covered[i] || b.faceNames[b.face[i]] !== "blk:base.top") continue;
      const x = b.position[i * 3],
        z = b.position[i * 3 + 2];
      if (Math.abs(z) > 0.04) continue;
      const d = 0.0285 - Math.abs(x);
      if (d > 0.0001 && d < width / 1000 - 0.0003) {
        near++;
        if (b.curvature[i] > 0.01) nearOn++;
      }
      if (d > width / 1000 + 0.0004 && d < width / 1000 + 0.003) {
        far++;
        if (b.curvature[i] > 0.01) farOn++;
      }
    }
    return { near, nearOn, far, farOn };
  };
  for (const density of [1500, 4000]) {
    const r = reach(density, 2);
    assert.ok(
      r.near > 20 && r.nearOn / r.near > 0.95,
      `${density}: inside ${r.nearOn}/${r.near}`,
    );
    assert.ok(
      r.far > 20 && r.farOn === 0,
      `${density}: outside ${r.farOn}/${r.far}`,
    );
  }
  assert.throws(
    () =>
      bake(mesh, unwrap(mesh, { density: 1500 }), {
        curvature: { width_mm: 0 },
      }),
    /width_mm 0 must be millimetres above 0/,
  );
});

test("curvature: shallow folds between facets of one faceted body are not edges", async () => {
  const { mesh: pod } = await soft();
  const l = unwrap(pod, { density: 1500 });
  const marked = (facets: number) => {
    const b = bake(pod, l, { occlusion: false, curvature: { facets } });
    let n = 0;
    for (let i = 0; i < b.size * b.size; i++)
      if (b.covered[i] && Math.abs(b.curvature[i]) > 0.05) n++;
    return n;
  };
  const all = marked(0),
    some = marked(20),
    fewer = marked(35);
  assert.ok(
    all > 0 && some < all * 0.7 && fewer < some * 0.7,
    `marked ${all} with every fold over 15 degrees, ${some} with folds under 20 left out, ${fewer} under 35`,
  );
});

test("UV sheet: body names never overlap", async () => {
  const { mesh: pod } = await soft();
  for (const [m, size] of [
    [mesh, 1024],
    [pod, 512],
  ] as const) {
    const l = unwrap(m, { size });
    // every region its own name: the crowded case
    const { placed, unnamed } = uvLabels(l, 800, (n) => n);
    assert.ok(placed.length >= 3, `${placed.length} placed`);
    for (let a = 0; a < placed.length; a++)
      for (let b = a + 1; b < placed.length; b++) {
        const p = placed[a].rect,
          q = placed[b].rect;
        const overlap =
          p[0] < q[0] + q[2] &&
          q[0] < p[0] + p[2] &&
          p[1] < q[1] + q[3] &&
          q[1] < p[1] + p[3];
        assert.ok(!overlap, `${placed[a].name} and ${placed[b].name}`);
      }
    assert.equal(
      placed.length + unnamed.length,
      new Set(l.charts.map((c) => l.regionNames[c.region])).size,
    );
    assert.ok(uvSheet(l, { bodyOf: (n) => n }).length > 1000);
  }
});
