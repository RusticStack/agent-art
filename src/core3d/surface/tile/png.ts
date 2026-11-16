// PNG files for the tile's maps: 8-bit grey, RGB or RGBA, and 16-bit grey (the height map, so a
// smooth relief is not cut into terraces). The released encoder writes RGBA8 only.
import zlib from "node:zlib";
import { crc32 } from "../../../base/png.js";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * Encode samples (8-bit: Uint8Array; 16-bit: Uint16Array) with `channels` 1 (grey), 3 (RGB) or 4
 * (RGBA). Rows are filtered "up" (good on smooth maps, cheap).
 */
export function encodePng(
  width: number,
  height: number,
  channels: 1 | 3 | 4,
  data: Uint8Array | Uint16Array,
): Buffer {
  const depth = data instanceof Uint16Array ? 16 : 8;
  const bpp = channels * (depth / 8);
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  const row = Buffer.alloc(stride);
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    if (depth === 8) {
      const src = data as Uint8Array;
      for (let i = 0; i < stride; i++) row[i] = src[y * stride + i];
    } else {
      const src = data as Uint16Array;
      const n = width * channels;
      for (let i = 0; i < n; i++) {
        const v = src[y * n + i];
        row[i * 2] = v >> 8;
        row[i * 2 + 1] = v & 255;
      }
    }
    const o = y * (stride + 1);
    raw[o] = 2; // up
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (row[i] - prev[i]) & 255;
    row.copy(prev);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Read back a 16-bit grey PNG this module wrote (for tests): the samples. */
export function decodeGrey16(png: Buffer): {
  width: number;
  height: number;
  data: Uint16Array;
} {
  let p = 8;
  let width = 0,
    height = 0;
  const idat: Buffer[] = [];
  while (p < png.length) {
    const len = png.readUInt32BE(p);
    const type = png.toString("ascii", p + 4, p + 8);
    const d = png.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = d.readUInt32BE(0);
      height = d.readUInt32BE(4);
      if (d[8] !== 16 || d[9] !== 0)
        throw new Error("tile png: not a 16-bit grey PNG");
    } else if (type === "IDAT") idat.push(d);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 2;
  const out = new Uint16Array(width * height);
  const prev = Buffer.alloc(stride);
  const row = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1);
    const f = raw[o];
    for (let i = 0; i < stride; i++) {
      const x = raw[o + 1 + i];
      const a = i >= 2 ? row[i - 2] : 0,
        b = prev[i],
        c = i >= 2 ? prev[i - 2] : 0;
      let v = x;
      if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a),
          pb = Math.abs(pp - b),
          pc = Math.abs(pp - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      row[i] = v & 255;
    }
    for (let i = 0; i < width; i++)
      out[y * width + i] = (row[i * 2] << 8) | row[i * 2 + 1];
    row.copy(prev);
  }
  return { width, height, data: out };
}
