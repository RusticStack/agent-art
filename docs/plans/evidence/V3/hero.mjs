// V3: one large hero render per ship at the angle of its closest reference, for the side-by-side sheets
// (sbs.py puts the reference next to it). Run: node docs/plans/evidence/V3/hero.mjs [kite|bulwark|tern|heron ...]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { engine, SCRATCH } from './lib.mjs';

const { encodePNG, decodePNG } = await import(pathToFileURL(path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../../../src/png.js')).href);
const SHIPS = {
  kite: ['./ship-a-kite.mjs', { yaw: 320, pitch: 38, perspective: true, fov: 26 }],
  bulwark: ['./ship-b-bulwark.mjs', { yaw: 290, pitch: 6, perspective: true, fov: 26 }],
  tern: ['./ship-c-tern.mjs', { yaw: 35, pitch: 30, perspective: true, fov: 26 }],
  heron: ['./ship-d-heron.mjs', { yaw: 325, pitch: 34, perspective: true, fov: 26 }],
};
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SHIPS)) {
  const [mod, view] = SHIPS[name];
  const { DEF, prepare } = await import(mod);
  const e = engine(name);
  if (prepare) await prepare(e);
  await e.run('model_create', DEF);
  const r = await e.run('model_preview', { name, renderer: 'three', size: 760, views: [{ label: name, ...view }], lighting: 'studio', background: '#5a5d63' });
  const im = decodePNG(Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
  fs.writeFileSync(path.join(SCRATCH, `${name}-hero.png`), encodePNG(im.width, im.height, im.data));
  console.log(name, 'ok');
}
process.exit(0);
