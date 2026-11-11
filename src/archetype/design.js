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
// - The recipe ({id, version, language, seed, choices, palette, resolved}) is stored on the model, so the
//   same recipe rebuilds the same bytes and vary can keep chosen traits.
import { getArchetype, archetypeIds } from './index.js';
import { LANGUAGES, LANGUAGE_IDS, rolePalette } from './languages.js';
import { Forms } from './forms.js';
import { solve, nearestValid } from './solver.js';
import { draw, seedFromName } from './rng.js';
import { nearestOption } from '../model/options.js';

/** Bumped when a change to the engine changes what a recipe builds (recipes record it). */
export const ENGINE_VERSION = 1;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const near = (x, list) => { const n = typeof x === 'string' ? nearestOption(x, new Set(list)) : null; return n ? ` (did you mean "${n}"?)` : ''; };
const unitOf = (A, p) => { const u = A.params[p].unit; return u === 'x length' || u === `x ${A.drive}` ? `x ${A.drive}` : u || ''; };
const fmtVal = (A, p, v) => { const u = unitOf(A, p); return `${r4(v)}${u === 'm' ? ' m' : u === 'deg' ? ' deg' : u && u !== 'count' ? ` ${u}` : ''}`; };
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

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
const compatWith = (A, s, a, picked) => Object.entries(picked).every(([t, b]) => t === s || typeof b !== 'string' || compatible(A, s, a, t, b));
/** Why option a of slot s does not go with option b of slot t, in words. */
function conflictText(A, s, a, t, b) {
  const oa = A.slots[s].options[a];
  if (oa.needs?.[t] && !oa.needs[t].includes(b)) return `${s} "${a}" needs ${t} ${oa.needs[t].join('|')}`;
  if (oa.excludes?.[t]?.includes(b)) return `${s} "${a}" does not go with ${t} "${b}"`;
  const ob = A.slots[t].options[b];
  if (ob.needs?.[s]) return `${t} "${b}" needs ${s} ${ob.needs[s].join('|')}`;
  return `${t} "${b}" does not go with ${s} "${a}"`;
}

