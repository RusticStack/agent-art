// art_asset critique: a 3D report in the uvcheck.js format (issues with a concrete fix, a 0-100
// score). Checks are small registered modules (checks/index.js); this file runs them, applies the
// style rule, scores, caps the reply and writes the `next` hint.
import { CHECKS, CHECK_IDS } from './checks/index.js';
import { critiqueSpec, CLASSES } from './spec.js';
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
 * greebles merged, each face tagged with its part). opts: {checks?, full?, style?, class?,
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
  // checks that did not run to the end: over the triangle limit, failed, or stopped by the time budget
  const unfinished = [];
  let penalty = 0, geometryOnly = true;
  for (const id of ids) {
    const C = CHECKS.find((c) => c.id === id);
    const why = C.applies ? C.applies(ctx) : true;
    if (why !== true) { skipped.push({ id, why: why || 'not applicable' }); continue; }
    const limit = C.max_triangles ? Math.min(C.max_triangles, spec.max_triangles) : spec.max_triangles;
    if (ctx.soup.nt > limit) { skipped.push({ id, why: `${ctx.soup.nt} triangles > limit ${limit} (art_asset critique {max_triangles} raises it; expect about ${C.cost || '1 s per 100k triangles'})` }); unfinished.push({ id, why: 'limit' }); continue; }
    const tc = performance.now();
    let r;
    try { r = C.run(ctx); } catch (e) { skipped.push({ id, why: `failed: ${e.message}` }); unfinished.push({ id, why: 'failed' }); continue; }
    const ms = Math.round(performance.now() - tc);
    checked.push(id);
    if (!C.geometry) geometryOnly = false;
    if (r.metrics && (r.metrics.truncated || r.metrics.truncated_triangles)) unfinished.push({ id, why: 'budget' });
    const list = (r.issues || []).map((x) => ({ ...x, id: x.id || id, severity: pixel && C.geometry ? 'info' : x.severity || 'warning' }));
    for (const x of list) {
      if (!x.fix) throw new Error(`critique check ${id}: issue without a fix`);
      if (x.fix_kind !== 'command' && x.fix_kind !== 'advice') throw new Error(`critique check ${id}: fix_kind must be "command" or "advice"`);
      if (x.fix_kind === 'command' && !(x.apply && x.apply.tool && x.apply.args)) throw new Error(`critique check ${id}: a command fix needs apply {tool, args}`);
    }
    metrics[id] = round({ ...(r.metrics || {}), ms });
    const p = pixel && C.geometry ? 0 : Math.min(SCORING.check_cap, r.penalty ?? list.reduce((s, x) => s + SCORING[x.severity], 0));
    if (p) metrics[id].penalty = round(p);
    penalty += p;
    list.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0));
    const keep = opts.full ? list : list.slice(0, TOP_N);
    if (keep.length < list.length) more[id] = list.length - keep.length;
    for (const x of keep) { delete x._rank; issues.push(roundIssue(x)); }
  }
  issues.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
  const sum = Math.max(0, Math.round(100 - penalty));
  const errors = issues.filter((x) => x.severity === 'error').length, warnings = issues.filter((x) => x.severity === 'warning').length;
  // pixel style with only geometry checks: nothing is scored (info notes only), so no score is given
  const notScored = pixel && geometryOnly;
  const incomplete = unfinished.length > 0;
  const verdict = notScored ? 'not_scored' : incomplete ? 'incomplete' : errors || sum < 50 ? 'fail' : warnings || sum < 85 ? 'needs_work' : 'pass';
  const name = def0.name;
  const out = {
    model: name, style: spec.style, class: spec.class, thresholds: spec.known_class ? spec.group : `${spec.group} (class ${JSON.stringify(spec.class)} is not a known class; known: ${CLASSES.join(', ')})`,
    score: notScored || incomplete ? null : sum, ...(notScored ? { scored: false } : {}), ...(incomplete && !notScored ? { partial_score: sum } : {}),
    verdict, issues,
    ...(Object.keys(more).length ? { more } : {}),
    metrics: { ...metrics, model: round({ triangles: ctx.soup.nt, parts: ctx.parts.filter((q) => q.tris.length).length, unit: spec.unit, size: ctx.bounds ? ctx.bounds.max.map((v, k) => v - ctx.bounds.min[k]) : [0, 0, 0], ms: Math.round(performance.now() - t0) }) },
    checked, skipped, ...(incomplete ? { incomplete: unfinished.map((u) => u.id) } : {}),
  };
  const hint = () => nextHint(out, name, pixel, opts, unfinished, ctx.soup.nt, spec);
  out.next = hint();
  // size cap: drop the last (least severe) issues until the reply fits; they are counted in more
  if (!opts.full) {
    while (out.issues.length > 1 && JSON.stringify(out).length > CHAR_CAP) {
      const x = out.issues.pop();
      out.more = { ...(out.more || {}), [x.id]: (out.more?.[x.id] || 0) + 1 };
      out.next = hint();
    }
  }
  return out;
}

/** Round the numbers of an issue, but never the arguments of its fix (they are applied as written). */
function roundIssue(x) {
  const { apply, ...rest } = x;
  return { ...round(rest), ...(apply ? { apply } : {}) };
}

function nextHint(r, name, pixel, opts, unfinished, nt, spec) {
  const n = JSON.stringify(name);
  const hidden = Object.values(r.more || {}).reduce((s, v) => s + v, 0);
  const tail = hidden && !opts.full ? ` ${hidden} more issue${hidden === 1 ? '' : 's'}: art_asset {action:"critique", name:${n}, full:true}.` : '';
  let run = '';
  if (unfinished.length) {
    const why = { limit: `over max_triangles ${spec.max_triangles}`, failed: 'failed', budget: `stopped at budget_ms ${spec.budget_ms}` };
    const ids = unfinished.map((u) => u.id);
    const mt = unfinished.some((u) => u.why === 'limit') ? `, max_triangles:${Math.ceil(nt / 1000) * 1000}` : '';
    const bm = unfinished.some((u) => u.why === 'budget') ? `, budget_ms:${Math.min(600000, spec.budget_ms * 4)}` : '';
    run = `Not finished: ${unfinished.map((u) => `${u.id} (${why[u.why]})`).join(', ')}; no score until they run: art_asset {action:"critique", name:${n}, checks:${JSON.stringify(ids)}${mt}${bm}}${unfinished.some((u) => u.why === 'failed') ? ' (a failed check: see skipped for the error)' : ''}. `;
  }
  if (pixel) {
    const geo = r.issues.length ? `${r.issues.length + hidden} geometry note${r.issues.length + hidden === 1 ? '' : 's'} (info: pixel style keeps hard edges and kit overlaps; not scored).` : 'No geometry notes (pixel style is not scored).';
    return `${run}${geo} Judge as smooth: art_asset {action:"critique", name:${n}, style:"smooth"}.${tail}`;
  }
  const top = r.issues.find((x) => x.severity !== 'info');
  if (!top) return `${run}${unfinished.length ? 'No issues in the checks that ran.' : `Geometry is clean (score ${r.score}). Re-run after each change.`}${tail}`;
  return `${run}Fix the ${top.severity}s first, then re-run: ${top.fix_kind === 'advice' ? '(advice) ' : ''}${top.fix}${tail}`;
}
