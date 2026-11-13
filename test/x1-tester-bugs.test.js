// X1: bugs three outside testers hit with the shipped 3D tools, each a regression test built from the reported call
// (neutral made-up shapes only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver, modelDefs } from '../src/modelops.js';
import { UNITS_PER_METRE as K } from '../src/model/style.js';
import { kitParts, KIT_OPTIONS } from '../src/arch/kit.js';
import { helpText } from '../src/docs.js';
import { archMats } from '../src/arch/building.js';
import { meshTris3, silhouetteImage } from '../src/model/compare2.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { textStrokes } from '../src/model/bpdecal.js';
import { backgroundOf, backgroundAt } from '../src/preview3/options.js';
import { envList } from '../src/preview3/env.js';

const E = new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-x1-')) });
const ctx = () => ({ tex: texResolver(E), getModel: (n) => modelDefs(E).get(n) });
const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** Every triangle of a built mesh, in metres (optionally only the faces of parts whose index passes keep). */
function tris(mesh) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const P = (i) => [g.pos[i * 3] / K, g.pos[i * 3 + 1] / K, g.pos[i * 3 + 2] / K];
    for (let i = 0; i < g.idx.length; i += 3) out.push([P(g.idx[i]), P(g.idx[i + 1]), P(g.idx[i + 2])]);
  }
  return out;
}
function hits(T, o, d) {
  const out = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const [a, b, c] of T) {
    const e1 = sub(b, a), e2 = sub(c, a), p = cr(d, e2), det = dt(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(o, a), u = dt(s, p) / det; if (u < 0 || u > 1) continue;
    const q = cr(s, e1), v = dt(d, q) / det; if (v < 0 || u + v > 1) continue;
    const t = dt(e2, q) / det; if (t > 1e-6) out.push(t);
  }
  return out.sort((x, y) => x - y);
}

// a long hull with a rounded section (front view) so the lining curves
const HULL = (rooms) => ({ units: 'm', views: {
  top: { paths: [{ id: 'hull', pts: [[-4, -1.6], [4, -1.6], [4, 1.6], [-4, 1.6]], depth: [0, 3.2] }] },
  side: { paths: [{ id: 'hull', pts: [[-4, 0], [4, 0], [4, 3.2], [-4, 3.2]], depth: [-1.6, 1.6] }] } }, rooms });

test('X1 #1: a room inside a hull builds panels, ribs, trims and drawn walls on the lining', () => {
  const room = { inside_of: 'hull', z: [-3, 3], floor: 0.6, panels: { w: 0.5 }, ribs: { every: 0.6 }, trims: [{ v: 0.9 }], walls: [{ side: 'left', paths: [{ id: 'box1', pts: sq(1, 0.4, 1.6, 1.0), depth: [0, 0.05] }] }] };
  E.run('model_blueprint', { name: 'pit', blueprint: HULL({ pit: room }), sheet: false });
  E.run('model_update', { name: 'pit', parts: [{ type: 'build_hull', id: 'hull', path: 'hull', mode: 'smooth', round: 1 }] });
  const b = E.run('model_build_place', { name: 'pit' });
  const c = b.built['room pit'];
  assert.ok(c.panels > 10 && c.ribs >= 8 && c.trims >= 2 && c.walls >= 1, JSON.stringify(c));
  const def = modelDefs(E).get('pit');
  assert.ok(def.parts.some((p) => p.lining_wrap && /panel/.test(p.id ?? '')), 'side panels are bent onto the lining');
  // the bare room for comparison: the same call without the detail
  E.run('model_blueprint', { name: 'pit0', blueprint: HULL({ pit: { inside_of: 'hull', z: [-3, 3], floor: 0.6 } }), sheet: false });
  E.run('model_update', { name: 'pit0', parts: [{ type: 'build_hull', id: 'hull', path: 'hull', mode: 'smooth', round: 1 }] });
  E.run('model_build_place', { name: 'pit0' });
  const T = tris(buildModel(def, ctx()).mesh), T0 = tris(buildModel(modelDefs(E).get('pit0'), ctx()).mesh);
  assert.ok(T.length > T0.length + 500, `${T.length} vs ${T0.length} triangles`);
  // from the room's middle toward the left lining at two heights (the lining curves between them): the first hit is
  // a panel standing a few cm off the lining, never floating in the room and never buried behind it
  for (const y of [1.2, 1.9]) for (const z of [-1.3, 0.75]) {
    const o = [0, y, z], lin = hits(T0, o, [1, 0, 0])[0], got = hits(T, o, [1, 0, 0])[0];
    assert.ok(got < lin - 0.005 && got > lin - 0.08, `y ${y} z ${z}: panel at ${got?.toFixed(3)} vs lining ${lin?.toFixed(3)}`);
  }
  // a rib crosses the roof: straight up from the floor between two panels the ribs make the first hit lower
  const up = hits(T, [0.5, 1, 0], [0, 1, 0])[0], up0 = hits(T0, [0.5, 1, 0], [0, 1, 0])[0];
  assert.ok(up < up0 - 0.05, `rib under the roof: ${up} vs ${up0}`);
});

