// Place critique, part 1b (package F2): what the PARTS of a model are. A plaza built as one art_model model (a platform,
// paving, a fountain, planter beds with benches, trees and shrubs) has no placed objects, so the plan checks of plan.js
// saw a bare deck. Here every root part of the scene is classified by its part type (plants, ground, architecture, kit
// and generic parts by a class / tag / name, else by size), read from the faces' part index (face.pi) and the part's
// triangles, and summed into the facts the checks count: seating, vegetation, water, lights, landmarks, levels and the
// floor each part dresses. Paving and deck are a dressed floor finish (not objects); pools, channels and beds are
// features (they dress the floor but are not clutter).
//
// Everything here reads the expanded scene's root mesh only, so a fix applied in memory (which changes placements, not
// root parts) keeps the same facts.

export const PLANT_PARTS = new Set(['tree', 'shrub', 'hedge', 'flower_bed', 'grass', 'potted_plant']);
/** Plants that stand in the way at human height (a flower bed or grass does not). */
const BODY_PLANTS = new Set(['tree', 'shrub', 'hedge', 'potted_plant']);
const FLOOR_PARTS = new Set(['paving', 'deck', 'platform', 'terrace', 'relief']);
/** Z3: the plant parts of the place tools, as the plant kind they count as (foliage of 2.5 m or more is a tree). */
const PLACE_PLANTS = { drawn_tree: 'tree', foliage: 'shrub', tufts: 'grass' };
const STRUCTURE_PARTS = new Set(['canopy_roof', 'colonnade', 'glass_tower', 'curved_wall', 'arc_beam', 'vault', 'arch', 'pillar', 'column', 'truss', 'roof']);
/** Categories that dress the floor around them (the used mask), and the ones that stand in the way (the solid mask). */
export const USED_CATS = new Set(['plant', 'bed', 'water', 'fountain', 'seat', 'prop', 'light', 'railing', 'paint', 'figure']);
export const SOLID_CATS = new Set(['seat', 'prop', 'light', 'railing']);

const r2 = (v) => +(+v).toFixed(2);

/** Part index of every triangle of a mesh in meshTris order (-1: none). */
export function triParts(mesh) {
  let n = 0;
  for (const g of mesh.groups.values()) if (!g.overlay) n += g.idx.length / 3;
  const out = new Int32Array(n).fill(-1);
  let o = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (const f of g.faces || []) if (f.pi !== undefined && f.pi >= 0) for (let t = f.i / 3; t < (f.i + f.ic) / 3; t++) out[o + t] = f.pi;
    o += g.idx.length / 3;
  }
  return out;
}

/** Triangle number at which each (non overlay) mesh group starts in meshTris order. */
function groupStarts(mesh) {
  const out = []; let n = 0;
  for (const g of mesh.groups.values()) { if (g.overlay) continue; out.push(n); n += g.idx.length / 3; }
  return out;
}
/**
 * The centres [x, z] (mean of the triangles) of the copies of a part that has array / mirror copies: the clones of a part
 * are appended one after the other to each material group, so the part's triangles in a group split into equal blocks.
 * null when it does not split evenly (the part then counts as one thing at its box centre).
 */
function copyCentres(list, copies, starts, t9) {
  if (copies < 2 || copies > 256) return null;
  const sum = Array.from({ length: copies }, () => [0, 0, 0]);
  let a = 0;
  while (a < list.length) {
    let g = 0;
    while (g + 1 < starts.length && list[a] >= starts[g + 1]) g++;
    const end = g + 1 < starts.length ? starts[g + 1] : Infinity;
    let b = a;
    while (b < list.length && list[b] < end) b++;
    const L = b - a;
    if (L % copies) return null;
    const per = L / copies;
    for (let j = 0; j < L; j++) {
      const o = list[a + j] * 9, s = sum[Math.floor(j / per)];
      s[0] += (t9[o] + t9[o + 3] + t9[o + 6]) / 3; s[1] += (t9[o + 2] + t9[o + 5] + t9[o + 8]) / 3; s[2]++;
    }
    a = b;
  }
  return sum.every((s) => s[2]) ? sum.map((s) => [s[0] / s[2], s[1] / s[2]]) : null;
}

