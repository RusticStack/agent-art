// HUD file helpers: size arguments, image loading, output folders.
import fs from 'node:fs';
import { decodePNG } from '../base/png.js';
import { decodeJPEG } from '../base/jpeg.js';
import { decodeWebP, isWebP } from '../base/webp.js';

export const sizeArg = (v, def, what = 'size') => {
  if (v === undefined) return def;
  if (typeof v === 'string' && /^\d+x\d+$/i.test(v)) v = v.toLowerCase().split('x').map(Number);
  if (!(Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && x >= 64 && x <= 8192))) throw new Error(`${what} must be [width, height] in whole px, 64-8192 (e.g. [1920, 1080] or "1920x1080")`);
  return v;
};

/**
 * An image from a file path or an engine canvas name -> {width, height, data} (RGBA). Z2 (U5): files are read by
 * their signature: PNG, JPEG (baseline and progressive) and lossless WebP.
 */
export function loadImage(engine, ref, what = 'image') {
  if (typeof ref !== 'string' || !ref) throw new Error(`${what} must be an image path (PNG, JPEG or lossless WebP) or an Agent Art canvas name`);
  const d = engine.docs.get(ref);
  if (d && !/\.(png|jpe?g|webp)$/i.test(ref)) { const fh = d.frameHeight || d.height; return { width: d.width, height: fh, data: d.composite().slice(0, d.width * fh * 4) }; }
  const p = engine.resolvePath(ref, engine.exportDir);
  if (!fs.existsSync(p)) throw new Error(`${what} "${ref}" not found (${p}): give an image path (PNG, JPEG or lossless WebP; absolute, "./relative" or under the exports folder) or an Agent Art canvas name`);
  const buf = fs.readFileSync(p);
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return decodePNG(buf);
    if (buf[0] === 0xff && buf[1] === 0xd8) return decodeJPEG(buf);
    if (isWebP(buf)) return decodeWebP(buf);
  } catch (e) { throw new Error(`${what} "${ref}": ${e.message}`); }
  throw new Error(`${what} "${ref}" is not a PNG, JPEG or WebP file (read by signature): convert it to PNG first`);
}

export const outDir = (engine, a, sub = 'hud') => { const d = engine.resolvePath(a.out || sub, engine.exportDir); fs.mkdirSync(d, { recursive: true }); return d; };
