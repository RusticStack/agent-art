// Scene feedback in numbers (package E1): counts, bounds and footprint in metres, unique and drawn
// triangles, draw calls, and the issues a weak model can act on: overlaps between placed objects (and
// objects hidden inside others), floating, sunk and off-ground objects, objects on a path, scatter
// shortfalls and caps. Empty quadrants are suggestions, not issues.
//
// Every fix a reply prints was applied in memory and re-checked first (settleFixes): it removes its
// issue, adds no new one around what it moved, and removes nothing but the one object it names. A fix
// that fails all of that is not printed (the issue says so instead). check {name} adds the plan map
// and pages.
import { boxOverlap, surfacePoints, largestRect, nearestOnPolyline, pointInPoly, heightAt, insideSolid, boxHash } from './geom.js';
import { isSmooth } from '../model/style.js';
import { SCATTER_CAP } from './expand.js';
import { exportCounts } from '../atlascount.js';

const TOL_OVERLAP_M = 0.03, TOL_FLOAT_M = 0.05, REACH_M = 1.5, EMPTY_SHARE = 0.15, PAGE = 12, OVERLAP_CAP = 200, MIN_QUAD_M = 12, MAX_CANDS = 8;
/** Sinking into the support that still counts as seated (metres), by the placed model's class. */
const SINK_M = { structure: 0.5, interior: 0.3, vehicle_large: 0.3, vehicle_small: 0.1 };
const r2 = (v) => +(+v).toFixed(2);
const r3 = (v) => +(+v).toFixed(3);

/** Counters for tests: full issue reports made (a cached check page makes none) and fix candidates tried. */
export const SCENE_STATS = { reports: 0, tried: 0 };
/** Stored units per model unit: smooth stores metres (internal 1/32 m), pixel stores px (= model units). */
const storedK = (def, upm) => (isSmooth(def) ? 1 / upm : 1);

/**
 * The scene numbers and issues of a built scene. def = the stored definition (edits are written in its
 * units); opts {full, issues:false}. -> {summary, issues (all, sorted, fixes not yet settled), suggestions, plan?, coverage?}
 */
export function sceneReport(built, def, opts = {}) {
  if (opts.issues !== false) SCENE_STATS.reports++;
  const S = built.scene, upm = S.upm, m = (v) => v / upm, k = storedK(def, upm);
  const objs = S.objects, scat = S.scatters;
  // ---- counts
  const byModel = {};
  for (const o of objs) byModel[o.model] = (byModel[o.model] || 0) + 1;
  for (const s of scat) for (const q of s.inst) byModel[q.model] = (byModel[q.model] || 0) + 1;
  const scattered = scat.reduce((a, s) => a + s.inst.length, 0);
  // ---- triangles and draw calls: one mesh per placed model (unique) x its placements (drawn)
  // draw calls = what the export writes: one primitive per material of each placed model's mesh (and the root parts'),
  // with the palette atlas (opts.atlas: a scene that places a liveried ship, or export atlas:true) all plain colours are one
  let unique = S.rootTriangles, drawn = S.rootTriangles;
  const meshFacts = S.rootFacts?.length ? [S.rootFacts] : [];
  for (const [name, n] of Object.entries(byModel)) {
    const mi = S.models.get(name);
    unique += mi.triangles; drawn += mi.triangles * n;
    if (mi.facts.length) meshFacts.push(mi.facts);
  }
  const dc = exportCounts(meshFacts, { atlas: !!opts.atlas, palette: opts.palette ?? null });
  // ---- bounds (all objects and scatter instances, plus the root parts)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const grow = (b) => { for (let q = 0; q < 3; q++) { if (b.min[q] < min[q]) min[q] = b.min[q]; if (b.max[q] > max[q]) max[q] = b.max[q]; } };
  for (const o of objs) grow(S.boxOf(o));
  for (const s of scat) for (const q of s.inst) grow(instBox(S, q));
  if (S.rootTriangles) grow(built.mesh.bounds());
  if (min[0] === Infinity) for (let q = 0; q < 3; q++) { min[q] = 0; max[q] = 0; }
  const summary = {
    objects: objs.length + scattered, placed: objs.filter((o) => o.kind === 'placed').length, copies: objs.filter((o) => o.kind === 'copy').length, scattered,
    by_model: byModel,
    bounds_m: { min: min.map((v) => r2(m(v))), max: max.map((v) => r2(m(v))), size: max.map((v, q) => r2(m(v - min[q]))) },
    triangles: { unique, drawn, note: 'unique = one mesh per placed model (what the glb stores); drawn = every placement (what the GPU draws)' },
    draw_calls: { instanced: dc.primitives, merged: dc.materials },
    ...(scat.length ? { scatter: scat.map((s) => ({ name: s.name, placed: s.inst.length, requested: s.requested, ...(s.asked > s.requested ? { asked: s.asked, cap: SCATTER_CAP } : {}), on: s.on, rejected: s.rejected, min_distance_m: r2(m(s.min_distance)) })) } : {}),
    ...(S.notes.length ? { notes: S.notes } : {}),
  };
  if (opts.issues === false) return { summary };
  const ground = groundGrid(S, { min, max });
  if (ground) summary.ground = { name: S.ground, area_m2: Math.round(ground.area / (upm * upm)), coverage: ground.coverage };
  const c = collect(S, def, k, ground);
  const counts = {};
  for (const x of c.issues) counts[x.issue] = (counts[x.issue] || 0) + 1;
  if (c.capped) counts.overlap = `${OVERLAP_CAP}+ (first ${OVERLAP_CAP} listed)`;
  summary.issues = c.issues.length ? counts : 'none';
  const suggestions = emptyAreas(S, def, k, ground);
  if (suggestions.length) summary.suggestions = suggestions.length;
  const out = { summary, issues: c.issues, suggestions, capped: c.capped };
  if (opts.full) {
    out.coverage = ground ? ground.quadrants : null;
    // the plan map frames the place itself: objects meant to float far away (a vista) are left out
    const near = S.objects.filter((o) => !o.float).map((o) => S.boxOf(o));
    const mb = near.length ? { min: [0, 1, 2].map((q) => Math.min(...near.map((b) => b.min[q]))), max: [0, 1, 2].map((q) => Math.max(...near.map((b) => b.max[q]))) } : { min, max };
    out.plan = planMap(S, mb, ground, c.issues);
  }
  return out;
}

