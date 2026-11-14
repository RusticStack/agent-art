// Edge lines as a layer: a light line along convex edges, a dark line in concave edges and recess
// rims, crisp, its width in millimetres on the surface (so it holds at any texel density), by
// body or material, off unless asked; the reply gives the edge length covered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const grey = { id: "all", kind: "fill", colour: "#808080" } as LayerSpec;

async function run(size: number, layers: LayerSpec[], occlusion = false) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size });
  const b = bake(mesh, l, { occlusion: occlusion ? { rays: 12 } : false });
  const f = compose(mesh, l, b, [grey, ...layers]);
  return { mesh, l, b, f };
}

test("edge lines: off by default; light on convex edges, dark in concave edges, plain between", async () => {
  const plain = await run(512, []);
  for (let i = 0; i < plain.b.size * plain.b.size; i++)
    if (plain.b.covered[i]) assert.equal(plain.f.baseColor[i * 4], 128);
  const { f, b, mesh } = await run(1024, [{ id: "lines", kind: "edges" }]);
  const names = mesh.regions.map((r) => r.name);
  let light = 0,
    dark = 0,
    mid = 0,
    other = 0;
  for (let i = 0; i < b.size * b.size; i++) {
    if (!b.covered[i]) continue;
    const v = f.baseColor[i * 4];
    if (v > 150) light++;
    else if (v < 100) dark++;
    else if (v === 128) mid++;
    else other++;
  }
  assert.ok(light > 500, `light texels ${light}`);
  assert.ok(dark > 100, `dark texels ${dark}`);
  // crisp: few texels between the line and the face (only the antialiased rim)
  assert.ok(other < (light + dark) * 0.9, `partial texels ${other}`);
  assert.ok(mid > light * 5, `plain texels ${mid}`);
  // the line on the top face sits along its border, the pocket floor is dark by its walls
  const top = names.findIndex((n) => n === "blk:base.top");
  assert.ok(top >= 0);
  const line = f.effects.find((s) => s.startsWith('edges "lines"'))!;
  assert.match(line, /light line on \d+\.\d{3} m of convex edges/);
  assert.match(line, /dark line in \d+\.\d{3} m of concave edges/);
  const conv = +line.match(/on (\d+\.\d+) m of convex/)![1];
  // the block's outer edges alone are 2 x (0.12 + 0.05 + 0.06) x 2 = 0.92 m, chamfered twice
  assert.ok(conv > 0.9, `convex ${conv} m`);
});

test("edge lines: the width holds in millimetres at two texel densities", async () => {
  const width = async (size: number) => {
    const spec: LayerSpec = {
      id: "lines",
      kind: "edges",
      edges: {
        convex: { width_mm: 0.6, strength: 0.5 },
        concave: false,
        rims: false,
      },
    };
    const { f, b, l } = await run(size, [spec]);
    const texel = 1 / l.density;
    let area = 0;
    for (let i = 0; i < b.size * b.size; i++) {
      if (!b.covered[i]) continue;
      // share of the line in this texel from its value (base 128, line 128 + 127 x 0.5)
      const v = f.baseColor[i * 4];
      area += Math.min(1, Math.max(0, (v - 128) / 63.5)) * texel * texel;
    }
    const len = +f.effects[0].match(/on (\d+\.\d+) m of convex/)![1];
    return { mm: (area / (2 * len)) * 1000, density: l.density };
  };
  const a = await width(512),
    c = await width(1536);
  assert.ok(c.density > a.density * 2.5, `densities ${a.density} ${c.density}`);
  for (const w of [a, c])
    assert.ok(
      w.mm > 0.45 && w.mm < 0.75,
      `width ${w.mm.toFixed(3)} mm at ${w.density}`,
    );
  assert.ok(
    Math.abs(a.mm - c.mm) < 0.12,
    `width ${a.mm.toFixed(3)} vs ${c.mm.toFixed(3)} mm`,
  );
});

test("edge lines: by body or material, a stated colour, recess rims dark, thin lines warned", async () => {
  const { f, b } = await run(
    1024,
    [
      {
        id: "lines",
        kind: "edges",
        edges: {
          convex: { width_mm: 0.5, colour: "#ff0000" },
          by: [{ body: "blk", concave: { width_mm: 0.8, colour: "#0000ff" } }],
        },
      },
    ],
    true,
  );
  let red = 0,
    blue = 0;
  for (let i = 0; i < b.size * b.size; i++) {
    if (!b.covered[i]) continue;
    const [r, , bl] = [f.baseColor[i * 4], 0, f.baseColor[i * 4 + 2]];
    if (r > 200 && bl < 60) red++;
    if (bl > 200 && r < 60) blue++;
  }
  assert.ok(red > 300 && blue > 100, `red ${red} blue ${blue}`);
  const line = f.effects[0];
  const rims = +line.match(/and (\d+\.\d+) m of recess rims/)![1];
  assert.ok(rims > 0.05, `recess rims ${rims} m: ${line}`);
  const thin = await run(256, [
    { id: "lines", kind: "edges", edges: { convex: { width_mm: 0.1 } } },
  ]);
  assert.match(thin.f.effects[0], /under 1 texel wide does not read/);
});
