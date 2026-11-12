// E8 evidence driver: every call goes through the agent-art CLI (art_model / art_asset), the replies go to
// replies.txt, the sheets to sheets/, the score table to scores.json.
//
//   node docs/plans/evidence/E8/run.mjs <fresh AGENT_ART_HOME>
//
// 1. The existing evidence places: the E1 plaza, market street and landing platform (after art_model check's own fix
//    rounds, as E1 left them; the plaza also as authored), the E2 ring plaza, tower terrace and Sonnet garden plaza (each placed as the ground of
//    a one-line scene), the E4 garden from the help. 2. Three bad places made the way a weak model would (defs/): an
//    empty deck with one tree, clutter everywhere, a symmetric grid of identical lamps; and the reviewer's eight
//    (defs/review_places.json). 3. On two bad ones and the reviewer's three mediocre ones, the printed
//    fixes followed literally (one update per round with every verified fix), with before / after sheets (three.js,
//    env "noon"); the lamp grid has no verified fix for its grid, so its top suggestion is followed as written.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E8 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E8, '../../../..');
const SE = path.resolve(E8, '../../spikes/SE/defs'), E1 = path.resolve(E8, '../E1/defs'), E2 = path.resolve(E8, '../E2/defs');
const [home] = process.argv.slice(2);
if (!home) { console.error('usage: node run.mjs <fresh AGENT_ART_HOME>'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E8, 'sheets'), { recursive: true });
const LOG = path.join(E8, 'replies.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E8 evidence ${rev}\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
let n = 0;
/** One tool call through the CLI; png = the sheet's file name. -> parsed reply */
function call(tool, args, png = null, quiet = false) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  const t0 = Date.now();
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', tool, `@${f}`, ...(png ? ['--out', path.join(E8, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  out = out.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
  const ms = Date.now() - t0;
  if (!quiet) { log(`$ ${tool} ${JSON.stringify(args).slice(0, 240)}${png ? ` --out ${png}` : ''}`); log(out.length > 5000 ? `${out.slice(0, 5000)} ..(${out.length} chars)` : out); log(`# ${ms} ms`); }
  try { return { ...JSON.parse(out.split('\n')[0]), _ms: ms, _chars: out.split('\n')[0].length }; } catch { return { error: out.split('\n')[0], _ms: ms }; }
}
const model = (args, png) => call('art_model', args, png);
/** art_model check, then one update with every printed fix, until it passes (the E1 loop). */
function checkRounds(name, max = 5) {
  for (let r = 0; r < max; r++) {
    const c = model({ action: 'check', name });
    if (c.pass || !Array.isArray(c.issues)) return c;
    const fixes = c.issues.filter((x) => x.fix).map((x) => x.fix);
    if (!fixes.length) return c;
    model({ action: 'update', name, ...merge(fixes) });
  }
  return model({ action: 'check', name });
}
const merge = (fixes) => { const u = {}; for (const f of fixes) { if (f.set) u.set = { ...(u.set || {}), ...f.set }; if (f.add) u.add = [...(u.add || []), ...f.add]; if (f.remove) u.remove = [...(u.remove || []), ...f.remove]; } return u; };
/** The critique with every page. -> {first (the first page), all (every finding), ms} */
function critique(name) {
  const first = call('art_asset', { action: 'critique', name });
  const all = [...(first.findings || [])];
  for (let p = first; p.more;) { p = call('art_asset', { action: 'critique', name, offset: all.length }); all.push(...(p.findings || [])); }
  return { first, all, ms: first._ms };
}
const LOOK = { renderer: 'three', env: 'noon', figure: true, size: 384, shots: ['eye', 'plan', 'aerial'] };
const table = [];
function score(label, name) {
  const c = critique(name);
  const top = c.all.filter((f) => f.severity !== 'info').slice(0, 3).map((f) => `${f.check}: ${f.message.slice(0, 110)}`);
  table.push({ place: label, model: name, score: c.first.score, verdict: c.first.verdict, findings: c.all.length, errors: c.all.filter((f) => f.severity === 'error').length, warnings: c.all.filter((f) => f.severity === 'warning').length, fixes: c.all.filter((f) => f.fix).length, top, ms: c.ms, chars: c.first._chars });
  return c;
}

// ---- components ----
for (const d of ['platform', 'canopy', 'shelter', 'tower', 'terrace', 'flower', 'tree_blossom', 'tree_cypress', 'tree_round', 'bench', 'lamp', 'info', 'sign', 'glowrock', 'landing', 'farplat', 'ship', 'ship_livery']) model(rd(path.join(SE, `${d}.json`)));
model(rd(path.join(E1, 'planter_bed.json')));
for (const d of ['ms_street', 'ms_stall', 'ms_planter', 'ms_shrub', 'ms_lamp', 'ms_crate']) model(rd(path.join(E1, 'market', `${d}.json`)));
for (const d of ['lp_deck', 'lp_booth', 'lp_light', 'lp_rail', 'lp_ship', 'lp_crate']) model(rd(path.join(E1, 'landing', `${d}.json`)));
for (const d of ['ring_plaza', 'tower_terrace', 'sonnet_garden_plaza']) model(rd(path.join(E2, `${d}.json`)));
const DOC = fs.readFileSync(path.join(REPO, 'src/docs.js'), 'utf8');
const garden = DOC.slice(DOC.indexOf('Example, a small garden in 6 calls:')).split('\n').slice(1, 5).map((l) => JSON.parse(l.trim()));
for (const c of garden) model(c);
for (const c of rd(path.join(E8, 'defs', 'kit.json'))) model(c);

