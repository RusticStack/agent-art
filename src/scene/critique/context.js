// Place critique (package E8), part 1: what a scene IS, from the expanded scene record alone (no merged mesh, no
// render), so every check here can run again on a fix applied in memory. Objects with a kind (ground, deck,
// structure, vegetation, prop, light, figure, backdrop) and a scale class read from their names, the floor on a
// plan grid (walk areas of the placed models, the ground's own floor level, root parts), landmarks (tall objects
// and tall clusters of the ground model), entrances (path ends at the floor edge, named zones, else the edges).
// Units: internal (S.upm per metre); m() turns them into metres for replies.
import { heightAt, worldTriSet, meshTris, pointInPoly, nearestOnPolyline, polyBounds } from '../geom.js';
import { applyP } from '../../model/math.js';
import { isSmooth } from '../../model/style.js';
import { hexOf } from '../../projectstyle.js';
import { partsContext, sizeFits } from './parts.js';

const r2 = (v) => +(+v).toFixed(2);
/** Stored units per internal unit: smooth scenes store metres, pixel scenes px. */
export const storedK = (def, upm) => (isSmooth(def) ? 1 / upm : 1);

// ---------- per placed model: triangle classes, colours, plant share, lights, walk areas, floor level ----------
/** Triangle class codes: what a triangle is made of. */
export const TC = { solid: 0, plant: 1, emissive: 2, glass: 3 };
const MD = new WeakMap();
/**
 * Facts about one built model (its mesh groups in meshTris order): tcls (class per triangle), thex (colour index per
 * triangle), hexes, colours Map(hex -> {area (internal units^2), plant, glass, emissive}), plantShare, emissive (area
 * share), lights (light markers), walk (local walk markers), floorY (the height of most of its up-facing area), types.
 */
