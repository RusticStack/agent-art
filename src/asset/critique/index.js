// art_asset critique: a 3D report in the uvcheck.js format (issues with a concrete fix, a 0-100
// score). Checks are small registered modules (checks/index.js); this file runs them, applies the
// style rule, VERIFIES the fixes, scores, groups and caps the reply and writes the `next` hint.
//
// Verification: a check proposes candidate edits for an issue (_gen -> {cands, advice}); for every
// issue that is shown, each candidate is applied to a copy of the definition in memory, rebuilt
// (opts.rebuild) and judged again by every check (lite: no fix generation). The first candidate that
// is strictly better is emitted as the command: the issue it targets is gone, no new error or warning
// appears anywhere, no other issue grows (depth, gap, area, sharp or open length up by more than 5%),
// the score does not drop. It carries verified:{score_after, issues_after}. When none is, the honest
// advice (what was tried and why it was refused, in words: never a refused command); when the time
// budget runs out first, fix_kind "unverified" (the edit in words, never a runnable call) or
// "not_examined" (no fix was looked for). One budget (budget_ms, default 8000) covers the build, the
// checks, the fix search and the verification. Every candidate first passes fixes.js gateCandidate
// (the rig rule; arrayed / mirrored parts only when all copies change alike, "all N copies").
//
// Pages: alike issues are grouped into units BEFORE fixes are looked for; the units form one stable
// ordered list; a page is the units from offset that fit the page size and the size cap (at least
// one while units remain); more counts only the units after the page, next points at the next offset
// until none is left. Kit lines ride on the first page.
//
// Score: every issue weighs (15 per error, 5 per warning, 0 per info, or the check's own _weight:
// a sharp part by its size, a hidden seated overlap 2); score = round(100 * K / (K + total)), K = 85:
// one error = 85, at least 1 (never 0 while something was built). Findings of one check and severity
// from one generator or one parent taper (repeatPenalty: full, then half the one before; a group costs
// under twice its heaviest finding; metrics <check>.repeated counts them). An added issue that changes no
// other issue lowers it, a fixed one raises it (no caps, no shares of other parts); an added part may
// change other issues (it joins two floating parts, hides sharp edges, turns a graze into a seat),
// and then the score follows what is left. The verdict follows the worst issue left: any error fail, any warning
// needs_work, else pass.
import { CHECKS, CHECK_IDS, ALL_CHECK_IDS } from './checks/index.js';
import { critiqueSpec } from './spec.js';
import { CLASS_NAMES as CLASSES } from '../../model/style.js'; // (the P0.1 classes; older aliases are accepted, not listed)
import { critiqueContext } from './context.js';
import { HOOKS } from './hooks.js';
import { gateCandidate } from './fixes.js';

/** Issue weights for the score (an issue's _weight overrides) and the score's half-way total. */
export const SCORING = { error: 15, warning: 5, info: 0, k: 85 };
/** Issues kept per check without full:true / offset, and the reply caps (characters of JSON). */
export const TOP_N = 3;
export const CHAR_CAP = 8000;
export const FULL_CHAR_CAP = 24000;
/** Alike issues (same check, severity, kind and part types) from this many on are one line: "x37 similar". */
export const GROUP_MIN = 3;
/** Default time budget (ms) of one critique call: the build, the checks, the fix search and verification (the ship templates take 2.7-3.9 s alone; 8 s leaves room for a loaded machine). */
export const BUDGET_MS = 8000;
/** Candidates tried per issue; growth of another issue's magnitude a fix may cause. */
const MAX_CANDS = 8;
const GROWTH = 0.05;
const RANK = { error: 0, warning: 1, info: 2 };

const round = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : Math.abs(v) >= 100 ? Math.round(v * 10) / 10 : Math.round(v * 1000) / 1000) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);

/** The score of a total issue weight: 100 at 0, 85 at one error, falling ever more slowly, never 0. */
export const scoreOf = (total) => Math.max(1, Math.round((100 * SCORING.k) / (SCORING.k + Math.max(0, total))));
const weightOf = (x) => (x._weight ?? SCORING[x.severity] ?? 0);
/** The size of an issue that a fix must not grow (per check). */
const MAGNITUDE = { interpenetration: 'depth', floating: 'gap', z_fighting: 'area', sharp_edges: 'sharp_len', open_mesh: 'open_len' };
const magOf = (x, key = MAGNITUDE[x.id]) => { const m = x.measure?.[key]; return typeof m === 'number' ? m : null; };
/** What a fix must not grow: the magnitude, but for a sharp part its sharp share (what makes it sharp). */
const GROW = { ...MAGNITUDE, sharp_edges: 'share' };