test('X1 #2: room walls with one edge build (used to crash with "Invalid array length")', () => {
  E.run('model_blueprint', { name: 'repro_walls', blueprint: { units: 'm', rooms: { r: { pts: [[0, 0], [3, 0], [3, 2], [0, 2]], h: 2.4, walls: [{ edges: [1], paths: [{ id: 'box1', pts: [[0.5, 0.5], [1, 0.5], [1, 1], [0.5, 1]] }] }] } } }, sheet: false });
  const r = E.run('model_build_place', { name: 'repro_walls' });
  assert.ok(r.parts > 5, JSON.stringify(r).slice(0, 300));
  assert.ok(modelDefs(E).get('repro_walls').parts.some((p) => /box1/.test(p.id ?? '')), 'the drawn box is built');
  E.run('model_blueprint', { name: 'bad_walls', blueprint: { units: 'm', rooms: { r: { pts: [[0, 0], [3, 0], [3, 2], [0, 2]], walls: [{ edges: [1, 2, 3], paths: [] }] } } }, sheet: false });
  assert.throws(() => E.run('model_build_place', { name: 'bad_walls' }), /walls\[0\]\.edges must be one edge i, \[i\] or a run \[i0, i1\]/);
});

test('X1 #3: kit option errors name the item, the field and the type; cushion:true = the default cushion', () => {
  const mats = archMats({});
  assert.ok(kitParts([{ kind: 'seat', at: [0, 0], cushion: true }], { mats }).parts.length > 5);
  assert.throws(() => kitParts([{ kind: 'seat', at: [0, 0], cushion: 5 }], { mats, where: 'rooms.r.items' }), /rooms\.r\.items\[0\] \(seat\)\.cushion must be a material role/);
  assert.throws(() => kitParts([{ kind: 'stick', at: [0, 0], grip: 'big' }], { mats }), /\(stick\)\.grip must be a scale factor > 0/);
  assert.throws(() => kitParts([{ kind: 'seat', at: [0, 0], cushion: 'nope' }], { mats }), /kit\[0\] \(seat\): material "nope" is not a role/);
  const n = kitParts([{ kind: 'stick', at: [0, 0], grip: 1.2, colour: 'x' }], { mats }).notes;
  assert.ok(n.some((s) => /colour is not an option.*stick takes style, h, lean, grip/.test(s)), n.join('; '));
  for (const [kind, O] of Object.entries(KIT_OPTIONS)) assert.ok(Object.keys(O).length, `${kind} lists its options`);
  assert.match(helpText({ topic: '3d', section: 'interior' }), /seat: style pilot\|simple, .*cushion mat/, 'help lists the kit option types');
});

