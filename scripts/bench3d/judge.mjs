#!/usr/bin/env node
// Blind visual judging of benchmark results.
//   node scripts/bench3d/judge.mjs prepare --dir <results dir> [--out <packet dir>] [--seed N] [--brief a,b] [--max-pairs N]
//   node scripts/bench3d/judge.mjs ingest  --packet <packet dir> [--judge <id>] [--key <key file>] [--judgement <file>] [--partial]
//
// The mechanical score (score.mjs, "completion") measures whether the delivered file has what was asked for;
// it says little about whether the asset is any good. This measures that, from the contact sheets, with a
// judge (a person or a model) who does not know who made what:
//   prepare  builds a packet of anonymous items: one absolute item per run (the sheet of the primary model,
//            labels blanked) and pairwise items (two sheets of the same brief from different subject/tool
//            groups, A and B in random order). Item ids are random (seeded); the packet contains no subject
//            label, run id, tool version or file name that identifies a run. The key that maps ids back to
//            runs is written NEXT TO the packet folder (<packet>.key.json), never inside it.
//   ingest   reads the filled-in judgement.json, checks it, unblinds it with the key and writes visual.json
//            into every judged run directory, where report.mjs picks it up (visual column, pairwise sign test).
// Absolute (bench 0.2, decision D14): six marks, silhouette, proportion, originality, detail, colour and
// cohesion, each an integer 1-10, plus an overall, against "a shipped stylised low-poly sci-fi game". An old
// single-mark answer {"score": n} is still accepted. Pairwise: "A", "B" or "tie". Several judges can answer the
// same packet: ingest takes a judge id and keeps every judge's marks side by side (visual.mjs); the report shows
// the mean across judges, how far apart they are and how many there are. Re-running prepare with the same --dir
// and --seed gives the same ids and the same A/B order.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain, benchBase, loadBrief, stableStringify, fwd } from './common.mjs';
import { collectResults, partition, toolKey } from './report.mjs';
import { SHEET, blockHeight } from './sheet.mjs';
import { CRITERIA, LEGACY_JUDGE, judgesOf, overallOf, pairwiseOf } from './visual.mjs';
import { encodePNG, decodePNG } from '../../src/png.js';

const BG = [32, 35, 42, 255];

/** The view order of a sheet as told to the judge when the packet has no cell list (a sheet of baseline 0.1). */
const VIEWS = 'isometric, front, side, back, top, then a close-up of one part';

/** One plain phrase per cell label of the sheet (sheet.models[0].cells), so the judge knows what each picture is. */
export function describeCell(label) {
  const l = String(label).toLowerCase();
  if (l === 'iso' || l === 'game (detail stand-in)') return 'isometric view';
  if (['front', 'side', 'back', 'top'].includes(l)) return `${l} view`;
  if (l.startsWith('inside')) return 'eye-level view from inside, 1.7 m above the floor, looking along the space';
  if (l === 'aerial') return 'aerial view of the whole place';
  if (l.startsWith('eye level')) return 'eye-level view standing on the floor, 1.7 m eye height';
  if (l.startsWith('detail')) return 'close-up of one part';
  if (l.startsWith('uv atlas')) return 'the flat texture atlas (a working image, not part of how the asset looks: ignore its layout)';
  return String(label);
}
const viewsText = (cells) => (Array.isArray(cells) && cells.length ? cells.map(describeCell).join(', ') : VIEWS);

