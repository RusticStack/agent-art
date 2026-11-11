// Style switch (package P0.1): style "smooth" = metres (internal unit fixed at 1/32 m),
// texel_density acting on texture mapping only, LINEAR + mipmap samplers, class budgets; style
// "pixel" stays the default and unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { parseGLB, validateGLB } from '../src/gltfcheck.js';
import { styleOf, isSmooth, classSpec, CLASSES, toInternal, fromMetres, toMetres, unitsPerMetre, texelScale, partDensity, scaleLengths, classified, LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON, SETTING_LENGTHS, SETTING_NOT_LENGTH } from '../src/model/style.js';
import { BUILDERS, buildModel } from '../src/model3d.js';
import { ASSEMBLIES, expandDef } from '../src/kitparts.js';
import { damagedBuilt } from '../src/damageops.js';
import { scanParts, scanSettings, SETTINGS_SCAN } from './fixtures/length-scan.js';
import { texResolver } from '../src/modelops.js';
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
/** Geometry fingerprint of an exported glb: sorted triangle corner positions (metres) + node TRS + animation outputs. */
function geometry(g) {
  const corners = [];
  for (const m of g.json.meshes) for (const p of m.primitives) {
    const P = g.accessor(p.attributes.POSITION), I = p.indices !== undefined ? g.accessor(p.indices) : [...Array(P.length / 3).keys()];
    for (const i of I) corners.push(`${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`);
  }
  const nodes = g.json.nodes.map((n) => JSON.stringify([n.translation, n.rotation, n.scale]));
  const anims = (g.json.animations || []).map((a) => a.samplers.map((s) => [...g.accessor(s.output)].map((v) => v.toFixed(5)).join(',')).join('|'));
  return { corners: corners.sort().join(';'), nodes: nodes.join('|'), anims: anims.join('#') };
}

test('style helpers: styleOf, classSpec, fixed units, internal conversion', () => {
  assert.equal(styleOf({}), 'pixel');
  assert.equal(styleOf({ style: 'smooth' }), 'smooth');
  assert.ok(isSmooth({ style: 'smooth' }) && !isSmooth({ style: 'pixel' }));
  for (const [n, c] of Object.entries(CLASSES)) {
    assert.ok(c.texel_density > 0 && c.triangle_budget[0] < c.triangle_budget[1], n);
    assert.ok(c.size_m[0] > 0 && c.size_m[0] < c.size_m[1], `${n}.size_m`);
    for (const k of ['crease_angle', 'bevel_width_m', 'reference_distance_m']) assert.ok(c[k] > 0, `${n}.${k}`);
  }
  const s = classSpec({ style: 'smooth', class: 'fp_weapon' });
  assert.deepEqual(Object.keys(s).slice(0, 6), ['name', 'texel_density', 'triangle_budget', 'crease_angle', 'bevel_width_m', 'reference_distance_m']);
  assert.equal(s.texel_density, 2048);
  assert.deepEqual(s.triangle_budget, [30000, 80000]);
  assert.equal(classSpec({ style: 'smooth' }).name, 'prop');
  assert.equal(classSpec({ style: 'smooth', texel_density: 300 }).texel_density, 300);
  // the internal unit is fixed (1/32 m) whatever the density; density only sets the texel scale
  assert.equal(unitsPerMetre({}), 32);
  for (const td of [64, 512, 4096]) assert.equal(unitsPerMetre({ style: 'smooth', texel_density: td }), 32);
  assert.equal(texelScale({ style: 'smooth', texel_density: 512 }), 16);
  assert.equal(texelScale({}), 1);
  assert.equal(fromMetres({ style: 'smooth', class: 'hero_prop' }, 0.5), 16);
  assert.equal(toMetres({ style: 'smooth', class: 'hero_prop' }, 16), 0.5);
  const d = { style: 'smooth', texel_density: 100, grid: 2, parts: [{ type: 'box', w: 0.3, h: 0.2, d: 1, at: [1, 0, 0], segments: 7 }, { type: 'cylinder', r: 0.1, radius: 0.2, h: 1, segments: 16, rotate: [90, 0, 0] }, { type: 'hull', plan: [[0, 0.5], [1, 0.25]], inset: 0.5, shell: 0.25 }, { type: 'engine', r: 0.25, len: 1.5 }, { type: 'stairs', step_h: 0.25, step_d: 0.5 }, { type: 'truss', l: 2 }, { type: 'tube', radius: 0.5, radius_end: 0.25, from: [0, 0, 0], to: [1, 0, 0] }, { type: 'pillar', cap_h: 0.5 }, { type: 'extrude', canvas: 'x', depth: 0.5, min_depth: 0.25 }, { type: 'lathe', canvas: 'x', simplify: 0.5 }, { type: 'extrude', canvas: 'x', depth: 0.5, px_size: 0.01 }] };
  const I = toInternal(d);
  assert.deepEqual([I.parts[0].w, I.parts[0].h, I.parts[0].d, I.parts[0].segments], [9.6, 6.4, 32, 7]);
  assert.deepEqual(I.parts[0].at, [32, 0, 0]);
  assert.deepEqual([I.parts[1].r, I.parts[1].radius, I.parts[1].segments, I.parts[1].rotate[0]], [3.2, 6.4, 16, 90]);
  assert.deepEqual(I.parts[2].plan, [[0, 16], [1, 8]], 'hull plan: t stays, half width converts');
  assert.deepEqual([I.parts[2].inset, I.parts[2].shell], [16, 8]);
  assert.deepEqual([I.parts[3].r, I.parts[3].len], [8, 48], 'assemblies convert too');
  assert.deepEqual([I.parts[4].step_h, I.parts[4].step_d, I.parts[5].l, I.parts[6].radius, I.parts[6].radius_end, I.parts[7].cap_h], [8, 16, 64, 16, 8, 16]);
  assert.deepEqual([I.parts[8].depth, I.parts[8].min_depth, I.parts[9].simplify], [16, 8, 16], 'canvas px = 1/32 m by default');
  assert.deepEqual([I.parts[10].depth, I.parts[10]._canvas_scale, I.parts[10].px_size], [50, 0.32, undefined], 'px_size: metres per canvas px');
  assert.equal(I.grid, 64);
  assert.equal(I.scale, 32);
  assert.equal(toInternal(I), I, 'idempotent');
  assert.equal(d.parts[0].w, 0.3, 'stored definition untouched');
  assert.deepEqual(scaleLengths({ parts: [{ type: 'box', w: 32, at: [64, 0, 0] }] }, 1 / 32).parts[0], { type: 'box', w: 1, at: [2, 0, 0] }, 'px -> metres');
  assert.equal(partDensity({ type: 'box', density: 2 }), 2);
  assert.equal(partDensity({ type: 'greeble', density: 0.4 }), 1, 'greeble density is coverage');
});

