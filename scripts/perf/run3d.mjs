// 3D perf cases: the 3D core has no tool entry yet (TOOLS3D is empty), so these call the
// modules the way their tests do, on inputs the repository generates itself.
// Use: AGENT_ART_HOME=<home> node scripts/perf/run3d.mjs <op>
// Writes its outputs to <home>/out/ (PNG, result.json without timing fields) and prints a
// short reply. Timing goes to stderr only, so the reply and files are the identity corpus.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const OPS3D = ['look-clay', 'look-colors', 'look-textured', 'look-textured-2048', 'look-three', 'look-glass', 'look-weapon', 'look-head', 'look-place', 'look-maps', 'look-maps-tiled', 'hard-cold', 'hard-store', 'bake', 'bake-1024', 'bake-2048','wear-fit', 'grip', 'grip-male', 'pistol-two', 'mesh-boolean-loop', 'layer-edits', 'pool-start'];

const home = () => {
  const h = process.env.AGENT_ART_HOME;
  if (!h) throw new Error('AGENT_ART_HOME must be set');
  return h;
};
const outDir = () => { const d = path.join(home(), 'out'); fs.mkdirSync(d, { recursive: true }); return d; };
/** JSON without timing fields ("ms", "*_ms", "*Ms"), numbers kept as they are. */
const clean = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'ms' || /_ms$|Ms$/.test(k) ? undefined : x)));
const writeJson = (name, v) => fs.writeFileSync(path.join(outDir(), name), JSON.stringify(clean(v), null, 1));
const r6 = (a) => Array.from(a, (x) => Math.round(x * 1e6) / 1e6);

// ---- sheet marks: with PERF_MARKS set, each lookSheet call appends {start, end} (Date.now() ms) to
// that file, so the harness can read the renderer delta (tree working set during the sheet call
// over the last sample before it). Off without the variable; the sheet itself is untouched.
async function sheetOf(mesh, opts) {
  const { lookSheet } = await import('../../src/core3d/look/sheet.ts');
  const start = Date.now();
  const s = await lookSheet(mesh, opts);
  if (process.env.PERF_MARKS) fs.appendFileSync(process.env.PERF_MARKS, JSON.stringify({ start, end: Date.now() }) + '\n');
  return s;
}

// ---- hard build (a small receiver-like part: profile, pocket, profile, union, chamfer finish)
const STAGE = { profile: 'form', finish: 'finish' };
const rect = (u0, v0, u1, v1) => ({ start: [u0, v0], segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }], close: true });
const HARD_STEPS = [
  { id: 'base', kind: 'profile', params: { outline: rect(0, 0, 0.3, 0.04), plane: 'left', width: 0.04 } },
  { id: 'pk', kind: 'pocket', inputs: ['base'], params: { face: 'base:side_left', outline: { rect: [0.04, 0.015] }, depth: 0.004, at: [{ rel: 'offset_from', point: [0.02, 0.02, -0.15], by: [0, 0] }] } },
  { id: 'top', kind: 'profile', params: { outline: rect(0.05, 0.035, 0.1, 0.06), plane: 'left', width: 0.02 } },
  { id: 'all', kind: 'union', inputs: ['pk', 'top'], params: {} },
  { id: 'fin', kind: 'finish', inputs: ['all'], params: { clamp: true, rules: [{ chamfer: 0.001, edges: 'outer' }] } },
];

