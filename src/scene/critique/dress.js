// E8 constructive fixes: single `add` (or `set`) edits that dress a place a weak model can paste: planting along the
// longest bare path edge, lamps / benches along a path, a landmark where the main path points, a seating group in the
// largest bare stretch, a corner pile spread along the path. Each candidate is applied in memory and kept only when
// the critique's score rises, no new warning appears and art_model check stays clean (src/scene/critique/index.js).
// Models come from the place itself first (its plants, lamps, benches), then from the library; nothing is invented.

import { cellAt } from './context.js';

const r2 = (v) => +(+v).toFixed(2);
const MAX_ADDED = 40;
const PLANT = /tree|shrub|bush|hedge|flower|grass|plant|fern|palm|cypress|blossom/i;
const LAMP = /lamp|lantern|street_?light|light_?post/i;
const SEAT = /bench|seat/i;
const TALL = /tower|spire|obelisk|monument|fountain|statue|pavilion|sculpture|landmark|beacon|mast/i, GROUNDISH = /terrace|plaza|deck|platform|ground|street|place/i;

/** Polyline length (stored units). */
const plen = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
/** The polyline shifted sideways by d (left of travel for d > 0), vertex normals averaged. */
function offsetLine(pts, d) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [r2(p[0] - (dz / L) * d), r2(p[1] + (dx / L) * d)];
  });
}
/** A band along one side of a path, from d0 to d1 off its centre line (a polygon, stored units). */
const band = (pts, d0, d1) => [...offsetLine(pts, d0), ...offsetLine(pts, d1).reverse()];

/**
 * The models a place can be dressed with: its own first, then the library ({name, class, parts}[]); plants with their
 * variant count. -> {plants:[{name, variants}], lamp, bench, tall:[names]}
 */
export function dressKit(P, library = [], variants = () => 1) {
  const own = new Set([...P.near.map((x) => x.model), ...P.scat.flatMap((sc) => sc.models)].filter(Boolean).map((m) => m.replace(/\.v\d+$/, '')));
  const lib = library.filter((d) => d && d.name && !d.scene);
  const byOwn = (re, extra = () => true) => [...own].filter((m) => re.test(m) && extra(m)).sort().concat(lib.filter((d) => !own.has(d.name) && re.test(d.name) && extra(d.name)).map((d) => d.name).sort());
  const vegOwn = new Set([...P.near.filter((x) => x.kind === 'vegetation').map((x) => x.model), ...P.scat.filter((sc) => sc.kind === 'vegetation').flatMap((sc) => sc.models)].map((m) => m.replace(/\.v\d+$/, '')));
  const plants = [...vegOwn].sort().concat(byOwn(PLANT).filter((m) => !vegOwn.has(m)));
  const lampOwn = P.near.filter((x) => x.kind === 'light' && LAMP.test(x.model)).map((x) => x.model).sort()[0];
  // E5: a set-dressing design of the library (its archetype) before a model that only has the right name
  const fam = (id) => lib.filter((d) => d.archetype === id).map((d) => d.name).sort()[0] ?? null;
  const seatOwn = [...own].filter((m) => SEAT.test(m)).sort()[0];
  return {
    plants: [...new Set(plants)].slice(0, 3).map((name) => ({ name, variants: variants(name) })),
    lamp: lampOwn ?? fam('street_lamp') ?? byOwn(LAMP)[0] ?? null,
    bench: seatOwn ?? fam('bench') ?? byOwn(SEAT)[0] ?? null,
    tall: byOwn(TALL, (m) => !PLANT.test(m) && !GROUNDISH.test(m)).slice(0, 2),
  };
}
const plantModels = (pl) => (pl.variants >= 2 ? { [pl.name]: 1, [`${pl.name}.v2`]: 1, ...(pl.variants >= 3 ? { [`${pl.name}.v3`]: 1 } : {}) } : { [pl.name]: 1 });

