// The design pipeline (A1): agent choices + seed -> resolved slots and proportions -> constraint solve ->
// form kit -> an ordinary smooth art_model definition that records its recipe. Pure functions (no engine,
// no files): the art_asset ops (ops.js) store, build and judge what this returns.
//
// Contract with the agent (help topic "design"):
// - choices:{language, <slot>: option, <param>: number}. A required decision the agent did not make is
//   UNDECIDED: the seed picks it and the reply lists it with its options; strict:true refuses instead.
// - The seed varies only what the agent left free, at silhouette level: the first free slots take
//   successive options for successive seeds (seed 1, 2, 3 ... never repeat a combination of the first two),
//   the rest and every free proportion are drawn over their whole range.
// - The recipe ({id, version, engine, language, seed, choices, palette, style, resolved, built}) is stored on
//   the model, so the same recipe rebuilds the same bytes, vary can keep chosen traits and hand edits show.
// - A slot option can be another archetype (a sub-assembly, subs.js): its numbers join the solve as
//   "<slot>.<param>" and its constraints as "<slot>.<id>"; the host's constraints can measure its boxes.
import { getArchetype, archetypeIds } from './index.js';
import { LANGUAGES, LANGUAGE_IDS, rolePalette, languageId, ROLES } from './languages.js';
import { Forms, apply } from './forms.js';
import { solve, measure } from './solver.js';
import { draw, seedFromName, hashStr } from './rng.js';
import { placeSubs, subSlots } from './subs.js';
import { detailBudget } from './style.js';
import { lineSpec, lineNames } from './lines.js';
import { nearestOption } from '../model/options.js';

