// Picture backend: the only file that imports the picture library (sharp).
// Decode to a pixel buffer, encode PNG, crop, scale, draw an SVG layer on top.
import sharp from "sharp";

/** Interleaved 8-bit pixels, row by row. */
export type Raster = {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
};

/** Crop rectangle in the picture's own pixels. */
export type Rect = { x: number; y: number; w: number; h: number };

/** Decode any picture file (or encoded buffer) to RGB pixels. */
export async function decode(input: string | Uint8Array): Promise<Raster> {
  const { data, info } = await sharp(input)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    channels: info.channels,
    data: new Uint8Array(data),
  };
}

/** Width and height of a picture file without decoding all of it. */
export async function size(
  input: string,
): Promise<{ width: number; height: number }> {
  const m = await sharp(input).metadata();
  return { width: m.width ?? 0, height: m.height ?? 0 };
}

/** Encode a raster as PNG, to a file or to a buffer. */
export async function encodePng(r: Raster, out?: string): Promise<Uint8Array> {
  const img = sharp(Buffer.from(r.data), {
    raw: {
      width: r.width,
      height: r.height,
      channels: r.channels as 1 | 2 | 3 | 4,
    },
  }).png();
  if (out) await img.toFile(out);
  return new Uint8Array(await img.toBuffer());
}

/**
 * Crop `rect` of the picture, scale it by `zoom`, add a dark margin (left, top) for labels,
 * draw `svg` (in output pixels, margin included) over it and write a PNG.
 */
export async function renderCrop(
  input: string | Uint8Array,
  rect: Rect,
  zoom: number,
  margin: { left: number; top: number },
  svg: string,
  out: string,
  smooth = false,
): Promise<{ width: number; height: number }> {
  const w = Math.round(rect.w * zoom);
  const h = Math.round(rect.h * zoom);
  const crop = await sharp(input)
    .removeAlpha()
    .extract({ left: rect.x, top: rect.y, width: rect.w, height: rect.h })
    .resize(w, h, { kernel: smooth ? "lanczos3" : "nearest" })
    .extend({
      left: margin.left,
      top: margin.top,
      right: 0,
      bottom: 0,
      background: { r: 24, g: 24, b: 28 },
    })
    .png()
    .toBuffer();
  const W = w + margin.left;
  const H = h + margin.top;
  await sharp(crop)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toFile(out);
  return { width: W, height: H };
}
