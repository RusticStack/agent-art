// A generated block of one material, textured, and the median of each tile's middle: the solid
// the hard key tests render.
import { decodePNG } from "../../../src/base/png.js";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "../surface/solids.ts";
export async function greyBlock(colour = "#9a9ca0", roughness = 0.85) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 256 });
  const b = bake(mesh, l, { occlusion: false });
  return texturedMesh(
    mesh,
    l,
    compose(mesh, l, b, [{ id: "a", kind: "fill", colour, roughness }]),
  );
}

/** The median luminance of the middle of each tile (the model fills it). */
export function middles(s: Sheet, frac = 0.15) {
  const d = decodePNG(Buffer.from(s.png));
  return s.tiles.map((t) => {
    const v: number[] = [];
    let max = 0;
    for (let y = Math.round(t.h * (0.5 - frac)); y < t.h * (0.5 + frac); y++)
      for (
        let x = Math.round(t.w * (0.5 - frac));
        x < t.w * (0.5 + frac);
        x++
      ) {
        const i = ((t.y + y) * d.width + t.x + x) * 4;
        v.push(
          0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2],
        );
        max = Math.max(max, d.data[i], d.data[i + 1], d.data[i + 2]);
      }
    v.sort((a, b) => a - b);
    return { median: v[v.length >> 1], max };
  });
}

/** A tile's luminance, row by row. */
export function tileLum(s: Sheet, k = 0) {
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[k];
  const lum = new Float32Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      lum[y * t.w + x] =
        0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
    }
  return { lum, w: t.w, h: t.h, mpp: t.mpp! };
}