/** The agent's choices, checked: -> {language|null, slots:{s: option | {kinds?, kind?, count?}}, params:{p: n}} */
export function readChoices(A, choices) {
  if (choices === undefined || choices === null) choices = {};
  if (!isObj(choices)) throw new Error(`design: choices must be an object {language, <slot>: option, <param>: number} (art_asset {action:"options", archetype:"${A.id}"} lists them)`);
  const known = ['language', ...Object.keys(A.slots), ...Object.keys(A.params)];
  const out = { language: null, slots: {}, params: {} };
  for (const [k, v] of Object.entries(choices)) {
    if (v === undefined || v === null) continue;
    if (!known.includes(k)) throw new Error(`design ${A.id}: unknown choice "${k}"${near(k, known)} (choices: language, ${Object.keys(A.slots).join(', ')}; numbers: ${Object.keys(A.params).join(', ')})`);
    if (k === 'language') {
      if (!LANGUAGE_IDS.includes(v)) throw new Error(`design: unknown language ${JSON.stringify(v)}${near(v, LANGUAGE_IDS)} (languages: ${LANGUAGE_IDS.join(', ')})`);
      out.language = v;
    } else if (A.slots[k]) {
      const S = A.slots[k], opts = Object.keys(S.options);
      const opt = (x) => { if (!S.options[x]) throw new Error(`design ${A.id}: ${k} has no option ${JSON.stringify(x)}${near(x, opts)} (${k}: ${opts.join('|')})`); return x; };
      if (!S.repeat) { out.slots[k] = opt(v); continue; }
      const [lo, hi] = S.repeat;
      const cnt = (n) => { if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`design ${A.id}: ${k} count must be a whole number ${lo}..${hi} (got ${JSON.stringify(n)})`); return n; };
      if (typeof v === 'number') out.slots[k] = { count: cnt(v) };
      else if (typeof v === 'string') out.slots[k] = { kind: opt(v) };
      else if (Array.isArray(v)) { cnt(v.length); out.slots[k] = { kinds: v.map(opt) }; }
      else if (isObj(v)) {
        for (const x of Object.keys(v)) if (!['kind', 'count'].includes(x)) throw new Error(`design ${A.id}: ${k} takes {kind, count} (got "${x}")`);
        out.slots[k] = { ...(v.kind !== undefined ? { kind: opt(v.kind) } : {}), ...(v.count !== undefined ? { count: cnt(v.count) } : {}) };
      } else throw new Error(`design ${A.id}: ${k} is a count, an option, a list of options or {kind, count} (options: ${opts.join('|')}, ${lo}..${hi} of them)`);
    } else {
      const spec = A.params[k];
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`design ${A.id}: ${k} must be a number ${spec.min}..${spec.max} ${unitOf(A, k)}`);
      if (v < spec.min || v > spec.max) throw new Error(`design ${A.id}: ${k} ${v} is outside ${spec.min}..${spec.max} ${unitOf(A, k)}${spec.about ? ` (${spec.about})` : ''}: nearest valid ${v < spec.min ? spec.min : spec.max}`);
      out.params[k] = spec.step ? Math.round(v / spec.step) * spec.step : v;
    }
  }
  // agent choices that cannot go together
  const fixed = Object.entries(out.slots).filter(([, v]) => typeof v === 'string');
  for (let i = 0; i < fixed.length; i++) for (let j = i + 1; j < fixed.length; j++) {
    const [s, a] = fixed[i], [t, b] = fixed[j];
    if (!compatible(A, s, a, t, b)) {
      const okA = Object.keys(A.slots[s].options).filter((x) => compatible(A, s, x, t, b)), okB = Object.keys(A.slots[t].options).filter((x) => compatible(A, t, x, s, a));
      throw new Error(`design ${A.id}: ${conflictText(A, s, a, t, b)}. Fix: ${okA.length ? `${s} ${okA.join('|')}` : ''}${okA.length && okB.length ? ', or ' : ''}${okB.length ? `${t} ${okB.join('|')}` : ''}`);
    }
  }
  return out;
}

/** Spread a draw toward the ends of a range (silhouette-level differences, not jitter). */
const spread = (u) => { const t = 2 * u - 1; return 0.5 + 0.5 * Math.sign(t) * Math.abs(t) ** 0.65; };

/** Resolve every decision: -> {ch, P, by:{slot|param|language: "you"|"seed"}} */
function resolve(A, C, seed, force = {}) {
  const ch = {}, by = {};
  ch.language = C.language ?? LANGUAGE_IDS[Math.floor(draw(seed, 'language') * LANGUAGE_IDS.length)];
  by.language = C.language ? 'you' : 'seed';
  const picked = Object.fromEntries(Object.entries(C.slots).filter(([, v]) => typeof v === 'string'));
  let X = Math.abs(Math.trunc(seed)), radix = 0;
  for (const [s, S] of Object.entries(A.slots)) {
    if (S.repeat) continue;
    if (picked[s]) { ch[s] = picked[s]; by[s] = 'you'; continue; }
    const alts = Object.keys(S.options).filter((a) => compatWith(A, s, a, picked));
    if (!alts.length) throw new Error(`design ${A.id}: no ${s} option goes with your other choices (${Object.entries(picked).map(([t, b]) => `${t} "${b}"`).join(', ')}): change one of them`);
    let i;
    if (radix < 2) { i = X % alts.length; X = Math.floor(X / alts.length); radix++; } else i = Math.floor(draw(seed, `slot:${s}`) * alts.length);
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
    let v = spec.min + (spec.max - spec.min) * spread(draw(seed, `param:${p}`));
    if (spec.step) v = spec.min + Math.round((v - spec.min) / spec.step) * spec.step;
    P[p] = Math.round(v * 1e6) / 1e6; by[p] = 'seed';
  }
  return { ch, P, by };
}

