// Scene feedback in numbers (package E1): counts, bounds and footprint in metres, unique and drawn
// triangles, draw calls, and the issues a weak model can act on: overlaps between placed objects,
// floating objects, objects off the ground, scatter shortfalls, empty quadrants. Every issue carries
// the one edit that fixes it (an art_model update patch). check {name} adds the plan map and pages.
import { boxOverlap, surfacePoints, largestRect, nearestOnPolyline, pointInPoly, heightAt } from './geom.js';
import { isSmooth } from '../model/style.js';

const TOL_OVERLAP_M = 0.03, TOL_FLOAT_M = 0.05, REACH_M = 1.5, EMPTY_SHARE = 0.15, PAGE = 12;
const r2 = (v) => +(+v).toFixed(2);
const r3 = (v) => +(+v).toFixed(3);

/** Stored units per model unit: smooth stores metres (internal 1/32 m), pixel stores px (= model units). */
const storedK = (def, upm) => (isSmooth(def) ? 1 / upm : 1);

/**
 * The scene numbers and issues of a built scene. def = the stored definition (edits are written in its
 * units); opts {full, page}. -> {summary (always), issues (all, sorted), plan?, coverage?}
 */
export function sceneReport(built, def, opts = {}) {
  const S = built.scene, upm = S.upm, m = (v) => v / upm, k = storedK(def, upm), su = (v) => r3(v * k);
  const objs = S.objects, scat = S.scatters;
  // ---- counts
  const byModel = {};
  for (const o of objs) byModel[o.model] = (byModel[o.model] || 0) + 1;
  for (const s of scat) for (const q of s.inst) byModel[q.model] = (byModel[q.model] || 0) + 1;
  const scattered = scat.reduce((a, s) => a + s.inst.length, 0);
  // ---- triangles and draw calls: one mesh per placed model (unique) x its placements (drawn)
  let unique = S.rootTriangles, drawn = S.rootTriangles, dcInst = S.rootKeys.length;
  const keys = new Set(S.rootKeys);
  for (const [name, n] of Object.entries(byModel)) {
    const mi = S.models.get(name);
    unique += mi.triangles; drawn += mi.triangles * n; dcInst += mi.groups;
    for (const kk of mi.texKeys) keys.add(kk);
  }
  // ---- bounds (all objects and scatter instances, plus the root parts)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const grow = (b) => { for (let q = 0; q < 3; q++) { min[q] = Math.min(min[q], b.min[q]); max[q] = Math.max(max[q], b.max[q]); } };
  for (const o of objs) grow(S.boxOf(o));
  for (const s of scat) for (const q of s.inst) grow(instBox(S, q));
  if (S.rootTriangles) grow(built.mesh.bounds());
  if (min[0] === Infinity) for (let q = 0; q < 3; q++) { min[q] = 0; max[q] = 0; }
  const ground = groundGrid(S, { min, max });
  const issues = [
    ...overlaps(S, def, k), ...floating(S, def, k), ...offGround(S, def, k, ground), ...scatterIssues(S, def), ...emptyAreas(S, def, k, ground),
  ];
  const counts = {};
  for (const x of issues) counts[x.issue] = (counts[x.issue] || 0) + 1;
  const summary = {
    objects: objs.length + scattered, placed: objs.filter((o) => o.kind === 'placed').length, copies: objs.filter((o) => o.kind === 'copy').length, scattered,
    by_model: byModel,
    bounds_m: { min: min.map((v) => r2(m(v))), max: max.map((v) => r2(m(v))), size: max.map((v, q) => r2(m(v - min[q]))) },
    ...(ground ? { ground: { name: S.ground, area_m2: Math.round(ground.area / (upm * upm)), coverage: ground.coverage } } : {}),
    triangles: { unique, drawn, note: 'unique = one mesh per placed model (what the glb stores); drawn = every placement (what the GPU draws)' },
    draw_calls: { instanced: dcInst, merged: keys.size },
    ...(scat.length ? { scatter: scat.map((s) => ({ name: s.name, placed: s.inst.length, requested: s.requested, on: s.on, rejected: s.rejected, min_distance_m: r2(m(s.min_distance)) })) } : {}),
    issues: issues.length ? counts : 'none',
  };
  const out = { summary, issues };
  if (opts.full) {
    out.coverage = ground ? ground.quadrants : null;
    // the plan map frames the place itself: objects meant to float far away (a vista) are left out
    const near = S.objects.filter((o) => !o.float).map((o) => S.boxOf(o));
    const mb = near.length ? { min: [0, 1, 2].map((q) => Math.min(...near.map((b) => b.min[q]))), max: [0, 1, 2].map((q) => Math.max(...near.map((b) => b.max[q]))) } : { min, max };
    out.plan = planMap(S, mb, ground, issues);
  }
  return out;
}

