// E1 evidence driver: every call goes through the agent-art CLI (art_model), the replies go to
// replies.txt, the sheets to sheets/. Fix rounds follow the weak-model path: check, then one update
// with every fix the check printed, as given, until the check passes (or prints no fix).
//
//   node docs/plans/evidence/E1/run.mjs <fresh AGENT_ART_HOME> [plaza] [faults] [market] [landing]
//
// plaza   the spike SE plaza re-expressed (components: docs/plans/spikes/SE/defs + defs/planter_bed.json)
// faults  three planted faults (an overlap, a floating bench, an empty quadrant)
// market  the reviewer's market street (pixel units), started from the definition as the reviewer wrote it
// landing the reviewer's landing platform (metres)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E1 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E1, '../../../..');
const SE = path.resolve(E1, '../../spikes/SE/defs');
const [home, ...want] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME> [sections]'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
const LOG = path.join(E1, 'replies.txt');
const sections = want.length ? want : ['plaza', 'faults', 'market', 'landing'];
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E1 evidence ${rev}, sections ${sections.join(', ')}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
const def = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
let calls = 0, n = 0;
/** One art_model call through the CLI (args object); png = sheet file name for previews. -> parsed reply */
function call(args, png = null) {
  calls++; n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const t0 = Date.now();
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', 'art_model', `@${f}`, ...(png ? ['--out', path.join(E1, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:')).join('\n').trim();
  const short = JSON.stringify(args).slice(0, 220);
  log(`$ art_model ${short}${short.length >= 220 ? '..' : ''}${png ? ` --out ${png}` : ''}`);
  log(out.slice(0, 30000));
  log(`# ${Date.now() - t0} ms`);
  try { return JSON.parse(out.split('\n')[0]); } catch { return { error: out.split('\n')[0] }; }
}
/** check, then one update with every printed fix, until it passes (or no fix is printed). */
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
const views = (name, list, size = 512) => ({ action: 'preview', name, renderer: 'three', size, views: list });
const summary = {};
function section(name, fn) {
  if (!sections.includes(name)) return;
  log(`\n## ${name}`);
  const c0 = calls;
  const out = fn();
  summary[name] = { calls: calls - c0, ...out };
  log(`# ${name}: ${calls - c0} calls ${JSON.stringify(out)}`);
}

section('plaza', () => {
  const start = calls;
  for (const d of ['platform', 'canopy', 'shelter', 'tower', 'terrace', 'flower', 'tree_blossom', 'tree_cypress', 'tree_round', 'bench', 'lamp', 'info', 'sign', 'glowrock', 'landing', 'farplat', 'ship', 'ship_livery']) call(def(path.join(SE, `${d}.json`)));
  call(def(path.join(E1, 'defs', 'planter_bed.json')));
  const comp = calls;
  const c = call(def(path.join(E1, 'defs', 'scene.json')));
  const last = fixRounds('e1_plaza');
  const x = call({ action: 'export', name: 'e1_plaza' });
  call({ ...def(path.join(E1, 'defs', 'view_aerial.json')), renderer: 'three' }, 'sheet_aerial.png');
  call({ ...def(path.join(E1, 'defs', 'view_plan.json')), renderer: 'three' }, 'sheet_plan.png');
  call({ ...def(path.join(E1, 'defs', 'view_eye.json')), renderer: 'three' }, 'sheet_eye.png');
  return { component_calls: comp - start, place_calls: calls - comp, first_issues: c.scene?.issues, pass: last.pass, left: last.pass ? [] : last.issues.map((i) => [i.issue, i.a ?? i.name, i.note ?? '']), bytes: x.bytes, triangles: x.scene_triangles, draw_calls: x.draw_calls };
});

section('faults', () => {
  call(def(path.join(E1, 'defs', 'faults.json')));
  const before = call({ action: 'check', name: 'e1_faults' });
  call(views('e1_faults', ['top', { label: 'south', pos: [4, 3, 20], look: [-2, 0.8, -2], fov: 65 }], 384), 'sheet_faults_before.png');
  const after = fixRounds('e1_faults');
  // the empty quadrant is a suggestion: follow it with a feature in the south-east
  call(def(path.join(E1, 'defs', 'faults_feature.json')));
  const fin = call({ action: 'check', name: 'e1_faults' });
  call(views('e1_faults', ['top', { label: 'south', pos: [4, 3, 20], look: [-2, 0.8, -2], fov: 65 }], 384), 'sheet_faults_after.png');
  return { before: before.issues?.map((i) => [i.issue, i.a ?? i.name, i.fix ?? i.note]), suggestions: before.suggestions?.map((s) => s.suggest), after_fixes: { pass: after.pass, suggestions: after.suggestions?.map((s) => s.quadrant) }, final: { pass: fin.pass, suggestions: fin.suggestions?.map((s) => s.quadrant) ?? [] } };
});

section('market', () => {
  for (const d of ['ms_street', 'ms_stall', 'ms_planter', 'ms_shrub', 'ms_lamp', 'ms_crate']) call(def(path.join(E1, 'defs', 'market', `${d}.json`)));
  const c0 = calls;
  // as the reviewer wrote it (rotation is not a field): the error names the fix, the agent resends
  const first = call(def(path.join(E1, 'defs', 'market', 'scene_as_written.json')));
  const c = call(def(path.join(E1, 'defs', 'market', 'scene.json')));
  const last = fixRounds('ms_scene');
  call(views('ms_scene', [{ label: 'street', pos: [0, 520, 760], look: [0, 0, 0], fov: 50 }, 'top']), 'market_street.png');
  const x = call({ action: 'export', name: 'ms_scene' });
  return { scene_calls: calls - c0, first_error: first.error, first_issues: c.scene?.issues, pass: last.pass, bytes: x.bytes, triangles: x.scene_triangles };
});

section('landing', () => {
  for (const d of ['lp_deck', 'lp_booth', 'lp_light', 'lp_rail', 'lp_ship', 'lp_crate']) call(def(path.join(E1, 'defs', 'landing', `${d}.json`)));
  const c0 = calls;
  const c = call(def(path.join(E1, 'defs', 'landing', 'scene.json')));
  const last = fixRounds('lp_scene');
  call(views('lp_scene', [{ label: 'platform', pos: [26, 20, 30], look: [0, 1, 0], fov: 50 }, 'top']), 'landing_platform.png');
  const x = call({ action: 'export', name: 'lp_scene' });
  return { scene_calls: calls - c0, first_issues: c.scene?.issues, pass: last.pass, left: last.pass ? [] : last.issues.map((i) => [i.issue, i.a ?? i.name, i.note ?? '']), bytes: x.bytes, triangles: x.scene_triangles };
});

log(`\n# summary ${JSON.stringify(summary)}`);
console.log(JSON.stringify(summary, null, 1));