/**
 * What a root part is. p = the part's stored fields, dim = {h, w, d} in metres, byName(text) -> a scale class row or
 * undefined (the names and classes of context.js SCALE_CLASSES). -> {cat, plant?, seat?}
 * cat: plant | floor | bed | water | fountain | railing | steps | structure | light | seat | prop | trim | detail
 */
export function classifyPart(p, dim, byName, role = null) {
  const t = p.type;
  // Z3: what the plan says a part is (a skyline block is a backdrop, a crowd figure is a person), then the place tools' own parts
  if (role === 'backdrop' || role === 'figure') return { cat: role };
  const pp = PLACE_PLANTS[t] ?? (t === 'branching' && p.plant ? 'tree' : null);
  if (pp) { const kind = pp === 'shrub' && dim.h >= 2.5 ? 'tree' : pp; return plantOk(kind, dim) ? { cat: 'plant', plant: kind } : { cat: 'detail', issue: { cls: kind, what: 'height', v: r2(dim.h), lo: PLANT_MIN_H[kind] } }; }
  if (t === 'marking') return { cat: 'paint' };
  if (t === 'fence') return { cat: 'railing' };
  if (t === 'bp_decal') return { cat: 'detail' };
  if (PLANT_PARTS.has(t)) return plantOk(t, dim) ? { cat: 'plant', plant: t } : { cat: 'detail', issue: { cls: t, what: 'height', v: r2(dim.h), lo: PLANT_MIN_H[t] } };
  const foot = dim.w * dim.d;
  // a feature of a place has a size of one: a 2 m fountain, a 30 cm bed or a pool under 2 m2 is a detail (the scale check says so)
  if (t === 'fountain') return foot >= MIN_FOUNTAIN_M2 ? { cat: 'fountain' } : { cat: 'detail', issue: { cls: 'fountain', what: 'footprint', v: r2(foot), lo: MIN_FOUNTAIN_M2, unit: 'm2' } };
  if (t === 'pool' || t === 'channel') return foot >= MIN_POOL_M2 ? { cat: 'water' } : { cat: 'detail', issue: { cls: t, what: 'footprint', v: r2(foot), lo: MIN_POOL_M2, unit: 'm2' } };
  if (t === 'planter_bed') return foot >= MIN_BED_M2 ? { cat: 'bed', seat: !!p.bench } : { cat: 'detail', issue: { cls: 'planter', what: 'footprint', v: r2(foot), lo: MIN_BED_M2, unit: 'm2' } };
  if (FLOOR_PARTS.has(t)) return { cat: 'floor' };
  if (t === 'railing' || t === 'balustrade') return { cat: 'railing' };
  if (t === 'kerb') return { cat: 'trim' };
  if (t === 'ramp_path' || t === 'stair_path' || t === 'stairs' || t === 'catwalk') return { cat: 'steps' };
  if (STRUCTURE_PARTS.has(t)) return { cat: 'structure' };
  if (t === 'light' || t === 'neon') return { cat: 'light' };
  if (t === 'decal' || t === 'god_ray' || t === 'fog_card' || t === 'marker') return { cat: 'detail' };
  // kit and generic parts: a class or tag, else the name, else the size
  const sc = byName(`${p.class ?? ''} ${p.tag ?? ''} ${p.name ?? ''}`);
  let issue = null;
  if (sc && !sizeFits(sc, dim)) {
    // a name, class or tag is a claim: it counts only at the size of that thing (SCALE_CLASSES), else it is reported under the scale check
    if (STRONG.has(sc[0])) issue = { cls: sc[0], ...sizeIssue(sc, dim) };
  } else if (sc) {
    const c = sc[0];
    if (c === 'bench') return { cat: 'seat', seat: true };
    if (c === 'lamp') return { cat: 'light' };
    if (c === 'railing') return { cat: 'railing' };
    if (c === 'planter') return { cat: 'bed', seat: false };
    if (['tree', 'shrub', 'hedge'].includes(c)) return { cat: 'plant', plant: c };
    if (c === 'flower') return { cat: 'plant', plant: 'flower_bed' };
    if (c === 'canopy') return { cat: 'structure' };
    if (c === 'figure') return { cat: 'detail' };
    if (['table', 'kiosk', 'sign', 'crate', 'bin', 'bollard', 'door'].includes(c)) return { cat: 'prop' };
  }
  const by = (cat) => ({ cat, ...(issue ? { issue } : {}) });
  if (Math.max(dim.h, dim.w, dim.d) < 0.4) return by('detail');
  if (dim.h < 0.6 && dim.w * dim.d >= 12) return by('floor');
  if (dim.h >= 3 || dim.w * dim.d >= 9) return by('structure');
  return by('prop');
}

