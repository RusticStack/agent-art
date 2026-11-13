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
import { styleOf, isSmooth, classSpec, CLASSES, toInternal, fromMetres, toMetres, unitsPerMetre, texelScale, partDensity, scaleLengths, classified, LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON, SETTING_LENGTHS, SETTING_NOT_LENGTH, ACTION_ARGS, DEF_FIELDS, DEF_LENGTHS, setLengths } from '../src/model/style.js';
import { OP_FUNCS } from '../src/engine.js';
import { MODEL_KEYS } from '../src/modelops.js';
import { BUILDERS, buildModel } from '../src/model3d.js';
import { ASSEMBLIES, expandDef } from '../src/kitparts.js';
import { damagedBuilt } from '../src/damageops.js';
import { scanParts, scanSettings, SETTINGS_SCAN, scanActions, scanDefReads, modelOpNames, modelFileReaders, addScanSource } from './fixtures/length-scan.js';
import { texResolver } from '../src/modelops.js';
import { helpText } from '../src/docs.js';
import { TOOLS } from '../src/mcp.js';
import { decodePNG } from '../src/png.js';
import { fileURLToPath } from 'node:url';
import { BITE_OPS } from './fixtures/scan-bites.js';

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

const BPH = { units: 'm', views: { top: { paths: [{ id: 'h', pts: [[-2, -0.5], [2, -0.3], [2, 0.3], [-2, 0.5]] }, { id: 'p', pts: [[-1, 0.6], [1, 0.6], [1, 1.2], [-1, 1.2]] }] }, side: { paths: [{ id: 'h', pts: [[-2, 0], [2, 0], [2, 0.6], [-2, 0.8]] }, { id: 'p', pts: [[-1, 0.1], [1, 0.1], [1, 0.5], [-1, 0.5]] }, { id: 'c', op: 'cut', pts: [[-0.5, 0.5], [0.5, 0.5], [0.5, 1], [-0.5, 1]], depth: 0.4 }] } }, sections: { h: [{ z: -2, shape: 'rect' }, { z: 2, shape: 'ellipse' }] } };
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
  const extra = { extrude: { canvas: 'prof' }, lathe: { canvas: 'prof' }, sweep: { from: [0, 0, 0], to: [10, 0, 0] }, tube: { from: [0, 0, 0], to: [10, 0, 0] }, beam: { from: [0, 0, 0], to: [10, 0, 0] }, revolve: { profile: [[4, 0], [4, 8]] }, shape: { points: [[0, 0], [8, 0], [8, 8]] }, loft: { points: [[0, 0], [8, 0], [8, 8]] }, neon: { text: 'A' }, sign: { text: 'A' }, facet: { stations: [{ z: 0, points: [[0, 8], [8, 0], [0, -8]] }, { z: 16, points: [[0, 4], [4, 0], [0, -4]] }], plates: [{}], panels: [{ color: '#888888' }] }, plate: { points: [[0, 0], [16, 0], [16, 16]], chamfer: 2, holes: [[[4, 2], [8, 2], [8, 6]]] }, build_hull: { blueprint: BPH, path: 'h' } };
  // a few variants reach options read only on other branches
  const variants = { build_hull: [{ mode: 'faceted', cuts: true }, { path: ['h', { id: 'p', blend: 8 }], voxel: 4, cut_blend: 2, cuts: ['c'] }], facet: [{ frame: { w: 2 } }], plate: [{ points: [[0, 0, 0], [16, 0, 0], [16, 16, 4]], toward: [0, 0, 1] }], cylinder: [{ wrap: 'repeat' }, { wrap: 'once' }], box: [{ bevel: 2 }, { taper: 0.5 }], tube: [{ path: [[0, 0, 0], [8, 0, 0], [8, 8, 0]] }, { trim: 'x:y' }], hull: [{ uv: 'fit' }], arch: [{ style: 'solid' }] };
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
    sculpt_build_hull: { parts: [{ type: 'build_hull', blueprint: BPH, path: 'h' }, { type: 'build_hull', blueprint: BPH, path: 'h', mode: 'faceted', cuts: true, at: [3, 0, 0] }, { type: 'sculpt', at: [6, 0, 0], voxel: 0.08, max_error: 0.02, shapes: [{ kind: 'body', stations: [{ z: -1, w: 0.3, top: 0.2 }, { z: 1, w: 0.05, top: 0.05 }] }, { kind: 'capsule', from: [0, 0, 0], to: [0.8, 0, -0.5], r: 0.1, r_end: 0.06, blend: 0.1 }, { kind: 'prism', plane: 'side', pts: [[-0.3, 0.1], [0.3, 0.1], [0.3, 0.4]], depth: 0.2, op: 'cut' }, { kind: 'box', size: [0.2, 0.2, 0.2], radius: 0.03, at: [0, -0.2, 0], op: 'cut' }] }] },
    facet_plate: { parts: [{ type: 'facet', id: 'b', stations: [{ z: -1, points: [[0, 0.5], [0.4, 0.2], [0, 0]] }, [1, [[0, 0.3], [0.2, 0.1], [0, 0.05]]]], plates: [{ span: [0, 1], strip: [0, 1], inset: 0.03, t: 0.02, chamfer: { w: 0.01, h: 0.01 } }], paint_zones: [{ y_below: 0.1, color: '#303030' }] }, { type: 'facet', at: [2, 0, 0], stations: [{ z: 0, points: [[0, 0.5], [0.4, 0.2]] }, { z: 1, points: [[0, 0.4], [0.3, 0.2]] }], frame: { w: 0.03 } }, { type: 'plate', at: [0, 1, 0], points: [[0, 0], [1, 0], [1, 1], [0, 1]], t: [0.1, 0.05, 0.05, 0.1], chamfer: 0.02, grow: 'center', holes: [[[0.3, 0.3], [0.6, 0.3], [0.6, 0.6], [0.3, 0.6]]] }, { type: 'plate', points: [[0, 0, 3], [1, 0.2, 3], [1, 1, 3]], t: 0.05, chamfer: { w: 0.02 } }] },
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
  const img = (a) => e.run('model_preview', { name: 'pv', view: 'front', size: 128, renderer: 'software', ...a }).image; // the software rasterizer (smooth defaults to three)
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
  assert.equal(pxDef.parts[0].w, 16, 'a style switch converts every stored length: 0.5 m -> 16 px (same real size)');
  assert.equal(pxDef.grid, 32, 'grid 1 m -> 32 px');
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

// ---------- round 4: discovery from the op registry + the twin harness ----------
const D32 = (x) => (Array.isArray(x) ? x.map(D32) : typeof x === 'number' ? x / 32 : x);
const R4 = (v) => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4);
function trs(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
const mul4 = (a, b) => { const o = new Array(16).fill(0); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o; };
const xf = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
/** World-space fingerprint of a glb (metres, 4 decimals): triangle corners, node positions, animation outputs, skins, material length factors. */
function worldGeo(g) {
  const J = g.json, corners = [], nodes = [], targets = [], uv0 = [], tup = [], tupUV = [], socks = [];
  const walk = (i, M) => {
    const nd = J.nodes[i], W = mul4(M, trs(nd));
    // a socket node by its key: smooth models name it exactly, pixel models socket_<key> (the same socket)
    nodes.push(`${nd.extras?.socket !== undefined ? `socket:${nd.extras.socket}` : nd.name}:${[W[12], W[13], W[14]].map(R4).join(',')}`);
    if (nd.extras?.socket !== undefined) socks.push(`${nd.name}=${nd.extras.socket}`);
    if (nd.mesh !== undefined) for (const p of J.meshes[nd.mesh].primitives) {
      const P = g.accessor(p.attributes.POSITION), I = p.indices !== undefined ? g.accessor(p.indices) : [...Array(P.length / 3).keys()];
      for (const k of I) corners.push((nd.skin !== undefined ? [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]] : xf(W, [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]])).map(R4).join(','));
      // morph target deltas (world-space vectors) and texture coordinates
      const L = nd.skin !== undefined ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : [...W.slice(0, 12), 0, 0, 0, 1];
      // per triangle corner, like the UVs below (independent of how many vertices the export weld merged)
      for (const t of p.targets || []) { const T = g.accessor(t.POSITION); const ds = []; for (const i of Array.from(I, (k) => k * 3)) ds.push(xf(L, [T[i], T[i + 1], T[i + 2]]).map(R4).join(',')); targets.push(ds.sort().join(';')); }
      // per triangle corner (sorted): the mapping, independent of how many vertices the export weld merged
      // (the smooth normal pass makes more vertices identical, so the accessor itself may be shorter)
      if (p.attributes.TEXCOORD_0 !== undefined) { const U = g.accessor(p.attributes.TEXCOORD_0); uv0.push(Array.from(I, (k) => `${R4(U[k * 2])},${R4(U[k * 2 + 1])}`).sort().join(';')); }
      // one tuple per corner: position | morph deltas (| uv), sorted together, so a uv or delta cannot swap corners unseen
      const Ts = (p.targets || []).map((t) => g.accessor(t.POSITION)), U0 = p.attributes.TEXCOORD_0 !== undefined ? g.accessor(p.attributes.TEXCOORD_0) : null;
      for (const k of I) {
        const pos = (nd.skin !== undefined ? [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]] : xf(W, [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]])).map(R4).join(',');
        const mo = Ts.map((T) => xf(L, [T[k * 3], T[k * 3 + 1], T[k * 3 + 2]]).map(R4).join(',')).join('/');
        tup.push(pos + '|' + mo);
        tupUV.push(pos + '|' + mo + '|' + (U0 ? `${R4(U0[k * 2])},${R4(U0[k * 2 + 1])}` : ''));
      }
    }
    for (const c of nd.children || []) walk(c, W);
  };
  for (const s of J.scenes || [{ nodes: J.nodes.map((_, i) => i) }]) for (const r of s.nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const anims = (J.animations || []).map((a) => a.name + ':' + a.channels.map((c) => c.target.path + '=' + [...g.accessor(a.samplers[c.sampler].output)].map(R4).join(',')).join('|'));
  const ibm = (J.skins || []).map((s) => (s.inverseBindMatrices !== undefined ? [...g.accessor(s.inverseBindMatrices)].map(R4).join(',') : ''));
  // length-valued material factors (metres; equal at every density) and the height map's uv per metre
  // (a texture-mapping number: it follows texel_density, so it is compared with the pixel twin only)
  const mats = (J.materials || []).map((m) => JSON.stringify({ v: m.extensions?.KHR_materials_volume, h: m.extras?.heightTexture && { scale: m.extras.heightTexture.scale, bias: m.extras.heightTexture.bias } }));
  const uvs = (J.materials || []).map((m) => JSON.stringify(m.extras?.heightTexture?.uv_per_unit ?? null));
  const out = { tris: corners.length / 3, corners: corners.sort().join(';'), nodes: nodes.sort().join('|'), anims: anims.join('#'), ibm: ibm.join('#'), mats: mats.sort().join('#'), targets: targets.sort().join('#'), tuples: tup.sort().join(';'), uvs: uvs.sort().join('#') + '|' + uv0.sort().join('#') + '|' + tupUV.sort().join(';') };
  // the real node name of every socket ("name=key"); not enumerable, so the twin comparison (which maps sockets by key) skips it
  Object.defineProperty(out, 'sockNodes', { value: socks.sort(), enumerable: false });
  return out;
}
/** Reply numbers of a model summary (create / update / info) in metres: bounds, size, cells, rig joints and sockets. */
function replyM(r, st) {
  const d = st.style ? (v) => v : D32, b = st.style ? r.bounds_m : r.bounds_px;
  return { min: d(b.min), max: d(b.max), size: d(b.size), cells: r.size_cells, joints: (r.rig?.nodes || []).map((n) => [n.name, d(n.joint)]), sockets: (r.rig?.sockets || []).map((s) => [s.name, d(s.at)]) };
}
/** Compare two fingerprints; uvs (texture mapping) only when the densities match (pixel vs smooth 32 px/m). */
const sameGeo = (a, b, what, mapping) => { for (const k of Object.keys(a)) if (k !== 'uvs' || mapping) assert.equal(b[k], a[k], `${what}: ${k} differs`); };
/** Pixels drawn (alpha > 0) in a PNG: a twin image must not be empty. */
const ink = (png) => { const d = decodePNG(png).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; };
/** A canvas tile + a flat colour model builder for twins: k = 1 (pixel, px) or 1/32 (smooth, metres). */
function twinEngine(smooth, td = 64) {
  const e = engine();
  drawTile(e, 'stone', 16);
  return { e, k: smooth ? 1 / 32 : 1, st: smooth ? { style: 'smooth', texel_density: td } : {} };
}
const sha = (b) => (Buffer.isBuffer(b) ? b : Buffer.from(String(b))).toString('base64').length + ':' + (Buffer.isBuffer(b) ? b : Buffer.from(String(b))).reduce((h, x) => (h * 31 + x) >>> 0, 7);

