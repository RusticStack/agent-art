// P1.1 + P1.2 evidence: normals and bevels in style "smooth", drawn by preview {renderer:"three"}.
//   AGENT_ART_HOME=<temp dir> node docs/plans/evidence/P1.1/sheets.mjs <before|after> [out dir, default: this folder]
// "before" runs the definitions the tool understood before P1.1 (number bevel = one chamfer, no bevel on cylinders,
// insets, taper); "after" the same models with the P1.1 normal pass and P1.2 bevels. Writes <case>-<phase>.png
// and <phase>.json (triangles per case). Light background (#cfd2d6) so dark parts and shading seams read. sheet.mjs then joins each before / after pair side by side.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../../../src/engine.js';
import { closePreview } from '../../../../src/preview3/service.js';
import { gunModel } from '../../../../src/fpkit.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const phase = process.argv[2] === 'after' ? 'after' : 'before';
const out = path.resolve(process.argv[3] || here);
const home = process.env.AGENT_ART_HOME || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-p11-'));
const e = new Engine({ home });
const A = phase === 'after';
const S = { style: 'smooth', unwrap: false };

// (a) bevelled box: flat faces, soft edges
e.run('model_create', { name: 'bevel_box', ...S, class: 'prop', parts: [{ type: 'box', w: 0.4, h: 0.3, d: 0.3, color: '#b8bcc4', material: 'painted_metal', bevel: A ? { width: 0.03, segments: 3 } : 0.03 }] });
// (b) box with a cylindrical boolean cut: no shading seam round the hole
e.run('model_create', { name: 'bool_box', ...S, class: 'prop', parts: [
  { type: 'box', w: 0.4, h: 0.2, d: 0.3, color: '#c9cdd4', material: 'painted_metal' },
  { type: 'cylinder', r: 0.07, h: 0.4, segments: 24, at: [0, -0.1, 0], boolean: 'subtract' },
] });
// (b2) union of two bevelled boxes: the flat faces stay flat across the union, the bevels stay soft
e.run('model_create', { name: 'union_box', ...S, class: 'prop', parts: [
  { type: 'box', w: 0.4, h: 0.2, d: 0.3, color: '#c9cdd4', material: 'painted_metal', bevel: A ? { width: 0.02, segments: 3 } : 0.02 },
  { type: 'box', w: 0.2, h: 0.3, d: 0.1, at: [0.1, 0.05, 0.05], color: '#c9cdd4', material: 'painted_metal', bevel: A ? { width: 0.01, segments: 2 } : 0.01, boolean: 'union' },
] });
// (c) 16-segment cylinder: round in smooth, faceted with normals:"flat"
e.run('model_create', { name: 'cyl16', ...S, class: 'prop', parts: [
  { type: 'cylinder', r: 0.12, h: 0.3, segments: 16, color: '#9aa3ad', material: 'painted_metal', at: [-0.16, 0, 0] },
  { type: 'cylinder', r: 0.12, h: 0.3, segments: 16, color: '#9aa3ad', material: 'painted_metal', at: [0.16, 0, 0], ...(A ? { normals: 'flat' } : { flat: true }) },
] });
// (d1) the kit rifle (fp kit gun "rifle", cm) switched to smooth (metres), bevel:"auto" on every part that takes a bevel after
const g = gunModel('rifle');
e.run('model_create', { name: 'kit_rifle', unwrap: false, parts: g.parts, scale: g.scale, grid: g.grid, origin: g.origin, sockets: g.sockets, poses: g.poses });
e.run('model_update', { name: 'kit_rifle', style: 'smooth', class: 'fp_weapon' });
if (A) {
  const parts = e.run('model_info', { name: 'kit_rifle' }).parts_def;
  const set = {};
  // every part type that takes a bevel gets bevel:"auto" (a number bevel it had is replaced)
  const TAKES = ['box', 'inset', 'wall', 'floor', 'slab', 'ledge', 'cylinder', 'cone', 'prism', 'shape', 'loft', 'tube', 'sweep', 'wing_panel', 'hull'];
  parts.forEach((p, i) => { if (TAKES.includes(p.type)) set[i] = { bevel: 'auto' }; });
  e.run('model_update', { name: 'kit_rifle', set });
}
// (d2) a prop: supply crate with recessed side panels, lid, handles, feet and a vent
const bev = A ? { bevel: 'auto' } : {};
e.run('model_create', { name: 'crate', ...S, class: 'prop', parts: [
  { type: 'box', w: 0.8, h: 0.42, d: 0.5, color: '#d8d4c8', material: 'painted_metal', insets: [{ face: 'front', rect: [0.08, 0.08, 0.64, 0.26], depth: 0.02 }, { face: 'left', rect: [0.08, 0.08, 0.34, 0.26], depth: 0.02 }, { face: 'right', rect: [0.08, 0.08, 0.34, 0.26], depth: 0.02 }], ...bev },
  { type: 'box', w: 0.84, h: 0.08, d: 0.54, at: [0, 0.42, 0], color: '#3d6e8c', material: 'painted_metal', taper: [0.94, 1], ...bev },
  { type: 'box', w: 0.2, h: 0.04, d: 0.05, at: [-0.25, 0.5, 0], color: '#2a2c30', material: 'rubber', ...bev },
  { type: 'box', w: 0.2, h: 0.04, d: 0.05, at: [0.25, 0.5, 0], color: '#2a2c30', material: 'rubber', ...bev },
  ...[[-0.34, -0.19], [0.34, -0.19], [-0.34, 0.19], [0.34, 0.19]].map((at) => ({ type: 'cylinder', r: 0.04, h: 0.03, segments: 16, at: [at[0], -0.03, at[1]], color: '#2a2c30', material: 'rubber', ...bev })),
  { type: 'cylinder', r: 0.06, h: 0.02, segments: 20, rotate: [90, 0, 0], at: [0.28, 0.2, 0.25], color: '#e08a2a', material: 'painted_metal', ...bev },
] });