export function meshData(mesh, sb = null, nk = 1) {
  const key = sb || mesh;
  if (MD.has(key)) return MD.get(key);
  const groups = [...mesh.groups.values()].filter((g) => !g.overlay);
  let n = 0;
  for (const g of groups) n += g.idx.length / 3;
  const tcls = new Uint8Array(n), thex = new Uint16Array(n), hexes = [], hexAt = new Map(), colours = new Map();
  let t = 0, total = 0, plantA = 0, emA = 0, upA = 0;
  for (const g of groups) {
    const tx = g.tex || {};
    const flat = tx.width * tx.height <= 1 && tx.data;
    const ramp = !flat && tx.plant && /_([0-9a-f]{6})$/i.exec(String(tx.name ?? ''));
    let hex = flat ? hexOf([tx.data[0], tx.data[1], tx.data[2]]) : ramp ? `#${ramp[1].toLowerCase()}` : null;
    if (!hex && tx.data && tx.width * tx.height > 1) { const d = tx.data, i = ((tx.height >> 1) * tx.width + (tx.width >> 1)) * 4; hex = hexOf([d[i], d[i + 1], d[i + 2]]); }
    hex = hex || '#808080';
    if (!hexAt.has(hex)) { hexAt.set(hex, hexes.length); hexes.push(hex); }
    const plant = !!tx.plant && !['kerb', 'pot', 'soil'].includes(tx.plant), glass = !!(tx.material?.glass || tx.v2?.transmission), em = !!tx.emissive;
    const code = plant ? TC.plant : em ? TC.emissive : glass ? TC.glass : TC.solid;
    const P = g.pos, I = g.idx;
    for (let f = 0; f < I.length; f += 3, t++) {
      const a = I[f] * 3, b = I[f + 1] * 3, c = I[f + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz), area = (L / 2) * nk * nk;
      tcls[t] = code; thex[t] = hexAt.get(hex);
      total += area; if (plant) plantA += area; if (em) emA += area;
      const cl = colours.get(hex) || { area: 0, plant: false, glass: false, emissive: false };
      cl.area += area; cl.plant ||= plant; cl.glass ||= glass; cl.emissive ||= em;
      colours.set(hex, cl);
      if (L > 0 && ny / L > 0.85 && !plant) upA += area;
    }
  }
  // the floor level: the top surface seen from above over most of the footprint (24 x 24 probes; hidden floors inside
  // a slab and a canopy over part of it do not count), binned at 8 units
  let floorY = null, best = 0;
  if (upA > 0) {
    const tris = meshTris(mesh);
    if (nk !== 1) for (let i = 0; i < tris.length; i++) tris[i] *= nk;
    const ts = worldTriSet(tris, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]), b = ts.b, bins = new Map();
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
      const h = heightAt(ts, b.min[0] + ((b.max[0] - b.min[0]) * (i + 0.5)) / 24, b.min[2] + ((b.max[2] - b.min[2]) * (j + 0.5)) / 24);
      if (!h || h.up < 0.8) continue;
      const k0 = Math.round(h.y / 8), e = bins.get(k0) || { n: 0, s: 0 };
      e.n++; e.s += h.y; bins.set(k0, e);
    }
    let bn = 0;
    for (const [, e] of [...bins].sort((p, q) => p[0] - q[0])) if (e.n > bn) { bn = e.n; floorY = e.s / e.n; }
    best = (bn / 576) * (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
  }
  const markers = (sb && sb.markers) || mesh.markers || [];
  const out = {
    tcls, thex, hexes, colours, total, plantShare: total ? plantA / total : 0, emissive: total ? emA / total : 0,
    lights: markers.filter((k) => k.kind === 'light').length, walk: markers.filter((k) => k.kind === 'walk' && (k.data?.kind ?? 'walk') !== 'seat' && k.data?.w > 0 && k.data?.d > 0),
    floorY, floorArea: best, upArea: upA, types: new Set((sb?.parts || []).map((p) => p.type)),
    seat: (sb?.parts || []).some((p) => p.body && p.body.bench), // (a planter bed with a bench part: seating)
  };
  MD.set(key, out);
  return out;
}
/** meshData of a placed model by name (the scene keeps the sub builds in S.subs). */
export function modelData(S, name) {
  const sb = S.subs?.get(name);
  const rec = S.info(name);
  if (!sb) return { tcls: new Uint8Array(rec.tris.length / 9), thex: new Uint16Array(rec.tris.length / 9), hexes: ['#808080'], colours: new Map(), total: 0, plantShare: 0, emissive: 0, lights: 0, walk: [], floorY: null, types: new Set() };
  return meshData(sb.mesh, sb, rec.nk || 1);
}

