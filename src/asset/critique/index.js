// art_asset critique: a 3D report in the uvcheck.js format (issues with a concrete fix, a 0-100
// score). Checks are small registered modules (checks/index.js); this file runs them, applies the
// style rule, scores, caps the reply and writes the `next` hint.
import { CHECKS, CHECK_IDS } from './checks/index.js';
import { critiqueSpec } from './spec.js';
import { critiqueContext } from './context.js';

/** Issue weights for the score and the cap on what one check can take off. */
export const SCORING = { error: 15, warning: 5, info: 0, check_cap: 35 };
/** Issues kept per check without full:true, and the reply size the cap trims to (characters of JSON). */
export const TOP_N = 3;
export const CHAR_CAP = 8000;
const RANK = { error: 0, warning: 1, info: 2 };

const round = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : Math.abs(v) >= 100 ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);

/** Check ids, validated (unknown ids fail with the list). */
export function checkIds(want) {
  if (want === undefined || want === null) return CHECK_IDS;
  const list = [].concat(want).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((id) => !CHECK_IDS.includes(id));
  if (bad.length) throw new Error(`critique: unknown check ${bad.map((b) => `"${b}"`).join(', ')} (checks: ${CHECK_IDS.join(', ')})`);
  if (!list.length) throw new Error(`critique: checks is empty (checks: ${CHECK_IDS.join(', ')})`);
  return CHECK_IDS.filter((id) => list.includes(id));
}

/**
 * Critique a built model. def0 = stored definition, built = buildModel output (mesh with GPU
 * greebles merged, each face tagged with its part). opts: {checks?, full?, view?, style?, class?,
 * max_triangles?, budget_ms?}. -> the report (see art_help {topic:"asset"}).
 */
export function runCritique(def0, built, opts = {}) {
  const ids = checkIds(opts.checks);
  const t0 = performance.now();
  const ctx = critiqueContext(def0, built, critiqueSpec(def0, { style: opts.style, class: opts.class }), opts);
  const spec = critiqueSpec(def0, { style: opts.style, class: opts.class, diag: ctx.diag });
  if (opts.max_triangles !== undefined) spec.max_triangles = Number(opts.max_triangles);
  if (opts.budget_ms !== undefined) spec.budget_ms = Number(opts.budget_ms);
  ctx.spec = spec;
  const pixel = spec.style === 'pixel';
  const issues = [], metrics = {}, checked = [], skipped = [], more = {};
  let penalty = 0;
  for (const id of ids) {
    const C = CHECKS.find((c) => c.id === id);
    const why = C.applies ? C.applies(ctx) : true;
    if (why !== true) { skipped.push({ id, why: why || 'not applicable' }); continue; }
    const limit = C.max_triangles ? Math.min(C.max_triangles, spec.max_triangles) : spec.max_triangles;
    if (ctx.soup.nt > limit) { skipped.push({ id, why: `${ctx.soup.nt} triangles > limit ${limit} (art_asset critique {max_triangles} raises it; expect about ${C.cost || '1 s per 100k triangles'})` }); continue; }
    const tc = performance.now();
    let r;
    try { r = C.run(ctx); } catch (e) { skipped.push({ id, why: `failed: ${e.message}` }); continue; }
    const ms = Math.round(performance.now() - tc);
    checked.push(id);
    const list = (r.issues || []).map((x) => ({ ...x, id: x.id || id, severity: pixel && C.geometry ? 'info' : x.severity || 'warning' }));
    for (const x of list) if (!x.fix) throw new Error(`critique check ${id}: issue without a fix`);
    metrics[id] = round({ ...(r.metrics || {}), ms });
    const p = pixel && C.geometry ? 0 : Math.min(SCORING.check_cap, r.penalty ?? list.reduce((s, x) => s + SCORING[x.severity], 0));
    if (p) metrics[id].penalty = round(p);
    penalty += p;
    list.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0));
    const keep = opts.full ? list : list.slice(0, TOP_N);
    if (keep.length < list.length) more[id] = list.length - keep.length;
    for (const x of keep) { delete x._rank; issues.push(round(x)); }
  }
  issues.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const score = Math.max(0, Math.round(100 - penalty));
  const errors = issues.filter((x) => x.severity === 'error').length, warnings = issues.filter((x) => x.severity === 'warning').length;
  const verdict = errors || score < 50 ? 'fail' : warnings || score < 85 ? 'needs_work' : 'pass';
  const name = def0.name;
  const out = {
    model: name, style: spec.style, class: spec.class, score, verdict, issues,
    ...(Object.keys(more).length ? { more } : {}),
    metrics: { ...metrics, model: round({ triangles: ctx.soup.nt, parts: ctx.parts.filter((q) => q.tris.length).length, unit: spec.unit, size: ctx.bounds ? ctx.bounds.max.map((v, k) => v - ctx.bounds.min[k]) : [0, 0, 0], ms: Math.round(performance.now() - t0) }) },
    checked, skipped,
  };
  out.next = nextHint(out, name, pixel, opts);
  // size cap: drop the last (least severe) issues until the reply fits; they are counted in more
  if (!opts.full) {
    while (out.issues.length > 1 && JSON.stringify(out).length > CHAR_CAP) {
      const x = out.issues.pop();
      out.more = { ...(out.more || {}), [x.id]: (out.more?.[x.id] || 0) + 1 };
      out.next = nextHint(out, name, pixel, opts);
    }
  }
  return out;
}

function nextHint(r, name, pixel, opts) {
  const n = JSON.stringify(name);
  const hidden = Object.values(r.more || {}).reduce((s, v) => s + v, 0);
  const tail = hidden && !opts.full ? ` ${hidden} more issue${hidden === 1 ? '' : 's'}: art_asset {action:"critique", name:${n}, full:true}.` : '';
  if (pixel) {
    const geo = r.issues.length ? `${r.issues.length + hidden} geometry note${r.issues.length + hidden === 1 ? '' : 's'} (info: pixel style keeps hard edges and kit overlaps; they do not lower the score). Judge as smooth: art_asset {action:"critique", name:${n}, style:"smooth"}.` : 'No geometry notes.';
    return `${geo}${tail}`;
  }
  const top = r.issues.find((x) => x.severity !== 'info');
  if (!top) return `Geometry is clean (score ${r.score}). Re-run after each change.${tail}`;
  return `Fix the ${top.severity}s first, then re-run: ${top.fix}${tail}`;
}