/** Names of the placed objects whose footprint meets a polygon's bounding box (stored units), at most 12. */
function standing(P, poly) {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]), k = P.k, pad = 1;
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, z0 = Math.min(...zs) - pad, z1 = Math.max(...zs) + pad;
  return P.near.filter((x) => !['ground', 'deck', 'backdrop', 'figure'].includes(x.kind) && x.box.max[0] * k >= x0 && x.box.min[0] * k <= x1 && x.box.max[2] * k >= z0 && x.box.min[2] * k <= z1).map((x) => x.name).sort().slice(0, 12);
}
/** The paths of the stored scene, longest first: [{name, pts, w, len}] (stored units). */
function pathsOf(def) {
  return (def.scene?.paths || []).filter((p) => p && Array.isArray(p.points) && p.points.length >= 2)
    .map((p) => ({ name: p.name, pts: p.points.map((q) => [Number(q[0]), Number(q[q.length === 3 ? 2 : 1])]), w: Number(p.width ?? 2) }))
    .map((p) => ({ ...p, len: plen(p.pts) })).sort((a, b) => b.len - a.len || (a.name < b.name ? -1 : 1));
}
const fresh = (def, base) => { const used = new Set(JSON.stringify(def.parts).match(/"name":"[^"]+"/g) || []); let n = base, i = 2; while (used.has(`"name":"${n}"`)) n = `${base}_${i++}`; return n; };

/**
 * Constructive candidates per finding kind: {empty|undressed|no_plants|few_plants|dressing|no_landmark|no_lights|
 * flat: [{fix, note, grow:true}]}. rect: the largest bare stretch {cx, cz, w, d} in stored units, or null.
 */
export function dressCands(P, kit, rect) {
  const def = P.def, out = {}, put = (kind, c) => (out[kind] ||= []).push({ ...c, grow: true });
  const paths = pathsOf(def), main = paths[0] || null, ex = (p) => (p.w || 2) / 2;
  const k = P.k, F = P.floor;
  // planting along the longest path, the side with more floor first (both sides tried)
  if (main && kit.plants.length) {
    const pl = kit.plants[0];
    const sides = [1, -1];
    for (const sg of sides) {
      const d0 = sg * (ex(main) + 1.2), d1 = sg * (ex(main) + 4.5), poly = band(main.pts, d0, d1);
      // (a third of what the band holds at min_distance: the scatter places all of it; clear of what stands there)
      const count = Math.min(MAX_ADDED, Math.max(3, Math.floor((main.len * 3.3) / (2.6 * 2.6) / 3)));
      const part = { type: 'scatter', name: fresh(def, `${main.name}_planting`), models: plantModels(pl), within: poly, count, min_distance: 2.6, scale_range: [0.85, 1.15], avoid: [main.name, ...standing(P, poly)], seed: 3 };
      const c = { fix: { add: [part] }, note: `plants ${count} ${pl.name}${pl.variants >= 2 ? ' (variants)' : ''} along the ${sg > 0 ? 'left' : 'right'} edge of ${main.name}` };
      for (const kd of ['empty', 'undressed', 'no_plants', 'few_plants']) put(kd, c);
    }
  }
  // lamps along the main path (both sides), benches facing it
  if (main && kit.lamp) {
    const spacing = 9, n = Math.round(main.len / spacing) * 2;
    if (n <= MAX_ADDED) {
      const c = { fix: { add: [{ type: 'model', model: kit.lamp, name: fresh(def, `${main.name}_lamps`), repeat: { along: { path: main.name, spacing, side: 'both', offset: r2(ex(main) + 0.6), face: 'path' } } }] }, note: `a lamp every ${spacing} m on both sides of ${main.name}` };
      for (const kd of ['no_lights', 'dressing', 'undressed', 'empty']) put(kd, c);
    }
  }
  if (main && kit.bench) {
    const spacing = 11, n = Math.round(main.len / spacing);
    if (n <= MAX_ADDED) {
      for (const side of ['left', 'right']) {
        const c = { fix: { add: [{ type: 'model', model: kit.bench, name: fresh(def, `${main.name}_benches`), repeat: { along: { path: main.name, spacing, side, offset: r2(ex(main) + 1.1), face: 'path', start: 4 } } }] }, note: `a bench every ${spacing} m on the ${side} of ${main.name}, facing it` };
        for (const kd of ['dressing', 'undressed', 'empty']) put(kd, c);
      }
    }
  }
  // a seating group in the largest bare stretch: a few trees with two benches facing them
  if (rect && kit.plants.length) {
    const pl = kit.plants[0], { cx, cz } = rect, s = Math.min(rect.w, rect.d) / 2 - 1;
    if (s >= 3) {
      const g = Math.min(4, s);
      const benches = kit.bench ? [[1, 1], [2, -1]].map(([i, sg]) => ({ type: 'model', model: kit.bench, name: fresh(def, `grove_bench_${i}`), at: [r2(cx + sg * (g + 2.8)), 0, r2(cz)], facing: [r2(cx), r2(cz)] })) : [];
      const add = [{ type: 'scatter', name: fresh(def, 'grove'), models: plantModels(pl), within: [[r2(cx - g), r2(cz - g)], [r2(cx + g), r2(cz - g)], [r2(cx + g), r2(cz + g)], [r2(cx - g), r2(cz + g)]], count: 4, min_distance: 3, scale_range: [0.9, 1.2], ...(benches.length ? { avoid: benches.map((b) => b.name) } : {}), seed: 5 }, ...benches];
      const c = { fix: { add }, note: `a grove of 4 ${pl.name}${kit.bench ? ` with two ${kit.bench} facing it` : ''} at [${r2(cx)}, ${r2(cz)}]` };
      for (const kd of ['empty', 'undressed', 'empty_area', 'no_plants']) put(kd, c);
    }
  }
  // a landmark where the main path points (its far end, off to the side), only while the place has none: the tallest
  // models the place or library has
  if (kit.tall.length && !P.landmarks.length) {
    const end = main ? main.pts[main.pts.length - 1] : rect ? [rect.cx, rect.cz] : null;
    if (end) {
      const prev = main ? main.pts[main.pts.length - 2] : [end[0] - 1, end[1]];
      const dx = end[0] - prev[0], dz = end[1] - prev[1], L = Math.hypot(dx, dz) || 1;
      // (a few spots: either side of the path end, near and further off; the first clean one wins)
      const spots = main ? [[6, 6], [6, -6], [10, 9], [10, -9]] : [[0, 0]];
      if (!main && rect) { const ox = Math.max(0, rect.w / 2 - 5), oz = Math.max(0, rect.d / 2 - 5); spots.splice(0, 1, [-ox, -oz], [ox, oz], [-ox, oz], [ox, -oz]); }
      for (const m of kit.tall) for (const [back, side] of spots) {
        const off = main ? Math.sign(side) * (ex(main) + Math.abs(side)) : 0;
        const at = main ? [r2(end[0] - (dx / L) * back - (dz / L) * off), 0, r2(end[1] - (dz / L) * back + (dx / L) * off)] : [r2(end[0] + back), 0, r2(end[1] + side)];
        const c = { fix: { add: [{ type: 'model', model: m, name: fresh(def, 'landmark'), at }] }, note: `${m} as the landmark at [${at[0]}, ${at[2]}]${main ? `, where ${main.name} points` : ''}` };
        for (const kd of ['no_landmark', 'flat', 'undressed', 'empty']) put(kd, c);
      }
    }
  }
  // a corner pile (a scatter crowded in a small patch of a large floor): spread it along the main path
  if (main) {
    const floorW = F.nx * F.c, floorD = F.nz * F.c;
    for (const sc of P.scat) {
      if (sc.n < 6 || sc.kind === 'vegetation') continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of sc.s.inst) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
      if ((x1 - x0) * (z1 - z0) > 0.15 * floorW * floorD) continue;
      const c = { fix: { set: { [sc.name]: { within: band(main.pts, ex(main) + 1, ex(main) + 4) } } }, note: `spreads ${sc.name} along ${main.name} (it was piled in ${r2(((x1 - x0) * k))} x ${r2(((z1 - z0) * k))} m)` };
      for (const kd of ['empty', 'undressed']) put(kd, c);
    }
  }
  return out;
}

/** Where an edit adds things (stored units [x, z] points): placements' at, scatters' within centroid. */
export function anchorsOf(fix) {
  const out = [];
  for (const p of fix.add || []) {
    if (Array.isArray(p.at)) out.push([Number(p.at[0]), Number(p.at[p.at.length === 3 ? 2 : 1])]);
    else if (Array.isArray(p.within) && p.within.length && !p.repeat) out.push([p.within.reduce((t, q) => t + q[0], 0) / p.within.length, p.within.reduce((t, q) => t + q[1], 0) / p.within.length]);
  }
  return out;
}
/** Several printed fixes as one art_model update (set merged, add / remove joined). */
export function mergeFixes(fixes) {
  const u = {};
  for (const f of fixes) {
    if (f.set) u.set = { ...(u.set || {}), ...f.set };
    if (f.add) u.add = [...(u.add || []), ...f.add];
    if (f.remove) u.remove = [...(u.remove || []), ...f.remove];
  }
  return u;
}

// ---------- F2.B: a one-model place is dressed with parts ----------
// A place built as one art_model model has no placed objects and no scene paths, so the constructive edits above do not
// apply. Here the edit is one `art_model update` that adds parts: a ring (or a row) of the model's own tree or shrub part
// along the edge of the walk area, lamps (a post and a light part), benches (boxes named bench), a hero tree as the
// landmark. A ring is one part with a radial array, so the edit stays short. Each candidate is applied in memory (the
// model is rebuilt) and printed only when the score rises, like the scene fixes (src/scene/critique/index.js).
const MAX_RING = 24, MAX_PTS = 8;
const KEEP = ['type', 'kind', 'h', 'height', 'w', 'width', 'r', 'fullness', 'age', 'palette', 'colors', 'color', 'detail', 'shading', 'blossom', 'style'];
const SOLO_PLANT_KINDS = ['empty', 'undressed', 'no_plants', 'few_plants'];

/**
 * Distance to the outside of the floor, in metres, per plan cell (0 outside). Outside = the cells without a floor that
 * reach the border of the grid: a hole in the floor (a pool, a fountain basin) is no edge of the walk area.
 */
function edgeMetres(F, upm) {
  const { nx, nz } = F, d = new Float32Array(nx * nz), R2 = Math.SQRT2, out = new Uint8Array(nx * nz), stack = [];
  const seed = (q) => { if (Number.isNaN(F.floor[q]) && !out[q]) { out[q] = 1; stack.push(q); } };
  for (let i = 0; i < nx; i++) { seed(i); seed((nz - 1) * nx + i); }
  for (let j = 0; j < nz; j++) { seed(j * nx); seed(j * nx + nx - 1); }
  while (stack.length) {
    const q = stack.pop(), i = q % nx, j = (q - i) / nx;
    if (i > 0) seed(q - 1);
    if (i < nx - 1) seed(q + 1);
    if (j > 0) seed(q - nx);
    if (j < nz - 1) seed(q + nx);
  }
  for (let q = 0; q < d.length; q++) d[q] = out[q] ? 0 : 1e9;
  const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= nz ? 0 : d[j * nx + i]);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const q = j * nx + i; if (d[q]) d[q] = Math.min(d[q], at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + R2, at(i + 1, j - 1) + R2); }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const q = j * nx + i; if (d[q]) d[q] = Math.min(d[q], at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + R2, at(i - 1, j + 1) + R2); }
  return d.map((v) => (v ? Math.max(0, v - 0.5) * F.c / upm : 0));
}
/**
 * Where a ring or a row of things goes: `ins` metres in from the edge of the walk area, about `spacing` m apart, on cells
 * nobody uses (nothing within 1.5 m, no declared open area). -> {ring:{cx, cz, r, n, step (rad), phi}, pts:[[x, z]] (internal)}
 * or null. A circular floor gives a ring (one radial array), else single points along the contour.
 */