/** create / update / info: the summary, the first issues with their (checked) fixes, and where to look next. */
export function sceneBrief(rep, def) {
  const first = rep.issues.slice(0, 3).map(publicIssue);
  return { ...rep.summary, ...(first.length ? { first_issues: first } : {}), ...(rep.suggestions.length ? { suggest: rep.suggestions[0].suggest } : {}), check: `art_model check {name:"${def.name}"} = every issue with its fix + a plan map` };
}

/** check {name, page?}: summary, issues paged (12 per page), suggestions, coverage per quadrant, plan map. */
export function sceneCheck(rep, def, page = 1) {
  const pages = Math.max(1, Math.ceil(rep.issues.length / PAGE)), p = Math.max(1, Math.min(pages, Math.round(Number(page) || 1)));
  return {
    model: def.name, pass: !rep.issues.length, ...rep.summary,
    ...(rep.coverage ? { coverage: rep.coverage } : {}),
    issues: rep.issues.slice((p - 1) * PAGE, p * PAGE).map(publicIssue), page: `${p}/${pages}`, ...(p < pages ? { next_page: `art_model check {name:"${def.name}", page:${p + 1}}` } : {}),
    ...(rep.suggestions.length ? { suggestions: rep.suggestions } : {}),
    plan: rep.plan,
    next: rep.issues.length ? `apply a fix: art_model update {name:"${def.name}", ...fix} (several fixes can go in one update); the reply re-checks` : `art_model preview {name:"${def.name}"}, then export {name:"${def.name}"} (instanced glb + scene manifest)`,
  };
}
/** Issues on a page (for settling their fixes). */
export function pageIssues(rep, page) {
  const pages = Math.max(1, Math.ceil(rep.issues.length / PAGE)), p = Math.max(1, Math.min(pages, Math.round(Number(page) || 1)));
  return rep.issues.slice((p - 1) * PAGE, p * PAGE);
}
const publicIssue = (x) => { const { key, cands, ...rest } = x; return rest; };

// ---------- fix verification ----------
/** The state a fix is checked against: issue keys, placement names, object transforms (hashed). */
export function sceneState(S, def) {
  const k = storedK(def, S.upm);
  const c = collect(S, def, k, null, null);
  return { keys: new Set(c.issues.map((x) => x.key)), names: new Set([...S.objects.map((o) => o.name), ...S.scatters.map((s) => s.name)]), mats: new Map(S.objects.map((o) => [o.name, mhash(o.M)])), scat: new Map(S.scatters.map((s) => [s.name, `${s.key}|${s.inst.length}`])), capped: c.capped };
}
/**
 * Pick for each issue the first candidate fix that, applied in memory (expand(fix) -> the new scene),
 * removes the issue, adds no new issue around what changed, and loses no placement except the one it
 * removes on purpose. Issues re-checked locally: every object that moved, appeared or stands on one
 * that did, and every scatter whose instances changed. done: Map key -> settled {fix?, note?}
 * (shared between replies). budgetMs: time for the whole page; the rest is checked on the next call.
 */