/** Least footprints (m2) of a fountain, a pool or channel and a planter bed before they are features of a place. */
export const MIN_FOUNTAIN_M2 = 5, MIN_POOL_M2 = 2, MIN_BED_M2 = 0.5;
/** The least height of a typed plant part (80% of the SCALE_CLASSES minimum). */
const PLANT_MIN_H = { tree: 2, shrub: 0.24, hedge: 0.32, potted_plant: 0.24, flower_bed: 0, grass: 0 };
const plantOk = (t, dim) => dim.h >= (PLANT_MIN_H[t] ?? 0);
/** Classes whose misfit is reported (the rest only fail to count: a part called "board" or "info" is often something else). */
const STRONG = new Set(['bench', 'lamp', 'tree', 'shrub', 'hedge', 'planter', 'railing', 'canopy', 'kiosk', 'table']);
/** The least plan size (m, the longer side) of each class: a bench is a seat length, a tree has a crown. */
const MIN_PLAN = { bench: 0.8, table: 0.5, tree: 0.8, shrub: 0.3, hedge: 1, railing: 1, planter: 0.4, flower: 0.3, canopy: 2, kiosk: 0.8, crate: 0.2, bin: 0.2, sign: 0.2, door: 0.6 };
/** The height band of a class as a part's whole height: a bench with a back rest, a table top, a canopy with its roof; 10% slack. */
function band(sc) {
  const [, , how, [lo, hi]] = sc;
  return how === 'seat' ? [lo * 0.9, 1.5] : how === 'top' ? [lo * 0.9, hi * 1.1] : how === 'clear' ? [lo * 0.9, hi * 1.4] : [lo * 0.9, hi * 1.1];
}
export function sizeFits(sc, dim) {
  const [lo, hi] = band(sc);
  // (Z3: a canopy slab on a facade is thin: its clearance is the height of its underside)
  if (sc[2] === 'clear' && dim.under !== undefined && dim.under >= lo && dim.under <= hi && Math.max(dim.w, dim.d) >= (MIN_PLAN[sc[0]] ?? 0)) return true;
  return dim.h >= lo && dim.h <= hi && Math.max(dim.w, dim.d) >= (MIN_PLAN[sc[0]] ?? 0);
}
function sizeIssue(sc, dim) {
  const [lo, hi] = band(sc), plan = Math.max(dim.w, dim.d);
  if (dim.h < lo) return { what: 'height', v: r2(dim.h), lo: r2(sc[3][0]), hi: sc[3][1] };
  if (dim.h > hi) return { what: 'height', v: r2(dim.h), lo: r2(sc[3][0]), hi: sc[3][1] };
  return { what: 'length', v: r2(plan), lo: MIN_PLAN[sc[0]], hi: null };
}

/**
 * The root parts of a built scene: [{i, type, name, spec, cat, plant?, seat, light, tris (Int32Array of triangle
 * numbers in meshTris order), box (scene units), h, w, d (metres), copies, area (m2 of triangles)}].
 * tris9 = the root triangles in scene coordinates (9 numbers each, internal units), tcls/emissive = the triangle class
 * array of context.js meshData and the code of an emissive triangle.
 */
