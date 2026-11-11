// Name matching. Names are asked for only where the brief dictates an exact one (`lid`, `magazine`,
// `gear_1` ...). Everything else is judged by geometry (checks.mjs), never by what a part is called.
//
// A dictated name resolves in two steps:
//   exact      the whole name, case-insensitive, `_` `-` `.` and space equivalent
//   near miss  a node that is clearly the same thing under another label: it contains all the words of the
//              dictated name as whole tokens (`crate_lid` for `lid`, `landing_gear_front` for `gear_1`), it
//              is a listed alias of the brief (`scope` for `optic`), a prefix of at least three letters
//              (`mag` for `magazine`) or one typo away (`magazin`). Never a substring: `solid_base` is not a
//              `lid`, `block` is not a `lock`.
// A near miss still has to pass the geometry checks; it only costs a small deduction (NEAR_FACTOR in score.mjs),
// so a careful asset with unconventional names is not scored as a failure.

/** Lower-case word tokens of a node name: "Latch_2" -> [latch]; "handleLeft" -> [handle, left]; "key07" -> [key]. */
export function tokens(name) {
  return String(name ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

export const canon = (s) => String(s ?? '').toLowerCase().replace(/[\s\-.]+/g, '_');
const stripped = (s) => canon(s).replace(/[0-9_]+/g, '');
const stem = (t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t);

function editDistanceAtMost1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1); // one substitution
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1); // one insertion / deletion
}

/** Is `candidate` a near miss for the dictated `want` (not equal to it)? */
export function nearName(candidate, want, aliases = []) {
  const ct = new Set(tokens(candidate).map(stem));
  const wt = tokens(want).map(stem);
  if (wt.length && wt.every((t) => ct.has(t))) return true;
  for (const a of aliases) {
    const at = tokens(a).map(stem);
    if (canon(a) === canon(candidate) || (at.length && at.every((t) => ct.has(t)))) return true;
  }
  const c = stripped(candidate), w = stripped(want);
  if (c.length >= 3 && w.length > c.length && w.startsWith(c)) return true;
  return c.length >= 4 && w.length >= 5 && editDistanceAtMost1(c, w); // short names (lid, lock) have too many neighbours
}

/**
 * Resolve the dictated names of a requirement against the node names of a model.
 * -> {hits:[{name, want, how:'exact'|'near'}], missing:[want]}  (one near-miss node per missing dictated name)
 */
export function resolveNames(spec, nodeNames) {
  const names = (spec.names || []).map(String);
  const aliases = spec.aliases || [];
  const list = nodeNames.map((n) => String(n ?? '').replace(/^socket_/, ''));
  const hits = [];
  const found = new Set();
  const used = new Set();
  for (const want of names) {
    for (const [i, n] of list.entries()) if (canon(n) === canon(want)) { hits.push({ name: n, i, want, how: 'exact' }); found.add(want); used.add(i); }
  }
  const missing = [];
  for (const want of names) {
    if (found.has(want)) continue;
    const i = list.findIndex((n, k) => !used.has(k) && nearName(n, want, aliases));
    if (i < 0) { missing.push(want); continue; }
    used.add(i); hits.push({ name: list[i], i, want, how: 'near' });
  }
  return { hits, missing };
}

/** A matcher over exact dictated names plus near misses: (nodeName) => boolean (used to find the door to open for the walk check). */
export function matcher(spec, allNames = []) {
  const { hits } = resolveNames(spec, allNames);
  const set = new Set(hits.map((h) => h.name));
  return (nodeName) => set.has(String(nodeName ?? '').replace(/^socket_/, ''));
}
