// T2 (D6, H5): drawing richness for sparse drawings. blueprint {expand} proposes detail paths for every big add path
// (host) of a view from general named recipes, sized by size class (small / medium / large = 3 / 8 / 18 % of the host's
// length) and placed with a seeded random generator (same seed, same proposals):
//   panel_lines  a seam ring inside the outline plus seams across the long axis (op groove)
//   edge_stamps  bolts along a ring just inside the outline (stamp bolt)
//   vents        vent stamps where a medium rectangle fits
//   hatches      a hatch outline (closed groove) with a small grab recess (op cut)
//   greebles     small and medium plates (op add) scattered over the free area
// A host drawn in two views (a hull) gets depth toward the viewer (both sides with mirror in the side / top view);
// a slab host gets on:"<host>" (sits on its actual face). Proposals are returned for the author to keep, drop or edit;
// expand.accept:true stores them. masses:true proposes sculpt masses from the views' outlines (one per mass, the same id
// in top and side) so a mass does not need its own hand-drawn path.
import { insetLoop2 } from './layers.js';
import { traceImage, normBlueprint } from './blueprint.js';
import { splitMasses } from './bpinner.js';

export const RECIPES = ['panel_lines', 'edge_stamps', 'vents', 'hatches', 'greebles'];
const VIEWS = ['side', 'top', 'front'];
const AX = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
const r4 = (x) => Math.round(x * 1e4) / 1e4;
function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const bbox = (P) => [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function inside([x, y], P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; }
const rect = (u, v, w, h) => [[u - w / 2, v - h / 2], [u + w / 2, v - h / 2], [u + w / 2, v + h / 2], [u - w / 2, v + h / 2]];
/** The crossings of the vertical line u = c with a loop -> [v0, v1] (outermost) | null. */
function spanAt(P, c) {
  const vs = [];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[0] - c) * (b[0] - c) > 0 || a[0] === b[0]) continue; vs.push(a[1] + ((b[1] - a[1]) * (c - a[0])) / (b[0] - a[0])); }
  return vs.length >= 2 ? [Math.min(...vs), Math.max(...vs)] : null;
}
/** Points every `step` along a closed loop (arc length). */
function along(P, step) {
  const out = [];
  let carry = step / 2;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = carry;
    while (t <= L) { out.push([a[0] + ((b[0] - a[0]) * t) / L, a[1] + ((b[1] - a[1]) * t) / L]); t += step; }
    carry = t - L;
  }
  return out;
}

/** Hosts of a view: add paths at least 4 % of the largest add path's area; hull = drawn in two views. */
function hostsOf(bp, view) {
  const P = (bp.views?.[view]?.paths ?? []).filter((p) => p && !p.stamp && (p.op ?? 'add') === 'add' && Array.isArray(p.pts) && p.pts.length >= 3 && p.pts.every((q) => Array.isArray(q)) && p.on === undefined);
  const big = Math.max(0, ...P.map((p) => Math.abs(area(p.pts))));
  const hull = (id) => VIEWS.filter((v) => (bp.views?.[v]?.paths ?? []).some((q) => q && q.id === id)).length >= 2;
  return P.filter((p) => Math.abs(area(p.pts)) >= big * 0.04).map((p) => ({ p, hull: hull(p.id) }));
}

/**
 * Proposals for a blueprint. opts {seed?:1, recipes?:[names] (default all), views?:[..], density?:1 (0.25..3)}.
 * -> {proposals:[{view, recipe, path}], counts:{recipe: n}, hosts:[ids]}
 */
