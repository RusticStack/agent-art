// Pixel buffer and layer compositing: an RGBA8 layer and the stack composite
// (visibility, opacity and blend modes). Moved from the 2D canvas module, which re-exports both.
import { blendOver } from './color.js';
import { blendChannel } from './numeric.js';

/** One RGBA8 layer: name, visible, opacity 0..1, blend mode (see BLEND_MODES), data. */
export class Layer {
  /**
   * @param {string} name
   * @param {number} width
   * @param {number} height
   * @param {ArrayLike<number> | null} [data] copied when given
   */
  constructor(name, width, height, data = null) {
    this.name = name;
    this.visible = true;
    this.opacity = 1;
    this.blend = 'normal';
    this.data = data ? new Uint8ClampedArray(data) : new Uint8ClampedArray(width * height * 4);
  }
  /** @returns {Layer} a copy with its own pixels */
  clone() {
    const l = new Layer(this.name, 0, 0, this.data);
    l.visible = this.visible;
    l.opacity = this.opacity;
    l.blend = this.blend;
    return l;
  }
}

/**
 * Composite layers (with visibility, opacity and blend modes) into a new RGBA buffer.
 * @param {{ visible: boolean, data: Uint8ClampedArray, blend?: string, opacity?: number }[]} layers bottom first
 * @param {number} length bytes (width * height * 4)
 * @returns {Uint8ClampedArray}
 */
export function compositeLayers(layers, length) {
  const out = new Uint8ClampedArray(length);
  for (const l of layers) {
    if (!l.visible) continue;
    const d = l.data, mode = l.blend || 'normal', op = l.opacity ?? 1;
    for (let p = 0; p < length; p += 4) {
      const sa = d[p + 3];
      if (!sa) continue;
      if (mode === 'normal' || out[p + 3] === 0) {
        if (mode !== 'normal' && out[p + 3] === 0) continue; // blend layers only affect what is below
        if (sa === 255 && op >= 1) { out[p] = d[p]; out[p + 1] = d[p + 1]; out[p + 2] = d[p + 2]; out[p + 3] = 255; continue; }
        const c = blendOver([out[p], out[p + 1], out[p + 2], out[p + 3]], [d[p], d[p + 1], d[p + 2], sa], op);
        out[p] = c[0]; out[p + 1] = c[1]; out[p + 2] = c[2]; out[p + 3] = c[3];
        continue;
      }
      const a = (sa / 255) * op;
      for (let k = 0; k < 3; k++) out[p + k] = out[p + k] * (1 - a) + blendChannel(mode, out[p + k], d[p + k]) * a;
    }
  }
  return out;
}