/** Bumped when a change to the engine changes what a recipe builds (recipes record it). */
export const ENGINE_VERSION = 2;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const near = (x, list) => { const n = typeof x === 'string' ? nearestOption(x, new Set(list)) : null; return n ? ` (did you mean "${n}"?)` : ''; };
/** The spec of a param of A, or of a sub-assembly's param "<slot>.<param>". */
function specOf(A, p) {
  if (A.params[p]) return { spec: A.params[p], drive: A.drive };
  const [slot, q] = p.split('.');
  for (const o of Object.values(A.slots[slot]?.options || {})) if (o.sub) { const B = getArchetype(o.sub.archetype); if (B.params[q]) return { spec: B.params[q], drive: B.drive }; }
  return { spec: { min: 0, max: 0, unit: '' }, drive: A.drive };
}
const unitOf = (A, p) => { const { spec, drive } = specOf(A, p), u = spec.unit; return u === `x ${drive}` ? `x ${drive}` : u || ''; };
const fmtVal = (A, p, v) => { const u = unitOf(A, p); return `${r4(v)}${u === 'm' ? ' m' : u === 'deg' ? ' deg' : u && u !== 'count' ? ` ${u}` : ''}`; };
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
/** A part-name pattern with * wildcards ("magazine_*") as a whole-name RegExp. */
const globRe = (g) => new RegExp(`^${String(g).split('*').map((t) => t.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
/** Help pointer every choices error ends with (the extras too). */
const EXTRAS = 'extras: strict:true refuses undecided choices, palette:"<scheme>"|{role:"#rrggbb"}, replace:true overwrites, project:"<name>" takes its style';

/** Compatible? option a of slot s with option b of slot t (needs / excludes both ways). */
function compatible(A, s, a, t, b) {
  const oa = A.slots[s].options[a], ob = A.slots[t].options[b];
  if (!oa || !ob) return true;
  if (oa.needs?.[t] && !oa.needs[t].includes(b)) return false;
  if (oa.excludes?.[t]?.includes(b)) return false;
  if (ob.needs?.[s] && !ob.needs[s].includes(a)) return false;
  if (ob.excludes?.[s]?.includes(a)) return false;
  return true;
}
const compatWith = (A, s, a, picked) => Object.entries(picked).every(([t, b]) => t === s || typeof b !== 'string' || !A.slots[t] || compatible(A, s, a, t, b));
/** Why option a of slot s does not go with option b of slot t, in words. */
function conflictText(A, s, a, t, b) {
  const oa = A.slots[s].options[a];
  if (oa.needs?.[t] && !oa.needs[t].includes(b)) return `${s} "${a}" needs ${t} ${oa.needs[t].join('|')}`;
  if (oa.excludes?.[t]?.includes(b)) return `${s} "${a}" does not go with ${t} "${b}"`;
  const ob = A.slots[t].options[b];
  if (ob.needs?.[s]) return `${t} "${b}" needs ${s} ${ob.needs[s].join('|')}`;
  return `${t} "${b}" does not go with ${s} "${a}"`;
}

/**
 * The agent's choices, checked: -> {language|null, slots:{s: option | {kinds?, kind?, count?}}, params:{p: n}}.
 * Every typo, range error and conflict is collected and reported in one error.
 */
export function readChoices(A, choices) {
  if (choices === undefined || choices === null) choices = {};
  if (!isObj(choices)) throw new Error(`design: choices must be an object {language, <slot>: option, <param>: number} (art_asset {action:"options", archetype:"${A.id}"} lists them)`);
  const known = ['language', 'line', ...Object.keys(A.slots), ...Object.keys(A.params)];
  const out = { language: null, slots: {}, params: {} };
  const errs = [];
  for (const [k, v] of Object.entries(choices)) {
    if (v === undefined || v === null) continue;
    if (!known.includes(k)) { errs.push(`unknown choice "${k}"${near(k, known)}`); continue; }
    if (k === 'line') { if (typeof v !== 'string' || !/^[a-z][a-z0-9_]{1,30}$/.test(v.trim().toLowerCase())) errs.push(`line must be a line name (${lineNames().join(', ')}, or a project's own)`); else out.line = v.trim().toLowerCase(); continue; }
    if (k === 'language') {
      const l = languageId(v);
      if (!l) errs.push(`unknown language ${JSON.stringify(v)}${near(typeof v === 'string' ? v.toLowerCase() : v, LANGUAGE_IDS)} (languages: ${LANGUAGE_IDS.join(', ')})`);
      else out.language = l;
    } else if (A.slots[k]) {
      const S = A.slots[k], opts = Object.keys(S.options);
      const opt = (x) => { const y = typeof x === 'string' ? x.trim().toLowerCase() : x; if (!S.options[y]) { errs.push(`${k} has no option ${JSON.stringify(x)}${near(y, opts)} (${k}: ${opts.join('|')})`); return null; } return y; };
      if (!S.repeat) { const o = opt(v); if (o) out.slots[k] = o; continue; }
      const [lo, hi] = S.repeat;
      const cnt = (n) => { if (!Number.isInteger(n) || n < lo || n > hi) { errs.push(`${k} count must be a whole number ${lo}..${hi} (got ${JSON.stringify(n)})`); return null; } return n; };
      if (typeof v === 'number') { const n = cnt(v); if (n !== null) out.slots[k] = { count: n }; }
      else if (typeof v === 'string') { const o = opt(v); if (o) out.slots[k] = { kind: o }; }
      else if (Array.isArray(v)) { const n = cnt(v.length), ks = v.map(opt); if (n !== null && ks.every(Boolean)) out.slots[k] = { kinds: ks }; }
      else if (isObj(v)) {
        const extra = Object.keys(v).filter((x) => !['kind', 'count'].includes(x));
        if (extra.length) { errs.push(`${k} takes {kind, count} (got "${extra[0]}")`); continue; }
        const o = v.kind !== undefined ? opt(v.kind) : undefined, n = v.count !== undefined ? cnt(v.count) : undefined;
        if (o !== null && n !== null) out.slots[k] = { ...(o !== undefined ? { kind: o } : {}), ...(n !== undefined ? { count: n } : {}) };
      } else errs.push(`${k} is a count, an option, a list of options or {kind, count} (options: ${opts.join('|')}, ${lo}..${hi} of them)`);
    } else {
      const spec = A.params[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) { errs.push(`${k} must be a number ${spec.min}..${spec.max} ${unitOf(A, k)}`); continue; }
      if (v < spec.min || v > spec.max) { errs.push(`${k} ${v} is outside ${spec.min}..${spec.max} ${unitOf(A, k)}${spec.about ? ` (${spec.about})` : ''}: nearest valid ${v < spec.min ? spec.min : spec.max}`); continue; }
      out.params[k] = spec.step ? Math.round(v / spec.step) * spec.step : v;
    }
  }
  // agent choices that cannot go together (every pair)
  const fixed = Object.entries(out.slots).filter(([, v]) => typeof v === 'string');
  for (let i = 0; i < fixed.length; i++) for (let j = i + 1; j < fixed.length; j++) {
    const [s, a] = fixed[i], [t, b] = fixed[j];
    if (!compatible(A, s, a, t, b)) {
      const okA = Object.keys(A.slots[s].options).filter((x) => compatible(A, s, x, t, b)), okB = Object.keys(A.slots[t].options).filter((x) => compatible(A, t, x, s, a));
      errs.push(`${conflictText(A, s, a, t, b)}. Fix: ${okA.length ? `${s} ${okA.join('|')}` : ''}${okA.length && okB.length ? ', or ' : ''}${okB.length ? `${t} ${okB.join('|')}` : ''}`);
    }
  }
  if (errs.length) throw new Error(`design ${A.id}: ${errs.length > 1 ? `${errs.length} problems: ` : ''}${errs.join('; ')}${errs.length > 1 || errs.some((e) => e.startsWith('unknown choice')) ? ` (choices: language, ${Object.keys(A.slots).join(', ')}; numbers: ${Object.keys(A.params).join(', ')}; ${EXTRAS})` : ''}`);
  return out;
}

/** Spread a draw toward the ends of a range (silhouette-level differences, not jitter). */
const spread = (u) => { const t = 2 * u - 1; return 0.5 + 0.5 * Math.sign(t) * Math.abs(t) ** 0.65; };
const drawParam = (spec, seed, key) => {
  let v = spec.min + (spec.max - spec.min) * spread(draw(seed, key));
  if (spec.step) v = spec.min + Math.round((v - spec.min) / spec.step) * spec.step;
  return Math.round(v * 1e6) / 1e6;
};

/**
 * Claim a placed sub-assembly's footprint on the host face it mates with (the socket's look is the way out
 * of that face): its world box (the union of the sub layout's boxes) projected on the face. Host details
 * placed after it keep off it (forms.js place / overlaps).
 */
function claimSub(F, S) {
  const look = S.socket?.look, b = S.box;
  if (!look || !b) return;
  const k = [0, 1, 2].reduce((m, i) => (Math.abs(look[i]) > Math.abs(look[m]) ? i : m), 0), s = look[k] > 0 ? 1 : -1;
  const face = [['left', 'right'], ['bottom', 'top'], ['back', 'front']][k][s > 0 ? 1 : 0];
  const r = face === 'left' || face === 'right' ? [b.min[2], b.min[1], b.max[2], b.max[1]] : face === 'top' || face === 'bottom' ? [b.min[0], b.min[2], b.max[0], b.max[2]] : [b.min[0], b.min[1], b.max[0], b.max[1]];
  F.claim(face, S.socket.at[k], r, s > 0 ? b.max[k] : b.min[k]);
}

