// X6: a blueprint store that fixes what it safely can and says so, names every problem at once, and warns about
// geometry that builds but is almost surely not meant (a revolve whose axis lies outside its outline, a stamp that
// grows past its host). Pure functions on the blueprint object.
import { normPath } from './blueprint.js';
import { expandStamps } from './stamps.js';
import { normEdge } from './bpsection.js';

const fin = Number.isFinite;
const ID_RE = /^[a-z][a-z0-9_]*$/;
const listOf = (body) => (Array.isArray(body) ? body : body?.paths);
const REFS = ['host', 'on', 'through_to', 'section_of', 'over'];
const r5 = (v) => Math.round(v * 1e5) / 1e5;

/**
 * Safe fixes: ids / id_prefix that are snake_case once lowered ("magA" -> "maga"; references to them follow), a
 * bevel over half the part's depth (clamped to 45 % of it), a revolve with x_at but no x_w (the revolve sets its own
 * width). -> {bp, fixes:[text]} (bp unchanged when nothing was fixed)
 */
export function autoFixBlueprint(bp0) {
  if (!bp0 || typeof bp0 !== 'object' || !bp0.views || typeof bp0.views !== 'object') return { bp: bp0, fixes: [] };
  const bp = expandShortcuts(bp0);
  const fixes = [], lowered = new Map();
  const low = (id, what) => {
    if (typeof id !== 'string' || ID_RE.test(id)) return id;
    const l = id.toLowerCase();
    if (!ID_RE.test(l)) return id;
    if (!lowered.has(id)) { lowered.set(id, l); fixes.push(`${what} "${id}" -> "${l}" (ids are snake_case; matched by case)`); }
    return l;
  };
  const views = {};
  let changed = false;
  for (const [v, body] of Object.entries(bp.views)) {
    const L = listOf(body);
    if (!Array.isArray(L)) { views[v] = body; continue; }
    const out = L.map((p0, i) => {
      if (!p0 || typeof p0 !== 'object') return p0;
      let p = p0;
      const set = (k, val) => { if (p[k] !== val) { p = { ...p, [k]: val }; changed = true; } };
      if (p.id !== undefined) set('id', low(p.id, `views.${v} path id`));
      if (p.id_prefix !== undefined) set('id_prefix', low(p.id_prefix, `views.${v} stamp id_prefix`));
      // X10: a rod or stack takes its ends from rod / stack; an empty pts:[] beside it is dropped (it was read as an
      // outline of 0 points, and the anchors the rod names were then reported missing)
      if ((p.rod || p.stack) && Array.isArray(p.pts) && !p.pts.length) { const { pts: _p, ...rest } = p; p = rest; changed = true; fixes.push(`views.${v} "${p.id}": pts:[] dropped (a ${p.rod ? 'rod' : 'stack'} takes its ends from ${p.rod ? 'rod.from / to' : 'stack.from'}, not pts)`); }
      // a revolve sets its own lateral width: x_at alone is its centre
      if (p.revolve && p.x_at !== undefined && p.x_w === undefined && p.x === undefined) { set('x_w', 0.001); fixes.push(`views.${v} "${p.id}": revolve with x_at and no x_w: x_at is the revolve's lateral centre (its radius sets the width)`); }
      // bevel over half the depth: clamp
      if (fin(p.bevel) && p.bevel > 0 && (p.op ?? 'add') === 'add' && !p.stamp && !p.sections && !p.wrap && !p.revolve) {
        let t = null;
        try { const n = normPath({ ...p, bevel: 0 }, v, i); if (n.depth) t = n.depth[1] - n.depth[0]; } catch { t = null; }
        if (t !== null && t > 0 && p.bevel > t / 2) { const b = r5(t * 0.45); fixes.push(`views.${v} "${p.id}": bevel ${p.bevel} m > half the depth (${r5(t)} m): clamped to ${b} m`); set('bevel', b); }
      }
      return p;
    });
    views[v] = Array.isArray(body) ? out : { ...body, paths: out };
  }
  // references to a lowered id follow it (and any reference that differs from an id only by case)
  {
    const ids = new Map();
    for (const body of Object.values(views)) for (const p of listOf(body) ?? []) if (p && typeof p.id === 'string') ids.set(p.id.toLowerCase(), p.id);
    for (const [v, body] of Object.entries(views)) {
      const L = listOf(body);
      if (!Array.isArray(L)) continue;
      const out = L.map((p) => {
        if (!p || typeof p !== 'object') return p;
        let q = p;
        for (const k of REFS) {
          const r = k === 'over' ? q.wrap?.over : q[k];
          if (typeof r !== 'string' || ids.has(r) || !ids.has(r.toLowerCase()) || [...ids.values()].includes(r)) continue;
          const to = ids.get(r.toLowerCase());
          q = k === 'over' ? { ...q, wrap: { ...q.wrap, over: to } } : { ...q, [k]: to };
          changed = true;
          fixes.push(`views.${v} "${q.id}": ${k} "${r}" -> "${to}" (matched by case)`);
        }
        return q;
      });
      views[v] = Array.isArray(body) ? out : { ...body, paths: out };
    }
  }
  return changed ? { bp: { ...bp, views }, fixes } : { bp, fixes: [] };
}

