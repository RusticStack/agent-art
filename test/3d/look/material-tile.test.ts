// The material tile: one call, one labelled swatch per material on a chamfered block with a ball,
// so rubber, gloss and metal can be told apart before a build.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { materialTile } from "../../../src/core3d/look/material-tile.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

test("the document's materials as labelled swatches; each reads by its numbers", async () => {
  const materials = {
    hull_paint: { from: "gloss_paint", colour: "#c8ccd2" },
    grip: { from: "rubber" },
    steel: { from: "bare_metal" },
    canopy: { from: "glass", glass: { transmission: 0.9, tint: "#cfe8f4" } },
  };
  const s = await materialTile(studio, { materials });
  if (process.env.LOOK_EVIDENCE)
    fs.writeFileSync(`${process.env.LOOK_EVIDENCE}/material-tile.png`, s.png);
  assert.deepEqual(s.names, ["hull_paint", "grip", "steel", "canopy"]);
  assert.deepEqual(
    s.tiles.map((t) => t.name),
    ["hull_paint", "grip", "steel", "canopy"],
  );
  assert.match(
    s.materials ?? "",
    /hull_paint \d+ triangles \(roughness 0\.3, clear coat 1\)/,
  );
  assert.match(s.materials ?? "", /grip \d+ triangles \(roughness 0\.95\)/);
  assert.match(
    s.materials ?? "",
    /canopy \d+ triangles \(roughness 0\.05, transmission 0\.9 tinted\)/,
  );
  // per tile: the brightest pixels against the median (a highlight) and the spread
  const img = await studio.decode(s.png);
  const stat = (name: string) => {
    const t = s.tiles.find((x) => x.name === name)!;
    const l: number[] = [];
    // inside the ball's outline (upper middle of the tile), no backdrop
    for (let y = t.y + Math.round(t.h * 0.22); y < t.y + t.h * 0.44; y++)
      for (let x = t.x + Math.round(t.w * 0.45); x < t.x + t.w * 0.68; x++) {
        const i = (y * img.width + x) * 4;
        l.push(
          0.2126 * img.rgba[i] +
            0.7152 * img.rgba[i + 1] +
            0.0722 * img.rgba[i + 2],
        );
      }
    l.sort((a, b) => a - b);
    return {
      top: l[Math.floor(l.length * 0.998)],
      med: l[Math.floor(l.length / 2)],
    };
  };
  const paint = stat("hull_paint");
  const rubber = stat("grip");
  const steel = stat("steel");
  // gloss and metal catch the studio (near white); rubber has no highlight
  assert.ok(paint.top > 235, `paint top ${paint.top}`);
  assert.ok(steel.top > 200, `steel top ${steel.top}`);
  assert.ok(rubber.top < 120, `rubber top ${rubber.top}`);
});

test("without materials the tile shows the six look presets", async () => {
  const s = await materialTile(studio, { columns: 6 });
  assert.deepEqual(s.names, [
    "gloss_paint",
    "satin",
    "bare_metal",
    "rubber",
    "glass",
    "emissive",
  ]);
  assert.equal(s.tiles.length, 6);
});
