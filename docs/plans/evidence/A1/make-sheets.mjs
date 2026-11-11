// A1 evidence: contact sheets of archetype designs (ten seeds per archetype per language, one design in the
// four languages side by side per archetype, one vary family),
// rendered with the three.js preview (software fallback when no browser). Reproduce from the repo root:
//   AGENT_ART_HOME=<fresh dir> node docs/plans/evidence/A1/make-sheets.mjs [renderer]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../../../src/engine.js';
import { encodePNG, decodePNG } from '../../../../src/png.js';
import { getFont } from '../../../../src/fonts.js';

const OUT = path.dirname(fileURLToPath(import.meta.url));
const home = process.env.AGENT_ART_HOME || fs.mkdtempSync(path.join(OUT, 'tmp-'));
const renderer = process.argv[2] || 'three';
const e = new Engine({ home });
const CELL = 300, LABEL = 22, COLS = 5;

function label(img, W, x0, y0, text) {
  const f = getFont('5x7'), s = 2;
  let x = x0;
  for (const ch of text.toUpperCase()) {
    const g = f.glyphs[ch] || f.glyphs[' '];
    if (!g) { x += 4 * s; continue; }
    g.forEach((row, ry) => [...row].forEach((b, rx) => { if (b !== '1') return; for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) { const px = x + rx * s + dx, py = y0 + ry * s + dy; if (px < W && py >= 0) { const o = (py * W + px) * 4; img[o] = 235; img[o + 1] = 235; img[o + 2] = 235; img[o + 3] = 255; } } }));
    x += (g[0].length + 1) * s;
  }
}
async function cell(name) {
  const r = await e.run('model_preview', { name, renderer, views: ['iso'], size: CELL });
  return decodePNG(r.image);
}
async function sheet(file, items) {
  const rows = Math.ceil(items.length / COLS), W = COLS * CELL, H = rows * (CELL + LABEL);
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < img.length; i += 4) { img[i] = 40; img[i + 1] = 43; img[i + 2] = 48; img[i + 3] = 255; }
  for (const [i, it] of items.entries()) {
    const p = await cell(it.name), cx = (i % COLS) * CELL, cy = Math.floor(i / COLS) * (CELL + LABEL);
    const sw = Math.min(p.width, CELL), sh = Math.min(p.height, CELL);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const s = (y * p.width + x) * 4, d = ((cy + y) * W + cx + x) * 4; img[d] = p.data[s]; img[d + 1] = p.data[s + 1]; img[d + 2] = p.data[s + 2]; img[d + 3] = 255; }
    label(img, W, cx + 6, cy + CELL + 4, it.label);
  }
  fs.writeFileSync(path.join(OUT, file), encodePNG(W, H, img));
  console.log(file, items.length, 'cells');
}
const lines = [];
async function family(arch, language) {
  const items = [];
  for (let s = 1; s <= 10; s++) {
    const name = `${arch}_${language}_${s}`;
    const r = e.run('asset_design', { name, archetype: arch, choices: { language }, seed: s });
    const def = e.models.get(name), sl = def.archetype.resolved.slots;
    const short = arch === 'handheld' ? `${s} ${sl.body} ${sl.grip} ${sl.emitter}` : arch === 'power_cell' ? `${s} ${sl.cap} ${sl.contacts}` : `${s} ${sl.frame} ${sl.base} ${sl.modules.length}M`;
    items.push({ name, label: short });
    lines.push(`${name}: ${JSON.stringify(sl)} critique ${r.critique.score} ${r.critique.verdict}${r.adjusted ? `; adjusted ${r.adjusted}` : ''}${r.checks ? `; checks ${r.checks}` : ''}`);
  }
  await sheet(`${arch}-${language}.png`, items);
}
for (const arch of ['handheld', 'equipment_rack']) for (const language of ['angular', 'industrial']) await family(arch, language);
await family('power_cell', 'rounded');
// one design in the four languages, side by side (only the language differs)
const LANGS = ['angular', 'rounded', 'industrial', 'sleek'];
const SAME = {
  handheld: { body: 'wedge', grip: 'pistol', emitter: 'lens', screen: 'top', trigger: 'blade', cell: 'rear', vents: ['slats'], lights: 2, length: 0.24 },
  equipment_rack: { frame: 'posts', base: 'feet', top: 'cap', modules: ['box', 'drawer', 'drawer', 'screen'], handles: 'bar', latches: 'clamp', height: 1.3 },
  power_cell: { cap: 'round', contacts: 'pins', label: 'stripe', length: 0.1 },
};
for (const [arch, ch] of Object.entries(SAME)) {
  const items = [];
  for (const language of LANGS) {
    const name = `four_${arch}_${language}`;
    const r = e.run('asset_design', { name, archetype: arch, choices: { ...ch, language }, seed: 5 });
    items.push({ name, label: language });
    lines.push(`${name}: critique ${r.critique.score} ${r.critique.verdict}${r.checks ? `; checks ${r.checks}` : ''}`);
  }
  await sheet(`${arch}-4-languages.png`, items);
}
// a vary family: one designed scanner and its siblings keeping language, body and grip
e.run('asset_design', { name: 'scanner', archetype: 'handheld', choices: { language: 'sleek', body: 'wedge', grip: 'pistol', emitter: 'dish', screen: 'top' }, seed: 4 });
const v = e.run('asset_vary', { name: 'scanner', keep: ['language', 'body', 'grip'], count: 4 });
lines.push(`vary scanner: ${JSON.stringify(v.siblings)} closest ${v.closest_pair}`);
await sheet('vary-family.png', [{ name: 'scanner', label: 'source' }, ...v.siblings.map((s) => ({ name: s.model, label: s.model.replace('scanner_', '') }))]);
fs.writeFileSync(path.join(OUT, 'designs.txt'), lines.join('\n') + '\n');