// ---------- scale classes: what an object is, by its names (expected ranges in metres) ----------
/** [class, name pattern, measure, [lo, hi] metres]: measure = height | seat | top | clear. First match wins. */
export const SCALE_CLASSES = [
  ['figure', /figure|person|npc|human/i, 'height', [1.55, 2.0]],
  ['bollard', /bollard/i, 'height', [0.5, 1.2]],
  ['bench', /bench|seat|sofa|couch/i, 'seat', [0.38, 0.55]],
  ['table', /table|desk|counter/i, 'top', [0.65, 1.15]],
  ['lamp', /lamp|lantern|streetlight|street_light|light_?post|light_?pole/i, 'height', [2.4, 9]],
  ['railing', /railing|balustrade|handrail|fence|guard_?rail/i, 'height', [0.9, 1.3]],
  ['door', /door|gate|portal/i, 'height', [2.0, 4.5]],
  ['canopy', /canopy|pergola|awning|parasol|shelter|pavilion/i, 'clear', [2.3, 7]],
  ['kiosk', /kiosk|stall|booth|vendor|cart/i, 'height', [2.0, 4.5]],
  ['sign', /sign|totem|wayfind|info|screen|board/i, 'height', [1.0, 5]],
  ['planter', /planter|_bed\b|^bed|pot\b|plant_?box/i, 'height', [0.2, 1.3]],
  ['crate', /crate|barrel|box\b|cargo/i, 'height', [0.25, 2.6]],
  ['bin', /\bbin\b|trash|litter/i, 'height', [0.6, 1.3]],
  ['tree', /tree|sakura|palm|cypress|conifer|oak|pine|blossom/i, 'height', [2.5, 25]],
  ['shrub', /shrub|bush/i, 'height', [0.3, 2.5]],
  ['hedge', /hedge/i, 'height', [0.4, 2.4]],
  ['flower', /flower|grass|tuft/i, 'height', [0.03, 1.2]],
];
/** The scale class row whose name pattern a text (a part's class, tag and name) matches, or undefined. */
export const nameClass = (text) => (String(text).trim() ? SCALE_CLASSES.find((c) => c[1].test(text)) : undefined);
/** The scale class of a placed model: its part types first (a tree part is a tree), then its names. */
export function scaleClass(model, name, md, tag = null) {
  const t = md.types;
  if (t.has('tree')) return SCALE_CLASSES.find((c) => c[0] === 'tree');
  if (t.has('hedge')) return SCALE_CLASSES.find((c) => c[0] === 'hedge');
  if (t.has('shrub') || t.has('potted_plant')) return SCALE_CLASSES.find((c) => c[0] === 'shrub');
  if (t.has('flower_bed') || t.has('grass')) return null;
  if (t.has('figure')) return SCALE_CLASSES.find((c) => c[0] === 'figure');
  // a set-dressing design says what it is (model.archetype.tag, E5): that word, not the names
  if (tag) return nameClass(tag) ?? null;
  for (const c of SCALE_CLASSES) if (c[1].test(model) || (name && c[1].test(name))) return c;
  return null;
}
/** Use classes: what people walk to (seating, signs, kiosks, lights): kept near paths. */
export const USE_CLASSES = new Set(['bench', 'table', 'kiosk', 'sign', 'lamp', 'bin', 'bollard']);

// ---------- the place ----------
const percentile = (arr, p) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
/**
 * The place context. S = the expanded scene; root = {tris (world corners of the root parts, internal), md} or null;
 * def = the stored definition. -> P {S, def, upm, m, k, objs, scat, floor, landmarks, entrances, centre, ...}
 */
