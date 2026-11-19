// `agent-art setup 3d`: installs the 3D profile's dependency set (src/setup3d.json, the single list) into
// <AGENT_ART_HOME>/setup3d, so the released 2D install does not grow. load3d() is how the 3D backends
// reach a library: the normal import first, then the set-up folder, else a clear error.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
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

function run(cmd, args, log, env) {
  return new Promise((resolve, reject) => {
    // npm is a .cmd file on Windows: it needs a shell there; every argument is quoted
    const line = [cmd, ...args].map((a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
    const p = spawn(line, { shell: true, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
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
  {
    id: 'browser',
    // the headless browser the look renderer drives, after the libraries (it uses their playwright)
    check(home) {
      return [browserRow(home)];
    },
    async install(home, log) {
      const c = browserCommand(home);
      await run(c.cmd, c.args, log, { ...process.env, ...c.env });
    },
  },
  {
    id: 'models',
    // only the named sets (`agent-art setup 3d picture`); never by default
    check(home) {
      return modelRows(home);
    },
    async install(home, log, sets = []) {
      for (const m of MANIFEST.models.sets.filter((s) => sets.includes(s.set))) await fetchModel(home, m, log);
    },
  },
];

/** <home>/setup3d/browsers: where the browser step installs the browser (PLAYWRIGHT_BROWSERS_PATH). */
export function browsersDir(home) {
  return path.join(setupDir(home), 'browsers');
}

/** The command that installs the browser: the set-up folder's playwright, the headless shell only. */
export function browserCommand(home) {
  const cli = path.join(setupDir(home), 'node_modules', 'playwright', 'cli.js');
  return { cmd: process.execPath, args: [cli, 'install', ...MANIFEST.browser.install], env: { PLAYWRIGHT_BROWSERS_PATH: browsersDir(home) } };
}

/** The browser row: present when a folder of the browser's kind is in <home>/setup3d/browsers. */
export function browserRow(home) {
  const b = MANIFEST.browser;
  let dir = null;
  try { dir = fs.readdirSync(browsersDir(home)).find((n) => n.startsWith(b.folder)) ?? null; } catch { /* none */ }
  return { name: b.name, licence: b.licence, present: !!dir, bytes: dir ? dirSize(path.join(browsersDir(home), dir)) : 0 };
}

/** The model sets the manifest names ("picture"). */
export const MODEL_SETS = [...new Set(MANIFEST.models.sets.map((s) => s.set))];

/** <home>/setup3d/models: model files laid out as <id>/<path>. */
export function modelsDir(home) {
  return path.join(setupDir(home), 'models');
}

/** One row per model: present when every file is there at its size (hashes are checked on fetch). */
export function modelRows(home) {
  return MANIFEST.models.sets.map((m) => {
    const missing = m.files.filter((f) => {
      try { return fs.statSync(path.join(modelsDir(home), ...m.id.split('/'), ...f.path.split('/'))).size !== f.bytes; } catch { return true; }
    });
    return { set: m.set, name: m.name, id: m.id, licence: m.licence, bytes: m.files.reduce((n, f) => n + f.bytes, 0), present: missing.length === 0, missing: missing.map((f) => f.path) };
  });
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Fetch one model's files into <home>/setup3d/models/<id>/, each checked against its size and sha256.
 * A file already there with the right hash is kept. `fetchImpl` is for tests (default: global fetch).
 */
export async function fetchModel(home, m, log = () => {}, fetchImpl = globalThis.fetch) {
  for (const f of m.files) {
    const out = path.join(modelsDir(home), ...m.id.split('/'), ...f.path.split('/'));
    if (fs.existsSync(out) && fs.statSync(out).size === f.bytes && (await sha256File(out)) === f.sha256) continue;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const url = m.source + f.path;
    log(`setup 3d: fetching ${m.id}/${f.path} (${mb(f.bytes)})\n`);
    const res = await fetchImpl(url);
    if (!res.ok || !res.body) throw new Error(`model file ${m.id}/${f.path}: ${url} answered ${res.status}; retry \`agent-art setup 3d ${m.set}\` later`);
    const part = `${out}.part`;
    const h = createHash('sha256');
    let n = 0;
    const ws = fs.createWriteStream(part);
    try {
      for await (const chunk of res.body) {
        const b = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        h.update(b);
        n += b.length;
        if (!ws.write(b)) await new Promise((r) => ws.once('drain', r));
      }
    } finally {
      await new Promise((r) => ws.end(r));
    }
    const got = h.digest('hex');
    if (n !== f.bytes || got !== f.sha256) {
      fs.rmSync(part, { force: true });
      throw new Error(`model file ${m.id}/${f.path}: got ${n} bytes, sha256 ${got.slice(0, 12)}..., expected ${f.bytes} bytes, ${f.sha256.slice(0, 12)}...; nothing kept. Retry \`agent-art setup 3d ${m.set}\`.`);
    }
    fs.renameSync(part, out);
  }
}

/** What is installed, without installing anything. */
export function checkSetup(home) {
  const libraries = STEPS.find((s) => s.id === 'libraries').check(home);
  const models = STEPS.find((s) => s.id === 'models').check(home);
  const [browser] = STEPS.find((s) => s.id === 'browser').check(home);
  const dir = setupDir(home);
  return { dir, libraries, browser, models, bytes: fs.existsSync(dir) ? dirSize(dir) : 0 };
}

export function formatCheck(r) {
  const have = r.libraries.filter((l) => l.present).length;
  const lines = [`3D set-up: ${have} of ${r.libraries.length} libraries present in ${r.dir} (${mb(r.bytes)} on disk)`];
  for (const l of r.libraries) {
    const state = l.present ? 'present' : l.version ? 'wrong' : 'missing';
    lines.push(`${state.padEnd(8)} ${l.name.padEnd(28)} ${l.want.padEnd(9)}${l.version && !l.present ? ` (found ${l.version})` : ''}${l.present ? ` ${mb(l.bytes)}` : ''}`);
  }
  if (r.browser) lines.push(`${(r.browser.present ? 'present' : 'missing').padEnd(8)} browser ${r.browser.name}${r.browser.present ? ` ${mb(r.browser.bytes)}` : ''}`);
  if (have < r.libraries.length) lines.push('Next: run `agent-art setup 3d` to install the missing libraries.');
  else if (r.browser && !r.browser.present) lines.push('Next: run `agent-art setup 3d` to install the browser.');
  for (const m of r.models ?? []) {
    lines.push(`${(m.present ? 'present' : 'missing').padEnd(8)} model ${m.name.padEnd(22)} ${m.licence.padEnd(11)} ${mb(m.bytes)} (set "${m.set}": \`agent-art setup 3d ${m.set}\`)`);
  }
  return lines.join('\n');
}

/**
 * Run the steps. log receives progress text. `sets` names the model sets to fetch ("picture");
 * without it no model file is fetched.
 */
export async function runSetup(home, log = (s) => process.stderr.write(s), { sets = [] } = {}) {
  const unknown = sets.filter((s) => !MODEL_SETS.includes(s));
  if (unknown.length) throw new Error(`unknown model set "${unknown[0]}"; the sets are ${MODEL_SETS.join(', ')}`);
  for (const s of STEPS) {
    if (s.id === 'models' && !sets.length) continue;
    log(`setup 3d: step ${s.id}\n`);
    await s.install(home, log, sets);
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
