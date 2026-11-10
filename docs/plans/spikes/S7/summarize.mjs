// Prints the browser.jsonl results as a table.   node summarize.mjs [three tag]
import fs from 'node:fs';
import path from 'node:path';
import { OUTDIR } from './lib.mjs';
const tag = process.argv[2];
const rows = fs.readFileSync(path.join(OUTDIR, 'browser.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => !tag || r.three === tag);
console.log(['file', 'three', 'MB', 'parse_ms', 'first_render_ms', 'frame_ms', 'geoms', 'texs', 'tex_fmt', 'tex_MB_gpu', 'geom_MB', 'heap_MB'].join('\t'));
for (const r of rows) {
  if (r.error) { console.log([r.file, r.three, 'ERROR', String(r.error).slice(0, 200).replace(/\s+/g, ' ')].join('\t')); continue; }
  console.log([r.file, r.three, (r.glb_bytes / 1048576).toFixed(2), r.parse_ms, r.first_render_ms, r.frame_ms, r.info.geometries, r.info.textures, (r.ktx2_formats || []).join('/') || 'RGBA8', (r.texture_bytes_gpu_est / 1048576).toFixed(2), (r.geometry_bytes_in_ram_and_vram / 1048576).toFixed(2), r.js_heap_delta ? (r.js_heap_delta / 1048576).toFixed(1) : ''].join('\t'));
}
