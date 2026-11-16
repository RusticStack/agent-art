// A sheet with a stated surround can state what lies behind the model: a colour, or the surround
// itself blurred. Without `backdrop` the tiles keep the studio's own backdrop, as before.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Studio, type Sheet } from "../../../src/core3d/look/sheet.ts";
import { ball, join } from "./lookshapes.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});
const EVID = process.env.LOOK_EVIDENCE;
const save = (s: Sheet, f: string) => {
  if (EVID) fs.writeFileSync(`${EVID}/${f}.png`, s.png);
};

const m = join([ball("b", [0, 0, 0], 0.05, 48)]);
const base = {
  views: ["front"],
  tile: 700,
  edges: false as const,
  assign: [
    {
      region: "b",
      material: { colour: "#d0d0d0", roughness: 0.1, metallic: 1 },
    },
  ],
};
/** The tile's top row of pixels (the model is in the middle): r, g, b of each. */
async function topRow(s: Sheet) {
  const img = await studio.decode(s.png);
  const t = s.tiles[0]!;
  const out: number[][] = [];
  for (let x = 0; x < t.w; x += 4) {
    const i = ((t.y + 2) * img.width + t.x + x) * 4;
    out.push([img.rgba[i]!, img.rgba[i + 1]!, img.rgba[i + 2]!]);
  }
  return out;
}

test("an environment's backdrop: unchanged by default, a stated colour, or the surround blurred", async () => {
  const plain = await studio.sheet(m, { ...base, environment: "bench" });
  save(plain, "backdrop-default");
  assert.equal(plain.backdrop, "#4d6a86");
  assert.doesNotMatch(plain.environment ?? "", /backdrop/);
  const row0 = await topRow(plain);
  assert.ok(
    row0.every(
      (p) => Math.abs(p[0]! - 0x4d) <= 2 && Math.abs(p[2]! - 0x86) <= 2,
    ),
  );

  const red = await studio.sheet(m, {
    ...base,
    environment: { preset: "bench", backdrop: "#a03020" },
  });
  save(red, "backdrop-colour");
  assert.equal(red.backdrop, "#a03020");
  assert.match(red.environment ?? "", /backdrop #a03020 behind the model/);
  assert.ok(
    (await topRow(red)).every(
      (p) => Math.abs(p[0]! - 0xa0) <= 2 && Math.abs(p[1]! - 0x30) <= 2,
    ),
  );

  // the bench's surround behind the model: not one flat colour
  const sur = await studio.sheet(m, {
    ...base,
    environment: { preset: "bench", backdrop: "surround", backdrop_blur: 0.3 },
  });
  save(sur, "backdrop-surround");
  assert.equal(sur.backdrop, "the surround, blurred 0.3");
  assert.match(
    sur.environment ?? "",
    /backdrop the surround itself, blurred 0\.3/,
  );
  const lum = (await topRow(sur)).map(
    (p) => 0.2126 * p[0]! + 0.7152 * p[1]! + 0.0722 * p[2]!,
  );
  const sorted = [...lum].sort((a, b) => a - b);
  assert.ok(
    sorted[sorted.length - 1]! - sorted[0]! > 3 ||
      Math.abs(sorted[0]! - (0.2126 * 0x4d + 0.7152 * 0x6a + 0.0722 * 0x86)) >
        5,
    `${sorted[0]} .. ${sorted[sorted.length - 1]}`,
  );

  await assert.rejects(
    studio.sheet(m, {
      ...base,
      environment: { preset: "bench", backdrop: "blue" },
    }),
    /backdrop "blue" must be a colour "#rrggbb" or "surround"/,
  );
});
