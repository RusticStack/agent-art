// art_asset critique: a 3D report in the uvcheck.js format (issues with a concrete fix, a 0-100
// score). Checks are small registered modules (checks/index.js); this file runs them, applies the
// style rule, VERIFIES the fixes, scores, caps the reply and writes the `next` hint.
//
// Verification: a check proposes candidate edits for an issue (_gen -> {cands, advice}); for every
// issue that is shown (the capped set), each candidate is applied to a copy of the definition in
// memory, rebuilt (opts.rebuild) and judged again by every check (lite: no fix generation). The
// first candidate that is strictly better is emitted as the command: the issue it targets is gone, no
// new error or warning appears anywhere, the score does not drop. It carries verified:{score_after,
// issues_after}. When none is, the honest advice (with what was tried); when the time budget runs
// out first, the advice marked unverified. One budget (budget_ms) covers the checks and the
// verification together.
import { CHECKS, CHECK_IDS } from './checks/index.js';
import { critiqueSpec, CLASSES } from './spec.js';
import { critiqueContext } from './context.js';

/** Issue weights for the score and the cap on what one check can take off. */
export const SCORING = { error: 15, warning: 5, info: 0, check_cap: 35 };
/** Issues kept per check without full:true, and the reply size the cap trims to (characters of JSON). */
export const TOP_N = 3;
export const CHAR_CAP = 8000;
/** Default time budget (ms) of one critique call: checks plus fix verification. */
export const BUDGET_MS = 4000;
/** Candidates tried per issue. */
const MAX_CANDS = 8;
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

/** The definition with an art_model update {set} applied (the same rules as art_model update). */
export function patchDef(def0, set) {
  const parts = [...def0.parts];
  for (const [k, patch] of Object.entries(set || {})) {
    const i = /^\d+$/.test(String(k)) ? Number(k) : parts.findIndex((p) => p && (p.name === k || p.id === k));
    if (i < 0 || !parts[i]) throw new Error(`set: no part ${JSON.stringify(k)}`);
    if (patch === null) { parts[i] = null; continue; }
    const p = { ...parts[i] };
    for (const [f, v] of Object.entries(patch)) if (v === null) delete p[f]; else p[f] = v;
    parts[i] = p;
  }
  return { ...def0, parts: parts.filter(Boolean) };
}

/**
 * Run checks on one build. lite: no fix generation (verification re-checks). -> {ctx, spec, pixel,
 * per (per check: {id, C, issues, metrics, penalty}), checked, skipped, unfinished, kit, rawScore}.
 */
function evaluate(def0, built, opts, ids, deadline, lite) {
  const ctx = critiqueContext(def0, built, critiqueSpec(def0, { style: opts.style, class: opts.class }), opts);
  const spec = critiqueSpec(def0, { style: opts.style, class: opts.class, diag: ctx.diag });
  if (opts.max_triangles !== undefined) spec.max_triangles = Number(opts.max_triangles);
  spec.budget_ms = Number(opts.budget_ms ?? BUDGET_MS);
  ctx.spec = spec; ctx.deadline = deadline; ctx.lite = lite;
  const per = [], checked = [], skipped = [], unfinished = [], kit = [];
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
    checked.push(id);
    if (!C.geometry) geometryOnly = false;
    if (r.metrics && (r.metrics.truncated || r.metrics.truncated_triangles)) unfinished.push({ id, why: 'budget' });
    const issues = (r.issues || []).map((x) => ({ ...x, id: x.id || id, severity: x.severity || 'warning' }));
    const p = Math.min(SCORING.check_cap, r.penalty ?? issues.reduce((s, x) => s + SCORING[x.severity], 0));
    penalty += p;
    for (const k of r.kit || []) kit.push(k);
    per.push({ id, C, issues, metrics: { ...(r.metrics || {}), ms: Math.round(performance.now() - tc) }, penalty: p });
  }
  return { ctx, spec, pixel: spec.style === 'pixel', geometryOnly, per, checked, skipped, unfinished, kit, rawScore: Math.max(0, Math.round(100 - penalty)) };
}

const labelsOf = (x, alias) => (x._labels || [x.part ?? x.parts]).map((l) => String(alias && alias[l] !== undefined ? alias[l] : l));
const keyOf = (x, alias) => `${x.id}|${String(x._key || '').includes('|self|') ? 'self|' : ''}${labelsOf(x, alias).sort().join('|')}`;
const bad = (x) => x.severity === 'error' || x.severity === 'warning';