function edgePlan(P, ins, spacing) {
  const F = P.floor, { upm } = P, dm = (F._dm ||= edgeMetres(F, upm)), used = P._masks ? P._masks.used : new Uint8Array(F.nx * F.nz);
  const cm = F.c / upm, cell = [];
  let sx = 0, sz = 0, n = 0;
  for (let q = 0; q < dm.length; q++) {
    if (Number.isNaN(F.floor[q])) continue;
    const x = F.x0 + ((q % F.nx) + 0.5) * F.c, z = F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c;
    sx += x; sz += z; n++;
    if (Math.abs(dm[q] - ins) <= 0.75 * cm) cell.push([x, z, q]);
  }
  if (!n || cell.length < 8) return null;
  const cx = sx / n, cz = sz / n;
  const ok = (x, z) => { const q = cellAt(F, x, z); return q >= 0 && !Number.isNaN(F.floor[q]) && dm[q] >= ins - 0.9 * cm && dm[q] <= ins + 1.5 * cm && !used[q] && !F.open[q] && !F.path[q]; };
  const rs = cell.map(([x, z]) => Math.hypot(x - cx, z - cz)), rm = rs.reduce((t, v) => t + v, 0) / rs.length;
  const sd = Math.sqrt(rs.reduce((t, v) => t + (v - rm) ** 2, 0) / rs.length);
  if (sd < 0.4 * upm && rm >= 4 * upm && cell.length >= 12) {
    const N = Math.max(3, Math.min(MAX_RING, Math.round((2 * Math.PI * rm) / (spacing * upm)))), step = (2 * Math.PI) / N;
    // (the phase with most free points; a blocked point (a channel, a bed) leaves a gap, the ring is then arcs)
    let best = null;
    for (let j = 0; j < 4; j++) {
      const phi = (j * step) / 4, pts = Array.from({ length: N }, (_, k) => [cx + rm * Math.cos(phi - k * step), cz + rm * Math.sin(phi - k * step)]);
      const free = pts.map(([x, z]) => ok(x, z)), nfree = free.filter(Boolean).length;
      if (!best || nfree > best.nfree) best = { phi, pts, free, nfree };
      if (nfree === N) break;
    }
    if (best.nfree < 3 || best.nfree < 0.6 * N) return null;
    return { ring: { cx, cz, r: rm, n: N, step, phi: best.phi, free: best.free }, pts: best.pts.filter((_, k) => best.free[k]) };
  }
  // any other floor: points along the contour, by angle around the centre, spaced
  const pts = [];
  for (const [x, z] of cell.sort((a, b) => Math.atan2(a[1] - cz, a[0] - cx) - Math.atan2(b[1] - cz, b[0] - cx) || a[0] - b[0])) {
    if (pts.length >= MAX_PTS) break;
    if (ok(x, z) && pts.every(([a, b]) => Math.hypot(a - x, b - z) >= spacing * upm)) pts.push([x, z]);
  }
  return pts.length >= 3 ? { ring: null, pts } : null;
}
const baseY = (P, pts) => {
  const ys = pts.map(([x, z]) => P.floor.floor[cellAt(P.floor, x, z)]).filter((v) => v !== undefined && !Number.isNaN(v)).sort((a, b) => a - b);
  return ys.length ? ys[ys.length >> 1] : 0;
};
/** The part(s) that put `spec` on the plan: one radial array for a ring, else one part per point. dy: metres above the floor. */
function putParts(P, plan, spec, base, dy = 0) {
  const k = P.k, y = r2((baseY(P, plan.pts) + dy * P.upm) * k);
  if (plan.ring) {
    // one radial array per run of free points (a gap where something blocks the ring; at most 3 runs)
    const { cx, cz, r, n, step, phi, free } = plan.ring, runs = [];
    const first = free.findIndex((v) => !v); // (start the walk at a gap, so no run wraps)
    let open = false;
    for (let t = 0; t < n; t++) {
      const kk = first < 0 ? t : (first + t) % n;
      if (!free[kk]) { open = false; continue; }
      if (open) runs[runs.length - 1].len++;
      else runs.push({ k0: kk, len: 1 });
      open = true;
    }
    const parts = runs.slice(0, 3).map((run, i) => {
      const a = phi - run.k0 * step, p = { ...spec, name: runs.length > 1 ? `${base}_${i + 1}` : base, at: [r2((cx + r * Math.cos(a)) * k), y, r2((cz + r * Math.sin(a)) * k)] };
      if (run.len > 1) p.array = { count: run.len, rotate: [0, r2((step * 180) / Math.PI), 0], about: [r2(cx * k), 0, r2(cz * k)] };
      return p;
    });
    return parts;
  }
  return plan.pts.map(([x, z], i) => ({ ...spec, name: `${base}_${i + 1}`, ...(spec.seed !== undefined ? { seed: spec.seed + i } : {}), at: [r2(x * k), y, r2(z * k)] }));
}
const plantSpec = (P, kind) => {
  const own = P.rp.list.find((x) => x.plant === kind);
  if (!own) return kind === 'tree' ? { type: 'tree', kind: 'blossom', h: 3.6, seed: 41 } : { type: 'shrub', h: 0.8, seed: 41 };
  // (the stored part, in the units of the stored model: the built copy of the part is in internal units)
  const src = P.def.parts[own.i] || {};
  const s = Object.fromEntries(Object.entries(src).filter(([key]) => KEEP.includes(key)));
  return { ...s, seed: (Number(src.seed) || 0) + 40 };
};