export function settleFixes(issues, def, before, expand, done = new Map(), budgetMs = 20000) {
  const t0 = Date.now();
  for (const x of issues) {
    if (!x.cands) continue;
    if (done.has(x.key)) { applySettled(x, done.get(x.key)); continue; }
    if (Date.now() - t0 > budgetMs) { x.note = 'fix not checked yet (time budget): check again for it'; delete x.cands; continue; }
    let ok = null, tried = 0, far = 0;
    for (const c0 of x.cands.slice(0, MAX_CANDS)) {
      // a move that only lands in a scatter is tried again with that scatter told to avoid it (one command)
      for (let c = c0, round = 0; c && round < 2; round++) {
        tried++; SCENE_STATS.tried++;
        let S2;
        try { S2 = expand(c.fix); } catch { break; }
        const r = passes(x, c, before, S2, def);
        if (r === true) { ok = c; break; }
        // E8: a long move is not a designer's fix (a lamp moved 17 m): the next candidate (a removal of one copy) or words
        if (typeof r === 'number') { far = Math.max(far, r); break; }
        c = round === 0 && r.length && r.every((kk) => kk.startsWith('scatter_overlap|')) && c.fix.set ? withAvoid(c, r, def, S2) : null;
      }
      if (ok) break;
    }
    const st = ok ? { fix: ok.fix, ...(ok.note ? { fix_note: ok.note } : {}) } : { note: `no single edit fixed this without side effects (${tried} tried)${far ? `; a move of ${r2(far)} m was left out (too far for a designer's nudge: move it by hand or remove it)` : ''}${x.hint ? `; ${x.hint}` : ''}` };
    done.set(x.key, st);
    applySettled(x, st);
  }
  return done;
}
const applySettled = (x, st) => { delete x.cands; if (st.fix) { x.fix = st.fix; if (st.fix_note) x.fix_note = st.fix_note; } else x.note = st.note; };
/**
 * The issues of S2 around what a fix changed (objects moved / added, scatters re-run, everything standing on a
 * changed object): {keys2, changed, scat}, or null when the fix lost a placement it does not name in remove.
 */
function localCheck(before, S2, def, fix, mayLose = null) {
  const k = storedK(def, S2.upm);
  const names2 = new Set([...S2.objects.map((o) => o.name), ...S2.scatters.map((s) => s.name)]);
  const allowed = new Set([...(fix.remove || []), ...(mayLose || [])]);
  for (const n of before.names) if (!names2.has(n) && !allowed.has(n)) return null;
  const changed = new Set();
  for (const o of S2.objects) if (before.mats.get(o.name) !== mhash(o.M)) changed.add(o.name);
  for (const n of before.names) if (!names2.has(n)) changed.add(n);
  for (let grew = true; grew;) { grew = false; for (const o of S2.objects) if (!changed.has(o.name) && o.support.some((n) => changed.has(n))) { changed.add(o.name); grew = true; } }
  const scat = new Set(S2.scatters.filter((s) => before.scat.get(s.name) !== `${s.key}|${s.inst.length}`).map((s) => s.name));
  for (const s of S2.scatters) if (s.targets.some((n) => changed.has(n)) || s.avoidNamed.some((n) => changed.has(n))) scat.add(s.name);
  const local = collect(S2, def, k, null, { only: changed, scat });
  return { keys2: new Set(local.issues.map((i) => i.key)), changed, scat };
}
/**
 * E8: the longest move of a fix that is not a designer's nudge, in metres, or null. A move may be 2 m or twice the
 * moved object's size, plus the overlap depth (overlap), the path width and the object (on_path) or 2 m back onto the
 * ground (off_ground).
 */
function longMove(x, fix, S2, def) {
  const k = storedK(def, S2.upm), upm = S2.upm;
  let worst = null;
  for (const [name, ed] of Object.entries(fix.set || {})) {
    if (!ed || !Array.isArray(ed.move)) continue;
    const o = S2.byName.get(name);
    if (!o) continue;
    const b = S2.boxOf(o), size = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
    const d = Math.hypot(Number(ed.move[0]), Number(ed.move[2])) / k;
    const extra = x.issue === 'overlap' ? (x.depth_m || 0) * upm : x.issue === 'on_path' ? (x.path_half_width_m || 0) * 2 * upm + size : x.issue === 'off_ground' ? 2 * upm : 0;
    if (d > Math.max(2 * upm, 2 * size) + extra + 1e-6) worst = Math.max(worst ?? 0, d / upm);
  }
  return worst;
}
/** E8 (the place critique): is a fix clean for art_model check? true, or why not. mayLose: names it renews (a repeat's copies). */
export function fixClean(before, S2, def, fix, mayLose = null) {
  const lc = localCheck(before, S2, def, fix, mayLose);
  if (!lc) return 'it loses a placement';
  const fresh = [...lc.keys2].filter((kk) => !before.keys.has(kk));
  return fresh.length ? `new check issue ${fresh[0].split('|').slice(0, 2).join(' ')}` : true;
}
function passes(x, c, before, S2, def) {
  const far = longMove(x, c.fix, S2, def);
  if (far !== null) return far;
  const lc = localCheck(before, S2, def, c.fix);
  if (!lc) return false;
  const { keys2, changed, scat } = lc;
  if (keys2.has(x.key)) return false;
  // the issue's own key may sit outside the local re-check (a scatter overlap with an unchanged object)
  if (!touches(x.key, changed, scat)) return false;
  const fresh = [...keys2].filter((kk) => !before.keys.has(kk));
  return fresh.length ? fresh : true;
}
/** The candidate plus avoid:[.., <what it moves>] on the scatters it landed in. */
function withAvoid(c, fresh, def, S2) {
  const set = { ...c.fix.set }, moved = Object.keys(c.fix.set);
  for (const kk of fresh) {
    const sn = kk.split('|')[1], s = S2.scatters.find((q) => q.name === sn);
    if (!s || set[sn]) return null;
    set[sn] = { avoid: [...new Set([...rawAvoid(def, S2, s), ...moved])] };
  }
  return { fix: { ...c.fix, set }, note: `${c.note ? `${c.note}; ` : ''}${fresh.map((kk) => kk.split('|')[1]).join(', ')} told to avoid it` };
}
const touches = (key, changed, scat) => { const [t, ...n] = key.split('|'); return t.startsWith('scatter') ? n.some((x) => scat.has(x)) : n.some((x) => changed.has(x)); };
const mhash = (M) => M.map((v) => +v.toFixed(5)).join(',');

// ---------- issues ----------
/**
 * All issues of a scene (fixes as candidates, unsettled). G = ground grid (null: built here when
 * needed). local {only:Set of object names, scat:Set of scatter names}: only issues involving those.
 */
function collect(S, def, k, G, local = null) {
  const only = local ? local.only : null, sc = local ? local.scat : null;
  const ov = overlaps(S, def, k, only, sc);
  const issues = [...ov.out, ...floating(S, def, k, only), ...sunk(S, k, only), ...offGround(S, def, k, G, only), ...onPath(S, k, only), ...scatterIssues(S, sc)];
  return { issues, capped: ov.capped };
}

function instBox(S, q) {
  const lb = S.models.get(q.model).lb;
  const s = Math.hypot(q.M[0], q.M[4], q.M[8]);
  const r = Math.max(Math.abs(lb.min[0]), Math.abs(lb.max[0]), Math.abs(lb.min[2]), Math.abs(lb.max[2])) * s;
  return { min: [q.x - r, q.M[7] + lb.min[1] * s, q.z - r], max: [q.x + r, q.M[7] + lb.max[1] * s, q.z + r] };
}
const centre = (b) => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const volume = (b) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
const contains = (big, sm) => [0, 1, 2].every((q) => sm.min[q] >= big.min[q] - 1e-6 && sm.max[q] <= big.max[q] + 1e-6);
const supports = (a, b) => a.support.includes(b.name) || b.support.includes(a.name) || a.support.some((n) => b.groups.includes(n)) || b.support.some((n) => a.groups.includes(n));
/** A bucket hash of placed objects (ground left out) -> {list, H}. */
function objectHash(S) {
  if (S._oh) return S._oh;
  const list = S.objects.filter((o) => !o.ground).map((o, i) => ({ o, b: S.boxOf(o), i }));
  const ext = list.map((e) => Math.max(e.b.max[0] - e.b.min[0], e.b.max[2] - e.b.min[2])).sort((a, b) => a - b);
  const H = boxHash(Math.max(S.upm, (ext[ext.length >> 1] || S.upm) * 2));
  for (const e of list) H.add(e, e.b);
  return (S._oh = { list, H, byName: new Map(list.map((e) => [e.o.name, e])) });
}
/** A bucket hash of one scatter's instances (cached on the scene). */
function instHash(S, s) {
  S._ih = S._ih || new Map();
  if (S._ih.has(s.name)) return S._ih.get(s.name);
  const H = boxHash(Math.max(S.upm, s.min_distance * 4));
  for (const q of s.inst) H.add(q, instBox(S, q));
  S._ih.set(s.name, H);
  return H;
}
const pairKey = (a, b) =>`overlap|${[a, b].sort().join('|')}`;
const moveFix = (name, v) => ({ set: { [name]: { move: v.map(r3) } } });

function overlaps(S, def, k, only = null, scatOnly = null) {
  const out = [], tol = TOL_OVERLAP_M * S.upm;
  const { list, H, byName } = objectHash(S);
  let capped = false;
  const firsts = only ? [...only].map((n) => byName.get(n)).filter(Boolean) : list;
  const seen = new Set();
  outer: for (const A of firsts) {
    for (const B of H.near(A.b.min[0], A.b.min[2], A.b.max[0], A.b.max[2])) {
      if (B === A || (!only && B.i < A.i)) continue;
      const pk = pairKey(A.o.name, B.o.name);
      if (seen.has(pk)) continue;
      seen.add(pk);
      const ov = boxOverlap(A.b, B.b);
      if (ov.some((v) => v <= tol) || supports(A.o, B.o)) continue;
      // narrow test: surfaces of both inside the shared box meet (voxels of ~1/12 of the box)
      const box = { min: [0, 1, 2].map((q) => Math.max(A.b.min[q], B.b.min[q])), max: [0, 1, 2].map((q) => Math.min(A.b.max[q], B.b.max[q])) };
      const cs = Math.max(Math.max(...ov) / 12, 0.05 * S.upm);
      const hit = meet(S.tsOf(A.o), S.tsOf(B.o), box, cs);
      let inner = null;
      if (!hit) {
        // no surfaces meet: still an issue when one is completely inside the other's solid
        const [sm, bg] = volume(A.b) <= volume(B.b) ? [A, B] : [B, A];
        if (!contains(bg.b, sm.b) || !insideSolid(S.tsOf(bg.o), ...centre(sm.b))) continue;
        inner = sm;
      }
      if (!only && out.length >= OVERLAP_CAP) { capped = true; break outer; }
      out.push(overlapIssue(S, def, k, A, B, hit, inner, cs, ov));
    }
  }
  out.sort((x, y) => y.depth_m - x.depth_m);
  // scatter instances that sit in a placed object they were not told to avoid: one issue (one fix) per scatter
  for (const s of S.scatters) {
    // all of it when it re-ran (or a full check); otherwise only its instances near the objects that changed
    const full = !only || (scatOnly && scatOnly.has(s.name));
    const hit = new Map();
    const test = (q, qb, e) => {
      const o = e.o;
      if (s.targets.includes(o.name) || o.name === q.of || boxOverlap(qb, e.b).some((v) => v <= tol)) return;
      if (!surfacePoints(S.tsOf(o), qb, Math.max((qb.max[0] - qb.min[0]) / 3, 0.02 * S.upm), 1).length) return;
      hit.set(o.name, (hit.get(o.name) || 0) + 1);
    };
    if (full) {
      for (const q of s.inst) { const qb = instBox(S, q); for (const e of H.near(qb.min[0], qb.min[2], qb.max[0], qb.max[2])) test(q, qb, e); }
    } else {
      const ih = instHash(S, s);
      for (const n of only) { const e = byName.get(n); if (!e) continue; for (const q of ih.near(e.b.min[0], e.b.min[2], e.b.max[0], e.b.max[2])) test(q, instBox(S, q), e); }
    }
    if (!hit.size) continue;
    const names = [...hit].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([n]) => n);
    const n = [...hit.values()].reduce((a, b) => a + b, 0);
    const av = rawAvoid(def, S, s);
    out.push({ issue: 'overlap', key: `scatter_overlap|${s.name}`, a: `${s.name} (${n} instances)`, b: names.slice(0, 12).join(', ') + (names.length > 12 ? `, .. (${names.length})` : ''), cands: [{ fix: { set: { [s.name]: { avoid: [...new Set([...av, ...names])] } } } }], hint: `or give ${s.name} a smaller within / on so it stays clear of them` });
  }
  return { out, capped };
}
function overlapIssue(S, def, k, A, B, hit, inner, cs, ovAB) {
  const [mv, still] = inner ? [inner, inner === A ? B : A] : volume(A.b) <= volume(B.b) ? [A, B] : [B, A];
  const region = inner ? mv.b : hit;
  const ext = [0, 1, 2].map((q) => Math.max(region.max[q] - region.min[q], cs));
  // away from where they touch: the axis (x or z) on which the mover's centre is furthest from the contact
  const hc = inner ? centre(still.b) : centre(region), mc = centre(mv.b), off = [mc[0] - hc[0], 0, mc[2] - hc[2]];
  const ax = Math.abs(off[0]) >= Math.abs(off[2]) ? 0 : 2, ox = ax === 0 ? 2 : 0;
  const dir = off[ax] !== 0 ? Math.sign(off[ax]) : centre(mv.b)[ax] >= centre(still.b)[ax] ? 1 : -1;
  const pad = 0.1 * S.upm;
  // box separation along an axis and direction: how far the mover must go so the boxes part
  const sep = (q, sg) => (sg > 0 ? still.b.max[q] - mv.b.min[q] : mv.b.max[q] - still.b.min[q]) + pad;
  const vecOf = (q, d) => (q === 0 ? [d * k, 0, 0] : [0, 0, d * k]);
  const cands = [];
  const add = (name, v, note) => { const f = moveFix(name, v); if (!cands.some((c) => JSON.stringify(c.fix) === JSON.stringify(f))) cands.push({ fix: f, ...(note ? { note } : {}) }); };
  // an object standing on another (a tree on its bed) moves its support (what stands on it follows)
  const mroot = rootOf(S, mv.o, still.o);
  const rootNote = (r, o) => (r !== o ? `moves ${r.name}; ${o.name} stands on it and moves with it` : null);
  // E8: only the smaller one moves (never the larger, never a walk surface, a support of other placements or a
  // connected piece: a landing pad left its bridge that way); a nudge first, then one named copy of a repeat removed
  if (!fixedInPlace(S, mroot, [mv.o, still.o])) {
    if (!inner) add(mroot.name, vecOf(ax, (ext[ax] + pad) * dir), rootNote(mroot, mv.o));
    add(mroot.name, vecOf(ax, sep(ax, dir) * dir), rootNote(mroot, mv.o));
    add(mroot.name, vecOf(ax, -sep(ax, -dir)), rootNote(mroot, mv.o));
    const dz = centre(mv.b)[ox] >= centre(still.b)[ox] ? 1 : -1;
    add(mroot.name, vecOf(ox, sep(ox, dz) * dz), rootNote(mroot, mv.o));
    add(mroot.name, vecOf(ox, -sep(ox, -dz)), rootNote(mroot, mv.o));
  }
  // two copies of one row / grid: widen its step
  const st = stepFix(S, def, mv.o, still.o, ext, pad, k);
  if (st) cands.push(st);
  if (mv.o.kind === 'copy' && mroot === mv.o) cands.push({ fix: { remove: [mv.o.name] }, note: `removes this one copy (${mv.o.name}) of its repeat` });
  const depth = inner ? Math.min(ext[0], ext[2]) : Math.min(ext[0], ext[2]);
  return {
    issue: 'overlap', key: pairKey(mv.o.name, still.o.name), a: mv.o.name, b: still.o.name, depth_m: r2(depth / S.upm), at_m: [hc[0], hc[2]].map((v) => r2(v / S.upm)),
    ...(inner ? { inside: true, detail: `${mv.o.name} is completely inside ${still.o.name} (no surfaces meet, so it would be hidden)` } : {}),
    cands, hint: 'move one of them by hand (set:{<name>:{move:[dx,0,dz]}}) or remove one',
  };
}
/**
 * E8: an object a fix never moves: the ground, a walk surface (walkable, or a model with walk areas), a support other
 * placements or scatters stand on, or a piece others are placed next to / on (bridges, stairs, joins), 40 m2 or more
 * (a smaller support moves with what it carries). pair: the two
 * objects of the issue (their own relation does not count).
 */
function fixedInPlace(S, o, pair = []) {
  if (o.ground || o.walkable) return true;
  if ((S.subs?.get(o.model)?.markers || []).some((m) => m.kind === 'walk' && (m.data?.kind ?? 'walk') !== 'seat')) return true;
  // (a small support, a planter bed under its tree and flowers, moves with what it carries)
  const b = S.boxOf(o);
  if ((b.max[0] - b.min[0]) * (b.max[2] - b.min[2]) < 40 * S.upm * S.upm) return false;
  for (const x of S.objects) if (x !== o && !pair.includes(x) && (x.deps || []).includes(o.name)) return true;
  return S.scatters.some((sc) => sc.targets.includes(o.name));
}
/**
 * Climb from o along explicit on:"<name>" supports it really stands on (moving those moves it) to the
 * root (not the ground, not one the other also stands on).
 */
function rootOf(S, o, other) {
  const holds = (t) => t.onNamed.filter((x) => t.support.includes(x));
  const shared = new Set();
  for (let t = other, n = 0; t && n < 8; n++) { for (const x of holds(t)) shared.add(x); t = holds(t).map((x) => S.byName.get(x)).find(Boolean); }
  let root = o;
  for (let n = 0; n < 8; n++) {
    const up = holds(root).map((x) => S.byName.get(x)).find((t) => t && !t.ground && !shared.has(t.name) && t !== other);
    if (!up) break;
    root = up;
  }
  return root;
}
/** Two copies of the same row / grid repeat that touch: the step that separates them. */
function stepFix(S, def, a, b, ext, pad, k) {
  if (a.kind !== 'copy' || b.kind !== 'copy') return null;
  const ra = S.names.get(a.name), rb = S.names.get(b.name);
  if (!ra || !rb || ra.base !== rb.base || JSON.stringify(ra.owner) !== JSON.stringify(rb.owner)) return null;
  const p = partAt(def.parts, ra.owner);
  const rp = p?.repeat;
  if (!rp || (!rp.row && !rp.grid)) return null;
  const kind = rp.row ? 'row' : 'grid', s = rp[kind];
  const grow = (v) => r3(Number(v) + Math.sign(Number(v) || 1) * (Math.max(ext[0], ext[2]) + pad) * k);
  let step;
  if (kind === 'row') step = typeof s.step === 'number' || typeof s.step === 'string' ? grow(s.step) : (Array.isArray(s.step) ? s.step.map((v) => (Number(v) ? grow(v) : v)) : null);
  else step = Array.isArray(s.step) ? s.step.map((v) => grow(v)) : grow(s.step);
  if (step === null) return null;
  return { fix: { set: { [ra.base]: { repeat: { ...rp, [kind]: { ...s, step } } } } }, note: `widens the step of ${ra.base}: every copy moves` };
}
/** Where the surfaces of two triangle sets meet inside box (voxels of size cs): the box of the shared voxels, or null. */
function meet(ta, tb, box, cs) {
  const pa = surfacePoints(ta, box, cs / 2), cells = new Set();
  if (!pa.length) return null;
  const key = (p) => `${Math.floor(p[0] / cs)},${Math.floor(p[1] / cs)},${Math.floor(p[2] / cs)}`;
  for (const p of pa) cells.add(key(p));
  let hit = null;
  for (const p of surfacePoints(tb, box, cs / 2)) {
    if (!cells.has(key(p))) continue;
    if (!hit) hit = { min: p.slice(), max: p.slice() };
    else for (let q = 0; q < 3; q++) { hit.min[q] = Math.min(hit.min[q], p[q]); hit.max[q] = Math.max(hit.max[q], p[q]); }
  }
  return hit;
}
function partAt(parts, src) {
  let p = { parts };
  for (const x of src || []) { if (x === 'parts') continue; p = p?.parts?.[x]; }
  return p;
}
/** The stored avoid list of a scatter (for its fix). */
function rawAvoid(def, S, s) { return [].concat(partAt(def.parts, S.names.get(s.name)?.src)?.avoid ?? []); }
/** The stored at of a placement with one component replaced (stored units). */
function atWith(def, S, o, comp, v) {
  const p = partAt(def.parts, S.names.get(o.name)?.src);
  const at = Array.isArray(p?.at) ? p.at.map(Number) : [0, 0, 0];
  while (at.length < 3) at.push(0);
  at[comp] = v;
  return at.map(r3);
}
const selfOrAll = (S, only) => (only ? S.objects.filter((o) => only.has(o.name)) : S.objects);

function floating(S, def, k, only) {
  const out = [], tol = TOL_FLOAT_M * S.upm;
  const { H } = objectHash(S);
  for (const o of selfOrAll(S, only)) {
    if (o.ground || o.float) continue;
    const b = S.boxOf(o), c = centre(b);
    // highest surface under the centre (or a footprint corner), at or below the object's bottom
    let best = null;
    const probe = (x, z) => {
      const cand = [...H.near(x, z, x, z)].map((e) => e.o);
      if (S.ground) for (const g of S.objects) if (g.ground) cand.push(g);
      for (const t of cand) {
        if (t === o) continue;
        const tb = S.boxOf(t);
        if (x < tb.min[0] || x > tb.max[0] || z < tb.min[2] || z > tb.max[2] || tb.min[1] > b.min[1] + tol) continue;
        const h = heightAt(S.tsOf(t), x, z, b.min[1] + tol);
        if (h && (best === null || h.y > best)) best = h.y;
      }
    };
    probe(c[0], c[2]);
    const hx = (b.max[0] - b.min[0]) / 4, hz = (b.max[2] - b.min[2]) / 4;
    if (best === null) for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) probe(c[0] + dx, c[2] + dz);
    if (best === null && S.ground) continue; // nothing under it: reported as off_ground
    const gap = b.min[1] - (best ?? 0);
    if (gap <= tol) continue;
    const n = o.name, down = [0, -gap * k, 0];
    const cands = o.kind === 'copy'
      ? [{ fix: moveFix(n, down) }, { fix: { set: { [n]: { on: 'below', move: [0, r3(-o.y * k), 0] } } } }]
      : o.onSet ? [{ fix: { set: { [n]: { at: atWith(def, S, o, 1, 0) } } } }, { fix: moveFix(n, down) }, { fix: { set: { [n]: { on: 'below', at: atWith(def, S, o, 1, 0) } } } }]
        : [{ fix: { set: { [n]: { on: 'below', at: atWith(def, S, o, 1, 0) } } } }, { fix: { set: { [n]: { at: atWith(def, S, o, 1, 0) } } } }, { fix: moveFix(n, down) }];
    out.push({ issue: 'floating', key: `floating|${n}`, name: n, gap_m: r2(gap / S.upm), cands, or: 'float:true if it is meant to hang or fly' });
  }
  return out;
}
/** Sunk into its own support (or below y = 0 without a ground) deeper than its class allows. */
function sunk(S, k, only) {
  const out = [];
  for (const o of selfOrAll(S, only)) {
    if (o.ground || o.float) continue;
    const b = S.boxOf(o), c = centre(b), h = b.max[1] - b.min[1];
    const cls = S.models.get(o.model)?.class;
    const tol = Math.max(TOL_FLOAT_M, SINK_M[cls] ?? 0) * S.upm;
    let depth = 0, into = null;
    for (const n of o.support) {
      const t = S.byName.get(n);
      if (!t) continue;
      const hh = heightAt(S.tsOf(t), c[0], c[2], b.min[1] + h * 0.5);
      if (hh && hh.y - b.min[1] > depth) { depth = hh.y - b.min[1]; into = n; }
    }
    if (!S.ground && -b.min[1] > depth) { depth = -b.min[1]; into = 'y=0'; }
    if (depth <= tol) continue;
    out.push({ issue: 'sunk', key: `sunk|${o.name}`, name: o.name, depth_m: r2(depth / S.upm), into, tolerance_m: r2(tol / S.upm), cands: [{ fix: moveFix(o.name, [0, depth * k, 0]) }], hint: `lift it onto ${into}` });
  }
  return out;
}