/**
 * Resolve every decision: -> {ch, P, by:{slot|param|language: "you"|"seed"|"project"}, subs:{slot: {A, ch}}}.
 * retry k > 0 re-draws the seed's numbers. lang0: the project's default language (or null).
 */
function resolve(A, C, seed, force = {}, retry = 0, lang0 = null) {
  const ch = {}, by = {};
  ch.language = C.language ?? lang0 ?? LANGUAGE_IDS[Math.floor(draw(seed, 'language') * LANGUAGE_IDS.length)];
  by.language = C.language ? 'you' : C.lineSpec?.language && lang0 === C.lineSpec.language ? 'line' : lang0 ? 'project' : 'seed';
  // the line signature (A2): a named line, or (for archetypes that read signatures) the language's own line
  const line = C.lineSpec ?? (A.signature ? lineSpec(null, null, ch.language) : null);
  if (line) { const { implicit, ...sig } = line; ch.sig = sig; }
  const picked = Object.fromEntries(Object.entries(C.slots).filter(([, v]) => typeof v === 'string'));
  let X = Math.abs(Math.trunc(seed)), radix = 0;
  for (const [s, S] of Object.entries(A.slots)) {
    if (S.repeat) continue;
    if (picked[s]) { ch[s] = picked[s]; by[s] = 'you'; continue; }
    const alts = Object.keys(S.options).filter((a) => compatWith(A, s, a, picked));
    if (!alts.length) throw new Error(`design ${A.id}: no ${s} option goes with your other choices (${Object.entries(picked).map(([t, b]) => `${t} "${b}"`).join(', ')}): change one of them`);
    let i;
    if (radix < 2) { i = X % alts.length; X = Math.floor(X / alts.length); radix++; } else i = Math.floor(draw(seed, `slot:${s}`) * alts.length);
    // a named line's preferred option: the seed takes it half the time (the line's signature, not every design)
    const pref = C.lineSpec?.prefer?.[s];
    if (pref && alts.includes(pref) && !force[s] && draw(seed, `prefer:${s}`) < 0.5) i = alts.indexOf(pref);
    ch[s] = picked[s] = force[s] && alts.includes(force[s]) ? force[s] : alts[i]; by[s] = 'seed';
  }
  for (const [s, S] of Object.entries(A.slots)) {
    if (!S.repeat) continue;
    const v = C.slots[s] || {}, opts = Object.keys(S.options).filter((a) => compatWith(A, s, a, picked));
    const [lo, hi] = S.repeat;
    if (v.kinds) { ch[s] = v.kinds; by[s] = 'you'; continue; }
    const count = v.count ?? lo + Math.floor(draw(seed, `count:${s}`) * (hi - lo + 1));
    const kind = v.kind ?? null;
    ch[s] = Array.from({ length: count }, (_, i) => kind ?? (opts.length ? opts[Math.floor(draw(seed, `kind:${s}:${i}`) * opts.length)] : Object.keys(S.options)[0]));
    by[s] = v.count !== undefined && v.kind !== undefined ? 'you' : v.count !== undefined || v.kind !== undefined ? 'you+seed' : 'seed';
  }
  const P = {};
  for (const [p, spec] of Object.entries(A.params)) {
    if (C.params[p] !== undefined) { P[p] = C.params[p]; by[p] = 'you'; continue; }
    P[p] = drawParam(spec, seed, retry ? `param:${p}:retry${retry}` : `param:${p}`); by[p] = 'seed';
    // the line's proportion bias pushes the draw toward one end (never the agent's own numbers)
    const b = ch.sig?.bias?.[p];
    if (b && !spec.step) P[p] = Math.round((b > 0 ? P[p] + b * 0.7 * (spec.max - P[p]) : P[p] + b * 0.7 * (P[p] - spec.min)) * 1e6) / 1e6;
  }
  // sub-assemblies: their own seed (from this seed and the slot), the host's language; their numbers
  // join P as "<slot>.<param>" (the ones the host drives are set by the host's layout)
  const subs = {};
  for (const { slot, spec } of subSlots(A, ch)) {
    const B = getArchetype(spec.archetype), sseed = Math.floor(draw(seed, `sub:${slot}`) * 1e6);
    const sch = { language: ch.language };
    let Xs = sseed;
    for (const [s, S] of Object.entries(B.slots)) {
      if (S.repeat) { const n = S.repeat[0] + Math.floor(draw(sseed, `count:${s}`) * (S.repeat[1] - S.repeat[0] + 1)); sch[s] = Array.from({ length: n }, (_, i) => Object.keys(S.options)[Math.floor(draw(sseed, `kind:${s}:${i}`) * Object.keys(S.options).length)]); continue; }
      const alts = Object.keys(S.options).filter((o) => compatWith(B, s, o, sch));
      if (spec.choices?.[s] !== undefined) { sch[s] = spec.choices[s]; continue; } // the host option names the sub's kind
      sch[s] = alts[Xs % alts.length]; Xs = Math.floor(Xs / alts.length) + Math.floor(draw(sseed, `slot:${s}`) * 7);
    }
    subs[slot] = { A: B, ch: sch, seed: sseed };
    for (const [q, qs] of Object.entries(B.params)) { P[`${slot}.${q}`] = drawParam(qs, sseed, retry ? `param:${q}:retry${retry}` : `param:${q}`); by[`${slot}.${q}`] = 'seed'; }
  }
  return { ch, P, by, subs };
}

