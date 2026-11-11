// E3 evidence driver: every call goes through the agent-art CLI (art_model / art_asset), replies go to replies.txt,
// sheets (three.js renderer) to sheets/. Each place is one create and one preview (a second preview for the other
// time of day): the call count an agent pays for it.
//
//   node docs/plans/evidence/E3/run.mjs <fresh AGENT_ART_HOME>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E3 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E3, '../../../..');
const [home] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME>'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E3, 'sheets'), { recursive: true });
const LOG = path.join(E3, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E3 evidence ${rev}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
let n = 0;
function cli(tool, args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', tool, `@${f}`, ...(png ? ['--out', path.join(E3, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  return out.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
}
/** One art_model call; png = the sheet's file name. -> parsed reply */
function call(args, png = null) {
  const out = cli('art_model', args, png);
  log(`$ art_model ${JSON.stringify(args).slice(0, 200)}..${png ? ` --out ${png}` : ''}`);
  log(out.length > 6000 ? `${out.slice(0, 6000)} ..(${out.length} chars)` : out);
  try { return JSON.parse(out); } catch { return { raw: out }; }
}
/** The critique of a built place (art_asset critique, not counted as a build call) -> one summary line */
function critique(name) {
  n--;
  const out = cli('art_asset', { action: 'critique', name });
  log(`$ art_asset {"action":"critique","name":"${name}"}`);
  log(out.length > 4000 ? `${out.slice(0, 4000)} ..(${out.length} chars)` : out);
  try {
    const r = JSON.parse(out), bad = (r.issues || []).filter((i) => i.severity !== 'info').map((i) => `${i.id} ${i.part ?? (i.parts || []).join('+')}`);
    return `critique ${r.score} ${r.verdict}${bad.length ? ` (${bad.join(', ')})` : ''}`;
  } catch { return 'critique: no reply'; }
}
/** walk_check of a built place -> one summary line */
function walk(name) {
  n--;
  const out = cli('art_model', { action: 'walk_check', name });
  log(`$ art_model {"action":"walk_check","name":"${name}"}`);
  log(out.length > 3000 ? `${out.slice(0, 3000)} ..(${out.length} chars)` : out);
  try { const r = JSON.parse(out); return `walk_check ${r.ok ? 'ok' : 'NOT ok'} (problems ${r.problems?.length ?? r.problems ?? '?'})`; } catch { return 'walk_check: no reply'; }
}
const def = (name) => JSON.parse(fs.readFileSync(path.join(E3, 'defs', `${name}.json`), 'utf8'));
const summary = [];
/** create + a noon preview + a pink_dusk preview (+ a close-up preview at noon) */
function place(name, shots, png, closeViews = null, { check = true } = {}) {
  const n0 = n;
  const c = call(def(name));
  const p = call({ action: 'preview', name, shots, renderer: 'three', figure: true, env: 'noon', size: 512 }, `${png}_noon.png`);
  call({ action: 'preview', name, shots: shots.filter((s) => s !== 'plan'), renderer: 'three', figure: true, env: 'pink_dusk', size: 512 }, `${png}_dusk.png`);
  if (closeViews) call({ action: 'preview', name, views: closeViews, renderer: 'three', figure: true, env: 'noon', size: 640 }, `${png}_close.png`);
  summary.push(`${name}: ${n - n0} calls (create + noon preview + dusk preview${closeViews ? ' + close-up preview' : ''}), ${c.triangles} triangles, materials ${(c.materials || []).length}, parts ${(c.parts || []).map((x) => `${x.type} ${x.triangles}`).join(', ')}; walkable ${p.walkable?.source ?? '?'} ${p.walkable?.areas?.[0]?.area_m2 ?? '?'} m2; ${check ? walk(name) : 'walk_check skipped'}; ${critique(name)}`);
}
// the acceptance place: a terrace with a pool and planters (the help example)
place('terrace', ['eye', 'plan', 'aerial'], 'terrace', [
  { pos: [2.5, 1.7, 3.4], look: [-3.2, 0.5, -0.4], fov: 62, label: 'the pool from the deck' },
  { pos: [0.6, 1.0, 4.8], look: [5.2, 0, 1.2], fov: 60, label: 'deck planks, border and paving joints' },
  { pos: [-6.4, 1.5, -1.4], look: [-2.4, 0.5, -4.6], fov: 60, label: 'planter bed with its bench' },
  { pos: [-3, 9, 8], look: [-3.2, 0.5, -0.4], fov: 45, label: 'the water from above' }]);
// before: the same brief with the parts that existed before E3 (box slab water, a box deck, box planters)
place('terrace_before', ['eye', 'plan', 'aerial'], 'terrace_before', null, { check: true });
// a place of our own: a circular court with a tiered fountain, a rill, arc planter beds with benches and a deck dais
place('fountain_court', ['eye', 'plan', 'aerial'], 'fountain_court', [
  { pos: [9, 1.7, 5], look: [0, 1.6, 0], fov: 60, label: 'the fountain from the rill' },
  { pos: [-4, 1.4, 7.5], look: [-2, 0.5, 10], fov: 60, label: 'bench and planter' },
  { pos: [-2.5, 1.7, 3.5], look: [-7, 0, 0], fov: 60, label: 'the deck dais' },
  { pos: [0, 14, 6], look: [0, 0.5, 0], fov: 55, label: 'the fountain from above' }]);
place('fountain_court_before', ['eye', 'plan', 'aerial'], 'fountain_court_before', null, { check: true });
log(`\n# summary\n${summary.join('\n')}`);
console.log(summary.join('\n'));