/** Solve the proportions for resolved choices. -> {P, moved, failures, constraints} */
function solveFor(A, ch, P, fixed) {
  const constraints = (A.constraints || []).filter((c) => !c.when || c.when(ch));
  const layout = (Q) => A.layout(Q, ch);
  const r = solve({ params: A.params, P0: P, fixed, constraints, layout });
  return { ...r, constraints, layout };
}

/** The error for constraints that cannot be met: names the measure, the agent's choices it rests on, nearest valid values. */
function failureError(A, C, ch, sol, fixed, seed) {
  const f = sol.failures[0], c = sol.constraints.find((x) => x.id === f.id);
  const unit = f.unit === 'm' ? ' m' : f.unit === 'deg' ? ' deg' : f.unit ? ` ${f.unit}` : '';
  const need = Number.isFinite(f.max) && f.min > -Infinity && f.min > 0 ? `${r4(f.min)}-${r4(f.max)}${unit}` : Number.isFinite(f.max) ? `at most ${r4(f.max)}${unit}` : `at least ${r4(f.min)}${unit}`;
  const mine = (c.free || []).filter((p) => fixed.has(p));
  const fixes = [];
  for (const p of mine) {
    // (other failing constraints that rest on seed picks are left out: the seed re-picks once this one holds)
    const others = new Set(sol.failures.map((x) => x.id).filter((id) => id !== c.id));
    let v = nearestValid({ params: A.params, P: sol.P, fixed, constraints: sol.constraints.filter((x) => !others.has(x.id)), layout: sol.layout }, p);
    if (v !== null) v = Math.min(A.params[p].max, Math.max(A.params[p].min, (v > sol.P[p] ? Math.ceil : Math.floor)(v * 1e4) / 1e4)); // rounded away from yours, so it really works
    if (v !== null) fixes.push(`${p} ${fmtVal(A, p, v)} (yours: ${fmtVal(A, p, sol.P[p])})`);
  }
  // other options of the agent's own slot choices that make it work
  for (const s of c.slots || []) {
    if (typeof C.slots[s] !== 'string') continue;
    const ok = Object.keys(A.slots[s].options).filter((o) => o !== C.slots[s]).filter((o) => {
      try { const C2 = { ...C, slots: { ...C.slots, [s]: o } }; const R = resolve(A, C2, seed); return !solveFor(A, R.ch, R.P, fixed).failures.some((x) => x.id === c.id); } catch { return false; }
    });
    if (ok.length) fixes.push(`${s} ${ok.join('|')} (yours: ${C.slots[s]})`);
  }
  // fewer of a repeatable slot the agent filled
  for (const s of c.slots || []) {
    const v = C.slots[s];
    if (!A.slots[s].repeat || !v || typeof v !== 'object') continue;
    const n = v.kinds ? v.kinds.length : v.count;
    if (n === undefined) continue;
    for (let k = n - 1; k >= A.slots[s].repeat[0]; k--) {
      const C2 = { ...C, slots: { ...C.slots, [s]: v.kinds ? { kinds: v.kinds.slice(0, k) } : { ...v, count: k } } };
      try { const R = resolve(A, C2, seed); if (!solveFor(A, R.ch, R.P, fixed).failures.some((x) => x.id === c.id)) { fixes.push(`${s} ${k} or fewer (yours: ${n}${v.kinds ? `; keep the first ${k}` : ''})`); break; } } catch { /* try fewer */ }
    }
  }
  const yours = [...(c.slots || []).filter((s) => typeof C.slots[s] === 'string').map((s) => `${s} "${C.slots[s]}"`), ...mine.map((p) => `${p} ${fmtVal(A, p, sol.P[p])}`)];
  return new Error(`design ${A.id}: ${f.id} cannot be met: ${c.about}: ${r4(f.value)}${unit}, needs ${need}${yours.length ? `; it rests on your ${yours.join(', ')}` : ''}. Fix: ${fixes.length ? fixes.join('; or ') : 'leave the numbers out so the solver sets them'}${fixes.length && mine.length ? '; or leave those numbers out so the solver sets them' : ''}.`);
}

