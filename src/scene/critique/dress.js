// E8 constructive fixes: single `add` (or `set`) edits that dress a place a weak model can paste: planting along the
// longest bare path edge, lamps / benches along a path, a landmark where the main path points, a seating group in the
// largest bare stretch, a corner pile spread along the path. Each candidate is applied in memory and kept only when
// the critique's score rises, no new warning appears and art_model check stays clean (src/scene/critique/index.js).
// Models come from the place itself first (its plants, lamps, benches), then from the library; nothing is invented.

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
