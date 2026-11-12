// V3b proof asset "Skua": built from its blueprint (skua-blueprint.mjs) with build_hull only, then compared.
// The model definition is what an agent sends: the blueprint (stored on the model) + six build_hull parts.
// Run: node docs/plans/evidence/V3b/skua.mjs [quick|full]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { skuaBlueprint, counts } from './skua-blueprint.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const { Engine } = await import(pathToFileURL(path.join(repo, 'src/engine.js')).href);
const { encodePNG, decodePNG } = await import(pathToFileURL(path.join(repo, 'src/png.js')).href);
const { grid, crop } = await import(pathToFileURL(path.join(repo, 'docs/plans/evidence/V3/lib.mjs')).href);
const SCR = process.env.V3B_SCRATCH || 'C:/dev-overflow/claude-tmp/v3b/run';
const home = path.join(SCR, 'skua');
fs.mkdirSync(home, { recursive: true });
const e = new Engine({ home });
const img = (r) => decodePNG(Buffer.isBuffer(r.image) ? r.image : Buffer.from(r.image, 'base64'));
const save = (file, im) => fs.writeFileSync(file, encodePNG(im.width, im.height, im.data));

const BP = skuaBlueprint();
const GEAR = ['gear_n', 'gear_r', 'gear_l'].flatMap((g) => [`${g}_leg`, `${g}_wheel`, `${g}_strut`]);
const CANOPY_LAYERS = BP.views.side.paths.filter((p) => p.on === 'canopy').map((p) => p.id);
export const DEF = {
  name: 'skua', style: 'smooth', class: 'vehicle_small', texel_density: 128, unwrap: false, overwrite: true, origin: 'bottom',
  blueprint: BP,
  parts: [
    // one sculpted skin: the fuselage with its sections, arms and booms blended in with fillets, the spine fairing
    { type: 'build_hull', name: 'hull', path: ['body', { id: 'arm_r', blend: 0.55 }, { id: 'arm_l', blend: 0.55 }, { id: 'boom_r', blend: 0.3 }, { id: 'boom_l', blend: 0.3 }, { id: 'spine', blend: 0.12 }], mode: 'smooth', voxel: 0.06, max_error: 0.01, layers: { step: 0.32, t: 0.05 }, material: { metal: 0.2, rough: 0.42 } },
    { type: 'build_hull', name: 'canopy', path: 'canopy', mode: 'smooth', samples: 28, around: 32, glass: true, opacity: 0.55, layers: { paths: CANOPY_LAYERS, step: 0.2 } },
    { type: 'build_hull', path: ['fin_r', 'fin_l'], mode: 'faceted', material: { metal: 0.2, rough: 0.42 } },
    { type: 'build_hull', name: 'gear', path: GEAR, mode: 'faceted' },
  ],
};

const VIEWS = [
  { label: '3/4 front', yaw: 35, pitch: 22, perspective: true, fov: 28 },
  { label: '3/4 rear', yaw: 215, pitch: 22, perspective: true, fov: 28 },
  { label: 'side', yaw: 90, pitch: 0 },
  { label: 'top', yaw: 0, pitch: 90 },
  { label: 'front', yaw: 0, pitch: 0 },
  { label: 'underside', yaw: 0, pitch: -90 },
];
/** The beauty preset: a dark hangar-dusk environment (reflections from the sky dome, contact shadow, bloom). */
export const BEAUTY_ENV = { preset: 'night', sky: { zenith: '#0b0d12', horizon: '#5b5f6a', ground: '#15171b' }, sun: { azimuth: 140, elevation: 42, color: '#fff1dc', intensity: 1.5, size: 0, glow: 0 }, ambient: { sky: '#6f7684', ground: '#1b1d22', intensity: 0.55 }, ibl: 1.2, clouds: { coverage: 0 }, cloud_sea: { on: false }, stars: 0, haze: { density: 0.0005 }, exposure: 1.0, bloom: { strength: 0.3, radius: 0.25, threshold: 1.2 }, emissive: 2.0 };

const t0 = performance.now();
const c = e.run('model_create', DEF);
const tBuild = performance.now() - t0;
const notes = (c.parts || []).map((p) => p.notes).filter(Boolean);
console.log(JSON.stringify({ part_tris: (c.parts || []).map((p) => p.triangles), triangles: c.triangles, size_m: c.size_m, ms: Math.round(tBuild), counts: counts(BP), notes }).slice(0, 2500));
const cmp = e.run('model_compare', { name: 'skua', path: path.join(SCR, 'skua.compare.png') });
console.log(JSON.stringify(cmp.views.map((v) => ({ view: v.view, iou: v.iou, regions: (v.regions || []).slice(0, 3) }))));
const mode = process.argv[2] || 'quick';
if (mode === 'quick') {
  const shots = [];
  for (const v of [VIEWS[0], VIEWS[1], VIEWS[2], VIEWS[4]]) shots.push(img(await e.run('model_preview', { name: 'skua', renderer: 'three', size: 640, views: [v], lighting: 'studio', background: '#4a4d54' })));
  save(path.join(SCR, 'skua-quick.png'), grid(shots, 2));
} else {
  // plain orthographic sheet: six views over mid grey
  const shots = [];
  for (const v of VIEWS) shots.push(img(await e.run('model_preview', { name: 'skua', renderer: 'three', size: 520, views: [v], lighting: 'studio', background: '#6c6f76' })));
  save(path.join(here, 'skua-sheet.png'), grid(shots, 3));
  // beauty render on a dark pad
  await e.run('model_create', { name: 'skua_scene', style: 'smooth', class: 'structure', overwrite: true, unwrap: false, parts: [
    { type: 'platform', shape: 'rounded_rect', w: 40, d: 36, thickness: 0.4, at: [0, -0.4, 0], edge: 'chamfer', under: 'none', color: '#2c2f35', accent: '#c8a040' },
    { type: 'model', model: 'skua' },
  ] });
  const b = img(await e.run('model_preview', { name: 'skua_scene', renderer: 'three', size: 1600, views: [{ label: 'beauty', pos: [-18.5, 6.6, 20.5], look: [0.6, 1.1, -0.8], fov: 34 }], env: BEAUTY_ENV }));
  save(path.join(here, 'skua-beauty.png'), crop(b, Math.round(b.height * 0.18), Math.round(b.height * 0.64)));
  fs.copyFileSync(path.join(SCR, 'skua.compare.png'), path.join(here, 'skua-compare.png'));
  const x = e.run('model_export', { name: 'skua' });
  const file = x.path || x.file;
  if (file && fs.existsSync(file)) { fs.mkdirSync(path.join(here, 'glb'), { recursive: true }); fs.copyFileSync(file, path.join(here, 'glb', 'skua.glb')); }
  fs.writeFileSync(path.join(here, 'skua.stats.json'), JSON.stringify({ triangles: c.triangles, size_m: c.size_m, build_ms: Math.round(tBuild), paths: counts(BP), iou: Object.fromEntries(cmp.views.map((v) => [v.view, v.iou])), request_chars: JSON.stringify(DEF).length, glb_bytes: file && fs.existsSync(file) ? fs.statSync(file).size : null }, null, 1) + '\n');
}
process.exit(0);