/**
 * Design one model. a: {archetype, choices?, seed?, strict?, palette?, name}. -> {def, report}
 * report: {archetype, language, seed, by, undecided:{slot:{options, picked}}, moved, params, forms}
 */
export function designModel(a) {
  const A = getArchetype(a.archetype);
  const C = readChoices(A, a.choices);
  const seed = a.seed ?? seedFromName(a.name || A.id);
  if (!Number.isInteger(seed) || seed < 0) throw new Error(`design: seed must be a whole number >= 0 (got ${JSON.stringify(a.seed)})`);
  const palette = a.palette ? rolePalette(a.palette) && a.palette : null;
  const undecided = {};
  if (!C.language) undecided.language = { options: LANGUAGE_IDS };
  for (const [s, S] of Object.entries(A.slots)) if (S.decide === 'required' && C.slots[s] === undefined) undecided[s] = { options: Object.keys(S.options) };
  if (a.strict && Object.keys(undecided).length) {
    throw new Error(`design ${A.id}: strict:true and undecided: ${Object.entries(undecided).map(([s, u]) => `${s} (${u.options.join('|')})`).join('; ')}. Choose them in choices, or leave strict out and the seed picks (listed in the reply).`);
  }
  const fixed = new Set(Object.keys(C.params));
  let R = resolve(A, C, seed), sol = solveFor(A, R.ch, R.P, fixed);
  // a combination the SEED picked that cannot be met: try the other options of the seed-picked slots the
  // failing constraint rests on (fixed order, so still deterministic); the agent's own choices never change
  const adjusted = [];
  for (let tries = 0; sol.failures.length && tries < 6; tries++) {
    const c = sol.constraints.find((x) => x.id === sol.failures[0].id);
    let fixedUp = null;
    for (const s of (c.slots || []).filter((x) => R.by[x] === 'seed' && !A.slots[x].repeat)) {
      for (const o of Object.keys(A.slots[s].options)) {
        if (o === R.ch[s]) continue;
        const force = { ...Object.fromEntries(adjusted.map((x) => [x.slot, x.to])), [s]: o };
        const R2 = resolve(A, C, seed, force);
        if (R2.ch[s] !== o) continue;
        const sol2 = solveFor(A, R2.ch, R2.P, fixed);
        if (sol2.failures.length < sol.failures.length || !sol2.failures.some((f) => f.id === c.id)) { fixedUp = { R: R2, sol: sol2, slot: s, from: R.ch[s], to: o, for: c.id }; break; }
      }
      if (fixedUp) break;
    }
    if (!fixedUp) break;
    adjusted.push({ slot: fixedUp.slot, from: fixedUp.from, to: fixedUp.to, for: fixedUp.for });
    R = fixedUp.R; sol = fixedUp.sol;
  }
  if (sol.failures.length) throw failureError(A, C, R.ch, sol, fixed, seed);
  for (const s of Object.keys(undecided)) undecided[s].picked = R.ch[s];
  const F = new Forms({ language: R.ch.language, palette, cls: A.class });
  const L = sol.layout(sol.P);
  A.build(F, sol.P, R.ch, L);
  const resolved = { slots: Object.fromEntries(Object.keys(A.slots).map((s) => [s, R.ch[s]])), params: Object.fromEntries(Object.entries(sol.P).map(([k, v]) => [k, r4(v)])) };
  const recipe = { id: A.id, version: A.version, engine: ENGINE_VERSION, language: R.ch.language, seed, choices: a.choices ? JSON.parse(JSON.stringify(a.choices)) : {}, ...(palette ? { palette } : {}), resolved };
  const def = {
    name: a.name, style: 'smooth', class: A.class, origin: 'bottom', parts: F.parts,
    ...(Object.keys(F.sockets).length ? { sockets: F.sockets } : {}),
    notes: `${A.id} archetype, ${R.ch.language} language, seed ${seed}: a starting point to edit freely (art_model update by part name); art_asset vary {name} makes siblings.`,
    archetype: recipe,
  };
  return { def, report: { archetype: A.id, language: R.ch.language, seed, by: R.by, undecided, ...(adjusted.length ? { adjusted } : {}), moved: sol.moved.map((m) => ({ ...m, from: r4(m.from), to: r4(m.to), unit: unitOf(A, m.param) })), params: resolved.params, slots: resolved.slots, forms: F.stats } };
}