/** Runs the hard build with the store in <home>/cache/hard-build. Returns the reply line. */
export async function hardBuild() {
  const { loadCad } = await import('../../src/core3d/backends/cad.ts');
  const { addOps, createDoc } = await import('../../src/core3d/doc/index.ts');
  const { HardBuilder } = await import('../../src/core3d/hard/build.ts');
  const { buildStoreDir } = await import('../../src/core3d/hard/build-store.ts');
  const { partMesh } = await import('../../src/core3d/place/geometry.ts');
  const cad = await loadCad();
  const doc = addOps(createDoc({ name: 'perf', solids: [{ name: 'w', kind: 'exact' }] }).doc, HARD_STEPS.map((s) => ({ id: s.id, kind: s.kind, solid: 'w', stage: STAGE[s.kind] ?? 'features', params: s.params, inputs: s.inputs ?? [], names: [] }))).doc;
  const b = new HardBuilder(cad, { disk: buildStoreDir(home()) });
  const r = await b.build(doc);
  if (!r.ok) throw new Error(`hard build failed: ${r.error?.message ?? 'unknown'}`);
  const m = partMesh(cad, r.results.get('fin'), 0.0002);
  writeJson('result.json', { ok: r.ok, positions: r6(m.positions), indices: Array.from(m.indices ?? m.triangles ?? []) });
  const line = `hard build ok: ran ${r.ran.length}, reused ${r.reused.length}, store written ${r.disk?.written ?? 0}, loaded ${r.disk?.loaded ?? 0}`;
  b.dispose();
  return line;
}

/** A textured sheet with 2048 px maps and a raised decal (normal and height maps): the heavy transport case. */
async function lookTexturedBig() {
  const { block } = await import('../../test/3d/surface/solids.ts');
  const { unwrap } = await import('../../src/core3d/surface/unwrap.ts');
  const { bake } = await import('../../src/core3d/surface/bake.ts');
  const { compose } = await import('../../src/core3d/surface/layers.ts');
  const { texturedMesh } = await import('../../src/core3d/surface/look.ts');
  const { mesh: m } = await block();
  const l = unwrap(m, { size: 2048 });
  const layers = [
    { id: 'all', kind: 'fill', colour: '#8a8c90' },
    { id: 'bar', kind: 'decal', colour: '#8a8c90', decal: { face: 'blk:base.top', text: 'I', height_mm: 14, letters: { weight: 'heavy' }, at: { point: [0, 0.05, 0.042] }, effect: 'raised', depth_mm: 0.4, contrast: 'keep' } },
  ];
  const f = compose(m, l, bake(m, l, { occlusion: false }), layers, {}, { relief_edge_mm: 0.4 });
  const mesh = texturedMesh(m, l, f);
  const s = await sheetOf(mesh, { tile: 700, mode: 'textured', look: { preset: 'flat_studio', ground: false } });
  fs.writeFileSync(path.join(outDir(), 'sheet-textured-2048.png'), s.png);
  return `look sheet textured 2048: ${s.width} x ${s.height} px, ${s.tiles.length} tiles`;
}

/** Three one-shot sheets in one process (clay, colors, textured), each through lookSheet. */
async function lookThree() {
  const lines = [];
  for (const m of ['clay', 'colors', 'textured']) lines.push(await look(m));
  return lines.join(' | ');
}

async function look(mode) {
  let mesh, opts = { tile: 700 };
  if (mode === 'textured') {
    const { block } = await import('../../test/3d/surface/solids.ts');
    const { unwrap } = await import('../../src/core3d/surface/unwrap.ts');
    const { bake } = await import('../../src/core3d/surface/bake.ts');
    const { compose } = await import('../../src/core3d/surface/layers.ts');
    const { texturedMesh } = await import('../../src/core3d/surface/look.ts');
    const { mesh: m } = await block();
    const l = unwrap(m, { size: 512 });
    const f = compose(m, l, bake(m, l, { occlusion: false }), [{ id: 'all', kind: 'fill', colour: '#8a8c90' }]);
    mesh = texturedMesh(m, l, f);
    opts = { ...opts, mode: 'textured', look: { preset: 'flat_studio', ground: false } };
  } else {
    const { box } = await import('../../test/3d/look/solids.ts');
    mesh = box(1, 0.5, 0.25);
    if (mode === 'colors') {
      const n = mesh.indices.length / 3;
      mesh.faceColors = Array.from({ length: n * 3 }, (_, i) => 0.2 + ((i * 37) % 60) / 100);
      opts = { ...opts, mode: 'colors' };
    }
  }
  const s = await sheetOf(mesh, opts);
  fs.writeFileSync(path.join(outDir(), `sheet-${mode}.png`), s.png);
  return `look sheet ${mode}: ${s.width} x ${s.height} px, ${s.tiles.length} tiles`;
}