test('X1 #4: build_hull layers:true keeps op:"decal" paths as decals (no plate over the text)', () => {
  const views = (extra) => ({ top: { paths: [{ id: 'hull', pts: [[-2, -0.6], [2, -0.6], [2, 0.6], [-2, 0.6]], depth: [0, 1.2] }] },
    side: { paths: [{ id: 'hull', pts: [[-2, 0], [2, 0], [2, 1.2], [-2, 1.2]], depth: [-0.6, 0.6] }, { id: 'vent', op: 'cut', pts: sq(-1.5, 0.3, -1, 0.6), depth: [0.3, 0.8] }, ...extra] } });
  const tag = { id: 'tag', op: 'decal', pts: sq(0, 0.4, 1, 0.8), depth: [0.3, 0.8], text: 'AB 90', material: 'warning' };
  const tri = (bp) => { E.run('model_blueprint', { name: 'dec', blueprint: { units: 'm', views: bp }, sheet: false }); E.run('model_create', { name: 'decm', style: 'smooth', overwrite: true, blueprint: { units: 'm', views: bp }, parts: [{ type: 'build_hull', id: 'hull', path: 'hull', layers: true }] }); return E.run('model_info', { name: 'decm' }); };
  const a = tri(views([])), b = tri(views([tag]));
  assert.equal(b.triangles, a.triangles, 'the decal adds no layer plate');
  assert.match(JSON.stringify(b.parts), /1 decal path left as decals \(build them with the linework action\)/);
  assert.match(helpText({ topic: '3d', section: 'hulls' }), /layers:\{paths:\["vent","rail"\]\} lays only those path ids/);
});