/** Ground cells: valid where the ground's surface is under the cell centre (or the scene box without a ground). */
function groundGrid(S, bounds) {
  const gObjs = S.ground ? S.objects.filter((o) => o.name === S.ground || o.groups.includes(S.ground)) : [];
  let x0 = bounds.min[0], z0 = bounds.min[2], x1 = bounds.max[0], z1 = bounds.max[2];
  if (gObjs.length) { const bs = gObjs.map((o) => S.boxOf(o)); x0 = Math.min(...bs.map((b) => b.min[0])); z0 = Math.min(...bs.map((b) => b.min[2])); x1 = Math.max(...bs.map((b) => b.max[0])); z1 = Math.max(...bs.map((b) => b.max[2])); }
  const ext = Math.max(x1 - x0, z1 - z0);
  if (!(ext > 0)) return null;
  const cs = Math.max(S.upm, ext / 48), W = Math.max(1, Math.ceil((x1 - x0) / cs)), H = Math.max(1, Math.ceil((z1 - z0) / cs));
  const valid = new Uint8Array(W * H), used = new Uint8Array(W * H), onPath = new Uint8Array(W * H), open = new Uint8Array(W * H);
  const reach = REACH_M * S.upm;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * cs, z = z0 + (j + 0.5) * cs, c = j * W + i;
    valid[c] = gObjs.length ? (gObjs.some((o) => heightAt(S.tsOf(o), x, z)) ? 1 : 0) : 1;
    if (!valid[c]) continue;
    for (const pth of S.spec.paths) if (nearestOnPolyline(x, z, pth.pts).d <= pth.width / 2) { onPath[c] = 1; break; }
    for (const op of S.spec.open) if (op.poly ? pointInPoly(x, z, op.poly) : nearestOnPolyline(x, z, op.path.pts).d <= op.path.width / 2) { open[c] = 1; break; }
    if (onPath[c] || open[c]) used[c] = 1;
  }
  // every object and scatter instance marks the cells within reach of its box
  const mark = (b) => {
    const i0 = Math.max(0, Math.floor((b.min[0] - reach - x0) / cs - 0.5)), i1 = Math.min(W - 1, Math.ceil((b.max[0] + reach - x0) / cs - 0.5));
    const j0 = Math.max(0, Math.floor((b.min[2] - reach - z0) / cs - 0.5)), j1 = Math.min(H - 1, Math.ceil((b.max[2] + reach - z0) / cs - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + (i + 0.5) * cs, z = z0 + (j + 0.5) * cs;
      if (x > b.min[0] - reach && x < b.max[0] + reach && z > b.min[2] - reach && z < b.max[2] + reach) used[j * W + i] = 1;
    }
  };
  for (const o of S.objects) if (!gObjs.includes(o)) mark(S.boxOf(o));
  for (const s of S.scatters) for (const q of s.inst) mark(instBox(S, q));
  let nv = 0, nu = 0;
  for (let c = 0; c < W * H; c++) if (valid[c]) { nv++; if (used[c]) nu++; }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const quadrants = {};
  for (const [q, fx, fz] of [['NW (-x,-z)', -1, -1], ['NE (+x,-z)', 1, -1], ['SW (-x,+z)', -1, 1], ['SE (+x,+z)', 1, 1]]) {
    let v = 0, u = 0;
    const free = new Uint8Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = x0 + (i + 0.5) * cs, z = z0 + (j + 0.5) * cs, c = j * W + i;
      if (!valid[c] || Math.sign(x - cx || fx) !== fx || Math.sign(z - cz || fz) !== fz) continue;
      v++; if (used[c]) u++; else free[c] = 1;
    }
    const rect = largestRect(free, W, H);
    quadrants[q] = { coverage: v ? r2(u / v) : null, area_m2: Math.round((v * cs * cs) / (S.upm * S.upm)), ...(rect ? { largest_empty_m: [r2((rect.w * cs) / S.upm), r2((rect.h * cs) / S.upm)], empty_centre: [x0 + (rect.i + rect.w / 2) * cs, z0 + (rect.j + rect.h / 2) * cs], empty_rect: [x0 + rect.i * cs, z0 + rect.j * cs, x0 + (rect.i + rect.w) * cs, z0 + (rect.j + rect.h) * cs] } : {}), cells: v };
  }
  return { x0, z0, x1, z1, cs, W, H, valid, used, onPath, area: nv * cs * cs, coverage: nv ? r2(nu / nv) : 0, quadrants: Object.fromEntries(Object.entries(quadrants).map(([q, v]) => [q, { coverage: v.coverage, area_m2: v.area_m2, ...(v.largest_empty_m ? { largest_empty_m: v.largest_empty_m, centre_m: v.empty_centre.map((t) => r2(t / S.upm)) } : {}) }])), raw: quadrants, gObjs };
}