/** The parameter space, constraints and layout of resolved choices (sub-assemblies folded in). */
function problemOf(A, R) {
  const params = { ...A.params };
  const constraints = (A.constraints || []).filter((c) => !c.when || c.when(R.ch));
  const subState = (Q) => Object.fromEntries(Object.entries(R.subs || {}).map(([slot, s]) => [slot, { A: s.A, ch: s.ch, P: Object.fromEntries(Object.keys(s.A.params).map((q) => [q, Q[`${slot}.${q}`]])) }]));
  const layout = (Q) => placeSubs(A, Q, R.ch, A.layout(Q, R.ch), subState(Q), getArchetype);
  for (const [slot, s] of Object.entries(R.subs || {})) {
    const spec = A.slots[slot].options[R.ch[slot]].sub;
    const X0 = A.layout(R.P, R.ch), driven = new Set(Object.keys(spec.drive ? spec.drive(R.P, X0) : {}));
    for (const [q, qs] of Object.entries(s.A.params)) if (!driven.has(q)) params[`${slot}.${q}`] = qs;
    for (const c of s.A.constraints || []) {
      if (c.when && !c.when(s.ch)) continue;
      const free = (c.free || []).filter((q) => !driven.has(q)).map((q) => `${slot}.${q}`);
      constraints.push({ id: `${slot}.${c.id}`, kind: 'value', about: `${slot}: ${c.about}`, slots: [slot], free, sub: slot, value: (X) => measure(c, X.subs[slot].L, X.subs[slot].P).value, ...limitsOf(c) });
    }
  }
  return { params, constraints, layout };
}
/** Solve the proportions for resolved choices. -> {P, moved, failures, constraints, layout} */
function solveFor(A, R, fixed) {
  const { params, constraints, layout } = problemOf(A, R);
  const r = solve({ params, P0: R.P, fixed, constraints, layout });
  return { ...r, constraints, layout };
}

/** [min, max, unit] a constraint kind measures against (solver.js measure defaults). */
function limitsOf(c) {
  switch (c.kind) {
    case 'reach': return { min: c.min ?? 0, max: c.max ?? Infinity, unit: 'm' };
    case 'clearance': case 'fit': case 'fit_size': return { min: c.min ?? 0, max: Infinity, unit: 'm' };
    case 'align': case 'symmetry': return { min: 0, max: c.max ?? 0.001, unit: 'm' };
    case 'sight': return { min: 0, max: c.max ?? 45, unit: 'deg' };
    case 'support': return { min: c.min ?? 0.1, max: Infinity, unit: 'ratio' };
    default: return { min: c.min ?? -Infinity, max: c.max ?? Infinity, unit: c.unit ?? '' };
  }
}

const RETRIES = 4;
/**
 * The whole pipeline for one set of agent choices, deterministic:
 *   1. the solver moves the free numbers (several together when one is not enough);
 *   2. still failing: the seed's numbers are re-drawn (retry 1..4) and solved again;
 *   3. still failing: the seed-picked options the failing constraint rests on are swapped (fixed order).
 * The agent's own choices never change. -> {R, sol, adjusted:[{slot, from, to, for} | {redraw, for}]}
 */
// swap: seed picks the style fit replaced (a calm swap, ops.js fitRound); never a slot the agent chose
function attempt(A, C, seed, fixed, lang0 = null, swap = {}) {
  let R = resolve(A, C, seed, swap, 0, lang0), sol = solveFor(A, R, fixed);
  const adjusted = [];
  if (sol.failures.length) {
    for (let k = 1; k <= RETRIES; k++) {
      const R2 = resolve(A, C, seed, swap, k, lang0), sol2 = solveFor(A, R2, fixed);
      if (!sol2.failures.length) { adjusted.push({ redraw: k, for: sol.failures.map((f) => f.id).join(', ') }); R = R2; sol = sol2; break; }
    }
  }
  for (let tries = 0; sol.failures.length && tries < 6; tries++) {
    const c = sol.constraints.find((x) => x.id === sol.failures[0].id);
    let fixedUp = null;
    for (const s of (c.slots || []).filter((x) => R.by[x] === 'seed' && !A.slots[x].repeat)) {
      for (const o of Object.keys(A.slots[s].options)) {
        if (o === R.ch[s]) continue;
        const force = { ...swap, ...Object.fromEntries(adjusted.filter((x) => x.slot).map((x) => [x.slot, x.to])), [s]: o };
        for (let k = 0; k <= RETRIES && !fixedUp; k++) {
          const R2 = resolve(A, C, seed, force, k, lang0);
          if (R2.ch[s] !== o) break;
          const sol2 = solveFor(A, R2, fixed);
          if (!sol2.failures.length || (k === 0 && (sol2.failures.length < sol.failures.length || !sol2.failures.some((f) => f.id === c.id)))) fixedUp = { R: R2, sol: sol2, slot: s, from: R.ch[s], to: o, for: c.id, k };
        }
        if (fixedUp) break;
      }
      if (fixedUp) break;
    }
    if (!fixedUp) break;
    adjusted.push({ slot: fixedUp.slot, from: fixedUp.from, to: fixedUp.to, for: fixedUp.for });
    if (fixedUp.k) adjusted.push({ redraw: fixedUp.k, for: fixedUp.for });
    R = fixedUp.R; sol = fixedUp.sol;
  }
  return { R, sol, adjusted };
}
/** Does a set of choices design without a failure (the whole pipeline)? */
function works(A, C, seed, lang0 = null) {
  try { return attempt(A, C, seed, new Set(Object.keys(C.params)), lang0).sol.failures.length === 0; } catch { return false; }
}

