// Prints {name: sha256 of the exported .glb} for every PLAIN_DEFS definition, using the Engine found
// under <root>/src (default: this repo). To record the base digests without touching the repo:
//   git archive next/3d src | tar -x -C <empty temp dir>
//   node test/fixtures/rounded-digest.mjs <that temp dir>
// The digests committed in rounded-plain.js came from the base commit this way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PLAIN_DEFS } from './rounded-plain.js';

export async function digests(root) {
  const { Engine } = await import(pathToFileURL(path.join(root, 'src', 'engine.js')).href);
  const out = {};
  for (const [name, parts] of Object.entries(PLAIN_DEFS)) {
    const e = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-dig-')) });
    e.run('model_create', { name, parts, unwrap: false });
    const r = e.run('model_export', { name, path: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-digo-')), `${name}.glb`) });
    out[name] = crypto.createHash('sha256').update(fs.readFileSync(r.file)).digest('hex');
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
  console.log(JSON.stringify(await digests(root), null, 2));
}
