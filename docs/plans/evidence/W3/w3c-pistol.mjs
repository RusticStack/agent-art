// W3c working-test asset: "Kestrel K9", an original compact sidearm, drawn as a blueprint with stamps and
// built only with general ops (blueprint, build_layers, linework). Proves or disproves the ops; not polished.
// Run: node docs/plans/evidence/W3/w3c-pistol.mjs   (W3C_OUT = where the images go; W3_SCRATCH = workspace)
import fs from 'node:fs';
import path from 'node:path';
import { session, view, grid, savePNG, VIEWS, OUT, repo } from './lib.mjs';
import { pathToFileURL } from 'node:url';
const { normBlueprint } = await import(pathToFileURL(path.join(repo, 'src/model/blueprint.js')).href);

const W = { slide: 0.013, frame: 0.012, grip: 0.015 }; // half widths (m)
const proud = (h, t = 0.0018) => [h - 0.0004, h + t]; // a small part sitting on a face at half width h
export const KESTREL = {
  units: 'm',
  materials: {
    shell: { color: '#c7cbc4', metal: 0.35, rough: 0.42, wear: 0.35, seed: 3 },
    shell2: { color: '#8f979e', metal: 0.6, rough: 0.35, wear: 0.25, seed: 5 },
    core: { color: '#2b3036', metal: 0.1, rough: 0.6 },
    rubber: { color: '#1d2024', metal: 0, rough: 0.85 },
    steel: { color: '#6f767e', metal: 0.9, rough: 0.3 },
    accent: { color: '#d9662b', metal: 0.2, rough: 0.5 },
  },
  groups: { slide: { pivot: [0, 0.05, 0.1] }, trigger: { pivot: [0, 0.008, 0.074] }, magazine: { pivot: [0, -0.1, 0] } },
  sockets: { muzzle: { at: [0, 0.051, 0.207] }, grip: { at: [0, -0.04, 0.012] }, sight: { at: [0, 0.076, 0.02] } },
  views: {
    side: { paths: [
      // ---- frame (dark polymer) ----
      { id: 'frame_upper', pts: [[-0.004, 0.012], [0.174, 0.012], [0.179, 0.017], [0.179, 0.036], [-0.004, 0.036]], depth: 2 * W.frame, bevel: 0.0015, material: 'core' },
      { id: 'grip', pts: [[0.05, 0.012], [0.034, -0.092], [0.03, -0.096], [-0.022, -0.096], [-0.026, -0.09], [-0.006, -0.01], [-0.02, 0.012], [-0.016, 0.024], [-0.004, 0.026]], depth: 2 * W.grip, round: 0.35, material: 'core' },
      { id: 'guard', pts: [[0.048, 0.012], [0.1, 0.012], [0.108, 0.004], [0.11, -0.008], [0.104, -0.017], [0.07, -0.017], [0.05, -0.007]], holes: [[[0.056, 0.007], [0.058, -0.003], [0.07, -0.011], [0.098, -0.011], [0.102, -0.006], [0.1, 0.002], [0.096, 0.007]]], depth: 0.016, bevel: 0.0015, material: 'core' },
      { id: 'beavertail', pts: [[-0.022, 0.014], [-0.004, 0.014], [-0.004, 0.03], [-0.018, 0.026]], depth: 0.02, round: 0.6, material: 'core', layer: 0.5 },
      { id: 'spring_window', op: 'cut', pts: [[0.12, 0.018], [0.166, 0.018], [0.166, 0.031], [0.12, 0.031]], depth: [0.006, 0.02], mirror: true, layer: 2 },
      { stamp: 'spring', at: [0.121, 0.0245], depth: [-0.005, 0.005], params: { len: 0.044, r: 0.0042, coils: 9, wire: 0.0011 }, id_prefix: 'recoil_spring', layer: 3 },
      { id: 'guide_rod', pts: [[0.118, 0.0228], [0.168, 0.0228], [0.168, 0.0262], [0.118, 0.0262]], revolve: true, segments: 16, material: 'steel', layer: 3 },
      { stamp: 'rail', at: [0.112, 0.012], scale: [1, -1], depth: [-0.009, 0.009], params: { len: 0.06, h: 0.003, tooth: 0.0025, pitch: 0.0075 }, id_prefix: 'rail', layer: 1 },
      { id: 'slide_stop', pts: [[0.058, 0.027], [0.098, 0.027], [0.103, 0.0305], [0.098, 0.034], [0.058, 0.033]], depth: proud(W.frame, 0.0016), mirror: true, bevel: 0.0005, material: 'steel', layer: 2 },
      { id: 'takedown', pts: [[0.108, 0.019], [0.116, 0.019], [0.116, 0.03], [0.108, 0.03]], depth: proud(W.frame, 0.0014), mirror: true, bevel: 0.0004, material: 'steel', layer: 2 },
      { stamp: 'bolt', at: [0.152, 0.0145], depth: proud(W.frame, 0.001), both: true, params: { r: 0.0014, socket: 'hex' }, repeat: { n: 2, step: [0.01, 0] }, id_prefix: 'rail_screw', layer: 2 },
      { stamp: 'bolt', at: [0.054, 0.019], depth: proud(W.frame, 0.0012), both: true, params: { r: 0.0017, sides: 0, socket: 'none' }, repeat: { n: 2, step: [0.024, 0] }, id_prefix: 'pin', layer: 2 },
      { stamp: 'ring', at: [0.1025, 0.0305], depth: proud(W.frame, 0.0022), both: true, params: { r: 0.0032, w: 0.001, n: 24, bezel: 0.0006 }, id_prefix: 'stop_glow', layer: 3 },
      { stamp: 'label', at: [0.017, 0.0145], depth: proud(W.frame, 0.0006), both: true, params: { w: 0.028, h: 0.007, text: 'KX-0417' }, id_prefix: 'serial', layer: 2 },
      { id: 'trigger', pts: [[0.071, 0.012], [0.077, 0.012], [0.079, 0.001], [0.076, -0.008], [0.07, -0.007], [0.073, 0.0]], depth: 0.007, round: 0.5, material: 'accent', group: 'trigger', layer: 1 },
      { id: 'trigger_blade', pts: [[0.073, 0.004], [0.075, 0.004], [0.075, -0.005], [0.073, -0.004]], depth: 0.0085, bevel: 0.0003, material: 'steel', group: 'trigger', layer: 1.5 },
      { stamp: 'bolt', at: [0.043, 0.0], depth: proud(W.grip - 0.002, 0.0026), both: true, params: { r: 0.004, sides: 0, socket: 'none' }, id_prefix: 'mag_release', layer: 2 },
      // grip panel with knurling, screws, front-strap ribs
      { id: 'grip_panel', pts: [[0.036, -0.012], [0.028, -0.086], [-0.016, -0.086], [-0.004, -0.012]], depth: proud(W.grip, 0.0016), mirror: true, round: 0.4, material: 'rubber', layer: 1 },
      { stamp: 'knurl', at: [-0.006, -0.081], rot: -8.6, depth: proud(W.grip + 0.0012, 0.0012), both: true, params: { w: 0.032, h: 0.05, cell: 0.004 }, id_prefix: 'knurl', layer: 2 },
      { stamp: 'bolt', at: [0.02, -0.02], depth: proud(W.grip + 0.0012, 0.0014), both: true, params: { r: 0.0022 }, repeat: { n: 2, step: [-0.012, -0.06] }, id_prefix: 'grip_screw', layer: 3 },
      { id: 'finger', pts: [[-0.004, -0.0015], [0.004, -0.0015], [0.0035, 0.0022], [-0.0035, 0.0022]], depth: 0.024, round: 1, material: 'core', repeat: { along: [[0.0485, 0.0], [0.0365, -0.08]], n: 4, orient: true }, layer: 0.5 },
      { stamp: 'readout', at: [-0.002, 0.0165], depth: proud(W.grip - 0.002, 0.0016), both: true, params: { w: 0.016, h: 0.0085, bezel: 0.0012, text: '12' }, id_prefix: 'ammo', layer: 2 },
      { stamp: 'cable', at: [0.006, 0.0165], depth: [W.grip - 0.002, W.grip + 0.0006], both: true, params: { to: [0.012, -0.03], w: 0.0018, sag: -0.25, n: 12, ribs: 3, end: 0.0025 }, id_prefix: 'sense_lead', layer: 2.5 },
      { id: 'rod_cap', pts: [[0.166, 0.0222], [0.17, 0.0222], [0.17, 0.0268], [0.166, 0.0268]], revolve: true, segments: 16, bevel: 0.0005, material: 'shell2', layer: 3.2 },
      { id: 'chevrons', op: 'decal', pts: [[0.167, 0.0135], [0.177, 0.0135], [0.177, 0.0175], [0.167, 0.0175]], text: '<<<', text_color: '#d9662b', fill: false, host: 'frame_upper' },
      { stamp: 'knurl', at: [-0.019, 0.016], depth: [-0.0085, 0.0085], params: { w: 0.012, h: 0.008, cell: 0.0025, frame: 0.001 }, rot: 70, id_prefix: 'tail_knurl', layer: 1 },
      // magazine
      { id: 'mag_base', pts: [[-0.025, -0.096], [0.032, -0.096], [0.034, -0.104], [-0.027, -0.104]], depth: 0.03, bevel: 0.0015, material: 'shell2', group: 'magazine', layer: 1 },
      { id: 'mag_pad', pts: [[-0.023, -0.104], [0.031, -0.104], [0.029, -0.107], [-0.021, -0.107]], depth: 0.026, round: 0.6, material: 'rubber', group: 'magazine', layer: 1 },
      { stamp: 'bolt', at: [0.03, -0.1], depth: proud(0.015, 0.0012), both: true, params: { r: 0.0016, socket: 'cross', sides: 0 }, group: 'magazine', id_prefix: 'mag_screw', layer: 2 },
      { id: 'mag_stripe', op: 'decal', pts: [[-0.018, -0.1025], [0.025, -0.1025], [0.025, -0.0975], [-0.018, -0.0975]], material: 'warning', pattern: 'hazard', host: 'mag_base' },
      // ---- slide (painted metal) ----
      { id: 'slide', pts: [[-0.002, 0.036], [0.188, 0.036], [0.193, 0.041], [0.193, 0.061], [0.185, 0.07], [0.012, 0.07], [-0.002, 0.065]], depth: 2 * W.slide, bevel: 0.0016, material: 'shell', group: 'slide', layer: 1 },
      { id: 'slide_top_flat', pts: [[0.014, 0.065], [0.18, 0.065], [0.183, 0.0675], [0.012, 0.0675]], depth: 0.016, bevel: 0.0005, material: 'shell2', group: 'slide', layer: 1.2 },
      { id: 'slide_skirt', pts: [[0.002, 0.0362], [0.186, 0.0362], [0.186, 0.0392], [0.002, 0.0392]], depth: proud(W.slide, 0.001), mirror: true, bevel: 0.0003, material: 'shell2', group: 'slide', layer: 1.5 },
      { id: 'nose_cap', pts: [[0.168, 0.058], [0.186, 0.058], [0.192, 0.0615], [0.185, 0.0675], [0.168, 0.0675]], depth: proud(W.slide, 0.0011), mirror: true, bevel: 0.0004, material: 'shell2', group: 'slide', layer: 1.5 },
      { id: 'end_plate', pts: [[-0.0035, 0.038], [-0.0015, 0.038], [-0.0015, 0.064], [-0.0035, 0.063]], depth: 0.02, bevel: 0.0004, material: 'shell2', group: 'slide', layer: 1.5 },
      { id: 'port', op: 'cut', pts: [[0.128, 0.054], [0.154, 0.054], [0.154, 0.068], [0.128, 0.068]], depth: [0.004, 0.02], layer: 2 },
      { id: 'front_window', op: 'cut', pts: [[0.158, 0.041], [0.181, 0.041], [0.183, 0.055], [0.16, 0.055]], depth: [0.008, 0.02], mirror: true, layer: 2 },
      { id: 'barrel', pts: [[0.11, 0.044], [0.205, 0.044], [0.205, 0.058], [0.11, 0.058]], revolve: true, bevel: 0.0008, segments: 32, material: 'steel', group: 'slide', layer: 3 },
      { id: 'chamber', pts: [[0.126, 0.042], [0.156, 0.042], [0.156, 0.06], [0.126, 0.06]], revolve: true, bevel: 0.001, segments: 32, material: 'steel', group: 'slide', layer: 3 },
      { id: 'bore', op: 'cut', pts: [[0.199, 0.0475], [0.21, 0.0475], [0.21, 0.0545], [0.199, 0.0545]], revolve: true, segments: 24, layer: 4 },
      { id: 'collar', pts: [[0.185, 0.0425], [0.196, 0.0425], [0.196, 0.0595], [0.185, 0.0595]], revolve: true, bevel: 0.0012, segments: 32, material: 'shell2', group: 'slide', layer: 3.5 },
      { stamp: 'ribs', at: [0.006, 0.043], depth: proud(W.slide, 0.0014), both: true, params: { n: 7, len: 0.019, w: 0.0022, gap: 0.0018, round: 0.8 }, material: 'shell2', group: 'slide', id_prefix: 'serration', layer: 2 },
      { stamp: 'ribs', at: [0.164, 0.057], depth: proud(W.slide, 0.0012), both: true, params: { n: 4, len: 0.007, w: 0.002, gap: 0.0016, round: 0.8 }, material: 'shell2', group: 'slide', id_prefix: 'fwd_serration', layer: 2 },
      { stamp: 'panel', at: [0.046, 0.04], depth: proud(W.slide, 0.0013), both: true, params: { w: 0.056, h: 0.021, c: 0.004, screws: 0.0011, step: 0.004 }, material: 'shell2', group: 'slide', id_prefix: 'slide_panel', layer: 2 },
      { id: 'name', op: 'decal', pts: [[0.056, 0.0465], [0.092, 0.0465], [0.092, 0.0535], [0.056, 0.0535]], text: 'KESTREL', text_color: '#22262b', fill: false, host: 'slide_panel_plate' },
      { stamp: 'vent', at: [0.106, 0.041], depth: proud(W.slide, 0.0012), both: true, params: { n: 4, len: 0.019, w: 0.0026, gap: 0.0018, frame: 0.0018 }, group: 'slide', id_prefix: 'vent', layer: 2 },
      { id: 'glow_strip', op: 'line', pts: [[0.02, 0.0375], [0.18, 0.0375], [0.18, 0.0388], [0.02, 0.0388]], material: 'emissive', group: 'slide' },
      { id: 'front_sight', pts: [[0.171, 0.0675], [0.18, 0.0675], [0.18, 0.074], [0.174, 0.074]], depth: 0.004, bevel: 0.0004, material: 'core', group: 'slide', layer: 2 },
      { id: 'rear_sight', pts: [[0.006, 0.0675], [0.026, 0.0675], [0.026, 0.0705], [0.022, 0.076], [0.01, 0.076]], depth: 0.02, bevel: 0.0006, material: 'core', group: 'slide', layer: 2 },
      { id: 'hammer', pts: [[-0.006, 0.048], [0.0, 0.048], [-0.001, 0.063], [-0.009, 0.066], [-0.011, 0.058]], depth: 0.008, bevel: 0.0006, material: 'steel', layer: 0.5 },
    ] },
    top: { paths: [
      // reference outlines (sheet only) and real top details
      { id: 'slide_outline', op: 'line', pts: [[-0.002, -W.slide], [0.188, -W.slide], [0.193, -0.009], [0.193, 0.009], [0.188, W.slide], [-0.002, W.slide]], material: 'shell' },
      { id: 'grip_outline', op: 'line', pts: [[-0.022, -W.grip], [0.05, -W.grip], [0.05, W.grip], [-0.022, W.grip]], material: 'core', layer: -1 },
      { id: 'port_outline', op: 'line', pts: [[0.128, 0.004], [0.154, 0.004], [0.154, W.slide], [0.128, W.slide]], material: 'core', layer: 1 },
      { id: 'barrel_outline', op: 'line', pts: [[0.193, -0.007], [0.205, -0.007], [0.205, 0.007], [0.193, 0.007]], material: 'steel' },
      { stamp: 'ribs', at: [0.03, -0.006], depth: [0.0675, 0.069], params: { n: 14, len: 0.012, w: 0.0018, gap: 0.0022, round: 0.7 }, material: 'shell2', group: 'slide', id_prefix: 'top_rib' },
      { stamp: 'panel', at: [0.096, -0.008], depth: [0.0672, 0.0684], params: { w: 0.03, h: 0.016, c: 0.003, screws: 0.001 }, material: 'core', group: 'slide', id_prefix: 'optic_plate', layer: 1 },
      { id: 'rear_sight_top', pts: [[0.006, -0.01], [0.026, -0.01], [0.026, -0.0015], [0.016, -0.0015], [0.016, 0.0015], [0.026, 0.0015], [0.026, 0.01], [0.006, 0.01]], depth: [0.0745, 0.0758], bevel: 0.0003, material: 'core', group: 'slide', layer: 0.8 },
      { id: 'sight_dot_l', pts: [{ c: [0.0175, -0.006], r: 0.0011, a0: 0, a1: 360, n: 12 }], depth: [0.0755, 0.0765], material: 'emissive', group: 'slide', layer: 1 },
      { id: 'sight_dot_r', pts: [{ c: [0.0175, 0.006], r: 0.0011, a0: 0, a1: 360, n: 12 }], depth: [0.0755, 0.0765], material: 'emissive', group: 'slide', layer: 1 },
      { id: 'front_dot', pts: [{ c: [0.177, 0], r: 0.001, a0: 0, a1: 360, n: 12 }], depth: [0.0735, 0.0745], material: 'emissive', group: 'slide', layer: 1 },
    ] },
  },
};

