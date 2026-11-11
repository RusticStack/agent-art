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

export const GRID = 64;
export const VIEWS = ['front', 'side', 'top'];
/** Above this, the runs of a brief mostly share one silhouette: say so in the report. Justified in docs/plans/bench3d/bench-0.2.md from the baseline numbers. */
export const SAMENESS_THRESHOLD = 0.8;
/** Two assets whose silhouettes overlap at least this much are counted as near-identical. */
export const NEAR_IDENTICAL = 0.95;

/** Rasterise the triangles of `model` (readModel) into front / side / top silhouettes. -> {front, side, top: Uint8Array(GRID*GRID), dims} */
export function silhouettes(model, res = GRID) {
  const tris = [];
  for (const n of model.nodes) if (n.mesh !== undefined) { const t = model.tris(n.index); if (t.length) tris.push(t); }
  const b = model.bounds;
  const swap = longAxisOf(b) === 2; // turn so the longer horizontal side is x (a quarter turn about y: x' = z, z' = -x)
  const map = (x, y, z) => (swap ? [z, y, -x] : [x, y, z]);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of tris) for (let i = 0; i < t.length; i += 3) {
    const p = map(t[i], t[i + 1], t[i + 2]);
    for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  }
  const out = { front: new Uint8Array(res * res), side: new Uint8Array(res * res), top: new Uint8Array(res * res), dims: [0, 0, 0] };
  if (lo[0] === Infinity) return out;
  const span = Math.max(1e-9, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  out.dims = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  const pix = (v, k) => (v - c[k]) / span * (res - 2) + (res - 1) / 2;
  // view axes: front (x, y) with y up, side (z, y), top (x, z)
  const spec = { front: [0, 1], side: [2, 1], top: [0, 2] };
  for (const [name, [ax, ay]] of Object.entries(spec)) {
    const img = out[name];
    const flipY = name !== 'top'; // screen y grows downwards; up is +y in front and side
    for (const t of tris) {
      for (let i = 0; i + 8 < t.length; i += 9) {
        const P = [0, 1, 2].map((v) => { const p = map(t[i + v * 3], t[i + v * 3 + 1], t[i + v * 3 + 2]); const x = pix(p[ax], ax), y = pix(p[ay], ay); return [x, flipY ? res - 1 - y : y]; });
        fill(img, res, P);
      }
    }
  }
  return out;
}

function fill(img, res, P) {
  const [a, b, c] = P;
  for (const p of P) { const x = Math.round(p[0]), y = Math.round(p[1]); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) { line(img, res, a, b); line(img, res, b, c); return; }
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(res - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(res - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const tol = -0.02;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x, py = y;
    const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
    const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
    if (w0 >= tol && w1 >= tol && 1 - w0 - w1 >= tol) img[y * res + x] = 1;
  }
}
function line(img, res, p, q) {
  const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])));
  for (let i = 0; i <= n; i++) { const x = Math.round(p[0] + (q[0] - p[0]) * i / n), y = Math.round(p[1] + (q[1] - p[1]) * i / n); if (x >= 0 && y >= 0 && x < res && y < res) img[y * res + x] = 1; }
}

const mirrorX = (m, res) => { const o = new Uint8Array(m.length); for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) o[y * res + x] = m[y * res + (res - 1 - x)]; return o; };
const mirrorY = (m, res) => { const o = new Uint8Array(m.length); for (let y = 0; y < res; y++) o.set(m.subarray((res - 1 - y) * res, (res - y) * res), y * res); return o; };

/** Intersection over union of two binary images (1 when both are empty). */
export function iou(a, b) {
  let i = 0, u = 0;
  for (let k = 0; k < a.length; k++) { const p = a[k] | b[k]; if (p) { u++; if (a[k] & b[k]) i++; } }
  return u ? i / u : 1;
}

/** Silhouette overlap of two assets: the best of the four horizontal flips of the second, mean of the three views. -> {iou, views:{front,side,top}, flip} */
export function pairIoU(A, B, res = GRID) {
  // flip x mirrors front and top horizontally; flip z mirrors side horizontally and top vertically
  const variants = [];
  for (const fx of [false, true]) for (const fz of [false, true]) {
    variants.push({
      flip: `${fx ? 'x' : ''}${fz ? 'z' : ''}` || 'none',
      front: fx ? mirrorX(B.front, res) : B.front,
      side: fz ? mirrorX(B.side, res) : B.side,
      top: fz ? mirrorY(fx ? mirrorX(B.top, res) : B.top, res) : fx ? mirrorX(B.top, res) : B.top,
    });
  }
  let best = null;
  for (const v of variants) {
    const views = { front: iou(A.front, v.front), side: iou(A.side, v.side), top: iou(A.top, v.top) };
    const mean = (views.front + views.side + views.top) / 3;
    if (!best || mean > best.iou) best = { iou: mean, views, flip: v.flip };
  }
  return best;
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