/** Look meshes from test solids: each part keeps its own region name. */
function joined(parts) {
  const pos = [], idx = [], region = [], names = [];
  for (const { m, name } of parts) {
    const base = pos.length / 3;
    pos.push(...m.positions);
    for (const i of m.indices ?? m.triangles) idx.push(i + base);
    const n = (m.indices ?? m.triangles).length / 3;
    for (let t = 0; t < n; t++) region.push(names.length);
    names.push(name);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx), region: Uint32Array.from(region), regionNames: names };
}
const moved = (m, d) => ({ ...m, positions: Array.from(m.positions, (x, i) => x + d[i % 3]) });

/** The sheet corpus beyond clay, colours and textured (package B1): glass, a weapon, a human head, a place. */
async function lookMore(kind) {
  const S = await import('../../test/3d/look/solids.ts');
  let mesh, opts;
  if (kind === 'glass') {
    // a steel block behind a glass pane, materials with the shop surround
    mesh = joined([{ m: S.box(0.1, 0.1, 0.1), name: 'blk:body' }, { m: moved(S.box(0.16, 0.12, 0.004), [0, 0, 0.08]), name: 'gl:pane' }]);
    opts = { tile: 700, materials: {}, assign: [{ region: 'blk:body', material: 'bare_metal' }, { region: 'gl:pane', material: 'glass' }], environment: 'shop', look: { preset: 'flat_studio', ground: false } };
  } else if (kind === 'weapon') {
    // the H9 proof carbine in its face colours, studio look
    const { carbine } = await import('../../docs/plans/3d-replan/handover/H9/weapons.ts');
    const g = carbine();
    mesh = { positions: Float64Array.from(g.body.positions), indices: Uint32Array.from(g.body.triangles), faceColors: g.colours.body.flat() };
    opts = { tile: 700, mode: 'colors', look: { preset: 'flat_studio', ground: false } };
  } else if (kind === 'head') {
    // the female base body, framed on the head, document shading
    const { loadBase } = await import('../../src/core3d/human/base.ts');
    const f = loadBase('female');
    mesh = { positions: f.positions, indices: f.triangles };
    opts = { tile: 700, close: { box: [[-0.12, 1.42, -0.14], [0.12, 1.66, 0.16]] }, shading: 'document', look: { preset: 'flat_studio', ground: false } };
  } else {
    // a place: four solids on a slab, studio look with the mat and contact shadows
    mesh = joined([
      { m: moved(S.box(1.2, 0.02, 0.8), [0, -0.01, 0]), name: 'ground' },
      { m: moved(S.slottedBlock(), [-0.35, 0.04, -0.15]), name: 'block' },
      { m: moved(S.facetedSphere(), [0.3, 0.1, -0.1]), name: 'ball' },
      { m: moved(S.holedPlate(), [-0.2, 0.01, 0.2]), name: 'plate' },
      { m: moved(S.box(0.15, 0.3, 0.15), [0.3, 0.15, 0.25]), name: 'post' },
    ]);
    opts = { tile: 700, look: { preset: 'flat_studio' } };
  }
  const s = await sheetOf(mesh, opts);
  fs.writeFileSync(path.join(outDir(), `sheet-${kind}.png`), s.png);
  return `look sheet ${kind}: ${s.width} x ${s.height} px, ${s.tiles.length} tiles`;
}

