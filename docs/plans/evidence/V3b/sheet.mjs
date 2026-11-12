// V3b: render the Skua blueprint sheet with the blueprint action (W3) and print its counts and problems.
// Run: node docs/plans/evidence/V3b/sheet.mjs [out.png]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { skuaBlueprint, counts } from './skua-blueprint.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src/engine.js')).href);
const home = process.env.V3B_HOME || 'C:/dev-overflow/claude-tmp/v3b/run/sheet';
fs.mkdirSync(home, { recursive: true });
const e = new Engine({ home });
const bp = skuaBlueprint();
const r = e.run('model_blueprint', { name: 'skua_bp', blueprint: bp, force: true, size: Number(process.env.SHEET_PX || 1400) });
const out = process.argv[2] || path.join(home, 'skua-sheet.png');
if (r.image) fs.writeFileSync(out, Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
const { image, ...rest } = r;
console.log(JSON.stringify({ counts: counts(bp), ...rest }).slice(0, 1500));
process.exit(0);