/** create / update / info: the summary, the first issues with their fixes, and where to look next. */
export function sceneBrief(built, def) {
  const r = sceneReport(built, def);
  return { ...r.summary, ...(r.issues.length ? { first_issues: r.issues.slice(0, 3) } : {}), check: `art_model check {name:"${def.name}"} = every issue with its fix + a plan map` };
}

/** check {name, page?}: summary, issues paged (12 per page), coverage per quadrant, plan map. */
export function sceneCheck(built, def, page = 1) {
  const r = sceneReport(built, def, { full: true });
  const pages = Math.max(1, Math.ceil(r.issues.length / PAGE)), p = Math.max(1, Math.min(pages, Math.round(Number(page) || 1)));
  return {
    model: def.name, pass: !r.issues.length, ...r.summary,
    ...(r.coverage ? { coverage: r.coverage } : {}),
    issues: r.issues.slice((p - 1) * PAGE, p * PAGE), page: `${p}/${pages}`, ...(p < pages ? { next_page: `art_model check {name:"${def.name}", page:${p + 1}}` } : {}),
    plan: r.plan,
    next: r.issues.length ? `apply a fix: art_model update {name:"${def.name}", ...fix}; the reply re-checks` : `art_model preview {name:"${def.name}"}, then export {name:"${def.name}"} (instanced glb + scene manifest)`,
  };
}

// ---------- helpers ----------
function instBox(S, q) {
  const lb = S.models.get(q.model).lb;
  const s = Math.hypot(q.M[0], q.M[4], q.M[8]);
  const r = Math.max(Math.abs(lb.min[0]), Math.abs(lb.max[0]), Math.abs(lb.min[2]), Math.abs(lb.max[2])) * s;
  return { min: [q.x - r, q.M[7] + lb.min[1] * s, q.z - r], max: [q.x + r, q.M[7] + lb.max[1] * s, q.z + r] };
}
const centre = (b) => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
/** The stored part a placement name edits: itself, or the group / repeat it is a copy of. */
const editName = (S, o) => (o.kind === 'copy' ? S.names.get(o.name)?.base ?? o.name : o.name);
const supports = (a, b) => a.support.includes(b.name) || b.support.includes(a.name) || a.support.some((n) => b.groups.includes(n)) || b.support.some((n) => a.groups.includes(n));

