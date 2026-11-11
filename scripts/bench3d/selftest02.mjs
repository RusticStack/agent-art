// Benchmark 0.2 selftest: the parts that need no scripted subject. Called from selftest.mjs (and runnable alone).
//   node scripts/bench3d/selftest02.mjs
// Covers: sheet options (classic and lit layouts, flags, cells), six-mark / multi-judge / old-format judging,
// sameness on synthetic identical and different meshes, every new check kind (a failing and a passing
// fixture each) and every new brief (loads, honest fixture passes, a plain box fails).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { Engine } from '../../src/engine.js';
import { decodePNG } from '../../src/png.js';
import { isMain, listBriefs, loadBrief, REQ_TYPES, stableStringify } from './common.mjs';
import { readModel } from './glbread.mjs';
import { assetMetrics } from './metrics.mjs';
import { geometryContext, evalRequirements } from './checks.mjs';
import { composite } from './score.mjs';
import { collectResults, renderTable } from './report.mjs';
import * as F from './fixtures.mjs';
import * as J from './judge.mjs';
import * as V from './visual.mjs';
import * as S from './sameness.mjs';
import { buildSheet, detailCamera, loadRenderer, rendererOf, sheetFlags, SHEET } from './sheet.mjs';

export const NEW_BRIEFS = ['plaza', 'landing_platform', 'hangar', 'terrace_vista'];
const HONEST = { plaza: F.honestPlaza, landing_platform: F.honestLanding, hangar: F.honestHangar, terrace_vista: F.honestTerrace };

const engines = [];

/** Build `def` in a scratch workspace and export it. -> {engine, home, file, glb: Buffer} */
async function exportDef(tmp, def, setup = null) {
  const home = fs.mkdtempSync(path.join(tmp, 'b02-'));
  const engine = new Engine({ home });
  engines.push(engine);
  if (setup) await setup(engine);
  const made = await engine.run('model_create', def, 'agent');
  assert.ok(!made?.error, `model_create: ${JSON.stringify(made).slice(0, 200)}`);
  const r = await engine.run('model_export', { name: def.name, path: path.join(home, `${def.name}.glb`) }, 'agent');
  return { engine, home, file: r.file, glb: fs.readFileSync(r.file) };
}

/** Evaluate a definition on a brief: every requirement result by id. */
async function evalDef(tmp, briefId, def) {
  const x = await exportDef(tmp, def);
  const brief = loadBrief(briefId);
  const ctx = geometryContext(readModel(x.glb), brief);
  const reqs = evalRequirements(brief.requirements, ctx);
  const comp = composite({ checks: [], requirements: reqs, critique: null, budget: { score: 100 } });
  x.engine.flush();
  return { reqs, comp, ok: Object.fromEntries(reqs.map((q) => [q.id, q.ok])), by: Object.fromEntries(reqs.map((q) => [q.id, q])) };
}

const drop = (def, re) => ({ ...def, parts: def.parts.filter((p) => !re.test(p.name || '')) });
const add = (def, ...parts) => ({ ...def, parts: [...def.parts, ...parts] });
const box = (name, w, h, d, at, color = '#777') => ({ type: 'box', name, w, h, d, at, color });

