#!/usr/bin/env node
// Aggregate result.json files into a markdown table, optionally publish a compact record into the repo:
//   node scripts/bench3d/report.mjs [--dir <results dir>] [--baseline <spec>] [--subject a,b] [--brief a,b]
//        [--publish --label <name> [--date YYYY-MM-DD]] [--max-width 1000]
// --dir is searched for result.json (up to three levels deep, so it can be the folder of run directories)
// and for published results/*.json. Default: the bench base folder (AGENT_ART_BENCH_DIR or
// C:/dev-overflow/claude-tmp/bench3d).
//
// A row is one brief x subject x tool version (the checkout the subject used) x basis, where the basis
// is (brief hash, formula version, whether the critique was in the score). Runs are never averaged or
// compared across different bases: a delta against a baseline of another basis is refused and says why.
// Each row shows n, the mean score, min-max and the sample standard deviation; with n < 3 the row says so.
// --baseline takes `<subject>` (any tool version), `tool:<commit prefix>` (the same subject on that tool
// version, else any subject) or `<subject>@<commit prefix>`. Runs that were tampered with or could not be
// verified are listed under the table and excluded.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain, benchBase, readJSON, stableStringify, PUBLISH_DIR, REPO, fwd, r2, r3 } from './common.mjs';
import { encodePNG, decodePNG } from '../../src/png.js';

/** The blind judgement of a run (judge.mjs ingest wrote visual.json next to result.json), or null. */
function readVisual(dir) { try { const v = readJSON(path.join(dir, 'visual.json')); return v && v.schema === 1 ? v : null; } catch { return null; } }

/** result.json files under dir (a run dir itself counts). -> [{file, dir, result}] */
export function collectResults(dir, depth = 3) {
  const out = [];
  const walk = (d, left) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name === 'result.json') { try { const r = readJSON(p); if (r && (r.brief || r.run_id)) out.push({ file: p, dir: d, result: r, visual: readVisual(d) }); } catch { /* not a result */ } }
      else if (e.isDirectory() && left > 0 && !['home', 'score', 'views', 'node_modules', '.control'].includes(e.name)) walk(p, left - 1);
    }
  };
  walk(dir, depth);
  return out;
}

/** Short identity of the tool version a subject used: commit prefix (+dirty), else the package version. */
export const toolKey = (t) => (t?.commit ? `${t.commit.slice(0, 7)}${t.dirty ? '+dirty' : ''}` : t?.version ? `v${t.version}` : 'unknown');
/** What makes two scores comparable: the brief (hash), the formula, whether the critique counted, and the scorer's own checkout (a scorer change changes the numbers). */
export const basisKey = (r) => `${String(r.brief_hash ?? '?').slice(0, 6)}/f${r.formula_version ?? r.composite?.formula_version ?? '?'}${(r.critique_used ?? r.composite?.critique_used) ? '+critique' : ''}/s${toolKey(r.scorer_tool).slice(0, 7)}`;
export const primaryTriangles = (r) => {
  const a = r.assets?.[r.primary] ?? Object.values(r.assets || {})[0];
  return a?.delivered?.triangles ?? a?.triangles ?? null;
};

/** n, mean, min, max and the sample standard deviation (null for n < 2). */
export function stats(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x));
  const n = v.length;
  if (!n) return { n: 0, mean: null, min: null, max: null, sd: null };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
  return { n, mean: r2(mean), min: Math.min(...v), max: Math.max(...v), sd: sd === null ? null : r2(sd) };
}

/** Scored runs only, one per run id; the rest go to `excluded` with the reason. */
export function partition(items) {
  const seen = new Set();
  const scored = [], excluded = [];
  for (const it of items) {
    const r = it.result;
    const id = r.run_id ?? it.file;
    if (seen.has(id)) continue;
    seen.add(id);
    if (r.status && r.status !== 'scored') excluded.push({ run_id: r.run_id, brief: r.brief, subject: r.subject, status: r.status, problems: r.problems || [] });
    else if (typeof r.score === 'number' && r.brief && r.subject) scored.push(it);
  }
  return { scored, excluded };
}

