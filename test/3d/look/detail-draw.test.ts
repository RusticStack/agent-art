// The look draws baked detail: a clay or materials sheet with `detail` draws the surface's normal
// map (grooves baked from a detailed build onto a flat slab) and is unchanged without it; the
// exposure scales light and reflections; a dark surround; a sheet that draws a normal map says it
// does not notch the outline, most at grazing views; closeups draw it in the clay panel on ask.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodePNG } from "../../../src/base/png.js";
import {
  closeups,
  closeupModelOf,
} from "../../../src/core3d/compare/closeups.ts";
import { fromRegionMesh } from "../../../src/core3d/look/mesh.ts";
import { Studio, sheetLine } from "../../../src/core3d/look/sheet.ts";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { bakeDetail } from "../../../src/core3d/surface/detail.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { flat, slab } from "../surface/detailshapes.ts";

const studio = new Studio();
after(() => studio.close());

function model() {
  const low = flat();
  const high = slab([
    { op: "grv", x: -0.004, width: 0.0015, depth: 0.001 },
    { op: "grv2", x: 0, width: 0.0015, depth: 0.001 },
    { op: "grv3", x: 0.004, width: 0.0015, depth: 0.001 },
  ]);
  const layout = unwrap(low, { size: 512 });
  const b = bake(low, layout, { occlusion: false });
  const detail = bakeDetail(low, high, { layout, occlusion: { rays: 16 } });
  const maps = compose(
    low,
    layout,
    b,
    [
      { id: "all", kind: "fill", colour: "#9a9ca0" },
      { id: "d", kind: "baked" },
    ],
    { detail },
  );
  return { low, tm: texturedMesh(low, layout, maps) };
}

const lum = (s: Sheet, tile = 0) => {
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[tile];
  const out = new Float32Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      out[y * t.w + x] =
        0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
    }
  return out;
};
const differ = (a: Float32Array, b: Float32Array, by = 6) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > by) n++;
  return n;
};
const OPTS = {
  views: ["top"],
  edges: false as const,
  light: { key: [0.8, 0.5, 0.3] as [number, number, number] },
};

test("detail in clay and materials sheets: grooves drawn from the normal map; without it unchanged", async () => {
  const { low, tm } = model();
  const plain = await studio.sheet(fromRegionMesh(low, "clay"), OPTS);
  const clayOff = await studio.sheet(tm, OPTS);
  const clayOn = await studio.sheet(tm, { ...OPTS, detail: true });
  // without detail a textured mesh in clay is the plain clay, byte for byte
  assert.deepEqual(Buffer.from(clayOff.png), Buffer.from(plain.png));
  assert.equal(clayOff.detail, null);
  const grooves = differ(lum(clayOn), lum(clayOff));
  assert.ok(grooves > 1000, `${grooves} px changed by the grooves`);
  assert.match(
    sheetLine(clayOn, "x.png"),
    /the normal map drawn in the clay sheet, its occlusion at 0\.6/,
  );
  // with materials (rubber): the grooves read too
  const mats = {
    views: OPTS.views,
    edges: OPTS.edges,
    light: OPTS.light,
    assign: [{ region: "slab", material: "rubber" }],
  };
  const rOff = await studio.sheet(tm, mats);
  const rOn = await studio.sheet(tm, { ...mats, detail: true });
  assert.ok(differ(lum(rOn), lum(rOff), 4) > 1000, "grooves in rubber");
  await assert.rejects(
    studio.sheet(fromRegionMesh(low, "clay"), { ...OPTS, detail: true }),
    /detail asks for the mesh's normal map, but it has none/,
  );
});

