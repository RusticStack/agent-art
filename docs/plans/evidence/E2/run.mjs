// E2 evidence driver: every call goes through the agent-art CLI (art_model), replies go to replies.txt,
// sheets (three.js renderer) to sheets/. Each place is one create and one preview: the call count an agent
// pays for it.
//
//   node docs/plans/evidence/E2/run.mjs <fresh AGENT_ART_HOME>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E2 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E2, '../../../..');
const [home] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME>'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
const LOG = path.join(E2, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E2 evidence ${rev}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
let n = 0;
/** One art_model call through the CLI; png = the sheet's file name. -> parsed reply */
function call(args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_model', `@${f}`, ...(png ? ['--out', path.join(E2, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
  log(`$ art_model ${JSON.stringify(args).slice(0, 200)}..${png ? ` --out ${png}` : ''}`);
  log(out.length > 6000 ? `${out.slice(0, 6000)} ..(${out.length} chars)` : out);
  try { return JSON.parse(out); } catch { return { raw: out }; }
}
/** The P0.6 critique of a built place (art_asset critique, not counted as a build call) -> one summary line */
function critique(name) {
  const f = path.join(home, `crit_${name}.json`);
  fs.writeFileSync(f, JSON.stringify({ action: 'critique', name }));
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_asset', `@${f}`], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:')).join('\n').trim();
  log(`$ art_asset {"action":"critique","name":"${name}"}`);
  log(out.length > 4000 ? `${out.slice(0, 4000)} ..(${out.length} chars)` : out);
  try {
    const r = JSON.parse(out), bad = (r.issues || []).filter((i) => i.severity !== 'info').map((i) => `${i.id} ${i.part ?? (i.parts || []).join('+')}`);
    return `critique ${r.score} ${r.verdict}${bad.length ? ` (${bad.join(', ')})` : ''}`;
  } catch { return 'critique: no reply'; }
}
const def = (name) => JSON.parse(fs.readFileSync(path.join(E2, 'defs', `${name}.json`), 'utf8'));
// E6 environment presets (sky, sun shadows, haze): pink_dusk for the sheets, one times-of-day sheet below
const LOOK = { renderer: 'three', figure: true, env: 'pink_dusk' };
const summary = [];
function place(name, defName, shots, png, extraViews = null) {
  const n0 = n;
  const c = call(def(defName));
  const p = call({ action: 'preview', name, shots, ...LOOK, size: 512 }, png);
  if (extraViews) call({ action: 'preview', name, views: extraViews, ...LOOK, size: 640 }, png.replace('.png', '_close.png'));
  summary.push(`${name}: ${n - n0} calls (create + preview${extraViews ? ' + close-up preview' : ''}), ${c.triangles} triangles, parts ${(c.parts || []).map((x) => `${x.type} ${x.triangles}`).join(', ')}; walkable ${p.walkable?.source ?? '?'}; ${critique(name)}`);
}
// the acceptance place: a sweeping canopy over a ring platform with a railing and a stair (the help example)
place('ring_plaza', 'ring_plaza', ['eye', 'plan', 'aerial'], 'ring_plaza.png', [{ pos: [5, 1.7, 25], look: [0, 3, 13], fov: 60, label: 'stair from the deck' }, { pos: [-14, 4.9, 6], look: [2, 6.8, -8], fov: 70, label: 'under the canopy' }, { pos: [30, 4, 30], look: [0, 3, 0], fov: 45, label: 'approach' }, { pos: [9, 1.7, 2], look: [0, 1.8, -12], fov: 70, label: 'walking under the ring' }]);
// the acceptance place at every time of day (env:"times"), and its walk path from the deck onto the ring
call({ action: 'preview', name: 'ring_plaza', renderer: 'three', env: 'times', size: 384 }, 'ring_plaza_times.png');
call({ action: 'preview', name: 'ring_plaza', renderer: 'three', env: 'pink_dusk', figure: true, size: 384, shots: [{ shot: 'walk', frames: 6 }] }, 'ring_plaza_walk.png');
// before: the same brief with the parts that existed before E2 (cylinder, revolve, tube, ribbon, stairs)
place('ring_plaza_before', 'ring_plaza_before', ['eye', 'plan', 'aerial'], 'ring_plaza_before.png');
// a place of our own: a tower terrace with a colonnade portico, a cafe pavilion, a gate arch, a ramp to a landing pad
place('tower_terrace', 'tower_terrace', ['eye', 'plan', 'aerial'], 'tower_terrace.png', [{ pos: [16, 1.7, 9], look: [2, 6, -6], fov: 65, label: 'portico and tower' }, { pos: [0, 0.3, 30], look: [0, 3, 8], fov: 60, label: 'up the ramp' }, { pos: [-2, 1.7, 3], look: [-9, 2.2, 7.5], fov: 65, label: 'cafe pavilion' }]);
// the kit: every part type
place('arch_kit', 'kit', ['aerial'], 'kit.png', [{ pos: [30, 14, 40], look: [20, 3, -9], fov: 55, label: 'kit east' }, { pos: [-20, 12, 34], look: [-24, 6, -9], fov: 55, label: 'kit west' }]);
log(`\n# summary\n${summary.join('\n')}`);
console.log(summary.join('\n'));
