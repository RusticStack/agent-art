#!/usr/bin/env node
// Aggregate result.json files into a markdown table, optionally publish a compact record into the repo:
//   node scripts/bench3d/report.mjs [--dir <results dir>] [--baseline <subject label>] [--subject a,b] [--brief a,b]
//        [--publish --label <name> [--date YYYY-MM-DD]] [--max-width 1000]
// --dir is searched for result.json (up to three levels deep, so it can be the folder of run directories)
// and for published results/*.json. Default: the bench base folder (AGENT_ART_BENCH_DIR or
// C:/dev-overflow/claude-tmp/bench3d). With several runs of one brief and subject the newest counts.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, isMain, benchBase, readJSON, stableStringify, PUBLISH_DIR, REPO, fwd, r2 } from './common.mjs';
import { encodePNG, decodePNG } from '../../src/png.js';

/** result.json files under dir (a run dir itself counts). -> [{file, dir, result}] */
export function collectResults(dir, depth = 3) {
  const out = [];
  const walk = (d, left) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name === 'result.json') { try { const r = readJSON(p); if (r && r.brief && r.subject) out.push({ file: p, dir: d, result: r }); } catch { /* not a result */ } }
      else if (e.isDirectory() && left > 0 && !['home', 'score', 'views', 'node_modules'].includes(e.name)) walk(p, left - 1);
    }
  };
  walk(dir, depth);
  return out;
}

/** Newest run per brief and subject. */
export function latest(items) {
  const by = new Map();
  for (const it of items) {
    const k = `${it.result.brief}\u0000${it.result.subject}`;
    const cur = by.get(k);
    if (!cur || String(it.result.scored_at) > String(cur.result.scored_at) || (it.result.scored_at === cur.result.scored_at && it.result.run_id > cur.result.run_id)) by.set(k, it);
  }
  return [...by.values()].sort((a, b) => (a.result.brief < b.result.brief ? -1 : a.result.brief > b.result.brief ? 1 : a.result.subject < b.result.subject ? -1 : 1));
}

const fmtTok = (n) => (typeof n === 'number' ? (n >= 10000 ? `${Math.round(n / 1000)}k` : String(n)) : '-');
const delta = (v, base) => (typeof v === 'number' && typeof base === 'number' ? ` (${v - base >= 0 ? '+' : ''}${r2(v - base)})` : '');