export function placeContext(S, def, root = null) {
  const upm = S.upm, m = (v) => v / upm, k = storedK(def, upm);
  const objs = [];
  for (const o of S.objects) {
    const box = S.boxOf(o), md = modelData(S, o.model);
    const h = m(box.max[1] - box.min[1]), w = m(box.max[0] - box.min[0]), d = m(box.max[2] - box.min[2]);
    const isGround = !!o.ground || (!!S.ground && o.groups.includes(S.ground));
    const rec = S.names.get(o.name) || {};
    const extent = Math.max(w, d);
    const sc = scaleClass(o.model, o.name, md, S.info(o.model)?.tag ?? null);
    // a deck: a walk area of its own, or most of its footprint one flat top people can step onto (a terrace, a pad)
    const s2 = Math.abs(o.M[0] * (o.M[5] * o.M[10] - o.M[6] * o.M[9]) - o.M[1] * (o.M[4] * o.M[10] - o.M[6] * o.M[8]) + o.M[2] * (o.M[4] * o.M[9] - o.M[5] * o.M[8])) ** (2 / 3);
    const topY = md.floorY === null ? null : applyP(o.M, [0, md.floorY, 0])[1];
    const flatTop = md.floorY !== null && (md.floorArea * s2) / (upm * upm) >= 0.5 * w * d && (topY - box.min[1] <= 2.5 * upm || o.float);
    let kind;
    if (isGround) kind = 'ground';
    else if (o.float && h < 0.03 * extent && extent > 150) kind = 'backdrop';
    else if (md.plantShare >= 0.5 || (sc && ['tree', 'shrub', 'hedge', 'flower'].includes(sc[0]))) kind = 'vegetation';
    else if (md.types.has('figure')) kind = 'figure';
    else if (md.types.has('fountain') && !md.walk.length) kind = 'structure'; // (a basin with water is not a deck to walk on)
    else if ((md.walk.length || flatTop) && w * d >= 20) kind = 'deck';
    else if ((md.emissive >= 0.03 || md.lights) && h < 12 && w * d < 9) kind = 'light';
    else if (h >= 3 || w * d >= 9) kind = 'structure';
    else kind = 'prop';
    // (a name, class or tag counts only at the size of that thing, in world space: a 2 cm "bench" or a bench scaled to 0.01 is none)
    const real = !sc || sizeFits(sc, { h, w, d });
    objs.push({ o, name: o.name, model: o.model, box, md, h, w, d, kind, sc, real, base: rec.kind === 'copy' ? rec.base : null, copy: rec.kind === 'copy', far: !!o.float && Math.hypot(...[0, 2].map((q) => m((box.min[q] + box.max[q]) / 2))) > 120 });
  }
  const byName = new Map(objs.map((x) => [x.name, x]));
  // scatter instances: one record per scatter (kind by its first model)
  const scat = S.scatters.map((s) => {
    const kinds = {};
    for (const q of s.inst) { const md = modelData(S, q.model); const kk = md.plantShare >= 0.5 ? 'vegetation' : 'prop'; kinds[kk] = (kinds[kk] || 0) + 1; }
    const kind = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'prop';
    const models = [...new Set(s.inst.map((q) => q.model))];
    return { s, name: s.name, kind, models, n: s.inst.length };
  });
  const near = objs.filter((x) => !x.far && x.kind !== 'backdrop');
  const P = { S, def, upm, m, k, objs, byName, scat, root, near, measures: {}, mdOf: (n) => modelData(S, n) };
  P.floor = floorGrid(P);
  P.rp = partsContext(P); // (F2: what the root parts are)
  // F2.B: a one-model place (parts only: no placed model, no scatter) is edited with art_model update on its parts; a
  // place without scene paths gets no advice that names a path
  P.solo = P.rp.list.some((x) => !x.placed) && !P.scat.length && !P.near.some((x) => !['ground', 'deck', 'backdrop', 'figure'].includes(x.kind));
  P.paths = (S.spec.paths || []).length;
  P.landmarks = landmarks(P);
  P.entrances = entrances(P);
  return P;
}

/** World walk quads of a placed object (its model's walk markers under the placement matrix, sizes kept like transformMarkers). */
export function walkQuadsOf(S, o, md) {
  if (!md.walk.length) return [];
  const nk = S.info(o.model).nk || 1, M = o.M;
  return md.walk.map((q) => {
    const p = applyP(M, q.pos.map((v) => v * nk));
    const d0 = q.dir || [0, 0, 1], dv = [M[0] * d0[0] + M[1] * d0[1] + M[2] * d0[2], M[4] * d0[0] + M[5] * d0[1] + M[6] * d0[2], M[8] * d0[0] + M[9] * d0[1] + M[10] * d0[2]];
    const L = Math.hypot(...dv) || 1;
    return { pos: p, dir: dv.map((v) => v / L), w: Number(q.data.w), d: Number(q.data.d), room: q.data.room ?? null, of: o.name };
  });
}
/** The four corners of a walk quad (internal units). */
export function quadCorners(q) {
  const f = q.dir;
  let s = [f[2], 0, -f[0]];
  const L = Math.hypot(s[0], s[2]);
  s = L < 1e-6 ? [1, 0, 0] : [s[0] / L, 0, s[2] / L];
  const at = (a, b) => [q.pos[0] + s[0] * a * q.w / 2 + f[0] * b * q.d / 2, q.pos[1] + f[1] * b * q.d / 2, q.pos[2] + s[2] * a * q.w / 2 + f[2] * b * q.d / 2];
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}
/** Height of a walk quad at (x, z), or null when the point is off it. */
function quadHeight(q, x, z) {
  const f = q.dir, fl = Math.hypot(f[0], f[2]) || 1, fx = f[0] / fl, fz = f[2] / fl;
  const dx = x - q.pos[0], dz = z - q.pos[2];
  const along = dx * fx + dz * fz, side = -dx * fz + dz * fx;
  const halfD = (q.d * fl) / 2;
  if (Math.abs(along) > halfD + 1e-6 || Math.abs(side) > q.w / 2 + 1e-6) return null;
  return q.pos[1] + (f[1] / (fl || 1)) * along;
}

