// Picture backend: the only file that imports the picture library (sharp).
// Decode to a pixel buffer, encode PNG, crop, scale, draw an SVG layer on top.
import type SharpT from "sharp";

// libvips keeps up to 50 MB of finished operations for reuse by default. Every call here is a
// one-shot decode or encode of new bytes, so the cache only holds memory: it is off.
// Loaded on first use, so the server bundle does not import it at start (the package does not ship it;
// `agent-art setup 3d` or a development checkout provides it).
let lib: typeof SharpT | null = null;
async function sharpLib(): Promise<typeof SharpT> {
  if (!lib) {
    lib = (await import("sharp")).default;
    lib.cache(false);
  }
  return lib;
}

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
  const { data, info } = await (
    await sharpLib()
  )(input)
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
  const m = await (await sharpLib())(input).metadata();
  return { width: m.width ?? 0, height: m.height ?? 0 };
}

/** Encode a raster as PNG, to a file or to a buffer. */
export async function encodePng(r: Raster, out?: string): Promise<Uint8Array> {
  const img = (await sharpLib())(Buffer.from(r.data), {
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
 * Decode a picture to RGBA rows in sRGB (the look service's `decode`, package B5: in Node instead
 * of the studio page's canvas). Alpha is kept (255 where the file has none).
 */
export async function decodeRgba(
  input: Uint8Array,
): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const { data, info } = await (
    await sharpLib()
  )(input)
    .toColourspace("srgb")
    .ensureAlpha()
    .raw({ depth: "uchar" })
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, rgba: new Uint8Array(data) };
}

/** RGBA rows as PNG bytes (the look service's `encode`, package B5: `src/base/png.js`, no page). */
export async function encodeRgba(
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<Uint8Array> {
  const { encodePNG } = await import("../../base/png.js");
  return encodePNG(width, height, rgba) as Uint8Array;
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
  const crop = await (
    await sharpLib()
  )(input)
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
  await (
    await sharpLib()
  )(crop)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toFile(out);
  return { width: W, height: H };
}