/**
 * Judge an evaluation after a candidate against the one before: the target issue gone, no new error or
 * warning (a floating group counts as the same when it shares a part), no severity got worse (except
 * the share-relative sharp_edges), the score not lower. -> {ok, score_after, issues_after, why}.
 */
function judge(before, after, target, alias) {
  const B = before.per.flatMap((p) => p.issues), A = after.per.flatMap((p) => p.issues);
  const issues_after = A.filter(bad).length, score_after = after.rawScore;
  const tl = new Set(labelsOf(target, alias));
  const tk = keyOf(target, alias);
  const still = A.find((a) => (target.id === 'floating' ? a.id === 'floating' && labelsOf(a).some((l) => tl.has(l)) : keyOf(a) === tk));
  if (still) return { ok: false, score_after, issues_after, why: 'the issue stays' };
  const prev = new Map(B.map((b) => [keyOf(b, alias), b]));
  const floatB = B.filter((b) => b.id === 'floating').map((b) => new Set(labelsOf(b, alias)));
  for (const a of A.filter(bad)) {
    if (a.id === 'floating') { if (!floatB.some((s) => labelsOf(a).some((l) => s.has(l)))) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(', ')} would appear` }; continue; }
    const b = prev.get(keyOf(a));
    if (!b) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(' / ')} would appear` };
    if (a.id !== 'sharp_edges' && RANK[a.severity] < RANK[b.severity]) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(' / ')} would get worse` };
  }
  if (score_after < before.rawScore) return { ok: false, score_after, issues_after, why: `the score would drop ${before.rawScore} -> ${score_after}` };
  return { ok: true, score_after, issues_after };
}

/**
 * Critique a built model. def0 = stored definition, built = buildModel output (mesh with GPU
 * greebles merged, each face tagged with its part). opts: {checks?, full?, style?, class?,
 * max_triangles?, budget_ms?, rebuild?(def) -> built (fix verification; without it every fix is
 * advice marked unverified)}. -> the report (see art_help {topic:"asset"}).
 */
export function runCritique(def0, built, opts = {}) {
  const ids = checkIds(opts.checks);
  // the call started when the model was built (ops.js passes started_at): the budget covers it all
  const t0 = Number.isFinite(opts.started_at) ? opts.started_at : performance.now();
  const tBase = performance.now();
  const budget = Number(opts.budget_ms ?? BUDGET_MS);
  const deadline = t0 + budget;
  const base = evaluate(def0, built, opts, ids, deadline, false);
  // a verification = one rebuild + every check: start one only when it fits in what is left
  let estimate = Math.max(1, Number(opts.build_ms) || 0) + (performance.now() - tBase);
  const { ctx, spec, pixel } = base;
  // ---- the shown set: top N per check (all with full:true) ----
  const shown = [], more = {};
  for (const p of base.per) {
    const list = [...p.issues].sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0));
    const keep = opts.full ? list : list.slice(0, TOP_N);
    if (keep.length < list.length) more[p.id] = list.length - keep.length;
    shown.push(...keep);
  }
  // ---- verification of the shown issues' candidates ----
  let verifyBase = null, verified = 0, tried = 0, vms = 0, ranOut = false;
  const canVerify = typeof opts.rebuild === 'function' && !base.unfinished.length;
  const getBase = () => {
    if (!verifyBase) verifyBase = ids.length === CHECK_IDS.length ? base : evaluate(def0, built, opts, CHECK_IDS, deadline, true);
    return verifyBase;
  };
  const verify = (c, x) => {
    if (performance.now() + estimate > deadline) { ranOut = true; return { unverified: true }; }
    const tv = performance.now();
    tried++;
    try {
      let def1;
      try { def1 = patchDef(def0, c.f.apply.args.set); } catch (e) { return { ok: false, why: e.message }; }
      let b1;
      try { b1 = opts.rebuild(def1); } catch (e) { return { ok: false, why: `it does not build (${String(e.message).split('\n')[0]})` }; }
      const vb = getBase();
      if (vb.unfinished.length) { ranOut = true; return { unverified: true }; }
      const after = evaluate(def1, b1, opts, CHECK_IDS, deadline, true);
      if (after.unfinished.length) { ranOut = true; return { unverified: true }; }
      return judge(vb, after, x, c.alias);
    } finally { const dt = performance.now() - tv; vms += dt; estimate = Math.max(estimate * 0.5, dt); }
  };
  const order = [...shown].sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0));
  for (const x of order) {
    let g = { cands: [], advice: null };
    if (x._gen) { try { g = x._gen(); } catch (e) { g = { cands: [], advice: { kind: 'advice', text: `no fix: ${e.message}` } }; } }
    if (g.measure) x.measure = { ...x.measure, ...g.measure };
    const cands = (g.cands || []).filter(Boolean).filter((c, j, a) => a.findIndex((y) => y.f.text === c.f.text) === j).slice(0, MAX_CANDS);
    const fallback = g.advice || { kind: 'advice', text: 'no single edit was found' };
    const why = [];
    let done = false, unverified = false;
    for (const c of cands) {
      const r = canVerify ? verify(c, x) : { unverified: true };
      if (r.unverified) { unverified = true; break; }
      if (r.ok) {
        Object.assign(x, { fix: `${c.pre}${c.f.text}${c.post}`, fix_kind: 'command', apply: c.f.apply, verified: { score_after: r.score_after, issues_after: r.issues_after } });
        verified++; done = true; break;
      }
      why.push(`${Object.entries(c.f.apply.args.set).map(([k, p]) => `${JSON.stringify(k)} ${JSON.stringify(p)}`).join(', ').slice(0, 90)}: ${r.why}`);
    }
    if (done) continue;
    if (unverified) {
      Object.assign(x, { fix: `unverified (${!opts.rebuild ? 'no rebuild to verify with' : base.unfinished.length ? 'the checks did not finish' : `time budget ${budget} ms ran out`}): try ${cands[0] ? `${cands[0].pre}${cands[0].f.text}${cands[0].post}` : fallback.text}`, fix_kind: 'advice', unverified: true });
      continue;
    }
    const tri = [...new Set(why)];
    Object.assign(x, { fix: `${fallback.text}${tri.length ? ` (checked and rejected: ${tri.slice(0, 4).join('; ')}${tri.length > 4 ? `; ${tri.length - 4} more` : ''})` : ''}`, fix_kind: 'advice' });
  }
  // ---- kit-internal lines (one per assembly type, not scored) ----
  const kits = new Map();
  for (const k of base.kit) {
    const r = kits.get(k.type) || { instances: new Set(), counts: {} };
    r.instances.add(k.part); r.counts[k.what] = (r.counts[k.what] || 0) + k.n;
    kits.set(k.type, r);
  }
  const kitLines = [...kits].sort((a, b) => a[0].localeCompare(b[0])).map(([type, r]) => ({
    id: 'kit_internal', severity: 'info', part: type,
    measure: { instances: r.instances.size, ...Object.fromEntries(Object.entries(r.counts).map(([w, n]) => [w.replace(/ /g, '_'), n])) },
    message: `kit-internal: ${Object.entries(r.counts).map(([w, n]) => `${n} ${w}`).join(', ')} inside ${r.instances.size} ${type} assembl${r.instances.size === 1 ? 'y' : 'ies'}; the kit's business, not scored`,
    fix: 'nothing to do in this model: these are inside the kit assembly (later kit packages rebuild it); place the assembly so it meets the model cleanly', fix_kind: 'advice',
  }));
  // ---- order: verified commands that leave the best score first, then the rest by severity ----
  const cmdFirst = (a, b) => {
    const va = a.fix_kind === 'command' ? 0 : 1, vb = b.fix_kind === 'command' ? 0 : 1;
    if (va !== vb) return va - vb;
    if (!va) return b.verified.score_after - a.verified.score_after || a.verified.issues_after - b.verified.issues_after || RANK[a.severity] - RANK[b.severity];
    return RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0);
  };
  const issues = [...shown].sort(cmdFirst).map((x) => {
    const { _key, _labels, _gen, _rank, apply, ...rest } = x;
    const out = round({ ...rest, severity: pixel && CHECKS.find((c) => c.id === x.id)?.geometry ? 'info' : x.severity });
    return apply ? { ...out, apply } : out;
  });
  issues.push(...kitLines.map(round));
  const errors = issues.filter((x) => x.severity === 'error').length, warnings = issues.filter((x) => x.severity === 'warning').length;
  const sum = base.rawScore;
  // nothing scored: no check ran, or pixel style with geometry checks only
  const notScored = !base.checked.length || (pixel && base.geometryOnly);
  const incomplete = base.unfinished.length > 0;
  const verdict = incomplete ? 'incomplete' : notScored ? 'not_scored' : errors || sum < 50 ? 'fail' : warnings || sum < 85 ? 'needs_work' : 'pass';
  const metrics = {};
  for (const p of base.per) { metrics[p.id] = round({ ...p.metrics, ...(p.penalty && !pixel ? { penalty: p.penalty } : {}) }); }
  const name = def0.name;
  const out = {
    model: name, style: spec.style, class: spec.class, thresholds: spec.known_class ? spec.group : `${spec.group} (class ${JSON.stringify(spec.class)} is not a known class; known: ${CLASSES.join(', ')})`,
    score: notScored || incomplete ? null : sum, ...(notScored ? { scored: false } : {}), ...(incomplete && base.checked.length && !(pixel && base.geometryOnly) ? { partial_score: sum } : {}),
    verdict, issues,
    ...(Object.keys(more).length ? { more } : {}),
    metrics: { ...metrics, verify: round({ tried, verified, ms: Math.round(vms), ...(ranOut ? { budget_out: true } : {}) }), model: round({ triangles: ctx.soup.nt, parts: ctx.parts.filter((q) => q.tris.length).length, unit: spec.unit, size: ctx.bounds ? ctx.bounds.max.map((v, k) => v - ctx.bounds.min[k]) : [0, 0, 0], ms: Math.round(performance.now() - t0) }) },
    checked: base.checked, skipped: base.skipped, ...(incomplete ? { incomplete: base.unfinished.map((u) => u.id) } : {}),
  };
  const hint = () => nextHint(out, name, pixel, opts, base.unfinished, ctx.soup.nt, spec, ranOut);
  out.next = hint();
  // size cap: drop the last issues until the reply fits; they are counted in more
  if (!opts.full) {
    while (out.issues.length > 1 && JSON.stringify(out).length > CHAR_CAP) {
      const x = out.issues.pop();
      out.more = { ...(out.more || {}), [x.id]: (out.more?.[x.id] || 0) + 1 };
      out.next = hint();
    }
  }
  return out;
}

