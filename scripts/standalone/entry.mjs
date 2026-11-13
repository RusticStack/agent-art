// Build-only entry for the standalone executable (package P0.10 proof). Not product source: it is only
// read by scripts/standalone/build.mjs, which bundles it with `bun build --compile`.
//
// What it adds over bin/agent-art.js:
// - the WebAssembly of the CAD kernel and of the mesh kernel embedded in the executable and handed to
//   their loaders (instantiateWasm), so no file is looked up beside a module that no longer exists;
// - the resource folder: files the server reads at run time (package.json, web UI, audio samples, the
//   studio page, three) sit in `agent-art-res/` beside the executable. The build rewrites every baked
//   module URL in the bundle to globalThis.__AA_ROOT_URL, set here before the server is loaded;
// - `selftest <cad|mesh|picture|sheet|where>`: the smallest real operation per library, because the
//   3d profile registers no tool yet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ocWasmFile from '../../node_modules/replicad-opencascadejs/dist/replicad_single.wasm' with { type: 'file' };
import manifoldWasmFile from '../../node_modules/manifold-3d/manifold.wasm' with { type: 'file' };

const EXE_DIR = path.dirname(process.execPath);
const RES = process.env.AGENT_ART_RES || path.join(EXE_DIR, 'agent-art-res');
globalThis.__AA_ROOT_URL = pathToFileURL(RES + path.sep).href;
globalThis.__AA_RES = RES;

/** Wraps an Emscripten module factory so it instantiates from the embedded bytes. */
const fromEmbedded = (mod, file) => ({
  ...mod,
  default: (opts = {}) =>
    mod.default({
      ...opts,
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(fs.readFileSync(file), imports).then((r) => done(r.instance));
        return {};
      },
    }),
});

/** Importer for the kernel backends: libraries bundled in the executable, WebAssembly embedded. */
export async function embeddedImporter(name) {
  if (name === 'replicad-opencascadejs') return fromEmbedded(await import('replicad-opencascadejs'), ocWasmFile);
  if (name === 'replicad') return import('replicad');
  if (name === 'manifold-3d') return fromEmbedded(await import('manifold-3d'), manifoldWasmFile);
  if (name === 'meshoptimizer') return import('meshoptimizer');
  throw new Error(`standalone: library ${name} is not embedded`);
}

const ms = (t0) => `${(performance.now() - t0).toFixed(0)} ms`;