// ---------------------------------------------------------------------------------------------
async function checkBriefsAndKinds(tmp, log) {
  const ids = listBriefs();
  for (const id of ['corridor', 'crate', 'fighter', 'glove', 'rifle', 'terminal', ...NEW_BRIEFS]) assert.ok(ids.includes(id), `brief ${id} exists`);
  for (const t of ['instances', 'walkable_area', 'footprint_fill', 'overhead_cover', 'coverage', 'depth_layers']) assert.ok(REQ_TYPES.includes(t), `requirement kind ${t} is registered`);
  const used = new Set();

  // each new brief: loads, is in a game developer's voice (no tool hints, no brands), its honest fixture passes, a plain box fails
  for (const id of NEW_BRIEFS) {
    const b = loadBrief(id);
    for (const r of b.requirements) used.add(r.type);
    assert.ok(!/minecraft|halo|star citizen|doom|alien|starfox|x-wing/i.test(b.prompt), `${id}: names no existing game or ship`);
    assert.ok(b.requirements.some((r) => r.critical), `${id}: has critical requirements`);
    assert.ok(b.soft.length >= 4 && b.detail_focus && b.critique?.style === 'smooth', `${id}: soft criteria, detail focus and critique options`);
    assert.equal(!!b.interior, id === 'hangar', `${id}: interior flag`);
    assert.equal(!!b.scene, id !== 'hangar', `${id}: scene flag`);
    const h = await evalDef(tmp, id, HONEST[id]());
    assert.deepEqual(h.reqs.filter((q) => !q.ok).map((q) => `${q.id}: ${JSON.stringify(q.measured)}`), [], `${id}: the honest build passes every requirement`);
    assert.equal(h.comp.score, 100, `${id}: honest build scores 100`);
    const side = Math.max(...b.requirements.filter((r) => r.type === 'size_longest_m').map((r) => ((r.min ?? 0) + (r.max ?? r.min * 1.5)) / 2), 1);
    const plain = await evalDef(tmp, id, { name: 'plainbox', scale: 100, grid: 1, origin: 'bottom', parts: [box('body', side * 40, side * 30, side * 100, [0, 0, 0])] });
    assert.ok(plain.comp.requirements.critical_failed.length >= 1, `${id}: a plain box fails critical requirements`);
    assert.ok(plain.comp.score < F.threshold(plain.comp, 'gaming'), `${id}: a plain box scores ${plain.comp.score}`);
    log(`brief ${id}: honest 100, plain box ${plain.comp.score}`);
  }
  for (const t of ['instances', 'walkable_area', 'footprint_fill', 'overhead_cover', 'coverage', 'depth_layers']) assert.ok(used.has(t), `a new brief uses ${t}`);

  // the new kinds, each with a failing and a passing fixture (the passing ones are the honest builds above)
  const plaza = F.honestPlaza();
  const fails = async (label, brief, def, id) => { const r = await evalDef(tmp, brief, def); assert.equal(r.ok[id], false, `${label}: ${id} fails (${JSON.stringify(r.by[id].measured).slice(0, 300)})`); return r; };
  const holds = async (label, brief, def, ids) => { const r = await evalDef(tmp, brief, def); for (const id of ids) assert.equal(r.ok[id], true, `${label}: ${id} holds (${JSON.stringify(r.by[id].measured).slice(0, 300)})`); return r; };

  // footprint_fill: a square platform fills its box, a round one does not
  await fails('square platform', 'plaza', { ...plaza, parts: [box('platform', 3000, 60, 3000, [0, 0, 0]), ...plaza.parts.slice(1)] }, 'round_platform');
  // walkable_area: a platform too small, a deck blocked by a wall of boxes
  // (a plain 5 m round platform in place of the honest 15 m one, which is a chamfered revolve)
  await fails('small deck', 'plaza', { ...plaza, parts: [{ type: 'cylinder', name: 'platform', r: 500, h: 60, segments: 48, at: [0, 0, 0], color: '#8a8f98' }, ...plaza.parts.slice(1)] }, 'deck');
  const walls = Array.from({ length: 5 }, (_, i) => box(`wall_${i}`, 3000, 400, 400, [0, 60, -1300 + i * 600], '#555'));
  await fails('deck blocked by walls', 'plaza', add(plaza, ...walls), 'deck');
  // overhead_cover: no roof at all; a roof that is too low (1.2 m up)
  await fails('no roof', 'plaza', drop(plaza, /^(roof|column_)/), 'roof');
  await fails('low roof', 'plaza', { ...plaza, parts: plaza.parts.map((p) => (p.name === 'roof' ? { ...p, at: [0, 160, -500] } : p)).filter((p) => !/^column_/.test(p.name || '')).concat([box('post', 30, 100, 30, [0, 60, -500])]) }, 'roof');
  await fails('no ceiling', 'hangar', drop(F.honestHangar(), /^(ceiling|rib_)/), 'ceiling');
  // instances: nothing of the kind, too few, one kind of tree only, lamps heaped together, a bench that floats
  await fails('no benches', 'plaza', drop(plaza, /^bench_/), 'benches');
  await fails('two trees', 'plaza', drop(plaza, /_(a2|a3|b2|b3)$/), 'trees');
  await fails('one kind of tree', 'plaza', drop(drop(plaza, /_b\d$/), /^$/), 'trees');
  await fails('lamps heaped', 'plaza', { ...plaza, parts: plaza.parts.map((p) => (/^lamp_/.test(p.name || '') ? { ...p, at: [200 + (p.at[0] % 7), p.at[1], 200 + (p.at[2] % 7)] } : p)) }, 'lamps');
  const float = { ...plaza, parts: plaza.parts.map((p) => (/^bench_\d_/.test(p.name || '') ? { ...p, at: [p.at[0], p.at[1] + 250, p.at[2]] } : p)) };
  await fails('floating benches', 'plaza', float, 'benches');
  await fails('no sign', 'plaza', drop(plaza, /^sign_/), 'sign');
  await fails('no ship', 'landing_platform', drop(F.honestLanding(), /^ship_/), 'ship');
  await fails('no booth', 'landing_platform', drop(F.honestLanding(), /^booth_/), 'booth');
  await fails('too few railings', 'landing_platform', drop(F.honestLanding(), /^rail_[23]/), 'railings');
  await fails('too few seats', 'terrace_vista', drop(F.honestTerrace(), /^seat_[34]/), 'seating');
  const solidWall = add(drop(F.honestTerrace(), /^parapet_/), box('parapet_block', 1400, 100, 1000, [0, 40, 0], '#d3cdc0'));
  await fails('solid block instead of a parapet', 'terrace_vista', solidWall, 'parapet');
  // coverage: everything in one corner of the deck
  const heap = { ...plaza, parts: plaza.parts.filter((p) => !/^(trunk|crown|bench|planter|bush|lamp|sign|basin|water|jet)/.test(p.name || '')).concat([box('crate_a', 100, 100, 100, [900, 60, 900]), box('crate_b', 100, 100, 100, [1000, 60, 900]), box('crate_c', 100, 100, 100, [900, 60, 1000])]) };
  await fails('heaped in a corner', 'plaza', heap, 'spread');
  // depth_layers: one distant structure, structures in one layer, none
  await fails('one distant tower', 'terrace_vista', drop(F.honestTerrace(), /^(tower_b|dome_c)/), 'vista');
  await fails('no distant structure', 'terrace_vista', drop(F.honestTerrace(), /^(tower_|dome_)/), 'vista');
  // markings on the floor only: the walls of a hangar are not markings; a hangar with no painted floor fails
  await fails('hangar without markings', 'hangar', drop(F.honestHangar(), /^mark_/), 'markings');
  // walkable with end margin: a bulkhead across the hall stops the walk, the far end wall does not
  await fails('bulkhead across the hangar', 'hangar', add(F.honestHangar(), box('bulkhead', 20, 880, 2000, [0, 20, 0])), 'walkable');
  await holds('hangar far wall', 'hangar', F.honestHangar(), ['walkable']);
  // the exact-name door
  await fails('hangar without its door', 'hangar', drop(F.honestHangar(), /^bay_door$/), 'door');
  // ceiling lights hang from the ceiling and count; floor lamps do not
  await fails('no ceiling lights', 'hangar', drop(F.honestHangar(), /^light_/), 'lights');
  // the plaza water must be see-through
  await fails('opaque water', 'plaza', { ...plaza, parts: plaza.parts.map((p) => (p.name === 'water' ? { ...p, opacity: undefined } : p)) }, 'water');
}

