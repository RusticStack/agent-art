// F1 evidence driver: ring_plaza and tower_terrace (docs/plans/evidence/E2/defs) unstyled and in two styled projects,
// three.js renderer, env noon, plus the style check.
//   node docs/plans/evidence/F1/render_arch_roles.mjs <repo root> <fresh AGENT_ART_HOME> <out dir> [presets,comma] [places,comma]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [repo, home, out, presetsArg = 'unstyled,clean_frontier,corporate_orbital', placesArg = 'ring_plaza,tower_terrace'] = process.argv.slice(2);
const DEFS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../E2/defs');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(out, { recursive: true });
let n = 0;
function tool(name, args, png = null) {
  n++;
  const f = path.join(home, `call_${n}.json`);
  fs.writeFileSync(f, JSON.stringify(args));
  let o;
  try { o = execFileSync('node', ['bin/agent-art.js', 'tool', name, `@${f}`, ...(png ? ['--out', png] : [])], { cwd: repo, env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { o = `${e.stdout || ''}${e.stderr || ''}`; }
  o = o.split('\n').filter((l) => !l.startsWith('note:') && !l.startsWith('[image')).join('\n').trim();
  try { return JSON.parse(o); } catch { return { raw: o }; }
}
const presets = presetsArg.split(','), places = placesArg.split(',');
for (const preset of presets) {
  if (preset !== 'unstyled') tool('art_project', { action: 'create', name: `p_${preset}`, style: preset });
  for (const place of places) {
    const def = JSON.parse(fs.readFileSync(path.join(DEFS, `${place}.json`), 'utf8'));
    const name = `${place}_${preset}`;
    def.name = name;
    if (preset !== 'unstyled') def.project = `p_${preset}`;
    const c = tool('art_model', def);
    const shots = place === 'ring_plaza' ? ['eye', 'plan', 'aerial'] : ['eye', 'aerial'];
    const p = tool('art_model', { action: 'preview', name, shots, renderer: 'three', env: 'noon', figure: true, size: 512 }, path.join(out, `${name}.png`));
    const views = place === 'ring_plaza'
      ? [{ pos: [-14, 4.9, 6], look: [2, 6.8, -8], fov: 70, label: 'under the canopy' }, { pos: [30, 4, 30], look: [0, 3, 0], fov: 45, label: 'approach' }]
      : [{ pos: [16, 1.7, 9], look: [2, 6, -6], fov: 65, label: 'portico and tower' }, { pos: [-2, 1.7, 3], look: [-9, 2.2, 7.5], fov: 65, label: 'cafe pavilion' }];
    tool('art_model', { action: 'preview', name, views, renderer: 'three', env: 'noon', figure: true, size: 512 }, path.join(out, `${name}_close.png`));
    const crit = tool('art_asset', { action: 'critique', name });
    const bad = (crit.issues || []).filter((i) => i.severity !== 'info').map((i) => `${i.id} ${i.part ?? ''}`);
    console.log(`${name}: ${c.triangles ?? c.raw?.slice(0, 200)} tris; critique ${crit.score} ${crit.verdict} ${bad.join(', ')}${c.error ? ` ERROR ${c.error}` : ''}`);
  }
}