/**
 * The floor on a plan grid: cells with a floor (walk areas of placed models, else the ground's floor level, root parts,
 * else y = 0 under the objects). -> {x0, z0, c, nx, nz, floor: Float32Array (main floor height, NaN = none), levels:
 * Array of height lists per cell (walk areas), path: Uint8Array, open: Uint8Array, area (m2), quads, tagged}
 */
function floorGrid(P) {
  const { S, upm } = P;
  const ground = P.near.filter((x) => x.kind === 'ground' || x.kind === 'deck' || x.o.walkable);
  const quads = [];
  for (const x of P.objs) if (!x.far) quads.push(...walkQuadsOf(S, x.o, x.md));
  const rootWalk = (P.root && P.root.walk) || [];
  quads.push(...rootWalk); // (Z3, P2: the root parts' own walk areas)
  const tagged = quads.length > 0;
  // extent: the floor objects and the near objects
  const boxes = (ground.length ? ground : P.near).map((x) => x.box);
  if (P.root && P.root.ts) boxes.push(P.root.ts.b);
  if (!boxes.length) boxes.push({ min: [-upm, 0, -upm], max: [upm, 0, upm] });
  let x0 = Math.min(...boxes.map((b) => b.min[0])), z0 = Math.min(...boxes.map((b) => b.min[2])), x1 = Math.max(...boxes.map((b) => b.max[0])), z1 = Math.max(...boxes.map((b) => b.max[2]));
  const ext = Math.max(x1 - x0, z1 - z0, upm);
  const c = Math.max(0.5 * upm, ext / 160);
  const nx = Math.max(1, Math.ceil((x1 - x0) / c)), nz = Math.max(1, Math.ceil((z1 - z0) / c));
  const N = nx * nz, floor = new Float32Array(N).fill(NaN), levels = new Array(N), path = new Uint8Array(N), open = new Uint8Array(N);
  // the ground's floor level (most of its up-facing area): canopy and roof tops of a one-model place are above it
  // (a ground with walk areas of its own is covered by its quads)
  const gLevel = (x) => (x.md.floorY === null ? null : applyP(x.o.M, [0, x.md.floorY, 0])[1]);
  const gTargets = ground.filter((x) => !x.md.walk.length).map((x) => ({ x, ts: S.tsOf(x.o), lvl: gLevel(x) }));
  // root parts are a floor only when they hold one (a lawn, a slab: 20 m2 of up-facing area), not a few figures
  // (root parts with walk areas of their own are covered by those quads, like a ground model: one floor measure)
  const rootF = P.root && P.root.ts && !rootWalk.length && P.root.md.upArea >= 20 * upm * upm ? P.root : null;
  const rootLvl = rootF && rootF.md.floorY !== null ? rootF.md.floorY : null;
  const qIdx = new Map();
  for (const q of quads) {
    const cs = quadCorners(q), i0 = Math.floor((Math.min(...cs.map((p) => p[0])) - x0) / c), i1 = Math.floor((Math.max(...cs.map((p) => p[0])) - x0) / c), j0 = Math.floor((Math.min(...cs.map((p) => p[2])) - z0) / c), j1 = Math.floor((Math.max(...cs.map((p) => p[2])) - z0) / c);
    for (let j = Math.max(0, j0); j <= Math.min(nz - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) { const kk = j * nx + i; let l = qIdx.get(kk); if (!l) qIdx.set(kk, (l = [])); l.push(q); }
  }
  const anyFloor = tagged || gTargets.length || rootF;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (i + 0.5) * c, z = z0 + (j + 0.5) * c, kk = j * nx + i;
    const hs = [];
    for (const q of qIdx.get(kk) || []) { const y = quadHeight(q, x, z); if (y !== null) hs.push(y); }
    for (const g of gTargets) { const h = heightAt(g.ts, x, z, g.lvl === null ? Infinity : g.lvl + 0.5 * upm); if (h && h.up > 0.8) hs.push(h.y); }
    if (rootF) { const h = heightAt(rootF.ts, x, z, rootLvl === null ? Infinity : rootLvl + 0.5 * upm); if (h && h.up > 0.8) hs.push(h.y); }
    if (!anyFloor) hs.push(0);
    if (!hs.length) continue;
    hs.sort((a, b) => a - b);
    const uniq = [];
    for (const y of hs) if (!uniq.length || y - uniq[uniq.length - 1] > 0.3 * upm) uniq.push(y);
    floor[kk] = uniq[0]; levels[kk] = uniq;
    for (const pth of S.spec.paths) if (pth.width > 0 && nearestOnPolyline(x, z, pth.pts).d <= pth.width / 2) { path[kk] = 1; break; }
    for (const op of S.spec.open) if (op.poly ? pointInPoly(x, z, op.poly) : nearestOnPolyline(x, z, op.path.pts).d <= op.path.width / 2) { open[kk] = 1; break; }
  }
  let n = 0;
  for (let q = 0; q < N; q++) if (!Number.isNaN(floor[q])) n++;
  const base = percentile([...floor].filter((v) => !Number.isNaN(v)), 0.1);
  return { x0, z0, c, nx, nz, floor, levels, path, open, area: (n * c * c) / (upm * upm), cells: n, quads, tagged, base };
}
/** Plan cell index of (x, z), or -1. */
export const cellAt = (F, x, z) => { const i = Math.floor((x - F.x0) / F.c), j = Math.floor((z - F.z0) / F.c); return i < 0 || j < 0 || i >= F.nx || j >= F.nz ? -1 : j * F.nx + i; };
/** Is there a floor (any level) within tol of height y at (x, z)? */
export function onFloor(F, x, z, y, tol) { const q = cellAt(F, x, z); if (q < 0 || !F.levels[q]) return false; return F.levels[q].some((h) => Math.abs(h - y) <= tol); }

