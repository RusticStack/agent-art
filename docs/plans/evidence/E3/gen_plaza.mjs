// Writes defs/plaza.json: the large ring plaza of the E3 fix round. A 44 m disc: concentric paving with two bands,
// a fountain with a rill in the middle, two curved beds with benches and plants, a deck dais on the west side.
//   node docs/plans/evidence/E3/gen_plaza.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const Y = 0.03;   // the stand level on the paving: the strips are 26 mm over the platform
const SOIL = Y + 0.48;   // a bed with a bench: h 0.55, soil 0.07 below its top
const pol = (r, deg) => [+(r * Math.cos((deg * Math.PI) / 180)).toFixed(2), +(r * Math.sin((deg * Math.PI) / 180)).toFixed(2)];
const parts = [
  { type: 'platform', name: 'deck', shape: 'circle', r: 22, thickness: 0.8, depth: 9 },
  { type: 'paving', name: 'paving', shape: 'circle', r: 22, pattern: 'rings', pitch: 2, border: 0.4, bands: [[6, 0.25], [14, 0.25]] },
  { type: 'fountain', name: 'fountain', r: 3.2, tiers: 2, jets: 5, at: [0, Y, 0] },
  { type: 'channel', name: 'rill', path: [[3.3, Y, 0], [9, Y, 1], [18, Y, 0]], w: 0.6, rim_w: 0.18 },
  { type: 'planter_bed', name: 'bed_n', shape: 'arc', r: 15.2, inner: 13.4, arc: [205, 335], bench: true, at: [0, Y, 0] },
  { type: 'planter_bed', name: 'bed_s', shape: 'arc', r: 15.2, inner: 13.4, arc: [25, 155], bench: true, at: [0, Y, 0] },
  { type: 'deck', name: 'dais', shape: 'circle', r: 3.2, slab_t: 0.15, at: [-18, Y, 0] },
];
let seed = 1;
for (const [side, angles] of [['n', [215, 235, 255, 275, 295, 315, 330]], ['s', [30, 45, 65, 85, 105, 125, 145]]]) {
  angles.forEach((a, i) => {
    const [x, z] = pol(14.3, a);
    if (i % 3 === 1) parts.push({ type: 'tree', name: `tree_${side}${a}`, kind: 'blossom', h: 3.6, seed: seed++, at: [x, SOIL, z] });
    else parts.push({ type: 'shrub', name: `shrub_${side}${a}`, h: 0.8, seed: seed++, at: [x, SOIL, z] });
  });
}
fs.mkdirSync(path.join(here, 'defs'), { recursive: true });
fs.writeFileSync(path.join(here, 'defs', 'plaza.json'), JSON.stringify({ action: 'create', name: 'plaza', style: 'smooth', class: 'structure', scene: { intent: 'plaza' }, parts }, null, 1).replace(/\n\s+/g, ' ').replace(/\[ /g, '[').replace(/ \]/g, ']').replace(/\{ "type"/g, '\n{"type"') + '\n');
console.log('parts', parts.length);
