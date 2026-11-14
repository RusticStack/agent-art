// The surface layer's model of the studio's look light against the studio itself: the light probe
// renders a square of a colour facing each of many normals; the model's value is within a few
// levels of it, in the preset and in a solved look.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { studioShade } from "../../../src/core3d/surface/values.ts";
import type { LookStatement } from "../../../src/core3d/surface/values.ts";
import { block } from "./solids.ts";

type V3 = [number, number, number];
const studio = new Studio();
after(() => studio.close());
const srgb8 = (l: number) =>
  255 *
  (l <= 0.0031308
    ? Math.max(0, l) * 12.92
    : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);

test("values: the light model gives the studio's own values within 6 levels", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 256 });
  const b = bake(mesh, l, { occlusion: false });
  const tm = texturedMesh(
    mesh,
    l,
    compose(mesh, l, b, [{ id: "a", kind: "fill", colour: "#808080" }]),
  );
  const normals: V3[] = [
    [0, 1, 0],
    [0, -1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0.5, 0.7, 0.5],
    [-0.6, 0.3, 0.74],
    [0.3, -0.5, 0.8],
    [-0.7, -0.2, -0.68],
  ];
  const looks: Partial<LookStatement>[] = [
    {},
    { dir: [0.6, 0.62, 0.42], key: 1.7, top: 0.35, ambient: 0.95, fill: 0.08 },
  ];
  let worst = 0;
  const lines: string[] = [];
  for (const look of looks)
    for (const colour of ["#5c6268", "#b04030", "#e0e0dc"]) {
      const s = await studio.sheet(tm, {
        mode: "textured",
        views: ["front"],
        tile: 700,
        edges: false,
        look: {
          preset: "flat_studio",
          ...look,
          probe: { normals, colour, roughness: 0.85 },
        },
      });
      const rgb = [1, 3, 5].map((k) =>
        parseInt(colour.slice(k, k + 2), 16),
      ) as V3;
      s.probe!.forEach((got, i) => {
        const want = studioShade(normals[i], rgb, 0, look, {
          basis: {
            P: [0, 0, 1],
            r: [1, 0, 0],
            u: [0, 1, 0],
            f: [0, 0, -1],
            F: 1,
            cx: 0,
            cy: 0,
          },
        }).map(srgb8);
        const d = Math.max(...got.map((g, c) => Math.abs(g - want[c])));
        worst = Math.max(worst, d);
        if (d > 3)
          lines.push(
            `${colour} n ${normals[i].join(",")}: studio ${got.join(",")} model ${want.map(Math.round).join(",")}`,
          );
      });
    }
  assert.ok(
    worst <= 6,
    `worst ${worst.toFixed(1)} levels\n${lines.join("\n")}`,
  );
});