/** The six marks of decision D14, as told to the judge. Keys are the keys of the answer. */
export const RUBRIC = `Give six marks, each an integer from 1 to 10, and an overall mark:
- silhouette: the outline alone says what it is and is not a stock shape; it reads from far away.
- proportion: parts are sized believably against each other and against the world (a grey figure beside the asset, when there is one, is 1.8 m tall and is not part of the asset).
- originality: a considered design for this task, not a generic template or the first shape that comes to mind; you would pick it out among others of its kind.
- detail: a hierarchy of detail, big forms first, then medium shapes, then small touches, with detail where it matters; noise everywhere, or none at all, scores low.
- colour: a purposeful palette with value contrast and readable materials; accent colours used with intent.
- cohesion: every part belongs to one design and one style, detail density is consistent, nothing floats or looks borrowed from another asset.
- overall: how good this is as a finished asset in a shipped stylised low-poly sci-fi game.

Scale for every mark: 1-2 unusable, 3-4 poor, 5-6 acceptable, 7-8 good, 9-10 excellent for that kind of game.`;

const GUIDE = `The reference is a shipped stylised low-poly sci-fi game, not a photorealistic one: clean flat shapes, a limited palette and a few well-placed details are good; photographic fidelity is not expected. Do not reward size, or a large number of tiny pieces, or a high triangle count, for their own sake. Do not try to guess who made it.`;

/** Exact text given to the judge for one asset. `task` is the brief's own prompt (what the maker was asked); `cells` the sheet's cell labels. */
export const absolutePrompt = ({ title, task, cells }) => `You are judging one 3D asset for a game, from an image of it. You do not know who or what made it; judge only what you see.

The asset was made for this task:

# ${title}

${task}

The image shows the asset in separate pictures (left to right, top to bottom: ${viewsText(cells)}). The pictures have no labels. They are lit evenly on a plain grey backdrop.

${GUIDE}

${RUBRIC}

Answer with one JSON object and nothing else: {"silhouette": <1-10>, "proportion": <1-10>, "originality": <1-10>, "detail": <1-10>, "colour": <1-10>, "cohesion": <1-10>, "overall": <1-10>, "notes": "<one or two sentences: what decided your marks>"}
`;

/** Exact text given to the judge for one pair of assets (unchanged in what it asks: which one is better). */
export const pairwisePrompt = ({ title, task, cells }) => `You are comparing two 3D assets for a game, A and B, from images of them. You do not know who or what made either; judge only what you see.

Both were made for this task:

# ${title}

${task}

Each image shows one asset in separate pictures from the same fixed views (left to right, top to bottom: ${viewsText(cells)}). The pictures have no labels; a view that only one of the two images has (such as a texture atlas) is not part of the comparison. A grey figure beside an asset, when there is one, is 1.8 m tall and is not part of the asset. Image A is a.png and image B is b.png.

${GUIDE}

Which one is the better finished game asset for this task? Consider silhouette, proportion, originality, the hierarchy of detail, colour and cohesion. Whether an asset is shown as A or B carries no meaning. If you cannot tell them apart in quality, answer "tie".

Answer with one JSON object and nothing else: {"winner": "A" | "B" | "tie", "notes": "<one or two sentences: what decided it>"}
`;

// ---------------------------------------------------------------------------------------------
// seeded randomness

/** mulberry32: a small deterministic PRNG. -> () => float in [0, 1) */
export function prng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shuffle = (list, rnd) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const newId = (rnd, used, prefix) => { for (;;) { const id = `${prefix}${Math.floor(rnd() * 36 ** 6).toString(36).padStart(6, '0')}`; if (!used.has(id)) { used.add(id); return id; } } };

// ---------------------------------------------------------------------------------------------
// the blind image

/** The sheet of the primary model (the first block) with the header and every cell label painted over: no text left in the image. */
export function blindImage(sheetPng, cells) {
  const img = decodePNG(sheetPng);
  const n = Math.max(1, cells);
  const h = Math.min(img.height, blockHeight(n));
  const data = new Uint8ClampedArray(img.width * h * 4);
  data.set(img.data.subarray(0, img.width * h * 4));
  const fill = (x0, y0, w, hh) => {
    for (let y = y0; y < Math.min(h, y0 + hh); y++) for (let x = x0; x < Math.min(img.width, x0 + w); x++) data.set(BG, (y * img.width + x) * 4);
  };
  fill(0, 0, img.width, SHEET.head);
  const cols = Math.min(SHEET.columns, n);
  for (let i = 0; i < n; i++) {
    const cx = SHEET.gap + (i % cols) * (SHEET.size + SHEET.gap), cy = SHEET.head + Math.floor(i / cols) * (SHEET.size + SHEET.lab + SHEET.gap);
    fill(cx, cy, SHEET.size, SHEET.lab);
  }
  return { png: encodePNG(img.width, h, data), width: img.width, height: h };
}

