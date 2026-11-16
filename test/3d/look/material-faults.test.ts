// Look materials never fail silently: a named material may refine the preset of its own name, a
// region's own material that cannot be made is said in the reply (and drawn as clay), and an
// assignment whose name list holds one name without a match keeps the names that match.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Studio, type Sheet } from "../../../src/core3d/look/sheet.ts";
import {
  materialsOnMesh,
  wireMaterial,
} from "../../../src/core3d/look/materials.ts";
import { ball, join } from "./lookshapes.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

/** Mean colour of the model pixels in one half of the tile. */
async function meanRgb(s: Sheet, right: boolean) {
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const n = parseInt(s.backdrop.replace("#", ""), 16);
  const bd = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const sum = [0, 0, 0];
  let k = 0;
  for (let y = t.y; y < t.y + t.h; y++)
    for (
      let x = t.x + (right ? t.w / 2 : 0);
      x < t.x + (right ? t.w : t.w / 2);
      x++
    ) {
      const i = (y * img.width + Math.floor(x)) * 4;
      const p = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
      if (
        Math.abs(p[0] - bd[0]) +
          Math.abs(p[1] - bd[1]) +
          Math.abs(p[2] - bd[2]) <
        10
      )
        continue;
      for (let c = 0; c < 3; c++) sum[c] += p[c];
      k++;
    }
  return sum.map((v) => v / Math.max(1, k));
}

test("a named material refines the preset of its own name", () => {
  const w = wireMaterial("rubber", {
    rubber: { from: "rubber", colour: "#802020" },
  });
  assert.equal(w.name, "rubber");
  assert.equal(w.roughness, 0.95); // the preset's
  assert.ok(Math.abs(w.colour[0] - 0x80 / 255) < 1e-9); // the change
  const s = wireMaterial("satin", { satin: { from: "satin", roughness: 0.6 } });
  assert.equal(s.roughness, 0.6);
  // a name that is no preset is still refused, with the reason
  assert.throws(
    () => wireMaterial("foo", { foo: { from: "foo" } }),
    /defined from itself/,
  );
});

test("through regionMaterials: the refined preset is drawn; a material that cannot be made is said, not drawn silently", async () => {
  const m = {
    ...join([ball("a", [0.06, 0, 0], 0.05), ball("b", [-0.06, 0, 0], 0.05)]),
    regionMaterials: { a: "rubber", b: "nosuch" },
  };
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    edges: false,
    materials: { rubber: { from: "rubber", colour: "#a02020" } },
  });
  // the refined rubber is drawn red (the camera looks along -z: +x is on the picture's right)
  const red = await meanRgb(s, true);
  assert.ok(red[0] > red[1] + 15, `rubber drawn red: ${red.map(Math.round)}`);
  // the unknown one: first in the materials line, and in skipped with its triangles
  assert.match(
    s.materials ?? "",
    /^NOT DRAWN: material nosuch on \d+ triangles \(look: material "nosuch" is not one of/,
  );
  assert.ok(
    s.skipped.some((x) =>
      /^material nosuch: NOT DRAWN on \d+ triangles/.test(x),
    ),
    s.skipped.join(" | "),
  );
  const on = materialsOnMesh(m, { materials: { rubber: { from: "rubber" } } });
  assert.deepEqual(
    on.refused.map((r) => r.material),
    ["nosuch"],
  );
  assert.ok(on.refused[0].triangles > 0);
});

test("an assignment keeps the names that match; the one without a match is listed", async () => {
  const m = join([
    ball("a", [0.06, 0, 0], 0.05),
    ball("b", [-0.06, 0, 0], 0.05),
  ]);
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    edges: false,
    assign: [
      {
        region: ["a", "wing"],
        material: { from: "rubber", colour: "#a02020" },
      },
    ],
  });
  const red = await meanRgb(s, true);
  assert.ok(red[0] > red[1] + 15, "a still wears the assignment");
  assert.ok(
    s.skipped.some((x) => /^assign wing: no region of that name/.test(x)),
  );
});
