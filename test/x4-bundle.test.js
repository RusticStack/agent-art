// X4 item 9: the preview bundle is minified with its whitespace (vite's es-lib default keeps every newline and indent).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('vite.preview.config.js asks for whitespace minification on the es lib output', () => {
  const src = fs.readFileSync(path.join(ROOT, 'vite.preview.config.js'), 'utf8');
  assert.match(src, /chunkFileNames: '\[name\]-\[hash\]\.js', minify: true/, 'rolldownOptions.output.minify:true (vite turns codegen off for an es lib otherwise)');
  assert.match(src, /legal:\s*true/, 'the three.js licence comments stay');
});

test('the built preview bundle (when present) has no indented lines and keeps its licence notices', (t) => {
  const dir = path.join(ROOT, 'dist', 'preview');
  if (!fs.existsSync(path.join(dir, 'page.js'))) { t.skip('dist/preview not built (npm run build:ui)'); return; }
  let bytes = 0, licences = 0;
  const lines = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    bytes += Buffer.byteLength(s);
    lines[f.replace(/-[\w-]{8}\.js$/, '')] = s.split('\n').length;
    licences += (s.match(/@license/g) ?? []).length;
  }
  // chunks without shader text (shaders keep their newlines inside template literals) are a few lines long
  for (const k of ['three.core', 'stage', 'state']) assert.ok(lines[k] < 30, `${k}: ${lines[k]} lines: the bundle is not whitespace-minified`);
  assert.ok(licences >= 1, 'three.js @license notice kept');
  assert.ok(bytes < 0.9 * 972.8 * 1024, `preview bundle ${(bytes / 1024).toFixed(1)} kB`);
});