async function bakeOp() {
  const { block } = await import('../../test/3d/surface/solids.ts');
  const { unwrap } = await import('../../src/core3d/surface/unwrap.ts');
  const { bake } = await import('../../src/core3d/surface/bake.ts');
  const { mesh } = await block();
  const l = unwrap(mesh, { density: 2000 });
  const t0 = performance.now();
  const b = bake(mesh, l, { occlusion: { rays: 24 } });
  process.stderr.write(`[run3d] bake ${Math.round(performance.now() - t0)} ms\n`);
  writeJson('result.json', { size: b.size, covered: b.covered, occlusion: r6(b.occlusion ?? []), curvature: r6(b.curvature ?? []) });
  return `bake: ${b.size} px a side, occlusion 24 rays`;
}

/** Occlusion bake at `size` texels a side, 16 rays, on the grooved rod; every map hashed by its bytes. */
async function bakeSize(size) {
  const { createHash } = await import('node:crypto');
  const { round } = await import('../../test/3d/surface/solids.ts');
  const { unwrap } = await import('../../src/core3d/surface/unwrap.ts');
  const { bake } = await import('../../src/core3d/surface/bake.ts');
  const { mesh } = await round();
  const l = unwrap(mesh, { size });
  const t0 = performance.now();
  const b = bake(mesh, l, { occlusion: { rays: 16 } });
  process.stderr.write(`[run3d] bake ${Math.round(performance.now() - t0)} ms (${Object.entries(b.ms).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')})\n`);
  const h = (a) => createHash('sha256').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
  const maps = {};
  for (const k of ['covered', 'filled', 'tri', 'face', 'region', 'position', 'normal', 'occlusion', 'curvature']) maps[k] = h(b[k]);
  writeJson('result.json', { size: b.size, triangles: mesh.triangles.length / 3, settings: b.settings, thin: b.thin, overlaps: b.overlaps, maps });
  return `bake: ${b.size} px a side, ${mesh.triangles.length / 3} triangles, occlusion 16 rays`;
}

async function wearFit() {
  const { wearBody } = await import('../../src/core3d/human/wear/body.ts');
  const { buildSoft } = await import('../../src/core3d/human/wear/soft.ts');
  const { PIECES } = await import('../../src/core3d/human/wear/pieces.ts');
  const { fitCheck } = await import('../../src/core3d/human/wear/fit.ts');
  const body = wearBody('female');
  const p = buildSoft(body, PIECES.trousers);
  const f = fitCheck(body, p);
  writeJson('result.json', { poses: f.poses, reply: f.reply });
  return f.reply;
}

async function bareRig(sex) {
  const { loadBase } = await import('../../src/core3d/human/base.ts');
  const { baseRig } = await import('../../src/core3d/human/rig.ts');
  const { landmarkAt } = await import('../../src/core3d/soft/fixed/mesh.ts');
  const f = loadBase(sex);
  const r = baseRig(f);
  const person = { mesh: { positions: f.positions, triangles: f.triangles }, sk: r.skeleton, w: r.weights, correctives: r.correctives };
  return { person, eye: landmarkAt(f, 'right_eye') };
}

/** The pistol in two hands (H9 proof pistol, female, bare): compose, then both hands' reports and the pose. */
async function pistolTwo() {
  const { pistol } = await import('../../docs/plans/3d-replan/handover/H9/weapons.ts');
  const { FP_COMPOSITIONS, fpCompose, fpRig } = await import('../../src/core3d/rig/fparms.ts');
  const { graspReport, handCapsules, partShape, partWithHand } = await import('../../src/core3d/rig/grasp.ts');
  const { person, eye } = await bareRig('female');
  const g = pistol();
  const rig = fpRig(person, { gun: g, eye, scale: 1.1, cut: 0.7 });
  const t0 = performance.now();
  const c = fpCompose(rig, FP_COMPOSITIONS.pistol.pistol_two);
  const grip = g.frames.parts.find((x) => x.name === 'pistol_frame');
  const ps2 = partWithHand(partShape({ ...grip, grip: grip.second }, g.body), handCapsules(rig, c.pose, 'R'));
  const n = graspReport(rig, c.pose, ps2, 'L');
  const nf = graspReport(rig, c.pose, partShape(grip, g.body), 'R');
  process.stderr.write(`[run3d] compose + report ${Math.round(performance.now() - t0)} ms\n`);
  writeJson('result.json', { pose: c.pose, support: n, firing: nf });
  return `${n.reply} | ${nf.reply}`;
}

