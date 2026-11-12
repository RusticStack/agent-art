// Archetype registry (A1). An archetype is DATA plus small functions; families (A2 weapons, A3 props,
// V2 ships, E5 set dressing) each add files under src/archetype/families/ and one line in FAMILIES below.
//
// defineArchetype({
//   id, version, about, class,                      // art_model asset class of the output (bevel floor, critique)
//   classes?: [class, ..],                          // every class it must pass the critique in (default [class])
//   drive: "length",                                // the driving dimension (a param with unit "m")
//   slots: {<slot>: {decide:"required"|"free", about, options:{<alt>: about | {about, needs?:{<slot>:[alts]},
//            excludes?:{<slot>:[alts]}, sub?:{archetype, socket, drive(P, X)}}}, optional?:true (adds
//            "none"), repeat?:[min, max] (a list / count)}},
//   params: {<id>: {min, max, unit:"m"|"deg"|"x <drive>"|"count"|"ratio", step?, about}},   // "x <drive>" =
//            a fraction of the driving dimension; the seed spreads free params over the whole range
//   constraints: [{id, kind, about, when?(ch), free:[params], slots?:[slots], ...}] (solver.js kinds),
//   layout(P, ch) -> {anchors, boxes, normals, com, support, sockets?, ...anything build needs},
//   build(F, P, ch, L) -> void (adds parts and sockets through the form kit F, forms.js),
//   plug?: {type, anchor, look, up}  (a sub-assembly: how it plugs into a host socket, subs.js),
//   calm?: {<slot>: {<option>: <option>}}  (swaps the style fit may make to a SEED pick when a styled project's
//                                     detail limit needs fewer, larger parts: rack feet -> skids; an agent's
//                                     own choice is never swapped, the reply's fit names each swap)
//   standalone?: false               (a sub-assembly that is only ever part of another design: not listed
//                                     by options as a choice of its own, and design refuses it alone)
//   example: {choices} (shown by options; must design)
// })
// Slot order matters: the first free slots get the seed's most visible variation (silhouette first).
// A definition is checked when it is registered: field types, units, ranges, slot references, constraint
// fields, then a dry run: the layout and the build for the example and for every option of every slot,
// measuring every active constraint. A mistake fails here, naming the archetype ("archetype <id>
// (definition): ..."), never later as an internal error in an agent's design.
import { KINDS, measure } from './solver.js';
import { nearestOption } from '../model/options.js';
import { CLASSES } from '../model/style.js';
import { LANGUAGE_IDS } from './languages.js';
import { Forms } from './forms.js';
import { placeSubs, subSlots } from './subs.js';
import powerCell from './families/power_cell.js';
import handheld from './families/handheld.js';
import rack from './families/rack.js';
import { ATTACHMENTS } from './families/weapon_attachments.js';
import { WEAPONS } from './families/weapons.js';

const REG = new Map();
const ID_RE = /^[a-z][a-z0-9_]{1,40}$/;
const UNITS = ['m', 'deg', 'ratio', 'count'];
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

/**
 * Validate and register an archetype definition; returns it (normalised). Throws on a malformed definition,
 * every problem found at once. opts.engine: also critique the example now (else before its first design).
 */
