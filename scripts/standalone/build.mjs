// Standalone executable build (package P0.10 proof; not the release pipeline).
//
//   node scripts/standalone/build.mjs --out <folder> [--target bun-windows-x64] [--sharp beside|embed] [--no-res]
//
// Steps:
// 1. `bun build scripts/standalone/entry.mjs --target=bun` into <out>/stage/: one bundle with every
//    library (server, both kernels, the simplifier, sharp's JavaScript, playwright), and the two
//    WebAssembly files as assets.
// 2. Rewrite the bundle so nothing points at this checkout. Bun bakes each module's import.meta.url
//    into a compiled executable as the build path; here every import.meta.url inside our own modules
//    (and createRequire(import.meta.url) inside libraries) becomes globalThis.__AA_ROOT_URL + the
//    module's path, which the entry points at <exe folder>/agent-art-res/. import.meta.resolve("three")
//    becomes the same folder's node_modules/three.
// 3. `bun build --compile --bytecode` the rewritten bundle for the target. The WebAssembly assets are
//    embedded (the entry hands their bytes to the loaders).
// 4. Fill <out>/agent-art-res/ with the files read at run time: package.json, dist/ui (when built),
//    src/audio/samples, src/audio/elevenlabs-request.js, src/hud/runtime, src/core3d/look/page,
//    node_modules/three (build/ only), and sharp's native package for the target (when --sharp beside).
//
// The output never goes into the repository. Native packages for another platform are fetched with
// `npm pack` into <out>/native/ (no install scripts run).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const OUT = path.resolve(opt('out', 'C:\\dev-overflow\\claude-tmp\\P0.10\\out\\win-x64'));
const TARGET = opt('target', 'bun-windows-x64');
const SHARP = opt('sharp', 'beside');
const NO_RES = args.includes('--no-res');
const exeName = TARGET.includes('windows') ? 'agent-art.exe' : 'agent-art';
const plat = { 'bun-windows-x64': 'win32-x64', 'bun-linux-x64': 'linux-x64', 'bun-linux-arm64': 'linux-arm64', 'bun-darwin-x64': 'darwin-x64', 'bun-darwin-arm64': 'darwin-arm64' }[TARGET];
if (!plat) { console.error(`unknown target ${TARGET}`); process.exit(1); }

const sh = (cmd, a, o = {}) => {
  const r = spawnSync(cmd, a, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', ...o });
  if (r.status !== 0) { console.error(`${cmd} ${a.join(' ')} failed (${r.status})\n${r.stdout}\n${r.stderr}`); process.exit(1); }
  return r.stdout;
};
const t0 = Date.now();
const STAGE = path.join(OUT, 'stage');
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });

// 1. bundle
sh('bun', ['build', 'scripts/standalone/entry.mjs', '--target=bun', '--format=esm', `--outdir=${STAGE}`]);
const bundleFile = path.join(STAGE, 'entry.js');
const lines = fs.readFileSync(bundleFile, 'utf8').split('\n');

// 2. rewrite
let mod = '';
const counts = { own: 0, lib: 0, three: 0 };
const ownMod = (m) => /^(src|bin|scripts)\//.test(m) || m === 'package.json';
const url = (m) => `(globalThis.__AA_ROOT_URL + ${JSON.stringify(m)})`;
for (let i = 0; i < lines.length; i++) {
  const m = /^\/\/ ((?:src|bin|scripts|node_modules)\/\S+)$/.exec(lines[i]);
  if (m) { mod = m[1]; continue; }
  let l = lines[i];
  if (l.includes('import.meta.resolve("three")')) { l = l.replace('import.meta.resolve("three")', url('node_modules/three/build/three.module.js')); counts.three++; }
  if (ownMod(mod) && l.includes('import.meta.url') && !mod.startsWith('scripts/')) {
    const n = l.split('import.meta.url').length - 1;
    l = l.replaceAll('import.meta.url', url(mod.replace(/\.ts$/, '.ts')));
    counts.own += n;
  } else if (mod.startsWith('node_modules/') && /createRequire\d*\(import\.meta\.url\)/.test(l)) {
    l = l.replace(/(createRequire\d*)\(import\.meta\.url\)/g, (_, f) => `${f}(${url(mod)})`);
    counts.lib++;
  }
  lines[i] = l;
}
let code = lines.join('\n');
// CommonJS modules get __dirname / __filename baked as this checkout's path: point them into the
// resource folder too.
const rootLit = JSON.stringify(ROOT).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
code = code.replace(new RegExp(`"${rootLit}((?:\\\\\\\\[^"]*)?)"`, 'g'), (_, rest) => { counts.baked = (counts.baked ?? 0) + 1; return `(globalThis.__AA_RES + "${rest}")`; });
if (code.includes(ROOT) || code.includes(JSON.stringify(ROOT).slice(1, -1))) { console.error('build failed: a path of this checkout is left in the bundle'); process.exit(1); }
// The WebAssembly assets: the first bundle only holds their file names; import them as files again
// so the compile step embeds them.
let wasmN = 0;
code = code.replace(/^var (\w+) = "\.\/([\w.-]+\.wasm)";$/gm, (_, v, f) => { wasmN++; return `import ${v} from "./${f}" with { type: "file" };`; });
if (wasmN !== 2) { console.error(`build failed: expected 2 WebAssembly assets in the bundle, found ${wasmN}`); process.exit(1); }
// Inside a compiled executable a bare package name is not looked up in node_modules on disk (tried:
// "Cannot find module"), an absolute path is. So sharp's native package is required by its path in
// the resource folder.
if (SHARP === 'beside') {
  const before = code;
  code = code.replace(/require(\d*)\("@img\/sharp-([\w-]+)\/sharp\.node"\)/g, (_, n, p) => `require${n}(globalThis.__AA_RES + "/node_modules/@img/sharp-${p}/index.cjs")`);
  if (code === before) { console.error('build failed: sharp native require not found in the bundle'); process.exit(1); }
}
if (SHARP === 'embed') {
  // a literal require of the native file lets the compiler embed it
  const libDir = path.join(ROOT, 'node_modules', '@img', `sharp-${plat}`, 'lib');
  const native = path.join(libDir, fs.readdirSync(libDir).find((f) => f.endsWith('.node'))).replaceAll('\\', '/');
  code = code.replace(`sharp = require2("@img/sharp-${plat}/sharp.node");`, `sharp = require(${JSON.stringify(native)});`);
}
fs.writeFileSync(bundleFile, code);
console.log(`rewritten: ${counts.own} own import.meta.url, ${counts.lib} library createRequire, ${counts.three} three resolve, ${counts.baked ?? 0} baked paths`);

