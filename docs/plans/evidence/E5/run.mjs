// E5 evidence driver (set dressing). Calls go through the engine (the ops the MCP tools run); replies go to replies.txt,
// sheets to sheets/, numbers to results.json.
//   node docs/plans/evidence/E5/run.mjs <fresh AGENT_ART_HOME> [families|places|sweep|all]
// families  per archetype: every type in the four languages (sheets/<id>-languages.png) and the same designs inside
//           the four G1 presets (sheets/<id>-presets.png)
// places    the E3 44 m ring plaza, the E2 ring plaza and tower terrace, the E4 garden: before and after
//           art_asset dress, three.js preview at noon, pink_dusk and night with a vista and petals, eye and aerial
//           shots; critique score before and after; triangles and draw calls of the dressed places
// sweep     testFamily 12 seeds x 4 languages x (no project + 4 presets) per family: failures listed exactly
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../../../src/engine.js';
import { encodePNG, decodePNG } from '../../../../src/png.js';
import { getFont } from '../../../../src/fonts.js';
import { getArchetype } from '../../../../src/archetype/index.js';
import { testFamily } from '../../../../src/archetype/testkit.js';
import { PRESET_NAMES } from '../../../../src/projectstyle.js';

const E5 = path.dirname(fileURLToPath(import.meta.url));
const EV = path.resolve(E5, '..');
const [home, what = 'all'] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME> [families|places|sweep|all]'); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E5, 'sheets'), { recursive: true });
const e = new Engine({ home });
const LOG = path.join(E5, 'replies.txt');
if (!fs.existsSync(LOG) || what === 'all') fs.writeFileSync(LOG, '# E5 evidence\n');
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
const RES = path.join(E5, 'results.json');
const results = fs.existsSync(RES) ? JSON.parse(fs.readFileSync(RES, 'utf8')) : {};
const save = () => fs.writeFileSync(RES, `${JSON.stringify(results, null, 1)}\n`);
const FAMILIES = ['bench', 'street_lamp', 'path_light', 'wayfinding', 'kiosk', 'barrier', 'utility', 'shelter', 'decor', 'pad_kit', 'hologram'];
const LANGS = ['angular', 'rounded', 'industrial', 'sleek'];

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
async function sheet(file, items, cols, CELL = 240) {
  const LABEL = 20, rows = Math.ceil(items.length / cols), W = cols * CELL, H = rows * (CELL + LABEL);
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < img.length; i += 4) { img[i] = 40; img[i + 1] = 43; img[i + 2] = 48; img[i + 3] = 255; }
  for (const [i, it] of items.entries()) {
    const r = await e.run('model_preview', { name: it.name, renderer: 'three', views: ['iso'], size: CELL });
    const p = decodePNG(r.image), cx = (i % cols) * CELL, cy = Math.floor(i / cols) * (CELL + LABEL);
    for (let y = 0; y < Math.min(CELL, p.height); y++) for (let x = 0; x < Math.min(CELL, p.width); x++) { const s = (y * p.width + x) * 4, d = ((cy + y) * W + cx + x) * 4; img[d] = p.data[s]; img[d + 1] = p.data[s + 1]; img[d + 2] = p.data[s + 2]; img[d + 3] = 255; }
    label(img, W, cx + 4, cy + CELL + 3, it.label);
  }
  fs.writeFileSync(path.join(E5, 'sheets', file), encodePNG(W, H, img));
  console.log(file, items.length);
}

async function families() {
  for (const p of PRESET_NAMES) if (!e.projects.has(`p_${p}`)) e.run('project_create', { name: `p_${p}`, style: p });
  results.families = {};
  for (const id of FAMILIES) {
    const A = getArchetype(id), types = Object.keys(A.slots.type.options);
    const items = [], pitems = [], rec = [];
    for (const [k, type] of types.entries()) for (const language of LANGS) {
      const name = `${id}_${type}_${language}`;
      const r = e.run('asset_design', { name, archetype: id, choices: { type, language }, seed: k + 3, replace: true });
      items.push({ name, label: `${type} ${language}` });
      rec.push({ name, critique: `${r.critique?.score} ${r.critique?.verdict}`, triangles: r.triangles ?? null });
    }
    for (const [k, type] of types.entries()) for (const p of PRESET_NAMES) {
      const name = `${id}_${type}_${p}`;
      const r = e.run('asset_design', { name, archetype: id, choices: { type }, seed: k + 3, replace: true, project: `p_${p}` });
      pitems.push({ name, label: `${type} ${p.split('_')[0]}` });
      rec.push({ name, critique: `${r.critique?.score} ${r.critique?.verdict}` });
    }
    log(`## ${id}\n${rec.map((x) => `${x.name}: ${x.critique}${x.triangles ? `, ${x.triangles} triangles` : ''}`).join('\n')}`);
    results.families[id] = rec;
    await sheet(`${id}-languages.png`, items, 8);
    await sheet(`${id}-presets.png`, pitems, 8);
    save();
  }
}

