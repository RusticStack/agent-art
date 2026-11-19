// The renderer as a warm service: one shared browser per process, pages given back warm, binary
// transport. A sheet drawn on a reused page is byte-equal to the same sheet on a first launch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  holdRenderer,
  rendererState,
} from "../../../src/core3d/backends/renderer.ts";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import type { SheetOptions } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "../surface/solids.ts";
import { box, facetedSphere, holedPlate } from "./solids.ts";

// the browser backend's own service (the cpu default opens no browser for these sheets)
process.env.AGENT_ART_RENDERER = "browser";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

type Case = { name: string; mesh: Mesh; opts: SheetOptions };

async function corpus(): Promise<Case[]> {
  const colors = box(1, 0.5, 0.25);
  colors.faceColors = Array.from(
    { length: colors.indices.length },
    (_, i) => 0.2 + ((i * 37) % 60) / 100,
  );
  const { mesh: m } = await block();
  const l = unwrap(m, { size: 256 });
  const f = compose(m, l, bake(m, l, { occlusion: false }), [
    { id: "all", kind: "fill", colour: "#8a8c90" },
    {
      id: "top",
      kind: "fill",
      on: { face: "blk:base.top" },
      colour: "#e01010",
    },
  ]);
  return [
    { name: "clay", mesh: box(1, 0.5, 0.25), opts: { tile: 700 } },
    { name: "colors", mesh: colors, opts: { tile: 700, mode: "colors" } },
    {
      name: "sphere-look",
      mesh: facetedSphere(),
      opts: {
        tile: 700,
        views: ["front", "top"],
        look: { preset: "flat_studio" },
      },
    },
    {
      name: "textured",
      mesh: texturedMesh(m, l, f),
      opts: {
        tile: 700,
        mode: "textured",
        look: { preset: "flat_studio", ground: false },
      },
    },
    {
      name: "plate",
      mesh: holedPlate(),
      opts: { tile: 700, views: ["front"] },
    },
  ] as Case[];
}

test("a sheet on a reused page equals the same sheet on a first launch", async () => {
  const cases = await corpus();
  // first launch: no hold, so each Studio's close shuts the browser and the next one launches anew
  const first = new Map<string, string>();
  for (const c of cases) {
    const s = new Studio();
    try {
      first.set(c.name, sha((await s.sheet(c.mesh, c.opts)).png));
    } finally {
      await s.close();
    }
    assert.equal(
      rendererState().launched,
      false,
      "the browser closed after the last user",
    );
  }
  // reused: one warm browser and page, every case twice in a different order, across Studios
  const hold = holdRenderer();
  try {
    for (const order of [cases, [...cases].reverse()]) {
      for (const c of order) {
        const s = new Studio();
        try {
          assert.equal(
            sha((await s.sheet(c.mesh, c.opts)).png),
            first.get(c.name),
            `${c.name}: reused page`,
          );
        } finally {
          await s.close();
        }
        assert.equal(rendererState().warm, 1, "the page went back warm");
      }
    }
  } finally {
    await hold.release();
  }
  assert.equal(
    rendererState().launched,
    false,
    "released hold closes the browser",
  );
});

test("Studios in one process share one browser", async () => {
  const a = new Studio();
  const b = new Studio();
  try {
    await Promise.all([
      a.sheet(box(1, 1, 1), { views: ["front"], tile: 700 }),
      b.sheet(box(1, 1, 1), { views: ["front"], tile: 700 }),
    ]);
    assert.deepEqual(
      { ...rendererState(), warm: 0 },
      { launched: true, users: 2, holds: 0, warm: 0 },
    );
    await a.close();
    assert.equal(rendererState().launched, true, "still used by the other");
  } finally {
    await a.close();
    await b.close();
  }
  assert.equal(rendererState().launched, false);
});

test("binary transport: 16 MB of pixels go to the page and back unchanged", async () => {
  const s = new Studio();
  try {
    const w = 2048,
      h = 2048;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i++)
      rgba[i] = i % 4 === 3 ? 255 : (i * 2654435761) >>> 24;
    const png = await s.encode(w, h, rgba);
    assert.deepEqual([...png.subarray(0, 4)], [137, 80, 78, 71]);
    const back = await s.decode(png);
    assert.equal(back.width, w);
    assert.equal(back.rgba.length, rgba.length);
    assert.equal(sha(back.rgba), sha(rgba));
  } finally {
    await s.close();
  }
});
