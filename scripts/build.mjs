// Publish build: `npm run build` (run while packing, see --after-ui below). Two files:
//   dist/agent-art.js  the entry (bin/agent-art.js copied, not bundled: Node version check, compile
//                      cache on, then it imports ./main.js); the package's `bin` points at it
//   dist/main.js       the bundle of the program (src/main.js and all it imports, TypeScript included)
// The entry must stay a file of its own: the compile cache covers only modules loaded after it is on.
// Bundler: Bun's (`bun build`), or esbuild when Bun is not on PATH and esbuild is installed.
// npm packages stay external: the released server has none, and the 3D libraries are installed
// by `agent-art setup 3d` and loaded from there at run time.
// Files the code reads beside itself are copied next to the bundle:
//   src/core3d/look/page/  -> dist/look/page/    (studio page for headless Chromium)
//   src/audio/samples/     -> dist/samples/
//   src/audio/elevenlabs-request.js -> dist/elevenlabs-request.js (child process script)
// Day-to-day development is unchanged: `node bin/agent-art.js` runs the sources unbuilt.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, hasBun, run, binOf } from './tool3d.mjs';

// Hooked in as `postbuild:ui`, because prepack stays `npm run build:ui` (the UI pack guard in
// scripts/check-ui-build.js). With --after-ui it builds only when npm is packing or publishing,
// so `npm run build:ui` during development does not need a bundler.
if (process.argv.includes('--after-ui') && !['pack', 'publish'].includes(process.env.npm_command ?? '')) process.exit(0);

const DIST = path.join(ROOT, 'dist');
const OUT = path.join(DIST, 'main.js');
const BOOT = path.join(DIST, 'agent-art.js');
const t0 = Date.now();

// Only our own outputs are removed; dist/ui (the web UI build) is left alone.
for (const p of ['agent-art.js', 'main.js', 'look', 'samples', 'elevenlabs-request.js']) fs.rmSync(path.join(DIST, p), { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const entry = path.join('src', 'main.js');
let bundler;
let code;
if (hasBun()) {
  bundler = 'bun build';
  code = run('bun', ['build', entry, '--target=node', '--format=esm', '--packages=external', `--outfile=${path.relative(ROOT, OUT)}`]);
} else if (fs.existsSync(binOf('esbuild/bin/esbuild'))) {
  bundler = 'esbuild';
  code = run(process.execPath, [binOf('esbuild/bin/esbuild'), entry, '--bundle', '--platform=node', '--format=esm', '--target=esnext', '--packages=external', `--outfile=${OUT}`]);
} else {
  console.error('build failed: no bundler. Put Bun on PATH (https://bun.sh) or run: npm install --no-save esbuild');
  process.exit(1);
}
if (code !== 0) { console.error(`build failed: ${bundler} exited with ${code}`); process.exit(1); }

// The renderer finds its page at <its folder>/../look/page; in the bundle its folder is dist/,
// and the page sits at dist/look/page. Rewrite that one path (only when the renderer is bundled).
let js = fs.readFileSync(OUT, 'utf8');
const pagePath = /(\.join\(\s*\w+\s*,\s*)"\.\."\s*,\s*("look"\s*,\s*"page"\s*\))/g;
const hits = js.match(pagePath)?.length ?? 0;
if (hits > 1) { console.error(`build failed: ${hits} studio page paths in the bundle, expected at most 1`); process.exit(1); }
if (hits === 0 && js.includes('studio.html')) { console.error('build failed: the renderer is bundled but its page path was not found; update scripts/build.mjs'); process.exit(1); }
js = js.replace(pagePath, '$1$2');
// No TypeScript import may survive into the built form.
const tsImport = js.match(/(?:from\s*|import\(\s*)["'][^"']+\.ts["']/);
if (tsImport) { console.error(`build failed: a .ts import is left in the bundle: ${tsImport[0]}`); process.exit(1); }
fs.writeFileSync(OUT, js);

// The entry: bin/agent-art.js as it is, with the program import pointed at the bundle beside it.
const boot = fs.readFileSync(path.join(ROOT, 'bin', 'agent-art.js'), 'utf8');
const programImport = "await import('../src/main.js');";
if (boot.split(programImport).length !== 2) { console.error('build failed: bin/agent-art.js must import the program once as ' + programImport); process.exit(1); }
const bootOut = boot.replace(programImport, "await import('./main.js');");
if (/^\s*import\s[^;]*from\s*['"](?!node:)/m.test(bootOut)) { console.error('build failed: the entry may import only node: built-ins statically'); process.exit(1); }
fs.writeFileSync(BOOT, bootOut);

fs.cpSync(path.join(ROOT, 'src', 'core3d', 'look', 'page'), path.join(DIST, 'look', 'page'), { recursive: true });
fs.cpSync(path.join(ROOT, 'src', 'audio', 'samples'), path.join(DIST, 'samples'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'src', 'audio', 'elevenlabs-request.js'), path.join(DIST, 'elevenlabs-request.js'));

const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
console.log(`build: dist/main.js ${kb} KB with ${bundler} in ${Date.now() - t0} ms, entry dist/agent-art.js; page files, samples and the request helper copied beside it`);