const OUTDIR = process.env.W3C_OUT ?? OUT;
const s = session('w3c-pistol');
const t0 = Date.now();
const req = JSON.stringify(KESTREL).length;
const N = normBlueprint(KESTREL);
const plain = { ...KESTREL, views: Object.fromEntries(Object.entries(N.views).map(([v, P]) => [v, { paths: P.map((p) => ({ id: p.id, op: p.op, pts: p.pts.map((q) => q.map((x) => +x.toFixed(5))), ...(p.holes.length ? { holes: p.holes.map((h) => h.map((q) => q.map((x) => +x.toFixed(5)))) } : {}), depth: p.depth.map((x) => +x.toFixed(5)), material: p.material, layer: p.layer, ...(p.bevel ? { bevel: p.bevel } : {}), ...(p.round ? { round: p.round } : {}) })) }])) };
delete plain.stamps;
const reqPlain = JSON.stringify(plain).length;
const sheetCall = await s.raw('art_model', { action: 'blueprint', name: 'kestrel', blueprint: KESTREL });
const sheetText = sheetCall.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
s.stats.calls++; s.stats.req += JSON.stringify({ action: 'blueprint', name: 'kestrel', blueprint: KESTREL }).length; s.stats.reply += sheetText.length;
console.log(sheetText.slice(0, 700));
const im = sheetCall.find((c) => c.type === 'image');
if (im) fs.writeFileSync(path.join(OUTDIR, 'kestrel-blueprint.png'), Buffer.from(im.data, 'base64'));
if (process.argv.includes('--sheet')) process.exit(0);
const b = await s.call('art_model', { action: 'build_layers', name: 'kestrel', views: ['side', 'top'] });
console.log(b.slice(0, 500));
const l = await s.call('art_model', { action: 'linework', name: 'kestrel' });
console.log(l.slice(0, 400));
console.log(JSON.stringify({ build_ms: Date.now() - t0, calls: s.stats.calls, request_chars: s.stats.req, reply_chars: s.stats.reply, blueprint_chars_with_stamps: req, blueprint_chars_plain: reqPlain, expanded_paths: Object.values(N.views).reduce((n, P) => n + P.length, 0) }));
// plain orthographic sheet: left, right, top (grey studio)
const ortho = [];
for (const k of ['left', 'right', 'top']) ortho.push(await view(s, 'kestrel', VIEWS[k], 900));
savePNG(path.join(OUTDIR, 'kestrel-ortho.png'), grid(ortho, 1));
// presentation: the best existing preview settings (three.js PBR, studio light, AO, shadows, dark backdrop, env reflections)
const pres = await s.render('art_model', { action: 'preview', name: 'kestrel', renderer: 'three', size: 1400, views: [{ yaw: -128, pitch: 16, perspective: true, fov: 24 }], lighting: 'studio', background: '#1b1d21', env: process.env.ENV || undefined });
savePNG(path.join(OUTDIR, 'kestrel-presentation.png'), pres);
const close = await s.render('art_model', { action: 'preview', name: 'kestrel', renderer: 'three', size: 1000, views: [{ yaw: 62, pitch: 12, perspective: true, fov: 22 }], lighting: 'studio', background: '#1b1d21' });
savePNG(path.join(OUTDIR, 'kestrel-rear34.png'), close);
await s.call('art_model', { action: 'export', name: 'kestrel' }).catch((e) => console.log('export', e.message));
console.log('done', Date.now() - t0, 'ms');