const needText = (f) => {
  const unit = f.unit === 'm' ? ' m' : f.unit === 'deg' ? ' deg' : f.unit ? ` ${f.unit}` : '';
  const need = Number.isFinite(f.max) && f.min > -Infinity && f.min > 0 ? `${r4(f.min)}-${r4(f.max)}${unit}` : Number.isFinite(f.max) ? `at most ${r4(f.max)}${unit}` : `at least ${r4(f.min)}${unit}`;
  return `${r4(f.value)}${unit}, needs ${need}`;
};

/**
 * Every single change of the agent's own choices that makes the design work, each verified by running
 * the whole pipeline with it (seed re-picks and the solver's free numbers included): a number of theirs
 * (nearest working value), another option of a slot they chose, fewer of a repeatable slot they filled,
 * or leaving their numbers to the solver (only when they set some).
 */
export function fixRoutes(A, C, seed, failing = [], lang0 = null) {
  const routes = [];
  const ok = (C2) => works(A, C2, seed, lang0);
  const withParam = (p, v) => ({ ...C, params: { ...C.params, [p]: v } });
  const order = (xs, inFail) => [...xs.filter(inFail), ...xs.filter((x) => !inFail(x))];
  const failFree = new Set(failing.flatMap((c) => c.free || [])), failSlots = new Set(failing.flatMap((c) => c.slots || []));
  for (const p of order(Object.keys(C.params), (p) => failFree.has(p))) {
    const spec = A.params[p], cur = C.params[p], span = spec.max - spec.min, n = 40;
    const cands = Array.from({ length: n + 1 }, (_, s) => r4(spec.min + span * s / n)).filter((v) => Math.abs(v - cur) > 1e-9).sort((a, b) => Math.abs(a - cur) - Math.abs(b - cur) || a - b);
    let found = null;
    for (const v of cands) if (ok(withParam(p, v))) { found = v; break; }
    if (found === null) continue;
    if (!spec.step) { // tighten toward theirs, then round away from theirs so the value really works
      let a = cur, b = found;
      for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (ok(withParam(p, m))) b = m; else a = m; }
      const v = Math.min(spec.max, Math.max(spec.min, (b > cur ? Math.ceil : Math.floor)(b * 1e4) / 1e4));
      found = ok(withParam(p, v)) ? v : found;
    }
    routes.push({ kind: 'number', text: `${p} ${fmtVal(A, p, found)} (yours: ${fmtVal(A, p, cur)})`, p, v: found });
  }
  for (const s of order(Object.keys(C.slots), (s) => failSlots.has(s))) {
    const v = C.slots[s], S = A.slots[s];
    if (typeof v === 'string') {
      const opts = Object.keys(S.options).filter((o) => o !== v && ok({ ...C, slots: { ...C.slots, [s]: o } }));
      if (opts.length) routes.push({ kind: 'slot', text: `${s} ${opts.join('|')} (yours: ${v})`, s, o: opts[0] });
    } else if (S.repeat && v && typeof v === 'object') {
      const n = v.kinds ? v.kinds.length : v.count;
      if (n === undefined) continue;
      for (let k = n - 1; k >= S.repeat[0]; k--) {
        const C2 = { ...C, slots: { ...C.slots, [s]: v.kinds ? { kinds: v.kinds.slice(0, k) } : { ...v, count: k } } };
        if (ok(C2)) { routes.push({ kind: 'count', text: `${s} ${k} or fewer (yours: ${n}${v.kinds ? `; keep the first ${k}` : ''})`, s, k }); break; }
      }
    }
  }
  const mine = Object.keys(C.params).filter((p) => failFree.has(p));
  if (mine.length) {
    const params = Object.fromEntries(Object.entries(C.params).filter(([p]) => !failFree.has(p)));
    if (ok({ ...C, params })) routes.push({ kind: 'leave', text: `leave ${mine.join(', ')} out so the solver sets ${mine.length > 1 ? 'them' : 'it'}`, ps: mine });
  }
  return routes;
}

/** The error for constraints that cannot be met: every failing measure, the agent's choices it rests on, every verified route. */
function failureError(A, C, R, sol, seed, lang0) {
  const failing = sol.failures.map((f) => sol.constraints.find((x) => x.id === f.id));
  const lines = sol.failures.map((f, i) => {
    const c = failing[i];
    const yours = [...(c.slots || []).filter((s) => typeof C.slots[s] === 'string').map((s) => `${s} "${C.slots[s]}"`), ...(c.free || []).filter((p) => C.params[p] !== undefined).map((p) => `${p} ${fmtVal(A, p, C.params[p])}`)];
    return `${f.id} cannot be met: ${c.about}: ${needText(f)}${yours.length ? `; it rests on your ${yours.join(', ')}` : ''}`;
  });
  const routes = fixRoutes(A, C, seed, failing, lang0);
  const fix = routes.length ? routes.map((r) => r.text).join('; or ') : 'no single change of your choices works: leave more of them to the seed (fewer numbers, fewer slots)';
  return new Error(`design ${A.id}: ${lines.join('. Also ')}. Fix: ${fix}.`);
}

/** Undecided choices of a design (required slots and language the agent left out; palette and stacks as defaults). */
function undecidedOf(A, C, a, style) {
  const u = {};
  if (!C.language && !style?.language) u.language = { options: LANGUAGE_IDS };
  for (const [s, S] of Object.entries(A.slots)) if (S.decide === 'required' && C.slots[s] === undefined) u[s] = { options: Object.keys(S.options) };
  return u;
}

/**
 * Design one model. a: {archetype, choices?, seed?, strict?, palette?, name, project?} (project: {name,
 * style} from style.js styleFor, or null). -> {def, report}
 * report: {archetype, language, seed, by, undecided:{slot:{options, picked}}, adjusted, moved, params, forms}
 */