test('every option a builder or assembly reads is classified as length or not length', () => {
  // a new numeric option must be added to LENGTHS (converted from metres in smooth) or to
  // NOT_LENGTH (counts, degrees, factors, ...) in src/model/style.js: no silent unconverted length
  const e = engine();
  e.run('create', { name: 'prof', width: 8, height: 16 });
  e.run('draw', { canvas: 'prof', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 16, color: '#777777' }] });
  const ctx = { tex: texResolver(e), getModel: () => { throw new Error('no model'); }, greebleKinds: () => ({}) };
  const seen = (base, run) => {
    const keys = new Set();
    const px = new Proxy(base, { get(t, k) { if (typeof k === 'string') keys.add(k); return t[k]; } });
    try { run(px); } catch { /* defaults may throw past the reads; the reads are what matter */ }
    return keys;
  };
  const extra = { extrude: { canvas: 'prof' }, lathe: { canvas: 'prof' }, sweep: { from: [0, 0, 0], to: [10, 0, 0] }, tube: { from: [0, 0, 0], to: [10, 0, 0] }, beam: { from: [0, 0, 0], to: [10, 0, 0] }, revolve: { profile: [[4, 0], [4, 8]] }, shape: { points: [[0, 0], [8, 0], [8, 8]] }, loft: { points: [[0, 0], [8, 0], [8, 8]] }, neon: { text: 'A' }, sign: { text: 'A' } };
  // a few variants reach options read only on other branches
  const variants = { cylinder: [{ wrap: 'repeat' }, { wrap: 'once' }], box: [{ bevel: 2 }, { taper: 0.5 }], tube: [{ path: [[0, 0, 0], [8, 0, 0], [8, 8, 0]] }, { trim: 'x:y' }], hull: [{ uv: 'fit' }], arch: [{ style: 'solid' }] };
  const missing = [];
  const check = (kind, type, keys) => { for (const k of keys) if (!classified(type, k)) missing.push(`${kind} ${type}.${k}`); };
  for (const [t, b] of Object.entries(BUILDERS)) {
    if (t === 'model' || t === 'baked') continue;
    for (const v of [{}, ...(variants[t] || [])]) check('part', t, seen({ type: t, ...(extra[t] || {}), ...v }, (px) => b(px, ctx)));
  }
  const k = { node: () => null, rig: false, grid: 32, rnd: () => 0.5, id: 'x', hullOf: () => { throw new Error('no hull'); }, surface: () => null };
  for (const [t, f] of Object.entries(ASSEMBLIES)) check('assembly', t, seen({ type: t }, (px) => f(px, { ...k, id: t })));
  assert.deepEqual(missing, [], 'classify these in LENGTHS or NOT_LENGTH (src/model/style.js)');
  // the tables do not contradict each other
  for (const [t, keys] of Object.entries(NOT_LENGTH)) for (const key of keys) assert.ok(!(LENGTHS[t] && LENGTHS[t][key] !== undefined), `${t}.${key} is in both tables`);
  // every assembly has a length table (converted, none rejected)
  for (const t of Object.keys(ASSEMBLIES)) assert.ok(LENGTHS[t], `assembly ${t} has no length table`);
});