/** Check ids, validated (unknown ids fail with the list). */
export function checkIds(want) {
  if (want === undefined || want === null) return CHECK_IDS;
  const list = [].concat(want).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((id) => !ALL_CHECK_IDS.includes(id));
  if (bad.length) throw new Error(`critique: unknown check ${bad.map((b) => `"${b}"`).join(', ')} (checks: ${CHECK_IDS.join(', ')}) or "style" (a model in a styled art_project)`);
  if (!list.length) throw new Error(`critique: checks is empty (checks: ${CHECK_IDS.join(', ')})`);
  return ALL_CHECK_IDS.filter((id) => list.includes(id));
}

/** The checks a critique runs by default: all, but the style check only for a smooth model in a styled project (G1). */
export function defaultIds(def0, opts = {}) {
  const styled = !!opts.projectStyle && critiqueSpec(def0, { style: opts.style, class: opts.class }).style === 'smooth';
  return styled ? ALL_CHECK_IDS : CHECK_IDS;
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
 * A build with more than twice every requested check's triangle limit (counted on the built mesh
 * without welding; dropped degenerate triangles cannot halve it): {nt, bounds, diag, parts} | null.
 */
function farOverLimit(def0, built, opts, ids) {
  const mesh = built?.mesh;
  if (!mesh?.groups) return null;
  const spec0 = critiqueSpec(def0, { style: opts.style, class: opts.class });
  const maxT = opts.max_triangles !== undefined ? Number(opts.max_triangles) : spec0.max_triangles;
  const lim = Math.max(...ids.map((id) => { const C = CHECKS.find((c) => c.id === id); return C.max_triangles ? Math.min(C.max_triangles, maxT) : maxT; }));
  let nt = 0;
  for (const g of mesh.groups.values()) if (!g.overlay && g.faces && g.idx.length) nt += g.idx.length / 3;
  return nt > 2 * lim ? meshCounts(def0, built) : null;
}
/** Triangles (unwelded), bounds, diagonal and part count of a build, without the soup. */
function meshCounts(def0, built) {
  const groups = [...(built?.mesh?.groups?.values() || [])].filter((g) => !g.overlay && g.faces && g.idx.length);
  let nt = 0;
  for (const g of groups) nt += g.idx.length / 3;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const g of groups) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = g.pos[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const ok = lo.every(Number.isFinite) && hi.every(Number.isFinite);
  return { nt, bounds: ok ? { min: lo, max: hi } : null, diag: ok ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0, parts: (def0.parts || []).filter(Boolean).length };
}

/**
 * Run checks on one build. lite: no fix generation (verification re-checks). -> {ctx, spec, pixel,
 * per (per check: {id, C, issues, metrics, penalty}), checked, skipped, unfinished, kit, total, rawScore}.
 */
