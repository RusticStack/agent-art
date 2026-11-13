// Picture files in and out: one entry point that reads PNG, JPEG and lossless WebP by their signature, and PNG
// at 16 bits per channel (read and write) for height maps, masks and references that need more than 256 levels.
// 8-bit PNG writing is encodePNG in png.js. Colour profiles (iCCP, gAMA, cHRM, sRGB chunks, JPEG APP2, WebP ICCP)
// are ignored: pixels are returned as stored.
import zlib from 'node:zlib';
import { crc32, decodePNG, encodePNG } from './png.js';
import { decodeJPEG } from './jpeg.js';
import { decodeWebP, isWebP } from './webp.js';

/** @typedef {{width: number, height: number, data: Uint8ClampedArray | Uint8Array}} Image8 straight-alpha RGBA, 8 bits */
/** @typedef {{width: number, height: number, data: Uint16Array}} Image16 straight-alpha RGBA, 16 bits */

/** What each format supports here. The 16-bit reader is decodePNG16; every other reader returns 8 bits. */
export const IMAGE_FORMATS = {
  png: { read: true, write: true, depths: [1, 2, 4, 8, 16], writeDepths: [8, 16], profiles: 'ignored' },
  jpeg: { read: true, write: false, depths: [8], note: 'baseline, extended sequential and progressive Huffman; lossless and arithmetic refused', profiles: 'ignored' },
  webp: { read: true, write: false, depths: [8], note: 'lossless (VP8L) only; lossy and animated refused', profiles: 'ignored' },
};

/**
 * The format of a file from its first bytes: "png" | "jpeg" | "webp" | null.
 * @param {Uint8Array} buf
 */
export function imageFormat(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  if (isWebP(buf)) return 'webp';
  return null;
}

/**
 * Any supported picture file -> 8-bit RGBA. Throws naming the format when it is not supported.
 * @param {Uint8Array} buf
 * @returns {Image8}
 */
export function readImage(buf) {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const f = imageFormat(d);
  if (f === 'png') return decodePNG(Buffer.from(d.buffer, d.byteOffset, d.byteLength));
  if (f === 'jpeg') return decodeJPEG(d);
  if (f === 'webp') return decodeWebP(d);
  throw new Error('not a PNG, JPEG or WebP file (read by its first bytes): convert it to PNG first');
}

/**
 * 8-bit RGBA -> PNG file bytes (8 bits per channel). Same as encodePNG, named for symmetry with writePNG16.
 * @param {Image8} img
 */
export const writePNG = (img) => encodePNG(img.width, img.height, img.data);

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * 16-bit pixels -> PNG file bytes, 16 bits per channel. channels: 1 (grey), 2 (grey + alpha), 3 (RGB) or 4 (RGBA);
 * data holds width * height * channels values 0..65535 in that order.
 * @param {number} width
 * @param {number} height
 * @param {Uint16Array} data
 * @param {1|2|3|4} [channels]
 */
export function writePNG16(width, height, data, channels = 4) {
  const TYPE = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  if (TYPE === undefined) throw new Error(`writePNG16: channels must be 1, 2, 3 or 4 (got ${channels})`);
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) throw new Error('writePNG16: width and height must be whole numbers above 0');
  if (data.length !== width * height * channels) throw new Error(`writePNG16: data has ${data.length} values, expected ${width * height * channels} (width * height * channels)`);
  const stride = width * channels * 2, raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1) + 1, s = y * width * channels;
    for (let i = 0; i < width * channels; i++) raw.writeUInt16BE(data[s + i], o + i * 2);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16;
  ihdr[9] = TYPE;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/**
 * A PNG at full precision -> 16-bit RGBA. 16-bit files keep every level; 8-bit and lower are scaled up exactly
 * (v * 65535 / max). Palette and interlaced files are read through decodePNG (8 bits, then scaled).
 * @param {Uint8Array} buf
 * @returns {Image16 & {depth: number}}
 */
export function readPNG16(buf) {
  const d = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (imageFormat(d) !== 'png') throw new Error('readPNG16: not a PNG file');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= d.length) {
    const len = d.readUInt32BE(pos), t = d.toString('ascii', pos + 4, pos + 8), body = d.subarray(pos + 8, pos + 8 + len);
    if (t === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (t === 'IDAT') idat.push(body);
    else if (t === 'IEND') break;
    pos += 12 + len;
  }
  if (type === 3 || interlace || depth < 8) {
    const img = decodePNG(d), out = new Uint16Array(img.data.length);
    for (let i = 0; i < out.length; i++) out[i] = img.data[i] * 257;
    return { width: img.width, height: img.height, depth, data: out };
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (!ch) throw new Error(`readPNG16: colour type ${type} is not supported`);
  const bpp = (ch * depth) / 8, stride = width * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), o = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[o + i - bpp] : 0, b = y ? px[o - stride + i] : 0, c = y && i >= bpp ? px[o - stride + i - bpp] : 0;
      px[o + i] = (src[i] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0)) & 255;
    }
  }
  const out = new Uint16Array(width * height * 4), get = depth === 16 ? (i) => px.readUInt16BE(i * 2) : (i) => px[i] * 257;
  for (let p = 0; p < width * height; p++) {
    const s = p * ch, o = p * 4;
    if (ch <= 2) { const g = get(s); out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = ch === 2 ? get(s + 1) : 65535; }
    else { out[o] = get(s); out[o + 1] = get(s + 1); out[o + 2] = get(s + 2); out[o + 3] = ch === 4 ? get(s + 3) : 65535; }
  }
  return { width, height, depth, data: out };
}