export function expandProposals(bp, opts = {}) {
  const seed = Number.isFinite(Number(opts.seed)) ? Number(opts.seed) : 1;
  const recipes = opts.recipes ?? RECIPES;
  if (!Array.isArray(recipes) || recipes.some((r) => !RECIPES.includes(r))) throw new Error(`expand recipes must be a list of ${RECIPES.join(', ')}`);
  const density = Number(opts.density ?? 1);
  if (!(density >= 0.25 && density <= 3)) throw new Error('expand density must be 0.25..3 (1 = the default amount of detail)');
  const views = (opts.views ?? VIEWS).filter((v) => bp.views?.[v]);
  const used = new Set(VIEWS.flatMap((v) => (bp.views?.[v]?.paths ?? []).map((p) => p && (p.id ?? p.id_prefix)).filter(Boolean)));
  const uid = (base) => { let id = base, k = 1; while (used.has(id)) id = `${base}_${k++}`; used.add(id); return id; };
  const out = [], counts = {}, hosts = [];
  for (const view of views) for (const { p: host, hull } of hostsOf(bp, view)) {
    hosts.push(`${view}:${host.id}`);
    const rnd = rng(seed * 7919 + hosts.length * 104729);
    const b = bbox(host.pts), Lh = Math.max(b[2] - b[0], b[3] - b[1]), Sh = Math.min(b[2] - b[0], b[3] - b[1]);
    const small = 0.03 * Lh, medium = 0.08 * Lh;
    // depth: a hull gets the side facing the viewer (+ mirror on the views with a symmetric depth); a slab sits on its face
    let place;
    if (hull) {
      const ext = (() => { let lo = Infinity, hi = -Infinity; for (const v of VIEWS) for (const q of bp.views?.[v]?.paths ?? []) if (q && q.id === host.id && Array.isArray(q.pts)) { const ax = AX[v], bb = bbox(q.pts); for (const [k, i0, i1] of [[ax.u, 0, 2], [ax.v, 1, 3]]) if (k === AX[view].d) { lo = Math.min(lo, bb[i0]); hi = Math.max(hi, bb[i1]); } } return [lo, hi]; })();
      const far = Number.isFinite(ext[1]) ? Math.max(Math.abs(ext[0]), Math.abs(ext[1])) * 1.5 + 0.5 : 4;
      place = { depth: [0, r4(far)], ...(view !== 'top' ? { mirror: true } : {}) };
    } else place = { on: host.id };
    const occ = [];
    const free = (R) => occ.every((o) => R[2] <= o[0] || R[0] >= o[2] || R[3] <= o[1] || R[1] >= o[3]);
    // X1: the host's holes (windows, cut-outs) are not surface: nothing is proposed over them (with a small margin)
    const holes = (Array.isArray(host.holes) ? host.holes : []).filter((H) => Array.isArray(H) && H.length >= 3 && H.every((q) => Array.isArray(q))).map((H) => { const hb = bbox(H); return [hb[0] - small * 0.5, hb[1] - small * 0.5, hb[2] + small * 0.5, hb[3] + small * 0.5]; });
    const offHoles = (R) => holes.every((o) => R[2] <= o[0] || R[0] >= o[2] || R[3] <= o[1] || R[1] >= o[3]);
    const fits = (R, loop) => offHoles(R) && [[R[0], R[1]], [R[2], R[1]], [R[2], R[3]], [R[0], R[3]], [(R[0] + R[2]) / 2, (R[1] + R[3]) / 2]].every((q) => inside(q, loop));
    // X1: rivet-type stamps capped by the host's size class (small < 0.3 m, medium < 1.5 m, large)
    const boltCap = Math.round((Lh < 0.3 ? 8 : Lh < 1.5 ? 24 : 48) * Math.min(1.5, density));
    const push = (recipe, path) => { out.push({ view, recipe, path }); counts[recipe] = (counts[recipe] ?? 0) + 1; };
    const ring = insetLoop2(host.pts, Math.max(0.02 * Sh, small * 0.5)) || host.pts;
    const inner = insetLoop2(host.pts, Math.max(0.08 * Sh, small * 1.5)) || ring;
    const w = r4(Math.min(0.03, Math.max(0.002, 0.006 * Lh)));
    // scatter: a free rectangle of size [rw, rh] inside the inner area (tries a seeded grid of spots)
    const spot = (rw, rh, tries = 40) => {
      for (let k = 0; k < tries; k++) {
        const u = b[0] + (b[2] - b[0]) * (0.1 + 0.8 * rnd()), v = b[1] + (b[3] - b[1]) * (0.1 + 0.8 * rnd());
        const R = [u - rw / 2, v - rh / 2, u + rw / 2, v + rh / 2];
        if (fits(R, inner) && free(R)) { occ.push([R[0] - small * 0.3, R[1] - small * 0.3, R[2] + small * 0.3, R[3] + small * 0.3]); return [u, v]; }
      }
      return null;
    };
    for (const recipe of recipes) {
      if (recipe === 'panel_lines') {
        push(recipe, { id: uid(`${host.id}_seam_ring`), op: 'groove', pts: ring.map((q) => q.map(r4)), w, ...place });
        const long = b[2] - b[0] >= b[3] - b[1];
        const n = Math.max(0, Math.round(((long ? b[2] - b[0] : b[3] - b[1]) / Math.max(1e-6, long ? b[3] - b[1] : b[2] - b[0])) * 0.8 * density));
        for (let i = 1; i <= n; i++) {
          const t = (i + (rnd() - 0.5) * 0.2) / (n + 1);
          if (long) { const c = b[0] + (b[2] - b[0]) * t, s = spanAt(ring, c); if (s && offHoles([c - w, s[0], c + w, s[1]])) push(recipe, { id: uid(`${host.id}_seam`), op: 'groove', open: true, pts: [[r4(c), r4(s[0])], [r4(c), r4(s[1])]], w, ...place }); }
          else { const c = b[1] + (b[3] - b[1]) * t, s = spanAt(ring.map(([x, y]) => [y, x]), c); if (s && offHoles([s[0], c - w, s[1], c + w])) push(recipe, { id: uid(`${host.id}_seam`), op: 'groove', open: true, pts: [[r4(s[0]), r4(c)], [r4(s[1]), r4(c)]], w, ...place }); }
        }
      } else if (recipe === 'edge_stamps') {
        const bolts = insetLoop2(host.pts, Math.max(0.04 * Sh, small)) || ring;
        const step = Math.max(small * 2.5, (0.1 * Lh) / density);
        const pts = along(bolts, step).filter((q) => offHoles([q[0] - small * 0.3, q[1] - small * 0.3, q[0] + small * 0.3, q[1] + small * 0.3])).slice(0, boltCap);
        pts.forEach((q, i) => push(recipe, { stamp: 'bolt', at: q.map(r4), params: { r: r4(Math.max(0.002, small * 0.22)) }, id_prefix: uid(`${host.id}_bolt${i}`), ...place }));
      } else if (recipe === 'vents') {
        const n = Math.max(1, Math.round((1 + Math.floor(rnd() * 2)) * density));
        for (let i = 0; i < n; i++) {
          const len = medium * (1 + rnd()), h = len * 0.45, at = spot(len, h);
          if (!at) break;
          const fr = h * 0.08, sw = (h - 2 * fr) / 9; // the stamp's origin is its corner: slots along u, stacked along v
          push(recipe, { stamp: 'vent', at: [r4(at[0] - len / 2), r4(at[1] - h / 2)], params: { n: 5, dir: 'u', len: r4(len - 2 * fr), w: r4(sw), gap: r4(sw), frame: r4(fr) }, id_prefix: uid(`${host.id}_vent${i}`), ...place });
        }
      } else if (recipe === 'hatches') {
        const hw = Math.min(medium * 1.6, Sh * 0.45), hh = Math.min(medium * 1.2, Sh * 0.35), at = spot(hw, hh);
        if (at) {
          push(recipe, { id: uid(`${host.id}_hatch`), op: 'groove', pts: rect(at[0], at[1], hw, hh).map((q) => q.map(r4)), w, ...place });
          push(recipe, { id: uid(`${host.id}_grab`), op: 'cut', pts: rect(at[0] + hw * 0.3, at[1], hw * 0.18, hh * 0.18).map((q) => q.map(r4)), ...(hull ? { ...place, sink: r4(small * 0.3) } : { on: host.id, sunk: r4(small * 0.2) }) });
        }
      } else if (recipe === 'greebles') {
        const n = Math.round((4 + Math.floor(rnd() * 4)) * density);
        for (let i = 0; i < n; i++) {
          const big = rnd() < 0.3, sw = (big ? medium : small) * (0.8 + rnd() * 0.8), sh = sw * (0.4 + rnd() * 0.8), at = spot(sw, sh, 25);
          if (!at) continue;
          push(recipe, { id: uid(`${host.id}_greeble`), pts: rect(at[0], at[1], sw, sh).map((q) => q.map(r4)), ...(hull ? { ...place, t: r4(Math.max(0.005, sh * 0.3)) } : { on: host.id, proud: r4(Math.max(0.001, sh * 0.25)) }), material: big ? 'accent' : 'core' });
        }
      }
    }
  }
  // X1: every proposal must validate with the drawing (a stamp whose anchor misses its host's face is dropped, never stored)
  const ok = validOnly(bp, out);
  const dropped = out.length - ok.length;
  const counts2 = {};
  for (const { recipe } of ok) counts2[recipe] = (counts2[recipe] ?? 0) + 1;
  return { proposals: ok, counts: counts2, hosts, ...(dropped ? { dropped } : {}) };
}
/** The proposals that validate with the blueprint: the whole set first, then the culprit named by each error is dropped. */
function validOnly(bp, list) {
  let cur = list.slice();
  const owner = (id) => cur.findIndex(({ path }) => path.id === id || (path.id_prefix && (id === path.id_prefix || id.startsWith(`${path.id_prefix}_`))));
  for (let n = 0; n < 400 && cur.length; n++) {
    try { normBlueprint(acceptProposals(bp, cur)); return cur; } catch (e) {
      const m = /"([^"]+)"/.exec(String(e.message)), i = m ? owner(m[1]) : -1;
      if (i < 0) break;
      cur.splice(i, 1);
    }
  }
  // an error no proposal is named in: keep the ones that validate one by one
  try { normBlueprint(bp); } catch { return cur; }
  return cur.filter((p) => { try { normBlueprint(acceptProposals(bp, [p])); return true; } catch { return false; } });
}