/**
 * Landmarks: placed objects much taller than the rest (at least 5 m and twice the 75th percentile of the others), and
 * tall clusters (6 m over the floor) of the ground model and root parts. -> [{name, x, z, top, h (m), footprint (m2),
 * of, cluster?}] biggest first.
 */
function landmarks(P) {
  const { m } = P;
  const cand = P.near.filter((x) => !['ground', 'backdrop', 'figure'].includes(x.kind));
  // the others: every placement and one typical instance of each scatter (a lone tower among grass is a landmark)
  const pool = cand.map((x) => x.h);
  for (const sc of P.scat) if (sc.s.inst.length) { const q = sc.s.inst[sc.s.inst.length >> 1], lb = P.S.info(q.model).lb; pool.push(m((lb.max[1] - lb.min[1]) * Math.hypot(q.M[0], q.M[4], q.M[8]))); }
  // (each candidate against the others: a lone tower on a bare deck is a landmark)
  const thrOf = (i) => { const others = pool.filter((_, j) => j !== i); return Math.max(5, others.length ? 2 * percentile(others, 0.75) : 0); };
  const out = [];
  // (a street lamp is never the landmark, however tall: a row of them would compete; E5)
  for (const [i, x] of cand.entries()) if (x.h >= thrOf(i) && x.sc?.[0] !== 'lamp') out.push({ name: x.name, x: (x.box.min[0] + x.box.max[0]) / 2, z: (x.box.min[2] + x.box.max[2]) / 2, top: x.box.max[1], h: x.h, footprint: r2(x.w * x.d), of: x.name, model: x.model });
  // tall clusters of the ground model(s) and root parts: triangles reaching 6 m over the floor, grouped on a 4 m grid
  for (const c of groundForms(P, 6, 4)) if (!(c.footprint < 6 && c.h < 10)) out.push({ ...c, name: `${c.of} (tall part at ${r2(m(c.x))}, ${r2(m(c.z))})`, cluster: true }); // (not a lone thin mast)
  // F2: a fountain is a landmark by what it is (a placed model with a fountain part, or a root fountain part), not by its height
  for (const x of cand) if (x.md.types.has('fountain') && !out.some((l) => l.name === x.name)) out.push({ name: x.name, x: (x.box.min[0] + x.box.max[0]) / 2, z: (x.box.min[2] + x.box.max[2]) / 2, top: x.box.max[1], h: x.h, footprint: r2(x.w * x.d), of: x.name, model: x.model });
  for (const l of P.rp.landmarks) if (!out.some((o) => Math.hypot(o.x - l.x, o.z - l.z) < 3 * P.upm)) out.push(l);
  out.sort((a, b) => b.h * Math.sqrt(b.footprint + 1) - a.h * Math.sqrt(a.footprint + 1) || (a.name < b.name ? -1 : 1));
  return out;
}