function offGround(S, def, k, G, only) {
  if (!S.ground) return [];
  const out = [];
  const gObjs = G ? G.gObjs : S.objects.filter((o) => o.name === S.ground || o.groups.includes(S.ground));
  // nearest point of the ground (its own grid when there is one, else the ground boxes)
  const nearestGround = (c) => {
    if (G) {
      let best = null;
      for (let j = 0; j < G.H; j++) for (let i = 0; i < G.W; i++) {
        if (!G.valid[j * G.W + i]) continue;
        const x = G.x0 + (i + 0.5) * G.cs, z = G.z0 + (j + 0.5) * G.cs, d = Math.hypot(x - c[0], z - c[2]);
        if (!best || d < best.d) best = { d, x, z };
      }
      return best;
    }
    let best = null;
    for (const g of gObjs) { const b = S.boxOf(g); const x = Math.max(b.min[0], Math.min(b.max[0], c[0])), z = Math.max(b.min[2], Math.min(b.max[2], c[2])), d = Math.hypot(x - c[0], z - c[2]); if (!best || d < best.d) best = { d, x, z }; }
    return best;
  };
  for (const o of selfOrAll(S, only)) {
    if (o.ground || o.float || gObjs.includes(o)) continue;
    const c = centre(S.boxOf(o));
    if (gObjs.some((g) => heightAt(S.tsOf(g), c[0], c[2]))) continue;
    // supported by another object (a ship on a landing pad off the deck) is fine
    if (o.support.length && !o.support.every((n) => n === S.ground)) continue;
    const best = nearestGround(c);
    const b = S.boxOf(o), half = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2;
    const cands = [];
    if (best) {
      const d = Math.hypot(best.x - c[0], best.z - c[2]) || 1, f = (d + half + 0.1 * S.upm) / d;
      cands.push({ fix: moveFix(o.name, [(best.x - c[0]) * k, 0, (best.z - c[2]) * k]) }, { fix: moveFix(o.name, [(best.x - c[0]) * f * k, 0, (best.z - c[2]) * f * k]) });
    }
    if (o.kind === 'copy') cands.push({ fix: { remove: [o.name] }, note: 'removes this one copy' });
    out.push({ issue: 'off_ground', key: `off_ground|${o.name}`, name: o.name, distance_m: best ? r2(best.d / S.upm) : null, cands, or: 'float:true if it is meant to be off the ground (a distant platform)' });
  }
  for (const mi of S.misses) {
    if (only && !only.has(mi.name)) continue;
    const o = S.byName.get(mi.name);
    if (!o || o.float || out.some((x) => x.name === mi.name)) continue;
    const cands = [{ fix: { set: { [mi.name]: { on: 'below' } } } }];
    if (o.kind === 'copy') cands.push({ fix: { remove: [mi.name] }, note: 'removes this one copy' });
    out.push({ issue: 'off_ground', key: `off_ground|${mi.name}`, name: mi.name, on: mi.on, detail: mi.region ? `outside region ${mi.on}` : `nothing of ${mi.on} under it`, cands });
  }
  return out;
}
/** Objects standing on a declared path (walkable space): copies made along that path and walkable objects are fine. */
function onPath(S, k, only) {
  const out = [];
  if (!S.spec.paths.some((p) => p.width > 0)) return out;
  for (const o of selfOrAll(S, only)) {
    if (o.ground || o.float || o.walkable) continue;
    const f = S.footOf(o), c = centre(f), half = Math.max(f.max[0] - f.min[0], f.max[2] - f.min[2]) / 2;
    for (const pth of S.spec.paths) {
      if (!(pth.width > 0) || o.along === pth.name) continue;
      const nn = nearestOnPolyline(c[0], c[2], pth.pts);
      if (nn.d >= pth.width / 2) continue;
      const dir = nn.d > 1e-9 ? [(c[0] - nn.p[0]) / nn.d, (c[2] - nn.p[1]) / nn.d] : [-nn.dir[1], nn.dir[0]];
      const pad = 0.1 * S.upm, out1 = pth.width / 2 + half + pad - nn.d, out2 = nn.d + pth.width / 2 + half + pad;
      out.push({ issue: 'on_path', key: `on_path|${o.name}`, name: o.name, path: pth.name, distance_m: r2(nn.d / S.upm), path_half_width_m: r2(pth.width / 2 / S.upm),
        // off the path to either side; then further out, or shifted along the path, when that side is taken
        cands: [[out1, 0], [-out2, 0], [out1 + S.upm, 0], [-(out2 + S.upm), 0], ...[1, -1].flatMap((sg) => [[out1, sg * (half * 2 + S.upm)], [-out2, sg * (half * 2 + S.upm)]])]
          .map(([o1, al]) => ({ fix: moveFix(o.name, [(dir[0] * o1 + nn.dir[0] * al) * k, 0, (dir[1] * o1 + nn.dir[1] * al) * k]) })),
        or: `walkable:true if it is meant to be walked on, or narrow the path` });
      break;
    }
  }
  return out;
}

