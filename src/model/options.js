// Unknown-option check shared by part builders (P1.4): the known options of a part type are the ones
// its usage signature (registry PART_DOCS), the common placement / material options (PART_COMMON) and
// the style tables (LENGTHS / NOT_LENGTH, kept complete by the static scan in test/style.test.js)
// name. A misspelt option is found by edit distance and named in the message. Part types opt in
// (loft v2, ribbon, hull v2 and its branches today); others can call checkOptions too.
import { LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON, ACTION_ARGS } from './style.js';

// options the build pipeline itself reads or adds on any part (placement, rig, walk tags, booleans)
const PIPELINE = ['type', 'name', 'id', 'parent', 'hidden', 'inside', 'tag', 'ctm_tag', 'room', 'walk', 'on_hull', 'boolean', 'target', 'boolean_method', 'notes', 'mirror', 'array', 'transform', 'rotate_about', 'pivot', 'cell', 'turn', 'rotate', 'scale', 'at'];
const CACHE = new Map();
const SAME = { tube: ['sweep'], sweep: ['tube'] };

/** Edit distance (Levenshtein) between two short strings. */
export function editDistance(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity);
  return d[m][n];
}
/** Option names written in a usage signature: `name?:`, `name:`, `name?,`, `name?)` ... */
function sigNames(sig) { return [...String(sig || '').matchAll(/(?:^|[\s,{(|])([a-z][a-z0-9_]*)\??\s*(?=[:,)|}]|\?)/g)].map((m) => m[1]); }

/** Known option names of a part type (cached; ns names another registry of types, such as the kit assemblies). docs: {PART_DOCS, PART_COMMON}. */
export function knownOptions(type, docs, ns = '') {
  if (CACHE.has(ns + type)) return CACHE.get(ns + type);
  const ts = [type, ...(SAME[type] || [])]; // tube and sweep are one builder: their tables and signatures are shared
  const s = new Set([...PIPELINE, ...NOT_LENGTH_COMMON, ...Object.keys(COMMON), ...sigNames(docs.PART_COMMON), ...ts.flatMap((t) => [...Object.keys(LENGTHS[t] || {}), ...(NOT_LENGTH[t] || []).map((k) => k.split('.')[0]), ...sigNames(docs.PART_DOCS[t])])]);
  CACHE.set(ns + type, s);
  return s;
}
/** Nearest known option (edit distance <= 2, or a prefix match), or null. */
export function nearestOption(key, known) {
  let best = null, bd = Infinity;
  for (const k of known) {
    const d = editDistance(key, k);
    // a tie goes to the option of the same length (sidez -> sides, not side)
    if (d < bd || (d === bd && best !== null && Math.abs(k.length - key.length) < Math.abs(best.length - key.length))) { bd = d; best = k; }
  }
  return bd <= Math.max(1, Math.min(2, Math.floor(key.length / 3))) ? best : null;
}
/**
 * Unknown options of part p (as type `type`) -> [{key, near}]. Keys starting with "_" are internal.
 * only: when set, report only keys whose nearest match is in this set (a typo of a new option on an
 * old part type, where unrelated unknown keys must stay silent).
 */
export function unknownOptions(p, type, docs, only = null) {
  const known = knownOptions(type, docs), out = [];
  for (const key of Object.keys(p)) {
    if (key.startsWith('_') || known.has(key)) continue;
    const near = nearestOption(key, known);
    if (only && !(near && only.has(near))) continue;
    out.push({ key, near });
  }
  return out;
}
/** Every option name any part type knows (an unknown key that another type uses is a warning, not a typo). */
export function anyTypeOption(key, docs, ns = '') {
  if (!CACHE.has(`*${ns}`)) {
    const s = new Set();
    for (const t of new Set([...Object.keys(LENGTHS), ...Object.keys(NOT_LENGTH), ...Object.keys(docs.PART_DOCS)])) for (const k of knownOptions(t, docs, ns)) s.add(k);
    CACHE.set(`*${ns}`, s);
  }
  return CACHE.get(`*${ns}`).has(key);
}
/**
 * The convention for a consumer that takes a free-form option object (a part builder, an op's args, a generator's
 * settings): a key the consumer reads is fine; a key another consumer reads (`elsewhere`) does nothing here, which is
 * a note; any other key is a typo, an error naming the nearest known option. Keys starting with "_" are internal.
 * known: Set of this consumer's keys; extra: a predicate for keys to skip. -> {typo, other} as [{key, near}]
 */
