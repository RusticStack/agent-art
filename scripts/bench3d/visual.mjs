// The blind visual judgement of a run (visual.json next to result.json) and its arithmetic.
//
// schema 1 (baseline 0.1): one judge, one mark: {schema:1, run_id, brief, group, seed, absolute:{score, notes}, pairwise:[...]}
// schema 2 (bench 0.2): several judges side by side, six marks and an overall each:
//   {schema:2, run_id, brief, group, judges:{<judge id>:{seed, absolute:{marks:{silhouette,...}|null, overall, notes}, pairwise:[{id, vs_run, vs_group, result}]}}}
// A judge's marks are never overwritten by another judge. A schema 1 file reads as the judge "legacy" (an overall without marks).
import { r2, r3 } from './common.mjs';

/** The six criteria of decision D14, in report order, with their keys in the judgement file. */
export const CRITERIA = ['silhouette', 'proportion', 'originality', 'detail', 'colour', 'cohesion'];
export const CRITERION_LABEL = { silhouette: 'silhouette', proportion: 'proportion', originality: 'originality', detail: 'detail hierarchy', colour: 'colour', cohesion: 'cohesion' };
/** The judge id a schema 1 file is read as. */
export const LEGACY_JUDGE = 'legacy';

/** -> {<judge id>: {seed?, absolute: {marks|null, overall, notes}|null, pairwise: []}} from any visual record (schema 1, schema 2, or a published compact one). */
export function judgesOf(v) {
  if (!v || typeof v !== 'object') return {};
  if (v.judges && typeof v.judges === 'object') {
    return Object.fromEntries(Object.entries(v.judges).map(([id, j]) => [id, {
      seed: j.seed,
      absolute: j.absolute ? { marks: j.absolute.marks ?? null, overall: j.absolute.overall ?? j.absolute.score ?? null, notes: j.absolute.notes } : typeof j.overall === 'number' ? { marks: j.marks ?? null, overall: j.overall } : null,
      pairwise: j.pairwise || [],
    }]));
  }
  const score = v.absolute?.score;
  const hasAbs = typeof score === 'number';
  if (!hasAbs && !(v.pairwise || []).length) return {};
  return { [LEGACY_JUDGE]: { seed: v.seed, absolute: hasAbs ? { marks: null, overall: score, notes: v.absolute.notes } : null, pairwise: v.pairwise || [] } };
}

const mean = (a) => { const x = a.filter((n) => typeof n === 'number' && Number.isFinite(n)); return x.length ? x.reduce((s, n) => s + n, 0) / x.length : null; };

/** Mean overall mark over the judges of one run, or null. */
export function overallOf(v) { return mean(Object.values(judgesOf(v)).map((j) => j.absolute?.overall)); }

/** Mean of each criterion over the judges of one run that gave marks: {criterion: mean|null}. */
export function marksOf(v) {
  const js = Object.values(judgesOf(v)).filter((j) => j.absolute?.marks);
  return Object.fromEntries(CRITERIA.map((c) => [c, mean(js.map((j) => j.absolute.marks[c]))]));
}

/** How many judges marked this run (absolute). */
export const judgeCount = (v) => Object.values(judgesOf(v)).filter((j) => j.absolute && typeof j.absolute.overall === 'number').length;

/**
 * Mean absolute difference between judges on one run: the overall marks of every pair of judges and, over the
 * criteria they both gave, every mark. -> {overall, marks, pairs} (null when fewer than two judges)
 */
export function judgeDifference(v) {
  const js = Object.values(judgesOf(v)).filter((j) => j.absolute && typeof j.absolute.overall === 'number');
  if (js.length < 2) return null;
  const ov = [], mk = [];
  for (let i = 0; i < js.length; i++) for (let k = i + 1; k < js.length; k++) {
    ov.push(Math.abs(js[i].absolute.overall - js[k].absolute.overall));
    if (js[i].absolute.marks && js[k].absolute.marks) for (const c of CRITERIA) mk.push(Math.abs(js[i].absolute.marks[c] - js[k].absolute.marks[c]));
  }
  return { overall: mean(ov), marks: mean(mk), pairs: ov.length };
}

/** Group-level summary over runs: [{visual record | null}] -> {runs, judges (max per run), overall, marks, diff_overall, diff_marks, diff_runs}. */
export function summarise(visuals) {
  const list = visuals.filter(Boolean);
  const overall = list.map(overallOf).filter((x) => x !== null);
  const marks = Object.fromEntries(CRITERIA.map((c) => [c, mean(list.map((v) => marksOf(v)[c]))]));
  const diffs = list.map(judgeDifference).filter(Boolean);
  const round = (x) => (x === null ? null : r2(x));
  return {
    runs: overall.length,
    judges: list.reduce((m, v) => Math.max(m, judgeCount(v)), 0),
    overall: round(mean(overall)),
    marks: Object.fromEntries(Object.entries(marks).map(([k, x]) => [k, round(x)])),
    diff_overall: round(mean(diffs.map((d) => d.overall))),
    diff_marks: round(mean(diffs.map((d) => d.marks))),
    diff_runs: diffs.length,
  };
}

/** Every pairwise decision of a run, from every judge: [{judge, id, vs_run, vs_group, result}]. */
export function pairwiseOf(v) {
  const out = [];
  for (const [judge, j] of Object.entries(judgesOf(v))) for (const e of j.pairwise || []) out.push({ judge, ...e });
  return out;
}

/** Compact form for a published record: no notes, the judges' marks, and the mean overall under absolute.score. */
export function compactVisual(v) {
  const js = judgesOf(v);
  if (!Object.keys(js).length) return null;
  return {
    run_id: v.run_id, brief: v.brief, group: v.group,
    absolute: overallOf(v) === null ? null : { score: r3(overallOf(v)) },
    judges: Object.fromEntries(Object.entries(js).map(([id, j]) => [id, { overall: j.absolute?.overall ?? null, marks: j.absolute?.marks ?? null, pairwise: (j.pairwise || []).map((e) => ({ id: e.id, vs_run: e.vs_run, vs_group: e.vs_group, result: e.result })) }])),
    seed: v.seed,
  };
}