/** The set-dressing lamp and bench of the library (models designed from the street_lamp / bench archetypes), by name. */
export function soloKit(library) {
  const fam = (id) => library.filter((d) => d.archetype === id && !d.scene).map((d) => d.name).sort()[0] ?? null;
  return { lamp: fam('street_lamp'), bench: fam('bench') };
}
/** Constructive candidates of a one-model place, per finding kind (same shape as dressCands; every one has root: true). */
export function soloCands(P, rect, kit = {}) {
  const out = {}, def = P.def, put = (kinds, c) => { for (const kd of kinds) (out[kd] ||= []).push({ ...c, grow: true, root: true }); };
  // (lanes: the row of trees, shrubs and benches is one; the lamps have theirs)
  const nm = (b) => fresh(def, b);
  const count = (parts) => parts.reduce((t, p) => t + (p.array ? p.array.count : 1), 0);
  // the model's own trees, then shrubs: a ring or row in from the edge
  const hasTree = P.rp.list.some((x) => x.plant === 'tree'), hasShrub = P.rp.list.some((x) => x.plant === 'shrub');
  // (a few distances in from the edge: crowns that touch the trees already there merge into one form, which the checks read as a flatter place)
  for (const [kind, ins, sp] of [['tree', 2.4, 5.5], ['tree', 2.8, 5.5], ['tree', 4, 5.5], ['shrub', 2.4, 3]]) {
    if (kind === 'shrub' && !hasShrub && hasTree) continue;
    if (kind === 'tree' && !hasTree && hasShrub && ins !== 2.4) continue;
    const plan = edgePlan(P, ins, sp);
    if (!plan) continue;
    const own = P.rp.list.some((x) => x.plant === kind), parts = putParts(P, plan, plantSpec(P, kind), nm(`edge_${kind}s`));
    put(SOLO_PLANT_KINDS, { lane: 'edge', fix: { add: parts }, note: `${count(parts)} ${kind}s ${plan.ring ? 'in a ring' : 'in a row'} ${ins} m in from the edge of the floor${own ? ` (the model's own ${kind})` : ''}` });
  }
  // a set-dressing lamp or bench of the library (art_asset design, E5) is placed as a model, one per point, facing the
  // middle of the floor; without one the parts below stand in for it
  const famParts = (plan, model, base) => {
    const pts = plan.pts, [mx, mz] = plan.ring ? [plan.ring.cx, plan.ring.cz] : [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
    return putParts(P, { ring: null, pts }, { type: 'model', model }, base).map((p) => ({ ...p, at: [p.at[0], 0, p.at[2]], facing: [r2(mx * P.k), r2(mz * P.k)] }));
  };
  // lamps: a post and a light part on top, 0.7 m in (trees stand 2.4 m or more in: their crowns clear the posts) from the edge
  const lp = edgePlan(P, 0.7, 9);
  if (lp && kit.lamp) {
    const parts = famParts(lp, kit.lamp, nm('edge_lamp'));
    put(['no_lights', 'dark_corners', 'dressing', 'undressed', 'empty'], { lane: 'lamps', fix: { add: parts }, note: `${parts.length} ${kit.lamp} lamps 0.7 m in from the edge of the floor` });
  } else if (lp) {
    const post = putParts(P, lp, { type: 'cylinder', r: 0.07, h: 3.6, color: '#3b4048' }, nm('edge_pole'));
    const lit = putParts(P, lp, { type: 'light', kind: 'point', bulb: true, color: '#ffe2ad' }, nm('edge_lamp'), 3.6);
    put(['no_lights', 'dark_corners', 'dressing', 'undressed', 'empty'], { lane: 'lamps', fix: { add: [...post, ...lit] }, note: `${count(post)} lamps (a post with a light on top) 0.7 m in from the edge of the floor` });
  }
  // benches: boxes named bench, long side along the edge
  const bp = edgePlan(P, 2.4, 7);
  if (bp && kit.bench) {
    const parts = famParts(bp, kit.bench, nm('edge_bench'));
    put(P.rp.seats ? ['empty'] : ['dressing', 'undressed', 'empty'], { lane: 'edge', fix: { add: parts }, note: `${parts.length} ${kit.bench} benches 2.4 m in from the edge of the floor, facing in` });
  } else if (bp) {
    const parts = putParts(P, bp, { type: 'box', w: 0.5, h: 0.45, d: 1.6, color: '#8d6e4f' }, nm('edge_bench'), 0.225);
    put(P.rp.seats ? ['empty'] : ['dressing', 'undressed', 'empty'], { lane: 'edge', fix: { add: parts }, note: `${count(parts)} benches 2.4 m in from the edge of the floor` });
  }
  // a hero tree as the landmark, in the largest bare stretch (else at the centre of the floor)
  if (!P.landmarks.length) {
    const k = P.k, F = P.floor;
    let x = rect ? rect.cx : null, z = rect ? rect.cz : null;
    if (x === null) {
      let sx = 0, sz = 0, n = 0;
      for (let q = 0; q < F.floor.length; q++) if (!Number.isNaN(F.floor[q])) { sx += F.x0 + ((q % F.nx) + 0.5) * F.c; sz += F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c; n++; }
      if (n) { x = (sx / n) * k; z = (sz / n) * k; }
    }
    if (x !== null) {
      const y = r2(baseY(P, [[x / k, z / k]]) * k);
      put(['no_landmark', 'flat', 'no_large', 'undressed', 'empty'], { fix: { add: [{ type: 'tree', name: nm('hero_tree'), kind: 'broadleaf', h: 9, w: 7, seed: 7, at: [r2(x), y, r2(z)] }] }, note: `a hero tree (9 m) at [${r2(x)}, ${r2(z)}] as the landmark` });
    }
  }
  return out;
}