function evaluate(def0, built, opts, ids, deadline, lite) {
  // far over every check's triangle limit: nothing will run, so the per-triangle setup (the welded
  // soup, the part split) is not built at all; the reply counts the built triangles
  const far = farOverLimit(def0, built, opts, ids);
  // nothing runs: a reply from the raw counts (why: limit, or budget when the setup ran out of time)
  const none = (why) => {
    const m = far || meshCounts(def0, built);
    const spec = critiqueSpec(def0, { style: opts.style, class: opts.class, diag: m.diag });
    if (opts.max_triangles !== undefined) spec.max_triangles = Number(opts.max_triangles);
    spec.budget_ms = Number(opts.budget_ms ?? BUDGET_MS);
    const ctx = { soup: { nt: m.nt }, parts: [], bounds: m.bounds, diag: m.diag, spec, deadline, lite, approx_parts: m.parts };
    const skipped = [], unfinished = [];
    for (const id of ids) {
      const C = CHECKS.find((c) => c.id === id);
      const limit = C.max_triangles ? Math.min(C.max_triangles, spec.max_triangles) : spec.max_triangles;
      skipped.push({ id, why: why === 'limit' ? `about ${m.nt} triangles > limit ${limit} (art_asset critique {max_triangles} raises it; expect about ${C.cost || '1 s per 100k triangles'})` : `stopped at budget_ms ${spec.budget_ms} before it started (budget_ms raises it)` });
      unfinished.push({ id, why });
    }
    return { ctx, spec, pixel: spec.style === 'pixel', geometryOnly: true, per: [], checked: [], skipped, unfinished, kit: [], total: 0, rawScore: scoreOf(0) };
  };
  if (far) return none('limit');
  let ctx;
  try { ctx = critiqueContext(def0, built, critiqueSpec(def0, { style: opts.style, class: opts.class }), { ...opts, deadline }); } catch (e) {
    if (!e.budget) throw e;
    return none('budget');
  }
  const spec = critiqueSpec(def0, { style: opts.style, class: opts.class, diag: ctx.diag });
  if (opts.max_triangles !== undefined) spec.max_triangles = Number(opts.max_triangles);
  spec.budget_ms = Number(opts.budget_ms ?? BUDGET_MS);
  ctx.spec = spec; ctx.deadline = deadline; ctx.lite = lite;
  // G1: the model's project style ({name, style}; the style check reads it), null outside a styled project
  ctx.project = opts.projectStyle || null;
  const per = [], checked = [], skipped = [], unfinished = [], kit = [];
  let total = 0, geometryOnly = true;
  for (const id of ids) {
    const C = CHECKS.find((c) => c.id === id);
    const tc = performance.now();
    // past the deadline nothing more starts (applies() may build the pieces of a big model)
    if (tc > deadline) { skipped.push({ id, why: `stopped at budget_ms ${spec.budget_ms} before it started (budget_ms raises it)` }); unfinished.push({ id, why: 'budget' }); continue; }
    let why;
    try { why = C.applies ? C.applies(ctx) : true; } catch (e) {
      if (!e.budget) throw e;
      skipped.push({ id, why: `stopped at budget_ms ${spec.budget_ms} (budget_ms raises it)` }); unfinished.push({ id, why: 'budget' }); continue;
    }
    if (why !== true) { skipped.push({ id, why: why || 'not applicable' }); continue; }
    const limit = C.max_triangles ? Math.min(C.max_triangles, spec.max_triangles) : spec.max_triangles;
    if (ctx.soup.nt > limit) { skipped.push({ id, why: `${ctx.soup.nt} triangles > limit ${limit} (art_asset critique {max_triangles} raises it; expect about ${C.cost || '1 s per 100k triangles'})` }); unfinished.push({ id, why: 'limit' }); continue; }
    if (performance.now() > deadline) { skipped.push({ id, why: `stopped at budget_ms ${spec.budget_ms} before it started (budget_ms raises it)` }); unfinished.push({ id, why: 'budget' }); continue; }
    let r;
    try { r = C.run(ctx); } catch (e) {
      if (e.budget) { skipped.push({ id, why: `stopped at budget_ms ${spec.budget_ms} (budget_ms raises it)` }); unfinished.push({ id, why: 'budget' }); continue; }
      skipped.push({ id, why: `failed: ${e.message}` }); unfinished.push({ id, why: 'failed' }); continue;
    }
    checked.push(id);
    if (!C.geometry) geometryOnly = false;
    if (r.metrics && (r.metrics.truncated || r.metrics.truncated_triangles)) unfinished.push({ id, why: 'budget' });
    const issues = (r.issues || []).map((x) => ({ ...x, id: x.id || id, severity: x.severity || 'warning' }));
    const { penalty: p, repeated } = repeatPenalty(issues, sourceOf(ctx));
    total += p;
    for (const k of r.kit || []) kit.push(k);
    per.push({ id, C, issues, metrics: { ...(r.metrics || {}), ...(repeated ? { repeated } : {}), ms: Math.round(performance.now() - tc) }, penalty: p });
  }
  return { ctx, spec, pixel: spec.style === 'pixel', geometryOnly, per, checked, skipped, unfinished, kit, total, rawScore: scoreOf(total) };
}

/**
 * Repetition (review 6 L3): findings of one check and severity that come from one generator or one
 * parent (124 greeble shells of one greeble part, the 24 copies of one arrayed spoke, the wheels of one
 * chassis) are one group. Its penalty tapers: the heaviest counts in full, each next one half the one
 * before, so a group costs less than twice its heaviest finding; it takes GROUP_MIN (3) alike findings
 * to be a repetition. Different parts (two sharp hulls)
 * are different groups and each costs in full. -> {penalty, repeated (findings past the first of a group)}.
 */