async function grip(sex = 'female') {
  const { testCarbine } = await import('../../test/3d/rig/fp-gun.ts');
  const { FP_COMPOSITIONS, fpCompose, fpRig } = await import('../../src/core3d/rig/fparms.ts');
  const { graspReport, partShape } = await import('../../src/core3d/rig/grasp.ts');
  const { person, eye } = await bareRig(sex);
  const guard = { name: 'handguard', frame: { at: [0, -0.002, 0.2], axis: [0, 0, 1], up: [0, 1, 0] }, span: [0.01, 0.21], top: 0.027, grip: { contact: [15, 45], spin: [15, 50], thumb: 'side' } };
  const g = testCarbine();
  g.frames.parts = [guard];
  const rig = fpRig(person, { gun: g, eye });
  const ps = partShape(guard, g.body);
  const t0 = performance.now();
  const c = fpCompose(rig, FP_COMPOSITIONS.long.ready);
  const n = graspReport(rig, c.pose, ps, 'L');
  process.stderr.write(`[run3d] compose + report ${Math.round(performance.now() - t0)} ms\n`);
  writeJson('result.json', n);
  return n.reply;
}

// ---- 2D: one layer of a 20-layer 512 x 512 canvas edited and saved 50 times, then undo and redo
// (saves and undo history). History bytes go to stderr only: they are a measure, not an output.
async function layerEdits() {
  const { Engine } = await import('../../src/engine.js');
  const { heldBytes } = await import('../../src/doc.js');
  const e = new Engine({ home: home() });
  const say = [];
  try {
    e.run('create', { name: 'stack', width: 512, height: 512, background: '#203040' });
    for (let i = 1; i < 20; i++) {
      e.run('layer', { canvas: 'stack', action: 'add', name: `l${i}` });
      e.run('draw', { canvas: 'stack', layer: i, commands: [{ op: 'noise', x: 0, y: 0, w: 512, h: 512, colors: ['#a05030', '#30a050', '#5030a0'], seed: i, scale: 4 }] });
    }
    e.flush();
    for (let k = 0; k < 50; k++) {
      e.run('draw', { canvas: 'stack', layer: 7, commands: [{ op: 'rect', x: (k * 9) % 480, y: (k * 13) % 480, w: 24, h: 24, color: k % 2 ? '#ffcc00' : '#00ccff' }] });
      e.flush();
    }
    say.push(JSON.stringify(e.run('undo', { canvas: 'stack', steps: 5 })));
    say.push(JSON.stringify(e.run('undo', { canvas: 'stack', steps: 3, redo: true })));
    const d = e.docs.get('stack');
    process.stderr.write(`[run3d] history bytes ${heldBytes(d)} undo ${d.undoStack.length} redo ${d.redoStack.length}\n`);
  } finally { e.flush(); }
  return say.join('\n');
}