/**
 * Forms of the ground model(s) and root parts that rise more than `rise` metres over the floor: triangles reaching that
 * high, grouped on a grid of `cell` metres into 8-connected clusters. -> [{x, z, top, h (m over the floor), footprint
 * (m2 of cells), of}] (cached per rise).
 */
export function groundForms(P, rise, cell) {
  const key = `${rise}|${cell}`;
  P._forms = P._forms || new Map();
  if (P._forms.has(key)) return P._forms.get(key);
  const { S, upm, m, floor: F } = P, out = [];
  const sets = P.near.filter((x) => x.kind === 'ground' || x.kind === 'deck').map((x) => ({ ts: S.tsOf(x.o), of: x.name }));
  if (P.root && P.root.ts) sets.push({ ts: P.root.ts, of: 'root parts' });
  const base = Number.isFinite(F.base) ? F.base : 0, lim = base + rise * upm, gc = cell * upm;
  for (const { ts, of } of sets) {
    if (ts.b.max[1] < lim) continue;
    const cells = new Map(), t = ts.t;
    for (let o = 0; o < t.length; o += 9) {
      const ymax = Math.max(t[o + 1], t[o + 4], t[o + 7]);
      if (ymax < lim) continue;
      const cx = (t[o] + t[o + 3] + t[o + 6]) / 3, cz = (t[o + 2] + t[o + 5] + t[o + 8]) / 3, kk = `${Math.floor(cx / gc)},${Math.floor(cz / gc)}`;
      const e = cells.get(kk) || { top: -Infinity, sx: 0, sz: 0, n: 0 };
      e.top = Math.max(e.top, ymax); e.sx += cx; e.sz += cz; e.n++;
      cells.set(kk, e);
    }
    const seen = new Set();
    for (const kk of [...cells.keys()].sort()) {
      if (seen.has(kk)) continue;
      const stack = [kk], comp = [];
      seen.add(kk);
      while (stack.length) { const c0 = stack.pop(); comp.push(c0); const [i, j] = c0.split(',').map(Number); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const n = `${i + a},${j + b}`; if (cells.has(n) && !seen.has(n)) { seen.add(n); stack.push(n); } } }
      let top = -Infinity, sx = 0, sz = 0, n = 0;
      for (const c0 of comp) { const e = cells.get(c0); top = Math.max(top, e.top); sx += e.sx; sz += e.sz; n += e.n; }
      out.push({ x: sx / n, z: sz / n, top, h: m(top - base), footprint: comp.length * cell * cell, of });
    }
  }
  P._forms.set(key, out);
  return out;
}

