// `closeups` draws its colour panel through the look service: the document's materials go in by
// its existing `colourOptions`, and the panel shows them (a gloss highlight), with no change in
// the close-ups call itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  Studio,
  type Sheet,
  type SheetOptions,
} from "../../../src/core3d/look/sheet.ts";
import { closeups } from "../../../src/core3d/compare/closeups.ts";
import { ball } from "./lookshapes.ts";

test("the colour panel of closeups wears the materials given through colourOptions", async () => {
  const b = ball("ball:skin~paint", [0, 0, 0], 0.5, 32);
  const mesh = makeMesh({
    positions: b.positions,
    triangles: b.indices,
    regionNames: ["ball:skin~paint"],
  });
  const studio = new Studio();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "closeups-mat-"));
  try {
    // the picture: the ball itself, front view at 2 mm per pixel, origin in the middle
    const pic = await studio.sheet(
      { positions: b.positions, indices: b.indices },
      { views: ["front"], tile: 700, scale: 0.002, edges: false },
    );
    const t = pic.tiles[0];
    const img = await studio.decode(pic.png);
    const crop = new Uint8Array(t.w * t.h * 4);
    for (let y = 0; y < t.h; y++)
      crop.set(
        img.rgba.subarray(
          ((t.y + y) * img.width + t.x) * 4,
          ((t.y + y) * img.width + t.x + t.w) * 4,
        ),
        y * t.w * 4,
      );
    const file = path.join(dir, "front.png");
    fs.writeFileSync(file, await studio.encode(t.w, t.h, crop));
    const calls: { o: SheetOptions; s: Sheet }[] = [];
    const materials = { paint: { from: "gloss_paint", colour: "#8a1c1c" } };
    await closeups(mesh, {
      asset: "a generated ball",
      out: path.join(dir, "out"),
      materials,
      parts: false,
      grid: [1, 1],
      pictures: [
        {
          name: "front",
          file,
          camera: { view: "front", mpp: 0.002, origin: [t.w / 2, t.h / 2] },
        },
      ],
      colourOptions: { look: "flat_studio", materials },
      studio: {
        sheet: async (m, o) => {
          const s = await studio.sheet(m, o);
          calls.push({ o: o ?? {}, s });
          return s;
        },
      },
    });
    const colour = calls.find((c) => c.o.materials);
    assert.ok(colour, "the colour render got the materials");
    assert.match(
      colour.s.materials ?? "",
      /^materials: paint \d+ triangles \(roughness 0\.3, clear coat 1\)/,
    );
    assert.match(colour.s.shading ?? "", /^shading from the document/);
    // its model tile: the clear coat's highlights near white on the red paint
    const ci = await studio.decode(colour.s.png);
    const mt = colour.s.tiles.find((x) => x.name !== "reference")!;
    let bright = 0;
    for (let y = mt.y; y < mt.y + mt.h; y++)
      for (let x = mt.x; x < mt.x + mt.w; x++) {
        const i = (y * ci.width + x) * 4;
        if (ci.rgba[i] > 230 && ci.rgba[i + 1] > 230 && ci.rgba[i + 2] > 230)
          bright++;
      }
    assert.ok(bright > 100, `highlight pixels ${bright}`);
  } finally {
    await studio.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
