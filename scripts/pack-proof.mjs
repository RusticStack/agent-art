// Pack proof: `npm run pack:proof -- --out <empty temp folder>`.
// Packs the package (prepack builds the UI and the server bundle), installs the tarball into an
// empty project in that folder, checks that no TypeScript file and no src/ folder is in it, starts
// the installed server on Node and lists the tools on the default profile (must hash to the
// released list in test/toollist-snapshot.test.js) and on the 3d profile. Then three starts each,
// unbuilt (bin/agent-art.js here) and built (the installed package), from spawn to the tools/list reply.
// The package is two files (entry dist/agent-art.js, program dist/main.js): the proof checks that the
// entry turns Node's compile cache on (entries in the user cache folder, here a folder under --out)
// and that a warm start is faster than the first start of the installed package.
// Nothing is published; the tarball stays in the folder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './tool3d.mjs';
import { listTools } from './mcp-list.mjs';

const argv = process.argv.slice(2);
const oi = argv.indexOf('--out');
const OUT = path.resolve(oi >= 0 ? argv[oi + 1] : path.join(os.tmpdir(), `agent-art-pack-proof-${Date.now()}`));
fs.mkdirSync(OUT, { recursive: true });
if (fs.readdirSync(OUT).length) fail(`${OUT} is not empty; give an empty folder with --out`);

function fail(msg) { console.error(`pack proof failed: ${msg}`); process.exit(1); }

/** Runs npm (through the npm that started this script when there is one). */
function npm(args, cwd) {
  const cli = process.env.npm_execpath;
  const r = cli && cli.endsWith('.js')
    ? spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20 })
    : spawnSync(`npm ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`, { cwd, encoding: 'utf8', windowsHide: true, shell: true, maxBuffer: 64 << 20 });
  if (r.status !== 0) fail(`npm ${args[0]} exited with ${r.status}: ${(r.stderr || '').slice(-2000)}`);
  return r.stdout;
}

const released = /RELEASED_SHA256 = '([0-9a-f]{64})'/.exec(fs.readFileSync(path.join(ROOT, 'test', 'toollist-snapshot.test.js'), 'utf8'))?.[1];
if (!released) fail('released hash not found in test/toollist-snapshot.test.js');

// 1. Pack.
const packOut = npm(['pack', '--json', '--pack-destination', OUT], ROOT);
const j = JSON.parse(packOut.slice(packOut.search(/^[[{]/m)));
const info = Array.isArray(j) ? j[0] : Object.values(j)[0];
const tgz = path.join(OUT, info.filename);
const files = info.files.map((f) => f.path.replace(/\\/g, '/'));

// 2. Install into an empty project.
const proj = path.join(OUT, 'proj');
fs.mkdirSync(proj);
fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'pack-proof', version: '1.0.0', private: true }));
npm(['install', tgz, '--no-audit', '--no-fund'], proj);
const pkgDir = path.join(proj, 'node_modules', '@rusticstack', 'agent-art');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const installed = walk(pkgDir).map((f) => path.relative(pkgDir, f).replace(/\\/g, '/'));
const ts = installed.filter((f) => /\.(ts|mts|cts)$/.test(f));
if (ts.length) fail(`TypeScript files in the package: ${ts.join(', ')}`);
if (installed.some((f) => f.startsWith('src/'))) fail('the package holds src/');
// The prebuilt kernels and renderer (dist/native, built by scripts/build-native.mjs before packing):
// the WASM file for every platform and the addon for the platform packing it.
const nativeFiles = installed.filter((f) => f.startsWith('dist/native/'));
if (!nativeFiles.includes('dist/native/kernels.wasm')) fail('the package lacks dist/native/kernels.wasm (run node scripts/build-native.mjs before packing)');
if (!nativeFiles.some((f) => /^dist\/native\/kernels\.[^/]+\.node$/.test(f))) fail('the package lacks a native addon dist/native/kernels.<platform>.node (run node scripts/build-native.mjs before packing)');
const built = path.join(pkgDir, 'dist', 'agent-art.js');
for (const f of ['dist/agent-art.js', 'dist/main.js']) if (!installed.includes(f)) fail(`the package lacks ${f}`);
if (!/await import\('\.\/main\.js'\)/.test(fs.readFileSync(built, 'utf8'))) fail('dist/agent-art.js does not import ./main.js');
const home = path.join(OUT, 'home');
fs.mkdirSync(home);
// The user cache folder of the started servers, kept inside --out (Windows, macOS and Linux forms).
const cacheBase = path.join(OUT, 'user-cache');
fs.mkdirSync(cacheBase);
delete process.env.NODE_COMPILE_CACHE;
delete process.env.NODE_DISABLE_COMPILE_CACHE;
Object.assign(process.env, { LOCALAPPDATA: cacheBase, XDG_CACHE_HOME: cacheBase, HOME: cacheBase });
const cacheDir = path.join(process.platform === 'darwin' ? path.join(cacheBase, 'Library', 'Caches') : cacheBase, 'agent-art', 'compile-cache', info.version);

// 3. Start the installed server (the first start fills the compile cache).
const def = await listTools({ entry: built, cwd: proj, home });
if (def.code !== 0 || def.sha !== released) fail(`default profile: exit ${def.code}, ${def.tools?.length} tools, sha ${def.sha} (released ${released}). ${def.err.slice(-500)}`);
const p3 = await listTools({ entry: built, cwd: proj, home, profile: '3d' });
if (p3.code !== 0 || !Array.isArray(p3.tools)) fail(`3d profile: exit ${p3.code}. ${p3.err.slice(-500)}`);

// 4. Start times, three each.
const times = async (entry, cwd) => {
  const ms = [];
  for (let i = 0; i < 3; i++) ms.push(Math.round((await listTools({ entry, cwd, home })).ms));
  return ms;
};
const before = await times(path.join(ROOT, 'bin', 'agent-art.js'), ROOT);
const after = await times(built, proj);
const entries = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir, { recursive: true }).length : 0;
if (!entries) fail(`no compile cache entries in ${cacheDir}`);
const first = Math.round(def.ms);
const warm = [...after].sort((a, b) => a - b)[1];
if (!(warm < first)) fail(`a warm start (${warm} ms, median) is not faster than the first start (${first} ms)`);

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`pack proof passed: ${info.filename} ${kb(info.size)} packed, ${kb(info.unpackedSize)} unpacked, ${files.length} files; no .ts, no src/`);
console.log(`native: ${nativeFiles.join(', ')}`);
console.log(`default profile: ${def.tools.length} tools, sha256 matches the released list`);
console.log(`3d profile: ${p3.tools.length} tools [${p3.tools.map((t) => t.name).join(', ')}]`);
console.log(`start to tools/list, unbuilt: ${before.join(', ')} ms; built: ${after.join(', ')} ms`);
console.log(`built, first start ${first} ms (empty compile cache), warm median ${warm} ms: ${Math.round((1 - warm / first) * 100)}% less; ${entries} cache entries`);
console.log(`folder: ${OUT}`);