function overlaps(S, def, k) {
  const out = [], tol = TOL_OVERLAP_M * S.upm;
  const list = S.objects.filter((o) => !o.ground).map((o) => ({ o, b: S.boxOf(o) })).sort((x, y) => x.b.min[0] - y.b.min[0]);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length && list[j].b.min[0] < list[i].b.max[0]; j++) {
      const A = list[i], B = list[j];
      const ov = boxOverlap(A.b, B.b);
      if (ov.some((v) => v <= tol) || supports(A.o, B.o)) continue;
      // narrow test: surfaces of both inside the shared box meet (voxels of ~1/12 of the box)
      const box = { min: [0, 1, 2].map((q) => Math.max(A.b.min[q], B.b.min[q])), max: [0, 1, 2].map((q) => Math.min(A.b.max[q], B.b.max[q])) };
      const cs = Math.max(Math.max(...ov) / 12, 0.05 * S.upm);
      const hit = meet(S.tsOf(A.o), S.tsOf(B.o), box, cs);
      if (!hit) continue;
      // depth = the extent of the region where the surfaces meet (not the boxes); the smaller object moves
      // out along x or z by that extent + 0.1 m; an object standing on another
      // (a tree on its bed) moves with its support, and a repeat copy is skipped instead
      const ext = [0, 1, 2].map((q) => Math.max(hit.max[q] - hit.min[q], cs));
      const [mv, still] = volume(A.b) <= volume(B.b) ? [A, B] : [B, A];
      // away from where they touch: the axis (x or z) on which the mover's centre is furthest from the contact
      const hc = centre(hit), mc = centre(mv.b), off = [mc[0] - hc[0], 0, mc[2] - hc[2]];
      const ax = Math.abs(off[0]) >= Math.abs(off[2]) ? 0 : 2, dir = off[ax] !== 0 ? Math.sign(off[ax]) : centre(mv.b)[ax] >= centre(still.b)[ax] ? 1 : -1;
      const d = (ext[ax] + 0.1 * S.upm) * dir;
      const move = (ax === 0 ? [d * k, 0, 0] : [0, 0, d * k]).map(r3);
      out.push({ issue: 'overlap', a: mv.o.name, b: still.o.name, depth_m: r2(Math.min(ext[0], ext[2]) / S.upm), at_m: [(hit.min[0] + hit.max[0]) / 2, (hit.min[2] + hit.max[2]) / 2].map((v) => r2(v / S.upm)), fix: moveFix(S, mv.o, move, still.o), ...(mv.o.kind === 'copy' ? { or: { set: { [editName(S, mv.o)]: { move } } } } : {}) });
      if (out.length >= 200) break;
    }
    if (out.length >= 200) break;
  }
  out.sort((x, y) => y.depth_m - x.depth_m);
  // scatter instances that sit in a placed object they were not told to avoid
  for (const s of S.scatters) {
    const hit = new Map();
    for (const q of s.inst) {
      const qb = instBox(S, q);
      for (const { o, b } of list) {
        if (s.targets.includes(o.name) || o.name === q.of || boxOverlap(qb, b).some((v) => v <= tol)) continue;
        if (!surfacePoints(S.tsOf(o), qb, Math.max((qb.max[0] - qb.min[0]) / 3, 0.02 * S.upm), 1).length) continue;
        hit.set(o.name, (hit.get(o.name) || 0) + 1);
      }
    }
    for (const [n, c] of hit) out.push({ issue: 'overlap', a: `${s.name} (${c} instances)`, b: n, fix: { set: { [s.name]: { avoid: [...new Set([...rawAvoid(def, S, s), n])] } } } });
  }
  return out;
}
const volume = (b) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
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
/** The edit that moves an object out: itself, or its support root with everything standing on it; a repeat copy is skipped. */
function moveFix(S, o, move, still = null) {
  if (o.kind === 'copy') return { remove: [o.name] };
  // climb to the support root, but not onto something the other object also stands on (two benches on one terrace)
  const shared = new Set();
  for (let t = still, n = 0; t && n < 8; n++) { for (const x of t.support) shared.add(x); t = t.support.map((x) => S.byName.get(x)).find(Boolean); }
  let root = o;
  for (let n = 0; n < 8; n++) {
    const up = root.support.map((x) => S.byName.get(x)).find((t) => t && !t.ground && t.kind !== 'copy' && !shared.has(t.name));
    if (!up) break;
    root = up;
  }
  const deps = new Set([root.name]);
  for (let grew = true; grew;) { grew = false; for (const t of S.objects) if (!deps.has(t.name) && t.kind !== 'copy' && t.support.some((x) => deps.has(x))) { deps.add(t.name); grew = true; } }
  return { set: Object.fromEntries([...deps].map((n) => [n, { move }])) };
}
/** The stored avoid list of a scatter (for its fix). */
function rawAvoid(def, S, s) {
  let p = { parts: def.parts };
  for (const x of S.names.get(s.name)?.src || []) p = x === 'parts' ? { parts: p.parts } : p.parts ? p.parts[x] : p[x];
  return [].concat(p?.avoid ?? []);
}

function floating(S, def, k) {
  const out = [], tol = TOL_FLOAT_M * S.upm;
  for (const o of S.objects) {
    if (o.ground || o.float) continue;
    const b = S.boxOf(o), c = centre(b);
    // highest surface under the centre (or a footprint corner), at or below the object's bottom
    let best = null;
    const probe = (x, z) => {
      for (const t of S.objects) {
        if (t === o) continue;
        const tb = S.boxOf(t);
        if (x < tb.min[0] || x > tb.max[0] || z < tb.min[2] || z > tb.max[2] || tb.min[1] > b.min[1] + tol) continue;
        const h = surfaceUnder(S.tsOf(t), x, z, b.min[1] + tol);
        if (h !== null && (best === null || h > best)) best = h;
      }
    };
    probe(c[0], c[2]);
    const hx = (b.max[0] - b.min[0]) / 4, hz = (b.max[2] - b.min[2]) / 4;
    if (best === null) for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) probe(c[0] + dx, c[2] + dz);
    if (best === null && S.ground) continue; // nothing under it: reported as off_ground
    const gap = b.min[1] - (best ?? 0);
    if (gap > tol) out.push({ issue: 'floating', name: o.name, gap_m: r2(gap / S.upm), fix: o.kind === 'copy' ? { remove: [o.name] } : { set: { [editName(S, o)]: o.onSet ? { at: atWith(def, S, o, 1, 0) } : { on: 'below', at: atWith(def, S, o, 1, 0) } } }, or: 'float:true if it is meant to hang or fly' });
  }
  return out;
}
/** Highest surface of a triangle set under (x, z) not above maxY (null = none). */
const surfaceUnder = (ts, x, z, maxY) => { const h = heightAt(ts, x, z, maxY); return h ? h.y : null; };