/** 200 unions and differences of the same two solids through the mesh kernel; WASM memory at iteration 1 and 200 to stderr. */
async function meshBooleanLoop() {
  const mems = [];
  const inst = WebAssembly.instantiate;
  WebAssembly.instantiate = async (...a) => {
    const r = await inst(...a);
    for (const v of Object.values((r.instance ?? r).exports)) if (v instanceof WebAssembly.Memory) mems.push(v);
    return r;
  };
  const { MeshKernel } = await import('../../src/core3d/kernel/mesh/index.ts');
  const k = await MeshKernel.load();
  WebAssembly.instantiate = inst;
  const wasmMB = () => Math.round(mems.reduce((s, m) => s + m.buffer.byteLength, 0) / 1048576 * 10) / 10;
  const a = k.box('a', [-0.2, -0.2, -0.2], [0.2, 0.2, 0.2]);
  const b = k.field({ primitives: [{ kind: 'sphere', name: 'ball', center: [0.15, 0.1, 0.05], radius: 0.18 }], smoothness: 0, resolution: 0.012 });
  const rows = [];
  let at1 = 0;
  for (let i = 1; i <= 200; i++) {
    const u = k.union(a, b, 'u');
    const d = k.difference(a, b, 'd');
    if (i === 1) at1 = wasmMB();
    if (i === 1 || i === 200) rows.push({ i, union: u.triangles.length / 3, difference: d.triangles.length / 3, uPos: r6(u.positions.slice(0, 30)), dPos: r6(d.positions.slice(0, 30)) });
  }
  process.stderr.write(`[run3d] wasm memory ${at1} MB at iteration 1, ${wasmMB()} MB at 200
`);
  writeJson('result.json', rows);
  return `mesh boolean loop: 200 x (union + difference), ${rows[0].union} and ${rows[0].difference} triangles`;
}

/** The hard build's worker pool: the time until 8 workers each have their library instance. */
async function poolStart() {
  const { loadCad } = await import('../../src/core3d/backends/cad.ts');
  const { HardBuilder } = await import('../../src/core3d/hard/build.ts');
  const cad = await loadCad();
  const b = new HardBuilder(cad, { workers: 8 });
  const t = performance.now();
  const pool = await b.startPool();
  process.stderr.write(`[run3d] pool of ${pool?.size ?? 0} ready in ${Math.round(performance.now() - t)} ms\n`);
  const line = `pool start: ${pool?.size ?? 0} workers ready`;
  b.dispose();
  return line;
}

// ---- visible maps (package B5): a box whose every face carries the whole 512 px map set, so each
// map reads on the sheet: a checker base colour with a red disc and a yellow triangle as a logo,
// bare metal strips beside rough paint (metallic-roughness), V grooves and a row of rivets (normal
// map, glTF tangent space), an emissive patch. `tiled`: the top face's UVs run 0..2 with the maps
// repeating (the look has no KHR_texture_transform field; scaled UVs with repeat stand for one),
// and the box carries its own corner normals and tangents, so the normal map is read in the file's
// frame instead of the screen's.
function mapSet(S) {
  const base = new Uint8ClampedArray(S * S * 4), mr = new Uint8ClampedArray(S * S * 4);
  const nrm = new Uint8ClampedArray(S * S * 4), em = new Uint8ClampedArray(S * S * 4);
  const c = S / 2;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4, u = x / S, v = y / S;
      let col = ((x >> 6) + (y >> 6)) & 1 ? [228, 214, 182] : [38, 62, 120];
      const dx = x - c, dy = y - c;
      if (dx * dx + dy * dy < (S * 0.2) ** 2) col = [200, 30, 30];
      if (dy > -S * 0.12 && dy < S * 0.1 && Math.abs(dx) < (dy + S * 0.12) * 0.6) col = [250, 210, 40];
      base.set([...col, 255], i);
      const metal = Math.floor(u * 6) % 2 === 0;
      mr.set([255, metal ? 38 : 230, metal ? 255 : 0, 255], i);
      let nx = 0, ny = 0;
      const g = (v * 4) % 1;
      if (g > 0.45 && g < 0.55) ny = g < 0.5 ? 0.7 : -0.7;
      for (let k = 0; k < 6; k++) {
        const rx = x - (S * (k + 0.5)) / 6, ry = y - S * 0.92, R = S * 0.03;
        if (rx * rx + ry * ry < R * R) { nx = (rx / R) * 0.8; ny = (-ry / R) * 0.8; }
      }
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      nrm.set([Math.round((nx * 0.5 + 0.5) * 255), Math.round((ny * 0.5 + 0.5) * 255), Math.round((nz * 0.5 + 0.5) * 255), 255], i);
      em.set(u > 0.72 && u < 0.94 && v > 0.06 && v < 0.24 ? [40, 230, 255, 255] : [0, 0, 0, 255], i);
    }
  return { base, mr, nrm, em };
}

