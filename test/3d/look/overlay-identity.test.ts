// The reference row on the cpu path (package B6c): picture crop and scale, the model at the
// picture's scale and shift, mask, gap, outline, near and far edges, opacity and outline labels
// give the same bytes and numbers in native on 1, 4 and 24 threads and in WASM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type { RasterKernels } from "../../../src/core3d/backends/kernels.ts";
import {
  cpuSheet,
  cpuUnsupported,
  referencePixels,
} from "../../../src/core3d/look/compose.ts";
import { encodePNG } from "../../../src/base/png.js";
import { box } from "./solids.ts";

const f32 = (a: ArrayLike<number>) =>
  new Uint8Array(Float32Array.from(a).buffer);
const u32 = (a: ArrayLike<number>) =>
  new Uint8Array(Uint32Array.from(a).buffer);

/** A light picture with a dark textured rectangle, moved 5 px from the 0.4 x 0.2 m box at 1 mm/px. */
function picture(): Uint8Array {
  const W = 300,
    H = 200;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = x >= 55 && x < 255 && y >= 50 && y < 150;
      const v = inside ? 40 + ((x * 7 + y * 3) % 11) : 230;
      rgba.set([v, v, v, 255], (y * W + x) * 4);
    }
  return encodePNG(W, H, rgba);
}

function request(extra: Record<string, unknown>, ref: Record<string, unknown>) {
  const m = box(0.4, 0.2, 0.1);
  return {
    positions: f32(m.positions),
    indices: u32(m.indices),
    faceColors: null,
    useColors: false,
    edges: "feature",
    scale: { mode: "fit" },
    focus: null,
    views: [{ name: "top", az: 0, el: 90 }],
    tile: 96,
    band: 40,
    gap: 8,
    columns: 1,
    reference: {
      data: picture(),
      mime: "image/png",
      height: 120,
      view: { name: "front", az: 0, el: 0 },
      mpp: 0.002,
      ...ref,
    },
    referenceExtra: {
      outlines: [
        {
          name: "body",
          label: "body",
          points: [
            [50, 50],
            [250, 50],
            [250, 150],
            [50, 150],
          ],
          closed: true,
          colour: "#ff9a1f",
          dashed: false,
        },
        {
          name: "tip",
          label: "a long tip name",
          points: [
            [200, 60],
            [204, 60],
            [204, 64],
          ],
          closed: true,
          colour: "#4fd1ff",
          dashed: true,
        },
      ],
      gap: true,
      hidden: "faint",
      ...extra,
    },
  };
}

test("reference row: native threads and WASM give equal bytes and numbers", async (t) => {
  const nat = loadKernels("native");
  const wasm = loadKernels("wasm");
  if (
    typeof nat === "string" ||
    typeof wasm === "string" ||
    !nat.raster ||
    !wasm.raster
  ) {
    t.skip("native renderer not built");
    return;
  }
  const kinds: [Record<string, unknown>, Record<string, unknown>][] = [
    [{}, {}],
    [
      { opacity: 0.5 },
      { crop: [20.5, 30, 250, 140.5], flip: true, at: [150, 100] },
    ],
    [{ hidden: "full", gap: false }, {}],
    [{ hidden: "off" }, { view: { name: "corner", az: 30, el: 20 } }],
  ];
  for (const [extra, ref] of kinds) {
    const req = request(extra, ref) as Record<string, unknown>;
    req.referencePixels = await referencePixels(req as never);
    assert.equal(cpuUnsupported(req as never), null);
    const run = (r: RasterKernels, threads: number) => {
      const s = cpuSheet(req as never, r, { threads });
      return JSON.stringify({
        png: createHash("sha256").update(s.png).digest("hex"),
        tiles: s.tiles,
        overlay: s.overlay,
        key: (s as { outlineKey?: string[] }).outlineKey,
      });
    };
    const want = run(wasm.raster, 1);
    for (const th of [1, 4, 24])
      assert.equal(
        run(nat.raster, th),
        want,
        `${JSON.stringify(extra)} ${th} threads`,
      );
    const w = JSON.parse(want);
    assert.deepEqual(
      w.tiles.slice(0, 3).map((x: { name: string }) => x.name),
      ["reference", ref.view ? "corner" : "front", "overlay"],
    );
  }
});
