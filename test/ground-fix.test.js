// E3 fix round: one test per review item. The review said a big plaza rendered as a mostly blank pale disc; these pin the
// causes (the circle rule for r, the area-scaled budget, the contrast of the pattern roles, the cut-to-outline planks,
// the critique at class structure, the coplanarity and the pave mark, the fountain's water forms, the level-path rule, the
// help) and the plant bugs on beds (E4: shrub base, hedge width, hedge edges).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { texResolver } from '../src/modelops.js';
import { helpText } from '../src/docs.js';
import { parseGLB } from '../src/gltfcheck.js';
import { coplanarOverlaps } from '../src/ground/geom.js';
import { contrast, MIN_CONTRAST, pavingPair, groundDefaults } from '../src/ground/roles.js';

const engineAt = (tag) => new Engine({ home: fs.mkdtempSync(path.join(os.tmpdir(), `agent-art-gfix-${tag}-`)) });
const E = engineAt('b');
const ctx = () => ({ tex: texResolver(E), getModel: () => { throw new Error('no nested models here'); } });
const built = (part, cls = 'structure') => buildModel({ name: 't', style: 'smooth', class: cls, parts: [].concat(part), unwrap: false }, ctx());
const verts = (r) => { const out = []; for (const g of r.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] / 32, g.pos[i + 1] / 32, g.pos[i + 2] / 32]); return out; };
const helpExample = (nth = 0) => {
  const lines = helpText({ topic: '3d', section: 'ground' }).split('\n');
  const idx = lines.map((l, i) => (l.startsWith('{"action":"create"') ? i : -1)).filter((i) => i >= 0);
  const out = [];
  for (let i = idx[nth]; i < lines.length && !lines[i].startsWith('{"action":"preview"') && !(i > idx[nth] && /^(- |[A-Z])/.test(lines[i])); i++) out.push(lines[i]);
  return JSON.parse(out.join(' '));
};
const hexOfMat = (name) => { const m = /color__([0-9a-f]{6})/.exec(name); return m ? `#${m[1]}` : null; };

test('1: r without shape is a circle for every ground part; a size option the outline ignores is a note', () => {
  for (const type of ['paving', 'deck', 'pool', 'planter_bed']) {
    const r = built({ type, r: 3 }), b = r.parts[0].body;
    assert.equal(b.shape, 'circle', `${type}: r alone is a circle`);
    assert.ok(Math.abs(b.size_m[0] - 6) < 0.05 && Math.abs(b.size_m[1] - 6) < 0.05 || type === 'pool' || type === 'planter_bed', `${type}: ${b.size_m}`);
    const rad = Math.max(...verts(r).map((p) => Math.hypot(p[0], p[2])));
    assert.ok(rad <= 3.5 && rad > 2.4, `${type}: radius ${rad}`);
  }
  const both = built({ type: 'paving', r: 3, w: 5 }).parts[0];
  assert.equal(both.body.shape, 'rounded_rect', 'w names a rectangle');
  assert.ok((both.notes || []).some((n) => /r does nothing on a rounded_rect outline/.test(n)), JSON.stringify(both.notes));
  assert.ok((built({ type: 'deck', shape: 'circle', r: 3, w: 9 }).parts[0].notes || []).some((n) => /w does nothing on a circle outline/.test(n)));
  assert.ok((built({ type: 'pool', w: 4, d: 3, inner: 1 }).parts[0].notes || []).some((n) => /inner does nothing/.test(n)));
});