function mapBox(tiled) {
  const h = [0.1, 0.06, 0.08];
  // face: normal, u axis, image-up axis (cross(n, u)); the bitangent cross(n, t) points up the image (-v)
  const faces = [
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  ];
  const pos = [], idx = [], uv = [], nor = [], tan = [];
  const ext = (a) => Math.abs(a[0]) * h[0] + Math.abs(a[1]) * h[1] + Math.abs(a[2]) * h[2];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [n, U, W] of faces) {
    const k = tiled && n[1] === 1 ? 2 : 1;
    const hu = ext(U), hw = ext(W), hn = ext(n);
    const b = pos.length / 3;
    for (const [s, t] of corners) for (let j = 0; j < 3; j++) pos.push(n[j] * hn + U[j] * hu * s + W[j] * hw * t);
    for (const tri of [[0, 1, 2], [0, 2, 3]])
      for (const q of tri) {
        const [s, t] = corners[q];
        idx.push(b + q);
        uv.push(((s + 1) / 2) * k, ((1 - t) / 2) * k);
        nor.push(...n);
        tan.push(...U, 1);
      }
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx), region: new Uint32Array(idx.length / 3), regionNames: ['box'], uv: Float32Array.from(uv), normals: Float32Array.from(nor), tangents: Float32Array.from(tan) };
}

async function lookMaps(tiled) {
  const { encodePNG } = await import('../../src/base/png.js');
  const S = 512;
  const m = mapSet(S);
  const b = mapBox(tiled);
  const mesh = {
    positions: b.positions,
    indices: b.indices,
    region: b.region,
    regionNames: b.regionNames,
    ...(tiled ? { normals: b.normals } : {}),
    texture: {
      uv: b.uv,
      baseColor: encodePNG(S, S, m.base),
      metallicRoughness: encodePNG(S, S, m.mr),
      emissive: encodePNG(S, S, m.em),
      normal: encodePNG(S, S, m.nrm),
      ...(tiled ? { tangents: b.tangents, repeat: true } : {}),
    },
  };
  const name = tiled ? 'maps-tiled' : 'maps';
  const s = await sheetOf(mesh, { tile: 700, mode: 'textured', look: { preset: 'flat_studio', ground: false } });
  fs.writeFileSync(path.join(outDir(), `sheet-${name}.png`), s.png);
  return `look sheet ${name}: ${s.width} x ${s.height} px, ${s.tiles.length} tiles`;
}

export async function run3d(op) {
  if (op === 'layer-edits') return layerEdits();
  if (op === 'look-textured-2048') return lookTexturedBig();
  if (op === 'look-three') return lookThree();
  if (op === 'look-maps' || op === 'look-maps-tiled') return lookMaps(op === 'look-maps-tiled');
  if (['look-glass', 'look-weapon', 'look-head', 'look-place'].includes(op)) return lookMore(op.slice(5));
  if (op.startsWith('look-')) return look(op.slice(5));
  if (op === 'hard-cold' || op === 'hard-store') return hardBuild();
  if (op === 'bake') return bakeOp();
  if (op === 'bake-1024') return bakeSize(1024);
  if (op === 'bake-2048') return bakeSize(2048);
  if (op === 'wear-fit') return wearFit();
  if (op === 'grip') return grip();
  if (op === 'grip-male') return grip('male');
  if (op === 'pistol-two') return pistolTwo();
  if (op === 'mesh-boolean-loop') return meshBooleanLoop();
  if (op === 'pool-start') return poolStart();
  throw new Error(`unknown 3D op "${op}"; known: ${OPS3D.join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t0 = performance.now();
  console.log(await run3d(process.argv[2]));
  process.stderr.write(`[run3d] ${process.argv[2]} ${Math.round(performance.now() - t0)} ms\n`);
}