// ---- 1. the existing evidence places ----
model({ ...rd(path.join(E1, 'scene.json')), name: 'e1_raw' });
model(rd(path.join(E1, 'scene.json'))); checkRounds('e1_plaza');
model(rd(path.join(E1, 'market', 'scene.json'))); checkRounds('ms_scene');
model(rd(path.join(E1, 'landing', 'scene.json'))); checkRounds('lp_scene');
for (const c of rd(path.join(E8, 'defs', 'e2_places.json'))) model(c);
score('E1 plaza (as authored, before its check fixes)', 'e1_raw');
score('E1 plaza (after its check fixes)', 'e1_plaza');
score('E1 market street (after its check fixes)', 'ms_scene');
score('E1 landing platform (after its check fixes)', 'lp_scene');
score('E2 ring plaza', 'ring_plaza_place');
score('E2 tower terrace', 'tower_terrace_place');
score('E2 Sonnet garden plaza', 'garden_plaza_place');
score('E4 garden (help example)', 'garden');
call('art_asset', { action: 'critique', name: 'e1_plaza', plan: true }, 'e1_plaza_plan.png');
model({ action: 'preview', name: 'e1_plaza', ...LOOK }, 'e1_plaza.png');

// ---- 2. three bad places, made the way a weak model would ----
for (const b of ['bad_empty', 'bad_clutter', 'bad_lamp_grid']) { model(rd(path.join(E8, 'defs', `${b}.json`))); score(`bad: ${b.replace('bad_', '')}`, b); }
model({ action: 'preview', name: 'bad_empty', ...LOOK }, 'bad_empty.png');
// the reviewer's eight places (defs/review_places.json)
for (const c of rd(path.join(E8, 'defs', 'review_places.json'))) model(c);
for (const c of rd(path.join(E8, 'defs', 'review_places.json')).filter((c) => c.scene)) score(`review: ${c.name}`, c.name);

// ---- 3. follow the printed fixes literally ----
const rounds = {};
function followFixes(name, max = 3) {
  const out = [];
  for (let r = 0; r < max; r++) {
    const c = critique(name);
    out.push({ round: r + 1, score: c.first.score, verdict: c.first.verdict, next: String(c.first.next).slice(0, 200), fixes: c.all.filter((f) => f.fix).map((f) => `${f.n} ${f.check}: ${f.fix_note ?? JSON.stringify(f.fix).slice(0, 120)}`) });
    // (next, literally: the hard issues first when the check has fixes; otherwise the printed fixes)
    if (/^fix the hard issues first/.test(String(c.first.next))) { checkRounds(name); continue; }
    const fixes = c.all.filter((f) => f.fix).map((f) => f.fix);
    if (!fixes.length) break;
    model({ action: 'update', name, ...merge(fixes) });
  }
  const c = critique(name);
  out.push({ round: 'final', score: c.first.score, verdict: c.first.verdict, left: c.all.filter((f) => f.severity !== 'info').map((f) => `${f.check}: ${f.message.slice(0, 120)}`) });
  return out;
}
model({ action: 'preview', name: 'bad_clutter', ...LOOK }, 'bad_clutter_before.png');
rounds.bad_clutter = followFixes('bad_clutter');
model({ action: 'preview', name: 'bad_clutter', ...LOOK }, 'bad_clutter_after.png');
call('art_asset', { action: 'critique', name: 'bad_clutter', plan: true }, 'bad_clutter_plan_after.png');

model({ action: 'preview', name: 'bad_lamp_grid', ...LOOK }, 'bad_lamp_grid_before.png');
rounds.bad_lamp_grid = followFixes('bad_lamp_grid');
// the grid has no verified fix (lining the path empties the deck); its suggestion, as written: line the path with them
model({ action: 'update', name: 'bad_lamp_grid', set: { lamp: { repeat: { along: { path: 'walk', spacing: 5, side: 'both' } }, at: null } } });
rounds.bad_lamp_grid.push(...followFixes('bad_lamp_grid', 2).map((x) => ({ ...x, after: 'the grid suggestion' })));
model({ action: 'preview', name: 'bad_lamp_grid', ...LOOK }, 'bad_lamp_grid_after.png');

// the reviewer's three mediocre places, the printed fixes followed literally for 4 rounds
for (const name of ['r_meh_a', 'r_meh_b', 'r_corner']) {
  model({ action: 'preview', name, ...LOOK }, `${name}_before.png`);
  rounds[name] = followFixes(name, 4);
  model({ action: 'preview', name, ...LOOK }, `${name}_after.png`);
}

fs.writeFileSync(path.join(E8, 'scores.json'), `${JSON.stringify({ rev, table, rounds }, null, 1)}\n`);
log(`\n# table\n${JSON.stringify(table, null, 1)}\n# rounds\n${JSON.stringify(rounds, null, 1)}`);
console.log(table.map((t) => `${t.place}: ${t.score} ${t.verdict} (${t.errors} errors, ${t.warnings} warnings, ${t.fixes} fixes, ${t.ms} ms, ${t.chars} chars)`).join('\n'));
console.log(JSON.stringify(rounds, null, 1));
