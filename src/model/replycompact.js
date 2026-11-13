// X10: short replies. A patch reply lists only what changed plus a summary of the rest; identical warnings are grouped
// once with the ids; reply:"full" on the call gives everything. Weak models pay for every byte they read.

/** Short stable hash of a string (FNV-1a, 32 bit, hex). */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
const SKIP = new Set(['polys', 'ridges', 'topo', 'tris', 'toneN', 'faceted', 'capped']);
/** Per built form mass: a signature of its geometry (point positions of every face) and its fields. -> Map(id -> hash). */
export function formSignatures(built) {
  const out = new Map();
  for (const m of built.masses || []) {
    let fields = '';
    try { fields = JSON.stringify(Object.fromEntries(Object.entries(m).filter(([k]) => !SKIP.has(k)))); } catch { fields = `unhashable ${m.id}`; }
    const geo = (m.polys || []).map((p) => `${p.mat ?? ''}:${p.ids.map((id) => (built.P.get(id) || []).map((v) => Math.round(v * 1e5)).join(',')).join(';')}`).join('|');
    out.set(m.id, hash32(`${fields}#${geo}#${(m.ridges || []).length}`));
  }
  // X10 item 9: rod masses (their spec and the points they run through)
  for (const R of built.rods || []) out.set(R.id, hash32(`${JSON.stringify(R)}#${R.rod.pts.map((q) => JSON.stringify(typeof q === 'string' ? built.P.get(q) : q)).join(';')}`));
  return out;
}
/** True when the call asked for the whole reply. */
export const wantsFull = (a) => a && (a.reply === 'full' || a.reply === true);
// INT8: X7 skin_warnings (detail that was not placed) is a problem too: the mass stays listed after any patch
const PROBLEM_KEYS = ['fix', 'open_edges', 'non_manifold', 'self_intersections', 'winding_conflicts', 'skin_warnings'];
const hasProblem = (r) => PROBLEM_KEYS.some((k) => r[k] !== undefined);
/** ids, at most n named, then "+k more". */
export function idList(ids, n = 12) { return ids.length > n ? [...ids.slice(0, n), `+${ids.length - n} more`] : ids; }

/**
 * Identical warnings across mass reports, grouped: [{warning, masses:[ids]}] for every text seen on 2+ masses; the
 * text is dropped from each listed mass's own surface_warnings. Mutates the reports (copies are passed in).
 */
export function groupWarnings(reports, key = 'surface_warnings') {
  const by = new Map();
  for (const r of reports) for (const w of r[key] || []) { if (!by.has(w)) by.set(w, []); by.get(w).push(r.mass); }
  const shared = [...by].filter(([, ids]) => ids.length > 1);
  if (!shared.length) return [];
  const S = new Set(shared.map(([w]) => w));
  for (const r of reports) if (r[key]) { const own = r[key].filter((w) => !S.has(w)); if (own.length) r[key] = own; else delete r[key]; }
  return shared.map(([w, ids]) => ({ warning: w, masses: idList(ids) }));
}

/**
 * The compact form of a form reply's masses. listIds = the masses to show in full (changed by this call); masses with a
 * problem are always shown. -> {masses, masses_rest?, warnings_shared?} to merge into the reply.
 */
export function compactMasses(reports, listIds, restWarnings = 'group') {
  const show = reports.filter((r) => listIds.has(r.mass) || hasProblem(r)).map((r) => ({ ...r }));
  const rest = reports.filter((r) => !(listIds.has(r.mass) || hasProblem(r)));
  // the warnings of the masses not shown: grouped with the shown ones (each text once) when they are new (a whole
  // store); after a patch they are the same as before, so only counted
  const restW = rest.filter((r) => r.surface_warnings && r.surface_warnings.length).map((r) => ({ mass: r.mass, surface_warnings: [...r.surface_warnings] }));
  const shared = groupWarnings(restWarnings === 'group' ? [...show, ...restW] : show);
  if (restWarnings === 'group') for (const r of restW) if (r.surface_warnings) shared.push(...r.surface_warnings.map((w) => ({ warning: w, masses: [r.mass] })));
  const out = { masses: show };
  if (rest.length) {
    const sum = (k) => rest.reduce((s, r) => s + (Number(r[k]) || 0), 0);
    const det = {};
    for (const r of rest) for (const [k, v] of Object.entries(r.detail || {})) det[k] = (det[k] || 0) + v;
    out.masses_rest = {
      count: rest.length, faces: sum('faces'), triangles: sum('triangles'), closed: rest.filter((r) => r.closed).length,
      ...(Object.keys(det).length ? { detail: det } : {}),
      ...(restWarnings !== 'group' && restW.length ? { warnings: `${new Set(restW.flatMap((r) => r.surface_warnings)).size} warning texts on ${restW.length} masses, unchanged by this call` } : {}),
      // INT8: X7 / X8 per-mass notices on the masses not shown, named so they are not lost
      ...(rest.some((r) => r.trench_fixed || (r.notes && r.notes.length)) ? { notices: idList(rest.filter((r) => r.trench_fixed || (r.notes && r.notes.length)).map((r) => r.mass)) } : {}),
      ids: idList(rest.map((r) => r.mass), 16),
      note: 'unchanged by this call; reply:"full" lists every mass',
    };
  }
  if (shared.length) out.warnings_shared = shared.length > 10 ? [...shared.slice(0, 10), { more: shared.length - 10, see: 'reply:"full"' }] : shared;
  return out;
}

/** A list reply field cut to n entries with a count (reply:"full" gives all). */
export function capList(L, n, what = 'entries') {
  if (!Array.isArray(L) || L.length <= n) return L;
  return [...L.slice(0, n), `+${L.length - n} more ${what} (reply:"full" lists all)`];
}