export function designModel(a) {
  const A = getArchetype(a.archetype);
  const C = readChoices(A, a.choices);
  const seed = a.seed ?? seedFromName(a.name || A.id);
  if (!Number.isInteger(seed) || seed < 0) throw new Error(`design: seed must be a whole number >= 0 (got ${JSON.stringify(a.seed)})`);
  const style = a.project?.style ?? null;
  const palette = a.palette ? rolePalette(a.palette) && a.palette : null;
  const undecided = undecidedOf(A, C, a, style);
  if (a.strict && Object.keys(undecided).length) {
    throw new Error(`design ${A.id}: strict:true and undecided: ${Object.entries(undecided).map(([s, u]) => `${s} (${u.options.join('|')})`).join('; ')}. Choose them in choices, or leave strict out and the seed picks (listed in the reply).`);
  }
  const fixed = new Set(Object.keys(C.params));
  // a named line (built in, or the project's style.lines): its language is the default, its signature shapes the design
  if (C.line) {
    const projLines = style?.style?.lines ?? null, L = lineSpec(C.line, projLines);
    if (!L) throw new Error(`design ${A.id}: unknown line "${C.line}"${near(C.line, lineNames(projLines))} (lines: ${lineNames(projLines).join(', ')}; a project adds its own with art_project update {style:{lines:{<name>:{language, cut, rail, accent}}}})`);
    C.lineSpec = L;
  }
  const lang0 = C.lineSpec?.language ?? style?.language ?? null;
  const { R, sol, adjusted } = attempt(A, C, seed, fixed, lang0, a.fit?.swap || {});
  if (sol.failures.length) throw failureError(A, C, R, sol, seed, lang0);
  for (const s of Object.keys(undecided)) undecided[s].picked = Array.isArray(R.ch[s]) ? R.ch[s].join(', ') : R.ch[s];
  // the defaults the agent can also choose (listed, never refused by strict)
  if (!palette && !style) undecided.palette = { options: ['a scheme (ivory, sand, arctic, navy, graphite, olive)', '{role:"#rrggbb"}'], picked: 'the neutral default', required: false };
  for (const [s, S] of Object.entries(A.slots)) if (S.repeat && S.decide !== 'required' && C.slots[s] === undefined && R.ch[s]?.length && A.stack === s) undecided[s] = { options: Object.keys(S.options), picked: R.ch[s].join(', '), required: false };
  const L = sol.layout(sol.P);
  const forms = { language: R.ch.language, palette, cls: A.class, classes: A.classes, style: style ? { ...style, detail: detailBudget(style, A.class) } : null, lod: a.fit?.lod ?? 0 };
  const F = new Forms(forms);
  // sub-assemblies: built in their own kit FIRST, and their footprint on the host face they mate with is
  // claimed before the host builds (host details keep off it: no detail coplanar with a sub's part); their
  // parts join the model after the host's (the part list reads host first)
  const subKits = Object.entries(L.subs || {}).map(([slot, S]) => {
    const F2 = new Forms({ ...forms, cls: S.A.class });
    S.A.build(F2, S.P, S.ch, S.L);
    claimSub(F, S);
    return [slot, S, F2];
  });
  A.build(F, sol.P, R.ch, L);
  const subsResolved = {};
  for (const [slot, S, F2] of subKits) {
    F.adopt(F2, { at: S.at, R: S.R, prefix: slot });
    // the mating frame stays on the model as a typed socket (a later swap of the sub plugs in there)
    const pl = S.A.plug;
    // (a host that names a socket like the slot keeps its own: a weapon's "sight" is the sight line, its mount is optic_rail)
    if (!F.sockets[slot]) F.socket(slot, S.at, apply(S.R, pl.look), undefined, { up: apply(S.R, pl.up), type: pl.type });
    else { const ms = A.slots[slot].options[R.ch[slot]].sub.socket; if (F.sockets[ms]) F.sockets[ms] = { ...F.sockets[ms], accepts: pl.type }; }
    subsResolved[slot] = { id: S.A.id, slots: Object.fromEntries(Object.keys(S.A.slots).map((s) => [s, S.ch[s]])) };
  }
  // a family's finish (A2): what depends on the adopted attachments (sockets at a muzzle device's front, accent rules)
  if (typeof A.finish === 'function') A.finish(F, sol.P, R.ch, L);
  // the style fit (ops.js, styled projects only): parts left out and parts repainted so the design keeps the
  // project's limits (role shares, accent range, detail density, triangle budget); stored in the recipe
  const fit = a.fit && (a.fit.drop?.length || Object.keys(a.fit.paint || {}).length || a.fit.lod || Object.keys(a.fit.swap || {}).length) ? a.fit : null;
  if (fit) {
    const drop = new Set(fit.drop || []);
    // (a cutter goes with the part it cuts: a left-out part leaves no boolean aimed at nothing)
    F.parts = F.parts.filter((p) => !drop.has(p.name) && !(p.boolean && drop.has(p.target)));
    for (const p of F.parts) { const r = fit.paint?.[p.name]; if (r) { p.color = F.colour(r); p.material = F.material(r); } }
  }
  const resolved = { slots: Object.fromEntries(Object.keys(A.slots).map((s) => [s, R.ch[s]])), params: Object.fromEntries(Object.entries(sol.P).map(([k, v]) => [k, r4(v)])), ...(Object.keys(subsResolved).length ? { subs: subsResolved } : {}) };
  const sockets = Object.keys(F.sockets).length ? F.sockets : undefined;
  // colours: "@role" strings. Outside a styled project the palette is the model's livery (dark and warning as
  // colours, forms.js colour); in a styled project every role is "@role" and no livery: the project colours them
  // at build (G1 resolveDef), so a new project style re-skins the design (a palette there is not used)
  const roles = rolePalette(palette, null);
  const livery = style?.styled ? null : Object.fromEntries(ROLES.map((r) => [r, roles[r]]));
  const recipe = {
    id: A.id, version: A.version, engine: ENGINE_VERSION, language: R.ch.language, seed, choices: a.choices ? JSON.parse(JSON.stringify(a.choices)) : {},
    ...(palette ? { palette } : {}), ...(style ? { style: { project: style.project, revision: style.revision } } : {}),
    resolved, ...(fit ? { fit } : {}), ...(F.rig ? { rig: { ...F.rig, ...(F.rig.moves ? { moves: F.rig.moves.filter((m) => F.parts.some((p) => p.name === m.part || (m.parts && !p.boolean && globRe(m.parts).test(p.name)))) } : {}) } } : {}), built: builtHash({ parts: F.parts, sockets }),
  };
  const def = {
    name: a.name, style: 'smooth', class: A.class, origin: 'bottom', parts: F.parts,
    ...(sockets ? { sockets } : {}),
    ...(livery ? { livery } : {}),
    ...(a.project?.name ? { project: a.project.name } : {}),
    notes: `${A.id} archetype, ${R.ch.language} language, seed ${seed}: a starting point to edit freely (art_model update by part name); art_asset vary {name} makes siblings.`,
    archetype: recipe,
  };
  const moved = sol.moved.map((m) => ({ ...m, from: r4(m.from), to: r4(m.to), unit: unitOf(A, m.param) }));
  const size = `${A.drive} ${fmtVal(A, A.drive, sol.P[A.drive])} (${R.by[A.drive] === 'you' ? 'yours' : 'the seed drew it'})`;
  // the constraints that measure boxes, for the check on the built parts (ops.js): box name -> part names
  // (a host box lists its parts in layout partsOf; a sub's box is the sub's parts; else the layout box stands, e.g. a bay)
  const partNames = F.parts.map((p) => p.name);
  const boxParts = (b) => {
    const host = L.partsOf?.[b];
    if (host) return host.filter((n) => partNames.includes(n));
    const [slot, inner] = b.split('.');
    const S = L.subs?.[slot];
    if (!S || !inner) return null;
    const own = S.L.partsOf?.[inner];
    return own ? own.map((n) => `${slot}_${n}`).filter((n) => partNames.includes(n)) : partNames.filter((n) => n.startsWith(`${slot}_`));
  };
  const side = (b) => { const parts = boxParts(b); return { box: b, ...(parts && parts.length ? { parts } : {}), layout: L.boxes?.[b] }; };
  const checks = (sol.constraints || []).filter((c) => ['clearance', 'fit', 'fit_size'].includes(c.kind)).map((c) => ({ id: c.id, kind: c.kind, a: side(c.a), b: side(c.b), min: c.min ?? 0, ...(c.axes ? { axes: c.axes } : {}), about: c.about }));
  return { def, report: { archetype: A.id, language: R.ch.language, seed, by: R.by, undecided, size, ...(adjusted.length ? { adjusted } : {}), moved, params: resolved.params, slots: resolved.slots, forms: F.stats, checks, partsOf: L.partsOf || {} } };
}