function scatterIssues(S, scatOnly) {
  const out = [];
  for (const s of S.scatters) {
    if (scatOnly && !scatOnly.has(s.name)) continue;
    if (s.asked > SCATTER_CAP) out.push({ issue: 'scatter_cap', key: `scatter_cap|${s.name}`, name: s.name, asked: s.asked, placed: s.inst.length, cap: SCATTER_CAP, detail: `one scatter places at most ${SCATTER_CAP}`, cands: [{ fix: { set: { [s.name]: { count: SCATTER_CAP } } } }], or: `split it into scatters of up to ${SCATTER_CAP} each` });
    if (s.inst.length >= s.requested * 0.9) continue;
    const top = Object.entries(s.rejected).sort((a, b) => b[1] - a[1])[0];
    // the count that fits (what was placed, or a little less: fewer darts are thrown for a lower count);
    // a spacing the user set is theirs and is never lowered
    const cands = [{ fix: { set: { [s.name]: { count: s.inst.length } } } }, { fix: { set: { [s.name]: { count: Math.max(0, Math.floor(s.inst.length * 0.9)) } } } }, { fix: { set: { [s.name]: { count: Math.max(0, Math.floor(s.inst.length * 0.75)) } } } }];
    if (top[0] === 'spacing' && !s.min_distance_set) {
      const fitD = Math.sqrt((0.5 * s.area) / Math.max(1, s.requested));
      if (fitD >= s.own) cands.unshift({ fix: { set: { [s.name]: { min_distance: r3(fitD / S.upm) } } } });
    }
    out.push({ issue: 'scatter_short', key: `scatter_short|${s.name}`, name: s.name, placed: s.inst.length, requested: s.requested, most_rejected: top[0], cands, or: `${s.min_distance_set ? `min_distance ${r3(s.min_distance / S.upm)} m kept (it is yours); ` : ''}or give it more room: a larger within / on, fewer avoid rules` });
  }
  return out;
}

