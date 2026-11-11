#!/usr/bin/env node
// Re-render the contact sheets of already scored runs (for example the baseline 0.1 runs) with another layout,
// without touching the source run directories. Nothing is re-scored and no subject or judge runs: each run's
// result.json is copied with its `sheet` entry replaced, the delivered .glb is copied beside it (the sameness
// numbers read it), and a new judging packet can be made from the output with judge.mjs.
//
//   node scripts/bench3d/resheet.mjs --from <results dir> --out <new dir> [--layout lit|classic] [--brief a,b] [--jobs 3]
//
// Writes <out>/sheets/<run_id>.png (all sheets in one folder to look through) and
//        <out>/runs/<run_id>/{result.json, sheet.png, <the delivered .glb at its original relative path>}.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain, loadBrief, fwd, isInside, stableStringify } from './common.mjs';
import { collectResults, partition } from './report.mjs';
import { readModel } from './glbread.mjs';
import { geometryContext } from './checks.mjs';
import { detailCamera, sheetFlags, rendererOf } from './sheet.mjs';
import { snapshotHome } from './metrics.mjs';
import { runJob, DEFAULT_TIMEOUT_S } from './jobs.mjs';

/** Re-sheet one scored run. -> {run_id, ok, sheet, notes} */
export async function resheetRun(item, { out, layout, renderer, timeoutS = DEFAULT_TIMEOUT_S } = {}) {
  const r = item.result, dir = item.dir;
  const brief = loadBrief(r.brief);
  const names = (r.sheet?.models || []).map((m) => m.name).filter(Boolean);
  if (!names.length) names.push(r.primary);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bench3d-resheet-'));
  try {
    const home = path.join(dir, 'home');
    const snap = fs.existsSync(home) ? snapshotHome(home, path.join(scratch, 'home')) : null;
    const models = [];
    for (const n of names) {
      const a = r.assets?.[n] || {};
      const rec = r.deliverables?.exports?.[n];
      const file = rec?.file ? path.resolve(dir, rec.file) : null;
      const glb = file && isInside(file, dir) && fs.existsSync(file) ? file : null;
      const ppu = a.px_per_unit || 32;
      let detail = null;
      if (n === r.primary && glb) { try { detail = detailCamera(geometryContext(readModel(fs.readFileSync(glb)), brief), brief.detail_focus, ppu); } catch { detail = null; } }
      models.push({ name: n, builds: a.builds !== false, error: a.error, triangles: a.triangles, glb, ppu, flags: sheetFlags(brief), detail, atlas: a.unwrap?.state === 'atlas' ? { canvas: a.unwrap.canvas, size: (a.unwrap.size || []).join('x') } : null });
    }
    const sheet = await runJob('sheet', { snap: snap || path.join(scratch, 'empty'), models, outFile: path.join(scratch, 'sheet.png'), renderer: renderer || rendererOf({ layout }) }, { timeoutS });
    if (!sheet.file) return { run_id: r.run_id, ok: false, sheet, notes: sheet.notes };
    const runOut = path.join(out, 'runs', r.run_id);
    fs.mkdirSync(runOut, { recursive: true });
    fs.copyFileSync(sheet.file, path.join(runOut, 'sheet.png'));
    fs.mkdirSync(path.join(out, 'sheets'), { recursive: true });
    fs.copyFileSync(sheet.file, path.join(out, 'sheets', `${r.run_id}.png`));
    const rec = r.deliverables?.exports?.[r.primary];
    if (rec?.file && isInside(path.resolve(dir, rec.file), dir) && fs.existsSync(path.resolve(dir, rec.file))) {
      fs.mkdirSync(path.dirname(path.join(runOut, rec.file)), { recursive: true });
      fs.copyFileSync(path.resolve(dir, rec.file), path.join(runOut, rec.file));
    }
    const result = { ...r, sheet: { file: 'sheet.png', width: sheet.width, height: sheet.height, bytes: sheet.bytes, renderer: sheet.renderer, models: sheet.models, notes: sheet.notes }, resheet: { from: fwd(dir), previous_renderer: r.sheet?.renderer ?? null, renderer: sheet.renderer } };
    fs.writeFileSync(path.join(runOut, 'result.json'), stableStringify(result));
    return { run_id: r.run_id, ok: true, sheet, notes: sheet.notes };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** Re-sheet every scored run under `from`. -> [{run_id, ok, ...}] */
export async function resheetAll({ from, out, layout, renderer, briefs, jobs = 3, log = () => {} }) {
  let items = partition(collectResults(from)).scored;
  if (briefs) items = items.filter((it) => briefs.includes(it.result.brief));
  items.sort((a, b) => (a.result.run_id < b.result.run_id ? -1 : 1));
  if (path.resolve(out).startsWith(path.resolve(from) + path.sep) || path.resolve(out) === path.resolve(from)) throw new Error('--out must be outside --from (the source runs are never modified)');
  const results = [];
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      const it = items[i];
      try { const res = await resheetRun(it, { out, layout, renderer }); results[i] = res; log(`${res.ok ? 'ok  ' : 'FAIL'} ${it.result.run_id}${res.ok ? '' : ` (${(res.notes || []).join('; ')})`}`); } catch (e) { results[i] = { run_id: it.result.run_id, ok: false, notes: [String(e.message).split('\n')[0]] }; log(`FAIL ${it.result.run_id}: ${results[i].notes[0]}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, worker));
  return results;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  try {
    if (!args.from || !args.out) throw new Error('usage: resheet.mjs --from <results dir> --out <new dir> [--layout lit|classic] [--renderer <id>] [--brief a,b] [--jobs N]');
    const res = await resheetAll({ from: path.resolve(args.from), out: path.resolve(args.out), layout: typeof args.layout === 'string' ? args.layout : undefined, renderer: typeof args.renderer === 'string' ? args.renderer : undefined, briefs: typeof args.brief === 'string' ? args.brief.split(',') : undefined, jobs: Number(args.jobs || 3), log: console.log });
    const bad = res.filter((x) => !x.ok);
    console.log(`${res.length - bad.length} of ${res.length} sheet(s) written to ${fwd(path.resolve(args.out))}`);
    console.log(`next: node scripts/bench3d/judge.mjs prepare --dir "${fwd(path.join(path.resolve(args.out), 'runs'))}" --out <packet dir>`);
    if (bad.length) process.exit(1);
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