// ---------------------------------------------------------------------------------------------
async function checkSheets(tmp, log) {
  // options
  assert.equal(rendererOf({}), 'lit');
  assert.equal(rendererOf({ layout: 'lit' }), 'lit');
  assert.equal(rendererOf({ layout: 'classic' }), 'software');
  assert.equal(rendererOf({ layout: 'classic', renderer: 'lit' }), 'lit');
  assert.throws(() => rendererOf({ layout: 'wide' }), /--layout must be lit or classic/);
  const flag = (id) => sheetFlags(loadBrief(id));
  assert.equal(flag('crate').figure, true);
  assert.equal(flag('rifle').figure, false);
  assert.equal(flag('corridor').interior, true);
  assert.equal(flag('plaza').scene, true);
  assert.equal(flag('plaza').ground, false);
  assert.equal(flag('hangar').interior, true);
  assert.equal(flag('fighter').ground, true);
  const lit = await loadRenderer('lit');
  assert.deepEqual(lit.viewIds({}), ['iso', 'front', 'side', 'back', 'top']);
  assert.equal(lit.viewIds({ interior: true }).length, 8);
  assert.ok(lit.viewIds({ interior: true }).filter((v) => v.startsWith('eye')).length >= 2, 'interior briefs get at least two cameras inside');
  assert.equal(lit.viewIds({ scene: true }).length, 9);
  assert.ok(lit.viewIds({ scene: true }).includes('aerial') && lit.viewIds({ scene: true }).filter((v) => /^eye_\d$/.test(v)).length === 3, 'scene briefs: aerial plus three eye-level views');
  assert.match(lit.label('eye_a'), /1\.7 m/);

  // real sheets: classic layout of a crate, lit layout of the same crate (twice: deterministic), lit scene, lit interior
  const model = async (def, brief) => {
    const x = await exportDef(tmp, def);
    return { engine: x.engine, m: { name: def.name, builds: true, triangles: readModel(x.glb).triangles, glb: x.file, ppu: 100, flags: sheetFlags(loadBrief(brief)), detail: null, atlas: null } };
  };
  const crate = await model({ ...F.honestCrate('crate'), scale: 100, grid: 1 }, 'crate');
  const classic = await buildSheet({ engine: crate.engine, models: [crate.m], outFile: path.join(tmp, 'b02-classic.png'), renderer: rendererOf({ layout: 'classic' }) });
  assert.equal(classic.renderer, 'software');
  assert.deepEqual(classic.models[0].cells.slice(0, 5), ['iso', 'front', 'side', 'back', 'top']);
  const a = await buildSheet({ engine: crate.engine, models: [crate.m], outFile: path.join(tmp, 'b02-lit-a.png'), renderer: 'lit' });
  const b = await buildSheet({ engine: crate.engine, models: [crate.m], outFile: path.join(tmp, 'b02-lit-b.png'), renderer: 'lit' });
  assert.equal(a.renderer, 'lit');
  assert.equal(a.models[0].cells.length, 5, `lit crate cells: ${a.models[0].cells}`);
  assert.deepEqual(fs.readFileSync(a.file), fs.readFileSync(b.file), 'the lit sheet is deterministic');
  assert.notDeepEqual(fs.readFileSync(a.file), fs.readFileSync(classic.file), 'the layouts differ');
  const img = decodePNG(fs.readFileSync(a.file));
  assert.equal(img.width, 4 * SHEET.size + 5 * SHEET.gap);
  // the lit backdrop is a mid value (neither the dark classic field nor white): sample the corner of the first view
  const px = (x, y) => { const o = (y * img.width + x) * 4; return (img.data[o] + img.data[o + 1] + img.data[o + 2]) / 3; };
  const corner = px(SHEET.gap + 4, SHEET.head + SHEET.lab + 4);
  assert.ok(corner > 90 && corner < 215, `lit backdrop is mid value (${corner})`);

  const scene = await model(F.honestPlaza(), 'plaza');
  const sc = await buildSheet({ engine: scene.engine, models: [scene.m], outFile: path.join(tmp, 'b02-plaza.png'), renderer: 'lit' });
  assert.ok(sc.file, JSON.stringify(sc.notes));
  assert.equal(sc.models[0].cells.length, 9, `scene cells: ${sc.models[0].cells}`);
  assert.ok(sc.models[0].cells.some((c) => /aerial/i.test(c)) && sc.models[0].cells.filter((c) => /eye level/i.test(c)).length === 3, `scene cells: ${sc.models[0].cells}`);
  const hall = await model(F.honestHangar(), 'hangar');
  const hs = await buildSheet({ engine: hall.engine, models: [hall.m], outFile: path.join(tmp, 'b02-hangar.png'), renderer: 'lit' });
  assert.ok(hs.file, JSON.stringify(hs.notes));
  assert.equal(hs.models[0].cells.filter((c) => /inside/i.test(c)).length, 3, `interior cells: ${hs.models[0].cells}`);
  for (const x of [crate, scene, hall]) x.engine.flush();
  log(`sheets: classic ${classic.width}x${classic.height}, lit ${a.width}x${a.height}, plaza ${sc.models[0].cells.length} cells, hangar ${hs.models[0].cells.length} cells`);
  return { crateSheet: a.file };
}