test('density independence: the same metres definition gives the same geometry at 64, 512 and 4096 px/m', () => {
  const e = engine();
  e.run('create', { name: 'prof', width: 8, height: 16 });
  e.run('draw', { canvas: 'prof', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 16, color: '#777777' }, { op: 'rect', x: 4, y: 4, w: 2, h: 6, color: '#777777' }] });
  drawTile(e, 'tile16');
  const rig = { parts: [{ type: 'box', w: 0.1, h: 0.4, d: 0.1, name: 'arm' }, { type: 'box', w: 0.08, h: 0.3, d: 0.08, name: 'hand', parent: 'arm', at: [0, 0.4, 0] }], sockets: { tip: { part: 'hand', at: [0, 0.7, 0] } }, poses: { up: { parts: { arm: { rot: [0, 0, 30] }, hand: { at: [0.05, 0, 0] } } } }, clips: { wave: { keys: [{ t: 0, pose: 'up' }, { t: 0.5, parts: { hand: { rot: [20, 0, 0], at: [0, 0.1, 0] } } }] } } };
  const CASES = {
    box: { parts: [{ type: 'box', w: 0.4, h: 0.3, d: 0.2, bevel: 0.02, texture: 'tile16', tile: true }, { type: 'box', w: 0.4, h: 0.3, d: 0.6, taper: 0.5, at: [1, 0, 0] }, { type: 'box', w: 0.5, h: 0.5, d: 0.1, at: [2, 0, 0], insets: [{ face: 'front', rect: [0.1, 0.1, 0.2, 0.2], depth: 0.02 }] }] },
    cylinder: { parts: [{ type: 'cylinder', r: 0.1, h: 0.5, segments: 16, texture: 'tile16' }, { type: 'cone', r: 0.2, h: 0.4, at: [1, 0, 0] }, { type: 'cylinder', radius: 0.15, h: 0.2, at: [2, 0, 0] }] },
    revolve_lathe: { parts: [{ type: 'revolve', profile: [[0.1, 0], [0.15, 0.2], [0.05, 0.4]] }, { type: 'lathe', canvas: 'prof', simplify: 0.02, at: [1, 0, 0] }, { type: 'lathe', canvas: 'prof', px_size: 0.01, at: [2, 0, 0] }] },
    shape_loft_extrude: { parts: [{ type: 'shape', points: [[0, 0], [0.5, 0], [0.5, 0.3], [0, 0.4]], d: 0.1 }, { type: 'loft', points: [[0, 0], [0.5, 0], [0.5, 0.3]], d: 0.3, at: [1, 0, 0] }, { type: 'extrude', canvas: 'prof', depth: 0.05, at: [2, 0, 0] }, { type: 'extrude', canvas: 'prof', depth: 0.05, px_size: 0.005, at: [3, 0, 0] }] },
    sweep: { parts: [{ type: 'tube', path: [[0, 0, 0], [0.5, 0.2, 0], [1, 0, 0.3]], r: 0.03, texture: 'tile16' }, { type: 'sweep', from: [0, 1, 0], to: [1, 1, 0], sag: 0.2, radius: 0.02, radius_end: 0.01 }] },
    hull: { parts: [{ type: 'hull', length: 4, width: 1.2, height: 0.8, plan: [[0, 0.4], [1, 0.1]] }] },
    arch_stairs_roof_wedge: { parts: [{ type: 'arch', span: 1, spring: 0.5, border: 0.1, d: 0.3 }, { type: 'stairs', steps: 4, rise: 0.2, run: 0.25, w: 1, at: [2, 0, 0] }, { type: 'roof', w: 2, d: 2, h: 0.8, at: [5, 0, 0] }, { type: 'wedge', w: 1, h: 0.5, d: 1, top_w: 0.5, at: [8, 0, 0] }] },
    wing_panel: { parts: [{ type: 'wing_panel', span: 2, root: 1, tip: 0.4, sweep: 0.3, thick: 0.1 }] },
    greeble: { parts: [{ type: 'greeble', w: 1.2, d: 1.0, seed: 3, size: [0.1, 0.3], height: [0.02, 0.1] }] },
    decal_light: { parts: [{ type: 'decal', text: 'AB', px: 0.01 }, { type: 'light', range: 4, bulb: 0.05, at: [0, 1, 0] }] },
    array_mirror_boolean: { parts: [{ type: 'box', w: 0.1, h: 0.1, d: 0.1, at: [2, 0, 0], array: { count: 3, step: [0, 0.2, 0] }, mirror: 'x' }, { type: 'box', w: 1, h: 1, d: 1, id: 'a' }, { type: 'cylinder', r: 0.2, h: 2, at: [0, -0.5, 0], boolean: 'subtract', target: 'a' }] },
    assemblies: { parts: [{ type: 'engine', r: 0.3, len: 1.2 }, { type: 'wing', span: 3, root: 1.5, thick: 0.1, at: [0, 0, 3] }, { type: 'landing_gear', h: 0.8, r: 0.05, at: [0, 0, -3] }, { type: 'cargo_door', w: 1.5, d: 2, thick: 0.05, at: [5, 0, 0] }] },
    rig: rig,
  };
  for (const [name, def] of Object.entries(CASES)) {
    const runs = [64, 512, 4096].map((td) => {
      const n = `${name}_${td}`;
      const r = e.run('model_create', { name: n, style: 'smooth', texel_density: td, unwrap: false, ...def });
      return { r, geo: geometry(exportGLB(e, n).g) };
    });
    for (const x of runs.slice(1)) {
      assert.equal(x.r.triangles, runs[0].r.triangles, `${name}: triangles`);
      assert.deepEqual(x.r.size_m, runs[0].r.size_m, `${name}: size`);
      assert.equal(x.geo.corners, runs[0].geo.corners, `${name}: positions`);
      assert.equal(x.geo.nodes, runs[0].geo.nodes, `${name}: nodes`);
      assert.equal(x.geo.anims, runs[0].geo.anims, `${name}: animation`);
    }
  }
  // the reviewer's case: an engine {r:0.3, len:1.2} is about 1.2 m long, not 2.5 cm
  const eng = e.run('model_info', { name: 'assemblies_512' });
  assert.ok(eng.size_m[0] > 3, JSON.stringify(eng.size_m));
  const solo = e.run('model_create', { name: 'eng', style: 'smooth', unwrap: false, parts: [{ type: 'engine', r: 0.3, len: 1.2 }] });
  assert.ok(solo.size_m[2] >= 1.2 && solo.size_m[2] < 2, JSON.stringify(solo.size_m));
  assert.ok(Math.abs(solo.size_m[0] - 0.65) < 0.1, JSON.stringify(solo.size_m));
});

test('default sizes do not depend on texel_density (pixel default real size: a default box is 0.5 m)', () => {
  const e = engine();
  for (const [type, want] of [['box', [0.5, 0.5, 0.5]], ['cylinder', [0.5, 0.5, 0.5]], ['hull', [3, 1.5, 10]], ['greeble', null], ['wing_panel', null], ['stairs', null]]) {
    const sizes = [64, 512, 4096].map((td) => e.run('model_create', { name: `d_${type}_${td}`, style: 'smooth', texel_density: td, unwrap: false, parts: [{ type, seed: 3 }] }).size_m);
    for (const s of sizes) assert.deepEqual(s, sizes[0], `${type}: ${JSON.stringify(sizes)}`);
    if (want) assert.deepEqual(sizes[0], want, type);
  }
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
  assert.equal(meta.units.texel_density, 300);
  assert.match(meta.materials_note, /LINEAR_MIPMAP_LINEAR/);
});

test('UV density stays within 2 % at two densities: box, cylinder, tiled texture, atlas', () => {
  const e = engine();
  drawTile(e, 'tile16');
  for (const td of [128, 1024]) {
    const cases = [['box', { type: 'box', w: 0.5, h: 0.25, d: 1, texture: 'tile16', tile: true }, false], ['cyl', { type: 'cylinder', r: 0.2, h: 0.6, segments: 24, texture: 'tile16' }, false], ['tube', { type: 'tube', from: [0, 0, 0], to: [1, 0, 0], r: 0.1, sides: 12, texture: 'tile16' }, false], ['atlas', { type: 'box', w: 0.5, h: 0.25, d: 1, color: '#887766' }, true]];
    for (const [k, part, atlas] of cases) {
      const n = `uv_${k}_${td}`;
      e.run('model_create', { name: n, style: 'smooth', texel_density: td, ...(atlas ? {} : { unwrap: false }), parts: [part] });
      const { g } = exportGLB(e, n);
      let checked = 0;
      for (const prim of g.json.meshes[0].primitives) {
        const { out } = densities(g, prim);
        for (const [du, dv] of out) { checked++; assert.ok(Math.abs(du / td - 1) < 0.02 && Math.abs(dv / td - 1) < 0.02, `${k} at ${td}: ${du} ${dv}`); }
      }
      assert.ok(checked >= 8, `${k}: ${checked} triangles checked`);
    }
  }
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

test('size sanity: a smooth model implausibly large or small for its class warns with a fix', () => {
  const e = engine();
  // pixel numbers typed into a smooth prop: a 32 x 16 x 64 m "crate"
  const big = e.run('model_create', { name: 'big', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 32, h: 16, d: 64, color: '#777777' }] });
  assert.ok(big.warnings.some((w) => /implausible for class prop/.test(w) && /divide them by 32/.test(w)), JSON.stringify(big.warnings));
  const tiny = e.run('model_create', { name: 'tiny', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 0.003, h: 0.002, d: 0.003, color: '#777777' }] });
  assert.ok(tiny.warnings.some((w) => /implausibly small for class prop/.test(w)), JSON.stringify(tiny.warnings));
  const ok = e.run('model_create', { name: 'ok', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#777777' }] });
  assert.ok(!(ok.warnings || []).some((w) => /implausib/.test(w)));
  const ship = e.run('model_create', { name: 'ship', style: 'smooth', class: 'vehicle_large', unwrap: false, parts: [{ type: 'box', w: 20, h: 8, d: 60, color: '#777777' }] });
  assert.ok(!(ship.warnings || []).some((w) => /implausib/.test(w)), 'a 60 m dropship is fine');
});