function nextHint(r, name, pixel, opts, unfinished, nt, spec, ranOut) {
  const n = JSON.stringify(name);
  const hidden = Object.values(r.more || {}).reduce((s, v) => s + v, 0);
  const tail = hidden && !opts.full ? ` ${hidden} more issue${hidden === 1 ? '' : 's'}: art_asset {action:"critique", name:${n}, full:true}.` : '';
  // never suggest a budget below the default
  const bigger = Math.min(600000, Math.max(BUDGET_MS, spec.budget_ms * 4));
  let run = '';
  if (unfinished.length) {
    const why = { limit: `over max_triangles ${spec.max_triangles}`, failed: 'failed', budget: `stopped at budget_ms ${spec.budget_ms}` };
    const ids = unfinished.map((u) => u.id);
    const mt = unfinished.some((u) => u.why === 'limit') ? `, max_triangles:${Math.ceil(nt / 1000) * 1000}` : '';
    const bm = unfinished.some((u) => u.why === 'budget') ? `, budget_ms:${bigger}` : '';
    run = `Not finished: ${unfinished.map((u) => `${u.id} (${why[u.why]})`).join(', ')}; no score until they run: art_asset {action:"critique", name:${n}, checks:${JSON.stringify(ids)}${mt}${bm}}${unfinished.some((u) => u.why === 'failed') ? ' (a failed check: see skipped for the error)' : ''}. `;
  }
  const more = ranOut ? ` Some fixes are unverified (time budget): budget_ms:${bigger} verifies more.` : '';
  if (!r.checked.length) return `${run}No check ran (see skipped): nothing is scored.${tail}`;
  if (pixel) {
    const notes = r.issues.filter((x) => x.id !== 'kit_internal').length + hidden;
    const geo = notes ? `${notes} geometry note${notes === 1 ? '' : 's'} (info: pixel style keeps hard edges and kit overlaps; not scored).` : 'No geometry notes (pixel style is not scored).';
    return `${run}${geo} Judge as smooth: art_asset {action:"critique", name:${n}, style:"smooth"}.${more}${tail}`;
  }
  const top = r.issues.find((x) => x.severity !== 'info');
  if (!top) return `${run}${unfinished.length ? 'No issues in the checks that ran.' : `Geometry is clean (score ${r.score}). Re-run after each change.`}${more}${tail}`;
  if (top.fix_kind === 'command') return `${run}Apply the first fix (verified: score ${r.score ?? r.partial_score} -> ${top.verified.score_after}), then re-run: ${top.fix}${more}${tail}`;
  return `${run}No verified single edit for the first issue (advice): ${top.fix}${more}${tail}`;
}
