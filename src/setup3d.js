// `agent-art setup 3d`: installs the 3D profile's dependency set (src/setup3d.json, the single list) into
// <AGENT_ART_HOME>/setup3d, so the released 2D install does not grow. load3d() is how the 3D backends
// reach a library: the normal import first, then the set-up folder, else a clear error.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import MANIFEST_JSON from './setup3d.json' with { type: 'json' };

export const MANIFEST = MANIFEST_JSON;

/** The set-up folder under the product's home. */
export function setupDir(home) {
  return path.join(home, 'setup3d');
}

/** The npm command that installs the libraries step. */
export function installCommand(home) {
  const dir = setupDir(home);
  return { cmd: 'npm', args: ['install', '--prefix', dir, '--no-audit', '--no-fund', '--save-exact', ...MANIFEST.libraries.map((l) => `${l.name}@${l.version}`)] };
}

function dirSize(dir) {
  let n = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += dirSize(p);
    else if (e.isFile()) n += fs.statSync(p).size;
  }
  return n;
}

const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

function run(cmd, args, log) {
  return new Promise((resolve, reject) => {
    // npm is a .cmd file on Windows: it needs a shell there; every argument is quoted
    const line = [cmd, ...args].map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
    const p = spawn(line, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => log(String(d)));
    p.stderr.on('data', (d) => log(String(d)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0]} failed (exit ${code}); see the lines above`))));
  });
}

/**
 * The set-up steps, in order. Each has an id, check(home) -> rows, install(home, log). Later packages add
 * steps here (the browser, model files); this package implements the libraries step only.
 */
export const STEPS = [
  {
    id: 'libraries',
    check(home) {
      const nm = path.join(setupDir(home), 'node_modules');
      return MANIFEST.libraries.map((l) => {
        const dir = path.join(nm, ...l.name.split('/'));
        let version = null;
        try { version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version; } catch { /* missing */ }
        return { name: l.name, want: l.version, version, present: version === l.version, bytes: version ? dirSize(dir) : 0 };
      });
    },
    async install(home, log) {
      fs.mkdirSync(setupDir(home), { recursive: true });
      const c = installCommand(home);
      await run(c.cmd, c.args, log);
    },
  },
];

/** What is installed, without installing anything. */
export function checkSetup(home) {
  const libraries = STEPS.find((s) => s.id === 'libraries').check(home);
  const dir = setupDir(home);
  return { dir, libraries, bytes: fs.existsSync(dir) ? dirSize(dir) : 0 };
}

export function formatCheck(r) {
  const have = r.libraries.filter((l) => l.present).length;
  const lines = [`3D set-up: ${have} of ${r.libraries.length} libraries present in ${r.dir} (${mb(r.bytes)} on disk)`];
  for (const l of r.libraries) {
    const state = l.present ? 'present' : l.version ? 'wrong' : 'missing';
    lines.push(`${state.padEnd(8)} ${l.name.padEnd(28)} ${l.want.padEnd(9)}${l.version && !l.present ? ` (found ${l.version})` : ''}${l.present ? ` ${mb(l.bytes)}` : ''}`);
  }
  if (have < r.libraries.length) lines.push('Next: run `agent-art setup 3d` to install the missing libraries.');
  return lines.join('\n');
}

/** Run every step. log receives progress text. */
export async function runSetup(home, log = (s) => process.stderr.write(s)) {
  for (const s of STEPS) {
    log(`setup 3d: step ${s.id}\n`);
    await s.install(home, log);
  }
  return checkSetup(home);
}

function entryOf(dir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  let e = pkg.exports;
  if (e && typeof e === 'object' && !Array.isArray(e) && Object.keys(e).some((k) => k.startsWith('.'))) e = e['.'];
  for (let i = 0; i < 4 && e && typeof e === 'object' && !Array.isArray(e); i++) e = e.node ?? e.import ?? e.default ?? e.require;
  return path.join(dir, typeof e === 'string' ? e : pkg.module || pkg.main || 'index.js');
}

/**
 * Load a 3D library: the normal import first (development checkout, or installed beside the product),
 * then <home>/setup3d. When both fail, the error names the library and the command that installs it.
 */
export async function load3d(name, { home } = {}) {
  try {
    return await import(name);
  } catch (e) {
    if (e?.code !== 'ERR_MODULE_NOT_FOUND' && e?.code !== 'MODULE_NOT_FOUND') throw e;
  }
  if (home) {
    const dir = path.join(setupDir(home), 'node_modules', ...name.split('/'));
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      let file;
      try { file = createRequire(path.join(setupDir(home), 'package.json')).resolve(name); } catch { file = entryOf(dir); }
      return import(pathToFileURL(file).href);
    }
  }
  throw new Error(`3D library ${name} is not installed. Run \`agent-art setup 3d\` (installs the 3D set into ${home ? setupDir(home) : '<AGENT_ART_HOME>/setup3d'}), then retry.`);
}
