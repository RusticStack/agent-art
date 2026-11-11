// Type-level proof that the package is usable from TypeScript and that its public surface is what the exports map says.
//   node packages/three/scripts/check-types.mjs
// 1. The committed declaration files (packages/three/types) equal a fresh `tsc -p tsconfig.types.json` (no drift).
// 2. A tiny outside TypeScript consumer, in a temp directory with the package installed like from npm (a link under its
//    own node_modules, next to three and @types/three), compiles under strict mode with both `bundler` and `nodenext`
//    resolution: the root, /postfx, /lighting, /loader, /frame, /state, /renderer.
// 3. Internals are not public: a subpath that is not in the exports map (registry, aonoise ...) fails to compile and to import.
// Exit 0 when all hold. Needs `npm install` in the repository (typescript, three, @types/three); no browser.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(PKG, '..', '..');
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const failures = [];
const ok = (name) => console.log(`  ok   ${name}`);
const fail = (name, why) => { failures.push(name); console.log(`  FAIL ${name}\n${String(why).split('\n').map((l) => '       ' + l).join('\n')}`); };
const tsc = (args, cwd) => {
  try { return { code: 0, out: execFileSync(process.execPath, [TSC, ...args], { cwd, encoding: 'utf8', timeout: 180_000, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }; }
};
const link = (target, at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(target, at, 'junction'); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aa3-types-'));
try {
  // 1. no drift between src and types/
  const fresh = path.join(tmp, 'fresh');
  const gen = tsc(['-p', path.join(PKG, 'tsconfig.types.json'), '--outDir', fresh], PKG);
  if (gen.code !== 0) fail('declarations generate', gen.out);
  else {
    const names = fs.readdirSync(fresh).sort(), have = fs.readdirSync(path.join(PKG, 'types')).sort();
    const same = names.join() === have.join() && names.every((n) => fs.readFileSync(path.join(fresh, n), 'utf8').replace(/\r\n/g, '\n') === fs.readFileSync(path.join(PKG, 'types', n), 'utf8').replace(/\r\n/g, '\n'));
    if (same) ok('types/ is up to date with src/'); else fail('types/ is up to date with src/', 'run `npm run types` in packages/three and commit the result');
  }

  // 2. the outside consumer
  const app = path.join(tmp, 'app');
  fs.mkdirSync(app);
  link(PKG, path.join(app, 'node_modules', '@rusticstack', 'agent-art-three'));
  link(path.join(ROOT, 'node_modules', 'three'), path.join(app, 'node_modules', 'three'));
  link(path.join(ROOT, 'node_modules', '@types', 'three'), path.join(app, 'node_modules', '@types', 'three'));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'consumer', type: 'module', private: true }));
  fs.writeFileSync(path.join(app, 'main.ts'), `
import { PerspectiveCamera, Scene, Box3 } from 'three';
import {
  createRenderer, loadAsset, createLightingRig, createPostFX, frameObject, whenIdle, markFrame, onContextRestored,
  type LoadedAsset, type LightingRig, type PostFX, type FrameView,
} from '@rusticstack/agent-art-three';
import { createPostFX as fromSubpath, type PostFXOptions } from '@rusticstack/agent-art-three/postfx';
import { createLightingRig as rig2 } from '@rusticstack/agent-art-three/lighting';
import { loadAsset as load2 } from '@rusticstack/agent-art-three/loader';
import { frameObject as frame2 } from '@rusticstack/agent-art-three/frame';
import { whenIdle as idle2 } from '@rusticstack/agent-art-three/state';
import { createRenderer as make2 } from '@rusticstack/agent-art-three/renderer';

export async function run(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<void> {
  const renderer = await createRenderer({ canvas, antialias: true });
  const scene = new Scene(), camera = new PerspectiveCamera(45, 16 / 9);
  const asset: LoadedAsset = await loadAsset('/rifle.glb', { renderer, signal });
  scene.add(asset.scene);
  const rig: LightingRig = createLightingRig('studio', { renderer, scene, shadowCasters: asset.scene });
  rig.update(new Box3().setFromObject(asset.scene));
  rig.apply();
  const view: FrameView = 'iso';
  const framed = frameObject(camera, asset.scene, { view, fit: 'box' });
  const fx: PostFX = createPostFX({ renderer, scene, camera, deterministic: true });
  fx.resize(); fx.render(); markFrame(renderer);
  onContextRestored(renderer, () => fx.render());
  const done: { frames: number; losses: number } = await whenIdle(renderer, { timeout: 5000 });
  const opts: PostFXOptions = { renderer, scene, camera };
  void [framed.distance, done.frames, opts, fromSubpath, rig2, load2, frame2, idle2, make2];
}
`);
  for (const resolution of ['bundler', 'nodenext']) {
    const tsconfig = {
      compilerOptions: {
        target: 'ES2022', module: resolution === 'nodenext' ? 'NodeNext' : 'ESNext', moduleResolution: resolution,
        lib: ['ES2022', 'DOM', 'DOM.Iterable'], strict: true, noEmit: true, types: [], skipLibCheck: false,
      },
      files: ['main.ts'],
    };
    fs.writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify(tsconfig));
    const r = tsc(['-p', 'tsconfig.json'], app);
    if (r.code === 0) ok(`outside TS consumer compiles (strict, ${resolution}, skipLibCheck off)`); else fail(`outside TS consumer compiles (${resolution})`, r.out);
  }

  // 3. internals are not public
  for (const internal of ['registry', 'aonoise']) {
    fs.writeFileSync(path.join(app, 'internal.ts'), `import * as x from '@rusticstack/agent-art-three/${internal}';\nexport default x;\n`);
    fs.writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true, types: [] }, files: ['internal.ts'] }));
    const r = tsc(['-p', 'tsconfig.json'], app);
    if (r.code !== 0 && /TS2307/.test(r.out)) ok(`'/${internal}' is not importable in TypeScript`); else fail(`'/${internal}' is not importable in TypeScript`, r.out || 'it compiled');
    try {
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', `try { await import('@rusticstack/agent-art-three/${internal}'); console.log('IMPORTED'); } catch (e) { console.log(e.code); }`], { cwd: app, encoding: 'utf8', timeout: 60_000 }).trim();
      if (out === 'ERR_PACKAGE_PATH_NOT_EXPORTED') ok(`'/${internal}' is not importable at runtime (${out})`); else fail(`'/${internal}' is not importable at runtime`, out);
    } catch (e) { fail(`'/${internal}' is not importable at runtime`, e?.message); }
  }
  // the exports map itself: every subpath it lists points at files that exist, and no wildcard is left
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
  const missing = [];
  for (const [sub, target] of Object.entries(pkg.exports)) {
    if (sub.includes('*')) missing.push(`${sub}: wildcard export`);
    for (const f of typeof target === 'string' ? [target] : Object.values(target)) if (!fs.existsSync(path.join(PKG, f))) missing.push(`${sub}: ${f} does not exist`);
  }
  if (missing.length) fail('exports map is explicit and every target exists', missing.join('\n')); else ok('exports map is explicit and every target exists');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`check-types FAILED: ${failures.join(', ')}`); process.exit(1); }
console.log('check-types ok');
