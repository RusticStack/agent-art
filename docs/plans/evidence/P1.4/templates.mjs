// Build the ship templates through the CLI in <repo>, export them and print sha256 of each glb and preview.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const [repo, out] = process.argv.slice(2);
const home = path.join(out, 'home');
fs.rmSync(home, { recursive: true, force: true });
fs.mkdirSync(home, { recursive: true });
const call = (args, png) => {
  const f = path.join(out, 'call.json');
  fs.writeFileSync(f, JSON.stringify(args));
  return execFileSync(process.execPath, [path.join(repo, 'bin/agent-art.js'), 'tool', 'art_model', `@${f}`, ...(png ? ['--out', png] : [])], { env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 300000, stdio: ['ignore', 'pipe', 'ignore'] });
};
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);
for (const [name, extra] of [['fighter', { seed: 7, length: 288 }], ['dropship', { seed: 3 }], ['hauler', { seed: 2 }], ['gunship', {}]]) {
  call({ action: 'create', name, template: name, ...extra });
  call({ action: 'export', name });
  const png = path.join(out, `template_${name}.png`);
  call({ action: 'preview', name, views: ['iso', 'side', 'top'], size: 512, renderer: 'software' }, png);
  console.log(name, 'glb', sha(path.join(home, 'exports', `${name}.glb`)), 'preview', sha(png));
}
