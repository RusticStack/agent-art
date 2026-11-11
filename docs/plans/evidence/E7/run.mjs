// E7 evidence driver: the E2 ring_plaza and tower_terrace and the E4 garden (the help example), each without and with a
// vista (scene.vista), previewed through the agent-art CLI with the three.js preview at env noon, pink_dusk and night,
// eye level and aerial (a row per view, a column per time of day). Replies go to replies.txt, sheets to sheets/.
//
//   node docs/plans/evidence/E7/run.mjs <fresh AGENT_ART_HOME> [ring] [compass] [terrace] [garden]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E7 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E7, '../../../..');
const [home, ...want] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME> [ring] [terrace] [garden]'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E7, 'sheets'), { recursive: true });
const sections = want.length ? want : ['ring', 'compass', 'terrace', 'garden'];
const LOG = path.join(E7, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
if (!want.length || !fs.existsSync(LOG)) fs.writeFileSync(LOG, `# E7 evidence ${rev}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
let n = 0;
function call(args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const t0 = Date.now();
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_model', `@${f}`, ...(png ? ['--out', path.join(E7, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
  const short = JSON.stringify(args).slice(0, 260);
  log(`$ art_model ${short}${short.length >= 260 ? '..' : ''}${png ? ` --out ${png}` : ''}`);
  log(out.length > 3000 ? `${out.slice(0, 3000)} ..(${out.length} chars)` : out);
  log(`# ${Date.now() - t0} ms`);
  try { return JSON.parse(out); } catch { return { raw: out }; }
}
const ENVS = ['noon', 'pink_dusk', 'night'];
const E2def = (name) => JSON.parse(fs.readFileSync(path.join(E7, '..', 'E2', 'defs', `${name}.json`), 'utf8'));
/** The same place twice: as defined (before) and with scene.vista (after); sheets <tag>_before.png / <tag>_vista.png. */
function pair(tag, def, vista, views) {
  call({ ...def, overwrite: true });
  const look = { renderer: 'three', figure: true, size: 320, env: ENVS, ...(views ? { views } : { shots: ['eye', 'aerial'] }) };
  call({ action: 'preview', name: def.name, ...look }, `${tag}_before.png`);
  const withVista = { ...def, name: `${def.name}_vista`, overwrite: true, scene: { ...(def.scene || {}), vista } };
  call(withVista);
  const r = call({ action: 'preview', name: withVista.name, ...look }, `${tag}_vista.png`);
  log(`# ${tag}: vista ${r.vista ?? '(none)'}`);
  return withVista.name;
}

if (sections.includes('ring')) {
  const name = pair('ring_plaza', E2def('ring_plaza'), { seed: 3 });
  // the acceptance view: from the terrace rail out over three depth layers (near platforms, the district, far cumulus)
  call({ action: 'preview', name, views: [{ label: 'terrace view', pos: [6, 4.9, 15], look: [60, 10, 160], fov: 70 }], env: ['pink_dusk'], size: 900 }, 'ring_plaza_terrace_pink_dusk.png');
  call({ action: 'preview', name, views: [{ label: 'terrace view', pos: [6, 4.9, 15], look: [60, 10, 160], fov: 70 }], env: ['night'], size: 900 }, 'ring_plaza_terrace_night.png');
}
if (sections.includes('compass')) {
  // the review's views: six compass directions outward from the deck edge at eye height, down over the rail, 40 m up
  const ring = E2def('ring_plaza');
  call({ ...ring, name: 'ring_compass', overwrite: true, scene: { vista: { seed: 3 } } });
  const deg = (d) => (d * Math.PI) / 180, V = [];
  for (const a of [0, 60, 120, 180, 240, 300]) { const c = Math.cos(deg(a)), s = Math.sin(deg(a)); V.push({ label: `out ${a}`, pos: [c * 20.5, 1.7, s * 20.5], look: [c * 300, 6, s * 300], fov: 70 }); }
  V.push({ label: 'down over rail', pos: [0, 4.9, 12.6], look: [0, -50, 90], fov: 70 }, { label: '40 m up', pos: [0, 40, 27], look: [0, 25, 400], fov: 70 });
  for (const env of ENVS) call({ action: 'preview', name: 'ring_compass', views: V, env: [env], size: 480 }, `ring_plaza_compass_${env}.png`);
}
if (sections.includes('terrace')) pair('tower_terrace', E2def('tower_terrace'), { seed: 7 });
if (sections.includes('garden')) {
  // the 6-call garden example from art_help {topic:"3d", section:"plants"}, verbatim; then the garden scene with a vista
  const DOC = execFileSync('node', ['-e', "import('./src/docs.js').then(m=>process.stdout.write(m.TOPICS['3d']))"], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 26 });
  const ex = DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 7).map((l) => JSON.parse(l.trim().replace(/`;$/, '')));
  for (const c of ex.slice(0, 3)) call(c);
  pair('garden', ex[3], { seed: 2 });
}
console.log(`done: ${n} calls, sheets in ${path.join(E7, 'sheets')}`);