/** Group runs into rows: brief x subject x tool x basis. -> [{key, brief, subject, tool, scorer, basis, runs, score: stats, ...}] */
export function groupRows(items) {
  const map = new Map();
  for (const it of items) {
    const r = it.result;
    const k = [r.brief, r.subject, toolKey(r.tool), basisKey(r)].join('\u0000');
    if (!map.has(k)) map.set(k, { brief: r.brief, subject: r.subject, tool: toolKey(r.tool), scorer: toolKey(r.scorer_tool), basis: basisKey(r), runs: [], visuals: [] });
    map.get(k).runs.push(r);
    map.get(k).visuals.push(it.visual ?? r.visual ?? null);
  }
  const rows = [...map.values()].map((g) => {
    const rs = g.runs;
    const m = (f) => stats(rs.map(f));
    return {
      ...g,
      score: m((r) => r.score),
      gate_passes: rs.filter((r) => r.composite?.gate?.pass).length,
      req: m((r) => (r.composite?.requirements?.total ? (100 * r.composite.requirements.passed) / r.composite.requirements.total : null)),
      critique: m((r) => r.critique?.score ?? null),
      visual: stats(g.visuals.map((v) => v?.absolute?.score ?? v?.score ?? null)),
      calls: m((r) => r.process?.calls),
      errors: m((r) => r.process?.errors?.count),
      tokens: m((r) => r.process?.tokens_est?.total),
      triangles: m((r) => primaryTriangles(r)),
      finished: rs.filter((r) => r.finished).length,
      flagged: rs.filter((r) => (r.flags || []).length).length,
    };
  });
  return rows.sort((a, b) => (a.brief < b.brief ? -1 : a.brief > b.brief ? 1 : a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : a.basis < b.basis ? -1 : 1));
}

/** Does a row match a baseline spec (`subject`, `tool:<prefix>`, `subject@<prefix>`)? */
export function matchesBaseline(row, spec) {
  if (!spec) return false;
  if (spec.startsWith('tool:')) return row.tool.startsWith(spec.slice(5));
  const at = spec.indexOf('@');
  if (at > 0) return row.subject === spec.slice(0, at) && row.tool.startsWith(spec.slice(at + 1));
  return row.subject === spec;
}

/**
 * The row to compare against, or why not. For a `tool:` spec the same subject on that tool is preferred.
 * -> {row} | {refused: reason} | null (no baseline row for this brief)
 */
export function baselineFor(row, rows, spec) {
  if (!spec) return null;
  const cands = rows.filter((x) => x.brief === row.brief && matchesBaseline(x, spec) && x !== row);
  if (!cands.length) return null;
  const same = cands.filter((x) => x.basis === row.basis);
  if (!same.length) return { refused: `no comparison: the baseline was scored on ${cands.map((x) => x.basis).join(', ')}, this row on ${row.basis} (brief hash / formula version / critique differ)` };
  const pick = same.find((x) => x.subject === row.subject) || same[0];
  return { row: pick };
}

/** Exact two-sided sign test: p = min(1, 2 P(X <= min(w, l))) for X ~ Binomial(w + l, 1/2); null when nothing was decided. */
export function signTest(w, l) {
  const n = w + l;
  if (!n) return null;
  const k = Math.min(w, l);
  let tail = 0, c = 1; // c = C(n, i)
  for (let i = 0; i <= k; i++) { tail += c; c = (c * (n - i)) / (i + 1); }
  return r3(Math.min(1, (2 * tail) / 2 ** n));
}

/** Blind pairwise results by brief and group pair: [{brief, a, b, wins_a, wins_b, ties, p}] (each judged pair counted once). */
export function pairwiseSummary(items) {
  const by = new Map();
  for (const it of items) {
    const v = it.visual;
    if (!v?.pairwise?.length) continue;
    for (const e of v.pairwise) {
      if (!(String(v.run_id) < String(e.vs_run))) continue; // every pair is recorded on both runs: count it from one side
      const g = v.group, h = e.vs_group;
      if (!g || !h || g === h) continue;
      const [x, y] = g < h ? [g, h] : [h, g];
      const k = [v.brief, x, y].join('|');
      if (!by.has(k)) by.set(k, { brief: v.brief, a: x, b: y, wins_a: 0, wins_b: 0, ties: 0 });
      const row = by.get(k);
      if (e.result === 'tie') row.ties++;
      else if ((e.result === 'win') === (g === x)) row.wins_a++;
      else row.wins_b++;
    }
  }
  return [...by.values()].map((r) => ({ ...r, p: signTest(r.wins_a, r.wins_b) })).sort((p, q) => (p.brief + p.a + p.b < q.brief + q.a + q.b ? -1 : 1));
}

const fmtTok = (n) => (typeof n === 'number' ? (n >= 10000 ? `${Math.round(n / 1000)}k` : String(Math.round(n))) : '-');
const val = (s) => (s.mean === null ? '-' : String(s.mean));
const range = (s) => (s.n ? `${s.min}-${s.max}` : '-');
const delta = (v, base) => (typeof v === 'number' && typeof base === 'number' ? ` (${v - base >= 0 ? '+' : ''}${r2(v - base)})` : '');