// ---------------------------------------------------------------------------------------------
// prepare

const groupOf = (r) => `${r.subject}@${toolKey(r.tool)}`;

/** Runs that can be judged: scored, with a sheet on disk. -> [{result, dir, sheet}] */
export function judgeable(items, { briefs } = {}) {
  const { scored } = partition(items);
  return scored
    .filter((it) => it.result.sheet?.file && fs.existsSync(path.join(it.dir, it.result.sheet.file)) && (!briefs || briefs.includes(it.result.brief)))
    .map((it) => ({ result: it.result, dir: it.dir, sheet: path.join(it.dir, it.result.sheet.file) }))
    .sort((a, b) => (a.result.run_id < b.result.run_id ? -1 : 1));
}

export function prepare({ dir, out, seed = 1, briefs, maxPairs = 10 }) {
  const runs = judgeable([...collectResults(dir)], { briefs });
  if (!runs.length) throw new Error(`nothing to judge under ${dir}: no scored run with a sheet.png (score runs without --no-sheet)`);
  const packet = path.resolve(out || path.join(dir, `judge-${seed}`));
  const keyFile = `${packet}.key.json`;
  if (fs.existsSync(packet) && fs.readdirSync(packet).length) throw new Error(`${fwd(packet)} already exists and is not empty (pick another --out)`);
  const rnd = prng(seed);
  const used = new Set();
  fs.mkdirSync(path.join(packet, 'absolute'), { recursive: true });
  fs.mkdirSync(path.join(packet, 'pairwise'), { recursive: true });
  const briefCache = new Map();
  const briefOf = (id, cells) => { if (!briefCache.has(id)) { const b = loadBrief(id); briefCache.set(id, { title: b.title, task: b.prompt }); } return { ...briefCache.get(id), cells }; };
const cellsOf = (run) => run.result.sheet.models?.[0]?.cells || null;
  const key = { schema: 1, seed, created: new Date().toISOString(), packet: fwd(packet), absolute: {}, pairwise: {} };
  const blind = new Map();
  const blindOf = (run) => {
    if (!blind.has(run.result.run_id)) blind.set(run.result.run_id, blindImage(fs.readFileSync(run.sheet), run.result.sheet.models?.[0]?.cells?.length || 6));
    return blind.get(run.result.run_id);
  };
  const info = (r, dirOf) => ({ run_id: r.result.run_id, run_dir: fwd(dirOf), brief: r.result.brief, subject: r.result.subject, tool: toolKey(r.result.tool), group: groupOf(r.result) });

  // absolute items, in a random order
  const template = { absolute: {}, pairwise: {} };
  for (const run of shuffle(runs, rnd)) {
    const id = newId(rnd, used, 'a');
    const d = path.join(packet, 'absolute', id);
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'image.png'), blindOf(run).png);
    fs.writeFileSync(path.join(d, 'prompt.md'), absolutePrompt(briefOf(run.result.brief, cellsOf(run))));
    key.absolute[id] = info(run, run.dir);
    template.absolute[id] = { ...Object.fromEntries(CRITERIA.map((c) => [c, null])), overall: null, notes: '' };
  }
  // pairwise items: runs of one brief from different subject/tool groups
  const byBrief = new Map();
  for (const r of runs) { if (!byBrief.has(r.result.brief)) byBrief.set(r.result.brief, []); byBrief.get(r.result.brief).push(r); }
  for (const [brief, list] of [...byBrief].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const pairs = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (groupOf(list[i].result) !== groupOf(list[j].result)) pairs.push([list[i], list[j]]);
    for (const [x, y] of shuffle(pairs, rnd).slice(0, maxPairs)) {
      const [a, b] = rnd() < 0.5 ? [x, y] : [y, x];
      const id = newId(rnd, used, 'p');
      const d = path.join(packet, 'pairwise', id);
      fs.mkdirSync(d);
      fs.writeFileSync(path.join(d, 'a.png'), blindOf(a).png);
      fs.writeFileSync(path.join(d, 'b.png'), blindOf(b).png);
      fs.writeFileSync(path.join(d, 'prompt.md'), pairwisePrompt(briefOf(brief, cellsOf(a))));
      key.pairwise[id] = { brief, a: info(a, a.dir), b: info(b, b.dir) };
      template.pairwise[id] = { winner: null, notes: '' };
    }
  }
  fs.writeFileSync(path.join(packet, 'judgement.json'), JSON.stringify(template, null, 2) + '\n');
  fs.writeFileSync(path.join(packet, 'README.md'), `# Blind judging packet

Each folder holds one item: an image (or two for a pair) and the prompt to answer. Nothing here says who or what made an asset.

- absolute/<id>/: image.png + prompt.md. Answer: {"silhouette": 1-10, "proportion": 1-10, "originality": 1-10, "detail": 1-10, "colour": 1-10, "cohesion": 1-10, "overall": 1-10, "notes": "..."}
- pairwise/<id>/: a.png, b.png + prompt.md. Answer: {"winner": "A" | "B" | "tie", "notes": "..."}

Write every answer into judgement.json (same ids), then run:

    node scripts/bench3d/judge.mjs ingest --packet "${fwd(packet)}" --judge <your judge id>

Several judges can fill in the same packet separately (one copy of judgement.json each, ingested with different judge ids); their marks are kept side by side and never overwrite each other.

The key that maps ids to runs is kept by whoever prepared the packet, outside this folder; it is not needed to judge.
`);
  fs.writeFileSync(keyFile, stableStringify(key));
  return { packet, keyFile, absolute: Object.keys(key.absolute).length, pairwise: Object.keys(key.pairwise).length };
}