/**
 * Path shortcuts: width:w = x:[-w/2, w/2] (about x_at when given); section:{w, c?, cb?, shape?:"chamfer"} = that
 * lateral width plus a chamfered cross-section (c = top chamfer, cb = bottom chamfer, metres). A path that already
 * has x / depth keeps its span and takes the section shape only.
 */
export function expandShortcuts(bp) {
  let changed = false;
  const views = {};
  for (const [v, body] of Object.entries(bp.views)) {
    const L = listOf(body);
    if (!Array.isArray(L)) { views[v] = body; continue; }
    const out = L.map((p) => {
      if (!p || typeof p !== 'object' || (p.width === undefined && p.section === undefined)) return p;
      const { width, section, ...q } = p;
      const where = `views.${v} "${p.id}"`;
      const w = section !== undefined ? section?.w : width;
      if (section !== undefined && (!section || typeof section !== 'object')) throw new Error(`${where}: section must be {w (lateral width m), c? (top chamfer m), cb? (bottom chamfer), shape?:"chamfer"|"octagon"|"round"|..}`);
      const hasSpan = q.x !== undefined || q.depth !== undefined || q.x_w !== undefined;
      if (!hasSpan) {
        if (!(fin(w) && w > 0)) throw new Error(`${where}: ${section !== undefined ? 'section.w' : 'width'} must be the lateral width in metres (> 0)`);
        const c = fin(q.x_at) ? q.x_at : 0;
        delete q.x_at;
        q.x = [r5(c - w / 2), r5(c + w / 2)];
      }
      if (section !== undefined && (section.c !== undefined || section.cb !== undefined || (section.shape && section.shape !== 'rect'))) {
        q.sections = [{ at: 0, shape: section.shape ?? 'chamfer', ...(fin(section.c) ? { c: section.c } : {}), ...(fin(section.cb) ? { cb: section.cb } : {}) }];
      }
      changed = true;
      return q;
    });
    views[v] = Array.isArray(body) ? out : { ...body, paths: out };
  }
  return changed ? { ...bp, views } : bp;
}

/** Every path's own problem, not only the first (each path normalised alone). -> [text] */
export function allPathProblems(bp) {
  const out = [];
  let ex;
  try { ex = expandStamps(bp).bp; } catch (e) { return [e.message]; }
  // X10: the blueprint's named anchors and edge reach each path here too (with {} a valid anchor was reported missing)
  let edge;
  try { edge = normEdge(ex.edge, 'blueprint'); } catch (e) { out.push(e.message); }
  const defs = { edge, anchors: ex.anchors };
  for (const [v, body] of Object.entries(ex.views ?? {})) {
    const L = listOf(body);
    if (!Array.isArray(L)) continue;
    L.forEach((p, i) => { try { normPath(p, v, i, new Set([p?.id]), defs); } catch (e) { out.push(e.message); } });
  }
  return out;
}

/**
 * Geometry that builds but is likely wrong: a revolve axis outside its outline; stamps that grow past their host.
 * Also how each library stamp grew (its extent from at). N = the normalised blueprint. -> {warnings, stamps_grew}
 */