test('X1 #5: part material {color, emissive} is accepted; a blueprint role with emissive glows on build_hull', () => {
  E.run('model_create', { name: 'orb', style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, material: { color: '#ff8800', emissive: { strength: 3 } } }] });
  const info = E.run('model_info', { name: 'orb' });
  assert.ok(info.materials.some((m) => /ff8800/.test(m)), JSON.stringify(info.materials));
  assert.throws(() => E.run('model_create', { name: 'orb2', style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#00ff00', material: { color: '#ff8800' } }] }), /color is given twice .*keep one: \{color:"#rrggbb", material:\{emissive:\{strength:3\}\}\}/);
  const bp = { units: 'm', materials: { core_glow: { color: '#33ccff', emissive: 3 } }, views: {
    top: { paths: [{ id: 'orb', pts: sq(-0.3, -0.3, 0.3, 0.3), material: 'core_glow' }] }, side: { paths: [{ id: 'orb', pts: sq(-0.3, 0, 0.3, 0.6), material: 'core_glow' }] } } };
  E.run('model_create', { name: 'orb3', style: 'smooth', blueprint: bp, parts: [{ type: 'build_hull', id: 'orb', path: 'orb' }] });
  const m = buildModel(modelDefs(E).get('orb3'), ctx()).mesh;
  assert.ok([...m.groups.values()].some((g) => /kit_glow_33ccff/.test(g.tex.key) && g.tex.emissive), [...m.groups.values()].map((g) => g.tex.key).join(', '));
});

test('X1 #6: strip lights are area lights, bulb:false drops the fixture, haze cards do not grow size_m', () => {
  const room = (extra) => ({ units: 'm', rooms: { r: { pts: sq(0, 0, 1.4, 4), h: 2.2, lights: [{ kind: 'strip', path: [[0.7, 0.3], [0.7, 3.7]] }, { kind: 'point', at: [0.7, 2], bulb: false }], ...extra } } });
  E.run('model_blueprint', { name: 'lit', blueprint: room({}), sheet: false });
  const a = E.run('model_build_place', { name: 'lit' });
  const parts = modelDefs(E).get('lit').parts;
  assert.ok(parts.some((p) => p.type === 'light' && p.kind === 'area' && /light0_0$/.test(p.id) && p.size[0] > 3), 'the strip is one long area light');
  assert.ok(!parts.some((p) => /light1_lamp/.test(p.id ?? '')) && parts.some((p) => p.type === 'light' && /light1$/.test(p.id)), 'bulb:false: the light without its bulb');
  E.run('model_blueprint', { name: 'lit', blueprint: room({ atmosphere: { haze: { fill: true }, shafts: true } }), sheet: false });
  const b = E.run('model_build_place', { name: 'lit' });
  assert.deepEqual(b.size_m, a.size_m, `haze cards leave the size alone: ${JSON.stringify(b.size_m)} vs ${JSON.stringify(a.size_m)}`);
  const info = E.run('model_info', { name: 'lit' });
  assert.ok(info.size_with_fx_m && info.size_with_fx_m[0] > info.size_m[0], JSON.stringify(info.size_with_fx_m));
});

test('X1 #8: compare a blueprint with stamp entries (used to fail "side undefined must be a list of [u,v] points")', () => {
  const bp = { units: 'm', views: { side: { paths: [{ id: 'body', pts: sq(0, 0, 0.6, 0.12), depth: 0.05 },
    { stamp: 'bolt', at: [0.1, 0.06], depth: [0.025, 0.03], repeat: { n: 4, step: [0.12, 0] }, id_prefix: 'b' }] } } };
  E.run('model_blueprint', { name: 'stamped', blueprint: bp, sheet: false });
  E.run('model_build_layers', { name: 'stamped' });
  const r = E.run('model_compare', { name: 'stamped' });
  assert.ok(r.views[0].iou > 0.9, JSON.stringify(r.views[0]).slice(0, 300));
});

test('X1 #14a: create overwrite:true keeps the stored blueprint; the blueprint reply names build_hull on the ship route', () => {
  const bp = { units: 'm', views: { top: { paths: [{ id: 'body', pts: [[-2, -0.4], [2, -0.2], [2, 0.2], [-2, 0.4]], depth: [0, 0.6] }] }, side: { paths: [{ id: 'body', pts: [[-2, 0], [2, 0], [2, 0.3], [-2, 0.6]], depth: [-0.4, 0.4] }] } } };
  const r0 = E.run('model_blueprint', { name: 'craft', blueprint: bp, sheet: false });
  assert.match(r0.next, /create \{name:"craft", style:"smooth", overwrite:true, parts:\[\{type:"build_hull", id:"body", path:"body", layers:true\}\]\}/);
  const r = E.run('model_create', { name: 'craft', style: 'smooth', overwrite: true, parts: [{ type: 'build_hull', id: 'body', path: 'body' }] });
  assert.ok(r.triangles >= 12 && modelDefs(E).get('craft').blueprint, `built from the kept blueprint: ${JSON.stringify(r).slice(0, 400)}`);
  assert.match(JSON.stringify(r), /kept the stored blueprint/);
  const w = E.run('model_blueprint', { name: 'gun', blueprint: { units: 'm', views: { side: { paths: [{ id: 'frame', pts: sq(0, 0, 0.5, 0.1), depth: 0.05 }] } } }, sheet: false });
  assert.match(w.next, /^build_layers/, `a side-only drawing still goes to build_layers: ${w.next}`);
});

test('X1 #7: drawing compare scores only what the drawing describes; other parts are listed apart', () => {
  const bp = { units: 'm', views: { top: { paths: [{ id: 'body', pts: sq(-2, -0.5, 2, 0.5), depth: [0, 1] }] }, side: { paths: [{ id: 'body', pts: sq(-2, 0, 2, 1), depth: [-0.5, 0.5] }] } } };
  E.run('model_create', { name: 'pod', style: 'smooth', blueprint: bp, parts: [{ type: 'build_hull', id: 'body', path: 'body' }, { type: 'box', id: 'crate', w: 1, h: 1, d: 1, at: [0, 0, 3] }] });
  const r = E.run('model_compare', { name: 'pod' });
  assert.ok(r.views.every((v) => v.iou > 0.95), JSON.stringify(r.views.map((v) => v.iou)));
  assert.deepEqual(r.not_in_drawing.ids, ['crate']);
  const all = E.run('model_compare', { name: 'pod', all: true });
  assert.ok(all.views.find((v) => v.view === 'side').iou < 0.9 && !all.not_in_drawing, 'all:true compares everything as before');
});

test('X1 #9 #12: perspective compare isolates the object in a photo (box / backdrop) and draws a 1024 px overlay whose regions sit on differing pixels', () => {
  E.run('model_create', { name: 'wedge', style: 'smooth', parts: [{ type: 'box', w: 2, h: 0.6, d: 0.8 }, { type: 'box', w: 0.6, h: 0.5, d: 0.6, at: [0.5, 0.6, 0] }] });
  const T = meshTris3(buildModel(modelDefs(E).get('wedge'), ctx()).mesh, K);
  const W = 400, H = 300, sil = silhouetteImage(T, { yaw: 30, pitch: 20, fov: 35, dist: 4.5 }, W, H);
  // the "photo": a strong left-to-right backdrop gradient, the object in light grey
  const ph = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x, on = sil.data[q * 4] > 100, g = Math.round(20 + 200 * (x / W));
    ph.data.set(on ? [205, 208, 214, 255] : [g, g, g, 255], q * 4);
  }
  const file = path.join(E.exportDir ?? os.tmpdir(), 'x1-photo.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodePNG(W, H, ph.data));
  const raw = E.run('model_compare', { name: 'wedge', image: file, perspective: true, yaw: 30, pitch: 20, fov: 35 }), rawOv = decodePNG(fs.readFileSync(raw.overlay));
  const ib = boxOfSil(sil, W, H), pad = 12;
  const iso = E.run('model_compare', { name: 'wedge', image: file, perspective: true, yaw: 30, pitch: 20, fov: 35, box: [ib[0] - pad, ib[1] - pad, ib[2] + pad, ib[3] + pad] });
  assert.ok(iso.mask && iso.iou > raw.iou + 0.05 && iso.iou > 0.95, `masked ${iso.iou} vs raw ${raw.iou} ${JSON.stringify(iso.mask)}`);
  // the overlay: 1024 px on the long side; each region box holds pixels of its colour (red extra / blue missing)
  const ov = rawOv;
  assert.equal(Math.max(ov.width, ov.height), 1024);
  assert.ok(raw.regions.length > 0);
  for (const rg of raw.regions) {
    const x0 = Math.round(rg.x[0] * ov.width) + 2, x1 = Math.round(rg.x[1] * ov.width) - 3, y0 = Math.round(rg.y[0] * ov.height) + 4, y1 = Math.round(rg.y[1] * ov.height) - 3;
    let hit = 0, n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const o = (y * ov.width + x) * 4, d = ov.data; n++; if (rg.what === 'model extra here' ? d[o] === 232 && d[o + 1] === 84 : d[o] === 60 && d[o + 1] === 142) hit++; }
    assert.ok(n === 0 || hit / n > 0.2, `${rg.what} ${JSON.stringify(rg)}: ${hit} of ${n} px differ`);
  }
  assert.throws(() => E.run('model_compare', { name: 'wedge', image: file, perspective: true, backdrop: 'grey' }), /backdrop must be "#rrggbb"/);
});
function boxOfSil(sil, W, H) { let x0 = W, y0 = H, x1 = 0, y1 = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (sil.data[(y * W + x) * 4] > 100) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; }

