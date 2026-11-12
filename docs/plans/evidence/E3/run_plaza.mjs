// E3 fix-round evidence driver: the large ring plaza (defs/plaza.json, from gen_plaza.mjs) unstyled and in the
// clean_frontier and corporate_orbital presets, at noon and pink_dusk, five views each (eye level, close, aerial,
// 50 m, the dais). Every call goes through the agent-art CLI; replies go to replies_plaza.txt, sheets to sheets/.
//
//   node docs/plans/evidence/E3/run_plaza.mjs <fresh AGENT_ART_HOME> [variant,...]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const E3 = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(E3, '../../../..');
const [home, only] = process.argv.slice(2);
if (!home) { console.error('usage: node run_plaza.mjs <fresh AGENT_ART_HOME> [unstyled,clean_frontier,corporate_orbital]'); process.exit(2); }
if (fs.existsSync(home) && fs.readdirSync(home).length) { console.error(`${home} is not empty: pass a fresh directory`); process.exit(2); }
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(path.join(E3, 'sheets'), { recursive: true });
const LOG = path.join(E3, 'replies_plaza.txt');
const rev = execFileSync('git', ['--no-pager', 'rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
fs.writeFileSync(LOG, `# E3 plaza evidence ${rev} (working tree of the fix round)\n`);
const log = (s) => fs.appendFileSync(LOG, `${s}\n`);
let n = 0;
function cli(tool, args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  let out;
  try { out = execFileSync('node', ['bin/agent-art.js', 'tool', tool, `@${f}`, ...(png ? ['--out', path.join(E3, 'sheets', png)] : [])], { cwd: REPO, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; }
  const text = out.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
  log(`$ ${tool} ${JSON.stringify(args).slice(0, 160)}${png ? ` --out ${png}` : ''}`);
  log(text.length > 5000 ? `${text.slice(0, 5000)} ..(${text.length} chars)` : text);
  try { return JSON.parse(text); } catch { return { raw: text }; }
}
const def = JSON.parse(fs.readFileSync(path.join(E3, 'defs', 'plaza.json'), 'utf8'));
const views = JSON.parse(fs.readFileSync(path.join(E3, 'defs', 'views_plaza.json'), 'utf8'));
const variants = (only ? only.split(',') : ['unstyled', 'clean_frontier', 'corporate_orbital']);
const summary = [];
for (const v of variants) {
  const name = `plaza_${v}`;
  if (v !== 'unstyled') cli('art_project', { action: 'create', name: `p_${v}`, style: v });
  const c = cli('art_model', { ...def, name, ...(v !== 'unstyled' ? { project: `p_${v}` } : {}) });
  for (const env of ['noon', 'pink_dusk']) cli('art_model', { action: 'preview', name, views, renderer: 'three', figure: true, env, size: 640 }, `plaza_${v}_${env}.png`);
  const k = cli('art_asset', { action: 'critique', name });
  const bad = (k.issues || []).filter((i) => i.severity !== 'info').map((i) => `${i.id}:${(i.message || '').slice(0, 90)}`);
  summary.push(`${v}: ${c.triangles} triangles, materials ${(c.materials || []).length}, critique ${k.score} ${k.verdict}${bad.length ? ` (${bad.join(' | ')})` : ''}`);
}
log('\n# summary');
for (const s of summary) log(s);
console.log(summary.join('\n'));