/** Fingerprint of what a design built (parts and sockets): the recipe stores it, so later hand edits show. */
export function builtHash(def) {
  const s = JSON.stringify({ parts: def.parts, sockets: def.sockets ?? null });
  return hashStr(s).toString(16).padStart(8, '0') + hashStr(`b|${s}`).toString(16).padStart(8, '0');
}
/** The same design again from a stored recipe (same bytes while the engine version is the same). */
export function rebuildRecipe(recipe, name, project = null) {
  return designModel({ archetype: recipe.id, choices: recipe.choices, seed: recipe.seed, palette: recipe.palette, name, project, fit: recipe.fit });
}
const SIMPLE_EDIT = ['color', 'material'];
/**
 * Hand edits of a designed model since it was designed: compares the stored model with its recipe
 * (fingerprint, then a rebuild for the details). -> null (no edits) | {parts:[{part, change, fields?}],
 * simple:[{part, set}] (colour / material only: siblings can carry them), text}
 */
export function editsOf(model, project = null) {
  const r = model?.archetype;
  if (!r?.id) return null;
  if (r.built && builtHash(model) === r.built) return null;
  let orig = null;
  try { orig = rebuildRecipe(r, model.name, project).def; } catch { orig = null; }
  if (!r.built && orig && builtHash(orig) !== builtHash(model)) return { parts: [], simple: [], text: 'made by an older engine version: hand edits cannot be told apart from engine changes' };
  if (!orig || (r.built && builtHash(orig) !== r.built)) return { parts: [], simple: [], text: r.built ? 'edited since it was designed (this engine version cannot list the edits)' : 'made by an older engine: cannot tell whether it was edited' };
  if (builtHash(orig) === builtHash(model)) return null;
  const before = new Map(orig.parts.map((p) => [p.name, p])), now = new Map((model.parts || []).map((p) => [p.name, p]));
  const parts = [], simple = [];
  for (const [n, p] of now) {
    const o = before.get(n);
    if (!o) { parts.push({ part: n, change: 'added' }); continue; }
    if (JSON.stringify(o) === JSON.stringify(p)) continue;
    const fields = [...new Set([...Object.keys(o), ...Object.keys(p)])].filter((k) => JSON.stringify(o[k]) !== JSON.stringify(p[k]));
    parts.push({ part: n, change: 'changed', fields });
    if (fields.every((k) => SIMPLE_EDIT.includes(k))) simple.push({ part: n, set: Object.fromEntries(fields.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])) });
  }
  for (const n of before.keys()) if (!now.has(n)) parts.push({ part: n, change: 'removed' });
  if (JSON.stringify(orig.sockets ?? null) !== JSON.stringify(model.sockets ?? null)) parts.push({ part: 'sockets', change: 'changed' });
  const text = parts.map((x) => `${x.part} ${x.change}${x.fields ? ` (${x.fields.join(', ')})` : ''}`).join('; ');
  return { parts, simple, text: text || 'edited since it was designed' };
}

