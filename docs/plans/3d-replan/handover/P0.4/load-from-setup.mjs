// Proof: load manifold-3d through load3d() from the set-up folder only.
// usage: node load-from-setup.mjs <repo root> <AGENT_ART_HOME> <scratch dir outside any node_modules tree>
// Copies src/setup3d.js + its manifest into the scratch dir (no node_modules near it), so the normal
// import fails and the helper must fall back to <home>/setup3d.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, home, scratch] = process.argv.slice(2);
fs.mkdirSync(scratch, { recursive: true });
for (const f of ['setup3d.js', 'setup3d.json']) fs.copyFileSync(path.join(root, 'src', f), path.join(scratch, f));
const { load3d } = await import(pathToFileURL(path.join(scratch, 'setup3d.js')).href);

try { await import('manifold-3d'); console.log('WARNING: manifold-3d resolves normally from here'); } catch { console.log('normal import of manifold-3d fails here (expected)'); }
const t0 = performance.now();
const mod = await load3d('manifold-3d', { home });
const wasm = await mod.default();
wasm.setup();
const { Manifold } = wasm;
const a = Manifold.cube([1, 1, 1], true);
const b = Manifold.cube([1, 1, 1], true).translate([0.5, 0, 0]);
const u = a.add(b);
console.log(`manifold-3d loaded from ${path.join(home, 'setup3d')} in ${(performance.now() - t0).toFixed(0)} ms; union volume ${u.volume().toFixed(3)} m3 (expected 1.500), genus ${u.genus()}`);
try { await load3d('aa-not-a-lib', { home }); } catch (e) { console.log(`missing library: ${e.message}`); }