export function rootPartFacts(built, tris9, tcls, emissive, upm, byName, roleOf = null) {
  const parts = built.def && built.def.parts;
  if (!parts || !built.mesh) return [];
  const pidx = triParts(built.mesh), starts = groupStarts(built.mesh);
  if (pidx.length * 9 !== tris9.length) return [];
  const per = new Map();
  for (let t = 0; t < pidx.length; t++) { const i = pidx[t]; if (i < 0) continue; let l = per.get(i); if (!l) per.set(i, (l = [])); l.push(t); }
  const rec = new Map((built.parts || []).map((r) => [r.i, r]));
  const out = [];
  let y0 = Infinity; // (the lowest point of the root parts: a canopy's clearance is its underside over it)
  for (let o = 1; o < tris9.length; o += 3) if (tris9[o] < y0) y0 = tris9[o];
  for (const [i, list] of [...per].sort((a, b) => a[0] - b[0])) {
    const p = parts[i];
    if (!p || !p.type || p.hidden) continue;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    let area = 0, em = 0;
    for (const t of list) {
      const o = t * 9;
      for (let k = 0; k < 9; k += 3) for (let q = 0; q < 3; q++) { const v = tris9[o + k + q]; if (v < min[q]) min[q] = v; if (v > max[q]) max[q] = v; }
      const ux = tris9[o + 3] - tris9[o], uy = tris9[o + 4] - tris9[o + 1], uz = tris9[o + 5] - tris9[o + 2], vx = tris9[o + 6] - tris9[o], vy = tris9[o + 7] - tris9[o + 1], vz = tris9[o + 8] - tris9[o + 2];
      const a = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      area += a; if (tcls && tcls[t] === emissive) em += a;
    }
    const dim = { h: (max[1] - min[1]) / upm, w: (max[0] - min[0]) / upm, d: (max[2] - min[2]) / upm, under: (min[1] - y0) / upm };
    const c = classifyPart(p, dim, byName, roleOf ? roleOf(p) : null);
    const copies = rec.get(i)?.copies ?? 1;
    // a light: a light part, or a part with a share of emissive surface that is not a glowing building
    // (a speck of emissive paint is not a light: 0.05 m2 of glowing surface at least)
    const light = c.cat === 'light' || (area > 0 && em / area >= 0.02 && em / (upm * upm) >= 0.05 && dim.h < 12 && dim.w * dim.d < 400);
    const centres = copies > 1 ? copyCentres(list, copies, starts, tris9) : null;
    out.push({ i, type: p.type, ...(centres ? { centres } : {}), name: p.name !== undefined ? String(p.name) : `${p.type} ${i}`, spec: p, ...c, seat: !!c.seat, light, tris: Int32Array.from(list), box: { min, max }, h: r2(dim.h), w: r2(dim.w), d: r2(dim.d), copies, area: area / (upm * upm) });
  }
  return out;
}

// ---------- the place facts of the parts ----------
/** Unique plan cells (ints) that triangles `ids` of the triangle array t touch, sampled at half a cell. */
export function sampleCells(t, ids, F) {
  const h0 = F.c / 2, seen = new Set();
  for (let i0 = 0, n0 = ids ? ids.length : t.length / 9; i0 < n0; i0++) {
    const o = (ids ? ids[i0] : i0) * 9;
    const L = Math.max(Math.hypot(t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]), Math.hypot(t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]), Math.hypot(t[o + 6] - t[o + 3], t[o + 7] - t[o + 4], t[o + 8] - t[o + 5]));
    const n = Math.max(1, Math.min(40, Math.ceil(L / h0)));
    for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
      const u = a / n, v = b / n, w = 1 - u - v;
      const i = Math.floor((t[o] * w + t[o + 3] * u + t[o + 6] * v - F.x0) / F.c), j = Math.floor((t[o + 2] * w + t[o + 5] * u + t[o + 8] * v - F.z0) / F.c);
      if (i >= 0 && j >= 0 && i < F.nx && j < F.nz) seen.add(j * F.nx + i);
    }
  }
  return Int32Array.from(seen);
}
export const isBodyPlant = (x) => x.cat === 'plant' && BODY_PLANTS.has(x.plant);
/** A short key for the kind of thing a part is (the variety count). */
function kindKey(x) {
  if (x.plant) return x.plant;
  if (x.cat === 'bed') return 'planter_bed';
  if (x.cat === 'fountain' || x.cat === 'water') return x.type;
  if (x.cat === 'seat') return 'bench';
  if (x.cat === 'light') return 'lamp';
  return String(x.name).replace(/[\s_.-]*\d+$/, '').toLowerCase() || x.type;
}

/**
 * The facts of the root parts for the plan checks: P.rp = {list (all parts), feats (parts that dress the floor), cellsOf(x)
 * (plan cells a part covers), seats, vegM2, water, lights [[x, z]], landmarks, levels (heights), kinds (Set), items
 * [{size, h, kind}] (m), props}. Needs P.floor.
 */
