// K2 help audit: run with AGENT_ART_HOME set to a scratch folder.
//   node docs/plans/evidence/K2/audit.mjs > audit.json
// Checks for every art_model action and part type: (1) reachable from art_help 3d in <= 2 calls,
// (2) every option the code reads (src/model/style.js tables) named in its help, (3) a wrong or missing
// argument gives an error that names the fix, (4) the success reply of the drawing path states the next step.
import fs from 'node:fs';
import path from 'node:path';
import { Engine } from '../../../../src/engine.js';
import { helpText, topicParts } from '../../../../src/docs.js';
import { LENGTHS, NOT_LENGTH, ACTION_ARGS } from '../../../../src/model/style.js';
import { BUILDERS } from '../../../../src/model3d.js';
import { TOOLS } from '../../../../src/mcp.js';

const home = process.env.AGENT_ART_HOME;
if (!home || /\.agent-art/.test(home)) throw new Error('set AGENT_ART_HOME to a scratch folder');
fs.mkdirSync(home, { recursive: true });
const e = new Engine({ home: fs.mkdtempSync(path.join(home, 'audit-')) });

const word = (s) => new RegExp(`(^|[^a-z0-9_])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`, 'i');
const landing = helpText({ topic: '3d' });
const { sections } = topicParts('3d');
const full = helpText({ topic: '3d', full: true });
const extra = ['places', 'materials', 'damage', 'hud'].map((t) => { try { return helpText({ topic: t, full: true }); } catch { return ''; } }).join('\n');
const lines = (full + '\n' + extra).split('\n');

function reach(name) {
  const re = word(name);
  if (re.test(landing)) return 'landing';
  const hit = sections.filter((s) => re.test(s.text));
  if (!hit.length) return extra.split('\n').some((l) => re.test(l)) ? 'other topic' : 'none';
  const indexed = hit.filter((s) => re.test(s.about));
  return indexed.length ? `2 (${indexed.map((s) => s.id).join(',')})` : `2 unindexed (${hit.map((s) => s.id).join(',')})`;
}
function corpusFor(name) {
  const re = word(name);
  return lines.filter((l) => re.test(l)).join('\n');
}
function missingOpts(name, keys) {
  const c = corpusFor(name);
  return keys.filter((k) => !word(k.split('.').pop()).test(c)); // panel_lines.rings is written panel_lines:{rings}
}

const out = { parts: {}, actions: {}, pipeline: {} };
const model = TOOLS.find((t) => t.name === 'art_model');
const actions = model.inputSchema.properties.action.enum;

for (const type of Object.keys(BUILDERS)) {
  const keys = [...Object.keys(LENGTHS[type] || {}), ...(NOT_LENGTH[type] || [])];
  const r = { reach: reach(type), keys: keys.length, missing: missingOpts(type, keys) };
  for (const [tag, part] of [['bad', { type, zzq_bogus: 1 }], ['bare', { type }]]) {
    try {
      const res = await e.run('model_create', { name: `k2_${type}_${tag}`, style: 'smooth', parts: [part], unwrap: false });
      const notes = [...(res.notes || []), ...(res.style_notes || [])];
      r[tag] = `ok${notes.length ? ' notes: ' + JSON.stringify(notes).slice(0, 200) : ''}`;
    } catch (err) { r[tag] = `ERR ${String(err.message).slice(0, 220)}`; }
  }
  out.parts[type] = r;
}

for (const a of actions) {
  const op = `model_${a}`;
  const t = ACTION_ARGS[op] || {};
  const keys = [...Object.keys(t.lengths || {}), ...(t.units || []), ...(t.not || []), ...(t.self || []), ...(t.stored || [])];
  const r = { reach: reach(a), keys: keys.length, missing: missingOpts(a, keys) };
  for (const [tag, args] of [['call_empty', {}], ['call_no_model', { name: 'k2_no_such_model' }]]) {
    try { const res = await e.run(op, args); r[tag] = `ok ${JSON.stringify(res).slice(0, 160)}`; } catch (err) { r[tag] = `ERR ${String(err.message).slice(0, 220)}`; }
  }
  out.actions[a] = r;
}

// the drawing path on a neutral box-and-cylinder shape (metres)
const bp = {
  units: 'm',
  views: {
    side: { paths: [{ id: 'body', pts: [[-0.2, 0], [0.2, 0], [0.2, 0.1], [-0.2, 0.1]], depth: [-0.03, 0.03] }, { id: 'slot', op: 'line', pts: [[-0.1, 0.05], [0.1, 0.05], [0.1, 0.055], [-0.1, 0.055]] }] },
    top: { paths: [{ id: 'body', pts: [[-0.2, -0.03], [0.2, -0.03], [0.2, 0.03], [-0.2, 0.03]], depth: [0, 0.1] }] },
  },
};
const steps = [
  ['blueprint', { name: 'k2_bp', blueprint: bp, sheet: false }],
  ['blueprint', { name: 'k2_bp', review: true }],
  ['blueprint', { name: 'k2_bp', expand: { seed: 1 } }],
  ['build_layers', { name: 'k2_bp' }],
  ['linework', { name: 'k2_bp' }],
  ['compare', { name: 'k2_bp', size: 64 }],
  ['create', { name: 'k2_hull', style: 'smooth', parts: [{ type: 'build_hull', blueprint: bp, path: 'body' }] }],
  ['compare', { name: 'k2_hull', blueprint: bp, size: 64 }],
  ['budget', { name: 'k2_bp' }],
  ['export', { name: 'k2_bp' }],
];
let i = 0;
for (const [a, args] of steps) {
  const key = `${i++} ${a}`;
  try {
    const res = await e.run(`model_${a}`, args);
    const o = typeof res === 'object' ? res : {};
    const txt = JSON.stringify(o, (k, v) => (typeof v === 'string' && v.length > 300 ? `<${v.length} chars>` : v));
    out.pipeline[key] = { bytes: txt.length, keys: Object.keys(o), next: o.next ?? o.next_step ?? (/(next|then)[: ]/i.test(txt) ? 'in text' : null), ...(o.problems ? { problems: JSON.stringify(o.problems).slice(0, 300) } : {}) };
  } catch (err) { out.pipeline[key] = { error: String(err.message).slice(0, 300) }; }
}
console.log(JSON.stringify(out, null, 1));
