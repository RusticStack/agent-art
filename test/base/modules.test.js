// Smoke test: every module under src/ loads. Catches a broken re-export after a move into base.
// Entry points that start a server or read argv on import are skipped. Some modules keep a
// handle open after import, so the imports run in a child process that exits on its own.
// Rule: folders named `page` hold browser scripts that cannot load in Node; they are skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

const CHILD = `
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const SRC = process.argv[1], SKIP = new Set(['cli.js', 'mcp.js', 'server.js']);
const list = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => { const p = path.join(d, e.name); return e.isDirectory() ? (e.name === 'page' ? [] : list(p)) : /\\.m?js$/.test(e.name) ? [p] : []; });
const files = list(SRC).filter((f) => !SKIP.has(path.relative(SRC, f).replace(/\\\\/g, '/')));
const failed = [];
for (const f of files) { try { await import(pathToFileURL(f).href); } catch (e) { failed.push(path.relative(SRC, f) + ': ' + e.message); } }
process.stdout.write('\\n@@' + JSON.stringify({ count: files.length, failed }) + '\\n');
process.exit(0);
`;

test('every module under src/ loads', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD, SRC], { encoding: 'utf8', timeout: 110000 });
  const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@'));
  assert.ok(line, `no result from the import child: ${r.error?.message || ''} ${(r.stderr || '').slice(0, 500)}`);
  const { count, failed } = JSON.parse(line.slice(2));
  assert.deepEqual(failed, []);
  assert.ok(count > 100, `${count} modules`);
});