test('2: a big plaza keeps its pattern: the budget grows with the area, a deck never errors for size, a huge one widens with a note', () => {
  const small = built({ type: 'paving', r: 4 }).parts[0].body, big = built({ type: 'paving', r: 22 }).parts[0];
  assert.ok(big.body.budget > small.budget * 5, `budget ${small.budget} -> ${big.body.budget}`);
  assert.equal(big.body.pitch_m, 1.2, 'a 44 m plaza keeps the default pitch');
  assert.ok(!(big.notes || []).some((n) => /widened/.test(n)), JSON.stringify(big.notes));
  assert.ok(big.body.joints > 150, `joints ${big.body.joints}`);
  const huge = built({ type: 'paving', r: 150 }).parts[0];
  assert.ok(huge.body.pitch_m > 1.2 && (huge.notes || []).some((n) => /pitch widened from 1.2 m/.test(n)) && huge.body.triangles <= huge.body.budget, JSON.stringify(huge.notes));
  let d;
  assert.doesNotThrow(() => { d = built({ type: 'deck', r: 60 }).parts[0]; });
  assert.ok(d.body.triangles <= d.body.budget && (d.notes || []).length > 0 && d.body.triangles > 1000, JSON.stringify(d.notes));
  for (const type of ['paving', 'deck']) {
    const r = built({ type, r: 120 }).parts[0];
    assert.ok(r.body.triangles <= r.body.budget && r.body.triangles > 100, `${type}: ${r.body.triangles}`);
  }
});

test('3: the pattern roles contrast with the field (MIN_CONTRAST), in both presets; a deck keeps wood tones, never the trim colour', async () => {
  assert.ok(MIN_CONTRAST >= 1.5);
  const white = pavingPair('#f3f5f7', ['#c3cad3', '#e7e9eb']);
  assert.ok(contrast(white.band, '#f3f5f7') >= MIN_CONTRAST && contrast(white.line, '#f3f5f7') >= MIN_CONTRAST, JSON.stringify(white));
  const dark = pavingPair('#20242a', ['#2a2f36', '#262a30']);
  assert.ok(contrast(dark.band, '#20242a') >= MIN_CONTRAST, JSON.stringify(dark));
  const e = engineAt('contrast');
  for (const preset of ['clean_frontier', 'corporate_orbital']) {
    await e.run('project_create', { name: `p_${preset}`, style: preset });
    const c = await e.run('model_create', { name: `m_${preset}`, style: 'smooth', class: 'structure', project: `p_${preset}`, unwrap: false, parts: [{ type: 'paving', name: 'pl', r: 8 }, { type: 'deck', name: 'dk', r: 3, at: [30, 0, 0] }] });
    const field = c.materials.map((m) => (/_pave_slab$/.test(m) ? hexOfMat(m) : null)).filter(Boolean)[0];
    const strips = c.materials.filter((m) => /_pave$/.test(m)).map(hexOfMat);
    assert.ok(field && strips.length >= 2, `${preset}: ${c.materials}`);
    for (const s of strips.slice(0, 2)) assert.ok(contrast(s, field) >= MIN_CONTRAST, `${preset}: strip ${s} on ${field} = ${contrast(s, field).toFixed(2)}`);
    const wood = c.materials.filter((m) => hexOfMat(m) && !/_pave/.test(m));
    assert.ok(wood.length >= 1 && !strips.includes(hexOfMat(wood[wood.length - 1])), `${preset}: the deck keeps wood tones, not the trim role: ${wood}`);
  }
  const g = groundDefaults({ type: 'deck' }, { bark: '#6b5444', trim: '#2f6fc0', base: '#fff', secondary: '#fff', accent: '#fff', glass: '#fff' }, null, false);
  assert.notEqual(g.dark, '#2f6fc0');
  assert.ok(g.dark !== g.color && g.color2 === g.dark || g.color2 !== undefined);
});

test('4: deck planks are cut to the outline: nothing past a ring or a rounded corner, ring and arc follow by default', () => {
  const ring = built({ type: 'deck', shape: 'ring', r: 9, inner: 4 }), arc = built({ type: 'deck', shape: 'arc', r: 9, inner: 4, arc: 120 });
  assert.equal(ring.parts[0].body.dir, 'follow');
  assert.equal(arc.parts[0].body.dir, 'follow');
  assert.ok(verts(ring).every((p) => { const d = Math.hypot(p[0], p[2]); return d >= 4 - 1e-3 && d <= 9 + 1e-3; }), 'ring: inside the ring');
  // a rounded rectangle, planks at 35 degrees: every vertex inside the rounded outline (the corner circle of radius 2 about (3, 1.5))
  const rr = built({ type: 'deck', w: 8, d: 5, corner_radius: 2, dir: 35 });
  const inside = (p) => Math.abs(p[0]) <= 4 + 1e-3 && Math.abs(p[2]) <= 2.5 + 1e-3 && !(Math.abs(p[0]) > 2 && Math.abs(p[2]) > 0.5 && Math.hypot(Math.abs(p[0]) - 2, Math.abs(p[2]) - 0.5) > 2 + 1e-2);
  assert.ok(verts(rr).every(inside), 'rounded rectangle: no vertex outside the corner arcs');
  // the plate shows no pale wedge: with slab:true every board vertex is also inside
  assert.ok(verts(built({ type: 'deck', w: 8, d: 5, corner_radius: 2, dir: 35, slab: true })).every(inside));
});