export function splitKeys(obj, known, elsewhere, extra = null) {
  const typo = [], other = [];
  for (const key of Object.keys(obj || {})) {
    if (key.startsWith('_') || known.has(key) || (extra && extra(key))) continue;
    (elsewhere(key) ? other : typo).push({ key, near: nearestOption(key, known) });
  }
  return { typo, other };
}
/** Notes for the keys of splitKeys().other: `option "points" does nothing on tube (did you mean ..?)`. */
export function ignoredNotes(list, what) {
  return list.map((x) => `option "${x.key}" does nothing on ${what}${x.near ? ` (did you mean "${x.near}"?)` : ''}`);
}
// ---------- op arguments (art_model export / preview) ----------
// Every key an op can be given is classified in style.js ACTION_ARGS (lengths, units, stored, self, not); the render
// ops share their camera / lighting keys with preview. A key of another op does nothing here (a note); a key no op
// knows is a typo (an error naming the nearest key). The args every call carries (action, source) are never keys.
const ARG_SHARED = { model_preview: ['model_render'] };
const ARG_CALL = new Set(['action', 'source', 'op']);
const ARG_EXTRA = { model_export: ['ctm', 'bump', 'collision', 'occluder', 'weapon', 'hold', 'r15', 'max_bones', 'lod_screen', 'lightmap', 'thickness', 'bake_ao'], model_preview: ['hold', 'weapon', 'carries'] }; // r15 / max_bones: the skinned export (skinops.js) reads them from the args it is handed;
function opKeys(op) {
  const t = ACTION_ARGS[op] || {};
  return [...Object.keys(t.lengths || {}), ...(t.stored || []), ...(t.units || []), ...(t.self || []), ...(t.not || [])];
}
/** Keys op reads: its ACTION_ARGS entry, the shared common args, and (preview) the render args. */
export function argKeys(op) {
  const key = `op:${op}`;
  if (!CACHE.has(key)) CACHE.set(key, new Set([...opKeys(op), ...(ACTION_ARGS._common?.not || []), ...(ARG_SHARED[op] || []).flatMap(opKeys), ...(ARG_EXTRA[op] || []), 'path']));
  return CACHE.get(key);
}
function anyArg() {
  if (!CACHE.has('op:*')) CACHE.set('op:*', new Set([...Object.keys(ACTION_ARGS).flatMap(opKeys), ...(ACTION_ARGS._common?.not || []), ...ARG_CALL, ...Object.values(ARG_EXTRA).flat()]));
  return CACHE.get('op:*');
}
/** Check the args of op: throws on a typo, returns notes for keys another op reads. */
export function checkOpArgs(op, a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return [];
  const known = argKeys(op), any = anyArg();
  const { typo, other } = splitKeys(a, known, (k) => any.has(k), (k) => ARG_CALL.has(k));
  if (typo.length) throw new Error(`${unknownMessage(typo, `art_model ${op.replace(/^model_/, '')}`)}. Options: art_help {topic:"3d"}`);
  return ignoredNotes(other, `art_model ${op.replace(/^model_/, '')}`);
}
/** Message for unknown options: "unknown option "sectons" (did you mean "sections"?)". */
export function unknownMessage(list, what) {
  return list.map((u) => `unknown option "${u.key}" on ${what}${u.near ? ` (did you mean "${u.near}"?)` : ''}`).join('; ');
}
