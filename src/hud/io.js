// HUD file helpers: size arguments, image loading, output folders.
import fs from 'node:fs';
import { decodePNG } from '../png.js';

export const sizeArg = (v, def, what = 'size') => {
  if (v === undefined) return def;
  if (typeof v === 'string' && /^\d+x\d+$/i.test(v)) v = v.toLowerCase().split('x').map(Number);
  if (!(Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && x >= 64 && x <= 8192))) throw new Error(`${what} must be [width, height] in whole px, 64-8192 (e.g. [1920, 1080] or "1920x1080")`);
  return v;
};

/** An image from a file path (PNG) or an engine canvas name -> {width, height, data} (RGBA). */
export function loadImage(engine, ref, what = 'image') {
  if (typeof ref !== 'string' || !ref) throw new Error(`${what} must be a PNG path or an Agent Art canvas name`);
  const d = engine.docs.get(ref);
  if (d && !/\.png$/i.test(ref)) { const fh = d.frameHeight || d.height; return { width: d.width, height: fh, data: d.composite().slice(0, d.width * fh * 4) }; }
  const p = engine.resolvePath(ref, engine.exportDir);
  if (!fs.existsSync(p)) throw new Error(`${what} "${ref}" not found (${p}): give a PNG path (absolute, "./relative" or under the exports folder) or an Agent Art canvas name`);
  const buf = fs.readFileSync(p);
  if (buf[0] !== 0x89 || buf[1] !== 0x50) throw new Error(`${what} "${ref}" is not a PNG (only PNG is read; convert JPG screenshots to PNG first)`);
  return decodePNG(buf);
}

export const outDir = (engine, a, sub = 'hud') => { const d = engine.resolvePath(a.out || sub, engine.exportDir); fs.mkdirSync(d, { recursive: true }); return d; };
