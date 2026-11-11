// Sameness across runs of one brief: do the delivered assets share one silhouette? (plan decision D11:
// no template may be a finished asset; the benchmark counts sameness against the tool.)
//
// Each delivered .glb is turned into three binary silhouettes (front, side, top) on a fixed grid after
// normalising to its bounding box: the model is turned about the vertical axis so its longer horizontal
// side runs along x, scaled uniformly so its longest side spans the grid (proportions stay part of the
// silhouette) and centred. Two assets are compared by the intersection over union of their silhouettes,
// averaged over the three views; because the facing of a model is arbitrary, the best of the four
// horizontal flips (applied to the whole model) is taken. The sameness of a brief is the mean over
// every pair of runs (across subjects and within a subject). 1 = the same shape, 0 = nothing shared.
//
//   node scripts/bench3d/sameness.mjs <dir> [--brief a,b]     (a results dir; prints a table)
import fs from 'node:fs';
import path from 'node:path';
import { readModel } from './glbread.mjs';
import { longAxisOf } from './geom.mjs';
import { collectResults, partition, toolKey } from './report.mjs';
import { parseArgs, isMain, benchBase, r2, r3, isInside } from './common.mjs';

// The silhouette rasteriser and the IoU live in src/archetype/sameness.js (shared with the archetype
// engine's sameness guard); moved there unchanged, so the numbers here are the same.
import { GRID, VIEWS, silhouettesOf, iou, pairIoU } from '../../src/archetype/sameness.js';
export { GRID, VIEWS, iou, pairIoU };
/** Above this, the runs of a brief mostly share one silhouette: say so in the report. Justified in docs/plans/bench3d/bench-0.2.md from the baseline numbers. */
export const SAMENESS_THRESHOLD = 0.8;
/** Two assets whose silhouettes overlap at least this much are counted as near-identical. */
export const NEAR_IDENTICAL = 0.95;

/** Rasterise the triangles of `model` (readModel) into front / side / top silhouettes. -> {front, side, top: Uint8Array(GRID*GRID), dims} */
export function silhouettes(model, res = GRID) {
  const tris = [];
  for (const n of model.nodes) if (n.mesh !== undefined) { const t = model.tris(n.index); if (t.length) tris.push(t); }
  return silhouettesOf(tris, { res, swap: longAxisOf(model.bounds) === 2 }); // turn so the longer horizontal side is x
}

/**
 * Sameness of a set of runs of one brief: runs = [{id, group, sil}] (sil from silhouettes()).
 * -> {n, pairs, sameness, within, across, per_view:{front,side,top}, lowest, highest}; sameness is null for fewer than two runs.
 */
export function samenessOf(runs) {
  const all = [], within = [], across = [];
  const pv = { front: [], side: [], top: [] };
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const r = pairIoU(runs[i].sil, runs[j].sil);
    all.push({ a: runs[i].id, b: runs[j].id, iou: r.iou });
    (runs[i].group === runs[j].group ? within : across).push(r.iou);
    for (const v of VIEWS) pv[v].push(r.views[v]);
  }
  const mean = (a) => (a.length ? r3(a.reduce((s, v) => s + v, 0) / a.length) : null);
  const sorted = [...all].sort((p, q) => p.iou - q.iou);
  return { n: runs.length, pairs: all.length, sameness: mean(all.map((x) => x.iou)), within: mean(within), across: mean(across), per_view: { front: mean(pv.front), side: mean(pv.side), top: mean(pv.top) }, near_identical_pairs: all.filter((x) => x.iou >= NEAR_IDENTICAL).length, lowest: sorted[0] ? { ...sorted[0], iou: r3(sorted[0].iou) } : null, highest: sorted.length ? { ...sorted[sorted.length - 1], iou: r3(sorted[sorted.length - 1].iou) } : null };
}

/** Plain-language note for a sameness value (empty below the threshold). */
export function samenessNote(v, threshold = SAMENESS_THRESHOLD) {
  if (v === null || v === undefined || v < threshold) return '';
  return `above ${threshold}: the runs share almost one silhouette (a template or a habit; a brief that asks for a box forces some of this)`;
}

/** The delivered primary .glb of a result, read from the run directory; null when there is none. */
export function deliveredGlb(item) {
  const r = item.result;
  const rec = r.deliverables?.exports?.[r.primary];
  if (!rec?.file || !item.dir) return null;
  const file = path.resolve(item.dir, rec.file);
  if (!isInside(file, item.dir) || !fs.existsSync(file)) return null;
  try { return readModel(fs.readFileSync(file)); } catch { return null; }
}

/** Sameness per brief and tool version over the scored runs of a results directory. -> [{brief, tool, runs, subjects, ...samenessOf, note}] */
export function samenessByBrief(items, { threshold = SAMENESS_THRESHOLD } = {}) {
  const { scored } = partition(items);
  const by = new Map();
  for (const it of scored) {
    const k = `${it.result.brief}\u0000${toolKey(it.result.tool)}`;
    if (!by.has(k)) by.set(k, { brief: it.result.brief, tool: toolKey(it.result.tool), items: [] });
    by.get(k).items.push(it);
  }
  const rows = [];
  for (const g of by.values()) {
    const runs = [];
    for (const it of g.items) {
      const m = deliveredGlb(it);
      if (m) runs.push({ id: it.result.run_id, group: it.result.subject, sil: silhouettes(m) });
    }
    if (runs.length < 2) continue;
    const s = samenessOf(runs);
    rows.push({ brief: g.brief, tool: g.tool, subjects: [...new Set(runs.map((r) => r.group))].sort(), ...s, note: samenessNote(s.sameness, threshold) });
  }
  return rows.sort((a, b) => (a.brief + a.tool < b.brief + b.tool ? -1 : 1));
}

/** Markdown lines for the report. */
export function renderSameness(rows) {
  if (!rows.length) return [];
  const L = ['', 'Sameness across runs of one brief (silhouette overlap of the delivered models, 0 = nothing shared, 1 = the same shape; sameness.mjs):', '', '| brief | tool | runs | sameness 0-1 | near-identical pairs | within a subject | across subjects | front / side / top | note |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |'];
  for (const r of rows) L.push(`| ${r.brief} | ${r.tool} | ${r.n} | ${r.sameness} | ${r.near_identical_pairs} of ${r.pairs} | ${r.within ?? '-'} | ${r.across ?? '-'} | ${r.per_view.front} / ${r.per_view.side} / ${r.per_view.top} | ${r.note} |`);
  return L;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const dir = path.resolve(args._[0] || args.dir || benchBase());
  let items = collectResults(dir);
  if (typeof args.brief === 'string') { const only = args.brief.split(','); items = items.filter((x) => only.includes(x.result.brief)); }
  const rows = samenessByBrief(items);
  console.log(renderSameness(rows).join('\n') || 'no brief has two scored runs with a delivered .glb');
  if (args.json) console.log(JSON.stringify(rows.map((r) => ({ ...r, sameness: r2(r.sameness) })), null, 2));
}
