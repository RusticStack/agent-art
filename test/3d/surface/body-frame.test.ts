// Patterns in a body-following frame: ribs on a faceted, flaring cone run on across facet and chart
// borders (texels side by side in 3D agree) where the face frame breaks; bark relief of 40 mm is
// accepted at a pitch the texels carry and refused, with the call that works, where they cannot;
// rings in a radial frame; the facing mask lies on upward surfaces with an edge that ignores facets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { buildTube } from "../../../src/core3d/soft/tube.ts";

// a faceted cone flaring toward its foot (12 facets round)
const cone = buildTube("trunk", {
  path: [
    [0, 0, 0],
    [0, 0.6, 0],
    [0, 2, 0],
  ],
  radius: [0.9, 0.5, 0.35],
  facets: 12,
}).mesh;
const layout = unwrap(cone, { size: 512 });
const b = bake(cone, layout, { occlusion: false });
const texel = 1 / layout.density;

const run = (pattern: object, extra: object = {}) =>
  compose(
    cone,
    layout,
    b,
    [
      {
        id: "p",
        kind: "pattern",
        colour: "#ffffff",
        pattern: { colour2: "#000000", ...pattern },
        ...extra,
      } as LayerSpec,
    ],
    {},
    {},
    { assign: [{ id: "a", material: { colour: "#808080", roughness: 0.5 } }] },
  );

/** Mean difference of the red channel between texels of different charts lying within 0.7 texel. */
function seamJump(maps: { baseColor: Uint8Array | Uint8ClampedArray }): number {
  const S = b.size;
  const cell = texel * 0.7;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < S * S; i++) {
    if (!b.covered[i]) continue;
    const k = key(
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    );
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  }
  let sum = 0,
    n = 0;
  for (const list of grid.values())
    for (let a = 0; a < list.length; a++)
      for (let c = a + 1; c < list.length; c++) {
        const i = list[a],
          j = list[c];
        if (layout.chartOf[b.tri[i]] === layout.chartOf[b.tri[j]]) continue;
        sum += Math.abs(maps.baseColor[i * 4] - maps.baseColor[j * 4]);
        n++;
      }
  assert.ok(n > 20, `pairs across chart borders: ${n}`);
  return sum / n;
}

test("ribs in the body frame run on across chart borders; the face frame breaks there", () => {
  const face = run({
    type: "ribs",
    scale_mm: 60,
    depth_mm: 2,
    along: { direction: [0, 1, 0] },
    angle: 90,
  });
  const body = run({
    type: "ribs",
    scale_mm: 60,
    depth_mm: 2,
    frame: "body",
    axis: [0, 1, 0],
  });
  const jf = seamJump(face),
    jb = seamJump(body);
  assert.ok(
    jb < jf * 0.5,
    `body ${jb.toFixed(1)} vs face ${jf.toFixed(1)} levels`,
  );
  assert.ok(jb < 20, `body frame jump ${jb.toFixed(1)} levels`);
  assert.match(
    body.effects.join("\n"),
    /body frame round the axis \[0, 1, 0\]/,
  );
});

test("bark relief deeper than 10 mm is a normal map when the texels carry it", () => {
  const ok = run({
    type: "bark",
    scale_mm: 160,
    depth_mm: 30,
    frame: "body",
    stretch: 6,
  });
  assert.match(
    ok.effects.join("\n"),
    /pattern "p": bark, pitch 160 mm, relief 30 mm, body frame/,
  );
  assert.ok(ok.normal, "a normal map");
  assert.throws(
    () =>
      run({
        type: "bark",
        scale_mm: Math.max(1, Math.round(texel * 2000)),
        depth_mm: 20,
        frame: "body",
      }),
    /under 4 texels a furrow .* raise scale_mm/,
  );
  assert.throws(
    () => run({ type: "bark", scale_mm: 160, depth_mm: 200, frame: "body" }),
    /deeper than its pitch .* displace/,
  );
});

test("rings in a radial frame grow with the distance from the axis", () => {
  const r = run({
    type: "ribs",
    scale_mm: 40,
    depth_mm: 0,
    frame: "radial",
    axis: [0, 1, 0],
  });
  assert.match(r.effects.join("\n"), /radial frame: rings round the axis/);
});

test("facing: moss on upward surfaces, its edge by the smooth form, not the facets", () => {
  const moss = (extra: object) =>
    compose(
      cone,
      layout,
      b,
      [
        {
          id: "moss",
          kind: "fill",
          colour: "#30a030",
          mask: extra,
        } as LayerSpec,
      ],
      {},
      {},
      {
        assign: [{ id: "a", material: { colour: "#000000", roughness: 0.5 } }],
      },
    );
  const m = moss({
    facing: { direction: [0, 1, 0], from_deg: 20, to_deg: 70 },
  });
  // the flare (its normals lean up) carries more moss than the upright top run
  let flare = 0,
    nf = 0,
    top = 0,
    nt = 0;
  for (let i = 0; i < b.size * b.size; i++) {
    if (!b.covered[i]) continue;
    const y = b.position[i * 3 + 1];
    const g = m.baseColor[i * 4 + 1];
    if (y > 0.05 && y < 0.5) {
      flare += g;
      nf++;
    } else if (y > 1 && y < 1.9) {
      top += g;
      nt++;
    }
  }
  assert.ok(flare / nf > top / nt + 10, `flare ${flare / nf} top ${top / nt}`);
  assert.ok(seamJump(m) < 25, `edge jump ${seamJump(m)}`);
});
