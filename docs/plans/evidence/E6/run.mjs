// E6 evidence driver: builds the E1 plaza and the E1 landing platform through the agent-art CLI (art_model, the same
// definitions as docs/plans/evidence/E1/run.mjs), then renders before (today's three.js place preview: exterior_day
// rig, the place sky gradient composited behind) and after (env, the four times of day) sheets into sheets/.
//
//   node docs/plans/evidence/E6/run.mjs <fresh AGENT_ART_HOME> [plaza] [landing]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E6 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E6, '../../../..');
const E1 = path.resolve(E6, '../E1/defs');
const SE = path.resolve(E6, '../../spikes/SE/defs');
const [home, ...want] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME> [plaza] [landing]'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E6, 'sheets'), { recursive: true });
const sections = want.length ? want : ['plaza', 'landing'];
const LOG = path.join(E6, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E6 evidence ${rev}, sections ${sections.join(', ')}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
const def = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
let n = 0;
function call(args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const t0 = Date.now();
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_model', `@${f}`, ...(png ? ['--out', path.join(E6, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:')).join('\n').trim();
  if (png) { const short = JSON.stringify(args).slice(0, 300); log(`$ art_model ${short}${short.length >= 300 ? '..' : ''} --out ${png}`); log(out.slice(0, 4000)); log(`# ${Date.now() - t0} ms`); }
  try { return JSON.parse(out.split('\n')[0]); } catch { return { error: out.split('\n')[0] }; }
}
function fixRounds(name, max = 5) {
  for (let r = 0; r < max; r++) {
    const c = call({ action: 'check', name });
    if (c.pass || !Array.isArray(c.issues)) return c;
    const fixes = c.issues.filter((x) => x.fix).map((x) => x.fix);
    if (!fixes.length) return c;
    const u = { action: 'update', name };
    for (const f of fixes) { if (f.set) u.set = { ...(u.set || {}), ...f.set }; if (f.remove) u.remove = [...(u.remove || []), ...f.remove]; if (f.add) u.add = [...(u.add || []), ...f.add]; }
    call(u);
  }
  return call({ action: 'check', name });
}
/** The place sky the E1 sheets used, as the before's backdrop (today's three preview composites it behind the shot). */
const DUSK_SKY = { top: '#c98aa8', horizon: '#ffc9a3', ground: '#f2cfcb' };

if (sections.includes('plaza')) {
  for (const d of ['platform', 'canopy', 'shelter', 'tower', 'terrace', 'flower', 'tree_blossom', 'tree_cypress', 'tree_round', 'bench', 'lamp', 'info', 'sign', 'glowrock', 'landing', 'farplat', 'ship', 'ship_livery']) call(def(path.join(SE, `${d}.json`)));
  call(def(path.join(E1, 'planter_bed.json')));
  call(def(path.join(E1, 'scene.json')));
  fixRounds('e1_plaza');
  const eye = def(path.join(E1, 'view_eye.json')).views;
  const aerial = def(path.join(E1, 'view_aerial.json')).views;
  const views = [...eye.slice(0, 2), aerial[0]];
  call({ action: 'preview', name: 'e1_plaza', renderer: 'three', size: 384, views, sky: DUSK_SKY }, 'plaza_before.png');
  call({ action: 'preview', name: 'e1_plaza', size: 384, views, env: 'times' }, 'plaza_after_times.png');
  call({ action: 'preview', name: 'e1_plaza', size: 768, views: [eye[0]], env: 'pink_dusk' }, 'plaza_after_pink_dusk_eye.png');
  call({ action: 'preview', name: 'e1_plaza', size: 768, views: [aerial[0]], env: 'pink_dusk' }, 'plaza_after_pink_dusk_aerial.png');
  call({ action: 'preview', name: 'e1_plaza', renderer: 'software', size: 384, views: [eye[0]], env: 'pink_dusk' }, 'plaza_software_pink_dusk.png');
  // review 1: far cameras keep the following shadow (a 200 m and a 600 m flyover of the plaza)
  const fly = [{ label: 'flyover 200 m', pos: [130, 110, 130], look: [10, 1, 0], fov: 45 }, { label: 'flyover 600 m', pos: [390, 300, 390], look: [10, 1, 0], fov: 40 }];
  call({ action: 'preview', name: 'e1_plaza', size: 512, views: fly, env: ['noon', 'golden_hour', 'pink_dusk'] }, 'plaza_flyover.png');
}

if (sections.includes('landing')) {
  for (const d of ['lp_deck', 'lp_booth', 'lp_light', 'lp_rail', 'lp_ship', 'lp_crate']) call(def(path.join(E1, 'landing', `${d}.json`)));
  call(def(path.join(E1, 'landing', 'scene.json')));
  fixRounds('lp_scene');
  const views = [{ label: 'eye', pos: [-12, 1.7, 13], look: [1, 2.2, 0], fov: 65 }, { label: 'aerial', pos: [26, 20, 30], look: [0, 1, 0], fov: 50 }];
  call({ action: 'preview', name: 'lp_scene', renderer: 'three', size: 384, views, sky: DUSK_SKY }, 'landing_before.png');
  call({ action: 'preview', name: 'lp_scene', size: 384, views, env: 'times' }, 'landing_after_times.png');
}
console.log(`done: ${n} calls, sheets in ${path.join(E6, 'sheets')}`);