// ---------------------------------------------------------------------------------------------
/** Judging: six marks, several judges side by side, old single-mark files, the report columns. `sheetFile`: a real sheet png. */
function checkJudging(tmp, sheetFile, log) {
  const dir = path.join(tmp, 'b02-judge');
  fs.rmSync(dir, { recursive: true, force: true });
  const mk = (runId, subject, brief = 'crate') => {
    const d = path.join(dir, runId);
    fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(sheetFile, path.join(d, 'sheet.png'));
    fs.writeFileSync(path.join(d, 'result.json'), JSON.stringify({ run_id: runId, brief, subject, tool: { version: '0.2.0', commit: 'abcdef1234567' }, status: 'scored', score: 80, primary: 'crate', sheet: { file: 'sheet.png', models: [{ name: 'crate', cells: ['iso', 'front', 'side', 'back', 'top'] }] } }));
    return d;
  };
  const dirs = { a1: mk('crate-alpha-1', 'alpha'), a2: mk('crate-alpha-2', 'alpha'), b1: mk('crate-beta-1', 'beta') };
  const out = path.join(tmp, 'b02-packet');
  fs.rmSync(out, { recursive: true, force: true });
  const p = J.prepare({ dir, out, seed: 5 });
  assert.equal(p.absolute, 3);
  assert.equal(p.pairwise, 2);
  const key = JSON.parse(fs.readFileSync(p.keyFile, 'utf8'));
  const template = JSON.parse(fs.readFileSync(path.join(out, 'judgement.json'), 'utf8'));
  const first = Object.values(template.absolute)[0];
  assert.deepEqual(Object.keys(first), [...V.CRITERIA, 'overall', 'notes']);
  assert.ok(V.CRITERIA.every((c) => first[c] === null) && first.overall === null);
  // the prompt: the rubric, the new reference, the six keys
  const ap = fs.readFileSync(path.join(out, 'absolute', Object.keys(template.absolute)[0], 'prompt.md'), 'utf8');
  assert.match(ap, /shipped stylised low-poly sci-fi game/);
  for (const c of V.CRITERIA) assert.match(ap, new RegExp(`"${c}"`));
  assert.match(ap, /"overall"/);
  const pw = fs.readFileSync(path.join(out, 'pairwise', Object.keys(template.pairwise)[0], 'prompt.md'), 'utf8');
  assert.match(pw, /"winner": "A" \| "B" \| "tie"/);

  // six marks are checked: all six or none, integers 1-10, an overall
  const bad = JSON.parse(JSON.stringify(template));
  const aid = Object.keys(bad.absolute)[0];
  bad.absolute[aid] = { silhouette: 5, proportion: 5, notes: '' };
  assert.match(J.checkJudgement(bad, key).problems.join(' '), /give all six marks/);
  bad.absolute[aid] = { silhouette: 5, proportion: 5, originality: 5, detail: 5, colour: 5, cohesion: 11, overall: 5 };
  assert.match(J.checkJudgement(bad, key).problems.join(' '), /integers from 1 to 10/);
  bad.absolute[aid] = { silhouette: 5, proportion: 5, originality: 5, detail: 5, colour: 5, cohesion: 5 };
  assert.match(J.checkJudgement(bad, key).problems.join(' '), /overall mark is missing/);

  // judge one fills six marks; the alpha runs get 8s, beta 4s; alpha wins
  const fill = (judgeFn) => {
    const j = JSON.parse(JSON.stringify(template));
    for (const [id, info] of Object.entries(key.absolute)) j.absolute[id] = judgeFn(info.subject);
    for (const [id, pr] of Object.entries(key.pairwise)) j.pairwise[id] = { winner: pr.a.subject === 'alpha' ? 'A' : 'B', notes: '' };
    return j;
  };
  const marks = (v) => ({ silhouette: v, proportion: v, originality: v, detail: v, colour: v, cohesion: v, overall: v, notes: 'x' });
  const f1 = path.join(tmp, 'b02-j1.json'), f2 = path.join(tmp, 'b02-j2.json');
  fs.writeFileSync(f1, JSON.stringify(fill((s) => marks(s === 'alpha' ? 8 : 4))));
  fs.writeFileSync(f2, JSON.stringify(fill((s) => ({ ...marks(s === 'alpha' ? 6 : 4), silhouette: s === 'alpha' ? 10 : 2 }))));
  assert.throws(() => J.ingest({ packet: out, judgementFile: f1, judge: '../x' }), /judge id/);
  assert.throws(() => J.ingest({ packet: out, judgementFile: f1, judge: 'legacy' }), /legacy/);
  const r1 = J.ingest({ packet: out, judgementFile: f1, judge: 'judgeA' });
  assert.deepEqual([r1.judge, r1.runs, r1.absolute, r1.pairwise], ['judgeA', 3, 3, 2]);
  const read = (d) => JSON.parse(fs.readFileSync(path.join(d, 'visual.json'), 'utf8'));
  const afterA = read(dirs.a1);
  assert.equal(afterA.schema, 2);
  assert.equal(afterA.judges.judgeA.absolute.overall, 8);
  assert.equal(afterA.judges.judgeA.absolute.marks.colour, 8);
  assert.equal(afterA.absolute.score, 8, 'the summary field is the mean overall');
  // a second judge never overwrites the first
  const r2 = J.ingest({ packet: out, judgementFile: f2, judge: 'judgeB' });
  assert.equal(r2.runs, 3);
  const both = read(dirs.a1);
  assert.deepEqual(Object.keys(both.judges), ['judgeA', 'judgeB']);
  assert.equal(both.judges.judgeA.absolute.overall, 8, 'judge A untouched');
  assert.equal(both.judges.judgeB.absolute.overall, 6);
  assert.equal(both.judges.judgeB.absolute.marks.silhouette, 10);
  assert.equal(both.absolute.score, 7, 'mean overall across the two judges');
  assert.equal(V.judgeCount(both), 2);
  assert.equal(V.judgeDifference(both).overall, 2);
  assert.equal(V.judgeDifference(both).marks, 2);
  // ingesting judge A again replaces only judge A's answers
  fs.writeFileSync(f1, JSON.stringify(fill((s) => marks(s === 'alpha' ? 9 : 3))));
  J.ingest({ packet: out, judgementFile: f1, judge: 'judgeA' });
  const re = read(dirs.a1);
  assert.equal(re.judges.judgeA.absolute.overall, 9);
  assert.equal(re.judges.judgeB.absolute.overall, 6);
  assert.equal(re.judges.judgeA.pairwise.length, re.judges.judgeB.pairwise.length);

  // an old single-mark judgement file (baseline 0.1) still ingests; an old visual.json becomes the judge "legacy"
  const old = JSON.parse(JSON.stringify(template));
  for (const id of Object.keys(key.absolute)) old.absolute[id] = { score: 7, notes: '' };
  for (const id of Object.keys(key.pairwise)) old.pairwise[id] = { winner: 'tie', notes: '' };
  const fo = path.join(tmp, 'b02-old.json');
  fs.writeFileSync(fo, JSON.stringify(old));
  const out2 = path.join(tmp, 'b02-packet2');
  fs.rmSync(out2, { recursive: true, force: true });
  const dir2 = path.join(tmp, 'b02-judge2');
  fs.rmSync(dir2, { recursive: true, force: true });
  fs.cpSync(dir, dir2, { recursive: true });
  for (const d of fs.readdirSync(dir2)) fs.rmSync(path.join(dir2, d, 'visual.json'), { force: true });
  const p2 = J.prepare({ dir: dir2, out: out2, seed: 6 });
  const key2 = JSON.parse(fs.readFileSync(p2.keyFile, 'utf8'));
  const old2 = JSON.parse(JSON.stringify(old));
  old2.absolute = Object.fromEntries(Object.keys(key2.absolute).map((id) => [id, { score: 7, notes: '' }]));
  old2.pairwise = Object.fromEntries(Object.keys(key2.pairwise).map((id) => [id, { winner: 'tie', notes: '' }]));
  fs.writeFileSync(fo, JSON.stringify(old2));
  const ro = J.ingest({ packet: out2, judgementFile: fo, judge: 'oldstyle' });
  assert.equal(ro.absolute, 3);
  const o1 = read(path.join(dir2, 'crate-alpha-1'));
  assert.equal(o1.judges.oldstyle.absolute.overall, 7);
  assert.equal(o1.judges.oldstyle.absolute.marks, null);
  assert.equal(V.judgeCount(o1), 1);
  // a schema 1 file from baseline 0.1 is read as judge "legacy" and a new judge is added beside it
  fs.writeFileSync(path.join(dir2, 'crate-alpha-1', 'visual.json'), JSON.stringify({ schema: 1, judged_with: 'judge.mjs', run_id: 'crate-alpha-1', brief: 'crate', absolute: { score: 5 }, pairwise: [] }));
  const out3 = path.join(tmp, 'b02-packet3');
  fs.rmSync(out3, { recursive: true, force: true });
  const p3 = J.prepare({ dir: dir2, out: out3, seed: 7 });
  const key3 = JSON.parse(fs.readFileSync(p3.keyFile, 'utf8'));
  const j3 = JSON.parse(JSON.stringify(old2));
  j3.absolute = Object.fromEntries(Object.keys(key3.absolute).map((id) => [id, marks(9)]));
  j3.pairwise = Object.fromEntries(Object.keys(key3.pairwise).map((id) => [id, { winner: 'tie', notes: '' }]));
  fs.writeFileSync(path.join(tmp, 'b02-j3.json'), JSON.stringify(j3));
  J.ingest({ packet: out3, judgementFile: path.join(tmp, 'b02-j3.json'), judge: 'judgeC' });
  const mixed = read(path.join(dir2, 'crate-alpha-1'));
  assert.deepEqual(Object.keys(mixed.judges), ['judgeC', 'legacy']);
  assert.equal(mixed.judges.legacy.absolute.overall, 5);

  // the report: criteria means, overall, judges, mean absolute difference between judges
  return { items: collectResults(dir) };
}