test('X1 #10: expand proposals always validate, keep off holes, and cap bolts by size class', () => {
  // a long receiver-like frame with a big window, a grip and a barrel (neutral made-up shapes)
  const frame = { id: 'frame', pts: sq(0, 0, 0.9, 0.16), holes: [sq(0.3, 0.04, 0.6, 0.12)], depth: 0.05 };
  const bp = { units: 'm', views: { side: { paths: [frame, { id: 'grip', pts: [[0.2, 0], [0.28, 0], [0.24, -0.14], [0.16, -0.14]], depth: 0.04 }, { id: 'barrel', pts: sq(0.9, 0.06, 1.4, 0.1), depth: 0.03 }] } } };
  E.run('model_blueprint', { name: 'lmgx', blueprint: bp, sheet: false });
  for (const seed of [1, 2, 3, 4]) {
    const r = E.run('model_blueprint', { name: 'lmgx', expand: { seed, list: true }, sheet: false });
    const props = r.proposals;
    const bolts = props.filter((p) => p.stamp === 'bolt');
    assert.ok(bolts.length <= 24 * 3, `seed ${seed}: ${bolts.length} bolts`);
    for (const p of props.filter((q) => q.view === 'side' && (q.pts || q.at))) {
      const pts = p.pts ?? [p.at];
      const inHole = pts.some(([u, v]) => u > 0.3 + 1e-6 && u < 0.6 - 1e-6 && v > 0.04 + 1e-6 && v < 0.12 - 1e-6);
      assert.ok(!inHole, `seed ${seed}: ${p.recipe} ${p.id ?? p.id_prefix} over the window`);
    }
    const s = E.run('model_blueprint', { name: `lmgx${seed}`, blueprint: bp, expand: { seed, accept: true }, sheet: false });
    assert.ok(s.stored, `seed ${seed}: ${JSON.stringify(s).slice(0, 300)}`);
  }
});