/**
 * The twin table: one case per op family (keyed by the op it exercises). run(e, k, st) -> {g?: glb
 * fingerprint, reply?: numbers in METRES (pixel px / 32, smooth as given), img?: image hash, ink?: drawn
 * pixels}. Every case runs pixel (N px) and smooth (N/32 m) at 32, 64, 512 and 2048 px/m: pixel and
 * smooth 32 (the exact twin) must agree on everything; every smooth density must agree with smooth 32 on
 * geometry, transforms, material lengths and reply numbers (img cases use flat colours, so images too).
 */
const BOX2 = (k) => [{ type: 'box', name: 'body', w: 40 * k, h: 30 * k, d: 20 * k, color: '#8a8478' }, { type: 'box', name: 'lid', parent: 'body', w: 40 * k, h: 4 * k, d: 20 * k, at: [0, 30 * k, 0], pivot: [0, 0, -10 * k], color: '#aa4444' }];
const TWINS = {
  // P1.3 rounded / curved 2D input: point radii, chamfers, Bezier / quad controls, corner_radius, tolerance
  'model_create (rounded 2D)': (e, k, st) => {
    const c = e.run('model_create', { name: 'r', unwrap: false, ...st, parts: [
      { type: 'shape', points: [[0, 0], [40 * k, 0, 6 * k], [40 * k, 20 * k, { chamfer: 3 * k }], [30 * k, 30 * k], [10 * k, 30 * k, { bezier: [[24 * k, 36 * k], [16 * k, 36 * k]] }], [0, 20 * k, { r: 4 * k, n: 5 }]], d: 8 * k, tolerance: 0.5 * k, color: '#7a6a5a' },
      { type: 'loft', points: [[-10 * k, -10 * k], [10 * k, -10 * k], [10 * k, 10 * k], [-10 * k, 10 * k, { quad: [0, 16 * k] }]], corner_radius: 3 * k, d: 30 * k, at: [60 * k, 0, 0], color: '#5a6a7a' },
      { type: 'revolve', profile: [[0, 0], [10 * k, 0], [10 * k, 16 * k, 3 * k], [5 * k, 24 * k, 2 * k], [5 * k, 40 * k], [0, 40 * k]], segments: 16, corner_radius: 1 * k, at: [-40 * k, 0, 0], color: '#6a7a5a' },
      { type: 'tube', path: [[0, 0, 0], [0, 10 * k, 40 * k], [20 * k, 10 * k, 70 * k]], curve: 'catmull', profile: [[-4 * k, -3 * k], [4 * k, -3 * k], [4 * k, 3 * k, { r: 1.5 * k }], [-4 * k, 3 * k]], corner_radius: 1.2 * k, tolerance: 0.25 * k, at: [0, 0, 40 * k], color: '#4a4f58' },
      { type: 'sweep', path: [[0, 0, 0], [30 * k, 0, 0]], profile: [[0, 0], [6 * k, 0], [6 * k, 6 * k], [0, 6 * k]], spline: true, at: [0, 40 * k, 0], color: '#58504a' },
      { type: 'dome', r: 20 * k, h: 12 * k, corner_radius: 2 * k, at: [0, 0, -60 * k], color: '#6a5a7a' },
    ] });
    return { g: worldGeo(exportGLB(e, 'r').g), reply: { create: replyM(c, st), parts: c.parts.map((x) => [x.type, x.triangles]) } };
  },
  // V1 ship parts: every new length (airfoil knots, gear, engine, canopy, gear_set legs, anchor offsets)
  'model_create (ship parts)': (e, k, st) => {
    const c = e.run('model_create', { name: 's', unwrap: false, ...st, parts: [
      { type: 'hull', id: 'pod', length: 200 * k, width: 56 * k, height: 50 * k, at: [0, 50 * k, 0], color: '@base' },
      { type: 'ship_wing', name: 'wing', at: { anchor: 'pod.left', offset: [-20 * k, 0, 0] }, root_x: 24 * k, span: 90 * k, chord: [[0, 70 * k], [0.4, 60 * k], [1, 26 * k]], le: [[0, 40 * k], [1, -10 * k]], tip_shape: 'rounded', tip_size: 10 * k, surfaces: { flap: [0.1, 0.4] } },
      { type: 'ship_fin', id: 'fin', at: { anchor: 'pod.top_rear' }, span: 36 * k, root: 50 * k, tip: 20 * k },
      { type: 'airfoil', span: 30 * k, root: 20 * k, tip: 10 * k, at: [0, 120 * k, 0] },
      { type: 'ship_engine', name: 'eng', at: { anchor: 'wing_l.top', offset: [0, 0, -8 * k] }, r: 10 * k, len: 44 * k, nozzle_len: 9 * k, standoff: 5 * k, nozzle: 'petals' },
      { type: 'ship_canopy', name: 'canopy', at: { anchor: 'pod.top_front' }, len: 50 * k, w: 28 * k, h: 16 * k, frame: 1.4 * k, sill: 1.2 * k, tub_depth: 12 * k },
      { type: 'gear_set', name: 'gear', hull: 'pod', ground: 2 * k, ship_len: 240 * k, r: 2.5 * k, cg: 4 * k, foot: 'pad' },
      { type: 'gear_set', id: 'g2', legs: [[100 * k, 40 * k, 30 * k], [130 * k, 40 * k, -20 * k], [70 * k, 40 * k, -20 * k]], foot: 'wheel' },
      { type: 'ship_gear', at: [-110 * k, 30 * k, 0], h: 28 * k, r: 2 * k, foot: 'skid', foot_size: 30 * k, door_w: 14 * k, door_d: 20 * k, ship_len: 200 * k },
    ] });
    const i = e.run('model_info', { name: 's' }), m = st.style ? (v) => v : (v) => v / 32;
    return { g: worldGeo(exportGLB(e, 's').g), reply: { create: replyM(c, st), anchors: Object.fromEntries(Object.entries(i.ship.anchors).map(([n, v]) => [n, v.map(m)])) } };
  },
  // E1 scene documents: placement, next_to / on anchors / facing points, ring / along / row / grid repeats,
  // jitter, scatter min_distance / clearance / lift / within / avoid circles + polygons, paths, regions, zones
  'model_create (scene)': (e, k, st) => {
    e.run('model_create', { name: 'base', unwrap: false, ...st, parts: [{ type: 'box', w: 16 * k, h: 16 * k, d: 16 * k, color: '#558855' }] });
    const c = e.run('model_create', { name: 's', ...st, ...SCENE_DEF(k) });
    const ck = e.run('model_check', { name: 's' });
    const u = e.run('model_update', { name: 's', set: { a: { move: [8 * k, 0, 0] } } });
    const sc = (r) => ({ bounds: r.bounds_m, tris: r.triangles, objects: r.objects, placed: r.scatter.map((x) => [x.placed, x.min_distance_m]), issues: r.issues });
    return { g: worldGeo(exportGLB(e, 's', { instances: false }).g), reply: { create: sc(c.scene), update: sc(u.scene), coverage: ck.coverage, plan: ck.plan.rows.join('|'), cell: ck.plan.cell_m, n: ck.issues.length } };
  },
  // F1 marker data: w, d, h, headroom, rise, travel of walk / door / lift markers are lengths (metres in smooth), read by walk_check
  model_walk_check: (e, k, st) => {
    e.run('model_create', { name: 'w', unwrap: false, ...st, parts: [
      { type: 'box', w: 128 * k, h: 4 * k, d: 192 * k, at: [0, -4 * k, 0], color: '#777777' },
      { type: 'marker', kind: 'walk', at: [0, 0, 0], dir: [0, 0, 1], data: { w: 96 * k, d: 160 * k, headroom: 80 * k, room: 'deck' } },
      { type: 'marker', kind: 'walk', at: [0, 6 * k, 140 * k], dir: [0, 0.2, 0.98], data: { w: 48 * k, d: 40 * k, kind: 'stairs', rise: 12 * k } },
      { type: 'marker', kind: 'door', at: [0, 0, -80 * k], dir: [0, 0, 1], data: { door: 'd1', w: 40 * k, h: 80 * k } },
      { type: 'marker', kind: 'lift', at: [30 * k, 0, 0], dir: [0, 0, 1], data: { travel: 64 * k, w: 24 * k, d: 24 * k } },
    ] });
    const r = e.run('model_walk_check', { name: 'w' });
    assert.ok(r.areas.length >= 2 && r.areas[0].size_m[0] === 3 && r.areas[0].size_m[1] === 5, `the deck is 3 m x 5 m, got ${JSON.stringify(r.areas)}`);
    return { reply: { areas: r.areas.map((a) => [a.name, a.kind, a.size_m, a.at_m]), counts: { areas: r.counts.areas, doors: r.counts.doors, lifts: r.counts.lifts }, metrics: (r.metrics || []).map((m) => [m.check, m.value, m.limit]), headroom: (r.headroom || []).length } };
  },
  // P1.2 bevels: bevel {width} is a length on box (plain, taper, insets), cylinder / cone, shape / loft, tube / sweep, wing_panel
  'model_create (bevel)': (e, k, st) => {
    const B = (w, s = 2) => ({ width: w * k, segments: s });
    const c = e.run('model_create', { name: 'b', unwrap: false, ...st, crease: 40, parts: [
      { type: 'box', w: 16 * k, h: 12 * k, d: 10 * k, bevel: B(2, 3), color: '#7a6a5a' },
      { type: 'box', w: 16 * k, h: 16 * k, d: 32 * k, taper: [0.5, 0.75], bevel: B(1.5), at: [30 * k, 0, 0], color: '#7a6a5a' },
      { type: 'box', w: 32 * k, h: 16 * k, d: 20 * k, insets: [{ face: 'front', rect: [4 * k, 4 * k, 24 * k, 8 * k], depth: 2 * k }], bevel: B(1), at: [-40 * k, 0, 0], color: '#7a6a5a' },
      { type: 'box', w: 40 * k, h: 2 * k, d: 20 * k, bevel: B(3, 3), at: [0, 0, 40 * k], color: '#7a6a5a' }, // clamped (reply note in metres)
      { type: 'cylinder', r: 8 * k, h: 20 * k, segments: 16, bevel: B(2, 3), at: [0, 0, -40 * k], normals: 'face_weighted', color: '#5a6a7a' },
      { type: 'cone', r: 8 * k, h: 20 * k, segments: 16, bevel: B(2), at: [30 * k, 0, -40 * k], crease: 20, color: '#5a6a7a' },
      { type: 'shape', points: [[0, 0], [30 * k, 0], [30 * k, 10 * k], [15 * k, 20 * k, 3 * k], [0, 10 * k]], d: 8 * k, bevel: B(1), at: [0, 30 * k, 0], color: '#6a7a5a' },
      { type: 'loft', points: [[-10 * k, -6 * k], [10 * k, -6 * k], [10 * k, 6 * k], [-10 * k, 6 * k]], d: 30 * k, scale_end: [0.5, 0.7], bevel: B(1), at: [40 * k, 30 * k, 0], color: '#6a7a5a' },
      { type: 'tube', path: [[0, 0, 0], [0, 20 * k, 0], [10 * k, 30 * k, 0]], r: 3 * k, sides: 12, bevel: B(1), at: [-40 * k, 30 * k, 0], color: '#4a4f58' },
      { type: 'wing_panel', span: 48 * k, root: 40 * k, thick: 4 * k, bevel: B(0.6), at: [0, 60 * k, 0], normals: 'flat', color: '#58504a' },
      // P1.4 types: loft v2 and ribbon report that no bevel was built (the note is compared too)
      { type: 'loft', length: 30 * k, shape: 'ellipse', w: 12 * k, h: 6 * k, bevel: B(1), at: [40 * k, 60 * k, 0], color: '#6a7a5a' },
      { type: 'ribbon', path: [[0, 0, 0], [30 * k, 6 * k, 0], [60 * k, 0, 0]], width: 16 * k, thickness: 2 * k, bevel: B(0.5), crease: 30, at: [-60 * k, 60 * k, 0], color: '#e8e6e1' },
    ] });
    // note text too: every length in a note carries its unit (m or px); compared in mm (0.1 mm) so both twins match
    const mm = (s) => s.replace(/(-?\d+(?:\.\d+)?) (px|m)\b/g, (_, v, u) => `${((u === 'px' ? v / 32 : +v) * 1000).toFixed(1)} mm`);
    const bev = c.parts.map((p) => (p.bevel ? [p.bevel.width_m ?? p.bevel.width_px / 32, p.bevel.segments, p.bevel.triangles_added, (p.bevel.notes || []).map(mm)] : null));
    assert.ok(bev.some((b) => b && b[3].some((n) => /clamped to \d/.test(n))), 'the clamped box reports its width in a note');
    return { g: worldGeo(exportGLB(e, 'b').g), reply: { create: replyM(c, st), bevel: bev, notes: (c.bevels?.notes || []).map(mm) } };
  },
  // P1.4 curved bodies: loft v2 (spine, sections with outlines / shape sizes / offsets, length, cap_length),
  // ribbon (path, width and thickness numbers and curves, corner_radius), hull v2 (preset, camber, spine,
  // plan_left, branches with their own lengths and at), on_hull on a branch (lift); flat value lists
  // (width:[a, b, c], thickness:[a, b]) as well as rows, so no curve length is half-converted
  'model_create (curved bodies)': (e, k, st) => {
    const c = e.run('model_create', { name: 'cb', unwrap: false, ...st, parts: [
      { type: 'loft', spine: [[0, 0, 0], [0, 20 * k, 40 * k], [20 * k, 30 * k, 80 * k]], sections: [{ shape: 'circle', r: 8 * k }, { at: 0.5, points: [[-6 * k, -4 * k], [6 * k, -4 * k], [6 * k, 4 * k, 2 * k], [-6 * k, 4 * k]], offset: [0, 2 * k], tolerance: 0.3 * k }, { shape: 'rect', w: 10 * k, h: 4 * k, corner_radius: 1 * k }], caps: { start: 'round', end: 'point' }, cap_length: 5 * k, color: '#7a8a9a' },
      { type: 'loft', length: 40 * k, shape: 'ellipse', w: 12 * k, h: 6 * k, scale_along: [1, 0.5], twist: [0, 30], at: [60 * k, 0, 0], color: '#8a7a6a' },
      { type: 'loft', spine: { points: [[0, 0, 0], [0, 30 * k, 0], [30 * k, 40 * k, 0]], curve: 'linear' }, shape: 'superellipse', w: 6 * k, h: 6 * k, n: 3, at: [-60 * k, 0, 0], color: '#6a8a7a' },
      { type: 'ribbon', path: [[0, 60 * k, 0], [60 * k, 80 * k, 40 * k], [120 * k, 70 * k, 0]], width: [[0, 30 * k], [0.5, 60 * k], [1, 20 * k]], thickness: [3 * k, 6 * k], corner_radius: 1 * k, color: '#e8e6e1' },
      { type: 'ribbon', spine: [[0, 0, 0], [0, 40 * k, 0], [40 * k, 60 * k, 0]], width: [20 * k, 40 * k, 24 * k], thickness: [[0, 2 * k], [1, 5 * k]], end: 'taper', at: [0, 0, -80 * k], color: '#d8d6d1' },
      { type: 'hull', id: 'pod', length: 200 * k, width: 50 * k, height: 40 * k, profile: 'teardrop', camber: 10 * k, plan_left: [[0, 10 * k], [0.5, 22 * k], [1, 2 * k]], branches: [{ length: 220 * k, width: 20 * k, height: 20 * k, profile: 'cylinder', at: [40 * k, 15 * k, -20 * k], mirror: 'x' }], at: [0, 0, 160 * k], color: '#9aa0a8' },
      { type: 'hull', id: 'bent', spine: [[0, 0, -100 * k], [0, 20 * k, 0], [0, 0, 100 * k]], width: 40 * k, height: 30 * k, panel_lines: { every: 30 * k }, at: [120 * k, 0, 160 * k], color: '#8890a0' },
      { type: 'box', w: 6 * k, h: 4 * k, d: 10 * k, on_hull: { hull: 'pod', branch: 1, t: 0.5, u: 0, lift: 1 * k }, color: '#cc5533' },
    ] });
    return { g: worldGeo(exportGLB(e, 'cb').g), reply: { create: replyM(c, st), parts: c.parts.map((x) => [x.type, x.triangles, x.body?.length_m ?? null, x.body?.max_section_m ?? null, x.body?.watertight ?? null]) } };
  },
  // E2 curved architecture: every length of platform, arc_beam, colonnade, canopy_roof, curved_wall, glass_tower,
  // railing, kerb, ramp_path, stair_path (radii, spans, heights, widths, thicknesses, paths, window bands, outline points)
  'model_create (architecture)': (e, k, st) => {
    const c = e.run('model_create', { name: 'arch', unwrap: false, ...st, parts: [
      { type: 'platform', shape: 'ring', r: 160 * k, inner: 96 * k, thickness: 16 * k, edge: 'kerb', kerb_h: 5 * k, kerb_w: 10 * k, under: 'pylons', depth: 60 * k, railing: 'outer', rail_h: 34 * k, post_every: 48 * k, gaps: [[80, 100]], color: '#eeece6' },
      { type: 'platform', shape: 'custom', points: [[-200 * k, -100 * k, 30 * k], [200 * k, -100 * k], [200 * k, 100 * k, { r: 40 * k }], [-200 * k, 100 * k]], corner_radius: 8 * k, tolerance: 2 * k, thickness: 20 * k, lip: 5 * k, depth: 120 * k, at: [0, 0, 600 * k] },
      { type: 'platform', shape: 'oval', w: 300 * k, d: 160 * k, under: 'ribs', depth: 40 * k, at: [700 * k, 0, 0] },
      { type: 'arc_beam', span: 200 * k, rise: 80 * k, w: 10 * k, d: 12 * k, at: [0, 0, -400 * k] },
      { type: 'arc_beam', r: 120 * k, arc: 200, w: 12 * k, h: 14 * k, at: [0, 100 * k, 0] },
      { type: 'colonnade', path: [[0, 0, 0], [100 * k, 10 * k, 60 * k], [200 * k, 0, 0]], h: 120 * k, spacing: 90 * k, column_r: 8 * k, beam_w: 20 * k, beam_h: 14 * k, at: [-700 * k, 0, 0] },
      { type: 'canopy_roof', span: 360 * k, h: 130 * k, width: 150 * k, thickness: 6 * k, rise: 15 * k, camber: 40 * k, bow: 50 * k, roll: 7 * k, rib_every: 90 * k, rib_h: 9 * k, at: [0, 0, -900 * k] },
      { type: 'canopy_roof', r: 320 * k, arc: [200, 300], h: 140 * k, width: 120 * k, panels: 'glass', at: [0, 0, -1500 * k] },
      { type: 'curved_wall', r: 100 * k, arc: 160, h: 110 * k, thickness: 9 * k, windows: [[30 * k, 90 * k]], mullion_every: 50 * k, mullion_w: 3 * k, at: [700 * k, 0, -700 * k] },
      { type: 'curved_wall', length: 200 * k, h: 90 * k, at: [700 * k, 0, -1100 * k] },
      { type: 'glass_tower', plan: 'rounded_square', w: 250 * k, d: 200 * k, h: 900 * k, floor_h: 115 * k, slab: 6 * k, fins: 4, fin_depth: 15 * k, setbacks: [[0.6, 0.8]], at: [-700 * k, 0, -900 * k] },
      { type: 'glass_tower', points: [[-100 * k, -60 * k, 20 * k], [100 * k, -60 * k], [100 * k, 60 * k], [-100 * k, 60 * k, { chamfer: 10 * k }]], h: 300 * k, crown: 'spire', at: [-1400 * k, 0, -900 * k] },
      { type: 'railing', path: [[0, 0, 0], [120 * k, 30 * k, 90 * k], [240 * k, 60 * k, 0]], h: 36 * k, post_every: 40 * k, infill: 'bars', at: [0, 0, 1200 * k] },
      { type: 'kerb', r: 80 * k, w: 10 * k, h: 5 * k, at: [0, 0, 1600 * k] },
      { type: 'ramp_path', length: 200 * k, rise: 20 * k, w: 64 * k, thickness: 10 * k, kerbs: true, railing: 'left', rail_h: 33 * k, post_every: 50 * k, at: [-1400 * k, 0, 0] },
      { type: 'stair_path', path: [[0, 0, 0], [60 * k, 40 * k, 140 * k], [0, 90 * k, 300 * k]], w: 50 * k, riser: 5.5 * k, tread: 10 * k, landing: 40 * k, thickness: 6 * k, rail_h: 34 * k, post_every: 45 * k, at: [-1800 * k, 0, 0] },
      { type: 'stair_path', r: 150 * k, arc: 120, h: 80 * k, at: [-2400 * k, 0, 0] },
    ] });
    return { g: worldGeo(exportGLB(e, 'arch').g), reply: { create: replyM(c, st), parts: c.parts.map((x) => [x.type, x.triangles, x.body]) } };
  },
  // E3 ground and water: paving (outline, pitch, joint, border, inset, bands, slab_t), deck (plank_w, gap, board_len, border,
  // plank_h, slab_t on an outline and on a path), planter_bed (outline, h, kerb_w, soil_drop, bench_w, seat_h), pool / channel /
  // fountain (depth, freeboard, rim_w, floor_t, rim_h, path, length, r, h, jet_h)
  'model_create (ground and water)': (e, k, st) => {
    const c = e.run('model_create', { name: 'gw', unwrap: false, ...st, parts: [
      { type: 'paving', shape: 'ring', r: 200 * k, inner: 90 * k, pitch: 40 * k, joint: 1 * k, border: 8 * k, inset: 6 * k, bands: [[40 * k, 4 * k]], slab_t: 4 * k, slab: true, pattern: 'fan' },
      { type: 'paving', path: [[0, 0, 0], [150 * k, 0, 60 * k], [300 * k, 0, 0]], w: 80 * k, pitch: 30 * k, pattern: 'herringbone', at: [600 * k, 0, 0] },
      { type: 'paving', w: 240 * k, d: 160 * k, corner_radius: 40 * k, angle: 20, pattern: 'runs', pitch: 40 * k, at: [-600 * k, 0, 0] },
      { type: 'deck', w: 200 * k, d: 140 * k, corner_radius: 20 * k, plank_w: 6 * k, gap: 0.5 * k, board_len: 100 * k, border: 6 * k, inset: 3 * k, plank_h: 1.5 * k, slab: true, slab_t: 8 * k, dir: 15, at: [0, 0, 500 * k] },
      { type: 'deck', path: [[0, 0, 0], [200 * k, 0, 100 * k], [400 * k, 0, 0]], w: 70 * k, plank_w: 6 * k, dir: 'along', at: [600 * k, 0, 500 * k] },
      { type: 'planter_bed', w: 200 * k, d: 40 * k, corner_radius: 15 * k, h: 18 * k, kerb_w: 6 * k, soil_drop: 2 * k, bench: true, bench_w: 14 * k, seat_h: 14 * k, at: [-600 * k, 0, 500 * k] },
      { type: 'planter_bed', shape: 'ring', r: 60 * k, inner: 30 * k, at: [-600 * k, 0, 800 * k] },
      { type: 'pool', w: 200 * k, d: 100 * k, corner_radius: 40 * k, depth: 14 * k, freeboard: 3 * k, rim_w: 9 * k, floor_t: 4 * k, at: [0, 0, 900 * k] },
      { type: 'pool', shape: 'ring', r: 100 * k, inner: 40 * k, sunk: true, rim_h: 2 * k, at: [600 * k, 0, 900 * k] },
      { type: 'channel', path: [[0, 0, 0], [100 * k, 0, 60 * k], [200 * k, 0, 0]], w: 24 * k, rim_w: 6 * k, depth: 12 * k, at: [0, 0, 1300 * k] },
      { type: 'channel', r: 150 * k, arc: 120, w: 30 * k, at: [600 * k, 0, 1300 * k] },
      { type: 'fountain', r: 80 * k, tiers: 3, jets: 7, h: 70 * k, jet_h: 40 * k, depth: 14 * k, rim_w: 9 * k, at: [-600 * k, 0, 1300 * k] },
    ] });
    return { g: worldGeo(exportGLB(e, 'gw').g), reply: { create: replyM(c, st), parts: c.parts.map((x) => [x.type, x.triangles, x.body]) } };
  },
  // E4 plants: tree h / w / r, shrub h / w, hedge path / h / w, flower_bed outline | w + d | r, h, kerb {h, w},
  // grass h / w, potted_plant h + pot {h, r}; the part reply's plant record (h_m, w_m, crown_m, kerb_m, pot_m)
  'model_create (plants)': (e, k, st) => {
    const c = e.run('model_create', { name: 'pl', unwrap: false, ...st, parts: [
      { type: 'tree', kind: 'blossom', h: 160 * k, w: 150 * k, r: 7 * k, seed: 2 },
      { type: 'tree', kind: 'palm', h: 200 * k, seed: 4, at: [200 * k, 0, 0] },
      { type: 'shrub', h: 28 * k, w: 40 * k, blossom: 0.5, at: [-120 * k, 0, 0] },
      { type: 'hedge', path: [[0, 0], [60 * k, 30 * k], [120 * k, 0]], h: 36 * k, w: 22 * k, at: [0, 0, 150 * k] },
      { type: 'hedge', path: [[0, 0, 0], [80 * k, 0, 0]], h: 30 * k, style: 'rounded', at: [0, 0, -150 * k] },
      { type: 'flower_bed', outline: [[0, 0], [64 * k, 0], [64 * k, 32 * k], [0, 40 * k]], h: 10 * k, kerb: { h: 14 * k, w: 6 * k }, at: [-200 * k, 0, 100 * k] },
      { type: 'flower_bed', w: 50 * k, d: 30 * k, h: 9 * k, at: [-200 * k, 0, -100 * k] },
      { type: 'flower_bed', r: 30 * k, at: [-300 * k, 0, 0] },
      { type: 'grass', h: 12 * k, w: 8 * k, at: [300 * k, 0, 100 * k] },
      { type: 'potted_plant', plant: 'conifer', h: 80 * k, pot: { h: 20 * k, r: 12 * k }, at: [300 * k, 0, -100 * k] },
    ] });
    const pl = c.parts.map((x) => (x.plant ? [x.type, x.triangles, x.plant.h_m ?? null, x.plant.w_m ?? null, x.plant.crown_m ?? null, x.plant.kerb_m ?? null, x.plant.pot_m ?? null, x.plant.area_m2 ?? null, x.plant.length_m ?? null] : null));
    return { g: worldGeo(exportGLB(e, 'pl').g), reply: { create: replyM(c, st), plants: pl } };
  },
  model_update: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: BOX2(k), sockets: { top: { part: 'body', at: [0, 30 * k, 0] } } });
    const u1 = e.run('model_update', { name: 'm', set: { 0: { w: 50 * k, bevel: 2 * k } }, add: [{ type: 'cylinder', name: 'pipe', r: 6 * k, h: 20 * k, at: [0, 40 * k, 0], color: '#777777' }] });
    const u2 = e.run('model_update', { name: 'm', sockets: { top: { part: 'body', at: [0, 34 * k, 2 * k] }, side: { at: [25 * k, 10 * k, 0] } }, poses: { up: { parts: { lid: { at: [0, 6 * k, 0] } } } } });
    const u3 = e.run('model_update', { name: 'm', remove: [2], unwrap: { max_island: 64 * k, cohesion: { ao: { distance: 16 * k }, courses: { h: 8 * k, len: 16 * k, joint: 1 * k } } }, set: { 0: { texture: 'stone' } } });
    e.run('model_create', { name: 'mm', unwrap: false, ...st, parts: [{ type: 'box', w: 20 * k, h: 10 * k, d: 10 * k, color: '#777777' }] });
    const u4 = e.run('model_update', { name: 'mm', morphs: { wide: { set: { 0: { w: 70 * k, at: [4 * k, 0, 0] } } } } });
    return { g: { m: worldGeo(exportGLB(e, 'm').g).corners, mm: worldGeo(exportGLB(e, 'mm').g).targets }, reply: { u1: replyM(u1, st), u2: replyM(u2, st), u3: replyM(u3, st), u4: replyM(u4, st), info: replyM(e.run('model_info', { name: 'm' }), st) } };
  },
  model_create: (e, k, st) => {
    e.run('model_create', { name: 'base', unwrap: false, ...st, parts: [{ type: 'box', w: 16 * k, h: 16 * k, d: 16 * k, color: '#558855' }] });
    const c = e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [
      { type: 'model', model: 'base', at: [80 * k, 0, 0] },
      { type: 'box', w: 40 * k, h: 30 * k, d: 20 * k, texture: 'stone', bevel: 2 * k, at: [10 * k, 0, 0] },
      { type: 'cylinder', r: 8 * k, h: 40 * k, at: [-30 * k, 0, 0], color: '#777777', rotate: [0, 0, 90] },
      { type: 'room', cell: 64 * k, cells: [2, 1], h: 96 * k, at: [0, 0, 80 * k] },
      { type: 'wing', span: 60 * k, root: 30 * k, tip: 12 * k, vtol: true, pod_r: 5 * k, at: [0, 40 * k, 0] },
      { type: 'hull', length: 120 * k, width: 40 * k, height: 30 * k, panel_lines: { every: 24 * k, rings: [0.5] }, at: [0, 0, -120 * k] },
    ], sockets: { top: { at: [0, 40 * k, 0] } } });
    return { g: worldGeo(exportGLB(e, 'm').g), reply: { create: replyM(c, st), info: replyM(e.run('model_info', { name: 'm' }), st) } };
  },
  model_pose: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: BOX2(k) });
    e.run('model_pose', { name: 'm', pose: 'up', parts: { lid: { rot: [-30, 0, 0], at: [0, 6 * k, 0] } } });
    e.run('model_animate', { name: 'm', clip: 'open', keys: [{ t: 0, pose: 'rest' }, { t: 1, parts: { lid: { rot: [-40, 0, 0], at: [0, 4 * k, 0] } } }] });
    return { g: worldGeo(exportGLB(e, 'm').g) };
  },
  model_preview: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: BOX2(k), poses: { up: { parts: { lid: { at: [0, 6 * k, 0] } } } } });
    const a = e.run('model_preview', { name: 'm', renderer: 'software', size: 96, view: { pos: [60 * k, 50 * k, 120 * k], look: [0, 15 * k, 0] } });
    const b = e.run('model_preview', { name: 'm', renderer: 'software', size: 96, pose: 'up', view: { pos: [60 * k, 50 * k, 120 * k], look: [0, 15 * k, 0] } });
    const c = e.run('model_preview', { name: 'm', renderer: 'software', size: 96, parts: { lid: { rot: [-40, 0, 0], at: [0, 4 * k, 0] } }, views: [{ pos: [-60 * k, 80 * k, 90 * k], look: [0, 15 * k, 0] }] });
    return { img: [a.image, b.image, c.image].map(sha).join('|'), ink: [a.image, b.image, c.image].map(ink) };
  },
  model_render: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: BOX2(k) });
    const r = e.run('model_render', { name: 'm', canvas: 'r', camera: { pos: [60 * k, 50 * k, 120 * k], look: [0, 15 * k, 0] }, size: [64, 64], parts: { lid: { rot: [-30, 0, 0] } } });
    return { img: sha(r.image), ink: [ink(r.image)] };
  },
  model_export: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'room', cell: 64 * k, cells: [2, 1], h: 96 * k }, { type: 'light', at: [0, 60 * k, 0], range: 96 * k }] });
    const x = exportGLB(e, 'm', { probes: { spacing: 32 * k }, lightmap: { samples: 4, texel: 8 * k, sun: false }, bake_ao: { samples: 4, distance: 24 * k, texel: 4 * k }, thickness: { distance: 16 * k }, collision: { type: 'boxes', cell: 16 * k }, occluder: 'boxes', cull: { rooms: [{ name: 'a', min: [-64 * k, 0, -32 * k], max: [0, 96 * k, 32 * k] }, { name: 'b', min: [0, 0, -32 * k], max: [64 * k, 96 * k, 32 * k] }], step: 4 * k, probe: 8 * k } });
    const meta = JSON.parse(fs.readFileSync(x.r.meta, 'utf8'));
    const m = (px, mm) => (mm !== undefined ? mm : px / 32);
    return { g: worldGeo(x.g), reply: { probes: meta.probes.count, probe0: meta.probes.positions?.[0] ?? meta.probes.grid, collision: meta.collision.boxes, cull: meta.cull?.portals ?? meta.cull, ao: m(meta.ao?.distance_px, meta.ao?.distance_m), thick: m(meta.thickness?.distance_px, meta.thickness?.distance_m), lm: meta.lightmap?.size } };
  },
  model_material: (e, k, st) => {
    e.run('create', { name: 'stone_h', width: 16 });
    e.run('draw', { canvas: 'stone_h', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#202020' }, { op: 'rect', x: 4, y: 4, w: 6, h: 5, color: '#e0e0e0' }] });
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 32 * k, h: 32 * k, d: 32 * k, texture: 'stone', material: 'gl' }, { type: 'box', w: 8 * k, h: 8 * k, d: 8 * k, at: [40 * k, 0, 0], color: '#88aaff', material: { preset: 'glass_canopy', transmission: { factor: 1, thickness: 3 * k } } }], materials: { gl: { transmission: { factor: 1, thickness: 4 * k, attenuation: { color: '#88ccff', distance: 16 * k } }, height: { scale: 2 * k, bias: 1 * k } } } });
    e.run('model_material', { name: 'm', material: 'gl2', set: { transmission: { factor: 0.5, thickness: 2 * k }, height: 3 * k } });
    return { g: worldGeo(exportGLB(e, 'm', { profile: 'three' }).g), mats: true };
  },
  model_damage: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 40 * k, h: 50 * k, d: 30 * k, texture: 'stone' }] });
    const r = e.run('model_damage', { name: 'm', states: [{ name: 'hit', amount: 0.7, seed: 3, regions: [{ at: [0, 25 * k, 15 * k], r: 10 * k }] }] });
    const x = exportGLB(e, 'm');
    const dg = parseGLB(fs.readFileSync(path.join(path.dirname(x.r.file), 'm.damage.glb')));
    return { g: worldGeo(dg), reply: { states: r.states.map((s) => [s.name, s.triangles, JSON.stringify(s.features)]) } };
  },
  model_fracture: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', id: 'plate', w: 64 * k, h: 32 * k, d: 8 * k, color: '#777777' }] });
    const r = e.run('model_fracture', { name: 'm', parts: [{ part: 'plate', pieces: 4 }] });
    const x = exportGLB(e, 'm');
    const dg = parseGLB(fs.readFileSync(path.join(path.dirname(x.r.file), 'm.damage.glb')));
    return { g: worldGeo(dg), reply: { chunks: r.groups.map((q) => [q.chunks, q.triangles, q.volume_units3]) } };
  },
  model_skeleton: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 10 * k, h: 64 * k, d: 10 * k, at: [0, 32 * k, 0], color: '#888888' }] });
    e.run('model_skeleton', { name: 'm', skeleton: { bones: { a: { head: [0, 0, 0] }, b: { parent: 'a', head: [0, 32 * k, 0] }, c: { parent: 'b', head: [0, 64 * k, 0], tail: [0, 70 * k, 0] } }, sockets: { top: { bone: 'c', at: [0, 66 * k, 0] } }, constraints: [{ type: 'aim', bone: 'c', target: [0, 80 * k, 20 * k], weight: 0.5 }] } });
    e.run('model_skin', { name: 'm', skin: { method: 'heat', blend: 2 * k, paint: [{ bone: 'c', region: { sphere: [0, 64 * k, 0, 8 * k] }, weight: 1 }], shapes: { bulge: { sculpt: [{ sphere: [0, 32 * k, 0, 10 * k], inflate: 2 * k }] } } } });
    e.run('model_animate', { name: 'm', clip: 'slide', keys: [{ t: 0, bones: { b: { at: [16 * k, 0, 0] } }, targets: { aimp: [0, 90 * k, 0] } }, { t: 1, bones: { b: { at: [0, 0, 0], rot: [0, 0, 20] } } }] });
    e.run('model_pose', { name: 'm', pose: 'lean', bones: { b: { rot: [10, 0, 0], at: [0, 2 * k, 0] } } });
    return { g: worldGeo(exportGLB(e, 'm').g), reply: { info: replyM(e.run('model_info', { name: 'm' }), st) } };
  },
  model_generate: (e, k, st) => {
    e.run('model_create', { name: 'ship', unwrap: false, ...st, ...(st.style ? { class: 'vehicle_small' } : {}), parts: [{ type: 'hull', id: 'hull', length: 640 * k, width: 192 * k, height: 128 * k, shell: 4 * k }] });
    const r = e.run('model_generate', { kind: 'interior', ship: 'ship', name: 'inner', seed: 2, cell: 64 * k, deck_h: 96 * k });
    const m = st.style ? (v) => v : (v) => v / 32; // reply in metres
    const notes = JSON.parse(fs.readFileSync(path.join(e.home, 'models', 'inner.json'), 'utf8')).notes;
    return { g: worldGeo(exportGLB(e, 'inner').g), reply: { rooms: r.rooms.map((x) => [x.kind, x.at.map(m)]), doors: r.doors.map((x) => x.at.map(m)), deck_y: m(r.deck_y), deck_note: Number(notes.match(/deck at y ([\d.]+)/)[1]) / (st.style ? 1 : 32), alignment: r.alignment.map((x) => [x.room, st.style ? x.gap_m : x.gap_px / 32]) } };
  },
  model_boolean: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 40 * k, h: 40 * k, d: 40 * k, color: '#777777' }, { type: 'box', w: 20 * k, h: 60 * k, d: 20 * k, at: [10 * k, 0, 0], color: '#777777' }] });
    e.run('model_boolean', { name: 'm', out: 'u' });
    e.run('model_remesh', { name: 'm', method: 'voxel', voxel: 0.05, out: 'v' });
    e.run('model_decimate', { name: 'm', ratio: 0.5, out: 'd' });
    return { g: { u: worldGeo(exportGLB(e, 'u').g).corners, v: worldGeo(exportGLB(e, 'v').g).corners, d: worldGeo(exportGLB(e, 'd').g).corners } };
  },
  model_unwrap: (e, k, st) => {
    const P = [{ type: 'box', w: 40 * k, h: 30 * k, d: 20 * k, texture: 'stone' }, { type: 'cylinder', r: 8 * k, h: 40 * k, at: [30 * k, 0, 0], texture: 'stone' }, { type: 'box', w: 60 * k, h: 4 * k, d: 40 * k, at: [0, -4 * k, 0], texture: 'stone' }];
    e.run('model_create', { name: 'm', ...st, parts: P, unwrap: { max_island: 64 * k, cohesion: { ao: { distance: 16 * k }, contact: { width: 3 * k }, grime: { height: 10 * k, noise: 6 * k }, courses: { h: 8 * k, len: 16 * k, joint: 1 * k } } } });
    const g = exportGLB(e, 'm').g;
    return { g: { corners: worldGeo(g).corners } };
  },
  model_weights: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 10 * k, h: 64 * k, d: 10 * k, at: [0, 32 * k, 0], color: '#888888' }] });
    e.run('model_skeleton', { name: 'm', skeleton: { template: 'chain', count: 3, from: [0, 64 * k, 0], to: [0, 0, 0] } });
    e.run('model_skin', { name: 'm', skin: { method: 'heat' } });
    const r = e.run('model_weights', { name: 'm', bone: 'chain_1', views: [{ pos: [80 * k, 40 * k, 80 * k], look: [0, 32 * k, 0] }], size: 64 });
    return { img: sha(r.image), ink: [ink(r.image)] };
  },
  model_visibility: (e, k, st) => {
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'room', cell: 64 * k, cells: [2, 1], h: 96 * k }] });
    const r = e.run('model_visibility', { name: 'm', path: path.join(tmp(), 'm.vis.json'), cells: [{ name: 'a', min: [-2, 0, -1], max: [0, 3, 1] }, { name: 'b', min: [0, 0, -1], max: [2, 3, 1] }], step: 0.25 });
    const v = JSON.parse(fs.readFileSync(r.file, 'utf8'));
    assert.ok(v.portals.length > 0, 'the doorway between the two cells is found');
    return { reply: { cells: v.cells, portals: v.portals, pvs: v.pvs, stats: v.stats, occluders: v.occluders, reply_portals: r.portals } };
  },
  // P0.6 art_asset critique: tolerances are metres, the reply and the fix calls are in the model's unit
  // (px | m): a floating handle, a crate sunk into the deck, sharp edges give the same issues and fixes
  asset_critique: (e, k, st) => {
    // (P1.1: the smooth normal pass shades a smooth model unlike a pixel one: the smooth twin takes
    // normals:"flat" so both shade alike and only the units differ)
    e.run('model_create', { name: 'c', unwrap: false, ...st, ...(st.style ? { normals: 'flat' } : {}), parts: [
      { type: 'box', name: 'deck', w: 20 * k, h: 2 * k, d: 12 * k, at: [0, 4 * k, 0], bevel: 0.3 * k, color: '#777777' },
      { type: 'box', name: 'handle', w: 1 * k, h: 8 * k, d: 1 * k, at: [-10.9 * k, 6 * k, 0], bevel: 0.2 * k, color: '#777777' },
      { type: 'box', name: 'crate', w: 8 * k, h: 6 * k, d: 8 * k, at: [0, 5.6 * k, 0], color: '#777777' },
    ] });
    const r = e.run('asset_critique', { name: 'c', style: 'smooth', full: true });
    const m = st.style ? 1 : 1 / 32, parts = e.models.get('c').parts;
    const mag = (x) => Object.fromEntries(Object.entries(x.measure || {}).filter(([kk, v]) => typeof v === 'number' && ['gap', 'depth', 'distance', 'open_len', 'sharp_len'].includes(kk)).map(([kk, v]) => [kk, v * m]));
    const issues = r.issues.map((x) => [x.id, x.severity, x.fix_kind, JSON.stringify(x.part ?? x.parts), mag(x), x.apply ? setLengths(parts, x.apply.args.set, m) : null]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.equal(r.metrics.model.unit, st.style ? 'm' : 'px');
    return { reply: { score: r.score, verdict: r.verdict, issues } };
  },
  fp_sweep: (e, k, st) => {
    // the fp pipeline works in cm: the pixel twin is a scale-100 (cm) model, the smooth one metres
    const c = st.style ? 1 / 100 : 1;
    e.run('model_create', { name: 'gun', unwrap: false, ...(st.style ? { style: 'smooth', class: 'fp_weapon' } : { scale: 100 }), fp: { kind: 'gun', class: 'rifle' }, parts: [{ type: 'box', name: 'receiver', w: 4 * c, h: 8 * c, d: 70 * c, at: [0, 0, -30 * c], color: '#333333' }], sockets: { grip: { part: 'receiver', at: [0, 0, 0] }, muzzle: { part: 'receiver', at: [0, 4 * c, -65 * c] }, sight: { part: 'receiver', at: [0, 8 * c, -20 * c] }, support: { part: 'receiver', at: [0, 0, -40 * c] } } });
    const out = tmp();
    const r = e.run('fp_sweep', { out, guns: ['gun'], mags: [], attachments: [], items: [], step: 45, states: false });
    const man = JSON.parse(fs.readFileSync(path.join(out, 'manifest', 'fp_guns.json'), 'utf8'));
    const sw = man.sweeps.gun;
    assert.ok(sw.anchors.muzzle.length > 0, 'muzzle anchors per cell');
    return { reply: { cell: r.guns.gun.cell, cells: r.guns.gun.cells, px_per_m: r.px_per_m, yaw: sw.yaw, pitch: sw.pitch, anchors: sw.anchors, sweep_px_per_m: sw.px_per_m } };
  },
};
/** Ops whose args are not lengths at all (nothing to twin); every other model op needs a TWINS case. */
const NO_TWIN = {
  model_figure: 'metres only (O1: everything comes from the blueprint figure, a smooth model; a pixel model is refused): no length arguments to twin',
  model_compare: 'metres only (a blueprint or an image; the reply is IoU and regions in metres): no length arguments to twin',
  model_refs: 'metres only (Y2: references are placed in metres by align or by the model\'s bounds; outlines come back in blueprint metres): no pixel twin',
  model_form: 'metres only (a form is metres by definition, like a blueprint; a new model is smooth): no pixel twin', model_blueprint: 'metres only (blueprint units "m"; a new model is smooth): no pixel twin', model_build_layers: 'metres only, like model_blueprint (parts written in metres)', model_linework: 'metres only, like model_blueprint', model_build_place: 'metres only, like model_blueprint (a place plan in metres; a pixel model is refused)',
  model_info: 'name only', model_list: 'no model args', model_delete: 'name only', model_livery: 'paints a canvas from the hull (no length args)', model_budget: 'class / lod ratios (counts)',
  fp_batch: 'names (fp models come through fpDef like fp_sweep)', fp_check: 'names', fp_kit: 'writes kit (pixel cm) models', fp_sweep2d: 'reads finished sweeps',
  model_animate: 'covered by model_pose and model_skeleton', model_skin: 'covered by model_skeleton',
  model_remesh: 'covered by model_boolean', model_decimate: 'covered by model_boolean', model_cluster_lod: 'units args (same numbers in both styles) like model_visibility',
  model_check: 'needs an fp arms rig + gun; both go through unitDef in holdSetup, the same path model_render hold uses',
  // A1 archetypes: the output is always style:"smooth" (metres) and style:"pixel" is refused, so there is no pixel twin;
  // the metre test below ('A1 archetype numbers are metres') covers the lengths in choices
  asset_design: 'smooth only (pixel refused): see the A1 metre test', asset_vary: 'smooth only: re-designs from the recipe (A1 metre test)',
  project_review: 'G1: a project name, a page offset, model names (the style check inside is twinned in test/projectstyle.test.js)', project_brief: 'G1: a project name (no model args)', project_update: 'G1: project fields only; models are read to count role-colour users when the style is removed', project_delete: 'G1: a project name; models are read to count role-colour users',
};