/**
 * Choices for a sibling of a recipe that keeps the named traits (slot, param, "language", "palette",
 * "proportions" = every param); everything else is free. keep default: the agent's own choices.
 */
export function keptChoices(recipe, keep) {
  const A = getArchetype(recipe.id);
  const names = ['language', 'palette', 'proportions', ...Object.keys(A.slots), ...Object.keys(A.params)];
  const list = keep ?? Object.keys(recipe.choices || {});
  if (!Array.isArray(list) || list.some((k) => typeof k !== 'string')) throw new Error('vary: keep must be a list of trait names (slots, params, "language", "palette", "proportions")');
  for (const k of list) if (!names.includes(k)) throw new Error(`vary: unknown trait "${k}" to keep${near(k, names)} (traits: ${names.join(', ')})`);
  const choices = {};
  for (const k of list) {
    if (k === 'language') choices.language = recipe.language;
    else if (k === 'proportions') for (const p of Object.keys(A.params)) choices[p] = recipe.resolved.params[p];
    else if (A.slots[k]) { const v = recipe.resolved.slots[k]; choices[k] = Array.isArray(v) ? [...v] : v; }
    else if (A.params[k]) choices[k] = recipe.resolved.params[k];
  }
  return { choices, palette: list.includes('palette') || recipe.palette ? recipe.palette ?? null : null, keep: list };
}

/** Compact menu of an archetype (options {archetype}), or the list of archetypes. */
export function optionsOf(id) {
  if (id === undefined || id === null) return { archetypes: archetypeIds().map((k) => { const A = getArchetype(k); return { id: k, about: A.about, class: A.class }; }), languages: Object.fromEntries(LANGUAGE_IDS.map((l) => [l, LANGUAGES[l].about])), next: 'art_asset {action:"options", archetype:"<id>"} lists its slots' };
  const A = getArchetype(id);
  const slots = {};
  for (const [s, S] of Object.entries(A.slots)) {
    const opts = Object.entries(S.options).map(([o, v]) => `${o}${v.about ? `: ${v.about}` : ''}${v.needs ? ` (needs ${Object.entries(v.needs).map(([t, l]) => `${t} ${l.join('|')}`).join(', ')})` : ''}`);
    slots[s] = `${S.decide === 'required' ? 'REQUIRED' : 'free'}${S.repeat ? `, ${S.repeat[0]}-${S.repeat[1]} of them (a count, an option, or a list)` : ''}${S.about ? ` - ${S.about}` : ''}: ${opts.join('; ')}`;
  }
  const params = Object.fromEntries(Object.entries(A.params).map(([p, s]) => [p, `${s.min}-${s.max} ${unitOf(A, p)}${s.about ? ` (${s.about})` : ''}`]));
  return {
    archetype: A.id, about: A.about, class: A.class, style: 'smooth (metres)',
    language: `REQUIRED: ${LANGUAGE_IDS.map((l) => `${l}: ${LANGUAGES[l].about}`).join('; ')}`,
    slots, numbers: params,
    constraints: (A.constraints || []).map((c) => `${c.id}: ${c.about}`),
    ...(A.example ? { example: { action: 'design', name: `my_${A.id}`, archetype: A.id, choices: A.example, seed: 1 } } : {}),
    next: `art_asset {action:"design", name, archetype:"${A.id}", choices:{language, <slot>:<option>, <number>:<value>}, seed}: undecided REQUIRED choices are picked by the seed and listed`,
  };
}
