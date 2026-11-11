// G1 evidence: the reduced acceptance experiment through the CLI bridge (agent-art tool), as three weak
// agents would do it: two assets in one project written from the brief text only, one outside any
// project. Then the same two designs under a second preset. Usage: node docs/plans/evidence/G1/run.mjs <home>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const home = process.argv[2];
if (!home) throw new Error('usage: node run.mjs <AGENT_ART_HOME (a fresh directory)>');
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(home, { recursive: true });
const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_PORT: '1' };
const tool = (name, args, out) => {
  const a = [path.join(root, 'bin', 'agent-art.js'), 'tool', name, JSON.stringify(args), ...(out ? ['--out', out] : [])];
  const s = execFileSync(process.execPath, a, { env, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 300000 });
  const j = s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1);
  try { return JSON.parse(j); } catch { return s; }
};
const def = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const log = {};
log.project = tool('art_project', { action: 'create', name: 'outpost', style: 'clean_frontier' }).project?.style?.preset;
log.brief = tool('art_project', { action: 'brief', name: 'outpost' }).brief;
fs.writeFileSync(path.join(here, 'brief-clean_frontier.txt'), log.brief + '\n');
for (const f of ['crate.json', 'terminal.json', 'drone.json']) { const r = tool('art_model', def(f)); log[f] = { triangles: r.triangles, project_style: r.project_style ?? '(no project)' }; }
const crit = (n) => { const r = tool('art_asset', { action: 'critique', name: n }); return { score: r.score, verdict: r.verdict, style: r.metrics?.style ? { roles: r.metrics.style.roles, off_share: r.metrics.style.off_share, details: r.metrics.style.details, per_m2: r.metrics.style.per_m2 } : null, style_findings: (r.issues || []).filter((x) => x.id === 'style').map((x) => `${x.severity} ${x.measure.kind}: ${x.message} -> ${x.fix_kind}`) }; };
log.critique = { supply_crate: crit('supply_crate'), info_terminal: crit('info_terminal'), scout_drone: crit('scout_drone') };
const review = (name, out) => { const r = tool('art_project', { action: 'review', name, models: ['scout_drone'] }, out); delete r.image; return r; };
log.review_clean_frontier = review('outpost', path.join(here, 'sheet-clean_frontier.png'));
// the same two designs under a second preset (only project changes)
tool('art_project', { action: 'create', name: 'orbital', style: 'corporate_orbital' });
for (const f of ['crate.json', 'terminal.json']) { const d = def(f); tool('art_model', { ...d, name: `${d.name}_orbital`, project: 'orbital' }); }
log.review_corporate_orbital = review('orbital', path.join(here, 'sheet-corporate_orbital.png'));
// BEFORE (no shared style): the same two designs as two agents would colour them on their own, judged
// against clean_frontier only to draw one sheet (models:[..] compares models outside the project)
const own = { supply_crate: { '@base': '#5d6b3c', '@secondary': '#2e3326', '@accent': '#e0c020', '@dark': '#1b1d17' }, info_terminal: { '@base': '#8fa3b8', '@secondary': '#2a3442', '@accent': '#40ff70', '@emissive': '#30c0ff' } };
const recolour = (v, map) => (typeof v === 'string' && map[v] ? map[v] : v);
for (const f of ['crate.json', 'terminal.json']) {
  const d = def(f), map = own[d.name];
  const { project: _p, ...rest } = d; // eslint-disable-line no-unused-vars
  tool('art_model', { ...rest, name: `${d.name}_own`, parts: d.parts.map((p) => ({ ...p, texture: recolour(p.texture, map) })) });
}
tool('art_project', { action: 'create', name: 'judge', style: 'clean_frontier' });
log.review_before = tool('art_project', { action: 'review', name: 'judge', models: ['supply_crate_own', 'info_terminal_own', 'scout_drone'] }, path.join(here, 'sheet-before-no-style.png'));
for (const k of ['review_clean_frontier', 'review_corporate_orbital', 'review_before']) if (log[k] && typeof log[k] === 'object') delete log[k].image;
fs.writeFileSync(path.join(here, 'results.json'), JSON.stringify(log, null, 1) + '\n');
console.log(JSON.stringify(log, null, 1));