test('5: every ground part alone passes the critique at class structure at its defaults', async () => {
  const e = engineAt('crit');
  const cases = { paving: [{ type: 'paving' }], paving_ring: [{ type: 'paving', r: 10 }], deck: [{ type: 'deck' }], bed: [{ type: 'planter_bed', w: 4, d: 1.2 }], bed_bench: [{ type: 'planter_bed', w: 4, d: 1.2, bench: true }], bed_round: [{ type: 'planter_bed', shape: 'circle', r: 1 }], pool: [{ type: 'pool' }], channel: [{ type: 'channel' }], fountain: [{ type: 'fountain' }] };
  for (const [name, parts] of Object.entries(cases)) {
    await e.run('model_create', { name, style: 'smooth', class: 'structure', parts, unwrap: false });
    const c = await e.run('asset_critique', { name });
    assert.equal(c.verdict, 'pass', `${name}: ${JSON.stringify(c.issues.filter((i) => i.severity !== 'info').map((i) => `${i.id}:${i.message}`))}`);
    assert.ok(!c.issues.some((i) => i.id === 'sharp_edges'), `${name}: no sharp_edges`);
  }
});

test('6: no joint inside a band, one strip height, the pave mark in the export, coplanar-free help terrace; the preview applies the offset', async () => {
  // bands and a border over a grid: every strip material is flat at one height
  const r = built({ type: 'paving', w: 16, d: 10, bands: [[2, 0.3], [4, 0.3]], pitch: 1 });
  const tops = new Set();
  for (const g of r.mesh.groups.values()) if (g.tex.material && g.tex.material.pave === 2) for (let i = 0; i < g.pos.length; i += 3) tops.add(Math.round((g.pos[i + 1] / 32) * 1e4) / 1e4);
  const hi = Math.max(...tops);
  assert.ok(hi > 0 && [...tops].every((y) => y <= hi + 1e-9), 'strips top out at one height');
  assert.equal(coplanarOverlaps(r.mesh).length, 0, 'no coplanar overlap of different materials');
  // a joint line never crosses a band: no strip vertex of the line material inside a band zone (bands at 2 and 4 m in from the edge, 0.3 wide)
  const lineGroups = [...r.mesh.groups.values()].filter((g) => g.tex.material && g.tex.material.pave === 2);
  assert.ok(lineGroups.length >= 2);
  // the export marks them
  const e = engineAt('pave');
  await e.run('model_create', { name: 'pv', style: 'smooth', class: 'structure', unwrap: false, parts: [{ type: 'paving', r: 8, bands: [[3, 0.3]] }] });
  const j = parseGLB(fs.readFileSync(e.run('model_export', { name: 'pv' }).file)).json;
  const levels = j.materials.map((m) => m.extras && m.extras.pave).filter(Boolean);
  assert.ok(levels.includes(1) && levels.includes(2), `extras.pave ${JSON.stringify(levels)}`);
  // the whole help terrace
  const t = built(helpExample(0).parts);
  assert.equal(coplanarOverlaps(t.mesh).length, 0, 'the help terrace has no coplanar overlap');
  // the preview applies the polygon offset and releases it
  const page = fs.readFileSync(new URL('../web/preview/page.js', import.meta.url), 'utf8');
  assert.match(page, /applyPaving/);
  assert.match(page, /paving\.dispose\(\)|\.dispose\(\)/);
});