/** Merge proposals into a blueprint copy (each into its view's paths). */
export function acceptProposals(bp, proposals) {
  const out = { ...bp, views: { ...bp.views } };
  for (const { view, path } of proposals) out.views[view] = { ...out.views[view], paths: [...(out.views[view]?.paths ?? []), path] };
  return out;
}

/**
 * H5: sculpt masses from the view outlines. The first add path of each of top and side (or ids given) is rasterised,
 * split at its necks (bpinner.splitMasses), and the masses are matched across the views by their extent along the
 * length (z). A top mass with no side partner gets the side outline cut to its z range (and the other way round).
 * -> [{id, top:{pts}, side:{pts}}]
 */
export function proposeMasses(bp, { top: topId, side: sideId, px = 256, neck, prefix = 'mass' } = {}) {
  const pick = (v, id) => (bp.views?.[v]?.paths ?? []).find((p) => p && Array.isArray(p.pts) && (id ? p.id === id : (p.op ?? 'add') === 'add'));
  const T = pick('top', topId), S = pick('side', sideId);
  if (!T || !S) throw new Error('masses needs an add path in the top and the side view (masses:{top:"<id>", side:"<id>"} picks them)');
  const z0 = Math.min(...T.pts.map((q) => q[0]), ...S.pts.map((q) => q[0])), z1 = Math.max(...T.pts.map((q) => q[0]), ...S.pts.map((q) => q[0]));
  const k = px / Math.max(1e-9, z1 - z0);
  const raster = (P) => {
    const b = bbox(P), v0 = b[1] - 2 / k, W = px + 4, H = Math.max(8, Math.ceil((b[3] - b[1]) * k) + 4);
    const M = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside([z0 + (x + 0.5 - 2) / k, v0 + (H - y - 0.5) / k], P)) M[y * W + x] = 1;
    return { M, W, H, v0 };
  };
  const toPath = ({ W, H, v0 }, m) => {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let q = 0; q < W * H; q++) data.set(m[q] ? [255, 255, 255, 255] : [0, 0, 0, 255], q * 4);
    const t = traceImage({ width: W, height: H, data }, { width_m: W / k, keep: 1, simplify_px: 1, min_area_px: 6 })[0];
    return t ? t.pts.map(([u, v]) => [r4(u + z0 - 2 / k), r4(v + v0)]) : null;
  };
  const zr = (R, m) => { let lo = Infinity, hi = -Infinity; for (let q = 0; q < R.W * R.H; q++) if (m[q]) { const x = q % R.W; lo = Math.min(lo, x); hi = Math.max(hi, x); } return [lo, hi]; };
  const RT = raster(T.pts), RS = raster(S.pts);
  const nk = neck !== undefined ? neck * k : undefined;
  const mt = splitMasses(RT.M, RT.W, RT.H, { neck: nk, min_px: 12 }), ms = splitMasses(RS.M, RS.W, RS.H, { neck: nk, min_px: 12 });
  const band = (R, [lo, hi]) => { const m = new Uint8Array(R.W * R.H); for (let q = 0; q < R.W * R.H; q++) { const x = q % R.W; if (R.M[q] && x >= lo && x <= hi) m[q] = 1; } return m; };
  const ov = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]) + 1) / (Math.max(a[1], b[1]) - Math.min(a[0], b[0]) + 1);
  const used = new Set(), out = [];
  mt.forEach((m, i) => {
    const r = zr(RT, m);
    let best = -1, bo = 0.3;
    ms.forEach((s, j) => { if (used.has(j)) return; const o = ov(r, zr(RS, s)); if (o > bo) { bo = o; best = j; } });
    if (best >= 0) used.add(best);
    const top = toPath(RT, m), side = toPath(RS, best >= 0 ? ms[best] : band(RS, r));
    if (top && side) out.push(massOf(`${prefix}${out.length}`, top, side));
  });
  ms.forEach((s, j) => {
    if (used.has(j)) return;
    const r = zr(RS, s), top = toPath(RT, band(RT, r)), side = toPath(RS, s);
    if (top && side) out.push(massOf(`${prefix}${out.length}`, top, side));
  });
  return out;
}
/** A mass with each view's depth set from the other view's extent (top: the side's height; side: the top's width). */
function massOf(id, top, side) {
  const ext = (P) => [r4(Math.min(...P.map((q) => q[1]))), r4(Math.max(...P.map((q) => q[1])))];
  return { id, top: { pts: top, depth: ext(side) }, side: { pts: side, depth: ext(top) } };
}