/** Empty quadrants as suggestions (text, never a command): open areas and paths count as used. */
function emptyAreas(S, def, k, G) {
  if (!G) return [];
  // too small for quadrants to mean anything
  if (Math.max(G.x1 - G.x0, G.z1 - G.z0) < MIN_QUAD_M * S.upm) return [];
  const out = [];
  for (const [q, v] of Object.entries(G.raw)) {
    if (!v.cells || v.coverage === null || v.coverage >= EMPTY_SHARE || v.cells < (G.W * G.H) * 0.05 || !v.empty_rect) continue;
    const [ex0, ez0, ex1, ez1] = v.empty_rect.map((t) => r2(t * k));
    out.push({ quadrant: q, coverage: v.coverage, largest_empty_m: v.largest_empty_m, centre_m: v.empty_centre.map((t) => r2(t / S.upm)),
      suggest: `${q} is empty (coverage ${v.coverage}, ${v.largest_empty_m.join(' x ')} m free around [${r2(v.empty_centre[0] * k)}, ${r2(v.empty_centre[1] * k)}]): place something there, or mark it open on purpose: update {scene:{open:[[[${ex0},${ez0}],[${ex1},${ez0}],[${ex1},${ez1}],[${ex0},${ez1}]]]}}` });
  }
  return out;
}
/**
 * Plan view (top, -z up): '.' ground, '=' path, ',' region, letters = placed objects (their triangles seen
 * from above; bigger objects first, smaller ones drawn over them), '*' scatter, '!' an overlap from the issues.
 */