export const REPEAT_TAPER = 0.5;
function repeatPenalty(issues, source) {
  const groups = new Map();
  for (const x of issues) {
    const w = weightOf(x);
    if (!w) continue;
    const k = `${x.id}|${x.severity}|${source(x)}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(w);
  }
  let penalty = 0, repeated = 0;
  for (const ws of groups.values()) {
    ws.sort((a, b) => b - a);
    // (a repetition starts at GROUP_MIN alike findings: two children of one torso are two findings)
    if (ws.length < GROUP_MIN) { penalty += ws.reduce((a, b) => a + b, 0); continue; }
    ws.forEach((w, i) => { penalty += w * REPEAT_TAPER ** i; });
    repeated += ws.length - 1;
  }
  return { penalty: Math.round(penalty * 1000) / 1000, repeated };
}
/** The generator / parent an issue's parts come from: each label's stored part (an assembly piece "26/greeble#3" is part 26's), its parent when it has one. */
function sourceOf(ctx) {
  const byLabel = new Map((ctx.def0?.parts || []).map((p, i) => [String(p?.name ?? i), p]).filter(([, p]) => p));
  return (x) => {
    const roots = new Set();
    for (const l of labelsOf(x)) {
      const r = String(l).split('/')[0], p = byLabel.get(r);
      roots.add(p && p.parent !== undefined && p.parent !== null ? `^${p.parent}` : r);
    }
    return [...roots].sort().join('+');
  };
}
const labelsOf = (x, alias) => (x._labels || [x.part ?? x.parts]).map((l) => String(alias && alias[l] !== undefined ? alias[l] : l));
// one key per copy: a fix that grows the overlap or gap of any single copy is caught (copies of one
// part are judged one by one)
const keyOf = (x, alias) => `${x.id}|${String(x._key || '').includes('|self|') ? 'self|' : ''}${labelsOf(x, alias).sort().join('|')}|${HOOKS.mutant === 'label_judge' ? '' : JSON.stringify(x.copies ?? x.copy ?? null)}`;
const bad = (x) => x.severity === 'error' || x.severity === 'warning';

/**
 * Judge an evaluation after a candidate against the one before: the target issue gone, no new error or
 * warning (a floating group counts as the same when it shares a part), no severity got worse, no
 * other issue grew (its depth / gap / area / sharp or open length up by more than 5%), the score not
 * lower. -> {ok, score_after, issues_after, why}.
 */
function judge(before, after, target, alias) {
  const B = before.per.flatMap((p) => p.issues), A = after.per.flatMap((p) => p.issues);
  const issues_after = A.filter(bad).length, score_after = after.rawScore;
  if (HOOKS.mutant === 'judge_true') return { ok: true, score_after, issues_after };
  const tl = new Set(labelsOf(target, alias));
  const tk = keyOf(target, alias);
  const still = A.find((a) => (target.id === 'floating' ? a.id === 'floating' && labelsOf(a).some((l) => tl.has(l)) : keyOf(a) === tk));
  if (still) return { ok: false, score_after, issues_after, why: 'the issue stays' };
  const prev = new Map(B.map((b) => [keyOf(b, alias), b]));
  const floatB = B.filter((b) => b.id === 'floating').map((b) => ({ b, set: new Set(labelsOf(b, alias)) }));
  // growth beyond 5% and a quarter of the contact distance (sampling noise of a rebuilt neighbour)
  const slack = (after.spec?.contact ?? 0) / 4 + 1e-6;
  const grew = (a, b) => {
    // (a floating gap is an exact triangle distance and a sharp share a ratio: no sampling slack)
    const key = GROW[a.id], ma = magOf(a, key), mb = magOf(b, key), sl = key === 'share' || key === 'gap' ? 1e-6 : slack;
    const o = after.spec?.out ?? 1, sh = (v) => inUnit(round(v), o, POW[key] ?? 0);
    return ma !== null && mb !== null && ma > mb * (1 + GROWTH) + sl ? `${a.id} of ${labelsOf(a).join(' / ')}${a.copy !== undefined ? ` copy ${a.copy}` : a.copies ? ` copies ${a.copies.join(' / ')}` : ''} would grow (${key} ${sh(mb)} -> ${sh(ma)})` : null;
  };
  for (const a of A.filter(bad)) {
    if (a.id === 'floating') {
      const m = floatB.filter((f) => labelsOf(a).some((l) => f.set.has(l)));
      if (!m.length) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(', ')} would appear` };
      // the same floating group: the same copy of the same part when there is one (copies are judged
      // one by one), else any group sharing a part; its gap must not grow
      const exact = HOOKS.mutant === 'label_judge' ? [] : m.filter((f) => (f.b.copy ?? null) === (a.copy ?? null) && String(f.b.part) === String(a.part));
      const g = (exact.length ? exact : m).map((f) => grew(a, f.b)).find(Boolean);
      if (exact.length ? g : m.every((f) => grew(a, f.b))) return { ok: false, score_after, issues_after, why: g ?? grew(a, m[0].b) };
      continue;
    }
    const b = prev.get(keyOf(a));
    if (!b) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(' / ')} would appear` };
    if (RANK[a.severity] < RANK[b.severity]) return { ok: false, score_after, issues_after, why: `${a.id} of ${labelsOf(a).join(' / ')} would get worse (${b.severity} -> ${a.severity})` };
    const g = grew(a, b);
    if (g) return { ok: false, score_after, issues_after, why: g };
  }
  if (score_after < before.rawScore) return { ok: false, score_after, issues_after, why: `the score would drop ${before.rawScore} -> ${score_after}` };
  return { ok: true, score_after, issues_after };
}

/** A candidate in words for the "tried and refused" list (never the runnable call). */
const candWords = (c) => {
  const pre = String(c.pre || '').replace(/:\s*$/, '').trim();
  if (pre) return pre;
  if (!c.f.apply.args.set) return c.f.text;
  return Object.entries(c.f.apply.args.set).map(([k, p]) => (p === null ? `remove ${JSON.stringify(k)}` : `set ${Object.keys(p).join(', ')} of ${JSON.stringify(k)}`)).join('; ');
};

/** Per-check progress numbers: issues (errors + warnings) and the remaining amount (sum of magnitudes, in the model's unit). */
function progressOf(per, o = 1) {
  const out = {};
  for (const p of per) {
    const b = p.issues.filter(bad);
    const key = MAGNITUDE[p.id];
    out[p.id] = { issues: b.length, amount: inUnit(round(b.reduce((s, x) => s + (magOf(x) ?? 0), 0)), o, POW[key] ?? 0) };
  }
  return out;
}

/**
 * Reply numbers in the model's own unit. The critique computes in geometry units (px; smooth: 1/32
 * m); o = spec.out turns them into what the agent reads (pixel 1: unchanged; smooth: metres). By key:
 * lengths power 1, areas 2, volumes 3; other keys (counts, shares, directions) are left alone.
 */
export const POW = { gap: 1, depth: 1, mean_depth: 1, max_depth: 1, clear_move: 1, distance: 1, open_len: 1, sharp_len: 1, hard_len: 1, bevelled_len: 1, silhouette_len: 1, hidden_len: 1, concave_len: 1, foliage_len: 1, boundary_len: 1, kit_hard_len: 1, size: 1, tolerance: 1, view_size: 1, at: 1, min: 1, max: 1, sharp_len_total: 1, area: 2, hidden_area: 2, overlay_area: 2, min_area: 2, volume: 3 };
function inUnit(v, o, p = 0) {
  if (o === 1) return v;
  if (typeof v === 'number') return p ? +(v * o ** p).toPrecision(6) : v;
  if (Array.isArray(v)) return v.map((x) => inUnit(x, o, p));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inUnit(x, o, POW[k] ?? 0)]));
  return v;
}

/**
 * Critique a built model. def0 = stored definition, built = buildModel output (mesh with GPU
 * greebles merged, each face tagged with its part). opts: {checks?, full?, offset?, part?, style?,
 * class?, max_triangles?, budget_ms?, rebuild?(def) -> built (fix verification; without it every fix
 * is advice marked unverified), previous? (the progress of the last critique of this model)}.
 * -> the report (see art_help {topic:"asset"}); report.progress is what to pass as previous next time.
 */
export function runCritique(def0, built, opts = {}) {
  // every check by default; the style check (G1) only for a smooth model in a project with a style,
  // so the replies of every other model are what they were (named in checks, it says why it skips)
  const ALL = defaultIds(def0, opts);
  const ids = opts.checks === undefined || opts.checks === null ? ALL : checkIds(opts.checks);
  // the call started when the model was built (ops.js passes started_at): the budget covers it all
  const t0 = Number.isFinite(opts.started_at) ? opts.started_at : performance.now();
  const tBase = performance.now();
  const budget = Number(opts.budget_ms ?? BUDGET_MS);
  const deadline = t0 + budget;
  const base = evaluate(def0, built, opts, ids, deadline, false);
  // a verification = one rebuild + every check: start one only when it fits in what is left
  let estimate = Math.max(1, Number(opts.build_ms) || 0) + (performance.now() - tBase);
  const { ctx, spec, pixel } = base;
  const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
  const partFilter = opts.part === undefined || opts.part === null ? null : String(opts.part);
  // ---- units: alike issues grouped (one example stands for them), then the shown page ----
  const typeOf = new Map(ctx.parts.map((q) => [String(q.label), q.type]));
  const shapeOf = (x) => `${x.id}|${x.severity}|${x.measure?.kind ?? ''}|${x._shape ?? labelsOf(x).map((l) => typeOf.get(l) ?? '?').sort().join(',')}`;
  const order = (a, b) => RANK[a.severity] - RANK[b.severity] || (b._rank ?? 0) - (a._rank ?? 0);
  const perUnits = [];
  for (const p of base.per) {
    const list = p.issues.filter((x) => !partFilter || labelsOf(x).includes(partFilter)).sort(order);
    const groups = new Map();
    for (const x of list) { const k = shapeOf(x); const g = groups.get(k); if (g) g.push(x); else groups.set(k, [x]); }
    const units = [];
    for (const g of groups.values()) {
      if (g.length >= GROUP_MIN) { g[0]._group = g; units.push(g[0]); } else units.push(...g);
    }
    perUnits.push({ id: p.id, units: units.sort(order) });
  }
  // one order for every page: each check's best unit, then each check's second, ... (severity first
  // within a check), so the first page holds the top TOP_N of every check
  const allUnits = [];
  for (const p of perUnits) p.units.forEach((u, j) => { u._j = j; allUnits.push(u); });
  allUnits.sort((a, b) => a._j - b._j || RANK[a.severity] - RANK[b.severity] || ids.indexOf(a.id) - ids.indexOf(b.id));
  // the page holds at most this many units (full: as many as fit the size cap)
  const page = opts.full ? allUnits.length : TOP_N * Math.max(1, perUnits.filter((p) => p.units.length).length);
  const countOf = (u) => (u._group ? u._group.length : 1);
  // ---- verification of the shown units' candidates ----
  let verifyBase = null, verified = 0, tried = 0, vms = 0, ranOut = false;
  const canVerify = typeof opts.rebuild === 'function' && !base.unfinished.length && HOOKS.mutant !== 'no_verify';
  const getBase = () => {
    if (!verifyBase) verifyBase = ids.length === ALL.length && ids.every((id) => ALL.includes(id)) ? base : evaluate(def0, built, opts, ALL, deadline, true);
    return verifyBase;
  };
  const verify = (c, x) => {
    if (performance.now() + estimate > deadline) { ranOut = true; return { unverified: true }; }
    const tv = performance.now();
    tried++;
    try {
      let def1;
      // (iset: the patch in geometry units, as def0; the call itself is in the model's unit; idef: a
      // model-level edit such as texel_density, G1 style fixes)
      try { def1 = c.f.idef ? { ...def0, ...c.f.idef } : patchDef(def0, c.f.iset ?? c.f.apply.args.set); } catch (e) { return { ok: false, why: e.message }; }
      if (c.f.idef) for (const [k, v] of Object.entries(c.f.idef)) if (v === null) delete def1[k];
      let b1;
      try { b1 = opts.rebuild(def1); } catch (e) { return { ok: false, why: `it does not build (${String(e.message).split('\n')[0]})` }; }
      const vb = getBase();
      if (vb.unfinished.length) { ranOut = true; return { unverified: true }; }
      const after = evaluate(def1, b1, opts, ALL, deadline, true);
      if (after.unfinished.length) { ranOut = true; return { unverified: true }; }
      return judge(vb, after, x, c.alias);
    } finally { const dt = performance.now() - tv; vms += dt; estimate = Math.max(estimate * 0.5, dt); }
  };
  // one unit's fix: its candidates, gated (the rig rule, the copies rule), verified in order; the
  // search and the verification stop at the deadline (the issue stays, marked not examined /
  // unverified, in words only)
  const notExamined = (x) => { ranOut = true; Object.assign(x, { fix: `not examined for a fix: the time budget (${budget} ms) ran out first; a larger budget_ms examines it`, fix_kind: 'not_examined' }); };
  const examine = (x) => {
    if (x.fix_kind) return; // a check's own final line (info: nothing to do)
    let g = { cands: [], advice: null };
    if (x._gen) {
      if (performance.now() > deadline) return notExamined(x);
      try { g = x._gen(); } catch (e) {
        if (e.budget) return notExamined(x);
        g = { cands: [], advice: { kind: 'advice', text: `no fix: ${e.message}` } };
      }
    }
    if (g.measure) x.measure = { ...x.measure, ...g.measure };
    const why = [];
    const cands = [];
    for (const c of (g.cands || []).filter(Boolean)) {
      if (cands.some((y) => y.f.text === c.f.text)) continue;
      const no = gateCandidate(ctx, c);
      if (no) { why.push(`${candWords(c).slice(0, 110)}: ${no}`); continue; }
      cands.push(c);
    }
    cands.splice(MAX_CANDS);
    const fallback = g.advice || { kind: 'advice', text: 'no single edit was found' };
    let done = false, unverified = false;
    for (const c of cands) {
      const r = canVerify ? verify(c, x) : { unverified: true };
      if (r.unverified) { unverified = true; break; }
      if (r.ok) {
        Object.assign(x, { fix: `${c.pre}${c.f.text}${c.post}`, fix_kind: 'command', apply: c.f.apply, verified: { score_after: r.score_after, issues_after: r.issues_after } });
        verified++; done = true; break;
      }
      why.push(`${candWords(c).slice(0, 110)}: ${r.why}`);
    }
    if (done) return;
    if (unverified) {
      const reason = !opts.rebuild ? 'no rebuild to verify with' : HOOKS.mutant === 'no_verify' ? 'verification off' : base.unfinished.length ? 'the checks did not finish' : `the time budget (${budget} ms) ran out`;
      // words only: an unverified edit is never a runnable call
      Object.assign(x, { fix: `unverified (${reason}): ${cands[0] ? `the edit to try: ${candWords(cands[0])}` : fallback.text}`, fix_kind: 'unverified' });
      return;
    }
    const tri = [...new Set(why)];
    Object.assign(x, { fix: `${fallback.text}${tri.length ? ` (tried and refused: ${tri.slice(0, 3).join('; ')}${tri.length > 3 ? `; ${tri.length - 3} more` : ''})` : ''}`, fix_kind: 'advice' });
  };
  // ---- kit-internal lines (one per assembly type, not scored) ----
  const kits = new Map();
  for (const k of base.kit) {
    const r = kits.get(k.type) || { instances: new Set(), counts: {} };
    r.instances.add(k.part); r.counts[k.what] = (r.counts[k.what] || 0) + k.n;
    kits.set(k.type, r);
  }
  const kitList = [...kits].sort((a, b) => a[0].localeCompare(b[0]));
  // many kit types (a ship of a dozen assemblies): one line for all, so the page cap is spent on issues
  const kitLines = partFilter ? [] : kitList.length > 3 ? [{
    id: 'kit_internal', severity: 'info', part: 'kits',
    measure: { types: kitList.length, instances: kitList.reduce((s, [, r]) => s + r.instances.size, 0) },
    message: `kit-internal: inside ${kitList.length} kit assembly types (${kitList.map(([type, r]) => `${type} x${r.instances.size}: ${Object.entries(r.counts).map(([w, n]) => `${n} ${w}`).join(', ')}`).join('; ')}); the kits' business, not scored`,
    fix: 'nothing to do in this model: these are inside the kit assemblies (later kit packages rebuild them); place each assembly so it meets the model cleanly', fix_kind: 'advice',
  }] : kitList.map(([type, r]) => ({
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
  const outIssue = (x) => {
    const { _key, _labels, _gen, _rank, _weight, _shape, _group, _j, apply, ...rest } = x;
    const sim = _group ? { similar: { count: _group.length - 1, parts: [...new Set(_group.slice(1).flatMap((y) => labelsOf(y)))].slice(0, 12) } } : {};
    const out = inUnit(round({ ...rest, ...(sim.similar ? { message: `x${_group.length} similar (${sim.similar.parts.length < _group.length - 1 ? `${sim.similar.parts.join(', ')}, ...` : sim.similar.parts.join(', ')}; this one shown): ${rest.message}` } : {}), ...sim, severity: pixel && CHECKS.find((c) => c.id === x.id)?.geometry ? 'info' : x.severity }), spec.out ?? 1);
    return apply ? { ...out, apply } : out;
  };
  // the verdict follows the worst issue of ALL (not only the shown ones)
  const every = base.per.flatMap((p) => p.issues);
  const errors = pixel ? 0 : every.filter((x) => x.severity === 'error').length, warnings = pixel ? 0 : every.filter((x) => x.severity === 'warning').length;
  const sum = base.rawScore;
  // nothing scored: no check ran, or pixel style with geometry checks only
  const notScored = !base.checked.length || (pixel && base.geometryOnly);
  const incomplete = base.unfinished.length > 0;
  const verdict = incomplete ? 'incomplete' : notScored ? 'not_scored' : errors ? 'fail' : warnings ? 'needs_work' : 'pass';
  const metrics = {};
  for (const p of base.per) { metrics[p.id] = inUnit(round({ ...p.metrics, ...(p.penalty && !pixel ? { penalty: p.penalty } : {}) }), spec.out ?? 1); }
  const progress = progressOf(base.per, spec.out ?? 1);
  const name = def0.name;
  // the author's allows, visible in every reply that has them: the names and how many findings they turned to info
  // (in the model's part order: the same allows in any order give the same reply)
  const allowSet = new Set([].concat(def0.critique?.allow?.floating || []).map(String));
  const allowNames = (def0.parts || []).filter(Boolean).map((p, i) => String(p.name ?? i)).filter((n) => allowSet.has(n));
  // (G1: style finding kinds the author allowed, when the style check ran)
  const styleAllow = base.checked.includes('style') ? [...new Set([].concat(def0.critique?.allow?.style || []).map(String))].sort() : [];
  const allowInfo = allowNames.length || styleAllow.length ? { ...(allowNames.length ? { floating: allowNames } : {}), ...(styleAllow.length ? { style: styleAllow } : {}), findings: base.per.reduce((s, p) => s + (p.metrics?.allowed || 0), 0) } : null;
  const since = !pixel && opts.previous ? sinceLast(opts.previous, progress) : '';
  const cap = opts.full ? FULL_CHAR_CAP : CHAR_CAP;
  // ---- the page: ONE ordered list of units (allUnits); this page is allUnits[offset, offset + n),
  // n as many as fit the page size and the size cap (at least one while units remain); `more` counts
  // the units after it, and `next` points at offset + n only when some are left ----
  const reply = (shown) => {
    const after = allUnits.slice(offset + shown.length);
    const more = {};
    for (const u of after) more[u.id] = (more[u.id] || 0) + countOf(u);
    const issues = [...shown].sort(cmdFirst).map(outIssue);
    // (kit lines are not units: they ride on the first page)
    if (!offset) issues.push(...kitLines.map(round));
    const out = {
      model: name, style: spec.style, class: spec.class, thresholds: spec.known_class ? spec.group : `${spec.group} (class ${JSON.stringify(spec.class)} is not a known class; known: ${CLASSES.join(', ')})`,
      score: notScored || incomplete ? null : sum, ...(notScored ? { scored: false } : {}), ...(incomplete && base.checked.length && !(pixel && base.geometryOnly) ? { partial_score: sum } : {}),
      verdict, issues,
      ...(Object.keys(more).length ? { more } : {}),
      ...(offset ? { offset } : {}), ...(partFilter ? { part: partFilter } : {}),
      progress: pixel ? undefined : progress,
      metrics: { ...metrics, verify: round({ tried, verified, ms: Math.round(vms), ...(ranOut ? { budget_out: true } : {}) }), model: round({ triangles: ctx.soup.nt, parts: ctx.approx_parts ?? ctx.parts.filter((q) => q.tris.length).length, unit: spec.unit, size: inUnit(ctx.bounds ? ctx.bounds.max.map((v, k) => v - ctx.bounds.min[k]) : [0, 0, 0], spec.out ?? 1, 1), ...(Number.isFinite(opts.build_ms) ? { build_ms: Math.round(opts.build_ms) } : {}), ms: Math.round(performance.now() - t0) }) },
      checked: base.checked, skipped: base.skipped, ...(incomplete ? { incomplete: base.unfinished.map((u) => u.id) } : {}),
      ...(allowInfo ? { allowed: allowInfo } : {}),
    };
    if (pixel) delete out.progress;
    out.next = `${since}${nextHint(out, name, pixel, opts, base.unfinished, ctx.soup.nt, spec, ranOut, offset, shown.length, after.length)}`;
    return out;
  };
  const shown = [];
  let out = reply(shown);
  for (let j = offset; j < allUnits.length && shown.length < page; j++) {
    const u = allUnits[j];
    examine(u);
    shown.push(u);
    const o = reply(shown);
    // over the cap: this unit opens the next page (unless the page would be empty)
    if (JSON.stringify(o).length > cap && shown.length > 1) { shown.pop(); out = reply(shown); break; }
    out = o;
  }
  // a single unit still over the cap: shorten its text fields
  if (JSON.stringify(out).length > cap && out.issues.length) {
    const x = out.issues[0];
    if (x.similar) x.similar.parts = x.similar.parts.slice(0, 3);
    for (const f of ['message', 'fix']) if (typeof x[f] === 'string' && x[f].length > 600 && !(f === 'fix' && x.fix_kind === 'command')) x[f] = `${x[f].slice(0, 600)}...`;
  }
  return out;
}

/** "Since the last critique: sharp_edges 7 -> 5, interpenetration 3 -> 3 (depth 4.2 -> 1.1). " */
function sinceLast(prev, now) {
  const parts = [];
  let same = 0;
  for (const [id, n] of Object.entries(now)) {
    const p = prev[id];
    if (!p) continue;
    if (p.issues === n.issues && p.amount === n.amount) { same++; continue; }
    parts.push(`${id} ${p.issues} -> ${n.issues}${p.amount !== n.amount ? ` (${MAGNITUDE[id]} ${p.amount} -> ${n.amount})` : ''}`);
  }
  return parts.length ? `Since the last critique: ${parts.join(', ')}. ` : same ? 'Since the last critique: no change. ' : '';
}

function nextHint(r, name, pixel, opts, unfinished, nt, spec, ranOut, offset, shownCount, left = 0) {
  const n = JSON.stringify(name);
  // r.more counts only the units after this page: the next page starts right after it
  const hidden = Object.values(r.more || {}).reduce((s, v) => s + v, 0);
  const nextOff = offset + shownCount;
  const tail = hidden && left > 0 ? ` ${hidden} more issue${hidden === 1 ? '' : 's'}: the next page is art_asset {action:"critique", name:${n}, offset:${nextOff}${opts.part !== undefined ? `, part:${JSON.stringify(String(opts.part))}` : ''}} (or part:"<name>" for one part's issues).` : '';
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
  // (never "clean" while parts are allowed: the score says what the allow covers)
  const fl = r.allowed?.floating || [], sa = r.allowed?.style || [];
  const al = r.allowed ? `${fl.length ? ` (${fl.length} allowed: ${fl.slice(0, 6).join(', ')}${fl.length > 6 ? ', ...' : ''}; art_asset allow floating:null takes them back)` : ''}${sa.length ? ` (style allowed: ${sa.join(', ')}; art_asset allow kinds:null takes them back)` : ''}` : '';
  if (!top) return `${run}${unfinished.length ? 'No issues in the checks that ran.' : r.verdict === 'pass' ? (al ? `Score ${r.score}${al}; no other errors or warnings. Re-run after each change.` : `Geometry is clean (score ${r.score}). Re-run after each change.`) : 'No errors or warnings on this page.'}${more}${tail}`;
  if (top.fix_kind === 'command') return `${run}Apply the first fix (verified: score ${r.score ?? r.partial_score} -> ${top.verified.score_after}), then re-run: ${top.fix}${more}${tail}`;
  return `${run}No verified single edit for the first issue (advice): ${top.fix}${more}${tail}`;
}
