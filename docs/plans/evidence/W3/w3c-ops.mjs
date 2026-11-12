// W3c: every built-in stamp, a revolved barrel, a bored ring, steps / pocket / gap, decals and wear on one
// test board; blueprint sheet + three.js views. Run: node docs/plans/evidence/W3/w3c-ops.mjs
import path from 'node:path';
import { session, view, grid, savePNG, VIEWS, OUT } from './lib.mjs';

const D = [0.0095, 0.0125]; // small parts proud of the board face (board depth 0.02)
export const BOARD = {
  units: 'm',
  materials: { shell: { color: '#c9ccc6', wear: 0.6, metal: 0.3, rough: 0.45 }, core: { color: '#30353c', metal: 0.4, rough: 0.5 } },
  views: { side: { paths: [
    { id: 'board', pts: [[0, 0], [0.4, 0], [0.4, 0.16], [0, 0.16]], depth: 0.02, bevel: 0.002, material: 'core' },
    { id: 'plate', pts: [[0.01, 0.01], [0.19, 0.01], [0.19, 0.07], [0.01, 0.07]], depth: 0.024, bevel: 0.0012, gap: 0.0015, steps: [{ inset: 0.008, rise: 0.0015 }], layer: 1 },
    { id: 'pocketed', pts: [[0.21, 0.01], [0.39, 0.01], [0.39, 0.07], [0.21, 0.07]], depth: 0.024, bevel: 0.0012, pocket: { inset: 0.006, depth: 0.0018, material: 'core' }, layer: 1 },
    { id: 'barrel', pts: [[0.02, 0.17], [0.25, 0.17], [0.25, 0.178], [0.27, 0.178], [0.27, 0.186], [0.25, 0.186], [0.25, 0.194], [0.02, 0.194]], revolve: true, bevel: 0.0015, material: 'steel', layer: 1 },
    { id: 'drum', pts: [[0.31, 0.125], [0.39, 0.125], [0.39, 0.155], [0.31, 0.155]], holes: [], revolve: { segments: 10 }, shade: 'flat', bevel: 0.002, material: 'accent', layer: 1 },
    { id: 'round_bar', pts: [[0.02, 0.112], [0.2, 0.112], [0.2, 0.124], [0.02, 0.124]], depth: 0.03, round: 1, material: 'rubber', layer: 1 },
    { stamp: 'bolt', at: [0.02, 0.02], depth: [0.0115, 0.0145], repeat: { n: 4, step: [0.012, 0] }, id_prefix: 'bolts' },
    { stamp: 'vent', at: [0.23, 0.03], depth: D, params: { n: 7 }, id_prefix: 'vent', layer: 2 },
    { stamp: 'grille', at: [0.3, 0.025], depth: D, params: { w: 0.04, h: 0.03 }, id_prefix: 'grille', layer: 2 },
    { stamp: 'rail', at: [0.21, 0.16], depth: [-0.006, 0.006], params: { len: 0.1 }, id_prefix: 'rail' },
    { stamp: 'ribs', at: [0.08, 0.075], depth: [0.0095, 0.013], params: { n: 8, len: 0.025 }, id_prefix: 'ribs' },
    { stamp: 'knurl', at: [0.13, 0.08], depth: D, id_prefix: 'knurl' },
    { stamp: 'panel', at: [0.17, 0.08], depth: [0.0095, 0.0115], params: { screws: 0.0018, step: 0.004 }, id_prefix: 'panel' },
    { stamp: 'hinge', at: [0.22, 0.1], depth: [0.0095, 0.0155], id_prefix: 'hinge' },
    { stamp: 'cable', at: [0.26, 0.11], depth: [0.01, 0.0135], params: { to: [0.06, -0.01], ribs: 4, end: 0.004 }, id_prefix: 'hose' },
    { stamp: 'label', at: [0.02, 0.085], depth: [0.0095, 0.0105], params: { w: 0.05, h: 0.012, text: 'AX-07 TEST' }, id_prefix: 'tag' },
    { stamp: 'readout', at: [0.33, 0.08], depth: D, params: { w: 0.03, h: 0.014, text: '088' }, id_prefix: 'screen' },
    { stamp: 'ring', at: [0.07, 0.04], depth: [0.0135, 0.0155], id_prefix: 'ring', layer: 3 },
    { stamp: 'spring', at: [0.11, 0.03], depth: [0.0125, 0.0155], params: { len: 0.05 }, id_prefix: 'spring', layer: 3 },
    { stamp: 'truss', at: [0.2, 0.0], depth: [-0.004, 0.004], params: { w: 0.08, h: 0.012 }, rot: 0, id_prefix: 'truss', layer: 0.5 },
    { id: 'hazard', op: 'decal', pts: [[0.23, 0.074], [0.28, 0.074], [0.28, 0.079], [0.23, 0.079]], material: 'warning', pattern: 'hazard' },
    { id: 'arrow', op: 'decal', pts: [[0.30, 0.085], [0.33, 0.085], [0.33, 0.081], [0.345, 0.089], [0.33, 0.097], [0.33, 0.093], [0.30, 0.093]], material: 'accent' },
  ] } },
};

const s = session('w3c-ops');
const t0 = Date.now();
const r1 = await s.call('art_model', { action: 'blueprint', name: 'board', blueprint: BOARD, sheet: false });
console.log(r1.slice(0, 600));
console.log((await s.call('art_model', { action: 'build_layers', name: 'board' })).slice(0, 400));
console.log((await s.call('art_model', { action: 'linework', name: 'board' })).slice(0, 400));
console.log('build ms', Date.now() - t0);
const sheet = await s.render('art_model', { action: 'blueprint', name: 'board', sheet: true });
savePNG(path.join(process.env.W3C_OUT ?? OUT, 'w3c-ops-sheet.png'), sheet);
const ims = [];
for (const k of ['left', 'front34', 'right', 'rear34']) ims.push(await view(s, 'board', { ...VIEWS[k], fov: 30 }, 640));
savePNG(path.join(process.env.W3C_OUT ?? OUT, 'w3c-ops-views.png'), grid(ims, 2));
const close = [];
for (const [x, y] of [[0.05, 0.09], [0.2, 0.09], [0.33, 0.06], [0.15, 0.17]]) close.push(await view(s, 'board', { pos: [0.16, y + 0.03, x - 0.04], look: [0, y, x], fov: 30 }, 640));
savePNG(path.join(process.env.W3C_OUT ?? OUT, 'w3c-ops-close.png'), grid(close, 2));
console.log('done', Date.now() - t0, 'ms');