// X1 #11: the built-in decal font, every glyph on its 5 x 7 lattice (row 0 = the top; "#" = the stroke passes within
// 0.3 grid units). A glyph that changes shape must change here too, on purpose.
const GLYPH_TABLE = {"0":".###./#...#/##..#/#.#.#/#..##/#...#/.###.","1":"..#../..#../.##../..#../..#../..#../.###.","2":".###./#...#/....#/...#./..#../.#.../#####","3":".###./#...#/....#/.###./....#/#...#/.###.","4":"...#./..##./.#.#./#####/...#./...#./...#.","5":"#####/#..../#..../####./....#/....#/####.","6":".####/#..../#..../#####/#...#/#...#/.###.","7":"#####/...../...../...#./...../...../..#..","8":".###./#...#/#...#/.###./#...#/#...#/.###.","9":".###./#...#/#...#/#####/....#/....#/.###.","A":"...../.###./...../#...#/#####/#...#/#...#","B":"####./#...#/#...#/####./#...#/#...#/####.","C":"####./#...#/#..../#..../#..../#...#/####.","D":"###../#..#./#...#/#...#/#...#/#..#./###..","E":"#####/#..../#..../####./#..../#..../#####","F":"#####/#..../#..../####./#..../#..../#....","G":"####./#...#/#..../#.###/#...#/#...#/#####","H":"#...#/#...#/#...#/#####/#...#/#...#/#...#","I":".###./..#../..#../..#../..#../..#../.###.","J":"....#/....#/....#/....#/....#/#...#/.###.","K":"#...#/#..#./#.#../##.../#.#../#..#./#...#","L":"#..../#..../#..../#..../#..../#..../#####","M":"#...#/##.##/##.##/#.#.#/#...#/#...#/#...#","N":"#...#/##..#/##..#/#.#.#/#..##/#..##/#...#","O":".###./#...#/#...#/#...#/#...#/#...#/.###.","P":"####./#...#/#...#/####./#..../#..../#....","Q":".###./#...#/#...#/#...#/#...#/#..#./.####","R":"####./#...#/#...#/####./#..#./#..#./#...#","S":".###./#...#/#..../.###./....#/#...#/.###.","T":"#####/..#../..#../..#../..#../..#../..#..","U":"#...#/#...#/#...#/#...#/#...#/#...#/.###.","V":"#...#/...../...../.#.#./...../...../..#..","W":"#...#/#...#/...../..#../...../.#.#./.#.#.","X":"#...#/.#.#./.#.#./..#../.#.#./.#.#./#...#","Y":"#...#/.#.#./.#.#./..#../..#../..#../..#..","Z":"#####/...#./...#./..#../.#.../.#.../#####","-":"...../...../...../.###./...../...../.....",".":"...../...../...../...../...../..#../..#..","/":"....#/...#./...#./..#../.#.../.#.../#....",":":"...../..#../..#../..#../..#../...../.....","<":"...#./..#../.#.../#..../.#.../..#../...#.",">":"#..../.#.../...#./....#/...#./.#.../#....","+":"...../...../..#../.###./..#../...../.....","!":"..#../..#../..#../..#../..#../..#../..#..","#":".#.#./.#.#./#####/.#.#./#####/.#.#./.#.#.","%":"#...#/#..#./...#./..#../.#.../.#..#/#...#","_":"...../...../...../...../...../...../#####","=":"...../...../#####/...../#####/...../....."};
test('X1 #11: every glyph of the decal font matches the reference table; 9 and 6 no longer read as S', () => {
  const seg = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1e-12, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)); return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); };
  const dist = (S, p) => Math.min(...S.flatMap((st) => (st.length === 1 ? [Math.hypot(p[0] - st[0][0], p[1] - st[0][1])] : st.slice(1).map((b, i) => seg(p, st[i], b)))));
  const strokes = (ch) => textStrokes(ch).strokes.map((st) => st.map(([x, y]) => [x * 6, y * 6]));
  for (const [ch, ref] of Object.entries(GLYPH_TABLE)) {
    const S = strokes(ch), rows = [];
    for (let y = 6; y >= 0; y--) { let r = ''; for (let x = 0; x < 5; x++) r += dist(S, [x, y]) < 0.3 ? '#' : '.'; rows.push(r); }
    assert.equal(rows.join('/'), ref, `glyph ${ch}`);
  }
  // distinct at a fine raster (stroke 0.9 units wide): no two glyphs nearly the same, the look-alikes well apart
  const fine = (ch) => { const S = strokes(ch), M = new Uint8Array(25 * 35); for (let y = 0; y < 35; y++) for (let x = 0; x < 25; x++) M[y * 25 + x] = dist(S, [x / 5 - 0.4, y / 5 - 0.4]) < 0.45 ? 1 : 0; return M; };
  const iou = (a, b) => { let i = 0, u = 0; for (let q = 0; q < a.length; q++) { if (a[q] && b[q]) i++; if (a[q] || b[q]) u++; } return i / (u || 1); };
  const F = Object.fromEntries(Object.keys(GLYPH_TABLE).map((c) => [c, fine(c)])), K = Object.keys(F);
  for (let i = 0; i < K.length; i++) for (let j = i + 1; j < K.length; j++) assert.ok(iou(F[K[i]], F[K[j]]) < 0.91, `${K[i]} and ${K[j]} look alike`);
  for (const [a, b] of [['9', 'S'], ['6', 'S'], ['5', 'S'], ['8', 'B'], ['2', 'Z'], ['1', 'I'], ['0', 'O'], ['6', 'G'], ['9', '8']]) assert.ok(iou(F[a], F[b]) < 0.86, `${a} vs ${b}: ${iou(F[a], F[b]).toFixed(3)}`);
});

