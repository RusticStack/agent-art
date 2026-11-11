// G1 review evidence: the reviewer's three weak agents in one project (kiosk follows the brief, cargo
// drone ignores it, medical cabinet half-follows it), the set review before, every agent following the
// printed fixes literally (the first non-info issue's command, as the reviewer's loop did), the set
// review after. Writes agents-before.png, agents-after.png and agents.json next to this file.
// Usage: node docs/plans/evidence/G1/agents.mjs <AGENT_ART_HOME (a fresh directory)>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const home = process.argv[2];
if (!home) throw new Error('usage: node agents.mjs <AGENT_ART_HOME (a fresh directory)>');
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(home, { recursive: true });
const { Engine } = await import(pathToFileURL(path.join(root, 'src/engine.js')));
const e = new Engine({ home });
const run = async (op, a) => { try { return await e.run(op, a); } catch (err) { return { ERROR: String(err.message) }; } };
const log = {};
await run('project_create', { name: 'outpost', style: 'clean_frontier' });
const S = { style: 'smooth', class: 'prop', project: 'outpost', origin: 'bottom' };
const agents = {
  vending_kiosk: [
    { type: 'box', name: 'body', w: 0.9, h: 1.9, d: 0.7, at: [0, 0.95, 0], texture: '@base' },
    { type: 'box', name: 'front_frame', w: 0.8, h: 1.5, d: 0.04, at: [0, 1.05, 0.36], texture: '@secondary' },
    { type: 'box', name: 'window', w: 0.5, h: 0.9, d: 0.02, at: [-0.08, 1.2, 0.385], texture: '@glass', glass: true },
    { type: 'box', name: 'screen', w: 0.16, h: 0.12, d: 0.02, at: [0.28, 1.45, 0.385], texture: '@emissive' },
    { type: 'box', name: 'keypad', w: 0.12, h: 0.18, d: 0.02, at: [0.28, 1.18, 0.385], texture: '@dark' },
    { type: 'box', name: 'pay_button', w: 0.1, h: 0.05, d: 0.03, at: [0.28, 1.0, 0.39], texture: '@accent' },
    { type: 'box', name: 'tray', w: 0.6, h: 0.18, d: 0.06, at: [0, 0.45, 0.37], texture: '@dark' },
    { type: 'box', name: 'plinth', w: 0.94, h: 0.08, d: 0.74, at: [0, 0.04, 0], texture: '@secondary' },
    { type: 'box', name: 'stripe', w: 0.9, h: 0.06, d: 0.02, at: [0, 1.75, 0.36], texture: '@accent' },
  ],
  cargo_drone: [
    { type: 'box', name: 'hull', w: 1.2, h: 0.35, d: 0.8, at: [0, 0.6, 0], texture: '#556b2f', bevel: 0 },
    { type: 'box', name: 'cargo_pod', w: 0.8, h: 0.3, d: 0.6, at: [0, 0.3, 0], texture: '#8b4513', bevel: 0 },
    { type: 'cylinder', name: 'rotor', r: 0.25, h: 0.05, segments: 24, at: [0.7, 0.8, 0.5], texture: '#222222', array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } },
    { type: 'box', name: 'arm', w: 0.9, h: 0.06, d: 0.08, at: [0.35, 0.72, 0.25], rotate: [0, 35, 0], texture: '#ffcc00', bevel: 0, array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } },
    { type: 'box', name: 'nav_light', w: 0.06, h: 0.06, d: 0.06, at: [0, 0.8, 0.42], texture: '#ff0000' },
    { type: 'greeble', name: 'top_detail', w: 1.0, d: 0.7, at: [0, 0.78, 0], density: 0.7, size: [0.03, 0.1], height: [0.01, 0.05], seed: 3, color: '#444444' },
  ],
  med_cabinet: [
    { type: 'box', name: 'cabinet', w: 0.6, h: 0.8, d: 0.25, at: [0, 0.4, 0], texture: '@base' },
    { type: 'box', name: 'door', w: 0.56, h: 0.74, d: 0.02, at: [0, 0.4, 0.135], texture: '#ffffff' },
    { type: 'box', name: 'cross_v', w: 0.06, h: 0.2, d: 0.01, at: [0, 0.5, 0.15], texture: '#cc2222' },
    { type: 'box', name: 'cross_h', w: 0.2, h: 0.06, d: 0.01, at: [0, 0.5, 0.15], texture: '#cc2222' },
    { type: 'box', name: 'handle', w: 0.03, h: 0.15, d: 0.03, at: [0.22, 0.4, 0.16], texture: '@secondary' },
    { type: 'box', name: 'status_led', w: 0.03, h: 0.03, d: 0.01, at: [-0.22, 0.72, 0.15], texture: '@emissive' },
  ],
};
for (const [name, parts] of Object.entries(agents)) log[`create ${name}`] = (await run('model_create', { name, ...S, parts })).project_style;
const review = async (tag) => { const v = await run('project_review', { name: 'outpost' }); if (v.image) fs.writeFileSync(path.join(here, `agents-${tag}.png`), v.image); delete v.image; return v; };
const summ = (c) => ({ score: c.score, verdict: c.verdict, style: (c.issues || []).filter((x) => x.id === 'style').map((x) => `${x.severity} ${x.measure.kind}: ${x.message}`), off_share: c.metrics?.style?.off_share });
for (const n of Object.keys(agents)) log[`first ${n}`] = summ(await run('asset_critique', { name: n }));
log.review_before = await review('before');
for (const n of Object.keys(agents)) {
  const steps = [];
  let c = await run('asset_critique', { name: n });
  for (let i = 0; i < 6; i++) {
    const top = (c.issues || []).find((x) => x.severity !== 'info');
    if (!top || top.fix_kind !== 'command') { steps.push(`stop: ${top ? `${top.id} ${top.fix_kind}` : 'clean'}`); break; }
    const { action, ...args } = top.apply.args;
    const a = await run(`model_${action}`, args);
    steps.push(`${top.id}${top.measure?.kind ? `/${top.measure.kind}` : ''}: ${top.fix.slice(0, 160)}${a.ERROR ? ` ERROR ${a.ERROR}` : ''}`);
    c = await run('asset_critique', { name: n });
    steps.push(`-> score ${c.score} ${c.verdict}; style findings: ${(c.issues || []).filter((x) => x.id === 'style' && x.severity !== 'info').length}`);
  }
  log[`fixes ${n}`] = steps;
  log[`last ${n}`] = summ(c);
}
log.review_after = await review('after');
fs.writeFileSync(path.join(here, 'agents.json'), JSON.stringify(log, null, 1) + '\n');
console.log(JSON.stringify({ before: log.review_before.models, after: log.review_after.models, outliers_before: log.review_before.set?.outliers, outliers_after: log.review_after.set?.outliers }, null, 1));