test("exposure and a dark surround: stated, gloss less burnt out, the backdrop near black", async () => {
  const { tm } = model();
  const gloss = {
    views: OPTS.views,
    edges: OPTS.edges,
    light: OPTS.light,
    assign: [{ region: "slab", material: "gloss_paint" }],
  };
  const a = await studio.sheet(tm, gloss);
  const b = await studio.sheet(tm, {
    ...gloss,
    exposure: 0.6,
    surround: "dark",
  });
  const la = lum(a),
    lb = lum(b);
  const sat = (l: Float32Array) => l.filter((v) => v > 250).length;
  assert.ok(
    sat(lb) < sat(la) || sat(la) === 0,
    `burnt ${sat(la)} -> ${sat(lb)}`,
  );
  // the slab's middle is darker at 0.6
  const mid = (l: Float32Array, w: number) => l[(w >> 1) * w + (w >> 1)];
  const w = a.tiles[0].w;
  assert.ok(mid(lb, w) < mid(la, w) - 10, `${mid(la, w)} -> ${mid(lb, w)}`);
  // the corner of the tile is the surround
  assert.ok(lb[2] < 30 && la[2] > 60, `corner ${la[2]} -> ${lb[2]}`);
  assert.match(
    sheetLine(b, "x.png"),
    /exposure 0\.6 \(every light and reflection times it; default 1\); surround dark \(default studio\)/,
  );
  await assert.rejects(
    studio.sheet(tm, { ...OPTS, exposure: 9 }),
    /exposure 9 must be a number from 0\.05 to 4/,
  );
});

test("a normal map does not notch the outline: said, with the grazing share of the worst view", async () => {
  const { tm } = model();
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: ["top", "80:8"],
    edges: false,
  });
  const line = sheetLine(s, "x.png");
  const m = line.match(
    /a normal map shades the surface but does not notch the outline: (\d+) % of the area seen in view (\S+) is turned over 70 degrees/,
  );
  assert.ok(m, line);
  assert.equal(m![2], "az80_el8");
  assert.equal(+m![1], 100);
});

test("closeups: the clay panel draws the normal map on ask; closeupModelOf takes soft folds", async () => {
  const { low, tm } = model();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "detail-cu-"));
  try {
    // the picture: the model itself, from above at 0.05 mm per px
    const pic = await studio.sheet(tm, {
      mode: "textured",
      views: ["top"],
      edges: false,
      scale: 0.00005,
    });
    const t = pic.tiles[0];
    const d = decodePNG(Buffer.from(pic.png));
    const crop = new Uint8Array(t.w * t.h * 4);
    for (let y = 0; y < t.h; y++)
      crop.set(
        d.data.subarray(
          ((t.y + y) * d.width + t.x) * 4,
          ((t.y + y) * d.width + t.x + t.w) * 4,
        ),
        y * t.w * 4,
      );
    const file = path.join(dir, "top.png");
    fs.writeFileSync(file, await studio.encode(t.w, t.h, crop));
    const camera = {
      view: "top",
      mpp: 0.00005,
      origin: [t.w / 2, t.h / 2] as [number, number],
    };
    const run = async (clayDetail: boolean, out: string) =>
      closeups(
        { clay: fromRegionMesh(low, "clay"), colour: tm },
        {
          asset: "slab",
          pictures: [{ name: "top", file, camera }],
          out: path.join(dir, out),
          grid: [1, 1],
          parts: false,
          clayDetail,
          studio,
        },
      );
    const off = await run(false, "off");
    const on = await run(true, "on");
    const a = fs.readFileSync(off.sheets[0].file),
      b = fs.readFileSync(on.sheets[0].file);
    assert.notDeepEqual(a, b);
    await assert.rejects(
      closeups(
        {
          clay: fromRegionMesh(low, "clay"),
          colour: fromRegionMesh(low, "clay"),
        },
        {
          asset: "slab",
          pictures: [{ name: "top", file, camera }],
          out: path.join(dir, "bad"),
          clayDetail: true,
          studio,
        },
      ),
      /clayDetail needs a colour model with a normal map/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const cm = closeupModelOf(low, {}, [0, 1]);
  assert.deepEqual([...cm.colour!.softEdges!], [0, 1]);
  assert.equal(closeupModelOf(low).colour!.softEdges, undefined);
});