/**
 * Choices for a sibling of a recipe that keeps the named traits (slot, param, "language", "palette",
 * "proportions" = every param); everything else is free. keep default: the agent's own choices.
 */
export function keptChoices(recipe, keep) {
  const A = getArchetype(recipe.id);
  const names = ['language', 'line', 'palette', 'proportions', ...Object.keys(A.slots), ...Object.keys(A.params)];
  const list = keep ?? Object.keys(recipe.choices || {});
  if (!Array.isArray(list) || list.some((k) => typeof k !== 'string')) throw new Error('vary: keep must be a list of trait names (slots, params, "language", "line", "palette", "proportions")');
  for (const k of list) if (!names.includes(k)) throw new Error(`vary: unknown trait "${k}" to keep${near(k, names)} (traits: ${names.join(', ')})`);
  const choices = {};
  for (const k of list) {
    if (k === 'language') choices.language = recipe.language;
    else if (k === 'line') { if (recipe.choices?.line) choices.line = recipe.choices.line; }
    else if (k === 'proportions') for (const p of Object.keys(A.params)) choices[p] = recipe.resolved.params[p];
    else if (A.slots[k]) { const v = recipe.resolved.slots[k]; choices[k] = Array.isArray(v) ? [...v] : v; }
    else if (A.params[k]) choices[k] = recipe.resolved.params[k];
  }
  return { choices, palette: list.includes('palette') || recipe.palette ? recipe.palette ?? null : null, keep: list };
}

/**
 * Compact menu of an archetype (options {archetype}), or the list of archetypes. detail:true adds what each
 * number and constraint means (the compact menu lists their ranges and ids only, to stay short).
 */
export function optionsOf(id, detail = false) {
  if (id === undefined || id === null) {
    // a sub-assembly (an archetype with a plug) is listed as a choice of its own only when it can be designed
    // alone (standalone, the default); it says what it plugs into
    const hosts = (k) => archetypeIds().flatMap((h) => Object.entries(getArchetype(h).slots).flatMap(([s, S]) => Object.values(S.options).some((o) => o?.sub?.archetype === k) ? [`${h} ${s}`] : []));
    const ids = archetypeIds(), alone = ids.filter((k) => { const A = getArchetype(k); return !A.plug || A.standalone !== false; });
    const subOnly = ids.filter((k) => !alone.includes(k));
    return { archetypes: alone.map((k) => { const A = getArchetype(k); const h = A.plug ? hosts(k) : []; return { id: k, about: A.about, class: A.class, ...(A.plug ? { sub_assembly: `plugs into a ${A.plug.type} socket${h.length ? ` (${h.join(', ')})` : ''}; designable alone too` } : {}) }; }), ...(subOnly.length ? { sub_assemblies: `${subOnly.join(', ')}: parts of other designs (a slot option), not designed alone` } : {}), languages: Object.fromEntries(LANGUAGE_IDS.map((l) => [l, LANGUAGES[l].about])), next: 'art_asset {action:"options", archetype:"<id>"} lists its slots' };
  }
  const A = getArchetype(id);
  const slots = {};
  for (const [s, S] of Object.entries(A.slots)) {
    const opts = Object.entries(S.options).map(([o, v]) => `${o}${v.about ? `: ${v.about}` : ''}${v.needs ? ` (needs ${Object.entries(v.needs).map(([t, l]) => `${t} ${l.join('|')}`).join(', ')})` : ''}`);
    slots[s] = `${S.decide === 'required' ? 'REQUIRED' : 'free'}${S.repeat ? `, ${S.repeat[0]}-${S.repeat[1]} of them (a count, an option, or a list)` : ''}${S.about ? ` - ${S.about}` : ''}: ${opts.join('; ')}`;
  }
  const params = Object.fromEntries(Object.entries(A.params).map(([p, s]) => [p, `${s.min}-${s.max} ${unitOf(A, p)}${detail && s.about ? ` (${s.about})` : ''}`]));
  return {
    archetype: A.id, about: A.about, class: A.class, style: 'smooth (metres)',
    language: `REQUIRED: ${LANGUAGE_IDS.join('|')} (what each looks like: art_asset {action:"options"})`,
    slots, numbers: params,
    constraints: detail ? (A.constraints || []).map((c) => `${c.id}: ${c.about}`) : (A.constraints || []).map((c) => c.id).join(', '),
    ...(detail ? {} : { detail: `art_asset {action:"options", archetype:"${A.id}", detail:true} says what each number and constraint means` }),
    ...(A.example ? { example: { action: 'design', name: `my_${A.id}`, archetype: A.id, choices: A.example, seed: 1 } } : {}),
    next: `art_asset {action:"design", name, archetype:"${A.id}", choices:{language, <slot>:<option>, <number>:<value>}, seed}: undecided REQUIRED choices are picked by the seed and listed`,
  };
}