test('morph set values are metres: a 0.4 m box set to w 1.0 gives a 0.3 m delta at any density', () => {
  const e = engine();
  for (const td of [64, 512]) {
    const n = `mo${td}`;
    e.run('model_create', { name: n, style: 'smooth', texel_density: td, unwrap: false, morphs: { wide: { set: { 0: { w: 1.0 } } } }, parts: [{ type: 'box', w: 0.4, h: 0.3, d: 0.2, color: '#777777' }] });
    const { g } = exportGLB(e, n);
    let mx = 0;
    for (const m of g.json.meshes) for (const pr of m.primitives) for (const t of pr.targets || []) { const P = g.accessor(t.POSITION); for (let i = 0; i < P.length; i += 3) mx = Math.max(mx, Math.abs(P[i])); }
    assert.ok(Math.abs(mx - 0.3) < 1e-4, `td ${td}: delta ${mx}`);
  }
});

test('preview / render parts offsets are metres: the same as the stored pose', () => {
  const e = engine();
  e.run('model_create', { name: 'pv', style: 'smooth', texel_density: 512, unwrap: false, parts: [{ type: 'box', name: 'base', w: 0.4, h: 0.2, d: 0.4, color: '#777777' }, { type: 'box', name: 'arm', parent: 'base', w: 0.05, h: 0.5, d: 0.05, at: [0.1, 0.2, 0], color: '#aa3333' }], poses: { up: { parts: { arm: { at: [0, 0.3, 0] } } } } });
  const img = (a) => e.run('model_preview', { name: 'pv', view: 'front', size: 128, ...a }).image;
  const pose = img({ pose: 'up' }), adhoc = img({ parts: { arm: { at: [0, 0.3, 0] } } }), rest = img({});
  assert.ok(Buffer.compare(pose, adhoc) === 0, 'parts offset == stored pose');
  assert.ok(Buffer.compare(adhoc, rest) !== 0, 'the offset moves the arm');
  // render: the same, through the anchors of a socket on the moved node
  e.run('model_update', { name: 'pv', sockets: { tip: { part: 'arm', at: [0.1, 0.7, 0] } } });
  e.run('model_render', { name: 'pv', canvas: 'rp', size: [32, 32], pose: 'up' });
  e.run('model_render', { name: 'pv', canvas: 'ra', size: [32, 32], parts: { arm: { at: [0, 0.3, 0] } } });
  assert.deepEqual(Object.values(e.get('ra').meta.anchors), Object.values(e.get('rp').meta.anchors));
  assert.ok(Buffer.compare(Buffer.from(e.get('ra').frameData(0)), Buffer.from(e.get('rp').frameData(0))) === 0, 'same frame');
});

test('rig summary reports joints and sockets in metres', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'rg', style: 'smooth', texel_density: 1024, unwrap: false, origin: 'parts', parts: [{ type: 'box', name: 'base', w: 0.4, h: 0.2, d: 0.4, color: '#777777' }, { type: 'box', name: 'arm', parent: 'base', w: 0.05, h: 0.5, d: 0.05, at: [0.1, 0.2, 0], pivot: [0, 0, 0], color: '#aa3333' }], sockets: { tip: { part: 'arm', at: [0.1, 0.7, 0] } } });
  assert.equal(r.rig.units, 'metres');
  const arm = r.rig.nodes.find((n) => n.name === 'arm');
  assert.deepEqual(arm.joint, [0.1, 0.2, 0]);
  assert.deepEqual(r.rig.sockets[0].at, [0.1, 0.7, 0]);
  assert.equal(e.run('model_info', { name: 'rg' }).rig.units, 'metres');
  // pixel: px as before, no units field
  const p = e.run('model_create', { name: 'prg', unwrap: false, origin: 'parts', parts: [{ type: 'box', name: 'base', w: 8, h: 4, d: 8, color: '#777777' }, { type: 'box', name: 'arm', parent: 'base', w: 2, h: 16, d: 2, at: [3, 4, 0], color: '#aa3333' }] });
  assert.equal(p.rig.units, undefined);
  assert.deepEqual(p.rig.nodes.find((n) => n.name === 'arm').joint, [3, 4, 0]);
});

test('hold on a smooth weapon + arms pair: same solve as the pixel pair; baked clips saved in metres', () => {
  const e = engine();
  e.run('model_create', { name: 'arms', template: 'fp_arms' });
  e.run('model_create', { name: 'gun', template: 'fp_rifle', weapon: { attach: [] } });
  const rd = (n) => JSON.parse(fs.readFileSync(path.join(e.home, 'models', `${n}.json`), 'utf8'));
  // the same models restated in metres (px / 32)
  const toSmooth = (d, name) => {
    const m = scaleLengths(d, 1 / 32), out = { name, style: 'smooth', class: 'fp_weapon', unwrap: false };
    for (const f of ['parts', 'sockets', 'poses', 'clips', 'weapon', 'arms', 'origin']) if (m[f] !== undefined) out[f] = m[f];
    return out;
  };
  e.run('model_create', toSmooth(rd('arms'), 'sarms'));
  e.run('model_create', toSmooth(rd('gun'), 'sgun'));
  const pc = e.run('model_check', { name: 'arms', hold: { weapon: 'gun' } });
  const sc = e.run('model_check', { name: 'sarms', hold: { weapon: 'sgun' } });
  assert.equal(sc.pass, true, sc.summary);
  assert.equal(sc.frames_checked, pc.frames_checked);
  assert.deepEqual(sc.worst, pc.worst, 'identical solve in internal units');
  assert.equal(sc.worst_m.hand_grip, +(pc.worst.hand_grip / 32).toFixed(6));
  // render with hold (gun side) passes
  assert.equal(e.run('model_render', { name: 'sgun', canvas: 'sh', size: [32, 24], camera: 'fp', hold: { arms: 'sarms', carry: 'aim' } }).hold.pass, true);
  // animate {hold}: arms clip + carried gun clip, saved in metres (= the pixel clip / 32)
  const pa = e.run('model_animate', { name: 'arms', clip: 'reload_empty', hold: { weapon: 'gun', carry: 'reload', fps: 10, bake_weapon: 'held' } });
  const sa = e.run('model_animate', { name: 'sarms', clip: 'reload_empty', hold: { weapon: 'sgun', carry: 'reload', fps: 10, bake_weapon: 'held' } });
  assert.equal(sa.held.pass, true);
  assert.equal(sa.keys, pa.keys);
  const pk = rd('gun').clips.held.keys, sk = rd('sgun').clips.held.keys;
  assert.equal(sk.length, pk.length);
  for (const [i, key] of pk.entries()) for (const [n, o] of Object.entries(key.parts)) {
    assert.deepEqual(sk[i].parts[n].rot, o.rot);
    if (o.at) o.at.forEach((v, c) => assert.ok(Math.abs(sk[i].parts[n].at[c] - v / 32) < 1e-6, `${n} key ${i}: ${sk[i].parts[n].at} vs ${o.at}`));
  }
  assert.deepEqual(rd('sarms').clips.reload_empty.keys.map((k) => k.parts), rd('arms').clips.reload_empty.keys.map((k) => k.parts), 'arms keys are rotations only');
  // the baked clips played back keep the hands on the grips
  const c = e.run('model_check', { name: 'sarms', hold: { weapon: 'sgun', carry: 'reload', clip: 'reload_empty' }, frames: 6 });
  assert.equal(c.pass, true, c.summary);
});

