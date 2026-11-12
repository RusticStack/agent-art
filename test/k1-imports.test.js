// K1 G (limit X5): every src module loads on its own in a fresh process (no import cycle reads a binding before
// it is set). Entry points that start a server or read stdin when loaded are imported too, but with stdin closed
// and a short life: the child exits as soon as the import settles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function list(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...list(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
// the child imports the module and reports; process.exit stops servers or stdin readers the module may start
const CHILD = 'import(process.argv[1]).then(() => { process.stdout.write("ok"); process.exit(0); }, (e) => { process.stdout.write("FAIL " + String(e && e.message).slice(0, 300)); process.exit(0); });';
function loadAlone(file) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', CHILD, pathToFileURL(file).href], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => { c.kill(); resolve('timeout (60 s)'); }, 60000);
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => { clearTimeout(timer); resolve(out || 'no output'); });
  });
}

test('K1 G: every src module loads on its own (no circular import reads a binding too early)', { timeout: 600000 }, async () => {
  const files = list(path.join(root, 'src')).sort();
  assert.ok(files.length > 100);
  const bad = [];
  let next = 0;
  const worker = async () => { while (next < files.length) { const f = files[next++]; const r = await loadAlone(f); if (r !== 'ok') bad.push(`${path.relative(root, f)}: ${r}`); } };
  await Promise.all(Array.from({ length: 6 }, worker));
  assert.deepEqual(bad, [], `modules that fail alone:\n${bad.join('\n')}`);
});
