// E4 evidence driver: every call goes through the agent-art CLI (art_model) like an agent would make it.
// Replies go to replies.txt, pictures to sheets/.
//
//   node docs/plans/evidence/E4/run.mjs <fresh AGENT_ART_HOME>
//
// species  each plant kind, seeds 1 2 3 side by side, seen from 1.7 m eye height (far enough back that
//          all three fit, at least 2 m) and from 50 m (three renderer, env "noon"); stitched into sheets/species_sheet.png
// garden   the 6-call garden example from art_help {topic:"3d", section:"plants"}, verbatim (garden.png), then the same
//          preview with env "noon" (garden_noon.png) and one eye shot at env "pink_dusk" (garden_pink_dusk.png)
// The sheets from before the E4 review round are in before/.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E4 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E4, '../../../..');
const { decodePNG, encodePNG } = await import(new URL(`file:///${REPO.replace(/\\/g, '/')}/src/png.js`).href);
const [home] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME>'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E4, 'sheets'), { recursive: true });
const LOG = path.join(E4, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E4 evidence ${rev}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
let n = 0;
/** One art_model call through the CLI; png = sheet file name for previews. -> parsed reply */
function call(args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const t0 = Date.now();
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_model', `@${f}`, ...(png ? ['--out', path.join(E4, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:')).join('\n').trim();
  const short = JSON.stringify(args).slice(0, 260);
  log(`$ art_model ${short}${short.length >= 260 ? '..' : ''}${png ? ` --out ${png}` : ''}`);
  log(out.slice(0, 6000));
  log(`# ${Date.now() - t0} ms`);
  try { return JSON.parse(out.split('\n')[0]); } catch { return { error: out.split('\n')[0] }; }
}

// ---- species sheet ----
const KINDS = [
  ['blossom', { type: 'tree', kind: 'blossom' }],
  ['broadleaf', { type: 'tree', kind: 'broadleaf' }],
  ['conifer', { type: 'tree', kind: 'conifer' }],
  ['cypress', { type: 'tree', kind: 'cypress' }],
  ['palm', { type: 'tree', kind: 'palm' }],
  ['shrub', { type: 'shrub', blossom: 0.4 }],
  ['hedge', { type: 'hedge', path: [[-1.2, 0], [1.2, 0]] }],
  ['flower_bed', { type: 'flower_bed', w: 2, d: 1, kerb: true }],
  ['grass', { type: 'grass' }],
  ['potted_plant', { type: 'potted_plant', plant: 'shrub' }],
];
const strips = [];
for (const [kind, part] of KINDS) {
  // one plant first, for its size, then three seeds side by side
  const one = call({ action: 'create', name: `${kind}_1`, style: 'smooth', parts: [{ ...part, seed: 1 }] });
  const p = one.parts?.[0]?.plant || {};
  const size = call({ action: 'info', name: `${kind}_1` }).size_m || [];
  const w = Math.max(p.w_m || 1, size[0] || 0, 0.4), h = Math.max(p.h_m || 1, 0.2), gap = w * 1.25;
  call({ action: 'create', name: `${kind}_seeds`, style: 'smooth', parts: [1, 2, 3].map((s, i) => ({ ...part, seed: s, name: `s${s}`, at: [(i - 1) * gap, 0, 0] })) });
  const span = gap * 2 + w, look = [0, h * 0.5, 0];
  // eye height 1.7 m, far enough back that all three fit (never nearer than 2 m from the front plant)
  const eyeD = w / 2 + Math.max(2, (Math.max(span, h * 1.1) / 2) / Math.tan(30 * Math.PI / 180) * 1.1);
  const views = [
    { pos: [0, 1.7, eyeD], look: [0, h * 0.5, 0], fov: 60, label: `${kind} eye level` },
    { pos: [50 * 0.94, 8, 50 * 0.34], look, fov: 35, label: `${kind} 50 m` },
  ];
  const f = `${kind}.png`;
  call({ action: 'preview', name: `${kind}_seeds`, renderer: 'three', size: 384, env: { preset: 'noon', cloud_sea: { on: false } }, views }, f);
  strips.push(path.join(E4, 'sheets', f));
}
// stitch the strips (same width) into one tall sheet
const imgs = strips.filter((f) => fs.existsSync(f)).map((f) => decodePNG(fs.readFileSync(f)));
if (imgs.length) {
  const W = Math.max(...imgs.map((i) => i.width)), H = imgs.reduce((s, i) => s + i.height, 0);
  const rgba = new Uint8Array(W * H * 4).fill(255);
  let y0 = 0;
  for (const im of imgs) {
    for (let y = 0; y < im.height; y++) rgba.set(im.data.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y0 + y) * W) * 4);
    y0 += im.height;
  }
  fs.writeFileSync(path.join(E4, 'sheets', 'species_sheet.png'), encodePNG(W, H, rgba));
}

// ---- the help example, verbatim ----
const DOC = fs.readFileSync(path.join(REPO, 'src/docs.js'), 'utf8');
const ex = DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 7).map((l) => JSON.parse(l.trim().replace(/`;$/, '')));
for (const c of ex) call(c, c.action === 'preview' ? 'garden.png' : null);
const pv = ex.find((c) => c.action === 'preview');
call({ ...pv, env: 'noon' }, 'garden_noon.png');
call({ ...pv, shots: ['eye'], env: 'pink_dusk' }, 'garden_pink_dusk.png');
log(`# garden: ${ex.length} calls`);
console.log(`calls ${n}, log ${LOG}`);