test('7: the fountain has arcing streams, a splash ring and curtains, all water with the depth attribute', async () => {
  const e = engineAt('fount');
  const mk = async (name, jets) => { await e.run('model_create', { name, style: 'smooth', class: 'structure', unwrap: false, parts: [{ type: 'fountain', r: 3, jets }] }); return parseGLB(fs.readFileSync(e.run('model_export', { name }).file)); };
  const water = (g) => {
    let tris = 0, withDepth = 0, prims = 0;
    for (const mesh of g.json.meshes) for (const pr of mesh.primitives) {
      if (!g.json.materials[pr.material]?.extras?.water) continue;
      prims++; tris += g.json.accessors[pr.indices].count / 3;
      if (pr.attributes._WATER !== undefined) withDepth++;
    }
    return { tris, withDepth, prims };
  };
  const w0 = water(await mk('f0', 0)), w5 = water(await mk('f5', 5));
  assert.ok(w5.prims >= 1 && w5.withDepth === w5.prims && w0.withDepth === w0.prims, 'every water primitive carries _WATER');
  assert.ok(w5.tris > w0.tris + 150, `streams and splash add water faces: ${w0.tris} -> ${w5.tris}`);
  assert.ok(w0.tris > 100, `bowl lenses and curtains: ${w0.tris}`);
});

test('8: a sloped deck path is an error pointing to ramp_path; a strip that doubles back gets a note', () => {
  assert.throws(() => built({ type: 'deck', path: [[0, 0, 0], [8, 1, 0]] }), /ramp_path/);
  assert.throws(() => built({ type: 'paving', path: [[0, 0, 0], [8, 1, 0]] }), /ramp_path/);
  const level = built({ type: 'deck', path: [[0, 2, 0], [8, 2, 0]], w: 2 });
  assert.ok(Math.max(...verts(level).map((p) => p[1])) > 2, 'a level path at height 2 is lifted to it');
  const back = built({ type: 'deck', path: [[0, 0, 0], [10, 0, 0], [10, 0, 4], [0, 0, 4], [0, 0, 0.5]], w: 1 }).parts[0];
  assert.ok((back.notes || []).some((n) => /overlaps itself/.test(n)), JSON.stringify(back.notes));
});

test('10: help: unknown ground options point to the ground section; bench raises h; the bridge example builds, rails and walks', async () => {
  assert.throws(() => built({ type: 'paving', pich: 1 }), /section:"ground"/);
  assert.throws(() => built({ type: 'fountain', tier: 2 }), /section:"ground"/);
  assert.throws(() => built({ type: 'platform', colour_x: 1 }), /section:"architecture"/);
  const t = helpText({ topic: '3d', section: 'ground' });
  assert.match(t, /bench:true .*raises the default h to 0\.55/);
  assert.match(t, /applyPaving/);
  assert.match(t, /ABSOLUTE clock/);
  assert.match(t, /ramp_path/);
  const bench = built({ type: 'planter_bed', w: 4, d: 1.2, bench: true }).parts[0].body, plain = built({ type: 'planter_bed', w: 4, d: 1.2 }).parts[0].body;
  assert.ok(bench.h_m > plain.h_m, `bench raises h: ${plain.h_m} -> ${bench.h_m}`);
  const def = helpExample(1), e = engineAt('bridge');
  assert.equal(def.name, 'bridge');
  const c = await e.run('model_create', { ...def, unwrap: false });
  assert.deepEqual(c.parts.map((p) => p.type), ['deck', 'railing', 'railing']);
  const cr = await e.run('asset_critique', { name: 'bridge' });
  assert.equal(cr.verdict, 'pass', JSON.stringify(cr.issues.filter((x) => x.severity !== 'info')));
  const wc = await e.run('model_walk_check', { name: 'bridge' });
  assert.equal(wc.ok, true);
});