function planMap(S, bounds, G, issues = []) {
  const x0 = bounds.min[0], z0 = bounds.min[2], ex = bounds.max[0] - x0, ez = bounds.max[2] - z0;
  const W = Math.max(8, Math.min(56, Math.round(56 * (ex >= ez ? 1 : ex / ez)))), H = Math.max(4, Math.min(28, Math.round((W * ez) / (ex || 1) / 2)));
  const sx = ex / W || 1, sz = ez / H || 1;
  const rows = Array.from({ length: H }, () => Array(W).fill(' '));
  const cell = (x, z) => { const i = Math.floor((x - x0) / sx), j = Math.floor((z - z0) / sz); return i >= 0 && j >= 0 && i < W && j < H ? [i, j] : null; };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * sx, z = z0 + (j + 0.5) * sz;
    if (G) { const gi = Math.floor((x - G.x0) / G.cs), gj = Math.floor((z - G.z0) / G.cs); if (gi >= 0 && gj >= 0 && gi < G.W && gj < G.H && G.valid[gj * G.W + gi]) rows[j][i] = '.'; }
    for (const rg of S.spec.regions) if (pointInPoly(x, z, rg.poly)) rows[j][i] = ',';
    for (const pth of S.spec.paths) if (nearestOnPolyline(x, z, pth.pts).d <= Math.max(pth.width / 2, sx / 2)) { rows[j][i] = '='; break; }
  }
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', legend = {};
  const inside = (b) => b.max[0] >= x0 && b.min[0] <= x0 + ex && b.max[2] >= z0 && b.min[2] <= z0 + ez;
  const placed = S.objects.filter((o) => !o.ground && inside(S.boxOf(o))).map((o) => ({ o, b: S.boxOf(o) })).sort((a, b) => volume(b.b) - volume(a.b));
  const base = (o) => (o.kind === 'copy' ? S.names.get(o.name)?.base ?? o.name : o.name);
  const letterOf = new Map();
  let n = 0;
  for (const { o } of placed) {
    const key = base(o);
    if (!letterOf.has(key)) { const ch = n < letters.length ? letters[n++] : '#'; letterOf.set(key, ch); legend[ch] = legend[ch] ? `${legend[ch]}, ${key}` : key; }
  }
  const s = Math.min(sx, sz) / 2;
  for (const { o } of placed) {
    const ch = letterOf.get(base(o));
    const t = S.tsOf(o).t;
    // every triangle seen from above, sampled at half a map cell
    for (let q = 0; q < t.length; q += 9) {
      const L = Math.max(Math.hypot(t[q + 3] - t[q], t[q + 5] - t[q + 2]), Math.hypot(t[q + 6] - t[q], t[q + 8] - t[q + 2]));
      const m = Math.max(1, Math.min(24, Math.ceil(L / s)));
      for (let a = 0; a <= m; a++) for (let b = 0; b <= m - a; b++) {
        const u = a / m, v = b / m, w = 1 - u - v;
        const c = cell(t[q] * w + t[q + 3] * u + t[q + 6] * v, t[q + 2] * w + t[q + 5] * u + t[q + 8] * v);
        if (c) rows[c[1]][c[0]] = ch;
      }
    }
  }
  for (const sc of S.scatters) for (const q of sc.inst) { const c = cell(q.x, q.z); if (c && (rows[c[1]][c[0]] === '.' || rows[c[1]][c[0]] === ' ' || rows[c[1]][c[0]] === ',')) rows[c[1]][c[0]] = '*'; }
  for (const x of issues) if (x.issue === 'overlap' && x.at_m) { const c = cell(x.at_m[0] * S.upm, x.at_m[1] * S.upm); if (c) rows[c[1]][c[0]] = '!'; }
  return { rows: rows.map((r) => r.join('')), legend, key: "top view, -z up; '.' ground, '=' path, ',' region, letters = objects (legend), '*' scatter, '!' overlap", cell_m: [r2(sx / S.upm), r2(sz / S.upm)], origin_m: [r2(x0 / S.upm), r2(z0 / S.upm)] };
}
