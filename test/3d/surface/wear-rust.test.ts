// Rust as a layer: seeded from edges, recesses, fasteners and points; orange to dark brown,
// non-metal and rough; pitted (height); runs that flow down along a stated gravity from the seeds
// across faces, and none upward.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const steel = {
  assign: [{ material: { colour: "#8a8e92", roughness: 0.35, metallic: 1 } }],
};

async function setup() {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: { rays: 8 } });
  const run = (rust?: object, extra: Partial<LayerSpec> = {}) =>
    compose(
      mesh,
      l,
      b,
      rust ? [{ id: "r", kind: "rust", rust, ...extra } as LayerSpec] : [],
      { showMasks: true },
      {},
      steel,
    );
  return { mesh, b, run };
}

test("rust: a point seed runs down its face along gravity, not up; rust is rough and not metal", async () => {
  const { b, run } = await setup();
  // a point high on a side face (normal along +z or -z), 8 mm under the top
  let src = -1;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i] || Math.abs(b.normal[i * 3 + 2]) < 0.98) continue;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1];
    if (Math.abs(x) < 0.0005 && Math.abs(y - 0.04) < 0.0005) src = i;
  }
  assert.ok(src >= 0, "a texel on a side face");
  const at: [number, number, number] = [
    b.position[src * 3],
    b.position[src * 3 + 1],
    b.position[src * 3 + 2],
  ];
  const spec = {
    amount: 0.5,
    seeds: { edges: 0, recesses: 0, points: [at], reach_mm: 3 },
    runs: { length_mm: 25, width_mm: 1.5 },
    seed: 2,
  };
  const plain = await run();
  const f = (await run(spec)).masks!;
  const flat = await run({ ...spec, runs: false });
  const stained = (m: Float32Array, dy0: number, dy1: number) => {
    let n = 0;
    for (let i = 0; i < m.length; i++) {
      if (!b.covered[i] || Math.abs(b.normal[i * 3 + 2]) < 0.98) continue;
      if (Math.sign(b.normal[i * 3 + 2]) !== Math.sign(b.normal[src * 3 + 2]))
        continue;
      const dx = Math.abs(b.position[i * 3] - at[0]);
      const dy = b.position[i * 3 + 1] - at[1];
      if (dx < 0.002 && dy >= dy0 && dy <= dy1 && m[i] > 0.05) n++;
    }
    return n;
  };
  const below = stained(f["r.runs"], -0.02, -0.005);
  const above = stained(f["r.runs"], 0.003, 0.009);
  assert.ok(below > 150, `run texels 5 to 20 mm below the seed: ${below}`);
  assert.equal(above, 0, "nothing runs up");
  // the runs reach over the bottom edge? no: they stop at the face's foot (y 0) but also cover
  // texels below the rust patch the seed made
  const r = await run(spec);
  const mr = r.metallicRoughness,
    mr0 = plain.metallicRoughness;
  let rustT = 0,
    metalOn = 0,
    smooth = 0;
  for (let i = 0; i < f["r.rust"].length; i++) {
    if (!(f["r.rust"][i] > 0.95)) continue;
    rustT++;
    if (mr[i * 4 + 2] > 10) metalOn++;
    if (mr[i * 4 + 1] < 200) smooth++;
    // orange to brown: red over green over blue
    assert.ok(
      r.baseColor[i * 4] > r.baseColor[i * 4 + 1] &&
        r.baseColor[i * 4 + 1] >= r.baseColor[i * 4 + 2],
    );
  }
  assert.ok(rustT > 40, `rust texels ${rustT}`);
  assert.equal(metalOn, 0, "rust is not metal");
  assert.equal(smooth, 0, "rust is rough");
  assert.ok(mr0[src * 4 + 2] > 250, "the steel under it is metal");

  // without runs: nothing below the patch
  assert.equal(stained(flat.masks!["r.runs"], -0.02, -0.005), 0);
  assert.match(
    r.effects.join("\n"),
    /rust "r": amount 0.5, rust on \d+ texels round \[/,
  );
  assert.match(
    r.effects.join("\n"),
    /runs on \d+ texels round .* flowing \[0, -1, 0\]/,
  );
});

test("rust: seeded by edges and recesses when no point is given, pitted as height; down can be any direction; a metal stated on it is refused; rust on a non-metal warns", async () => {
  const { b, run } = await setup();
  const whole = await run({ amount: 0.6, seed: 4 });
  const f = whole.masks!;
  // pits: height below 0 inside the rust, into the normal map
  let pits = 0;
  for (let i = 0; i < whole.height!.length; i++)
    if (whole.height![i] < -0.00003 && f["r.rust"][i] > 0.4) pits++;
  assert.ok(pits > 500, `pitted texels ${pits}`);
  assert.ok(whole.normal, "relief goes to the normal map");
  let edge = 0,
    flatMid = 0;
  for (let i = 0; i < f["r.rust"].length; i++) {
    if (!(f["r.rust"][i] > 0.5)) continue;
    if (Math.abs(b.curvature[i]) > 0.2) edge++;
    else flatMid++;
  }
  assert.ok(edge > 50, `rust on edges ${edge}`);
  // sideways gravity: from a point on a side face the runs flow along +x, none along -x
  let src = -1;
  for (let i = 0; i < b.covered.length; i++)
    if (
      b.covered[i] &&
      b.normal[i * 3 + 2] > 0.98 &&
      Math.abs(b.position[i * 3] + 0.015) < 0.0005 &&
      Math.abs(b.position[i * 3 + 1] - 0.025) < 0.0005
    )
      src = i;
  const at = [0, 1, 2].map((a) => b.position[src * 3 + a]);
  const side = (
    await run({
      seeds: { edges: 0, recesses: 0, points: [at], reach_mm: 3 },
      down: [1, 0, 0],
      runs: { length_mm: 25, width_mm: 1.5 },
      seed: 2,
    })
  ).masks!;
  let ahead = 0,
    behind = 0;
  for (let i = 0; i < side["r.runs"].length; i++) {
    if (!(side["r.runs"][i] > 0.05) || b.normal[i * 3 + 2] < 0.98) continue;
    const dx = b.position[i * 3] - at[0],
      dy = Math.abs(b.position[i * 3 + 1] - at[1]);
    if (dy > 0.002) continue;
    if (dx > 0.005 && dx < 0.02) ahead++;
    if (dx < -0.004) behind++;
  }
  assert.ok(ahead > 100, `run texels along +x: ${ahead}`);
  assert.equal(behind, 0, "none against the stated gravity");
  assert.throws(() => run({}, { metallic: 1 }), /rust is not a metal/);
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const bb = bake(mesh, l, { occlusion: { rays: 8 } });
  const onPaint = compose(mesh, l, bb, [
    { id: "r", kind: "rust", rust: { amount: 0.6 } } as LayerSpec,
  ]);
  assert.match(
    onPaint.effects.join("\n"),
    /! rust lies on \d+ texels that are not metal/,
  );
  void flatMid;
});