// 3. compile
const exe = path.join(OUT, exeName);
sh('bun', ['build', bundleFile, '--compile', '--bytecode', '--format=esm', `--target=${TARGET}`, `--outfile=${exe}`], { cwd: STAGE });

// 4. resource folder
if (!NO_RES) {
  const RES = path.join(OUT, 'agent-art-res');
  fs.rmSync(RES, { recursive: true, force: true });
  const cp = (from, to = from) => { const s = path.join(ROOT, from); if (fs.existsSync(s)) fs.cpSync(s, path.join(RES, to), { recursive: true }); else console.log(`res: ${from} not present, skipped`); };
  cp('package.json');
  cp('dist/ui');
  cp('src/audio/samples');
  cp('src/audio/elevenlabs-request.js');
  cp('src/hud/runtime');
  cp('src/core3d/look/page');
  cp('node_modules/playwright-core/package.json');
  cp('node_modules/playwright-core/browsers.json');
  cp('node_modules/three/package.json');
  cp('node_modules/three/build');
  cp('node_modules/three/examples/jsm/loaders/GLTFLoader.js');
  cp('node_modules/three/examples/jsm/utils/BufferGeometryUtils.js');
  if (SHARP === 'beside') {
    // the resolver needs the requiring module's folder to exist: sharp's own small JS is the anchor
    cp('node_modules/sharp/package.json');
    cp('node_modules/sharp/dist');
    let src = path.join(ROOT, 'node_modules', '@img', `sharp-${plat}`);
    if (!fs.existsSync(src)) src = fetchNative(`@img/sharp-${plat}`);
    fs.cpSync(src, path.join(RES, 'node_modules', '@img', `sharp-${plat}`), { recursive: true });
    const lib = `@img/sharp-libvips-${plat}`;
    if (!plat.startsWith('win32')) {
      let l = path.join(ROOT, 'node_modules', ...lib.split('/'));
      if (!fs.existsSync(l)) l = fetchNative(lib);
      fs.cpSync(l, path.join(RES, 'node_modules', ...lib.split('/')), { recursive: true });
    }
  }
}

function fetchNative(name) {
  const ver = name.includes('libvips') ? JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/sharp/package.json'), 'utf8')).optionalDependencies[name] : '0.35.5';
  const dir = path.join(OUT, 'native', name.replace('/', '__'));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  sh('npm', ['pack', `${name}@${ver}`, '--silent'], { cwd: dir });
  const tgz = fs.readdirSync(dir).find((f) => f.endsWith('.tgz'));
  sh('tar', ['-xzf', tgz], { cwd: dir, shell: false });
  return path.join(dir, 'package');
}

const size = (p) => { const s = fs.statSync(p); if (!s.isDirectory()) return s.size; return fs.readdirSync(p).reduce((n, f) => n + size(path.join(p, f)), 0); };
const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const resDir = path.join(OUT, 'agent-art-res');
console.log(`built ${exe}: ${mb(size(exe))}; agent-art-res ${fs.existsSync(resDir) ? mb(size(resDir)) : 'none'}; ${((Date.now() - t0) / 1000).toFixed(1)} s`);