export function defineArchetype(A, { engine = null } = {}) {
  const problems = [];
  const bad = (m) => problems.push(m);
  const fail = () => { if (problems.length) throw new Error(`archetype ${A && A.id} (definition): ${problems.join('; ')}`); };
  if (!A || !ID_RE.test(A.id || '')) throw new Error(`archetype ${A && A.id} (definition): id must be lower_snake_case`);
  if (REG.has(A.id)) bad('defined twice');
  for (const k of ['about', 'class', 'drive']) if (typeof A[k] !== 'string') bad(`${k} must be a string`);
  if (typeof A.layout !== 'function' || typeof A.build !== 'function') bad('layout and build must be functions');
  if (typeof A.class === 'string' && !CLASSES[A.class]) bad(`class "${A.class}" is unknown${near(A.class, Object.keys(CLASSES))} (classes: ${Object.keys(CLASSES).join(', ')})`);
  const classes = A.classes ?? [A.class];
  if (!Array.isArray(classes) || !classes.length) bad('classes must be a list of asset classes');
  else for (const c of classes) if (!CLASSES[c]) bad(`classes: "${c}" is unknown${near(c, Object.keys(CLASSES))}`);
  if (!isObj(A.params)) { bad('params must be an object'); fail(); }
  if (!A.params[A.drive] || A.params[A.drive].unit !== 'm') bad(`the driving dimension "${A.drive}" must be a param with unit "m"`);
  const slots = {};
  for (const [s, spec] of Object.entries(A.slots || {})) {
    if (!ID_RE.test(s)) bad(`slot "${s}": lower_snake_case`);
    if (!['required', 'free'].includes(spec.decide)) bad(`slot ${s}: decide must be "required" or "free" (got ${JSON.stringify(spec.decide)})`);
    const options = {};
    for (const [o, v] of Object.entries(spec.options || {})) options[o] = typeof v === 'string' ? { about: v } : { ...v };
    if (spec.optional) options.none = options.none || { about: 'left out' };
    if (spec.repeat ? Object.keys(options).length < 1 : Object.keys(options).length < 2) bad(`slot ${s}: ${spec.repeat ? 'at least one option' : 'at least two options'}`);
    if (spec.repeat && !(Array.isArray(spec.repeat) && spec.repeat.length === 2 && spec.repeat[0] >= 0 && spec.repeat[1] >= spec.repeat[0])) bad(`slot ${s}: repeat must be [min, max]`);
    for (const [o, v] of Object.entries(options)) if (v.sub) {
      if (!REG.has(v.sub.archetype)) bad(`slot ${s} option ${o}: sub archetype "${v.sub.archetype}" is not registered (register it first)`);
      else if (!REG.get(v.sub.archetype).plug) bad(`slot ${s} option ${o}: "${v.sub.archetype}" has no plug (a sub-assembly needs plug {type, anchor, look, up})`);
      if (typeof v.sub.socket !== 'string') bad(`slot ${s} option ${o}: sub needs socket (the host layout's socket name)`);
      if (v.sub.choices !== undefined && REG.has(v.sub.archetype)) for (const [cs, co] of Object.entries(v.sub.choices)) if (!REG.get(v.sub.archetype).slots[cs]?.options?.[co]) bad(`slot ${s} option ${o}: sub.choices ${cs} "${co}" is not an option of ${v.sub.archetype}`);
      if (v.sub.drive !== undefined && typeof v.sub.drive !== 'function') bad(`slot ${s} option ${o}: sub.drive must be a function (P, X) -> {param: value}`);
    }
    slots[s] = { ...spec, options };
  }
  for (const [s, spec] of Object.entries(slots)) for (const [o, alt] of Object.entries(spec.options)) for (const rel of ['needs', 'excludes']) for (const [t, list] of Object.entries(alt[rel] || {})) {
    if (!slots[t]) { bad(`slot ${s} option ${o}: ${rel} names no slot "${t}"`); continue; }
    for (const x of list) if (!slots[t].options[x]) bad(`slot ${s} option ${o}: ${rel} ${t} has no option "${x}"`);
  }
  const xDrive = `x ${A.drive}`;
  for (const [p, spec] of Object.entries(A.params)) {
    if (!isObj(spec) || !(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.max >= spec.min)) { bad(`param ${p}: needs numbers min <= max`); continue; }
    if (!UNITS.includes(spec.unit) && spec.unit !== xDrive) bad(`param ${p}: unit ${JSON.stringify(spec.unit)} is not one of ${[...UNITS, xDrive].join(', ')}${typeof spec.unit === 'string' && /^x /.test(spec.unit) ? ` ("x <drive>" must name the driving dimension "${A.drive}")` : spec.unit === 'cm' || spec.unit === 'mm' ? ' (write metres: unit "m")' : ''}`);
    if (slots[p]) bad(`param ${p} has the name of a slot`);
  }
  for (const c of A.constraints || []) {
    const id = c?.id ?? '(no id)';
    if (typeof c?.id !== 'string') bad('a constraint without id');
    if (!KINDS.includes(c?.kind)) bad(`constraint ${id}: kind ${JSON.stringify(c?.kind)}${near(c?.kind, KINDS)} (kinds: ${KINDS.join(', ')})`);
    if (typeof c?.about !== 'string' || !c.about) bad(`constraint ${id}: about (what it checks, in words: agents read it)`);
    if (!Array.isArray(c?.free) || !c.free.length) bad(`constraint ${id}: free (the params the solver may move for it)`);
    for (const p of c?.free || []) if (!A.params[p]) bad(`constraint ${id}: free names no param "${p}"`);
    for (const s of c?.slots || []) if (!slots[s]) bad(`constraint ${id}: slots names no slot "${s}"`);
    if (c?.kind === 'value' && typeof c.value !== 'function') bad(`constraint ${id}: kind value needs value(layout, params) -> number`);
    if (c?.when !== undefined && typeof c.when !== 'function') bad(`constraint ${id}: when must be a function (choices) -> boolean`);
  }
  if (slots.language || A.params.language) bad('"language" is reserved');
  if (A.plug && !(typeof A.plug.type === 'string' && typeof A.plug.anchor === 'string' && Array.isArray(A.plug.look) && Array.isArray(A.plug.up))) bad('plug must be {type, anchor, look:[x,y,z], up:[x,y,z]}');
  fail();
  const out = { version: 1, constraints: [], example: null, ...A, classes, slots };
  dryRun(out, bad);
  fail();
  REG.set(A.id, out);
  // the example must pass the critique in every class: now when an engine is at hand, else before the
  // first design of it (ops.js); a failure is the author's, worded as a definition error
  if (engine && JUDGE) { try { JUDGE(engine, out); } catch (e) { REG.delete(A.id); throw e; } }
  return out;
}
let JUDGE = null;
/** The example critique (set by ops.js when the engine loads): (engine, A) -> void, throws a definition error. */
export function setExampleJudge(fn) { JUDGE = fn; }
function near(x, list) { const n = typeof x === 'string' ? nearestOption(x, new Set(list)) : null; return n ? ` (did you mean "${n}"?)` : ''; }