/** The stored at of a placement with one component replaced (stored units). */
function atWith(def, S, o, comp, v) {
  let p = { parts: def.parts };
  for (const x of S.names.get(o.name)?.src || []) p = x === 'parts' ? { parts: p.parts } : p.parts ? p.parts[x] : p[x];
  const at = Array.isArray(p?.at) ? p.at.map(Number) : [0, 0, 0];
  while (at.length < 3) at.push(0);
  at[comp] = v;
  return at.map(r3);
}

/** Ground cells: valid where the ground's surface is under the cell centre (or the scene box without a ground). */
function groundGrid(S, bounds) {
  const gObjs = S.ground ? S.objects.filter((o) => o.name === S.ground || o.groups.includes(S.ground)) : [];
  let x0 = bounds.min[0], z0 = bounds.min[2], x1 = bounds.max[0], z1 = bounds.max[2];
  if (gObjs.length) { const bs = gObjs.map((o) => S.boxOf(o)); x0 = Math.min(...bs.map((b) => b.min[0])); z0 = Math.min(...bs.map((b) => b.min[2])); x1 = Math.max(...bs.map((b) => b.max[0])); z1 = Math.max(...bs.map((b) => b.max[2])); }
  const ext = Math.max(x1 - x0, z1 - z0);
  if (!(ext > 0)) return null;
  const cs = Math.max(S.upm, ext / 48), W = Math.max(1, Math.ceil((x1 - x0) / cs)), H = Math.max(1, Math.ceil((z1 - z0) / cs));
  const valid = new Uint8Array(W * H), used = new Uint8Array(W * H), onPath = new Uint8Array(W * H);
  const reach = REACH_M * S.upm;
  const others = S.objects.filter((o) => !gObjs.includes(o)).map((o) => S.boxOf(o));
  const scat = S.scatters.flatMap((s) => s.inst.map((q) => instBox(S, q)));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * cs, z = z0 + (j + 0.5) * cs, c = j * W + i;
    valid[c] = gObjs.length ? (gObjs.some((o) => heightAt(S.tsOf(o), x, z)) ? 1 : 0) : 1;
    if (!valid[c]) continue;
    for (const pth of S.spec.paths) if (nearestOnPolyline(x, z, pth.pts).d <= pth.width / 2) { onPath[c] = 1; break; }
    if (onPath[c]) { used[c] = 1; continue; }
    for (const b of others) if (x > b.min[0] - reach && x < b.max[0] + reach && z > b.min[2] - reach && z < b.max[2] + reach) { used[c] = 1; break; }
    if (!used[c]) for (const b of scat) if (x > b.min[0] - reach && x < b.max[0] + reach && z > b.min[2] - reach && z < b.max[2] + reach) { used[c] = 1; break; }
  }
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
  return { x0, z0, cs, W, H, valid, used, onPath, area: nv * cs * cs, coverage: nv ? r2(nu / nv) : 0, quadrants: Object.fromEntries(Object.entries(quadrants).map(([q, v]) => [q, { coverage: v.coverage, area_m2: v.area_m2, ...(v.largest_empty_m ? { largest_empty_m: v.largest_empty_m, centre_m: v.empty_centre.map((t) => r2(t / S.upm)) } : {}) }])), raw: quadrants, gObjs };
}