/**
 * Entrances: scene path ends that reach the floor edge (and every path's first point), scene zones and regions named
 * like an arrival (entrance, gate, landing, dock, pad, arrival), else the floor edge at the four compass sides.
 * -> [{name, x, z, dir:[dx, dz] (inward)}]
 */
function entrances(P) {
  const { S, upm, floor: F } = P;
  const out = [];
  const edgeNear = (x, z, dx, dz) => { for (let s = 1; s <= 4; s++) { const q = cellAt(F, x + dx * s * upm, z + dz * s * upm); if (q < 0 || Number.isNaN(F.floor[q])) return true; } return false; };
  for (const pth of S.spec.paths) {
    const pts = pth.pts;
    if (pts.length < 2) continue;
    for (const [end, nb, first] of [[pts[0], pts[1], true], [pts[pts.length - 1], pts[pts.length - 2], false]]) {
      const dx = end[0] - nb[0], dz = end[1] - nb[1], L = Math.hypot(dx, dz) || 1;
      if (!first && !edgeNear(end[0], end[1], dx / L, dz / L)) continue;
      if (out.some((e) => Math.hypot(e.x - end[0], e.z - end[1]) < 2 * upm)) continue;
      out.push({ name: `${pth.name} ${first ? 'start' : 'end'}`, x: end[0], z: end[1], dir: [-dx / L, -dz / L], path: pth.name });
    }
  }
  for (const r of [...S.spec.zones, ...S.spec.regions]) {
    if (!/entr|gate|arriv|landing|dock|pad\b|door/i.test(r.name)) continue;
    const b = polyBounds(r.poly);
    out.push({ name: r.name, x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2, dir: null, zone: true });
  }
  if (!out.length && F.cells) {
    // the floor edge on the centre lines
    let sx = 0, sz = 0, n = 0;
    for (let q = 0; q < F.nx * F.nz; q++) if (!Number.isNaN(F.floor[q])) { sx += q % F.nx; sz += Math.floor(q / F.nx); n++; }
    const ci = Math.round(sx / n), cj = Math.round(sz / n);
    const sides = [['north edge', 0, -1], ['south edge', 0, 1], ['west edge', -1, 0], ['east edge', 1, 0]];
    for (const [name, di, dj] of sides) {
      let last = null;
      for (let s = 0; s < Math.max(F.nx, F.nz); s++) { const i = ci + di * s, j = cj + dj * s; if (i < 0 || j < 0 || i >= F.nx || j >= F.nz) break; const q = j * F.nx + i; if (!Number.isNaN(F.floor[q])) last = [i, j]; }
      if (last) out.push({ name, x: F.x0 + (last[0] + 0.5) * F.c - di * 0.6 * upm, z: F.z0 + (last[1] + 0.5) * F.c - dj * 0.6 * upm, dir: [-di, -dj], edge: true });
    }
  }
  return out;
}

// ---------- the stored definition ----------
/** The stored part a placement / scatter / repeat came from. */
export function partAt(parts, src) {
  let p = { parts };
  for (const x of src || []) { if (x === 'parts') continue; p = p?.parts?.[x]; }
  return p;
}
/**
 * The name an edit of every copy of o goes to, and its stored part: a placement itself, the repeat that made a copy
 * (a model with repeat), or the typed name of a model inside a repeated group (that edits every copy of it).
 * -> {target, part} or null.
 */
export function editTarget(P, o) {
  const { S, def } = P;
  const rec = S.names.get(o.name);
  if (!rec) return null;
  if (rec.kind !== 'copy') return { target: o.name, part: partAt(def.parts, rec.src), all: false };
  const own = partAt(def.parts, rec.src);
  const owner = partAt(def.parts, rec.owner);
  if (owner && owner.type === 'model' && owner.repeat) return { target: rec.base, part: owner, all: true };
  if (own && own.name && S.plan.typed.has(own.name)) return { target: own.name, part: own, all: true };
  return null;
}