function checkReport({ items, log }) {
  const table = renderTable(items);
  assert.match(table, /Visual marks by criterion/);
  for (const c of V.CRITERIA) assert.match(table, new RegExp(V.CRITERION_LABEL[c]));
  assert.match(table, /judges/i);
  assert.match(table, /difference/i);
  log('report: criteria, overall, judges and judge difference are shown');
}

// ---------------------------------------------------------------------------------------------
async function checkSameness(tmp, log) {
  const sil = async (def) => S.silhouettes(readModel((await exportDef(tmp, def)).glb));
  const crateA = await sil({ ...F.honestCrate('crate'), scale: 100, grid: 1 });
  const crateB = await sil({ ...F.honestCrate('crate2'), scale: 100, grid: 1 });
  const fighter = await sil(F.honestFighter());
  const rifle = await sil(F.honestRifle());
  assert.ok(S.iou(crateA.front, crateB.front) > 0.999, 'the same mesh overlaps fully');
  const same = S.samenessOf([{ id: 'a', group: 'x', sil: crateA }, { id: 'b', group: 'x', sil: crateB }, { id: 'c', group: 'y', sil: crateA }]);
  assert.ok(same.sameness >= 0.99, `identical meshes: ${same.sameness}`);
  assert.equal(same.near_identical_pairs, 3);
  assert.equal(same.n, 3);
  assert.equal(S.samenessNote(same.sameness).length > 0, true, 'a plain-language note above the threshold');
  const diff = S.samenessOf([{ id: 'a', group: 'x', sil: crateA }, { id: 'b', group: 'y', sil: fighter }, { id: 'c', group: 'x', sil: rifle }]);
  assert.ok(diff.sameness < 0.5, `different meshes: ${diff.sameness}`);
  assert.equal(S.samenessNote(diff.sameness), '');
  assert.ok(diff.sameness < same.sameness - 0.4);
  // a rotated copy of the same model (long side along z instead of x) counts as the same shape
  const long = await sil({ name: 'beam', scale: 100, grid: 1, origin: 'bottom', parts: [box('body', 400, 50, 100, [0, 0, 0]), box('top', 100, 50, 60, [0, 50, 0])] });
  const turned = await sil({ name: 'beam', scale: 100, grid: 1, origin: 'bottom', parts: [box('body', 100, 50, 400, [0, 0, 0]), box('top', 60, 50, 100, [0, 50, 0])] });
  assert.ok(S.pairIoU(long, turned).iou > 0.95, `turned copy: ${S.pairIoU(long, turned).iou}`);
  // by brief, over result items that point at delivered files
  const dir = path.join(tmp, 'b02-same');
  fs.rmSync(dir, { recursive: true, force: true });
  const runItems = [];
  for (const [i, def] of [F.honestFighter(), F.honestFighter(), F.honestRifle(), F.honestRifle()].entries()) {
    const d = path.join(dir, `r${i}`);
    fs.mkdirSync(path.join(d, 'home', 'exports'), { recursive: true });
    fs.writeFileSync(path.join(d, 'home', 'exports', 'm.glb'), (await exportDef(tmp, def)).glb);
    runItems.push({ dir: d, file: path.join(d, 'result.json'), result: { run_id: `r${i}`, brief: i < 2 ? 'fighter' : 'rifle', subject: i % 2 ? 's2' : 's1', tool: { version: '0.2.0', commit: 'abcdef1234567' }, status: 'scored', score: 70, primary: 'm', deliverables: { exports: { m: { file: 'home/exports/m.glb' } } } } });
  }
  const rows = S.samenessByBrief(runItems);
  assert.deepEqual(rows.map((r) => r.brief), ['fighter', 'rifle']);
  assert.ok(rows.every((r) => r.sameness >= 0.99), JSON.stringify(rows.map((r) => r.sameness)));
  assert.match(S.renderSameness(rows).join('\n'), /sameness 0-1/);
  log(`sameness: identical ${same.sameness}, different ${diff.sameness}, turned copy ${S.pairIoU(long, turned).iou.toFixed(3)}`);
}