// ---------------------------------------------------------------------------------------------
// ingest

/**
 * Validate a judgement against the key. The answer of an absolute item is the six marks and an overall
 * (integers 1-10); an old single-mark answer {score, notes} (baseline 0.1) is still accepted and counts as
 * an overall without marks.
 * -> {absolute:{id:{marks|null, overall, notes}}, pairwise:{id:{winner:'A'|'B'|'tie',notes}}, problems:[], missing:[]}
 */
export function checkJudgement(judgement, key) {
  const problems = [], missing = [];
  const out = { absolute: {}, pairwise: {} };
  const J = judgement && typeof judgement === 'object' ? judgement : {};
  for (const id of Object.keys(J.absolute || {})) if (!key.absolute[id]) problems.push(`absolute: unknown item ${id}`);
  for (const id of Object.keys(J.pairwise || {})) if (!key.pairwise[id]) problems.push(`pairwise: unknown item ${id}`);
  const isMark = (x) => Number.isInteger(x) && x >= 1 && x <= 10;
  const blank = (x) => x === null || x === undefined;
  for (const id of Object.keys(key.absolute)) {
    const a = J.absolute?.[id];
    if (!a) { missing.push(`absolute ${id}`); continue; }
    const given = CRITERIA.filter((c) => !blank(a[c]));
    const overall = blank(a.overall) ? a.score : a.overall; // `score`: the old single mark
    if (!given.length && blank(overall)) { missing.push(`absolute ${id}`); continue; }
    if (given.length && given.length < CRITERIA.length) { problems.push(`absolute ${id}: give all six marks (${CRITERIA.join(', ')}); missing ${CRITERIA.filter((c) => blank(a[c])).join(', ')}`); continue; }
    const bad = [...CRITERIA.filter((c) => given.includes(c) && !isMark(a[c])).map((c) => `${c} ${JSON.stringify(a[c])}`), ...(blank(overall) || isMark(overall) ? [] : [`overall ${JSON.stringify(overall)}`])];
    if (bad.length) { problems.push(`absolute ${id}: marks must be integers from 1 to 10 (got ${bad.join(', ')})`); continue; }
    if (blank(overall)) { problems.push(`absolute ${id}: the overall mark is missing`); continue; }
    out.absolute[id] = { marks: given.length ? Object.fromEntries(CRITERIA.map((c) => [c, a[c]])) : null, overall, notes: String(a.notes ?? '').slice(0, 400) };
  }
  for (const id of Object.keys(key.pairwise)) {
    const p = J.pairwise?.[id];
    if (!p || p.winner === null || p.winner === undefined) { missing.push(`pairwise ${id}`); continue; }
    const w = String(p.winner).trim().toLowerCase();
    if (!['a', 'b', 'tie'].includes(w)) { problems.push(`pairwise ${id}: winner must be "A", "B" or "tie" (got ${JSON.stringify(p.winner)})`); continue; }
    out.pairwise[id] = { winner: w === 'tie' ? 'tie' : w.toUpperCase(), notes: String(p.notes ?? '').slice(0, 400) };
  }
  return { ...out, problems, missing };
}