/** Markdown table: one row per brief x subject, deltas against the baseline subject of the same brief. */
export function renderTable(items, { baseline } = {}) {
  const rows = latest(items);
  const base = new Map(rows.filter((x) => baseline && x.result.subject === baseline).map((x) => [x.result.brief, x.result]));
  const L = [];
  L.push(`| brief | subject | score | gate | req | critique | calls | errors | tokens (est) | triangles | tool |`);
  L.push(`| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |`);
  for (const { result: r } of rows) {
    const b = base.get(r.brief);
    const isBase = b && b.run_id === r.run_id;
    const primary = r.assets && Object.values(r.assets).find((a) => a.builds);
    const tool = `${r.tool?.version ?? '?'}@${r.tool?.commit?.slice(0, 7) ?? '?'}`;
    L.push(`| ${r.brief} | ${r.subject}${isBase ? ' (baseline)' : ''} | ${r.score}${isBase ? '' : delta(r.score, b?.score)} | ${r.composite.gate.pass ? 'pass' : 'FAIL'} | ${r.composite.requirements.passed}/${r.composite.requirements.applicable} | ${r.critique?.score ?? 'n/a'}${isBase ? '' : delta(r.critique?.score, b?.critique?.score)} | ${r.process.calls}${isBase ? '' : delta(r.process.calls, b?.process.calls)} | ${r.process.errors.count} | ${fmtTok(r.process.tokens_est.total)} | ${primary?.triangles ?? '-'} | ${tool} |`);
  }
  if (!rows.length) L.push('| (no results) | | | | | | | | | | |');
  const subjects = [...new Set(rows.map((x) => x.result.subject))];
  if (subjects.length) {
    L.push('', '| subject | runs | mean score | gate passes | mean calls | errors | tokens (est) |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const s of subjects) {
      const rs = rows.filter((x) => x.result.subject === s).map((x) => x.result);
      const mean = (f) => r2(rs.reduce((a, r) => a + f(r), 0) / rs.length);
      L.push(`| ${s} | ${rs.length} | ${mean((r) => r.score)} | ${rs.filter((r) => r.composite.gate.pass).length}/${rs.length} | ${mean((r) => r.process.calls)} | ${rs.reduce((a, r) => a + r.process.errors.count, 0)} | ${fmtTok(rs.reduce((a, r) => a + r.process.tokens_est.total, 0))} |`);
    }
  }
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

/** A compact, comparable record of one result (no per-call arrays, no paths). */
export function compactResult(r, sheetName) {
  return {
    run_id: r.run_id, brief: r.brief, subject: r.subject, finished: r.finished, tool: r.tool, brief_hash: r.brief_hash, prompt_hash: r.prompt_hash,
    score: r.score, composite: r.composite,
    critique: r.critique ? { available: r.critique.available, score: r.critique.score ?? null, reason: r.critique.reason, checks: r.critique.checks, issues: (r.critique.issues || []).slice(0, 6) } : null,
    requirements: r.requirements.map((q) => ({ id: q.id, ok: q.ok, measured: q.measured })),
    deliverables: r.deliverables.checks.map((c) => ({ id: c.id, ok: c.ok })),
    process: {
      calls: r.process.calls, by_tool: r.process.by_tool, errors: { count: r.process.errors.count, first: r.process.errors.first.slice(0, 3) },
      tokens_est: { in: r.process.tokens_est.in, out: r.process.tokens_est.out, total: r.process.tokens_est.total }, wall_s: r.process.wall.first_call_to_end_s,
      previews: r.process.previews, help: { calls: r.process.help.calls, topics: r.process.help.topics, skills: r.process.help.skills }, repeats: r.process.repeats, retries: r.process.retries,
    },
    subject_usage: r.subject_usage || undefined,
    assets: Object.fromEntries(Object.entries(r.assets).map(([n, a]) => [n, a.builds ? { triangles: a.triangles, parts: a.parts, materials: a.materials, draw_calls: a.draw_calls, longest_m: a.longest_m, unwrap: a.unwrap?.state, uv_check: a.uv_check?.score, rig_nodes: a.rig.nodes.length, sockets: a.rig.sockets, clips: a.rig.clips.length } : { builds: false, error: a.error }])),
    sheet: sheetName || null,
  };
}

/** Write results/<date>-<label>.json and downscaled sheets into outDir. -> {file, sheets} */
export function publish(items, { label, date, outDir = PUBLISH_DIR, maxWidth = 1000 } = {}) {
  if (!label) throw new Error('--publish needs --label <name> (for example baseline-sonnet-5.5)');
  const safe = String(label).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  const day = date || new Date().toISOString().slice(0, 10);
  const rows = latest(items);
  if (!rows.length) throw new Error('nothing to publish: no result.json found');
  fs.mkdirSync(path.join(outDir, 'results'), { recursive: true });
  const sheets = [];
  const runs = rows.map(({ result: r, dir }) => {
    let sheetName = null;
    const sheetFile = path.join(dir, r.sheet?.file || 'sheet.png');
    if (r.sheet?.file && fs.existsSync(sheetFile)) {
      sheetName = `sheets/${day}-${safe}-${r.brief}-${String(r.subject).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}.png`;
      const img = downscale(decodePNG(fs.readFileSync(sheetFile)), maxWidth);
      fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
      fs.writeFileSync(path.join(outDir, sheetName), encodePNG(img.width, img.height, img.data));
      sheets.push(sheetName);
    }
    return compactResult(r, sheetName);
  });
  const file = path.join(outDir, 'results', `${day}-${safe}.json`);
  fs.writeFileSync(file, stableStringify({ schema: 1, label, date: day, formula_version: rows[0].result.composite.formula_version, runs }));
  return { file, sheets };
}

/** Load published records as pseudo results so they can serve as a baseline: --dir docs/plans/bench3d/results works too. */
function collectPublished(dir) {
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = readJSON(path.join(dir, f));
        if (j.schema === 1 && Array.isArray(j.runs)) for (const r of j.runs) out.push({ file: path.join(dir, f), dir, result: { ...r, scored_at: j.date, process: { ...r.process, tokens_est: { ...r.process.tokens_est } } } });
      } catch { /* skip */ }
    }
  } catch { /* no dir */ }
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2), { bools: ['publish'] });
  try {
    const dir = path.resolve(args.dir || benchBase());
    let items = [...collectResults(dir), ...collectPublished(dir)];
    const only = (v) => (typeof v === 'string' ? v.split(',') : null);
    const subjects = only(args.subject), briefs = only(args.brief);
    if (subjects) items = items.filter((x) => subjects.includes(x.result.subject));
    if (briefs) items = items.filter((x) => briefs.includes(x.result.brief));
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