/** Layout and build every option once (and the example), measuring the active constraints; problems go to bad. */
function dryRun(A, bad) {
  const P = Object.fromEntries(Object.entries(A.params).map(([p, s]) => [p, s.step ? s.min : (s.min + s.max) / 2]));
  const first = {};
  for (const [s, S] of Object.entries(A.slots)) first[s] = S.repeat ? Array.from({ length: Math.max(1, S.repeat[0]) }, () => Object.keys(S.options)[0]) : Object.keys(S.options)[0];
  const ok = (ch) => Object.entries(A.slots).every(([s, S]) => S.repeat || Object.entries(ch).every(([t, b]) => {
    if (t === s || typeof b !== 'string' || t === 'language') return true;
    const oa = S.options[ch[s]];
    return !(oa?.needs?.[t] && !oa.needs[t].includes(b)) && !oa?.excludes?.[t]?.includes(b);
  }));
  const ex = A.example ? { ...first } : null;
  if (A.example) {
    for (const [k, v] of Object.entries(A.example)) {
      if (k === 'language') { if (!LANGUAGE_IDS.includes(v)) bad(`example: language "${v}" is unknown`); continue; }
      if (A.slots[k]) { const S = A.slots[k], vs = Array.isArray(v) ? v : [v]; for (const x of vs) if (typeof x === 'string' && !S.options[x]) bad(`example: ${k} has no option "${x}"`); ex[k] = S.repeat && !Array.isArray(v) ? (typeof v === 'number' ? Array(v).fill(Object.keys(S.options)[0]) : [v]) : v; }
      else if (A.params[k]) P[k] = v;
      else bad(`example: "${k}" is neither a slot, a param nor language`);
    }
  }
  const combos = ex ? [{ ...ex, language: A.example.language ?? LANGUAGE_IDS[0], _what: 'the example' }] : [];
  for (const [s, S] of Object.entries(A.slots)) for (const o of Object.keys(S.options)) {
    const base = ex ?? first;
    // a compatible base for this option: try the base, then each first-compatible option per slot
    let ch = { ...base, [s]: S.repeat ? Array(Math.max(1, S.repeat[1])).fill(o) : o, language: LANGUAGE_IDS[combos.length % LANGUAGE_IDS.length], _what: `${s} "${o}"` };
    if (!S.repeat && !ok(ch)) for (const [t, T] of Object.entries(A.slots)) if (t !== s && !T.repeat) for (const x of Object.keys(T.options)) { const c2 = { ...ch, [t]: x }; if (ok(c2)) { ch = c2; break; } }
    if (S.repeat || ok(ch)) combos.push(ch);
  }
  for (const ch0 of combos) {
    const { _what, ...ch } = ch0;
    const where = `dry run (${_what}, numbers mid-range)`;
    let X;
    try {
      X = A.layout(P, ch);
      if (!isObj(X)) throw new Error('layout must return an object');
      const subs = {};
      for (const { slot, spec } of subSlots(A, ch)) { const B = REG.get(spec.archetype); if (!B) continue; subs[slot] = { A: B, ch: { ...firstChoices(B), ...(spec.choices || {}), language: ch.language }, P: midParams(B) }; }
      placeSubs(A, P, ch, X, subs, (id) => REG.get(id));
    } catch (e) { bad(`${where}: the layout failed: ${e.message}`); continue; }
    for (const c of A.constraints) {
      if (c.when && !c.when(ch)) continue;
      try { const m = measure(c, X, P); if (!Number.isFinite(m.value)) bad(`${where}: constraint ${c.id} measures ${m.value}`); } catch (e) { bad(`${where}: constraint ${c.id}: ${e.message}`); }
    }
    try {
      const F = new Forms({ language: ch.language, cls: A.class, classes: A.classes });
      A.build(F, P, ch, X);
      if (typeof A.finish === 'function') A.finish(F, P, ch, X);
      if (!F.parts.length) bad(`${where}: the build made no parts`);
      for (const p of F.parts) if (JSON.stringify(p).includes('null')) { bad(`${where}: part "${p.name}" has a missing number (NaN or null)`); break; }
    } catch (e) { bad(`${where}: the build failed: ${e.message}`); }
  }
}
const firstChoices = (B) => Object.fromEntries(Object.entries(B.slots).map(([s, S]) => [s, S.repeat ? [] : Object.keys(S.options)[0]]));
const midParams = (B) => Object.fromEntries(Object.entries(B.params).map(([p, s]) => [p, (s.min + s.max) / 2]));

/** The archetype with this id; unknown ids fail with the list and the nearest name. */
export function getArchetype(id) {
  if (REG.has(id)) return REG.get(id);
  const n = typeof id === 'string' ? nearestOption(id, new Set(REG.keys())) : null;
  throw new Error(`unknown archetype ${JSON.stringify(id)}${n ? ` (did you mean "${n}"?)` : ''} (archetypes: ${[...REG.keys()].join(', ')}; art_asset {action:"options"} lists them)`);
}
export function archetypeIds() { return [...REG.keys()]; }

// the reference families (A1). A2 / A3 / V2 / E5 add theirs here, one line each (a sub-assembly before its hosts).
export const FAMILIES = [powerCell, handheld, rack, ...ATTACHMENTS, ...WEAPONS];
for (const f of FAMILIES) defineArchetype(f);