const JUDGE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
export const DEFAULT_JUDGE = 'judge1';

/**
 * Write visual.json into each judged run directory. The judge's answers go under `judges.<judge>`; another
 * judge's marks in the same file are never touched, and an old schema 1 file is kept as the judge "legacy".
 * Ingesting the same judge again replaces that judge's answers for the items of this packet only.
 * -> {judge, runs: n written, absolute, pairwise, missing}
 */
export function ingest({ packet, keyFile, judgementFile, judge = DEFAULT_JUDGE, partial = false }) {
  if (!JUDGE_ID.test(String(judge))) throw new Error(`the judge id must be 1-40 letters, digits, dots, dashes or underscores (got ${JSON.stringify(judge)})`);
  if (judge === LEGACY_JUDGE) throw new Error(`the judge id "${LEGACY_JUDGE}" is the baseline 0.1 judgement; use another id`);
  packet = path.resolve(packet);
  const key = JSON.parse(fs.readFileSync(path.resolve(keyFile || `${packet}.key.json`), 'utf8'));
  const judgement = JSON.parse(fs.readFileSync(path.resolve(judgementFile || path.join(packet, 'judgement.json')), 'utf8'));
  const c = checkJudgement(judgement, key);
  if (c.problems.length) throw new Error(`the judgement is not valid:\n- ${c.problems.slice(0, 10).join('\n- ')}`);
  if (c.missing.length && !partial) throw new Error(`${c.missing.length} item(s) have no answer yet (${c.missing.slice(0, 6).join(', ')}${c.missing.length > 6 ? ' ...' : ''}); answer them or pass --partial`);
  const perRun = new Map();
  const slot = (info) => { if (!perRun.has(info.run_dir)) perRun.set(info.run_dir, { run_id: info.run_id, brief: info.brief, group: info.group, absolute: null, pairwise: [] }); return perRun.get(info.run_dir); };
  for (const [id, a] of Object.entries(c.absolute)) slot(key.absolute[id]).absolute = { marks: a.marks, overall: a.overall, notes: a.notes };
  for (const [id, p] of Object.entries(c.pairwise)) {
    const k = key.pairwise[id];
    const aWin = p.winner === 'A', bWin = p.winner === 'B';
    slot(k.a).pairwise.push({ id, vs_run: k.b.run_id, vs_group: k.b.group, result: aWin ? 'win' : bWin ? 'loss' : 'tie' });
    slot(k.b).pairwise.push({ id, vs_run: k.a.run_id, vs_group: k.a.group, result: bWin ? 'win' : aWin ? 'loss' : 'tie' });
  }
  for (const [dir, v] of perRun) {
    v.pairwise.sort((x, y) => (x.id < y.id ? -1 : 1));
    const file = path.join(dir, 'visual.json');
    let prev = {};
    try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { prev = {}; }
    const judges = judgesOf(prev); // schema 1 becomes the judge "legacy"
    const mine = judges[judge] || { absolute: null, pairwise: [] };
    // this judge's earlier answers stay unless this packet answers the same item again
    const pw = new Map((mine.pairwise || []).map((e) => [e.id, e]));
    for (const e of v.pairwise) pw.set(e.id, e);
    judges[judge] = { seed: key.seed, absolute: v.absolute || mine.absolute || null, pairwise: [...pw.values()].sort((x, y) => (x.id < y.id ? -1 : 1)) };
    const clean = Object.fromEntries(Object.entries(judges).sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([id, j]) => [id, { ...(j.seed !== undefined ? { seed: j.seed } : {}), absolute: j.absolute ? { marks: j.absolute.marks ?? null, overall: j.absolute.overall, ...(j.absolute.notes ? { notes: j.absolute.notes } : {}) } : null, pairwise: j.pairwise }]));
    const rec = { schema: 2, judged_with: 'judge.mjs', run_id: v.run_id, brief: v.brief, group: v.group, judges: clean };
    // summary fields for readers of schema 1: the mean overall across judges and every pairwise decision
    const ov = overallOf(rec);
    if (ov !== null) rec.absolute = { score: Math.round(ov * 100) / 100 };
    rec.pairwise = pairwiseOf(rec).map(({ judge: j, ...e }) => ({ ...e, judge: j }));
    fs.writeFileSync(file, stableStringify(rec));
  }
  return { judge, runs: perRun.size, absolute: Object.keys(c.absolute).length, pairwise: Object.keys(c.pairwise).length, missing: c.missing.length };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['partial'] });
  const cmd = args._[0];
  try {
    if (cmd === 'prepare') {
      const only = (v) => (typeof v === 'string' ? v.split(',') : undefined);
      const r = prepare({ dir: path.resolve(args.dir || benchBase()), out: args.out, seed: args.seed ?? 1, briefs: only(args.brief), maxPairs: Number(args['max-pairs'] || 10) });
      console.log(`packet ${fwd(r.packet)}: ${r.absolute} absolute and ${r.pairwise} pairwise item(s)`);
      console.log(`key file (do not open before judging): ${fwd(r.keyFile)}`);
      console.log(`next: judge every item (see ${fwd(path.join(r.packet, 'README.md'))}), fill judgement.json, then: node scripts/bench3d/judge.mjs ingest --packet "${fwd(r.packet)}" --judge <judge id>`);
    } else if (cmd === 'ingest') {
      if (!args.packet) throw new Error('usage: judge.mjs ingest --packet <packet dir> [--judge <id>] [--key <key file>] [--judgement <file>] [--partial]');
      const r = ingest({ packet: args.packet, keyFile: typeof args.key === 'string' ? args.key : undefined, judgementFile: typeof args.judgement === 'string' ? args.judgement : undefined, judge: typeof args.judge === 'string' ? args.judge : DEFAULT_JUDGE, partial: !!args.partial });
      console.log(`judge ${r.judge}: ingested ${r.absolute} absolute and ${r.pairwise} pairwise answer(s) into ${r.runs} run(s)${r.missing ? `; ${r.missing} item(s) still unanswered` : ''}`);
      console.log(`the report shows them: node scripts/bench3d/report.mjs (visual column, marks per criterion, blind pairwise section)`);
    } else throw new Error('usage: judge.mjs prepare --dir <results dir> [--out <packet dir>] [--seed N] [--brief a,b] [--max-pairs N]  |  judge.mjs ingest --packet <packet dir> [--judge <id>] [--key <key file>] [--judgement <file>] [--partial]');
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
