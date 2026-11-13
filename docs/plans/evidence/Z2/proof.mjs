// Z2 neutral proof: one made-up armoured figure (angular helmet with a visor, layered plates, gloved hands) holding a
// made-up drawing-built carbine: front / back / three-quarter renders, and the same hands and weapon in a
// first-person frame. Run from the repo root: node docs/plans/evidence/Z2/proof.mjs [out dir]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../../../src/engine.js';
import { closePreview } from '../../../../src/preview3/service.js';
import trooper from '../../../../test/fixtures/z2-trooper.js';
import { carbine } from '../../../../test/fixtures/z2-carbine.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || here;
const e = new Engine({ home: fs.mkdtempSync(path.join(process.env.AGENT_ART_TMP || os.tmpdir(), 'z2-proof-')) });
const save = (n, img) => fs.writeFileSync(path.join(out, n), Buffer.from(img));
const t0 = Date.now();
const bp = trooper();
bp.figure.attach = [{ id: 'pack', bone: 'chest', at: [0, 1.36, -0.2], size: [0.26, 0.2, 0.09], bevel: 0.02, material: 'armor' }, { id: 'pouch_l', bone: 'pelvis', at: [0.2, 0.98, 0.06], size: [0.07, 0.09, 0.06], bevel: 0.008 }];
e.run('model_blueprint', { name: 'trooper', blueprint: bp, sheet: false });
const fig = e.run('model_figure', { name: 'trooper' });
console.log('figure', fig.triangles, 'triangles', JSON.stringify(fig.plates), `${Date.now() - t0} ms`);
e.run('model_blueprint', { name: 'carbine', blueprint: carbine(), sheet: false });
e.run('model_build_layers', { name: 'carbine' });
e.run('model_update', { name: 'carbine', sockets: { grip: { at: [0, -0.06, -0.02] }, support: { at: [0, -0.02, 0.11] }, muzzle: { at: [0, 0.03, 0.48] } } });
// third person: the carbine across the chest (muzzle toward the figure's left), both hands on its sockets
const yaw = 50, s = Math.sin((yaw * Math.PI) / 180), c = Math.cos((yaw * Math.PI) / 180);
const R = (p) => [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]];
const add = (a, b) => a.map((v, i) => v + b[i]);
const G = [-0.14, 1.15, 0.2], at = add(G, R([0, -0.06, -0.02]).map((v) => -v));
const def = e.run('model_info', { name: 'trooper', parts: true });
const cur = JSON.parse(JSON.stringify((await import('../../../../src/modelops.js')).modelDefs(e).get('trooper').parts));
e.run('model_update', { name: 'trooper', parts: [...cur, { type: 'model', model: 'carbine', id: 'held', at, rotate: [0, yaw, 0], bone: 'chest' }] });
void def;
const pose = e.run('model_pose', { name: 'trooper', pose: 'hold', grip: [
  { hand: 'hand_r', at: G, axis: R([0, 1, 0.3]), palm: R([1, 0, 0]), r: 0.018 },
  { hand: 'hand_l', at: add(at, R([0, -0.02, 0.11])), axis: R([0, 0, 1]), palm: R([-0.45, 1, 0]), r: 0.024, curl: 0.9 },
] });
console.log('grips', JSON.stringify(pose.grips));
const turn = await e.run('model_preview', { name: 'trooper', pose: 'hold', views: ['front', 'back', 'iso'], size: 560 });
save('proof-turnaround.png', turn.image);
console.log('turnaround', turn.renderer, turn.triangles, 'triangles', turn.ms, 'ms');
const fp = await e.run('fp_arms3d', { figure: 'trooper', weapon: 'carbine', at: [0.1, -0.15, -0.24], rot: [13, 3, -5], size: [1280, 720] });
save('proof-first-person.png', fp.image);
const { image, ...rest } = fp; void image;
console.log('first person', JSON.stringify(rest));
await closePreview();
process.exit(0);