test('registry discovery: every model op, its args and its definition reads are classified', () => {
  const ops = modelOpNames(OP_FUNCS);
  for (const must of ['model_preview', 'model_render', 'model_export', 'model_damage', 'model_generate', 'model_unwrap', 'model_material', 'fp_sweep']) assert.ok(ops.includes(must), `discovered ${must}`);
  assert.deepEqual(scanActions(OP_FUNCS, ACTION_ARGS), [], 'classify these args in ACTION_ARGS (src/model/style.js)');
  assert.deepEqual(scanDefReads(OP_FUNCS, DEF_FIELDS), [], 'classify these definition fields in DEF_FIELDS (src/model/style.js)');
  for (const k of MODEL_KEYS) assert.ok(DEF_FIELDS.converted.includes(k) || DEF_FIELDS.not.includes(k), `model key ${k} classified`);
  // the scan bites: a new op that loads a model, a new arg read, a length dropped from a table
  const fake = { ...OP_FUNCS, model_new_thing(a) { const def = modelDefs(this).get(a.name); return { r: a.reach * 2, w: def.wobble }; } };
  const got = scanActions(fake, ACTION_ARGS).join('\n') + '\n' + scanDefReads(fake, DEF_FIELDS).join('\n');
  assert.match(got, /model_new_thing: loads a model but has no ACTION_ARGS entry/);
  const got2 = scanActions(fake, { ...ACTION_ARGS, model_new_thing: {} }).join('\n') + '\n' + scanDefReads(fake, DEF_FIELDS).join('\n');
  assert.match(got2, /model_new_thing\.reach/);
  assert.match(got2, /def model_new_thing: def\.wobble/);
  const lessCam = { ...ACTION_ARGS, model_render: { ...ACTION_ARGS.model_render, lengths: Object.fromEntries(Object.entries(ACTION_ARGS.model_render.lengths).filter(([x]) => x !== 'camera')) } };
  assert.match(scanActions(OP_FUNCS, lessCam).join('\n'), /model_render\.camera/);
  // every op with length-carrying args has a twin case (or a reason it needs none)
  for (const op of ops) assert.ok(TWINS[op] || NO_TWIN[op], `op ${op}: add a TWINS case (test/style.test.js) or a NO_TWIN reason`);
});
function modelDefs() { return new Map(); } // the fake op's loader (never called; the scan reads its source)
test('registry discovery: words in a message or a comment are not calls (INT7: "is stored (form ..)" in an X8 error made fx / planet ops look like model loaders)', () => {
  const ops = {
    text_only(a) { if (!a) throw new Error(`the path is stored (form {name}); models (${a}) and modelDefs (x) are words here`); return 'getModel (not a call)'; }, // models(a) in a comment
    real_call(a) { const d = modelDefs(this).get(`${a.name}`); return d; },
    in_template(a) { return `${modelDefs(this).get(a.name) ? 'y' : 'n'}`; },
    after_regex(a) { const r = /["'`]/g; return String(a).replace(r, '') + modelDefs(this).size; },
  };
  assert.deepEqual(modelOpNames(ops), ['after_regex', 'in_template', 'real_call']);
});

for (const [op, run] of Object.entries(TWINS)) {
  test(`twin ${op}: pixel N px = smooth N/32 m (geometry, transforms, material lengths, reply numbers); smooth geometry independent of density`, () => {
    const out = {};
    for (const [lab, smooth, td] of [['pixel', false], ['s32', true, 32], ['s64', true, 64], ['s512', true, 512], ['s2048', true, 2048]]) {
      const { e, k, st } = twinEngine(smooth, td);
      out[lab] = run(e, k, st);
      // exact expected socket node names per style: smooth <key>, pixel socket_<key> (the twins map sockets by key, so the names are checked here)
      for (const nm of out[lab].g?.sockNodes ?? []) { const [name, key] = nm.split('='); assert.equal(name, smooth ? key : `socket_${key}`, `${op} ${lab}: the node of socket ${key}`); }
    }
    const p = out.pixel;
    // the case must exercise something: geometry, drawn pixels or reply numbers
    if (p.g?.tris !== undefined) assert.ok(p.g.tris > 0, `${op}: the pixel twin exports triangles`);
    else if (p.g) for (const [kk, v] of Object.entries(p.g)) assert.ok(v.length > 0, `${op}: ${kk} has geometry`);
    if (p.ink) assert.ok(p.ink.every((n) => n > 50), `${op}: every image draws the model (${p.ink})`);
    const near = (x, y, w) => { if (typeof x === 'number') assert.ok(Math.abs(x - y) <= 1e-4 * Math.max(1, Math.abs(x)), `${w}: ${x} vs ${y}`); else if (Array.isArray(x)) x.forEach((v, i) => near(v, y?.[i], `${w}[${i}]`)); else if (x && typeof x === 'object') for (const kk of Object.keys(x)) near(x[kk], y?.[kk], `${w}.${kk}`); else assert.equal(y, x, w); };
    for (const [base, lab] of [['pixel', 's32'], ['s32', 's64'], ['s32', 's512'], ['s32', 's2048']]) {
      const a = out[base], b = out[lab], what = `${op} ${base} vs ${lab}`;
      if (a.g) {
        if (a.g.corners !== undefined && a.g.nodes !== undefined) sameGeo(a.g, b.g, what, base === 'pixel');
        else assert.deepEqual(b.g, a.g, what);
      }
      if (a.reply) near(a.reply, b.reply, `${what} reply`);
      if (a.img) { assert.equal(b.img, a.img, `${what} image`); assert.deepEqual(b.ink, a.ink, `${what} drawn pixels`); }
    }
  });
}

test('twin socket node names are exact per style: smooth writes <key>, pixel socket_<key> (the twin fingerprint maps them by key)', () => {
  const names = (smooth) => {
    const { e, k, st } = twinEngine(smooth);
    e.run('model_create', { name: 'm', unwrap: false, ...st, parts: BOX2(k), sockets: { top: { part: 'body', at: [0, 30 * k, 0] }, side: { at: [25 * k, 10 * k, 0] } } });
    return worldGeo(exportGLB(e, 'm').g).sockNodes;
  };
  assert.deepEqual(names(false), ['socket_side=side', 'socket_top=top']);
  assert.deepEqual(names(true), ['side=side', 'top=top']);
});

test('probe item 1: material lengths in metres: thicknessFactor 0.125 m, attenuation 0.5 m, height scale 1/16 m in both styles', () => {
  const { e, k, st } = twinEngine(true);
  e.run('create', { name: 'stone_h', width: 16 });
  e.run('draw', { canvas: 'stone_h', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#202020' }, { op: 'rect', x: 4, y: 4, w: 6, h: 5, color: '#e0e0e0' }] });
  e.run('model_create', { name: 'g', unwrap: false, ...st, parts: [{ type: 'box', w: 32 * k, h: 32 * k, d: 32 * k, texture: 'stone', material: 'gl' }], materials: { gl: { transmission: { factor: 1, thickness: 4 * k, attenuation: { color: '#88ccff', distance: 16 * k } }, height: { scale: 2 * k, bias: 0 } } } });
  const m = exportGLB(e, 'g', { profile: 'three' }).g.json.materials.find((x) => x.extensions?.KHR_materials_volume);
  assert.equal(m.extensions.KHR_materials_volume.thicknessFactor, 0.125);
  assert.equal(m.extensions.KHR_materials_volume.attenuationDistance, 0.5);
  assert.equal(m.extras.heightTexture.scale, 0.0625);
});

test('probe item 2: the damage action itself (reply + contact sheet) sees the metre regions', () => {
  const runs = [false, true].map((s) => { const { e, k, st } = twinEngine(s); e.run('model_create', { name: 'm', unwrap: false, ...st, parts: [{ type: 'box', w: 40 * k, h: 50 * k, d: 30 * k, texture: 'stone' }] }); return e.run('model_damage', { name: 'm', states: [{ name: 'hit', amount: 0.7, seed: 3, regions: [{ at: [0, 25 * k, 15 * k], r: 10 * k }] }] }); });
  assert.ok(runs[0].states[1].triangles > 24, 'pixel damage happens');
  assert.equal(runs[1].states[1].triangles, runs[0].states[1].triangles);
  assert.deepEqual(runs[1].states[1].features, runs[0].states[1].features);
});

test('probe item 5: unwrap on create: metre courses accepted; a bad one is refused in metres', () => {
  const { e, st } = twinEngine(true);
  e.run('model_create', { name: 'u', ...st, parts: [{ type: 'box', w: 1, h: 1, d: 1, texture: 'stone' }], unwrap: { cohesion: { courses: { h: 0.25, len: 0.5 } } } });
  assert.throws(() => e.run('model_create', { name: 'u2', ...st, parts: [{ type: 'box', w: 1, h: 1, d: 1, texture: 'stone' }], unwrap: { cohesion: { courses: { h: 20 } } } }), /courses\.h must be 0\.0625\.\.8 m in style smooth \(got 20 m\)/);
  assert.throws(() => e.run('model_update', { name: 'u', unwrap: { cohesion: { courses: { h: 20 } } } }), /m in style smooth/);
});

test('probe item 6: unwrap fallback note: one unit-aware suggestion', () => {
  const { e, k } = twinEngine(true);
  const S = [{ type: 'box', w: 40 * k, h: 30 * k, d: 20 * k, texture: 'stone' }, { type: 'cylinder', r: 8 * k, h: 40 * k, at: [30 * k, 0, 0], texture: 'stone' }, { type: 'box', w: 60 * k, h: 4 * k, d: 40 * k, at: [0, -4 * k, 0], texture: 'stone' }];
  const r = e.run('model_create', { name: 'big', style: 'smooth', texel_density: 256, parts: S });
  assert.ok(r.unwrap_note, 'falls back to per-part textures');
  assert.match(r.unwrap_note, /do not fit 1024x1024 at 256 px per metre/);
  assert.doesNotMatch(r.unwrap_note, /texel 0\.\d+ px|texel:0\./, 'no px-unit texel advice');
  // the half-density guess (unwrap:{texel:2}) does not fit this model; the fixes printed are checked ones (F1 item 9)
  const fix = r.unwrap_note.match(/Fix: unwrap:\{texel:([\d.]+)\} \(([\d.]+) px per metre, packs into/);
  assert.ok(fix, r.unwrap_note);
  assert.deepEqual(r.unwrap_note.match(/\{texel:[\d.]+\}/g), [`{texel:${fix[1]}}`], 'one texel suggestion');
  assert.ok(Number(fix[1]) > 1 && Number(fix[1]) !== 2 && Number(fix[2]) < 256, 'a coarser texel, with the density it gives');
  e.run('model_unwrap', { name: 'big', unwrap: { texel: Number(fix[1]) } }); // and it works
});

test('probe item 7: interior reply and stored notes in metres (the twin harness compares the numbers with the pixel twin)', () => {
  const { e } = twinEngine(true);
  e.run('model_create', { name: 'ship', unwrap: false, style: 'smooth', class: 'vehicle_small', parts: [{ type: 'hull', id: 'hull', length: 20, width: 6, height: 4, shell: 0.125 }] });
  const r = e.run('model_generate', { kind: 'interior', ship: 'ship', name: 'inner', seed: 2, cell: 2, deck_h: 3 });
  assert.equal(r.units, 'metres');
  assert.ok(Math.abs(r.deck_y) < 4 && r.rooms.every((x) => x.at.every((v) => Math.abs(v) < 11)), JSON.stringify(r.rooms[0]));
  assert.match(stored(e, 'inner').notes, /rows of 2 m cells/);
});

test('probe item 8: pixel-only generators refuse smooth', () => {
  const { e } = twinEngine(true);
  assert.throws(() => e.run('model_generate', { kind: 'market', name: 'mk', seed: 1, style: 'smooth' }), /writes pixel models/);
  assert.throws(() => e.run('model_generate', { kind: 'mining_colony', name: 'mc', seed: 1, texel_density: 256 }), /writes pixel models/);
  assert.ok(e.run('model_generate', { kind: 'market', name: 'mk', seed: 1 }), 'pixel market still generates');
});

test('probe item 9: style switch converts every stored length; a px-looking smooth grid warns', () => {
  const { e } = twinEngine(false);
  e.run('model_create', { name: 'p', unwrap: false, parts: [{ type: 'box', w: 32, h: 16, d: 16, color: '#777777' }], sockets: { top: { at: [0, 16, 0] } } });
  const r = e.run('model_update', { name: 'p', style: 'smooth' });
  const d = stored(e, 'p');
  assert.deepEqual([d.grid, d.parts[0].w, d.sockets.top.at[1]], [1, 1, 0.5]);
  assert.deepEqual(r.size_m, [1, 0.5, 0.5]);
  assert.ok(r.style_notes.some((n) => /every stored length was converted/.test(n)));
  const w = e.run('model_create', { name: 'gp', unwrap: false, style: 'smooth', grid: 32, parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#777777' }] });
  assert.ok(w.style_notes.some((n) => /grid 32 is metres/.test(n)), JSON.stringify(w.style_notes));
});

test('probe item 10: pixel behaviour change (bug fix): a numeric room cell is the cell size, not a placement', () => {
  const { e } = twinEngine(false);
  e.run('model_create', { name: 'r', unwrap: false, origin: 'parts', parts: [{ type: 'room', cell: 48, cells: [2, 1], h: 96 }] });
  const b = e.run('model_info', { name: 'r' }).bounds_px;
  assert.ok(Math.abs((b.min[0] + b.max[0]) / 2) < 1 && Math.abs((b.min[2] + b.max[2]) / 2) < 1 && b.min[1] < 0, `room stays at the origin: ${JSON.stringify(b)}`);
  assert.ok(Math.abs(b.max[0] - b.min[0] - 96) < 10, 'two 48 px cells');
});

test('probe item 11: px numbers outside part sizes warn; a 200 m ship in vehicle_large does not', () => {
  const { e } = twinEngine(true);
  const s = e.run('model_create', { name: 's', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#777777' }], sockets: { top: { at: [0, 32, 0] } } });
  assert.ok(s.warnings.some((w) => /sockets\.top\.at\[1\] = 32/.test(w)), JSON.stringify(s.warnings));
  const b = e.run('model_create', { name: 'b', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, bevel: 2, color: '#777777' }] });
  assert.ok(b.warnings.some((w) => /bevel = 2/.test(w)), JSON.stringify(b.warnings));
  const ok = e.run('model_create', { name: 'ok', unwrap: false, style: 'smooth', class: 'vehicle_large', parts: [{ type: 'hull', length: 200, width: 40, height: 30 }, { type: 'light', at: [0, 20, 90], range: 60 }], sockets: { nose: { at: [0, 10, 100] } } });
  assert.ok(!(ok.warnings || []).some((w) => /METRES|implausib/.test(w)), JSON.stringify(ok.warnings));
  const fine = e.run('model_create', { name: 'f', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, bevel: 0.02, color: '#777777' }], sockets: { top: { at: [0, 0.5, 0] } } });
  assert.ok(!(fine.warnings || []).some((w) => /METRES|implausib/.test(w)), JSON.stringify(fine.warnings));
});

test('probe item 12: docs: the tool description and the materials topic say metres for smooth', () => {
  const desc = TOOLS.find((x) => x.name === 'art_model').description;
  assert.match(desc, /Units px \(32 = 1 unit; style:"smooth": metres, texel_density px\/m\)/);
  const mt = helpText({ topic: 'materials', full: true });
  assert.match(mt, /thickness:px, attenuation:\{color, distance:px\}\} \(px; metres in smooth\)/);
  assert.match(mt, /height:\{scale:2 px, bias:0 \(metres in smooth\)\}/);
  // (10) the pixel room-cell change is declared as a bug fix
  assert.match(fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'), /Bug fix \(pixel style too\): a room-type part/);
});

// ---------- round 5: the style switch converts every stored length (DEF_LENGTHS); scan blind spots ----------
const ROUNDED_PARTS = (k) => [
  { type: 'shape', points: [[0, 0], [40 * k, 0, 6 * k], [40 * k, 20 * k, { chamfer: 3 * k }], [30 * k, 30 * k], [10 * k, 30 * k, { bezier: [[24 * k, 36 * k], [16 * k, 36 * k]] }], [0, 20 * k, { r: 4 * k, n: 5 }]], d: 8 * k, tolerance: 0.5 * k, color: '#7a6a5a' },
  { type: 'loft', points: [[-10 * k, -10 * k], [10 * k, -10 * k], [10 * k, 10 * k], [-10 * k, 10 * k, { quad: [0, 16 * k] }]], corner_radius: 3 * k, d: 30 * k, at: [60 * k, 0, 0], color: '#5a6a7a' },
  { type: 'revolve', profile: [[0, 0], [10 * k, 0], [10 * k, 16 * k, 3 * k], [5 * k, 24 * k, 2 * k], [5 * k, 40 * k], [0, 40 * k]], segments: 16, corner_radius: 1 * k, at: [-40 * k, 0, 0], color: '#6a7a5a' },
  { type: 'tube', path: [[0, 0, 0], [0, 10 * k, 40 * k], [20 * k, 10 * k, 70 * k]], curve: 'catmull', profile: [[-4 * k, -3 * k], [4 * k, -3 * k], [4 * k, 3 * k, { r: 1.5 * k }], [-4 * k, 3 * k]], corner_radius: 1.2 * k, tolerance: 0.25 * k, at: [0, 0, 40 * k], color: '#4a4f58' },
  { type: 'sweep', path: [[0, 0, 0], [30 * k, 0, 0]], profile: [[0, 0], [6 * k, 0], [6 * k, 6 * k], [0, 6 * k]], spline: true, at: [0, 40 * k, 0], color: '#58504a' },
  { type: 'dome', r: 20 * k, h: 12 * k, corner_radius: 2 * k, at: [0, 0, -60 * k], color: '#6a5a7a' },
];
/** A scene (package E1) with every scene length: k = 1 (px) or 1/32 (metres). Needs a 'base' model (a 16 px cube). */
const SCENE_DEF = (k) => ({ unwrap: false,
  scene: { ground: 'g', seed: 3, paths: [{ name: 'p', points: [[-60 * k, 4 * k], [60 * k, -4 * k]], width: 16 * k }], regions: [{ name: 'r', polygon: [[-60 * k, -60 * k], [60 * k, -60 * k], [60 * k, 60 * k]] }], zones: [{ name: 'z', polygon: [[-100 * k, -100 * k], [0, -100 * k], [0, 100 * k], [-100 * k, 100 * k]] }], open: ['r', [[70 * k, 70 * k], [90 * k, 70 * k], [90 * k, 90 * k]]] },
  parts: [
    { type: 'model', model: 'base', name: 'g', scale: [8, 0.25, 8], at: [0, -4 * k, 0] },
    { type: 'model', model: 'base', name: 'a', at: [-30 * k, 2 * k, -30 * k], yaw: 30 },
    { type: 'model', model: 'base', next_to: 'a', side: '+x', gap: 8 * k, facing: [40 * k, 40 * k] },
    { type: 'model', model: 'base', at: [-30 * k, 0, 30 * k], on: 'a.top' },
    { type: 'group', name: 'gr', at: [30 * k, 0, 30 * k], yaw: 10, parts: [{ type: 'model', model: 'base', at: [4 * k, 0, 0] }], repeat: { ring: { count: 3, r: 20 * k, angle: 15 }, jitter: 2 * k, seed: 5 } },
    { type: 'model', model: 'base', at: [0, 0, 2 * k], repeat: { along: { path: 'p', spacing: 40 * k, side: 'both', offset: 20 * k, start: 10 * k } } },
    { type: 'model', model: 'base', name: 'rw', at: [-40 * k, 0, -40 * k], repeat: { row: { count: 3, step: [24 * k, 0, 0] } }, overrides: { rw_1: { move: [0, 0, 6 * k] }, rw_2: { at: [0, 2 * k, 0], yaw: 20 }, rw_3: { remove: true } } },
    { type: 'model', model: 'base', at: [40 * k, 0, -40 * k], repeat: { grid: { count: [2, 2], step: [20 * k, 20 * k] } } },
    { type: 'scatter', model: 'base', on: 'g', count: 6, min_distance: 20 * k, avoid: ['p', { circle: [0, 0, 10 * k] }, { polygon: [[50 * k, 50 * k], [64 * k, 50 * k], [64 * k, 64 * k]] }], clearance: 2 * k, lift: 1 * k, within: [[-64 * k, -64 * k], [64 * k, -64 * k], [64 * k, 64 * k], [-64 * k, 64 * k]], seed: 2 },
  ] });
/** A pixel model carrying every stored length kind of DEF_LENGTHS (rigid) + a skinned one (skeleton, skin). */
function everyLengthModels(e) {
  e.run('create', { name: 'stone_h', width: 16 });
  e.run('draw', { canvas: 'stone_h', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#202020' }, { op: 'rect', x: 4, y: 4, w: 6, h: 5, color: '#e0e0e0' }] });
  e.run('model_create', { name: 'base', unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#558855' }] });
  e.run('model_create', {
    name: 'all', grid: 32, origin: [8, 0, 0], uv_origin: [16, 0, 16], merge: { weld: 1 }, overlays: [{ texture: 'stone', where: 'bottom', falloff: 8 }],
    parts: [
      { type: 'box', name: 'body', w: 40, h: 30, d: 20, texture: 'stone', bevel: 2, material: 'gl' },
      { type: 'box', name: 'lid', parent: 'body', w: 40, h: 4, d: 20, at: [0, 30, 0], pivot: [0, 0, -10], texture: 'stone' },
      { type: 'cylinder', r: 8, h: 40, at: [-40, 0, 0], texture: 'stone', rotate: [0, 0, 90] },
      { type: 'room', cell: 64, cells: [2, 1], h: 96, at: [0, 0, 120] },
      { type: 'wing', span: 60, root: 30, tip: 12, at: [0, 60, 0] },
      { type: 'hull', length: 120, width: 40, height: 30, at: [0, 0, -160], panel_lines: { every: 24 } },
      { type: 'light', at: [0, 80, 0], range: 96 },
      { type: 'tube', from: [0, 0, 40], to: [60, 0, 40], sag: 8, r: 2, color: '#444444' },
    ],
    sockets: { top: { part: 'body', at: [0, 30, 0] } },
    poses: { up: { parts: { lid: { rot: [-30, 0, 0], at: [0, 6, 0] } } } },
    clips: { open: { keys: [{ t: 0, pose: 'rest' }, { t: 1, parts: { lid: { rot: [-40, 0, 0], at: [0, 4, 0] } } }] } },
    weapon: { grips: { grip_main: { part: 'body', at: [0, 0, 10] } } },
    materials: { gl: { transmission: { factor: 1, thickness: 4, attenuation: { color: '#88ccff', distance: 16 } }, height: { scale: 2, bias: 1 } } },
    unwrap: { max_island: 64, cohesion: { ao: { distance: 16 }, contact: { width: 3 }, grime: { height: 10, noise: 6 }, courses: { h: 8, len: 16, joint: 1 } } },
  });
  // a layout of a placed model (no single atlas there)
  // + cull rooms (not exported with named parts or morphs)
  e.run('model_create', { name: 'nest', unwrap: false, parts: [{ type: 'model', model: 'base', at: [80, 0, 0] }, { type: 'model', model: 'base', at: [0, 16, 0], rotate: [0, 45, 0] }, { type: 'room', cell: 64, cells: [2, 1], h: 96, at: [0, 0, 120] }], cull: { rooms: [{ name: 'a', min: [-64, 0, 88], max: [0, 96, 152] }, { name: 'b', min: [0, 0, 88], max: [64, 96, 152] }], step: 4, probe: 8 } });
  // morphs: on an unrigged model (morph targets are not exported with named parts yet)
  e.run('model_create', { name: 'mo', unwrap: false, parts: [{ type: 'box', id: 'b', w: 20, h: 10, d: 10, color: '#777777' }, { type: 'cylinder', id: 'c', r: 4, h: 12, at: [0, 10, 0], color: '#777777' }, ...ROUNDED_PARTS(1)], morphs: { wide: { set: { b: { w: 60, at: [8, 0, 0] } } }, tall: { set: { c: { h: 30, r_top: 2 } } }, thick: { set: { 0: { d: 20 } } } } });
  e.run('model_damage', { name: 'all', states: [{ name: 'hit', amount: 0.7, seed: 3, regions: [{ at: [0, 15, 10], r: 10 }] }] });
  e.run('model_create', { name: 'sk', unwrap: false, parts: [{ type: 'box', w: 10, h: 64, d: 10, at: [0, 32, 0], color: '#888888' }] });
  e.run('model_skeleton', { name: 'sk', skeleton: { bones: { a: { head: [0, 0, 0] }, b: { parent: 'a', head: [0, 32, 0] }, c: { parent: 'b', head: [0, 64, 0], tail: [0, 70, 0] } }, sockets: { top: { bone: 'c', at: [0, 66, 0] } }, constraints: [{ type: 'aim', bone: 'c', target: [0, 80, 20], weight: 0.5 }] } });
  e.run('model_skin', { name: 'sk', skin: { method: 'heat', blend: 2, paint: [{ bone: 'c', region: { sphere: [0, 64, 0, 8] }, weight: 1 }], shapes: { bulge: { sculpt: [{ sphere: [0, 32, 0, 10], inflate: 2 }] } } } });
  e.run('model_animate', { name: 'sk', clip: 'slide', keys: [{ t: 0, bones: { b: { at: [16, 0, 0] } } }, { t: 1, bones: { b: { at: [0, 0, 0], rot: [0, 0, 20] } } }] });
  e.run('model_pose', { name: 'sk', pose: 'lean', bones: { b: { rot: [10, 0, 0], at: [0, 2, 0] } } });
  // a scene document (E1): scene paths / regions / zones, relative placement, groups, repeats, scatter
  e.run('model_create', { name: 'scn', ...SCENE_DEF(1) });
  return ['all', 'nest', 'mo', 'sk', 'scn'];
}
const STAMP = new Set(['created', 'updated']);
// a stored pixel scale of 32 is the default (the switch back to pixel leaves it unset)
const strip = (d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => !STAMP.has(k) && !(k === 'scale' && Number(v) === 32)));
function nearJSON(x, y, w) {
  if (typeof x === 'number') { assert.ok(typeof y === 'number' && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x)), `${w}: ${x} vs ${y}`); return; }
  if (Array.isArray(x)) { assert.ok(Array.isArray(y) && y.length === x.length, `${w}: list`); x.forEach((v, i) => nearJSON(v, y[i], `${w}[${i}]`)); return; }
  if (x && typeof x === 'object') { assert.deepEqual(Object.keys(y || {}).sort(), Object.keys(x).sort(), `${w}: keys`); for (const k of Object.keys(x)) nearJSON(x[k], y[k], `${w}.${k}`); return; }
  assert.equal(y, x, w);
}

test('style switch: pixel -> smooth converts every stored length (DEF_LENGTHS): same export as the pixel original; smooth -> pixel -> smooth returns the stored JSON', () => {
  const { e } = twinEngine(false);
  const names = everyLengthModels(e);
  // the fixture carries every stored length kind the table lists, each with a length that converts
  const defs = names.map((n) => stored(e, n));
  for (const f of DEF_FIELDS.converted) {
    const d = defs.find((x) => x[f] !== undefined);
    assert.ok(d, `the switch fixture has no model with stored field "${f}" (DEF_LENGTHS): add one to everyLengthModels`);
    assert.notDeepEqual(scaleLengths(d, 2, { all: true })[f], d[f], `the switch fixture's "${f}" carries no length: ${JSON.stringify(d[f])} (${d.name})`);
    assert.ok(DEF_LENGTHS[f], `${f}: a DEF_LENGTHS entry`);
  }
  for (const n of names) {
    const px = exportGLB(e, n, { profile: 'three' });
    const pxd = stored(e, n), pxDamage = n === 'all' ? worldGeo(parseGLB(fs.readFileSync(path.join(path.dirname(px.r.file), `${n}.damage.glb`)))) : null;
    const uvc = n === 'all' ? Buffer.from(e.docs.get('all_uv').layers[0].data).toString('base64') : null;
    e.run('model_update', { name: n, style: 'smooth', texel_density: 32 });
    const s0 = stored(e, n);
    // N1 / N2: unwrap options and morph set values are metres now
    if (n === 'all') {
      assert.deepEqual(s0.unwrap.cohesion.courses, { h: 0.25, len: 0.5, joint: 1 / 32 });
      assert.equal(s0.unwrap.max_island, 2);
      assert.equal(s0.unwrap.cohesion.ao.distance, 0.5);
    }
    if (n === 'mo') assert.deepEqual(s0.morphs, { wide: { set: { b: { w: 1.875, at: [0.25, 0, 0] } } }, tall: { set: { c: { h: 0.9375, r_top: 0.0625 } } }, thick: { set: { 0: { d: 0.625 } } } }, JSON.stringify(s0.morphs));
    // damage dents follow the vertex normals, and the smooth normal pass (P1.1) rounds them: the damage twin
    // keeps the builders' normals (normals:"source") so it compares the converted lengths alone
    if (pxDamage) e.run('model_update', { name: n, normals: 'source' });
    const sm = exportGLB(e, n, { profile: 'three' });
    sameGeo(worldGeo(px.g), worldGeo(sm.g), `${n} pixel original vs switched to smooth`, true);
    if (pxDamage) sameGeo(pxDamage, worldGeo(parseGLB(fs.readFileSync(path.join(path.dirname(sm.r.file), `${n}.damage.glb`)))), `${n} damage glb`, true);
    if (pxDamage) e.run('model_update', { name: n, normals: null });
    if (uvc) assert.equal(Buffer.from(e.docs.get('all_uv').layers[0].data).toString('base64'), uvc, 'the atlas bakes the same (cohesion lengths converted)');
    // smooth -> pixel -> smooth: the stored definition comes back
    e.run('model_update', { name: n, style: 'pixel' });
    nearJSON(strip(pxd), strip(stored(e, n)), `${n} pixel -> smooth -> pixel`);
    e.run('model_update', { name: n, style: 'smooth', texel_density: 32, ...(s0.class ? { class: s0.class } : {}) });
    nearJSON(strip(s0), strip(stored(e, n)), `${n} smooth -> pixel -> smooth`);
  }
});

test('scan bites: a read four helpers deep, a destructured parameter, bracket literals, a model loaded through a helper or read from its file', () => {
  // nothing in src reads model files except the store accessor (and the trash restore, which refills it)
  assert.deepEqual(modelFileReaders(), ['cleanup.js reload', 'modelops.js models']);
  addScanSource(fileURLToPath(new URL('./fixtures/scan-bites.js', import.meta.url)));
  const ops = { ...OP_FUNCS, ...BITE_OPS };
  const found = modelOpNames(ops);
  assert.ok(found.includes('model_bite_deep'), 'loaded through a helper that reaches the store');
  assert.ok(found.includes('model_bite_bracket'));
  assert.ok(!found.includes('model_bite_file'), 'reads the model file itself: not a store reader ...');
  assert.ok(modelFileReaders().some((x) => /scan-bites\.js readModelFile$/.test(x)), '... so the file-reader check names it');
  const acts = scanActions(ops, { ...ACTION_ARGS, model_bite_deep: {}, model_bite_bracket: {} }).join('\n');
  for (const k of ['model_bite_deep.zap_len', 'model_bite_deep.opts', 'model_bite_deep.rest_len', 'model_bite_bracket.bracket_len', 'model_bite_bracket.nest']) assert.match(acts, new RegExp(`action ${k.replace('.', '\\.')} `), `${k} flagged`);
  const defs = scanDefReads(ops, DEF_FIELDS).join('\n');
  assert.match(defs, /def model_bite_deep: def\.deep_field/);
  assert.match(defs, /def model_bite_bracket: def\.bracket_field/);
  assert.match(scanActions(ops, ACTION_ARGS).join('\n'), /action model_bite_deep: loads a model but has no ACTION_ARGS entry/);
});

test('size warning: boolean cutters and hidden helper parts may be larger than the model', () => {
  const { e } = twinEngine(true);
  const cut = e.run('model_create', { name: 'w', unwrap: false, style: 'smooth', class: 'interior', parts: [{ type: 'box', id: 'w', w: 2, h: 2.5, d: 0.2, color: '#777777' }, { type: 'cylinder', r: 0.3, h: 5, rotate: [90, 0, 0], at: [0, 1.2, -2.5], boolean: 'subtract', target: 'w' }] });
  assert.ok(!(cut.warnings || []).some((w) => /METRES/.test(w)), JSON.stringify(cut.warnings));
  const hid = e.run('model_create', { name: 'h', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#777777' }, { type: 'box', w: 3, h: 3, d: 3, hidden: true }] });
  assert.ok(!(hid.warnings || []).some((w) => /METRES/.test(w)), JSON.stringify(hid.warnings));
  // a morph target may grow the model (px numbers in visible parts still warn: probe item 11)
  const mo = e.run('model_create', { name: 'mo', unwrap: false, style: 'smooth', parts: [{ type: 'box', id: 'b', w: 0.625, h: 0.3125, d: 0.3125, color: '#777777' }], morphs: { wide: { set: { b: { w: 1.875 } } } } });
  assert.ok(!(mo.warnings || []).some((w) => /METRES/.test(w)), JSON.stringify(mo.warnings));
});

test('size warning: px-looking unwrap lengths in smooth warn (ao.distance 24 on a 0.5 m prop); metre ones do not', () => {
  const { e } = twinEngine(true);
  const px = e.run('model_create', { name: 'u', style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, texture: 'stone' }], unwrap: { cohesion: { ao: { distance: 24 } } } });
  assert.ok((px.warnings || []).some((w) => /unwrap\.cohesion\.ao\.distance = 24 m/.test(w)), JSON.stringify(px.warnings));
  const ok = e.run('model_create', { name: 'u2', style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, texture: 'stone' }], unwrap: { max_island: 2, cohesion: { ao: { distance: 0.5 }, grime: { height: 0.3 } } } });
  assert.ok(!(ok.warnings || []).some((w) => /METRES/.test(w)), JSON.stringify(ok.warnings));
});

test('style switch keeps the real size of placed models in other units (pixel parent at 32 with a scale-16 child, and the reverse)', () => {
  const { e } = twinEngine(false);
  e.run('model_create', { name: 'kid16', unwrap: false, scale: 16, parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#555555' }] });
  e.run('model_create', { name: 'kid32', unwrap: false, parts: [{ type: 'box', w: 16, h: 16, d: 16, color: '#555555' }] });
  for (const [parent, extra, kid] of [['p32', {}, 'kid16'], ['p16', { scale: 16 }, 'kid32']]) {
    e.run('model_create', { name: parent, unwrap: false, ...extra, parts: [{ type: 'model', model: kid, at: [8, 0, 0] }, { type: 'box', w: 4, h: 4, d: 4, color: '#777777' }] });
    const g0 = worldGeo(exportGLB(e, parent).g);
    const r = e.run('model_update', { name: parent, style: 'smooth' });
    assert.ok(r.style_notes.some((n) => /part 0 \(model .*part scale is multiplied by/.test(n)), JSON.stringify(r.style_notes));
    sameGeo(g0, worldGeo(exportGLB(e, parent).g), `${parent} pixel -> smooth`, false);
    e.run('model_update', { name: parent, style: 'pixel' }); // back to pixel at the default scale 32
    sameGeo(g0, worldGeo(exportGLB(e, parent).g), `${parent} smooth -> pixel`, false);
  }
});

// A1 archetypes: every number in choices is the archetype's own unit (metres, degrees, ratios) and the output
// is always smooth (metres), so a length typed in metres lands as metres in the model; pixel is refused.
test('A1 archetype numbers are metres: a 0.24 m handheld and a 1.2 m rack measure that in the stored model', () => {
  assert.deepEqual(ACTION_ARGS.asset_design.self, ['choices']);
  const e = engine();
  const h = e.run('asset_design', { name: 'h', archetype: 'handheld', choices: { language: 'industrial', body: 'slab', grip: 'inline', emitter: 'lens', length: 0.24, emitter_len: 0.2 }, seed: 1 });
  assert.equal(h.units, 'metres');
  const def = e.models.get('h');
  assert.equal(def.style, 'smooth');
  const body = def.parts.find((p) => p.name === 'body' || p.name === 'body_2');
  // the body is one loft v2 along z (it spans at.z +- length / 2)
  const zs = def.parts.filter((p) => p.type === 'loft' && /^body/.test(p.name)).flatMap((p) => [p.at[2] - p.length / 2, p.at[2] + p.length / 2]);
  assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - 0.24) < 1e-6, `body length ${Math.max(...zs) - Math.min(...zs)} m`);
  assert.ok(body);
  e.run('asset_design', { name: 'r', archetype: 'equipment_rack', choices: { language: 'angular', height: 1.2, top: 'open' }, seed: 1 });
  const info = e.run('model_info', { name: 'r' });
  const size = info.bounds_m?.size ?? info.size_m;
  assert.ok(Math.abs(size[1] - 1.2) < 0.005, `rack height ${size[1]} m`);
  assert.throws(() => e.run('asset_design', { name: 'p', archetype: 'handheld', style: 'pixel' }), /style:"smooth"/);
});