/** Markdown table: one row per brief x subject x tool x basis, deltas against the baseline spec. */
export function renderTable(items, { baseline } = {}) {
  const { scored, excluded } = partition(items);
  const rows = groupRows(scored);
  const L = [];
  L.push('| brief | subject | tool | n | completion mean | min-max | sd | gate | req % | critique | visual (1-10) | calls | errors | tokens (est) | triangles | basis |');
  L.push('| --- | --- | --- | ---: | ---: | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const row of rows) {
    const b = baselineFor(row, rows, baseline);
    const isBase = matchesBaseline(row, baseline);
    const ok = b && b.row;
    const d = (f) => (ok && !isBase ? delta(row[f].mean, b.row[f].mean) : '');
    const tag = isBase ? ' (baseline)' : '';
    L.push(`| ${row.brief} | ${row.subject}${tag} | ${row.tool} | ${row.score.n}${row.score.n < 3 ? ' (n<3)' : ''} | ${val(row.score)}${d('score')} | ${range(row.score)} | ${row.score.sd ?? '-'} | ${row.gate_passes}/${row.score.n} | ${val(row.req)} | ${val(row.critique)}${d('critique')} | ${row.visual.n ? `${val(row.visual)}${row.visual.n < row.score.n ? ` (${row.visual.n} of ${row.score.n} judged)` : ''}${d('visual')}` : '-'} | ${val(row.calls)}${d('calls')} | ${val(row.errors)} | ${fmtTok(row.tokens.mean)} | ${row.triangles.mean === null ? '-' : Math.round(row.triangles.mean)} | ${row.basis} |`);
    if (b && b.refused && !isBase) L.push(`| | | | | ${b.refused} | | | | | | | | | | | |`);
  }
  if (!rows.length) L.push('| (no results) | | | | | | | | | | | | | | | |');
  const pw = pairwiseSummary(scored);
  if (pw.length) {
    L.push('', 'Blind pairwise judging (judge.mjs; the judge did not know who made what; ties are not counted in the test):');
    for (const x of pw) L.push(`- ${x.brief}: ${x.a} ${x.wins_a}-${x.wins_b} ${x.b}${x.ties ? ` (${x.ties} tie${x.ties > 1 ? 's' : ''})` : ''}, two-sided sign test p=${x.p === null ? 'n/a' : x.p}${x.wins_a + x.wins_b < 6 ? ' (fewer than 6 decisions: an anecdote)' : ''}`);
  }
  const notes = [];
  for (const row of rows) {
    if (row.flagged) notes.push(`${row.brief} / ${row.subject} / ${row.tool}: ${row.flagged} of ${row.score.n} run(s) carry flags (process log mismatches, brief changed, timeouts): see result.json`);
    if (row.tool.endsWith('+dirty')) notes.push(`${row.brief} / ${row.subject}: the tool checkout had uncommitted changes (${row.tool}): not reproducible from the commit`);
  }
  if (excluded.length) {
    L.push('', 'Not scored (excluded from the table):');
    for (const e of excluded) L.push(`- ${e.brief ?? '?'} / ${e.subject ?? e.run_id}: ${String(e.status).toUpperCase()}: ${e.problems.join('; ')}`);
  }
  if (notes.length) L.push('', ...notes.map((n) => `Note: ${n}`));
  L.push('', 'completion = the mechanical score (does the delivered file have what was asked for); visual = the mean absolute score of the blind judge (judge.mjs), how good it looks. Rows are keyed by brief x subject x tool version x basis (brief hash / formula / critique / scorer checkout). Scores of different bases or tool versions are not averaged; n < 3 rows are anecdotes.');
  return L.join('\n');
}

/** Area-average downscale of an RGBA image to at most maxW wide. */
export function downscale(img, maxW) {
  if (img.width <= maxW) return img;
  const k = img.width / maxW;
  const W = maxW, H = Math.max(1, Math.round(img.height / k));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) * k)));
    const y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) * k)));
    const acc = [0, 0, 0, 0]; let n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const p = (yy * img.width + xx) * 4; for (let c = 0; c < 4; c++) acc[c] += img.data[p + c]; n++; }
    for (let c = 0; c < 4; c++) out[(y * W + x) * 4 + c] = Math.round(acc[c] / n);
  }
  return { width: W, height: H, data: out };
}

