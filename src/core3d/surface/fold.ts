// A layer stack composited as it is built: each pushed layer is laid over the running result at
// once and can then be dropped, so a stack holds one RGBA picture instead of every layer. The
// per-pixel rule is `compositeLayers` (src/base/layers.js) unchanged, and that composite is a fold
// over the layers bottom first, so the running result after the last push holds the same bytes.

import { blendOver } from "../../base/color.js";
import { Layer } from "../../base/layers.js";
import { blendChannel } from "../../base/numeric.js";

/** What a pushed layer needs: as `Layer` of src/base/layers.js. */
export interface FoldLayer {
  visible: boolean;
  data: Uint8ClampedArray;
  blend?: string;
  opacity?: number;
}

export class LayerFold {
  /** The composite so far (RGBA, `texels` x 4 bytes). */
  readonly out: Uint8ClampedArray;

  /** A stack whose bottom layer is `rgb` at full alpha everywhere (as a filled bottom layer). */
  constructor(texels: number, rgb: number[]) {
    const out = new Uint8ClampedArray(texels * 4);
    for (let i = 0; i < texels; i++)
      out.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
    this.out = out;
  }

  /** Lays one layer over the composite (the body of `compositeLayers` for one layer). */
  push(l: FoldLayer): void {
    if (!l.visible) return;
    const out = this.out;
    const length = out.length;
    const d = l.data,
      mode = l.blend || "normal",
      op = l.opacity ?? 1;
    for (let p = 0; p < length; p += 4) {
      const sa = d[p + 3];
      if (!sa) continue;
      if (mode === "normal" || out[p + 3] === 0) {
        if (mode !== "normal" && out[p + 3] === 0) continue; // blend layers only affect what is below
        if (sa === 255 && op >= 1) {
          out[p] = d[p];
          out[p + 1] = d[p + 1];
          out[p + 2] = d[p + 2];
          out[p + 3] = 255;
          continue;
        }
        const c = blendOver(
          [out[p], out[p + 1], out[p + 2], out[p + 3]],
          [d[p], d[p + 1], d[p + 2], sa],
          op,
        );
        out[p] = c[0];
        out[p + 1] = c[1];
        out[p + 2] = c[2];
        out[p + 3] = c[3];
        continue;
      }
      const a = (sa / 255) * op;
      for (let k = 0; k < 3; k++)
        out[p + k] =
          out[p + k] * (1 - a) + blendChannel(mode, out[p + k], d[p + k]) * a;
    }
  }

  /** A copy of the composite so far (what `compositeLayers` of the stack returned). */
  copy(): Uint8ClampedArray {
    return this.out.slice();
  }
}

/**
 * Layers drawn into one shared picture, cleared on each call: for layers that are pushed into a
 * fold before the next one is asked for (the fold reads a layer only while it is pushed). The
 * layer is as `new Layer(name, w, h)`: visible, opacity 1, blend normal, every byte 0.
 */
export function scratchLayers(texels: number): (name: string) => Layer {
  let data: Uint8ClampedArray<ArrayBuffer> | null = null;
  return (name) => {
    const l = new Layer(name, 0, 0);
    data = data ? data.fill(0) : new Uint8ClampedArray(texels * 4);
    l.data = data;
    return l;
  };
}
