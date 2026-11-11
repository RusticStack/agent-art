// Unknown-option check shared by part builders (P1.4): the known options of a part type are the ones
// its usage signature (registry PART_DOCS), the common placement / material options (PART_COMMON) and
// the style tables (LENGTHS / NOT_LENGTH, kept complete by the static scan in test/style.test.js)
// name. A misspelt option is found by edit distance and named in the message. Part types opt in
// (loft v2, ribbon, hull v2 and its branches today); others can call checkOptions too.
import { LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON } from './style.js';

// options the build pipeline itself reads or adds on any part (placement, rig, walk tags, booleans)
const PIPELINE = ['type', 'name', 'id', 'parent', 'hidden', 'inside', 'tag', 'ctm_tag', 'room', 'walk', 'on_hull', 'boolean', 'target', 'boolean_method', 'notes', 'mirror', 'array', 'transform', 'rotate_about', 'pivot', 'cell', 'turn', 'rotate', 'scale', 'at'];
const CACHE = new Map();

/** Edit distance (Levenshtein) between two short strings. */
export function editDistance(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity);
  return d[m][n];
}
/** Option names written in a usage signature: `name?:`, `name:`, `name?,`, `name?)` ... */
function sigNames(sig) { return [...String(sig || '').matchAll(/(?:^|[\s,{(|])([a-z][a-z0-9_]*)\??\s*(?=[:,)|}]|\?)/g)].map((m) => m[1]); }

/** Known option names of a part type (cached). docs: {PART_DOCS, PART_COMMON}. */
export function knownOptions(type, docs) {
  if (CACHE.has(type)) return CACHE.get(type);
  const s = new Set([...PIPELINE, ...NOT_LENGTH_COMMON, ...Object.keys(COMMON), ...Object.keys(LENGTHS[type] || {}), ...(NOT_LENGTH[type] || []).map((k) => k.split('.')[0]), ...sigNames(docs.PART_DOCS[type]), ...sigNames(docs.PART_COMMON)]);
  CACHE.set(type, s);
  return s;
}
/** Nearest known option (edit distance <= 2, or a prefix match), or null. */
export function nearestOption(key, known) {
  let best = null, bd = Infinity;
  for (const k of known) { const d = editDistance(key, k); if (d < bd) { bd = d; best = k; } }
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
export function anyTypeOption(key, docs) {
  if (!CACHE.has('*')) {
    const s = new Set();
    for (const t of new Set([...Object.keys(LENGTHS), ...Object.keys(NOT_LENGTH), ...Object.keys(docs.PART_DOCS)])) for (const k of knownOptions(t, docs)) s.add(k);
    CACHE.set('*', s);
  }
  return CACHE.get('*').has(key);
}
/** Message for unknown options: "unknown option "sectons" (did you mean "sections"?)". */
export function unknownMessage(list, what) {
  return list.map((u) => `unknown option "${u.key}" on ${what}${u.near ? ` (did you mean "${u.near}"?)` : ''}`).join('; ');
}