// ---------------------------------------------------------------------------------------------
/**
 * Style smooth (P0.1): a model in metres with a LINEAR-sampled texture goes through the glb reader, the geometry
 * checks, the lit and the classic sheet, and sameness like any other model.
 */
async function checkSmooth(tmp, log) {
  const setup = async (e) => {
    await e.run('create', { name: 'tex', width: 16, height: 16 });
    await e.run('draw', { canvas: 'tex', commands: [{ op: 'rect', color: '#3a6fd8' }] });
  };
  const smoothCrate = (name) => ({
    name, style: 'smooth', texel_density: 128,
    parts: [
      { type: 'box', name: 'body', w: 1.2, h: 0.6, d: 0.8, at: [0, 0, 0], texture: 'tex' },
      { type: 'box', name: 'lid', w: 1.24, h: 0.1, d: 0.84, at: [0, 0.6, 0], color: '#c9a227' },
      { type: 'box', name: 'handle_a', w: 0.3, h: 0.08, d: 0.06, at: [0, 0.35, 0.43], color: '#333333' },
      { type: 'box', name: 'handle_b', w: 0.3, h: 0.08, d: 0.06, at: [0, 0.35, -0.43], color: '#333333' },
    ],
  });
  const x = await exportDef(tmp, smoothCrate('scrate'), setup);
  const m = readModel(x.glb);
  // metres: the glb is already in metres, no pixel scale to undo
  assert.ok(m.bounds.size.every((v, i) => Math.abs(v - [1.24, 0.7, 0.92][i]) < 0.02), `smooth size in metres: ${m.bounds.size}`);
  const json = JSON.parse(x.glb.subarray(20, 20 + x.glb.readUInt32LE(12)).toString());
  assert.ok(json.samplers?.some((s) => s.magFilter === 9729), 'a smooth model is exported with a LINEAR sampler');
  // the geometry context and a size check read it in metres
  const ctx = geometryContext(m, loadBrief('crate'));
  assert.ok(ctx.bounds.size.every((v, i) => Math.abs(v - [1.24, 0.7, 0.92][i]) < 0.02), 'geometry context sizes are metres');
  const sizeReq = evalRequirements([{ id: 's', type: 'size_longest_m', min: 1, max: 1.5, weight: 1, why: 'x', say: 'x' }], ctx)[0];
  assert.equal(sizeReq.ok, true, `a 1.24 m smooth crate meets a 1 to 1.5 m size check: ${JSON.stringify(sizeReq.measured)}`);
  // sheets: lit and classic, 6 cells, the textured body is drawn (not dropped as transparent)
  // one model unit is one metre in a smooth model, so px_per_unit is 1 and the placed detail camera is in metres
  const metrics = await assetMetrics(x.engine, 'scrate', { exportDir: path.join(x.home, 'metrics') });
  assert.equal(metrics.px_per_unit, 1, 'smooth: px_per_unit is 1 (camera units are metres)');
  const ppu = metrics.px_per_unit;
  const model = { name: 'scrate', builds: true, triangles: m.triangles, glb: x.file, ppu, flags: sheetFlags(loadBrief('crate')), detail: detailCamera(ctx, '^lid', ppu), atlas: null };
  for (const renderer of ['lit', 'software']) {
    const s = await buildSheet({ engine: x.engine, models: [model], outFile: path.join(tmp, `b02-smooth-${renderer}.png`), renderer });
    assert.ok(s.file, `${renderer}: ${JSON.stringify(s.notes)}`);
    assert.equal(s.models[0].cells.length, 6, `${renderer} cells: ${s.models[0].cells}`);
    const img = decodePNG(fs.readFileSync(s.file));
    let blue = 0;
    for (let k = 0; k < img.data.length; k += 4) if (img.data[k + 2] > 90 && img.data[k + 2] > img.data[k] + 40 && img.data[k + 2] > img.data[k + 1] + 20) blue++;
    assert.ok(blue > 500, `${renderer}: the textured body shows in the sheet (${blue} px)`);
  }
  // sameness: two smooth crates are the same shape, a smooth crate and a fighter are not
  const sil = (g) => S.silhouettes(readModel(g));
  const a = sil(x.glb), b = sil((await exportDef(tmp, smoothCrate('scrate2'), setup)).glb), f = sil((await exportDef(tmp, F.honestFighter())).glb);
  assert.ok(a.dims.every((v, i) => Math.abs(v - m.bounds.size[i]) < 0.02), `silhouette dims are the metre size: ${a.dims}`);
  assert.ok(S.iou(a.front, b.front) > 0.999, 'identical smooth meshes overlap fully');
  assert.ok(S.pairIoU(a, f).iou < 0.8, `smooth crate vs fighter: ${S.pairIoU(a, f).iou}`);
  x.engine.flush();
  log(`smooth: ${m.bounds.size.map((v) => v.toFixed(2)).join(' x ')} m, LINEAR sampler, lit and classic sheets show the texture, sameness ${S.pairIoU(a, b).iou.toFixed(2)} vs ${S.pairIoU(a, f).iou.toFixed(2)}`);
}