/** The places: [name, def builder] -> a scene whose ground is the place model. */
function places() {
  const out = [];
  const plaza = JSON.parse(fs.readFileSync(path.join(EV, 'E3', 'defs', 'plaza.json'), 'utf8'));
  e.run('model_create', { ...plaza, scene: undefined, name: 'e3_plaza', overwrite: true });
  out.push(['e3_ring_plaza', { name: 'e3_ring_plaza', style: 'smooth', scene: { ground: 'deck', intent: 'plaza', seed: 1, vista: true, leaves: { density: 1.2 } }, parts: [{ type: 'model', model: 'e3_plaza', name: 'deck' }] }, 'plaza']);
  for (const [n, f, set, intent] of [['ring_plaza', 'ring_plaza.json', 'plaza', 'plaza'], ['tower_terrace', 'tower_terrace.json', 'terrace', 'terrace']]) {
    e.run('model_create', { ...JSON.parse(fs.readFileSync(path.join(EV, 'E2', 'defs', f), 'utf8')), overwrite: true });
    out.push([`e2_${n}`, { name: `e2_${n}`, style: 'smooth', scene: { ground: 'deck', intent, seed: 1, vista: true }, parts: [{ type: 'model', model: n, name: 'deck' }] }, set]);
  }
  const DOC = fs.readFileSync(path.resolve(E5, '../../../../src/docs.js'), 'utf8');
  const ex = DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 5).map((l) => JSON.parse(l.trim().replace(/`;$/, '')));
  for (const c of ex.slice(0, 3)) e.run(`model_${c.action}`, { ...c, overwrite: true });
  const g = ex[3];
  out.push(['e4_garden', { ...g, name: 'e4_garden', scene: { ...g.scene, intent: 'garden', vista: true, leaves: { density: 1.5 } } }, 'garden']);
  // the reviewer's plaza (beds, trees, fountain on a railed deck) and avenue (a tower, a canopy on columns, a shop wall)
  for (const [n, def, set] of REVIEW) {
    e.run('model_create', { ...def, name: n, scene: undefined, overwrite: true });
    out.push([`${n}_s`, { name: `${n}_s`, style: 'smooth', scene: { ground: 'deck', intent: set, seed: 1, vista: true, ...(set === 'plaza' ? { leaves: { density: 1 } } : {}) }, parts: [{ type: 'model', model: n, name: 'deck' }] }, set]);
  }
  return out;
}
const REVIEW = [
  ['rv_plaza', { style: 'smooth', class: 'structure', parts: [
    { type: 'platform', name: 'deck', shape: 'rounded_rect', w: 34, d: 28, corner_radius: 5, thickness: 0.8, depth: 6, railing: 'outer', gaps: [[80, 100], [260, 280]] },
    { type: 'paving', name: 'paving', shape: 'rounded_rect', w: 34, d: 28, corner_radius: 5, pattern: 'grid', pitch: 1.5, border: 0.4 },
    { type: 'fountain', name: 'fountain', r: 2.8, tiers: 2, jets: 4, at: [0, 0.03, 0] },
    { type: 'planter_bed', name: 'bed_w', shape: 'rounded_rect', w: 3, d: 8, corner_radius: 0.6, at: [-11, 0.03, 0] },
    { type: 'planter_bed', name: 'bed_e', shape: 'rounded_rect', w: 3, d: 8, corner_radius: 0.6, at: [11, 0.03, 0] },
    { type: 'tree', name: 'tree_w', kind: 'blossom', h: 4, seed: 2, at: [-11, 0.5, -2.5] },
    { type: 'tree', name: 'tree_e', kind: 'blossom', h: 4, seed: 3, at: [11, 0.5, 2.5] },
    { type: 'shrub', name: 'shrub_w', h: 0.8, seed: 4, at: [-11, 0.5, 2] },
    { type: 'shrub', name: 'shrub_e', h: 0.8, seed: 5, at: [11, 0.5, -2] },
  ] }, 'plaza'],
  ['rv_avenue', { style: 'smooth', class: 'structure', parts: [
    { type: 'platform', name: 'deck', shape: 'rounded_rect', w: 64, d: 16, corner_radius: 1, thickness: 0.8, depth: 4, railing: 'outer', gaps: [[-5, 5], [175, 185]] },
    { type: 'paving', name: 'paving', shape: 'rounded_rect', w: 64, d: 16, corner_radius: 1, pattern: 'runs', pitch: 1.2, border: 0.3 },
    { type: 'glass_tower', name: 'tower', plan: 'rounded_square', w: 10, h: 48, fins: 8, at: [-14, 0, -12] },
    { type: 'canopy_roof', name: 'canopy', r: 9, arc: [200, 340], h: 4.2, width: 4, rise: 0.25, at: [12, 0, 2] },
    { type: 'colonnade', name: 'portico', r: 9, arc: [204, 336], h: 3.8, spacing: 2.6, at: [12, 0, 2] },
    { type: 'curved_wall', name: 'shop', r: 3, arc: [-30, 210], h: 3.2, windows: [[0.9, 2.7]], at: [-24, 0, 4] },
  ] }, 'avenue'],
];
/** A sheet made lighter: box-filtered to about 1040 px wide, colours quantised to 6 bits a channel (repo weight). */
function lighter(png) {
  const { width: W0, height: H0, data } = decodePNG(Buffer.from(png));
  const k = Math.max(1, W0 / 1040), W = Math.round(W0 / k), H = Math.round(H0 / k), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.floor((x + 1) * k)), y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.floor((y + 1) * k));
    const s = [0, 0, 0, 0];
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const o = (yy * W0 + xx) * 4; for (let c = 0; c < 4; c++) s[c] += data[o + c]; }
    const n = (x1 - x0) * (y1 - y0), o = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, (Math.round(s[c] / n) >> 2) * 4 + 2);
    out[o + 3] = 255;
  }
  return encodePNG(W, H, out);
}
async function placeShots(name, tag) {
  // (before: noon only; after: noon, pink_dusk and night)
  for (const env of tag === 'before' ? ['noon'] : ['noon', 'pink_dusk', 'night']) {
    const r = await e.run('model_preview', { name, renderer: 'three', env, shots: [{ shot: 'eye', count: 3 }, 'aerial'], figure: true, size: 520 });
    fs.writeFileSync(path.join(E5, 'sheets', `${name}_${tag}_${env}.png`), lighter(r.image));
    const { image, ...rest } = r;
    log(`preview ${name} ${tag} ${env}: ${JSON.stringify(rest).slice(0, 600)}`);
  }
}
/** The same place as one model of parts (its own scene), dressed: the score to set beside the scene's. */
function oneModel(name, def, set) {
  const g = def.parts?.[0]?.model ? e.models.get(def.parts[0].model) : null;
  if (!g || !def.scene?.ground) return null;
  const n = `${name}_one`;
  e.run('model_create', { ...g, name: n, scene: { intent: set, seed: 1 }, overwrite: true });
  const c0 = e.run('asset_critique', { name: n }).score;
  e.run('asset_dress', { name: n, set });
  return { before: c0, after: e.run('asset_critique', { name: n }).score };
}
async function dressPlaces() {
  results.places = {};
  for (const [name, def, set] of places()) {
    e.run('model_create', { action: 'create', ...def, overwrite: true });
    const c0 = e.run('asset_critique', { name });
    await placeShots(name, 'before');
    const t0 = Date.now();
    const d = e.run('asset_dress', { name, set });
    const ms = Date.now() - t0;
    log(`$ art_asset dress {name:"${name}", set:"${set}"} (${ms} ms, ${JSON.stringify(d).length} chars)\n${JSON.stringify(d)}`);
    const c1 = e.run('asset_critique', { name });
    const chk = e.run('model_check', { name });
    const exp = e.run('model_export', { name });
    await placeShots(name, 'after');
    const one = oneModel(name, def, set);
    results.places[name] = { set, before: c0.score, after: c1.score, one_model: one, capped: d.capped ?? null, verdict: c1.verdict, dress_ms: ms, reply_chars: JSON.stringify(d).length, added: d.added, check_issues: (chk.issues || []).length, scene: chk.scene ?? null, export: { triangles: exp.triangles, draw_calls: exp.draw_calls ?? exp.scene?.draw_calls ?? null, instances: exp.scene?.instances ?? null, sets: exp.scene?.sets ?? null }, findings_after: (c1.findings || []).slice(0, 4).map((f) => `${f.check}: ${f.message}`.slice(0, 160)) };
    log(`critique ${name}: ${c0.score} -> ${c1.score}`);
    save();
  }
}
function sweep() {
  results.sweep = {};
  for (const id of FAMILIES) {
    const r = testFamily(e, id, { seeds: 12, presets: PRESET_NAMES });
    results.sweep[id] = { designs: r.designs, critiques: r.critiques, failures: r.failures, language_distance: r.languageDistance, ms: r.ms };
    console.log(id, r.designs, r.failures.length);
    save();
  }
}
if (what === 'families' || what === 'all') await families();
if (what === 'places' || what === 'all') await dressPlaces();
if (what === 'sweep' || what === 'all') sweep();
save();
process.exit(0);