export function partsContext(P) {
  const R = P.root, list = (R && R.parts) || [];
  const { upm, floor: F } = P;
  const rp = { list, feats: [], cellsOf: () => new Int32Array(0), seats: 0, vegM2: 0, water: 0, lights: [], landmarks: [], levels: [], kinds: new Set(), items: [], props: false, figures: 0, backdrop: 0 };
  for (const x of list) { if (x.cat === 'backdrop') rp.backdrop++; else if (x.cat === 'figure') rp.figures++; }
  if (!list.length || (!R.ts && !R.placedOnly)) return rp;
  // (a part inside a placed ground model (E5) carries its own triangles, t9)
  const t0 = R.ts ? R.ts.t : null, sig = `${F.x0}|${F.z0}|${F.c}|${F.nx}|${F.nz}`;
  const cache = (R._cov ||= new Map());
  let G = cache.get(sig);
  if (!G) cache.set(sig, (G = new Map()));
  rp.cellsOf = (x) => { let c = G.get(x.i); if (!c) G.set(x.i, (c = sampleCells(x.t9 || t0, x.tris, F))); return c; };
  const cm2 = (F.c * F.c) / (upm * upm);
  let nfl = 0;
  for (let q = 0; q < F.floor.length; q++) if (!Number.isNaN(F.floor[q])) nfl++;
  const floorM2 = nfl * cm2, centre = (x) => [(x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2];
  const vegCells = new Set(), ys = [];
  for (const x of list) {
    if (x.cat === 'floor' || x.cat === 'steps') {
      // the levels of the floor parts: tops of at least 6 m2 of up-facing surface (0.1 m bins); a stair run reaches its top
      if (x.cat === 'steps') { if (x.box.max[1] - x.box.min[1] >= 0.5 * upm) ys.push(x.box.max[1]); continue; }
      const bins = new Map(), t = x.t9 || t0;
      for (const k of x.tris) {
        const o = k * 9, ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2], vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
        if (!L || ny / L < 0.85) continue;
        const key = Math.round((t[o + 1] + t[o + 4] + t[o + 7]) / 3 / (0.1 * upm));
        bins.set(key, (bins.get(key) || 0) + L / 2);
      }
      for (const [key, a] of bins) if (a / (upm * upm) >= 6) ys.push(key * 0.1 * upm);
      continue;
    }
    if (!USED_CATS.has(x.cat)) continue;
    rp.feats.push(x);
    // (Z3: paint and people dress the floor around them; they are no objects with a size)
    if (x.cat === 'paint' || x.cat === 'figure') { rp.kinds.add(x.cat === 'paint' ? 'marking' : 'figure'); continue; }
    rp.kinds.add(kindKey(x));
    if (x.seat) { rp.seats++; if (x.cat === 'bed') rp.kinds.add('bench'); }
    if (x.cat === 'plant') for (const q of rp.cellsOf(x)) vegCells.add(q);
    if (x.cat === 'water' || x.cat === 'fountain') rp.water++;
    if (x.cat === 'fountain' || x.cat === 'bed' || x.cat === 'prop' || x.cat === 'seat') rp.props = true;
    if (x.light && x.type !== 'light') rp.lights.push(...(x.centres || [centre(x)]));
    const flat = x.cat === 'water' || x.cat === 'bed' || x.type === 'flower_bed' || x.type === 'grass';
    rp.items.push({ size: flat || x.copies > 1 ? x.h : Math.max(x.h, x.w, x.d), h: x.h, kind: x.cat === 'plant' ? 'vegetation' : 'prop' });
    // (a landmark is big for its place: a footprint of 12 m2 and 0.8% of the floor at least)
    if (x.cat === 'fountain' && x.w * x.d >= Math.max(12, 0.008 * floorM2)) rp.landmarks.push({ name: x.name, x: centre(x)[0], z: centre(x)[1], top: x.box.max[1], h: x.h, footprint: r2(x.w * x.d), of: x.name, model: '(root part)', part: true });
  }
  // lights of light parts: their markers (a light part without a bulb has no triangles)
  for (const k of R.lightMarkers || []) rp.lights.push(k);
  rp.vegM2 = vegCells.size * cm2;
  rp.levels = ys.sort((a, b) => a - b);
  return rp;
}
