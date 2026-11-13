// Import boundary between the zones (architecture section 9):
//   src/base/                 imports only Node built-ins and src/base/
//   src/core3d/, src/tools3d/ import only src/base/, src/core3d/, src/tools3d/ (and packages)
//   everything else           never imports src/core3d/ or src/tools3d/, except the tool registration
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Files outside the 3D zones that may import 3D code: the tool registration only. */
export const ALLOW_3D_IMPORTERS = ['src/mcp.js', 'src/profiles.js'];

const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const isBuiltin = (s) => s.startsWith('node:') || BUILTINS.has(s) || BUILTINS.has(s.split('/')[0]);

/** Every .js / .ts / .mjs file under dir, as paths relative to root with forward slashes. */
function listSources(root, dir = 'src') {
  const out = [];
  const walk = (rel) => {
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(r); } else if (/\.(m?js|ts|mts)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(r);
    }
  };
  walk(dir);
  return out.sort();
}

/** Import specifiers in source text: static import / export-from / side-effect imports, dynamic import(), require(). */
export function importsOf(text) {
  // drop comments so commented-out imports do not count (strings are kept)
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const specs = [];
  const res = [
    /\bimport\s+(?:type\s+)?[\w*${}\s,]*?\s*from\s*['"]([^'"]+)['"]/g,
    /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*[,)]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of res) for (const m of code.matchAll(re)) specs.push(m[1]);
  // a dynamic import whose target is computed cannot be checked: report it as such
  for (const m of code.matchAll(/\bimport\s*\(\s*(?!['"`][^'"`$]*['"`]\s*[,)])([^)]*)\)/g)) specs.push(`<computed:${m[1].trim()}>`);
  return [...new Set(specs)];
}

const zoneOf = (rel) => (rel.startsWith('src/base/') ? 'base' : rel.startsWith('src/core3d/') || rel.startsWith('src/tools3d/') ? '3d' : rel.startsWith('src/') ? '2d' : 'outside');

/** Check every file under root/src; returns { violations, report }. */
export function checkBoundaries(root, allow = ALLOW_3D_IMPORTERS) {
  const files = listSources(root);
  const violations = [];
  const report = { files: { base: 0, '2d': 0, '3d': 0 }, intoBase: { '2d': 0, '3d': 0 }, into3d: 0 };
  for (const file of files) {
    const from = zoneOf(file);
    report.files[from]++;
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const spec of importsOf(text)) {
      if (spec.startsWith('<computed:')) {
        if (from !== '2d') violations.push(`${file}: dynamic import with a computed target ${spec} (zone files must name their imports)`);
        continue;
      }
      const relative = spec.startsWith('.') || spec.startsWith('/');
      if (!relative) {
        if (from === 'base' && !isBuiltin(spec)) violations.push(`${file}: imports package "${spec}" (base imports only Node built-ins and base)`);
        continue;
      }
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      const to = zoneOf(target);
      if (from === 'base' && to !== 'base') violations.push(`${file}: imports ${target} (base imports only base)`);
      if (from === '3d' && to !== 'base' && to !== '3d') violations.push(`${file}: imports ${target} (3D imports only base and 3D)`);
      if (from === '2d' && to === '3d') {
        if (!allow.includes(file)) violations.push(`${file}: imports 3D code ${target} (only ${allow.join(', ')} may)`);
        else report.into3d++;
      }
      if (to === 'base' && from !== 'base') report.intoBase[from]++;
    }
  }
  return { violations, report };
}

test('the repository keeps the zone import rules', () => {
  const { violations, report } = checkBoundaries(ROOT);
  console.log(`boundary report: ${JSON.stringify(report)}`);
  assert.deepEqual(violations, []);
});

// ---- each rule proven on a fixture tree built here ----

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-boundary-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
function check(files, allow) {
  const root = tree(files);
  try { return checkBoundaries(root, allow).violations; } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('fixture: a clean tree passes, with and without the 3D folders', () => {
  assert.deepEqual(check({
    'src/base/a.js': "import fs from 'node:fs';\nimport path from 'path';\nimport { b } from './b.js';",
    'src/base/b.js': 'export const b = 1;',
    'src/tool2d.js': "import { b } from './base/b.js';\nconst m = await import('./other2d.js');",
    'src/other2d.js': "import { x } from 'some-package';",
  }), []);
  assert.deepEqual(check({
    'src/base/b.js': 'export const b = 1;',
    'src/core3d/k.ts': "import type { T } from './t.ts';\nimport { b } from '../base/b.js';\nimport * as M from 'manifold-3d';",
    'src/core3d/t.ts': 'export type T = number;',
    'src/tools3d/tool.ts': "import { k } from '../core3d/k.ts';\nexport { b } from '../base/b.js';\nconst d = await import('../core3d/t.ts');",
    'src/mcp.js': "import { tool } from './tools3d/tool.ts';",
  }), []);
});

test('fixture: base may not import outside base', () => {
  const v = check({
    'src/base/a.js': "import { parseColor } from '../color.js';",
    'src/base/b.js': "import sharp from 'sharp';",
    'src/base/c.js': "export * from '../core3d/x.ts';",
    'src/base/d.js': "const m = await import('../doc.js');",
  });
  assert.equal(v.length, 4, v.join('\n'));
  assert.match(v.join('\n'), /base\/a\.js: imports src\/color\.js/);
  assert.match(v.join('\n'), /base\/b\.js: imports package "sharp"/);
});

test('fixture: 3D may not import 2D code', () => {
  const v = check({
    'src/core3d/a.ts': "import { Doc } from '../doc.js';",
    'src/tools3d/b.ts': "export { x } from '../fx/raster.js';",
    'src/tools3d/c.ts': "const m = await import('../model3d.js');",
    'src/core3d/d.ts': "const m = await import(name);",
  });
  assert.equal(v.length, 4, v.join('\n'));
});

test('fixture: 2D may not import 3D, except the tool registration', () => {
  const v = check({
    'src/doc.js': "import { k } from './core3d/k.ts';",
    'src/fx/ops.js': "const m = await import('../tools3d/t.ts');",
    'src/base/x.js': "import { k } from '../core3d/k.ts';",
    'src/mcp.js': "import { t } from './tools3d/t.ts';",
  });
  assert.equal(v.length, 3, v.join('\n'));
  assert.ok(!v.some((s) => s.startsWith('src/mcp.js')));
  assert.equal(check({ 'src/mcp.js': "import { t } from './tools3d/t.ts';" }, []).length, 1);
});

test('fixture: comments do not count as imports', () => {
  assert.deepEqual(check({ 'src/base/a.js': "// import x from '../doc.js';\n/* import y from '../color.js'; */\nexport const a = 1;" }), []);
});