function offGround(S, def, k, G) {
  if (!S.ground || !G) return [];
  const out = [];
  const gObjs = G.gObjs;
  for (const o of S.objects) {
    if (o.ground || o.float || gObjs.includes(o)) continue;
    const c = centre(S.boxOf(o));
    if (gObjs.some((g) => heightAt(S.tsOf(g), c[0], c[2]))) continue;
    // nearest valid ground cell centre
    let best = null;
    for (let j = 0; j < G.H; j++) for (let i = 0; i < G.W; i++) {
      if (!G.valid[j * G.W + i]) continue;
      const x = G.x0 + (i + 0.5) * G.cs, z = G.z0 + (j + 0.5) * G.cs, d = Math.hypot(x - c[0], z - c[2]);
      if (!best || d < best.d) best = { d, x, z };
    }
    // supported by another object (a ship on a landing pad off the deck) is fine
    if (o.support.length && !o.support.every((n) => n === S.ground)) continue;
    const move = best ? [(best.x - c[0]) * k, 0, (best.z - c[2]) * k].map(r3) : null;
    out.push({ issue: 'off_ground', name: o.name, distance_m: best ? r2(best.d / S.upm) : null, fix: o.kind === 'copy' ? { remove: [o.name] } : move ? { set: { [editName(S, o)]: { move } } } : { set: { [editName(S, o)]: { float: true } } }, or: 'float:true if it is meant to be off the ground (a distant platform)' });
  }
  for (const mi of S.misses) if (!S.byName.get(mi.name)?.float && !out.some((x) => x.name === mi.name)) out.push({ issue: 'off_ground', name: mi.name, on: mi.on, detail: mi.region ? `outside region ${mi.on}` : `nothing of ${mi.on} under it`, fix: { set: { [editName(S, S.byName.get(mi.name))]: { on: 'below' } } } });
  return out;
}

function scatterIssues(S) {
  const out = [];
  for (const s of S.scatters) {
    if (s.inst.length >= s.requested * 0.9) continue;
    const top = Object.entries(s.rejected).sort((a, b) => b[1] - a[1])[0];
    // spacing: the min_distance that fits the count (a loose disc packing, 0.5 x area / count), never below the
    // instances' own size; if even that cannot fit, the count that does
    const fitD = Math.sqrt((0.5 * s.area) / Math.max(1, s.requested));
    const fix = top[0] === 'spacing' ? (fitD >= s.own ? { min_distance: r3(fitD / S.upm) } : { count: Math.max(1, Math.floor((0.5 * s.area) / (s.own * s.own))) }) : top[0] === 'avoid' ? { clearance: 0 } : { count: s.inst.length };
    out.push({ issue: 'scatter_short', name: s.name, placed: s.inst.length, requested: s.requested, most_rejected: top[0], fix: { set: { [s.name]: fix } } });
  }
  return out;
}

function emptyAreas(S, def, k, G) {
  if (!G) return [];
  const out = [];
  // fill with the scene's most placed model (not the ground, not a scatter): a seeded scatter inside the
  // empty rectangle, enough copies (spread by min_distance) to lift the quadrant over 30 % covered
  const counts = new Map();
  for (const o of S.objects) if (!o.ground && !o.float) counts.set(o.model, (counts.get(o.model) || 0) + 1);
  const decor = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
  for (const [q, v] of Object.entries(G.raw)) {
    if (!v.cells || v.coverage === null || v.coverage >= EMPTY_SHARE || v.cells < (G.W * G.H) * 0.05 || !v.empty_rect) continue;
    const [ex0, ez0, ex1, ez1] = v.empty_rect.map((t) => r3(t * k));
    const reach = REACH_M * S.upm, lb = decor ? S.models.get(decor).lb : { min: [0, 0, 0], max: [0, 0, 0] };
    const per = (Math.max(lb.max[0] - lb.min[0], lb.max[2] - lb.min[2]) + 2 * reach) ** 2;
    const want = Math.max(1, Math.ceil(((0.3 - v.coverage) * v.cells * G.cs * G.cs) / per));
    const spread = r3((Math.sqrt(per) * 0.9) * k);
    out.push({ issue: 'empty_area', quadrant: q, coverage: v.coverage, largest_empty_m: v.largest_empty_m, centre_m: v.empty_centre.map((t) => r2(t / S.upm)),
      fix: { add: [{ type: 'scatter', name: `fill_${q.slice(0, 2).toLowerCase()}`, model: decor ?? '<model>', count: want, min_distance: spread, within: [[ex0, ez0], [ex1, ez0], [ex1, ez1], [ex0, ez1]], seed: 1 }] },
      or: `place a feature at its centre: add:[{type:"model", model:"<model>", at:[${r3(v.empty_centre[0] * k)}, 0, ${r3(v.empty_centre[1] * k)}]}]` });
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
  const letterOf = new Map();
  let n = 0;
  for (const { o } of placed) {
    const key = o.kind === 'copy' ? editName(S, o) : o.name;
    if (!letterOf.has(key)) { const ch = n < letters.length ? letters[n++] : '#'; letterOf.set(key, ch); legend[ch] = legend[ch] ? `${legend[ch]}, ${key}` : key; }
  }
  const s = Math.min(sx, sz) / 2;
  for (const { o } of placed) {
    const ch = letterOf.get(o.kind === 'copy' ? editName(S, o) : o.name);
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