test('X1 #13: painted-metal wear and form wear share their variants (no wear-of-wear materials)', () => {
  const roles = { shell: { color: '#c8ccd0', wear: 0.4, edges: 0.5, cavity: 0.5 }, core: { color: '#40464e', wear: 0.3, edges: 0.4, cavity: 0.6 }, accent: { color: '#d07030', wear: 0.5, edges: 0.6, cavity: 0.4 } };
  const paths = [];
  ['shell', 'core', 'accent'].forEach((m, i) => { for (let k = 0; k < 4; k++) paths.push({ id: `p${i}_${k}`, pts: sq(k * 0.3, i * 0.2, k * 0.3 + 0.25, i * 0.2 + 0.15), depth: [-0.03 - 0.01 * k, 0.03 + 0.01 * k], bevel: 0.006, material: m, ...(k ? { layer: k } : {}) }); });
  paths.push({ id: 'pocket', op: 'cut', pts: sq(0.05, 0.03, 0.2, 0.12), depth: [0.01, 0.05] });
  E.run('model_blueprint', { name: 'worn', blueprint: { units: 'm', materials: roles, views: { side: { paths } } }, sheet: false });
  E.run('model_build_layers', { name: 'worn' });
  const mats = E.run('model_info', { name: 'worn' }).materials;
  assert.ok(!mats.some((m) => /_wear_(edgewear|cavity|cavramp|streak)|_edge_(edgewear|cavity|cavramp)/.test(m)), mats.join(', '));
  assert.ok(mats.length <= 3 * 6, `${mats.length} materials for 3 worn roles: ${mats.join(', ')}`);
});

test('X1 #14b: round on a drawn hull path is noted; a line across a round part is laid as a bending decal; review warns about a buried part', () => {
  const bp = { units: 'm', views: { top: { paths: [{ id: 'pod', pts: sq(-1, -0.3, 1, 0.3), depth: [0, 0.6] }] }, side: { paths: [{ id: 'pod', pts: sq(-1, 0, 1, 0.6), depth: [-0.3, 0.3], round: 0.6 }] } } };
  E.run('model_create', { name: 'podr', style: 'smooth', blueprint: bp, parts: [{ type: 'build_hull', id: 'pod', path: 'pod', mode: 'facets' }] });
  const info = E.run('model_info', { name: 'podr' });
  assert.match(JSON.stringify(info.parts), /round on the drawn path pod is a build_layers plate option and does not shape a hull in a facets build/);
  const gun = { units: 'm', views: { side: { paths: [
    { id: 'drum', pts: sq(0, 0, 0.3, 0.2), depth: [-0.1, 0.1], revolve: true },
    { id: 'band', op: 'line', pts: sq(0.14, 0, 0.16, 0.2), material: 'warning' },
    { id: 'tag', pts: sq(0.05, 0.08, 0.1, 0.12), depth: [-0.02, 0.02] }] } } };
  E.run('model_blueprint', { name: 'drumgun', blueprint: gun, sheet: false });
  E.run('model_build_layers', { name: 'drumgun' });
  const lw = E.run('model_linework', { name: 'drumgun' });
  assert.deepEqual(lw.wrapped_as_decals, ['band']);
  assert.ok(modelDefs(E).get('drumgun').parts.some((p) => p.type === 'bp_decal' && p.tag === 'band' && p.relief), 'the band bends with the drum');
  const rv = E.run('model_blueprint', { name: 'drumgun', review: true, sheet: false });
  assert.match(rv.review.hints[0], /side view: tag lies inside the round part drum .*buried in 3D; give it on:"drum"/);
});

