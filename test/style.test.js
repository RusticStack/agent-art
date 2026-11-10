// Style switch (package P0.1): style "smooth" = metres, texel_density, LINEAR + mipmap samplers,
// class budgets; style "pixel" stays the default and unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { parseGLB, validateGLB } from '../src/gltfcheck.js';
import { styleOf, isSmooth, classSpec, CLASSES, toInternal, fromMetres, toMetres, unitsPerMetre, partDensity } from '../src/model/style.js';
import { helpText } from '../src/docs.js';
import { TOOLS } from '../src/mcp.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-style-'));
const engine = () => new Engine({ home: tmp() });
const LINEAR = 9729, NEAREST = 9728, LINEAR_MIPMAP_LINEAR = 9987, REPEAT = 10497;

function exportGLB(e, name, extra = {}) {
  const r = e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`), ...extra });
  const buf = fs.readFileSync(r.file);
  return { r, buf, g: parseGLB(buf) };
}
/** Texel density (texture px per metre) along the texture u and v axes of every triangle of primitive prim. */
function densities(g, prim) {
  const tex = g.json.textures[g.json.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index];
  const png = g.image(g.json.textures.indexOf(tex));
  const W = png.readUInt32BE(16), H = png.readUInt32BE(20);
  const P = g.accessor(prim.attributes.POSITION), U = g.accessor(prim.attributes.TEXCOORD_0), I = g.accessor(prim.indices);
  const out = [];
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
    const p = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], uv = (i) => [U[i * 2] * W, U[i * 2 + 1] * H];
    const e1 = p(b).map((v, k) => v - p(a)[k]), e2 = p(c).map((v, k) => v - p(a)[k]);
    const t1 = uv(b).map((v, k) => v - uv(a)[k]), t2 = uv(c).map((v, k) => v - uv(a)[k]);
    const det = t1[0] * t2[1] - t1[1] * t2[0];
    if (Math.abs(det) < 1e-9) continue;
    // metres per texel along texel x (du) and y (dv): A = [e1 e2] * inv([t1 t2])
    const du = e1.map((v, k) => (v * t2[1] - e2[k] * t1[1]) / det), dv = e1.map((v, k) => (-v * t2[0] + e2[k] * t1[0]) / det);
    out.push([1 / Math.hypot(...du), 1 / Math.hypot(...dv)]);
  }
  return { W, H, out };
}
function drawTile(e, name, size = 16) {
  e.run('create', { name, width: size });
  e.run('draw', { canvas: name, commands: [{ op: 'rect', x: 0, y: 0, w: size, h: size, color: '#8a8478' }, { op: 'rect', x: 2, y: 3, w: 4, h: 2, color: '#4a463e' }] });
}

test('style helpers: styleOf, classSpec, units, internal conversion', () => {
  assert.equal(styleOf({}), 'pixel');
  assert.equal(styleOf({ style: 'smooth' }), 'smooth');
  assert.ok(isSmooth({ style: 'smooth' }) && !isSmooth({ style: 'pixel' }));
  for (const [n, c] of Object.entries(CLASSES)) {
    assert.ok(c.texel_density > 0 && c.triangle_budget[0] < c.triangle_budget[1], n);
    for (const k of ['crease_angle', 'bevel_width_m', 'reference_distance_m']) assert.ok(c[k] > 0, `${n}.${k}`);
  }
  const s = classSpec({ style: 'smooth', class: 'fp_weapon' });
  assert.deepEqual(Object.keys(s).slice(0, 6), ['name', 'texel_density', 'triangle_budget', 'crease_angle', 'bevel_width_m', 'reference_distance_m']);
  assert.equal(s.texel_density, 2048);
  assert.deepEqual(s.triangle_budget, [30000, 80000]);
  assert.equal(classSpec({ style: 'smooth' }).name, 'prop');
  assert.equal(classSpec({ style: 'smooth', texel_density: 300 }).texel_density, 300);
  assert.equal(unitsPerMetre({}), 32);
  assert.equal(fromMetres({ style: 'smooth', class: 'hero_prop' }, 0.5), 512);
  assert.equal(toMetres({ style: 'smooth', class: 'hero_prop' }, 512), 0.5);
  const d = { style: 'smooth', texel_density: 100, grid: 2, parts: [{ type: 'box', w: 0.3, h: 0.2, d: 1, at: [1, 0, 0], segments: 7 }, { type: 'cylinder', r: 0.1, h: 1, segments: 16, rotate: [90, 0, 0] }, { type: 'hull', plan: [[0, 0.5], [1, 0.2]] }] };
  const I = toInternal(d);
  assert.deepEqual([I.parts[0].w, I.parts[0].h, I.parts[0].d, I.parts[0].segments], [30, 20, 100, 7]);
  assert.deepEqual(I.parts[0].at, [100, 0, 0]);
  assert.deepEqual([I.parts[1].r, I.parts[1].segments, I.parts[1].rotate[0]], [10, 16, 90]);
  assert.deepEqual(I.parts[2].plan, [[0, 50], [1, 20]], 'hull plan: t stays, half width converts');
  assert.equal(I.grid, 200);
  assert.equal(I.scale, 100);
  assert.equal(toInternal(I), I, 'idempotent');
  assert.equal(d.parts[0].w, 0.3, 'stored definition untouched');
  assert.equal(partDensity({ type: 'box', density: 2 }), 2);
  assert.equal(partDensity({ type: 'greeble', density: 0.4 }), 1, 'greeble density is coverage');
});

test('smooth box: metres in the glb, LINEAR + mipmap samplers, UVs at the requested texel density', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'sbox', style: 'smooth', texel_density: 300, parts: [{ type: 'box', w: 0.3, h: 0.2, d: 1.0, texture: '#887766' }] });
  assert.equal(r.style, 'smooth');
  assert.equal(r.texel_density, 300);
  assert.deepEqual(r.size_m, [0.3, 0.2, 1]);
  assert.ok(!r.bounds_px, 'no px bounds in smooth');
  const { g, buf, r: x } = exportGLB(e, 'sbox');
  assert.ok(validateGLB(buf).ok !== false);
  const pos = g.json.accessors[g.json.meshes[0].primitives[0].attributes.POSITION];
  const want = { min: [-0.15, 0, -0.5], max: [0.15, 0.2, 0.5] };
  for (const k of ['min', 'max']) for (let i = 0; i < 3; i++) assert.ok(Math.abs(pos[k][i] - want[k][i]) < 1e-4, `${k}[${i}] ${pos[k][i]}`);
  assert.deepEqual(x.bounds_units.size, [0.3, 0.2, 1]);
  assert.deepEqual(g.json.samplers, [{ magFilter: LINEAR, minFilter: LINEAR_MIPMAP_LINEAR, wrapS: REPEAT, wrapT: REPEAT }]);
  assert.equal(g.json.asset.extras.style, 'smooth');
  assert.equal(g.json.asset.extras.texel_density, 300);
  // atlas UVs: 300 texels per metre along both texture axes on every face
  const { out } = densities(g, g.json.meshes[0].primitives[0]);
  assert.ok(out.length >= 12);
  for (const [du, dv] of out) {
    assert.ok(Math.abs(du / 300 - 1) < 0.02, `u density ${du}`);
    assert.ok(Math.abs(dv / 300 - 1) < 0.02, `v density ${dv}`);
  }
  const meta = JSON.parse(fs.readFileSync(x.meta, 'utf8'));
  assert.equal(meta.units.metres_per_unit, 1);
  assert.match(meta.materials_note, /LINEAR_MIPMAP_LINEAR/);
});

test('smooth tiled part texture (unwrap:false) honours texel_density; per-texture NEAREST override', () => {
  const e = engine();
  drawTile(e, 'tile16');
  e.run('model_create', { name: 'tiled', style: 'smooth', texel_density: 256, unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.25, d: 1, texture: 'tile16', tile: true }, { type: 'box', w: 0.25, h: 0.25, d: 0.25, at: [1, 0, 0], texture: { canvas: 'tile16', filter: 'nearest' }, tile: true }] });
  const { g } = exportGLB(e, 'tiled');
  assert.equal(g.json.samplers[0].magFilter, LINEAR);
  assert.equal(g.json.samplers[0].minFilter, LINEAR_MIPMAP_LINEAR);
  const near = g.json.samplers.findIndex((s) => s.magFilter === NEAREST && s.minFilter === NEAREST);
  assert.ok(near > 0, 'a NEAREST sampler for the override');
  const texSamplers = g.json.textures.map((t) => t.sampler).sort();
  assert.deepEqual(texSamplers, [0, near], 'one linear texture, one nearest texture');
  for (const prim of g.json.meshes[0].primitives) {
    const { out } = densities(g, prim);
    assert.ok(out.length >= 12, `${out.length} textured triangles`);
    for (const [du, dv] of out) assert.ok(Math.abs(du / 256 - 1) < 0.02 && Math.abs(dv / 256 - 1) < 0.02, `density ${du} ${dv}`);
  }
  assert.throws(() => e.run('model_create', { name: 'badf', style: 'smooth', parts: [{ type: 'box', w: 1, h: 1, d: 1, texture: { canvas: 'tile16', filter: 'cubic' } }] }), /filter must be "nearest"/);
});

test('class budgets: smooth fp_weapon at 40k triangles has no low-poly warning; pixel still warns', () => {
  const e = engine();
  // 834 boxes x 4 mirror copies x 12 triangles = 40032 triangles
  const r = e.run('model_create', { name: 'gun', style: 'smooth', class: 'fp_weapon', unwrap: false, parts: [{ type: 'box', w: 0.002, h: 0.002, d: 0.002, at: [0.01, 0, 0.01], color: '#555555', array: { count: 834, step: [0, 0.0005, 0] }, mirror: ['x', 'z'] }] });
  assert.equal(r.triangles, 40032);
  assert.ok(!(r.warnings || []).some((w) => /aim < 2000|heavy/.test(w)), JSON.stringify(r.warnings));
  assert.equal(r.budget.class, 'fp_weapon');
  assert.deepEqual(r.budget.triangles, [30000, 80000]);
  assert.match(r.budget.verdict, /within the fp_weapon budget/);
  const b = e.run('model_budget', { name: 'gun', lods: [1] });
  assert.equal(b.class, 'fp_weapon');
  assert.equal(b.level, 'within');
  assert.match(b.verdict, /within/);
  const info = e.run('model_info', { name: 'gun' });
  assert.ok(!(info.warnings || []).some((w) => /aim < 2000/.test(w)));
  // a smooth prop over its class range warns from the class, not with the pixel advice
  e.run('model_update', { name: 'gun', class: 'prop' });
  const over = e.run('model_info', { name: 'gun' });
  assert.ok(over.warnings.some((w) => /over the prop budget/.test(w)), JSON.stringify(over.warnings));
  assert.ok(!over.warnings.some((w) => /aim < 2000/.test(w)));
  // pixel: the same old warning
  const p = e.run('model_create', { name: 'pxheavy', unwrap: false, parts: [{ type: 'box', w: 2, h: 2, d: 2, color: '#555555', array: { count: 1000, step: [0, 1, 0] }, mirror: 'x' }] });
  assert.equal(p.triangles, 24000);
  assert.ok(p.warnings.some((w) => /aim < 2000/.test(w)));
  assert.equal(p.style, 'pixel');
  assert.equal(p.px_per_unit, 32);
});

test('round trip create -> info -> update -> export keeps style, class and density', () => {
  const e = engine();
  e.run('model_create', { name: 'rt', style: 'smooth', class: 'hero_prop', texel_density: 700, parts: [{ type: 'box', w: 0.4, h: 0.3, d: 0.2, color: '#606a70', density: 2, name: 'body' }, { type: 'cylinder', r: 0.05, h: 0.1, at: [0, 0.3, 0], color: '#303030' }] });
  let info = e.run('model_info', { name: 'rt' });
  assert.equal(info.options.style, 'smooth');
  assert.equal(info.options.class, 'hero_prop');
  assert.equal(info.options.texel_density, 700);
  assert.equal(info.parts_def[0].density, 2);
  assert.equal(info.parts_def[0].w, 0.4, 'stored in metres');
  assert.deepEqual(info.size_m, [0.4, 0.4, 0.2]);
  const u = e.run('model_update', { name: 'rt', set: { body: { w: 0.5 } } });
  assert.equal(u.style, 'smooth');
  assert.equal(u.class, 'hero_prop');
  assert.equal(u.texel_density, 700);
  assert.deepEqual(u.size_m, [0.5, 0.4, 0.2]);
  info = e.run('model_info', { name: 'rt' });
  assert.equal(info.parts_def[0].density, 2);
  assert.equal(info.options.texel_density, 700);
  const { g } = exportGLB(e, 'rt');
  assert.equal(g.json.asset.extras.texel_density, 700);
  assert.equal(g.json.asset.extras.class, 'hero_prop');
  assert.equal(g.json.samplers[0].magFilter, LINEAR);
  // a new density changes texture resolution, not size
  const d2 = e.run('model_update', { name: 'rt', texel_density: 350 });
  assert.deepEqual(d2.size_m, [0.5, 0.4, 0.2]);
  assert.equal(d2.texel_density, 350);
  // validation with a fix
  assert.throws(() => e.run('model_update', { name: 'rt', class: 'spaceship' }), /class must be one of fp_weapon, hero_prop/);
  assert.throws(() => e.run('model_update', { name: 'rt', texel_density: 4 }), /texel_density must be 16\.\.8192/);
  assert.throws(() => e.run('model_update', { name: 'rt', set: { body: { density: -1 } } }), /density must be a texel density weight/);
  assert.throws(() => e.run('model_export', { name: 'rt', path: path.join(tmp(), 'x.glb'), scale: 16 }), /export scale is fixed in style:"smooth"/);
  assert.throws(() => e.run('model_create', { name: 'tpl', style: 'smooth', template: 'fighter' }), /built in px/);
  // pixel models ignore the smooth-only keys, with a note
  const p = e.run('model_create', { name: 'px', class: 'prop', parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#777777' }] });
  assert.ok(p.style_notes.some((n) => /smooth/.test(n)));
  assert.equal(e.run('model_info', { name: 'px' }).options.class, undefined);
});

test('mixed styles: placed models are scaled through metres', () => {
  const e = engine();
  // pixel crate: 32 px = 1 m at the default 32 px per unit
  e.run('model_create', { name: 'pxcrate', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a6a3a' }] });
  const s = e.run('model_create', { name: 'scene', style: 'smooth', unwrap: false, parts: [{ type: 'model', model: 'pxcrate' }, { type: 'box', w: 0.5, h: 0.5, d: 0.5, at: [2, 0, 0], color: '#555555' }] });
  assert.ok(s.parts[0].nested_scale, 'the placed pixel model reports its scale');
  assert.deepEqual(s.size_m, [2.75, 1, 1]);
  // smooth inside pixel: a 1 m smooth box = 32 px
  e.run('model_create', { name: 'smb', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.5, d: 1, color: '#555555' }] });
  const p = e.run('model_create', { name: 'pxscene', unwrap: false, parts: [{ type: 'model', model: 'smb' }] });
  assert.deepEqual(p.bounds_px.size, [32, 16, 32]);
  // pixel inside pixel stays as before (no scale note)
  const pp = e.run('model_create', { name: 'pxpx', unwrap: false, parts: [{ type: 'model', model: 'pxcrate' }] });
  assert.equal(pp.parts[0].nested_scale, undefined);
  assert.deepEqual(pp.bounds_px.size, [32, 32, 32]);
});

test('pixel default: one NEAREST sampler, px units', () => {
  const e = engine();
  e.run('model_create', { name: 'pbox', unwrap: false, parts: [{ type: 'box', w: 32, h: 16, d: 8, color: '#777777' }] });
  const { g } = exportGLB(e, 'pbox');
  assert.deepEqual(g.json.samplers, [{ magFilter: NEAREST, minFilter: NEAREST, wrapS: REPEAT, wrapT: REPEAT }]);
  assert.equal(g.json.asset.extras.style, undefined);
  const pos = g.json.accessors[g.json.meshes[0].primitives[0].attributes.POSITION];
  assert.deepEqual(pos.max.map((v) => +v.toFixed(4)), [0.5, 0.5, 0.125]);
});

test('help and schema document style, class, texel_density', () => {
  const t = helpText({ topic: '3d', full: true });
  assert.match(t, /SMOOTH STYLE/);
  assert.match(t, /texel_density/);
  assert.match(helpText({ topic: '3d', section: 'smooth' }), /fp_weapon/);
  const props = TOOLS.find((x) => x.name === 'art_model').inputSchema.properties;
  for (const k of ['style', 'class', 'texel_density']) assert.ok(props[k], k);
});