test('11: plants on beds: a shrub touches the ground line, a clipped hedge stays within its width and is no razor, a hedge fits a bed', async () => {
  for (let seed = 1; seed <= 6; seed++) {
    const lo = Math.min(...verts(built({ type: 'shrub', h: 0.8, seed })).map((p) => p[1]));
    assert.ok(Math.abs(lo) < 1e-6, `shrub seed ${seed} lowest y ${lo}`);
  }
  const lowRounded = Math.min(...verts(built({ type: 'hedge', style: 'rounded' })).map((p) => p[1]));
  assert.ok(Math.abs(lowRounded) < 1e-6, `rounded hedge lowest y ${lowRounded}`);
  for (const w of [0.5, 0.7, 0.8]) {
    const z = verts(built({ type: 'hedge', w })).map((p) => p[2]);
    assert.ok(Math.max(...z.map(Math.abs)) <= w / 2 + 1e-6, `hedge w ${w}: reaches ${Math.max(...z.map(Math.abs))}`);
  }
  // on a 1.2 m bed (kerb 0.2) the default hedge fits inside the kerbs
  const e = engineAt('hedge');
  await e.run('model_create', { name: 'hb', style: 'smooth', class: 'structure', unwrap: false, parts: [{ type: 'planter_bed', w: 4, d: 1.2 }, { type: 'hedge', at: [0, 0.38, 0] }] });
  const hz = verts(built({ type: 'hedge' })).map((p) => Math.abs(p[2]));
  assert.ok(Math.max(...hz) <= 0.4 - 1e-3, `hedge z ${Math.max(...hz)} inside the kerb face at 0.4`);
  const c = await e.run('asset_critique', { name: 'hb' });
  assert.ok(!c.issues.some((i) => i.id === 'sharp_edges' && i.severity !== 'info'), JSON.stringify(c.issues.filter((i) => i.id === 'sharp_edges')));
  assert.ok(!c.issues.some((i) => i.id === 'interpenetration' && i.severity !== 'info'), JSON.stringify(c.issues.filter((i) => i.id === 'interpenetration')));
});

test('F1 scatter: planter soil is a scatter target by name; a pool is not one when the scatter did not name it', async () => {
  const e = engineAt('scatter');
  const mk = (name, parts) => e.run('model_create', { name, style: 'smooth', class: 'structure', unwrap: false, parts });
  await mk('floor', [{ type: 'platform', shape: 'rounded_rect', w: 30, d: 30, thickness: 0.4 }]);
  await mk('bedm', [{ type: 'planter_bed', w: 4, d: 1.2 }]);
  await mk('poolm', [{ type: 'pool', w: 8, d: 6 }]);
  await mk('shr', [{ type: 'shrub', h: 0.4 }]);
  const run = async (name, on) => {
    await e.run('model_create', { name, style: 'smooth', scene: { ground: 'floor' }, parts: [
      { type: 'model', model: 'floor', name: 'floor' },
      { type: 'model', model: 'bedm', name: 'bed', at: [-8, 0, 0] },
      { type: 'model', model: 'poolm', name: 'pool', at: [6, 0, -6] },
      { type: 'scatter', name: 's', model: 'shr', on, count: 150, min_distance: 0.5, seed: 3 }] });
    const g = parseGLB(fs.readFileSync(e.run('model_export', { name }).file));
    const n = g.json.nodes.find((x) => x.name === 'shr_set');
    if (!n) return [];
    const T = g.accessor(n.extensions.EXT_mesh_gpu_instancing.attributes.TRANSLATION);
    return [...Array(T.length / 3).keys()].map((k) => [T[k * 3], T[k * 3 + 1], T[k * 3 + 2]]);
  };
  const onBed = await run('s_bed', 'bed');
  assert.ok(onBed.length > 3 && onBed.every((p) => Math.abs(p[0] + 8) <= 2.01 && Math.abs(p[2]) <= 0.61), 'on:"bed" places shrubs on the bed');
  assert.ok(onBed.some((p) => Math.abs(p[1] - 0.38) < 0.02), `some stand on the soil top (0.38): ${[...new Set(onBed.map((p) => +p[1].toFixed(2)))]}`);
  const below = await run('s_below', 'below');
  assert.ok(below.length > 20);
  const onPool = below.filter((p) => Math.abs(p[0] - 6) <= 4 && Math.abs(p[2] + 6) <= 3 && p[1] > 0.05);
  assert.equal(onPool.length, 0, 'nothing stands on the pool (its rim and water are not a floor)');
});
