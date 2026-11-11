// P1.4 evidence: builds each subject in pixel (px) and smooth (m) through the CLI bridge, previews it,
// and writes the preview PNGs. Usage: node evidence.mjs <repo> <outdir> [only]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [repo, out, only] = process.argv.slice(2);
const home = path.join('C:/dev-overflow/claude-tmp/P1.4/home-ev', path.basename(out));
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(out, { recursive: true });
const call = (args, png) => {
  const f = path.join(home, `call-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const r = execFileSync(process.execPath, [path.join(repo, 'bin/agent-art.js'), 'tool', 'art_model', `@${f}`, ...(png ? ['--out', png] : [])], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 300000 });
  return r.split('\n[image')[0];
};
const C = { base: '#dcd8cc', sec: '#5f6d7d', acc: '#e5622b', glass: '#9fd6ea', dark: '#2b323b', teal: '#3fa7a0' };
const SUBJ = {
  fuselage: (k) => [
    // hull v2: teardrop preset, cambered spine, flat belly, nose low, asymmetric plan (wider on +x)
    { type: 'hull', id: 'body', length: 288 * k, width: 72 * k, height: 56 * k, profile: 'teardrop', nose: 'round', tail: 'pointed', max_at: 0.6, belly: 0.8, camber: 12 * k, nose_y: -0.35, panel_lines: { rings: [0.35, 0.68], width: 1.5 * k, depth: 1 * k }, color: C.base, groove: C.dark },
    { type: 'canopy', on_hull: { hull: 'body', t: 0.74, u: 0, lift: -1 * k }, len: 50 * k, w: 30 * k, h: 16 * k, textures: { frame: C.sec, glass: C.glass } },
    // loft v2 next to it: round tail, oval mid, flat-bottomed rounded box at the nose, bent spine, pointed nose
    { type: 'loft', at: [110 * k, 0, 0], spine: [[0, 30 * k, -140 * k], [0, 40 * k, -20 * k], [0, 36 * k, 80 * k], [0, 22 * k, 140 * k]], sections: [{ shape: 'circle', r: 10 * k }, { at: 0.45, shape: 'ellipse', w: 60 * k, h: 44 * k }, { at: 0.75, points: [[-26 * k, -14 * k], [26 * k, -14 * k], [24 * k, 10 * k, 12 * k], [-24 * k, 10 * k, 12 * k]] }, { shape: 'superellipse', w: 16 * k, h: 10 * k, n: 2.5, offset: [0, -2 * k] }], caps: { start: 'round', end: 'point' }, color: C.sec },
  ],
  twinboom: (k) => [
    { type: 'hull', id: 'pod', length: 200 * k, width: 56 * k, height: 48 * k, profile: 'teardrop', belly: 0.6, max_at: 0.55, color: C.base, branches: [
      { length: 300 * k, width: 22 * k, height: 22 * k, profile: 'bullet', nose: 'round', tail: 'flat', at: [64 * k, 22 * k, -60 * k], mirror: 'x', color: C.sec },
      // thick swept wing through pod and booms (a hull laid along the span, SV's trick, as a branch)
      { length: 120 * k, width: 12 * k, plan: [[0, 6 * k], [1, 3 * k]], profile: [[0, 40 * k, -30 * k], [1, 18 * k, -12 * k]], section: { n: 2, n_bottom: 1.2 }, rotate: [90, 0, 90], at: [60 * k, 22 * k, -10 * k], mirror: 'x', color: C.base },
    ] },
    { type: 'canopy', on_hull: { hull: 'pod', t: 0.72, u: 0, lift: -1 * k }, len: 44 * k, w: 30 * k, h: 16 * k, textures: { frame: C.sec, glass: C.glass } },
    { type: 'box', w: 6 * k, h: 30 * k, d: 30 * k, on_hull: { hull: 'pod', branch: 0, t: 0.06, u: 0 }, color: C.acc },
    { type: 'box', w: 6 * k, h: 30 * k, d: 30 * k, on_hull: { hull: 'pod', branch: 1, t: 0.06, u: 0 }, color: C.acc },
  ],
  canopy: (k) => [
    { type: 'cylinder', r: 220 * k, h: 8 * k, segments: 48, at: [0, -8 * k, 0], color: '#cfcac0' },
    ...[-1, 0, 1].map((i) => ({ type: 'ribbon', path: [[-170 * k, 110 * k, i * 70 * k], [-60 * k, 150 * k, i * 70 * k - 30 * k], [60 * k, 150 * k, i * 70 * k - 30 * k], [170 * k, 110 * k, i * 70 * k]], width: [[0, 34 * k], [0.5, 64 * k], [1, 34 * k]], thickness: 5 * k, bank: i * 6, end: 'round', color: i ? '#eceae4' : C.teal })),
    { type: 'cylinder', r: 6 * k, h: 106 * k, at: [-165 * k, 0, 0], color: '#eceae4' },
    { type: 'cylinder', r: 6 * k, h: 106 * k, at: [165 * k, 0, 0], color: '#eceae4' },
    { type: 'ribbon', path: [[-165 * k, 0, 0], [-165 * k, 80 * k, 0], [-150 * k, 112 * k, 0], [-90 * k, 140 * k, 0]], width: 10 * k, thickness: 3 * k, color: C.acc, end: 'taper' },
  ],
  onhull: (k) => [
    { type: 'hull', id: 'body', spine: [[0, 0, -160 * k], [16 * k, 18 * k, -40 * k], [-10 * k, 30 * k, 60 * k], [0, 14 * k, 160 * k]], width: 70 * k, height: 50 * k, sections: [[0, { n_top: 2.2, n_bottom: 6 }]], plan: [[0, 18 * k], [0.4, 35 * k], [0.8, 26 * k], [1, 4 * k]], profile: [[0, 38 * k, 14 * k], [0.4, 50 * k, 0], [0.85, 40 * k, 6 * k], [1, 26 * k, 20 * k]], panel_lines: { every: 48 * k }, color: C.base, groove: C.dark },
    ...[0.2, 0.4, 0.6, 0.8].map((t) => ({ type: 'box', w: 10 * k, h: 6 * k, d: 14 * k, on_hull: { hull: 'body', t, u: 0, lift: -0.5 * k }, color: C.acc })),
    ...[0.3, 0.55, 0.8].map((t) => ({ type: 'box', w: 4 * k, h: 8 * k, d: 8 * k, on_hull: { hull: 'body', t, u: 0.25, mirror: true }, color: C.sec })),
    { type: 'canopy', on_hull: { hull: 'body', t: 0.86, u: 0, lift: -1 * k }, len: 40 * k, w: 26 * k, h: 14 * k, textures: { frame: C.sec, glass: C.glass } },
  ],
};
const views = ['iso', 'front', 'side', 'top'];
for (const [name, fn] of Object.entries(SUBJ)) {
  if (only && only !== name) continue;
  for (const [style, k, extra] of [['pixel', 1, {}], ['smooth', 1 / 32, { style: 'smooth', class: 'vehicle_small' }]]) {
    const m = `${name}_${style}`;
    const r = JSON.parse(call({ action: 'create', name: m, overwrite: true, unwrap: false, origin: 'bottom', ...extra, parts: fn(k) }));
    const body = (r.parts || []).filter((p) => p.body).map((p) => ({ type: p.type, ...p.body }));
    console.log(m, 'triangles', r.triangles, JSON.stringify(body), r.warnings ? JSON.stringify(r.warnings) : '');
    const png = path.join(out, `${m}.png`);
    const pr = JSON.parse(call({ action: 'preview', name: m, views, size: 768, ...(style === 'smooth' ? { renderer: 'three', lighting: 'exterior_day', background: '#8fa3b8' } : { renderer: 'software' }) }, png));
    console.log('  preview', pr.renderer, pr.note || '', fs.existsSync(png) ? fs.statSync(png).size : 'no png');
  }
}