async function selftest(what, args) {
  const t0 = performance.now();
  if (what === 'where') {
    console.log(JSON.stringify({ exe: process.execPath, res: RES, resExists: fs.existsSync(RES), cwd: process.cwd(), home: process.env.AGENT_ART_HOME ?? null }));
    return;
  }
  if (what === 'probe') {
    // loads each library on its own and prints the first lines of any failure
    const { createRequire } = await import('node:module');
    const req = createRequire(globalThis.__AA_ROOT_URL + 'node_modules/sharp/dist/sharp.mjs');
    const nat = `@img/sharp-${process.platform}-${process.arch}/sharp.node`;
    const natAbs = path.join(RES, 'node_modules', '@img', `sharp-${process.platform}-${process.arch}`, 'index.cjs');
    for (const [name, load] of [[nat, async () => req(nat)], [natAbs, async () => req(natAbs)],['sharp', () => import('sharp')],['playwright', () => import('playwright')]]) {
      try { await load(); console.log(`probe ${name}: loaded`); } catch (e) { console.log(`probe ${name}: ${String(e?.stack ?? e).split('\n').slice(0, 12).join(' / ')}`); }
    }
    return;
  }
  if (what === 'cad') {
    // block 40 x 20 x 10 mm with a 6 mm hole through it, to a mesh
    const { loadCad } = await import('../../src/core3d/backends/cad.ts');
    const cad = await loadCad({ importer: embeddedImporter });
    const tLoad = performance.now() - t0;
    const R = await embeddedImporter('replicad');
    const block = R.drawRectangle(40, 20).sketchOnPlane('XY').extrude(10);
    const hole = R.drawCircle(3).sketchOnPlane('XY').extrude(10);
    const part = block.cut(hole);
    const m = part.mesh({ tolerance: 0.1, angularTolerance: 0.3 });
    const vol = cad.volume(part.wrapped);
    console.log(`cad ok: block with hole, ${m.triangles.length / 3} triangles, ${m.vertices.length / 3} vertices, volume ${vol.toExponential(4)} m3 (expect ${((40 * 20 - Math.PI * 9) * 10 / 1e9).toExponential(4)}), valid ${cad.isValid(part.wrapped)}; load ${tLoad.toFixed(0)} ms, total ${ms(t0)}`);
    return;
  }
  if (what === 'mesh') {
    const { loadMesh } = await import('../../src/core3d/backends/mesh.ts');
    const mesh = await loadMesh({ importer: embeddedImporter });
    const tLoad = performance.now() - t0;
    const a = mesh.box([0, 0, 0], [1, 1, 1]);
    const b = mesh.box([0.5, 0.5, -0.1], [1.5, 1.5, 1.1]);
    const c = mesh.subtract(a, b);
    const d = mesh.data(c);
    const simp = mesh.simplify(d.positions, d.triangles, 8, 0.01);
    console.log(`mesh ok: box minus box, volume ${mesh.volume(c).toFixed(4)} m3 (expect 0.7500), ${d.triangles.length / 3} triangles, status ${mesh.status(c)}, genus ${mesh.genus(c)}; simplify to ${simp.length / 3} triangles; load ${tLoad.toFixed(0)} ms, total ${ms(t0)}`);
    return;
  }
  if (what === 'picture') {
    const pic = await import('../../src/core3d/backends/picture.ts');
    const w = 64, h = 32;
    const data = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { data[i * 3] = (i % w) * 4; data[i * 3 + 1] = 128; data[i * 3 + 2] = 200; }
    const png = await pic.encodePng({ width: w, height: h, channels: 3, data });
    const back = await pic.decode(png);
    console.log(`picture ok: encoded ${png.length} bytes PNG, decoded ${back.width}x${back.height}x${back.channels}; ${ms(t0)}`);
    return;
  }
  if (what === 'sheet') {
    // one studio sheet of a block, from the resource folder's page and three, with the browser
    // found through PLAYWRIGHT_BROWSERS_PATH or <AGENT_ART_HOME>/setup3d/browsers
    const home = process.env.AGENT_ART_HOME || path.join(os.homedir(), '.agent-art');
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
      const own = path.join(home, 'setup3d', 'browsers');
      if (fs.existsSync(own)) process.env.PLAYWRIGHT_BROWSERS_PATH = own;
    }
    const out = args[0] || path.join(process.cwd(), 'sheet.png');
    const { lookSheet } = await import('../../src/core3d/look/sheet.ts');
    const positions = [];
    const indices = [];
    const s = [0.2, 0.08, 0.06];
    for (let i = 0; i < 8; i++) positions.push((i & 1 ? 0.5 : -0.5) * s[0], (i & 2 ? 0.5 : -0.5) * s[1], (i & 4 ? 0.5 : -0.5) * s[2]);
    for (const q of [[0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6], [0, 1, 3, 2], [4, 6, 7, 5]]) indices.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    try {
      const r = await lookSheet({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }, {});
      fs.writeFileSync(out, r.png);
      console.log(`sheet ok: ${r.width}x${r.height} px -> ${out}; ${ms(t0)}`);
    } catch (e) {
      console.log(`sheet failed: ${String(e?.message ?? e).split('\n')[0]}`);
      if (/not installed|missing/i.test(String(e?.message))) console.log('Fix: run `agent-art setup 3d` (installs the browser into <AGENT_ART_HOME>/setup3d/browsers).');
      process.exitCode = 1;
    }
    return;
  }
  console.error('usage: selftest <where|cad|mesh|picture|sheet [out.png]>');
  process.exitCode = 2;
}

const argv = process.argv.slice(2);
if (argv[0] === 'selftest') {
  try { await selftest(argv[1], argv.slice(2)); } catch (e) { console.error(`selftest ${argv[1]} failed: ${e?.stack ?? e}`); process.exitCode = 1; }
} else {
  await import('../../bin/agent-art.js');
}
