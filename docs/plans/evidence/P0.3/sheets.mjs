// P0.3 evidence: the same art_model preview call drawn by the software rasterizer (before) and by three.js (after).
//   AGENT_ART_HOME=<temp dir> node docs/plans/evidence/P0.3/sheets.mjs [out dir, default: this folder]
// Writes <model>-software.png and <model>-three.png (the default 5-view sheet, 192 px views; the ship also as one
// 512 px game view) and sheets.json (renderer, GPU, sizes).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../../../src/engine.js';
import { closePreview, previewService } from '../../../../src/preview3/service.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] || here);
const home = process.env.AGENT_ART_HOME || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-sheets-'));
const e = new Engine({ home });

// crate: a painted wood texture, bevelled edges, metal corner caps
e.run('create', { name: 'crate_wood', width: 32, height: 32 });
e.run('draw', { canvas: 'crate_wood', commands: [
  { op: 'rect', color: '#8a5a32' }, { op: 'rect', x: 0, y: 0, w: 32, h: 3, color: '#5a3a20' }, { op: 'rect', x: 0, y: 29, w: 32, h: 3, color: '#5a3a20' },
  { op: 'rect', x: 0, y: 0, w: 3, h: 32, color: '#5a3a20' }, { op: 'rect', x: 29, y: 0, w: 3, h: 32, color: '#5a3a20' }, { op: 'line', x1: 3, y1: 3, x2: 28, y2: 28, color: '#6e4628' },
] });
e.run('model_create', { name: 'crate', parts: [
  { type: 'box', w: 32, h: 32, d: 32, texture: 'crate_wood', bevel: 2 },
  ...[[-15, 15], [15, 15], [-15, -15], [15, -15]].map(([x, z]) => ({ type: 'box', w: 4, h: 33, d: 4, color: '#6b6f75', at: [x, -0.5, z], material: 'bare_metal' })),
] });
// rifle: the fp_rifle template
e.run('model_create', { name: 'rifle', template: 'fp_rifle' });
// ship: the gunship template (~38k triangles)
e.run('model_create', { name: 'gunship', template: 'gunship' });
// materials v2: a brushed-metal canister (anisotropy, environment reflections) on a painted-hull plate
e.run('model_create', { name: 'canister', parts: [
  { type: 'cylinder', r: 14, h: 40, segments: 48, color: '#9aa3ad', material: 'brushed_metal' },
  { type: 'box', w: 60, h: 4, d: 40, color: '#3b4048', at: [0, -4, 0], material: 'painted_hull' },
] });

const calls = [
  ['crate', { name: 'crate' }],
  ['rifle', { name: 'rifle' }],
  ['canister-iso384', { name: 'canister', views: ['iso'], size: 384 }],
  ['gunship', { name: 'gunship' }],
  ['gunship-game512', { name: 'gunship', views: ['game'], size: 512 }],
];
const report = [];
try {
  for (const [file, a] of calls) {
    const s = e.run('model_preview', { ...a, renderer: 'software' });
    const t = await e.run('model_preview', { ...a, renderer: 'three' });
    fs.writeFileSync(path.join(out, `${file}-software.png`), s.image);
    fs.writeFileSync(path.join(out, `${file}-three.png`), t.image);
    report.push({ file, args: a, triangles: t.triangles, software: { renderer: s.renderer, bytes: s.image.length, ms: s.ms }, three: { renderer: t.renderer, bytes: t.image.length, ms: t.ms } });
    console.error(`${file}: software ${s.image.length} B, three ${t.image.length} B (${t.renderer})`);
  }
  const info = previewService().info;
  fs.writeFileSync(path.join(out, 'sheets.json'), JSON.stringify({ gl: info?.gl, kind: info?.kind, page: info?.page, sheets: report }, null, 2) + '\n');
} finally { await closePreview(); }