const STAMP_INSTANCE_KEYS = new Set(['stamp', 'at', 'rot', 'scale', 'mirror', 'params', 'id_prefix', 'id', 'depth', 'x', 'x_at', 'x_w', 'material', 'layer', 'both', 'repeat', 'on', 'side', 'sunk', 'proud', 'group', 'shade', 'note']);
export function blueprintWarnings(bp, N) {
  const warnings = [], grew = [];
  for (const [v, P] of Object.entries(N.views ?? {})) {
    for (const p of P) {
      if (!p.revolve || p.revolve.axis === null) continue;
      const vs = p.pts.map((q) => q[1]), lo = Math.min(...vs), hi = Math.max(...vs), ax = p.revolve.axis, span = Math.max(1e-6, hi - lo);
      if (ax < lo - span * 0.05 || ax > hi + span * 0.05) {
        const R = Math.max(Math.abs(lo - ax), Math.abs(hi - ax)), us = p.pts.map((q) => q[0]), uw = Math.max(...us) - Math.min(...us);
        warnings.push(`${v} "${p.id}": revolve axis v=${ax} lies outside the outline (v ${r5(lo)}..${r5(hi)}): it builds a ring of radius ${r5(R)} m around v=${ax}${R > 3 * Math.max(uw, span) ? `, ${Math.round(R / Math.max(uw, span))}x the part's own size` : ''}. axis is a v value (height in the view); revolve:true turns it about its own middle (v=${r5((lo + hi) / 2)})`);
      }
    }
  }
  // stamps: where each instance went, and whether it grows past the add path its origin sits on
  for (const [v, body] of Object.entries(bp.views ?? {})) {
    const L = listOf(body);
    if (!Array.isArray(L)) continue;
    const adds = (N.views?.[v] ?? []).filter((p) => p.op === 'add');
    L.forEach((it) => {
      if (!it || typeof it !== 'object' || !it.stamp || !Array.isArray(it.at)) return;
      let one;
      try { one = expandStamps({ ...bp, views: { [v]: { paths: [it] } } }).bp.views[v].paths; } catch { return; }
      const pts = one.flatMap((q) => (Array.isArray(q.pts) ? q.pts : []).filter((z) => Array.isArray(z) && z.every(fin)));
      if (!pts.length) return;
      const u0 = Math.min(...pts.map((z) => z[0])), u1 = Math.max(...pts.map((z) => z[0])), v0 = Math.min(...pts.map((z) => z[1])), v1 = Math.max(...pts.map((z) => z[1]));
      const id = it.id_prefix ?? it.id ?? it.stamp, at = it.at;
      // X10: a field a stamp instance does not read is named (it used to be dropped without a word)
      const unread = Object.keys(it).filter((k) => !STAMP_INSTANCE_KEYS.has(k));
      if (unread.length) warnings.push(`${v} stamp "${id}": ${unread.join(', ')} ${unread.length > 1 ? 'are' : 'is'} not read on a stamp instance (it reads ${[...STAMP_INSTANCE_KEYS].join(', ')}); set them on the stamp's paths, or patch the built paths "${id}_*"`);
      const dir = (a, b, ax) => (Math.abs(b - at[ax === 'u' ? 0 : 1]) >= Math.abs(a - at[ax === 'u' ? 0 : 1]) ? `+${ax} ${r5(b - at[ax === 'u' ? 0 : 1])}` : `-${ax} ${r5(at[ax === 'u' ? 0 : 1] - a)}`);
      grew.push(`${id} (${it.stamp}) from at [${at}]: ${dir(u0, u1, 'u')} m, ${dir(v0, v1, 'v')} m (u ${r5(u0)}..${r5(u1)}, v ${r5(v0)}..${r5(v1)})`);
      const host = adds.find((q) => !one.some((o) => o.id === q.id) && inside(at, q.pts)) ?? null;
      const ref = host ? host.pts : adds.filter((q) => !one.some((o) => o.id === q.id)).flatMap((q) => q.pts);
      if (!ref.length) return;
      const H = [Math.min(...ref.map((z) => z[0])), Math.min(...ref.map((z) => z[1])), Math.max(...ref.map((z) => z[0])), Math.max(...ref.map((z) => z[1]))];
      const over = Math.max(H[0] - u0, u1 - H[2], H[1] - v0, v1 - H[3]);
      const size = Math.max(u1 - u0, v1 - v0);
      if (over > Math.max(0.002, size * 0.1)) warnings.push(`${v} stamp "${id}" (${it.stamp}) reaches ${r5(over)} m past ${host ? `its host "${host.id}"` : 'every add path'} (stamp u ${r5(u0)}..${r5(u1)}, v ${r5(v0)}..${r5(v1)}; ${host ? 'host' : 'drawing'} u ${r5(H[0])}..${r5(H[2])}, v ${r5(H[1])}..${r5(H[3])}). It grows from at along ${it.stamp === 'rail' ? '+u (len)' : 'its own local +u / +v'}; move at, set rot, or shorten it${(it.stamp === 'ribs' || it.stamp === 'vent') && it.params && it.params.dir === 'u' ? `. dir:"u" stacks the ${it.stamp === 'ribs' ? 'ribs' : 'slots'} along +v (each runs along u); a row along u is dir:"v"` : ''}`);
    });
  }
  return { warnings, stamps_grew: grew.slice(0, 12) };
}
function inside(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > pt[1]) !== (P[j][1] > pt[1]) && pt[0] < ((P[j][0] - P[i][0]) * (pt[1] - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  return c;
}