// ---------------------------------------------------------------------------------------------
export async function runBench02({ tmp, sheetFile = null, log = () => {} } = {}) {
  const base = tmp || fs.mkdtempSync(path.join(os.tmpdir(), 'aa-bench02-'));
  const prevHome = process.env.AGENT_ART_HOME;
  process.env.AGENT_ART_HOME = path.join(base, 'home-env');
  try {
    await checkBriefsAndKinds(base, log);
    const s = await checkSheets(base, log);
    const j = checkJudging(base, sheetFile || s.crateSheet, log);
    checkReport({ ...j, log });
    await checkSameness(base, log);
    await checkSmooth(base, log);
  } finally {
    for (const e of engines.splice(0)) { try { e.flush(); } catch { /* the workspace may be gone already */ } }
    if (prevHome === undefined) delete process.env.AGENT_ART_HOME; else process.env.AGENT_ART_HOME = prevHome;
    if (!tmp) fs.rmSync(base, { recursive: true, force: true });
  }
}

void stableStringify;
if (isMain(import.meta.url)) {
  const t0 = Date.now();
  try {
    await runBench02({ log: console.log });
    console.log(`bench 0.2 selftest passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e) {
    console.error(`bench 0.2 selftest FAILED: ${e.stack || e.message}`);
    process.exit(1);
  }
}