test('round trip create -> info -> update -> export keeps style, class and density; smooth -> pixel -> smooth', () => {
  const e = engine();
  e.run('model_create', { name: 'rt', style: 'smooth', class: 'hero_prop', texel_density: 700, parts: [{ type: 'box', w: 0.4, h: 0.3, d: 0.2, color: '#606a70', density: 2, name: 'body' }, { type: 'cylinder', r: 0.05, h: 0.1, at: [0, 0.3, 0], color: '#303030' }] });
  let info = e.run('model_info', { name: 'rt' });
  assert.equal(info.options.style, 'smooth');
  assert.equal(info.options.class, 'hero_prop');
  assert.equal(info.options.texel_density, 700);
  assert.equal(info.options.scale, undefined, 'smooth stores no scale');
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
  // validation with a fix (the bad value is echoed)
  assert.throws(() => e.run('model_update', { name: 'rt', class: 'spaceship' }), /class must be one of fp_weapon, hero_prop/);
  assert.throws(() => e.run('model_update', { name: 'rt', texel_density: 4 }), /texel_density must be a number 16\.\.8192 px per metre \(got 4;/);
  assert.throws(() => e.run('model_update', { name: 'rt', texel_density: 'abc' }), /\(got "abc";/);
  assert.throws(() => e.run('model_update', { name: 'rt', set: { body: { density: -1 } } }), /density must be a texel density weight/);
  assert.throws(() => e.run('model_update', { name: 'rt', scale: 999 }), /scale is not set in style:"smooth"/);
  assert.throws(() => e.run('model_export', { name: 'rt', path: path.join(tmp(), 'x.glb'), scale: 16 }), /export scale is fixed in style:"smooth"/);
  assert.throws(() => e.run('model_create', { name: 'tpl', style: 'smooth', template: 'fighter' }), /built in px/);
  // smooth -> pixel: class / texel_density dropped with notes, part density dropped with a note, no scale left
  const toPx = e.run('model_update', { name: 'rt', style: 'pixel' });
  assert.equal(toPx.style, 'pixel');
  assert.ok(toPx.style_notes.some((n) => /class applies to style:"smooth" only/.test(n)));
  assert.ok(toPx.style_notes.some((n) => /density \(texel density weight\) applies to style:"smooth" only/.test(n)), JSON.stringify(toPx.style_notes));
  assert.ok(toPx.style_notes.some((n) => /style changed smooth -> pixel/.test(n)));
  const pxDef = JSON.parse(fs.readFileSync(path.join(e.home, 'models', 'rt.json'), 'utf8'));
  for (const k of ['style', 'class', 'texel_density', 'scale']) assert.equal(pxDef[k], undefined, k);
  assert.equal(pxDef.parts[0].density, undefined);
  assert.equal(pxDef.parts[0].w, 0.5, 'sizes are not converted');
  // ... and back to smooth: the class default density, the same metres
  const back = e.run('model_update', { name: 'rt', style: 'smooth', class: 'hero_prop' });
  assert.equal(back.style, 'smooth');
  assert.equal(back.texel_density, 1024);
  assert.deepEqual(back.size_m, [0.5, 0.4, 0.2]);
  assert.ok(back.style_notes.some((n) => /style changed pixel -> smooth/.test(n)));
  // pixel models ignore the smooth-only keys, with a note
  const p = e.run('model_create', { name: 'px', class: 'prop', parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#777777', density: 2 }] });
  assert.ok(p.style_notes.some((n) => /class applies to style:"smooth"/.test(n)));
  assert.ok(p.style_notes.some((n) => /part 0: density/.test(n)));
  const pinfo = e.run('model_info', { name: 'px' });
  assert.equal(pinfo.options.class, undefined);
  assert.equal(pinfo.parts_def[0].density, undefined);
});

test('mixed styles: smooth and default pixel nest 1:1; other pixel scales go through metres', () => {
  const e = engine();
  // pixel crate: 32 px = 1 m at the default 32 px per unit, the same unit as smooth
  e.run('model_create', { name: 'pxcrate', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a6a3a' }] });
  const s = e.run('model_create', { name: 'scene', style: 'smooth', unwrap: false, parts: [{ type: 'model', model: 'pxcrate' }, { type: 'box', w: 0.5, h: 0.5, d: 0.5, at: [2, 0, 0], color: '#555555' }] });
  assert.equal(s.parts[0].nested_scale, undefined, 'same unit: no scaling');
  assert.deepEqual(s.size_m, [2.75, 1, 1]);
  // a pixel model at 16 px per unit: 16 px = 1 m, scaled x2 into the smooth model
  e.run('model_create', { name: 'px16', scale: 16, unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#8a6a3a' }] });
  const s16 = e.run('model_create', { name: 'scene16', style: 'smooth', unwrap: false, parts: [{ type: 'model', model: 'px16' }] });
  assert.ok(s16.parts[0].nested_scale, 'the placed pixel model reports its scale');
  assert.deepEqual(s16.size_m, [1, 1, 1]);
  // smooth inside pixel: a 1 m smooth box = 32 px
  e.run('model_create', { name: 'smb', style: 'smooth', unwrap: false, parts: [{ type: 'box', w: 1, h: 0.5, d: 1, color: '#555555' }] });
  const p = e.run('model_create', { name: 'pxscene', unwrap: false, parts: [{ type: 'model', model: 'smb' }] });
  assert.deepEqual(p.bounds_px.size, [32, 16, 32]);
  // smooth inside smooth at another density: same metres
  e.run('model_create', { name: 'inner', style: 'smooth', texel_density: 2048, unwrap: false, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#555555' }] });
  const o = e.run('model_create', { name: 'outer', style: 'smooth', texel_density: 128, unwrap: false, parts: [{ type: 'model', model: 'inner', at: [1, 0, 0] }, { type: 'box', w: 0.1, h: 0.1, d: 0.1, color: '#777777' }] });
  assert.deepEqual(o.size_m, [1.3, 0.5, 0.5]);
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
  const sec = helpText({ topic: '3d', section: 'smooth' });
  assert.match(sec, /fp_weapon/);
  assert.match(sec, /px_size/);
  assert.match(sec, /1\/32 m/);
  const props = TOOLS.find((x) => x.name === 'art_model').inputSchema.properties;
  for (const k of ['style', 'class', 'texel_density']) assert.ok(props[k], k);
});

// ---------- round 3: every agent-typed length in smooth is metres ----------
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
/** Texels per metre along u of every triangle of each non-overlay group of a built (internal units) mesh, by texture name. */
function groupDensities(mesh) {
  const out = {};
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (let i = 0; i < g.idx.length; i += 3) {
      const [a, b, c] = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
      const p = (v) => [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], uv = (v) => [g.uv[v * 2] * g.tex.width, g.uv[v * 2 + 1] * g.tex.height];
      const e1 = p(b).map((v, k) => v - p(a)[k]), e2 = p(c).map((v, k) => v - p(a)[k]);
      const t1 = uv(b).map((v, k) => v - uv(a)[k]), t2 = uv(c).map((v, k) => v - uv(a)[k]);
      const det = t1[0] * t2[1] - t1[1] * t2[0];
      if (Math.abs(det) < 1e-9) continue;
      (out[g.tex.name] || (out[g.tex.name] = [])).push(32 / Math.hypot(...e1.map((v, k) => (v * t2[1] - e2[k] * t1[1]) / det)));
    }
  }
  return out;
}
const stored = (e, name) => JSON.parse(fs.readFileSync(path.join(e.home, 'models', `${name}.json`), 'utf8'));

test('static scan: every option read by builders, assemblies, settings and action args is classified', () => {
  // parses the sources (every branch, nested reads, destructuring, helpers the args object is passed to)
  const T = { LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON, SETTING_LENGTHS, SETTING_NOT_LENGTH };
  const flags = [...scanParts(BUILDERS, T, 'part'), ...scanParts(ASSEMBLIES, T, 'assembly'), ...scanSettings(SETTINGS_SCAN, T)];
  assert.deepEqual(flags, [], 'classify these in LENGTHS / SETTING_LENGTHS (metres, converted) or NOT_LENGTH / SETTING_NOT_LENGTH (src/model/style.js)');
  for (const [s, keys] of Object.entries(SETTING_NOT_LENGTH)) for (const k of keys) assert.ok(!(SETTING_LENGTHS[s] && SETTING_LENGTHS[s][k] !== undefined), `${s}.${k} is in both tables`);
  // the scan bites: knock lengths out of the tables and it names each of them
  const drop = (tbl, key, k) => ({ ...tbl, [key]: Object.fromEntries(Object.entries(tbl[key]).filter(([x]) => x !== k)) });
  let L2 = LENGTHS;
  for (const [t, k] of [['wing', 'pod_r'], ['room', 'cell'], ['box', 'simplify']]) L2 = drop(L2, t, k);
  let S2 = SETTING_LENGTHS;
  for (const [s, k] of [['skeleton.bone', 'head'], ['skeleton.offset', 'at'], ['skeleton.socket', 'at'], ['skeleton.key.ik', 'target'], ['skeleton.plant', 'threshold'], ['skeleton', 'height'], ['skin', 'blend'], ['skin.region', 'sphere'], ['skin.sculpt', 'move'], ['damage.region', 'r'], ['export.probes', 'spacing'], ['export.lightmap', 'texel'], ['export.bake_ao', 'distance'], ['export.proxy', 'cell'], ['generate.interior', 'cell']]) S2 = drop(S2, s, k);
  const T2 = { ...T, LENGTHS: L2, SETTING_LENGTHS: S2 };
  const got = [...scanParts(ASSEMBLIES, T2, 'assembly'), ...scanParts(BUILDERS, T2, 'part'), ...scanSettings(SETTINGS_SCAN, T2)].join('\n');
  for (const k of ['wing.pod_r', 'room.cell', 'box.simplify', 'skeleton.bone.head', 'skeleton.offset.at', 'skeleton.socket.at', 'skeleton.key.ik.target', 'skeleton.plant.threshold', 'skeleton.height', 'skin.blend', 'skin.region.sphere', 'skin.sculpt.move', 'damage.region.r', 'export.probes.spacing', 'export.lightmap.texel', 'export.bake_ao.distance', 'export.proxy.cell', 'generate.interior.cell']) assert.ok(got.includes(k), `scan misses ${k}:\n${got}`);
});

test('generate interior on a smooth 12 x 8 x 40 m hull: everything it writes is metres', () => {
  const e = engine();
  e.run('model_create', { name: 'ship', style: 'smooth', class: 'vehicle_large', unwrap: false, parts: [{ type: 'hull', id: 'hull', length: 40, width: 12, height: 8, shell: 0.15 }] });
  const r = e.run('model_generate', { kind: 'interior', name: 'ship_int', hull: 'ship', seed: 2 });
  assert.ok(r.rooms.length >= 3);
  const ship = e.run('model_info', { name: 'ship' }), inner = e.run('model_info', { name: 'ship_int' });
  for (const [k, lim] of [[0, 12], [1, 8], [2, 40]]) {
    assert.ok(ship.size_m[k] <= lim + 0.1, `merged ship stays the hull's size: ${ship.size_m}`);
    assert.ok(inner.size_m[k] <= lim, `interior inside the hull: ${inner.size_m}`);
  }
  assert.ok(inner.size_m[2] > 20, `interior fills the hull: ${inner.size_m}`);
  assert.equal(inner.options.style, 'smooth');
  assert.equal(inner.options.class, 'vehicle_large');
  // a deck height in metres
  e.run('model_generate', { kind: 'interior', name: 'ship_int', hull: 'ship', seed: 2, deck_h: 2.5, overwrite: true, merge: false });
  assert.ok(stored(e, 'ship_int').parts.some((p) => p.type === 'engine_room' && Math.abs(p.h - 2.5) < 1e-9), 'deck_h 2.5 m stored as 2.5');
  e.run('model_walk_check', { name: 'ship' });
});

test('skeleton, skin and bone animation in metres: joints 1 m apart, a 0.5 m bone offset moves 0.5 m', () => {
  const e = engine();
  e.run('model_create', { name: 'col', style: 'smooth', class: 'character', unwrap: false, parts: [{ type: 'box', w: 0.3, h: 2, d: 0.3, at: [0, 1, 0], texture: '#888888' }] });
  e.run('model_skeleton', { name: 'col', skeleton: { bones: { a: { head: [0, 0, 0] }, b: { parent: 'a', head: [0, 1, 0] }, c: { parent: 'b', head: [0, 2, 0], tail: [0, 2.2, 0] } }, sockets: { top: { bone: 'c', at: [0, 2.1, 0] } }, cable: { r: 0.03 } } });
  const sk = stored(e, 'col');
  assert.deepEqual(sk.skeleton.bones.b.head, [0, 1, 0], 'stored in metres');
  assert.deepEqual(sk.skeleton.sockets.top.at, [0, 2.1, 0]);
  const cable = sk.parts.find((p) => p.id === 'cable');
  assert.ok(Math.abs(cable.r - 0.03) < 1e-9 && cable.path.every((q) => Math.abs(q[1]) <= 2.2 + 1e-6), `cable in metres: ${JSON.stringify(cable)}`);
  e.run('model_skin', { name: 'col', skin: { method: 'heat', blend: 0.05, paint: [{ bone: 'c', region: { sphere: [0, 2, 0, 0.25] }, weight: 1 }], shapes: { bulge: { sculpt: [{ sphere: [0, 1, 0, 0.3], inflate: 0.05 }] } } } });
  e.run('model_animate', { name: 'col', clip: 'slide', keys: [{ t: 0, bones: { b: { at: [0.5, 0, 0] } } }, { t: 1, bones: { b: { at: [0.5, 0, 0] } } }] });
  assert.deepEqual(stored(e, 'col').skeleton.clips.slide.keys[0].bones.b.at, [0.5, 0, 0]);
  const { g, r } = exportGLB(e, 'col');
  const node = (n) => g.json.nodes.find((x) => x.name === n);
  assert.deepEqual(node('b').translation, [0, 1, 0], 'joint b 1 m above a');
  assert.deepEqual(node('c').translation, [0, 1, 0], 'joint c 1 m above b');
  let moved = null;
  for (const an of g.json.animations) for (const ch of an.channels) if (g.json.nodes[ch.target.node].name === 'b' && ch.target.path === 'translation') moved = [...g.accessor(an.samplers[ch.sampler].output)].slice(0, 3);
  assert.deepEqual(moved.map((v) => +v.toFixed(6)), [0.5, 1, 0], 'bone offset 0.5 m');
  // the inflate shape (0.05 m) moves vertices by up to 5 cm (soft sphere falloff; px would give < 2 mm)
  const prim = g.json.meshes.flatMap((m) => m.primitives).find((p) => p.targets);
  const D = g.accessor(prim.targets[0].POSITION);
  let maxD = 0;
  for (let i = 0; i < D.length; i += 3) maxD = Math.max(maxD, Math.hypot(D[i], D[i + 1], D[i + 2]));
  assert.ok(maxD > 0.005 && maxD <= 0.0501, `sculpt inflate 0.05 m: ${maxD}`);
  assert.ok(r.skin);
  // a template fitted to a 2 m model is stored in metres: the pixel twin's bones / 32
  e.run('model_create', { name: 'hum', style: 'smooth', class: 'character', unwrap: false, parts: [{ type: 'box', w: 0.5, h: 2, d: 0.3, at: [0, 1, 0], texture: '#888888' }] });
  e.run('model_create', { name: 'hpx', unwrap: false, parts: [{ type: 'box', w: 16, h: 64, d: 9.6, at: [0, 32, 0], texture: '#888888' }] });
  for (const n of ['hum', 'hpx']) e.run('model_skeleton', { name: n, skeleton: { template: 'humanoid', fit: true } });
  const bs = stored(e, 'hum').skeleton.bones, bp = stored(e, 'hpx').skeleton.bones;
  for (const [k, b] of Object.entries(bp)) assert.deepEqual(bs[k].head.map((v) => +v.toFixed(4)), b.head.map((v) => +(v / 32).toFixed(4)), k);
});

test('damage regions are metres (r 0.25 m = r 8 px); damage and fracture cut faces map at the texel density', () => {
  const e = engine();
  e.run('create', { name: 'hull', width: 16 });
  e.run('draw', { canvas: 'hull', commands: [{ op: 'noise', colors: ['#5b626d', '#626974', '#686f7a'], scale: 3, seed: 3 }] });
  e.run('create', { name: 'tile', width: 8 });
  e.run('draw', { canvas: 'tile', commands: [{ op: 'noise', colors: ['#aa3333', '#33aa33'], scale: 2, seed: 1 }] });
  const PX = { name: 'panel', origin: 'bottom', parts: [{ type: 'box', id: 'plate', w: 64, h: 32, d: 6, texture: 'hull' }, { type: 'box', id: 'hatch', w: 16, h: 12, d: 1.5, at: [-16, 10, 3.75], texture: 'hull' }, { type: 'cylinder', id: 'pipe', r: 1, h: 56, rotate: [0, 0, 90], at: [0, 26, 4.5], color: '#b08a4a' }] };
  const tex = texResolver(e);
  const state = (def, damage) => { const x = expandDef({ ...def, damage }); return damagedBuilt(x, buildModel(x, { tex, getModel: () => null }), 'wrecked').mesh; };
  // regions: the smooth twin (metres) damages exactly like the pixel model (px)
  const reg = (k) => ({ kind: 'hull', seed: 11, states: [{ name: 'wrecked', amount: 1, regions: [{ at: [8 * k, 16 * k, 3 * k], r: 8 * k, amount: 3 }, 'pipe'] }] });
  const px = state(PX, reg(1)), sm = state({ ...scaleLengths(PX, 1 / 32), style: 'smooth', texel_density: 32 }, reg(1 / 32));
  assert.equal(sm.triangles, px.triangles);
  const b0 = px.bounds(), b1 = sm.bounds();
  for (const k of [0, 1, 2]) assert.ok(Math.abs(b0.min[k] - b1.min[k]) < 1e-6 && Math.abs(b0.max[k] - b1.max[k]) < 1e-6, 'same damaged shape');
  // cut faces (breach walls, debris boxes): the model's density, not 32 px/m
  for (const td of [64, 512]) {
    const d = groupDensities(state({ ...scaleLengths(PX, 1 / 32), style: 'smooth', texel_density: td }, { kind: 'hull', seed: 11, inner: 'tile', states: ['wrecked'] }));
    const cut = Object.entries(d).filter(([n]) => /^dmg_/.test(n));
    assert.ok(cut.length >= 2, Object.keys(d).join(', '));
    // breach walls (inner texture) and frame boxes: exactly the density; wires (sweeps) wrap a whole number of repeats (within 10 %)
    for (const [n, v] of cut) assert.ok(Math.abs(median(v) / td - 1) < (/^dmg_(tile|555a63)$/.test(n) ? 0.03 : 0.1), `${n} at ${td}: ${median(v)} px/m`);
    assert.ok(d.dmg_tile && d.dmg_555a63, Object.keys(d).join(', '));
  }
  // fracture chunks: inside faces at 512 px/m in the exported damage glb
  e.run('model_create', { name: 'slab', style: 'smooth', texel_density: 512, unwrap: false, origin: 'bottom', parts: [{ type: 'box', id: 'plate', w: 2, h: 1, d: 0.2, texture: 'hull' }] });
  e.run('model_fracture', { name: 'slab', parts: [{ part: 'plate', pieces: 4, inside: 'tile' }] });
  const { r } = exportGLB(e, 'slab');
  const g = parseGLB(fs.readFileSync(path.join(path.dirname(r.file), 'slab.damage.glb')));
  let n = 0;
  for (const m of g.json.meshes) for (const p of m.primitives) {
    if (!g.json.materials[p.material].pbrMetallicRoughness.baseColorTexture) continue;
    const d = densities(g, p);
    if (d.W !== 8 || !d.out.length) continue;
    n++;
    for (const [u, v] of d.out) assert.ok(Math.abs(u / 512 - 1) < 0.01 && Math.abs(v / 512 - 1) < 0.01, `${m.name}: ${u}, ${v}`);
  }
  assert.ok(n >= 2, 'fracture inside faces found');
});

test('room cell is metres and not a placement; probes spacing is metres', () => {
  const e = engine();
  const room = (k) => [{ type: 'room', cell: 64 * k, cells: [2, 1], h: 96 * k }];
  e.run('model_create', { name: 'rp', unwrap: false, parts: room(1) });
  e.run('model_create', { name: 'rs', style: 'smooth', texel_density: 32, class: 'interior', unwrap: false, parts: room(1 / 32) });
  const a = e.run('model_info', { name: 'rp' }), b = e.run('model_info', { name: 'rs' });
  assert.ok(Math.abs(b.size_m[0] - 4) < 0.3, `two 2 m cells: ${b.size_m}`);
  const gp = exportGLB(e, 'rp', { probes: { spacing: 32 }, lightmap: { samples: 4, sun: false } });
  const gs = exportGLB(e, 'rs', { probes: { spacing: 1 }, lightmap: { samples: 4, sun: false } });
  assert.equal(geometry(gs.g).corners, geometry(gp.g).corners, `same room, not moved by its cell (${a.size} px vs ${b.size_m} m)`);
  const mp = JSON.parse(fs.readFileSync(gp.r.meta, 'utf8')).probes, ms = JSON.parse(fs.readFileSync(gs.r.meta, 'utf8')).probes;
  assert.equal(ms.count, mp.count, `probes spacing 1 m = 32 px (${ms.count} vs ${mp.count})`);
  assert.ok(ms.count >= 4);
});

test('boolean / remesh / decimate results of a smooth model stay smooth (class, density, LINEAR)', () => {
  const e = engine();
  e.run('model_create', { name: 'src', style: 'smooth', class: 'hero_prop', texel_density: 256, unwrap: false, parts: [{ type: 'box', w: 0.4, h: 0.4, d: 0.4, color: '#777777' }, { type: 'box', w: 0.2, h: 0.6, d: 0.2, at: [0.1, 0, 0], color: '#777777' }] });
  e.run('model_boolean', { name: 'src', out: 'u' });
  e.run('model_remesh', { name: 'src', method: 'voxel', voxel: 0.02, out: 'v' });
  e.run('model_decimate', { name: 'src', ratio: 0.5, out: 'd' });
  for (const n of ['u', 'v', 'd']) {
    const i = e.run('model_info', { name: n });
    assert.equal(i.options.style, 'smooth', n);
    assert.equal(i.options.class, 'hero_prop', n);
    assert.equal(i.options.texel_density, 256, n);
    assert.ok(i.size_m.every((v) => v > 0.3 && v < 0.75), `${n} in metres: ${i.size_m}`);
    const { g } = exportGLB(e, n);
    assert.ok(g.json.samplers.every((s) => s.magFilter === LINEAR), `${n} LINEAR`);
  }
  e.run('model_create', { name: 'pxs', scale: 64, parts: [{ type: 'box', w: 8, h: 8, d: 8 }] });
  assert.throws(() => e.run('model_boolean', { name: 'src', with: 'pxs', op: 'subtract', out: 'x' }), /different units/);
});

test('displace: size and triangles do not depend on texel_density (density:<td> opts in to follow the colour texture)', () => {
  const e = engine();
  e.run('create', { name: 'bump', width: 16 });
  e.run('draw', { canvas: 'bump', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#808080' }] });
  e.run('create', { name: 'bump_h', width: 16 });
  e.run('draw', { canvas: 'bump_h', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#000000' }, { op: 'rect', x: 3, y: 3, w: 6, h: 5, color: '#ffffff' }, { op: 'rect', x: 11, y: 9, w: 3, h: 4, color: '#888888' }] });
  const run = (td, displace) => {
    const name = `d${td}`;
    e.run('model_create', { name, style: 'smooth', texel_density: td, unwrap: false, parts: [{ type: 'box', w: 1, h: 1, d: 1, texture: 'bump', displace }], overwrite: true });
    const { g } = exportGLB(e, name);
    let tris = 0;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const m of g.json.meshes) for (const p of m.primitives) { const P = g.accessor(p.attributes.POSITION); tris += g.accessor(p.indices).length / 3; for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], P[i + k]); mx[k] = Math.max(mx[k], P[i + k]); } }
    return { tris, size: mx.map((v, k) => +(v - mn[k]).toFixed(5)) };
  };
  const ref = run(64, 0.02);
  assert.deepEqual(ref.size, [1.04, 1.04, 1.04], 'relief 2 cm on each side');
  for (const td of [512, 4096]) assert.deepEqual(run(td, 0.02), ref, `${td} px/m`);
  assert.throws(() => run(512, { scale: 0.02, density: 0 }), /density/);
});