test('X1 #15: background (a colour or a gradient with a direction) works with every look; env sky takes one colour', async () => {
  assert.deepEqual(backgroundOf('#102030'), [16, 32, 48]);
  const g = backgroundOf({ from: '#000000', to: '#ffffff', dir: 'down' });
  assert.deepEqual(backgroundAt(g, 0, 0, 10, 11).map(Math.round), [0, 0, 0]);
  assert.deepEqual(backgroundAt(g, 0, 10, 10, 11).map(Math.round), [255, 255, 255]);
  assert.throws(() => backgroundOf({ from: '#000000', to: '#ffffff', dir: 'sideways' }), /dir must be one of down, up, left, right/);
  assert.deepEqual(envList({ preset: 'hangar', sky: '#223344' })[0].params.sky, { zenith: '#223344', horizon: '#223344', ground: '#223344' });
  E.run('model_create', { name: 'bgbox', style: 'smooth', parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#808080' }] });
  for (const look of ['hangar', 'studio']) {
    const r = await E.run('model_preview', { name: 'bgbox', renderer: 'three', look, views: [{ yaw: 30, pitch: 20 }], size: 128, background: { from: '#ff0000', to: '#0000ff', dir: 'down' } });
    const im = decodePNG(Buffer.from(r.image)), px = (x, y) => [...im.data.slice((y * im.width + x) * 4, (y * im.width + x) * 4 + 3)];
    const top = px(Math.floor(im.width / 2), 14), bot = px(6, im.height - 30);   // X5: beside the box (the centre sample hit the box, whose shadow side was blue only from the old sky-blue fill)
    assert.ok(top[0] > 150 && top[2] < 120 && bot[2] > top[2] + 60, `${look}: top ${top} bottom ${bot}`);
  }
});

test('X1 #16: a recess on a steep flank is reported; the reply lists the wear each blueprint material asks for and where it went', () => {
  const views = { top: { paths: [{ id: 'pod', pts: sq(-1, -0.3, 1, 0.3), depth: [0, 0.6] }] }, side: { paths: [{ id: 'pod', pts: sq(-1, 0, 1, 0.6), depth: [-0.3, 0.3] },
    { id: 'slot', op: 'cut', pts: sq(-0.2, 0.52, 0.2, 0.585), depth: [0, 0.5] }, { id: 'hatch', op: 'cut', pts: sq(0.3, 0.2, 0.6, 0.4), depth: [0, 0.5] }] } };
  E.run('model_create', { name: 'steep', style: 'smooth', blueprint: { units: 'm', materials: { shell: 'painted_metal' }, views }, parts: [{ type: 'build_hull', id: 'pod', path: 'pod', mode: 'smooth', round: 1, layers: true }] });
  const info = E.run('model_info', { name: 'steep' });
  const notes = JSON.stringify(info.parts);
  assert.match(notes, /recesses on a steep flank \(skin turned past 60 deg from the side view\): slot \(\d+ deg\)/);
  assert.doesNotMatch(notes, /hatch \(\d+ deg\)/, 'a recess where the skin faces the view is fine');
  assert.deepEqual(info.wear.roles.shell, { wear: 0.25, edges: 0.45, cavity: 0.35 });
  assert.match(info.wear.note, /build_hull part takes the role colours only/);
});
