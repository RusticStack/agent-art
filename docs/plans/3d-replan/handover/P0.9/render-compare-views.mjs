// Render the source head at a few three-quarter angles and the left hand from the back, for the
// private side-by-side with a target picture (the composition with the picture is done outside the
// repository). Usage: node render-compare-views.mjs <data folder> <output folder> [male|female]
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const [dataDir, outDir, sex = 'female'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const T = (p) => path.join(dataDir, 'targets', p);
const obj = L.readObj(path.join(dataDir, '3dobjs', 'base.obj'));
const v = L.applyTargets(obj.v, [[T(`macrodetails/universal-${sex}-young-averagemuscle-averageweight.target`), 1],
  ...['african', 'asian', 'caucasian'].map((r) => [T(`macrodetails/${r}-${sex}-young.target`), 1 / 3])]).map((p) => L.scl(p, 0.1));
const body = obj.faces.filter((f) => f.g === 'body').map((f) => f.v);
const skel = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default.mhskel'), 'utf8'));
const mhw = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default_weights.mhw'), 'utf8'));
const children = {}; for (const [b, d] of Object.entries(skel.bones)) if (d.parent) (children[d.parent] ||= []).push(b);
const subtree = (b) => [b, ...(children[b] || []).flatMap(subtree)];
const best = new Map(); for (const [b, l] of Object.entries(mhw.weights)) for (const [i, w] of l) if (!best.has(i) || best.get(i)[1] < w) best.set(i, [b, w]);
const head = new Set(subtree('head')); const hand = new Set(subtree('wrist.L'));
const hv = [...new Set(body.flat())].filter((i) => best.has(i) && head.has(best.get(i)[0]));
const handFaces = body.filter((f) => f.some((i) => best.has(i) && hand.has(best.get(i)[0])));
const dv = [...new Set(handFaces.flat())];
const mesh = { v, faces: body };
for (const yaw of [-40, -25, 25, 40]) {
  L.writePng(path.join(outDir, `head-yaw${yaw}.png`), L.render(mesh, L.viewYaw(yaw, 8), { size: [500, 560], fit: hv }));
  L.writePng(path.join(outDir, `head-yaw${yaw}-wire.png`), L.render(mesh, L.viewYaw(yaw, 8), { size: [500, 560], fit: hv, wire: true, wireEps: 0.002 }));
}
L.writePng(path.join(outDir, 'hand-back.png'), L.render({ v, faces: handFaces }, L.viewYaw(30, 55), { size: [500, 560], fit: dv }));