/** A compact, comparable record of one result (no per-call arrays, no paths); enough for tables and baselines. */
export function compactResult(r, sheetName, visual = null) {
  return {
    run_id: r.run_id, brief: r.brief, subject: r.subject, status: 'scored', finished: r.finished, primary: r.primary,
    tool: r.tool, scorer_tool: r.scorer_tool, brief_hash: r.brief_hash, prompt_hash: r.prompt_hash, formula_version: r.formula_version, critique_used: r.critique_used,
    critique_capability: r.critique_capability, flags: (r.flags || []).slice(0, 6),
    score: r.score, completion: r.score, band: r.band, composite: r.composite,
    visual: visual ? { absolute: visual.absolute ? { score: visual.absolute.score } : null, pairwise: (visual.pairwise || []).map((e) => ({ id: e.id, vs_run: e.vs_run, vs_group: e.vs_group, result: e.result })), run_id: visual.run_id, brief: visual.brief, group: visual.group, seed: visual.seed } : r.visual ?? null,
    critique: r.critique ? { available: r.critique.available, score: r.critique.score ?? null, reason: r.critique.reason, verdict: r.critique.verdict, issues: (r.critique.issues || []).slice(0, 6) } : null,
    requirements: r.requirements.map((q) => ({ id: q.id, ok: q.ok, critical: q.critical, measured: q.measured })),
    deliverables: r.deliverables.checks.map((c) => ({ id: c.id, ok: c.ok })),
    process: {
      calls: r.process.calls, by_tool: r.process.by_tool, errors: { count: r.process.errors.count, parse_failures: r.process.errors.parse_failures, first: r.process.errors.first.slice(0, 3) },
      tokens_est: { in: r.process.tokens_est.in, out: r.process.tokens_est.out, total: r.process.tokens_est.total }, wall_s: r.process.wall.first_call_to_end_s,
      previews: r.process.previews, help: { calls: r.process.help.calls, topics: r.process.help.topics, skills: r.process.help.skills }, repeats: r.process.repeats, retries: r.process.retries,
      crosscheck_ok: r.process.crosscheck?.ok,
    },
    subject_usage: r.subject_usage || undefined,
    assets: Object.fromEntries(Object.entries(r.assets).map(([n, a]) => [n, a.builds ? { triangles: a.triangles, parts: a.parts, delivered: a.delivered ? { triangles: a.delivered.triangles, materials: a.delivered.materials, draw_calls: a.delivered.draw_calls, longest_m: a.delivered.longest_m, nodes: a.delivered.nodes, animations: a.delivered.animations } : null, unwrap: a.unwrap?.state, uv_check: a.uv_check?.score } : { builds: false, error: a.error }])),
    sheet: sheetName || null,
  };
}

/** Write results/<date>-<label>.json and downscaled sheets into outDir. -> {file, sheets} */
export function publish(items, { label, date, outDir = PUBLISH_DIR, maxWidth = 1000 } = {}) {
  if (!label) throw new Error('--publish needs --label <name> (for example baseline-sonnet-5.5)');
  const safe = String(label).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  const day = date || new Date().toISOString().slice(0, 10);
  const { scored } = partition(items);
  if (!scored.length) throw new Error('nothing to publish: no scored result.json found');
  fs.mkdirSync(path.join(outDir, 'results'), { recursive: true });
  const sheets = [];
  const runs = scored.map(({ result: r, dir, visual }) => {
    let sheetName = null;
    const sheetFile = path.join(dir, r.sheet?.file || 'sheet.png');
    if (r.sheet?.file && fs.existsSync(sheetFile)) {
      sheetName = `sheets/${day}-${safe}-${r.brief}-${String(r.subject).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}-${r.run_id.slice(-8)}.png`;
      const img = downscale(decodePNG(fs.readFileSync(sheetFile)), maxWidth);
      fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
      fs.writeFileSync(path.join(outDir, sheetName), encodePNG(img.width, img.height, img.data));
      sheets.push(sheetName);
    }
    return compactResult(r, sheetName, visual);
  });
  const file = path.join(outDir, 'results', `${day}-${safe}.json`);
  fs.writeFileSync(file, stableStringify({ schema: 2, label, date: day, runs }));
  return { file, sheets };
}

/** Load published records as pseudo results so they can serve as a baseline: --dir docs/plans/bench3d works too. */
export function collectPublished(dir) {
  const out = [];
  for (const d of [dir, path.join(dir, 'results')]) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = readJSON(path.join(d, f));
        if (j.schema === 2 && Array.isArray(j.runs)) for (const r of j.runs) out.push({ file: path.join(d, f), dir: d, result: r, visual: r.visual || null });
      } catch { /* skip */ }
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['publish'] });
  try {
    const dir = path.resolve(args.dir || benchBase());
    let items = [...collectResults(dir), ...collectPublished(dir)];
    const only = (v) => (typeof v === 'string' ? v.split(',') : null);
    const subjects = only(args.subject), briefs = only(args.brief);
    if (subjects) items = items.filter((x) => !x.result.subject || subjects.includes(x.result.subject));
    if (briefs) items = items.filter((x) => !x.result.brief || briefs.includes(x.result.brief));
    console.log(renderTable(items, { baseline: typeof args.baseline === 'string' ? args.baseline : undefined }));
    if (args.publish) {
      const p = publish(items, { label: args.label, date: args.date, maxWidth: Number(args['max-width'] || 1000) });
      console.log(`\npublished ${fwd(path.relative(REPO, p.file))} and ${p.sheets.length} sheet(s) in docs/plans/bench3d/`);
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