const cases = [
  ['bevel_box', { name: 'bevel_box', views: ['iso'], size: 512 }],
  ['bool_box', { name: 'bool_box', views: [{ pos: [0.5, 0.75, 0.6], look: [0, 0.1, 0] }], size: 512 }],
  ['union_box', { name: 'union_box', views: [{ pos: [0.55, 0.5, 0.65], look: [0, 0.05, 0] }], size: 512 }],
  ['cyl16', { name: 'cyl16', views: ['front', 'iso'], size: 384 }],
  ['kit_rifle', { name: 'kit_rifle', views: ['side', 'iso'], size: 640 }],
  ['kit_rifle_close', { name: 'kit_rifle', views: [{ pos: [0.18, 0.12, 0.05], look: [0, 0.03, -0.06] }], size: 640 }],
  ['crate', { name: 'crate', views: ['iso', 'front'], size: 512 }],
];
const report = { phase, cases: [] };
try {
  for (const [file, a] of cases) {
    const t = await e.run('model_preview', { ...a, renderer: 'three', background: '#cfd2d6' });
    fs.writeFileSync(path.join(out, `${file}-${phase}.png`), t.image);
    const info = e.run('model_info', { name: a.name });
    report.cases.push({ file, model: a.name, renderer: t.renderer, triangles: info.triangles, parts: info.parts.map((p) => ({ type: p.type, triangles: p.triangles, ...(p.bevel ? { bevel: p.bevel } : {}), ...(p.notes ? { notes: p.notes } : {}) })), ...(info.normals ? { normals: info.normals } : {}), ...(info.bevels ? { bevels: info.bevels } : {}) });
    console.error(`${file}: ${info.triangles} triangles (${t.renderer})`);
  }
  fs.writeFileSync(path.join(out, `${phase}.json`), JSON.stringify(report, null, 2) + '\n');
} finally { await closePreview(); }
