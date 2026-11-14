// The overlay through a picture's camera draws far-side (hidden) edges faint by default, or not
// at all, or as strongly as near ones; the near edges are drawn the same in every case.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { box } from "./solids.ts";

let studio: Studio;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-hidden-"));
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

async function greyPicture(): Promise<string> {
  const W = 600,
    H = 400;
  const rgba = new Uint8Array(W * H * 4).fill(128);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const file = path.join(dir, "grey.png");
  fs.writeFileSync(file, await studio.encode(W, H, rgba));
  return file;
}

test("hidden edges: faint by default, off, or full", async () => {
  const file = await greyPicture();
  const count = async (hidden?: "faint" | "off" | "full") => {
    const s = await studio.sheet(box(0.4, 0.2, 0.1), {
      views: ["front"],
      reference: {
        file,
        view: {
          name: "cam",
          camera: { fov: 35, az: 35, el: 25, distance: 1.1 },
        },
        ...(hidden ? { hidden } : {}),
      },
    });
    const img = await studio.decode(s.png);
    const t = s.tiles.find((x) => x.name === "overlay")!;
    let bright = 0;
    let faint = 0;
    for (let y = t.y; y < t.y + t.h; y++)
      for (let x = t.x; x < t.x + t.w; x++) {
        const i = (y * img.width + x) * 4;
        const [r, g, b] = [img.rgba[i]!, img.rgba[i + 1]!, img.rgba[i + 2]!];
        if (r > 240 && g > 200 && b < 100) bright++;
        else if (r - b > 25 && g - b > 15) faint++;
      }
    return { bright, faint };
  };
  const full = await count("full");
  const off = await count("off");
  const faint = await count();
  console.log(
    `full ${JSON.stringify(full)} off ${JSON.stringify(off)} faint ${JSON.stringify(faint)}`,
  );
  // a box seen from above a corner hides three edges: full draws them bright
  assert.ok(full.bright > off.bright * 1.15, `${full.bright} vs ${off.bright}`);
  // the near edges are the same with faint and off; faint adds the far ones dimly
  assert.ok(Math.abs(faint.bright - off.bright) <= off.bright * 0.05);
  assert.ok(faint.faint > off.faint + 50, `${faint.faint} vs ${off.faint}`);
});
