// V3: cost of each ship's final reproducible build through the tool: calls, request and reply characters,
// triangles, parts by type, glb size. Writes docs/plans/evidence/V3/stats.json.
import fs from 'node:fs';
import path from 'node:path';
import { engine, OUT } from './lib.mjs';

const SHIPS = { kite: './ship-a-kite.mjs', bulwark: './ship-b-bulwark.mjs', tern: './ship-c-tern.mjs', heron: './ship-d-heron.mjs' };
const stats = {};
for (const [name, mod] of Object.entries(SHIPS)) {
  const { DEF, prepare } = await import(mod);
  const e = engine(`measure-${name}`);
  let kit = 0; // texture calls (art_canvas create + art_draw per canvas)
  if (prepare) { await prepare(e); kit = 16; }
  const calls = [['create', DEF], ['preview', { name, renderer: 'three', views: ['iso', 'side'], size: 512 }], ['export', { name, atlas: true }]];
  let req = 0, rep = 0, created = null, exported = null;
  for (const [action, args] of calls) {
    const a = { action, ...args };
    req += JSON.stringify(a).length;
    const r = await e.run(`model_${action}`, args);
    const { image, ...rest } = r; // the MCP reply carries the image as an image block, not text
    rep += JSON.stringify(rest).length;
    if (action === 'create') created = r;
    if (action === 'export') exported = r;
  }
  const types = {};
  for (const p of DEF.parts) types[p.type] = (types[p.type] || 0) + 1;
  const glb = path.join(OUT, 'glb', `${name}.glb`);
  stats[name] = { calls: calls.length + kit, texture_calls: kit, request_chars: req, reply_chars: rep, parts: DEF.parts.length, part_types: types, triangles: created.triangles, size_m: created.size_m, export_triangles: exported.triangles, export_materials: exported.materials, nodes: exported.nodes, glb_bytes: fs.existsSync(glb) ? fs.statSync(glb).size : null, sockets: Object.keys(DEF.sockets || {}).length, clips: Object.keys(DEF.clips || {}) };
  console.log(name, JSON.stringify(stats[name]));
}
fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(stats, null, 1) + '\n');
process.exit(0);
