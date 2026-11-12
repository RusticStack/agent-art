// Dressing sets (E5): art_asset dress {name, set} dresses a place in ONE scene edit. It designs the set's pieces from
// the set-dressing archetypes (src/archetype/families/dressing/, reusing models already made), reads the place the way
// the scene critique does (src/scene/critique/context.js: floor, paths, entrances, landmarks, what stands where), and
// adds one group per kind of piece through the ordinary scene mechanisms (placements with facing), then lets
// art_model check remove any piece it flags. Rules a designer uses:
//   lamps along the circulation (scene paths, else lines from each entrance to the focal point and a ring inside the
//   floor edge), spaced by their height (2.4-3 x); benches between lamps on the outer side, facing the path or the
//   landmark; a bin beside every other bench; a wayfinding totem and two bollard lights at each entrance; an info
//   kiosk near the main entrance; a hologram or sculpture as a secondary focal point; parasols in a bare stretch;
//   never on a path, never in a doorway (2.5 m around an entrance), never under a roof, never on a slope or a step.
// Sets per place intent: plaza, street, avenue, market, terrace, landing, garden (scene.intent picks one).
import { nearestOnPolyline, heightAt } from './geom.js';

const r2 = (v) => Math.round(v * 100) / 100;
/** Pieces: archetype, choices, footprint radius (m), the model name suffix (it carries the scale class the critique reads). */
const PIECES = {
  lamp: { archetype: 'street_lamp', choices: { type: 'single_arm', height: 5 }, r: 0.5, h: 5 },
  lamp_post: { archetype: 'street_lamp', choices: { type: 'post_top', height: 4 }, r: 0.4, h: 4 },
  lamp_double: { archetype: 'street_lamp', choices: { type: 'double_arm', height: 6.5 }, r: 0.5, h: 6.5 },
  bollard_light: { archetype: 'path_light', choices: { type: 'bollard', height: 0.95 }, r: 0.25 },
  path_light: { archetype: 'path_light', choices: { type: 'mushroom', height: 0.7 }, r: 0.3 },
  uplight: { archetype: 'path_light', choices: { type: 'uplight' }, r: 0.25 },
  bench: { archetype: 'bench', choices: { type: 'straight', length: 1.9 }, r: 1.1, fp: [2.1, 0.8] },
  bench_planter: { archetype: 'bench', choices: { type: 'planter_end' }, r: 1.6, fp: [3.2, 1.0] },
  lounge: { archetype: 'bench', choices: { type: 'lounge' }, r: 1.1, fp: [2.1, 1.1] },
  queue_rail: { archetype: 'barrier', choices: { type: 'queue_rail' }, r: 1.2, fp: [2.4, 0.5] },
  canopy: { archetype: 'shelter', choices: { type: 'canopy' }, r: 2.2, fp: [4.2, 2.6] },
  bin: { archetype: 'utility', choices: { type: 'bin' }, r: 0.4 },
  recycling: { archetype: 'utility', choices: { type: 'recycling' }, r: 0.8 },
  totem: { archetype: 'wayfinding', choices: { type: 'totem' }, r: 0.6 },
  blade_sign: { archetype: 'wayfinding', choices: { type: 'blade' }, r: 0.6 },
  info_kiosk: { archetype: 'kiosk', choices: { type: 'info' }, r: 1.3 },
  vending: { archetype: 'kiosk', choices: { type: 'vending' }, r: 1 },
  shop_kiosk: { archetype: 'kiosk', choices: { type: 'shop_front' }, r: 2.2 },
  terminal: { archetype: 'kiosk', choices: { type: 'terminal' }, r: 0.6 },
  holo_column: { archetype: 'hologram', choices: { type: 'ad_column' }, r: 0.9 },
  holo_panel: { archetype: 'hologram', choices: { type: 'panel' }, r: 1 },
  sculpture: { archetype: 'decor', choices: { type: 'sculpture' }, r: 1.4 },
  banner: { archetype: 'decor', choices: { type: 'banner_mast' }, r: 0.6 },
  planter: { archetype: 'barrier', choices: { type: 'planter' }, r: 1 },
  bollard: { archetype: 'barrier', choices: { type: 'bollard' }, r: 0.3 },
  parasol: { archetype: 'shelter', choices: { type: 'parasol' }, r: 1.7 },
  crate: { archetype: 'pad_kit', choices: { type: 'crate' }, r: 0.9 },
  cart: { archetype: 'pad_kit', choices: { type: 'cart' }, r: 1.4 },
  pad_light: { archetype: 'pad_kit', choices: { type: 'pad_light' }, r: 0.3 },
  pad_barrier: { archetype: 'pad_kit', choices: { type: 'pad_barrier' }, r: 1 },
};
/** The model name of a piece in a set (the suffix is what the critique's scale classes read). */
const MODEL_NAME = { uplight: 'uplight', queue_rail: 'queue_rail', canopy: 'canopy_shelter', lamp: 'lamp', lamp_post: 'lamp_post', lamp_double: 'lamp_twin', bollard_light: 'bollard_light', path_light: 'path_glow', bench: 'bench', bench_planter: 'bench_planter', lounge: 'lounge_seat', bin: 'litter_bin', recycling: 'recycling', totem: 'totem', blade_sign: 'sign_blade', info_kiosk: 'info_kiosk', vending: 'vending_kiosk', shop_kiosk: 'shop_kiosk', terminal: 'terminal', holo_column: 'holo_column', holo_panel: 'holo_panel', sculpture: 'sculpture', banner: 'banner_mast', planter: 'planter', bollard: 'bollard', parasol: 'parasol', crate: 'cargo_crate', cart: 'service_cart', pad_light: 'pad_light', pad_barrier: 'pad_barrier' };

/**
 * The sets: what goes where, in order (earlier rules claim space first). A set builds a place in layers:
 *   circulation light: along (tall lamps on the main walks, spaced by their height, at most max);
 *   nodes: seat_nodes (rooms of benches backed by a bed, a tree or the edge, or a ring round the landmark, each with a bin,
 *     a light and greenery), entrance + entrance_pair (a totem and a pair of bollard lights at each way in), frontage (a
 *     kiosk with a shelter and a queue rail by the main entrance);
 *   light hierarchy: feature_lights (low lights round the landmark), tree_uplights, the node lights;
 *   and the older line rules: between (between the lamps, facing the walk), beside, focal, cluster, edge.
 * palette: the set's accent (trims) and the hologram tint; the families put the accent role on a real trim.
 */
export const SETS = {
  plaza: { language: 'sleek', palette: { accent: '#e2733a' }, holo: '#5ad8e6', rules: [
    { piece: 'lamp', rule: 'along', spacing: 3.2, offset: 0.9, max: 24, per: 110 },
    { piece: 'totem', rule: 'entrance', max: 3 },
    { piece: 'bollard_light', rule: 'entrance_pair', max: 3 },
    { piece: 'bench', rule: 'seat_nodes', ring: 4, per: 120, min: 3, max: 8, anchors: ['ring', 'bed', 'tree', 'edge'], bin: 'bin', light: 'lamp_post', green: 'planter' },
    { piece: 'path_light', rule: 'feature_lights', count: 4 },
    { piece: 'uplight', rule: 'tree_uplights' },
    { piece: 'info_kiosk', rule: 'frontage', shelter: 'parasol', rail: 'queue_rail' },
    { piece: 'holo_column', rule: 'focal', count: 1 },
  ] },
  street: { language: 'angular', through: true, palette: { accent: '#d9a21b' }, holo: '#7ad1ff', rules: [
    { piece: 'lamp', rule: 'along', on: 'walks', spacing: 1.6, offset: 0.7, side: 'stagger', max: 30 },
    { piece: 'bench', rule: 'between', offset: 1.4, every: 2 },
    { piece: 'bin', rule: 'beside', of: 'bench', every: 1 },
    { piece: 'blade_sign', rule: 'entrance', max: 2 },
    { piece: 'bollard', rule: 'entrance_pair', max: 2 },
    { piece: 'vending', rule: 'frontage', shelter: 'canopy', rail: 'queue_rail' },
    { piece: 'uplight', rule: 'tree_uplights' },
  ] },
  avenue: { language: 'sleek', through: true, palette: { accent: '#16a3a0' }, holo: '#9be7ff', rules: [
    { piece: 'lamp_double', rule: 'along', on: 'walks', spacing: 7, metres: true, offset: 0.9, side: 'stagger', max: 30 },
    { piece: 'bench', rule: 'between', offset: 1.6, every: 1 },
    { piece: 'bin', rule: 'beside', of: 'bench', every: 2 },
    { piece: 'planter', rule: 'between', offset: 0.9, every: 2, skip: 1 },
    { piece: 'canopy', rule: 'between', offset: 3.2, every: 4, skip: 2 },
    { piece: 'banner', rule: 'between', offset: 0.9, every: 3, skip: 1 },
    { piece: 'shop_kiosk', rule: 'frontage', shelter: 'parasol', rail: 'queue_rail' },
    { piece: 'totem', rule: 'entrance', max: 2 },
    { piece: 'bench', rule: 'seat_nodes', per: 400, min: 1, max: 3, anchors: ['bed', 'tree', 'edge'], bin: 'bin', light: 'path_light', green: 'planter' },
    { piece: 'uplight', rule: 'tree_uplights' },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  market: { language: 'industrial', palette: { accent: '#d4572a' }, holo: '#ffb35c', rules: [
    { piece: 'lamp_post', rule: 'along', spacing: 3, offset: 0.8, max: 24 },
    { piece: 'shop_kiosk', rule: 'between', offset: 2.8, every: 1 },
    { piece: 'parasol', rule: 'cluster', count: 4 },
    { piece: 'crate', rule: 'beside', of: 'shop_kiosk', every: 2 },
    { piece: 'bin', rule: 'beside', of: 'parasol', every: 3 },
    { piece: 'blade_sign', rule: 'entrance', max: 2 },
    { piece: 'bench', rule: 'seat_nodes', per: 300, min: 1, max: 3, bin: 'bin', light: 'path_light', green: 'planter' },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  terrace: { language: 'rounded', palette: { accent: '#c8553d' }, holo: '#8fe3d0', rules: [
    { piece: 'path_light', rule: 'edge', spacing: 5, max: 14, inset: 1 },
    { piece: 'lounge', rule: 'seat_nodes', per: 120, min: 2, max: 5, anchors: ['edge', 'bed', 'tree'], benches: 2, edgeIn: 1.6, bin: 'bin', light: 'lamp_post', green: 'planter' },
    { piece: 'lamp_post', rule: 'along', spacing: 3, offset: 0.9, max: 16 },
    { piece: 'parasol', rule: 'cluster', count: 3 },
    { piece: 'totem', rule: 'entrance', max: 1 },
    { piece: 'uplight', rule: 'tree_uplights' },
  ] },
  landing: { language: 'industrial', palette: { accent: '#e8b020' }, holo: '#7cf0a8', rules: [
    { piece: 'pad_light', rule: 'edge', spacing: 3, max: 24, inset: 0.6 },
    { piece: 'lamp_double', rule: 'along', spacing: 2.6, offset: 1, max: 16 },
    { piece: 'terminal', rule: 'entrance', max: 2 },
    { piece: 'pad_barrier', rule: 'entrance_pair', max: 2 },
    { piece: 'crate', rule: 'cluster', count: 5 },
    { piece: 'cart', rule: 'cluster', count: 1 },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  garden: { language: 'rounded', palette: { accent: '#c99a2e' }, holo: '#a8f0c0', rules: [
    { piece: 'path_light', rule: 'along', spacing: 5, offset: 0.6, metres: true, side: 'both', max: 24 },
    { piece: 'lamp_post', rule: 'along', spacing: 3.2, offset: 1, max: 12 },
    { piece: 'bench_planter', rule: 'seat_nodes', per: 150, min: 2, max: 5, benches: 1, anchors: ['tree', 'bed', 'edge'], bin: 'bin' },
    { piece: 'uplight', rule: 'tree_uplights' },
    { piece: 'sculpture', rule: 'focal', count: 1 },
    { piece: 'totem', rule: 'entrance', max: 1 },
  ] },
};
export const SET_NAMES = Object.keys(SETS);
/** Intent -> set (orchard dresses like a garden). */
export const SET_OF_INTENT = { plaza: 'plaza', street: 'street', avenue: 'avenue', market: 'market', terrace: 'terrace', landing: 'landing', garden: 'garden', orchard: 'garden' };
/** The pieces a set uses (archetype ids). */
export const setPieces = (set) => [...new Set(SETS[set].rules.flatMap((r) => [r.piece, r.bin, r.light, r.green, r.shelter, r.rail].filter(Boolean)))];
export const setArchetypes = (set) => [...new Set(setPieces(set).map((k) => PIECES[k].archetype))];
export const pieceOf = (k) => PIECES[k];
export const PIECE_ORDER = Object.keys(PIECES);
export const modelNameOf = (prefix, k) => `${prefix}_${MODEL_NAME[k]}`;

/**
 * Plan the placements of a set on a place. P: the critique's place context (internal units); set: a SETS key; avail:
 * (piece) -> true when its model exists; heights: {piece: m}. -> {groups: {piece: [{at:[x,z] (m), facing:[x,z] (m)}]},
 * lines: n, notes}
 */
export function planSet(P, set, avail, opts = {}) {
  const { upm, S, floor: F } = P;
  const m = (v) => v / upm, U = (v) => v * upm;
  const S0 = SETS[set];
  const notes = [];
  // --- what is there: blocked circles / boxes (internal units)
  const blocks = P.near.filter((x) => !['ground', 'deck', 'backdrop', 'figure'].includes(x.kind)).map((x) => x.box);
  // scattered instances: their whole footprint, crowns included (art_model check counts a crown as an overlap; the scatter does not move
  // for what is placed later, and art_model check removes what still touches)
  for (const sc of P.scat || []) for (const q of sc.s.inst) {
    const lb = S.info(q.model).lb, s = Math.hypot(q.M[0], q.M[4], q.M[8]) || 1;
    const r = Math.max(lb.max[0] - lb.min[0], lb.max[2] - lb.min[2]) * s * 0.5, x = q.M[3], z = q.M[11];
    blocks.push({ min: [x - r, 0, z - r], max: [x + r, 0, z + r] });
  }
  const groundObjs = P.near.filter((x) => x.kind === 'ground' || x.kind === 'deck');
  const placed = []; // {x, z, r}
  const paths = (S.spec.paths || []).filter((p) => p.pts.length >= 2);
  const ents = P.entrances || [];
  // centre and focal point
  let cx = 0, cz = 0, n = 0;
  for (let q = 0; q < F.nx * F.nz; q++) if (!Number.isNaN(F.floor[q])) { cx += F.x0 + ((q % F.nx) + 0.5) * F.c; cz += F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c; n++; }
  if (n) { cx /= n; cz /= n; }
  const lm = (P.landmarks || [])[0] || null;
  const focal = lm ? [lm.x, lm.z] : [cx, cz];
  /** The surface a placement drops on at (x, z): the highest ground surface, or null. */
  const topAt = (x, z) => {
    let best = null;
    for (const g of groundObjs) { const h = heightAt(S.tsOf(g.o), x, z); if (h && (!best || h.y > best.y)) best = h; }
    if (!groundObjs.length && P.root?.ts) best = heightAt(P.root.ts, x, z); // a lawn of root parts (no scene.ground)
    if (!groundObjs.length && !best) { const q = cellOf(x, z); best = q >= 0 && !Number.isNaN(F.floor[q]) ? { y: F.floor[q], up: 1 } : null; }
    return best;
  };
  const cellOf = (x, z) => { const i = Math.floor((x - F.x0) / F.c), j = Math.floor((z - F.z0) / F.c); return i < 0 || j < 0 || i >= F.nx || j >= F.nz ? -1 : j * F.nx + i; };
  // footprints are oriented rectangles {x, z, hw, hd, ux, uz} (internal units; u = the local x axis, the long side); a
  // round piece is a square of its radius. Overlap: the separating axis test with a margin.
  const shapeOf = (piece, x, z, face) => {
    const pc = PIECES[piece];
    if (!pc.fp) return { x, z, hw: U(pc.r), hd: U(pc.r), ux: 1, uz: 0 };
    const fx = face[0] - x, fz = face[1] - z, L = Math.hypot(fx, fz) || 1; // (the front, +z of the model, toward the facing point)
    return { x, z, hw: U(pc.fp[0] / 2), hd: U(pc.fp[1] / 2), ux: fz / L, uz: -fx / L };
  };
  const overlaps = (a, b, gap) => {
    for (const [ax, az] of [[a.ux, a.uz], [-a.uz, a.ux], [b.ux, b.uz], [-b.uz, b.ux]]) {
      const ra = a.hw * Math.abs(a.ux * ax + a.uz * az) + a.hd * Math.abs(-a.uz * ax + a.ux * az);
      const rb = b.hw * Math.abs(b.ux * ax + b.uz * az) + b.hd * Math.abs(-b.uz * ax + b.ux * az);
      if (Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) > ra + rb + gap) return false;
    }
    return true;
  };
  const boxShape = (b) => ({ x: (b.min[0] + b.max[0]) / 2, z: (b.min[2] + b.max[2]) / 2, hw: (b.max[0] - b.min[0]) / 2, hd: (b.max[2] - b.min[2]) / 2, ux: 1, uz: 0 });
  // the root parts of the place (its own and those inside a placed ground model): beds, a fountain, trunks, walls stand in the way
  // (by the plan cells they cover, not their boxes: a ring-shaped bed or an arc of columns leaves its middle free)
  const blockedCells = new Set();
  for (const x of P.rp?.list || []) {
    if (['floor', 'steps', 'trim', 'detail'].includes(x.cat)) continue;
    if (x.cat === 'plant' && x.plant === 'tree') { for (const [tx, tz] of x.centres || [[(x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2]]) blocks.push({ min: [tx - U(0.45), 0, tz - U(0.45)], max: [tx + U(0.45), 0, tz + U(0.45)] }); continue; }
    if (x.box.min[1] - (F.base ?? 0) > U(2.2)) continue; // (a roof overhead: its posts are other parts)
    for (const q of P.rp.cellsOf(x)) blockedCells.add(q);
  }
  const blockShapes = blocks.map(boxShape);
  /** Can a footprint stand there? Flat floor under all of it (no roof, no step), off paths, walks and doorways, clear of what stands there. */
  const freeShape = (s, { pathOk = false } = {}) => {
    const vx = -s.uz, vz = s.ux, pts = [];
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) pts.push([s.x + s.ux * s.hw * a + vx * s.hd * b, s.z + s.uz * s.hw * a + vz * s.hd * b]);
    let y0 = null;
    for (const [px, pz] of pts) {
      const q = cellOf(px, pz);
      if (q < 0 || Number.isNaN(F.floor[q])) return false;
      if (!pathOk && F.path[q]) return false;
      if (F.open[q] || blockedCells.has(q)) return false;
      const h = topAt(px, pz);
      if (!h || h.up < 0.97) return false;
      if (!(F.levels[q] || []).some((l) => Math.abs(l - h.y) < 0.08 * upm)) return false; // under a roof or a canopy
      if (y0 === null) y0 = h.y; else if (Math.abs(h.y - y0) > 0.05 * upm) return false;
      for (const p of paths) if (nearestOnPolyline(px, pz, p.pts).d < p.width / 2 + U(0.25)) return false;
      for (const ln of walks) if (nearestOnPolyline(px, pz, ln.pts).d < ln.half) return false; // (the main walks stay clear)
    }
    const R0 = Math.max(s.hw, s.hd);
    for (const e of ents) if (Math.hypot(e.x - s.x, e.z - s.z) < U(2.2) + R0) return false;
    for (const b of blockShapes) if (overlaps(s, b, U(0.25))) return false;
    for (const p of placed) if (overlaps(s, p, U(0.3))) return false;
    return true;
  };
  const free = (x, z, rm, o) => freeShape({ x, z, hw: U(rm), hd: U(rm), ux: 1, uz: 0 }, o);
  const walks = []; // (the spines from the entrances: kept clear of seating; filled below)
  // --- circulation lines (internal units): scene paths, else spines from the entrances to the focal point and a ring
  const lines = [];
  for (const p of paths) lines.push({ pts: p.pts, half: p.width / 2, path: true });
  // the floor edge ring: boundary cells by angle round the centre (for edge rules and a ring walk)
  const ring = [];
  for (let q = 0; q < F.nx * F.nz; q++) {
    if (Number.isNaN(F.floor[q])) continue;
    const i = q % F.nx, j = Math.floor(q / F.nx);
    const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => { const ii = i + di, jj = j + dj; return ii < 0 || jj < 0 || ii >= F.nx || jj >= F.nz || Number.isNaN(F.floor[jj * F.nx + ii]) || Math.abs(F.floor[jj * F.nx + ii] - F.floor[q]) > 0.3 * upm; });
    if (edge) { const x = F.x0 + (i + 0.5) * F.c, z = F.z0 + (j + 0.5) * F.c; ring.push({ x, z, a: Math.atan2(z - cz, x - cx), d: Math.hypot(x - cx, z - cz) }); }
  }
  ring.sort((a, b) => a.a - b.a);
  // the outer edge only: per angle bin the farthest edge cell (inner holes and steps stay out)
  const bins = new Map();
  for (const p of ring) { const k = Math.round(p.a * 36 / Math.PI); const b = bins.get(k); if (!b || p.d > b.d) bins.set(k, p); }
  const outer = [...bins.values()].sort((a, b) => a.a - b.a);
  // no scene paths: the walks people take anyway: a ring inside the floor edge and spines from each entrance toward the focal point
  if (!lines.length) {
    if (outer.length > 5) { const k = Math.max(0.55, 1 - U(opts.ringInset ?? 3.2) / (outer.reduce((t, p) => t + p.d, 0) / outer.length)); const pts = outer.map((p) => [cx + (p.x - cx) * k, cz + (p.z - cz) * k]); lines.push({ pts: [...pts, pts[0]], half: 0, path: false, ring: true }); }
    // (two ways in on opposite sides, an avenue or a bridge deck: one walk from one to the other)
    const ways = ents.filter((e) => !e.zone);
    // (a long floor, an avenue: one walk down its long axis from end to end, whatever the ways in)
    let axis = null;
    if (opts.through ?? S0.through) {
      let sxx = 0, szz = 0, sxz = 0, k = 0;
      for (let q = 0; q < F.nx * F.nz; q++) if (!Number.isNaN(F.floor[q])) { const x = F.x0 + ((q % F.nx) + 0.5) * F.c - cx, z = F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c - cz; sxx += x * x; szz += z * z; sxz += x * z; k++; }
      const tr = (sxx + szz) / 2, det = Math.sqrt(Math.max(0, ((sxx - szz) / 2) ** 2 + sxz * sxz)), l1 = tr + det, l2 = tr - det;
      if (k && l1 > 3.2 * Math.max(l2, 1e-9)) {
        const a = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(a), uz = Math.sin(a);
        let lo = Infinity, hi = -Infinity;
        for (let q = 0; q < F.nx * F.nz; q++) if (!Number.isNaN(F.floor[q])) { const x = F.x0 + ((q % F.nx) + 0.5) * F.c - cx, z = F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c - cz; if (Math.abs(-uz * x + ux * z) < F.c) { const t = ux * x + uz * z; lo = Math.min(lo, t); hi = Math.max(hi, t); } }
        if (hi > lo) axis = { pts: [[cx + ux * (lo + U(1.5)), cz + uz * (lo + U(1.5))], [cx + ux * (hi - U(1.5)), cz + uz * (hi - U(1.5))]], half: U(1.2), path: false, spine: true };
      }
    }
    if (axis) { lines.push(axis); walks.push(axis); }
    else for (const e of ways) { const dx = focal[0] - e.x, dz = focal[1] - e.z, L = Math.hypot(dx, dz) || 1, end = Math.max(0, L - U(5)); const sp = { pts: [[e.x, e.z], [e.x + (dx / L) * end, e.z + (dz / L) * end]], half: U(1.2), path: false, spine: true }; lines.push(sp); walks.push(sp); }
  }
  const perim = outer.reduce((s, p, i) => s + Math.hypot(p.x - outer[(i + 1) % outer.length].x, p.z - outer[(i + 1) % outer.length].z), 0);
  /** Points every `step` (internal) along a polyline, with the direction. */
  const along = (pts, step, start = step / 2) => {
    const out = [];
    let run = 0, next = start;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], L = Math.hypot(bx - ax, bz - az) || 1e-9;
      while (next <= run + L) { const t = (next - run) / L; out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / L, dz: (bz - az) / L }); next += step; }
      run += L;
    }
    return out;
  };
  const groups = {};
  let total = 0;
  // (capped by counts only, never by the clock: the same call gives the same place)
  const cap = opts.maxPieces ?? 160;
  const capped = new Set();
  const full = (piece) => {
    if (total >= cap) { capped.add(`${cap} pieces in all`); return true; }
    if ((groups[piece]?.length || 0) >= (opts.perPiece ?? 40)) { capped.add(`${opts.perPiece ?? 40} ${piece}`); return true; }
    return false;
  };
  const put = (piece, x, z, face) => {
    const top = topAt(x, z);
    (groups[piece] ||= []).push({ at: [r2(m(x)), r2(m(z))], facing: [r2(m(face[0])), r2(m(face[1]))], y: top ? r2(m(top.y)) : 0 });
    placed.push(shapeOf(piece, x, z, face)); total++;
  };
  /** Try a spot and small nudges along / across; -> placed or not. */
  const tryAt = (piece, x, z, face, nudge = [[0, 0]], o = {}) => {
    if (full(piece)) return false;
    for (const [a, b] of nudge) {
      const px = x + U(a), pz = z + U(b), f = typeof face === 'function' ? face(px, pz) : face;
      if (freeShape(shapeOf(piece, px, pz, f), o)) { put(piece, px, pz, f); return true; }
    }
    return false;
  };
  const NUDGE = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]];
  const lampSpots = []; // {x, z, dx, dz, side, line}
  // what the place already has to compose around: its floor area, beds, trees (own parts, placed, scattered)
  let nfl = 0;
  for (let q = 0; q < F.floor.length; q++) if (!Number.isNaN(F.floor[q])) nfl++;
  const floorM2 = (nfl * F.c * F.c) / (upm * upm);
  const ctr = (b) => [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2];
  const bedCells = new Set();
  for (const x of P.rp?.list || []) if (x.cat === 'bed') for (const q of P.rp.cellsOf(x)) bedCells.add(q);
  const bedEdge = [];
  for (const q of bedCells) {
    const i = q % F.nx, j = Math.floor(q / F.nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj, k = jj * F.nx + ii; if (ii >= 0 && jj >= 0 && ii < F.nx && jj < F.nz && !bedCells.has(k) && !Number.isNaN(F.floor[k])) bedEdge.push(k); }
  }
  bedEdge.sort((a, b) => a - b);
  const trees = [];
  for (const x of P.rp?.list || []) if (x.cat === 'plant' && x.plant === 'tree') for (const [tx, tz] of x.centres || [ctr(x.box)]) trees.push({ x: tx, z: tz });
  for (const x of P.near) if (x.kind === 'vegetation' && x.h >= 2.5) { const [tx, tz] = ctr(x.box); trees.push({ x: tx, z: tz }); }
  for (const sc of P.scat || []) for (const q of sc.s.inst) { const lb = S.info(q.model).lb, s = Math.hypot(q.M[0], q.M[4], q.M[8]) || 1; if (sc.kind === 'vegetation' && m((lb.max[1] - lb.min[1]) * s) >= 2.5) trees.push({ x: q.M[3], z: q.M[11] }); }
  /** Where seating groups can go, best first: backs to a bed, a ring round the landmark, by a tree, at the floor edge facing the view. */
  const seatAnchors = (R, fp) => {
    const out = [], dep = U(fp[1] / 2 + 0.4);
    // (beds of any shape, a ring or an arc included: the floor cells along a bed, the outward normal from the bed cells
    // next to them; the spots that face the landmark first, 6 m apart)
    const bedSpots = [];
    for (const q of bedEdge) {
      const i = q % F.nx, j = Math.floor(q / F.nx), x = F.x0 + (i + 0.5) * F.c, z = F.z0 + (j + 0.5) * F.c;
      let nx = 0, nz = 0;
      for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < F.nx && jj < F.nz && bedCells.has(jj * F.nx + ii)) { nx -= di; nz -= dj; } }
      const L = Math.hypot(nx, nz);
      if (!L) continue;
      nx /= L; nz /= L;
      const toF = Math.hypot(focal[0] - x, focal[1] - z) || 1, score = (nx * (focal[0] - x) + nz * (focal[1] - z)) / toF;
      bedSpots.push({ kind: 'bed', x: x + nx * (dep - F.c / 2), z: z + nz * (dep - F.c / 2), ux: -nz, uz: nx, fx: nx, fz: nz, room: U(2 * fp[0] + 1), score });
    }
    bedSpots.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
    const kept = [];
    for (const s of bedSpots) if (kept.every((k) => Math.hypot(k.x - s.x, k.z - s.z) >= U(6))) kept.push(s);
    out.push(...kept);
    if (lm && R.ring) out.push({ kind: 'ring', x: focal[0], z: focal[1], rad: U(Math.sqrt(lm.footprint || 9) / 2 * 1.15 + 2.6), count: R.ring, a0: 0.4 });
    for (const t of trees) {
      const dx = focal[0] - t.x, dz = focal[1] - t.z, L = Math.hypot(dx, dz) || 1;
      out.push({ kind: 'tree', x: t.x + (dx / L) * U(1.8), z: t.z + (dz / L) * U(1.8), ux: -dz / L, uz: dx / L, fx: dx / L, fz: dz / L, room: U(2 * fp[0] + 0.5) });
    }
    if (outer.length > 5) {
      const n = Math.max(4, Math.round(m(perim) / 9));
      for (let i = 0; i < n; i++) {
        const p = outer[Math.floor((i / n) * outer.length)], dx = cx - p.x, dz = cz - p.z, L = Math.hypot(dx, dz) || 1;
        out.push({ kind: 'edge', x: p.x + (dx / L) * U((R.edgeIn ?? 1.4) + fp[1] / 2), z: p.z + (dz / L) * U((R.edgeIn ?? 1.4) + fp[1] / 2), ux: -dz / L, uz: dx / L, fx: -dx / L, fz: -dz / L, room: U(2 * fp[0] + 0.5) });
      }
    }
    // (last: open floor on a 3 m grid, nearest the middle first, facing the landmark: a terrace with no bed, tree or
    // usable edge still gets its seating)
    const step3 = Math.max(1, Math.round(U(3) / F.c)), open = [];
    for (let j = 0; j < F.nz; j += step3) for (let i = 0; i < F.nx; i += step3) {
      const q = j * F.nx + i;
      if (Number.isNaN(F.floor[q])) continue;
      const x = F.x0 + (i + 0.5) * F.c, z = F.z0 + (j + 0.5) * F.c, dx = focal[0] - x, dz = focal[1] - z, L = Math.hypot(dx, dz) || 1;
      open.push({ kind: 'open', x, z, ux: -dz / L, uz: dx / L, fx: dx / L, fz: dz / L, room: U(2 * fp[0] + 0.5), d: Math.hypot(x - cx, z - cz) });
    }
    open.sort((a, b) => a.d - b.d || a.x - b.x || a.z - b.z);
    out.push(...open);
    const order = [...(R.anchors || ['bed', 'ring', 'tree', 'edge']), 'open'];
    return out.filter((a) => order.includes(a.kind)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  };
  for (const R of S0.rules) {
    if (!avail(R.piece)) { notes.push(`${R.piece}: no model`); continue; }
    const pc = PIECES[R.piece], h = opts.heights?.[R.piece] ?? pc.h ?? 1;
    if (R.rule === 'along') {
      let step = U(R.metres ? R.spacing : Math.max(6, R.spacing * h));
      const onLine = (ln) => R.on !== 'walks' || ln.path || ln.spine; // (on:'walks': the paths and entrance spines only, not the ring)
      const L = lines.filter(onLine);
      // (a huge place: at most R.max of them, spaced wider)
      const run = L.reduce((t, ln) => t + ln.pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - ln.pts[i - 1][0], p[1] - ln.pts[i - 1][1]) : 0), 0) * (R.side === 'both' || ln.path ? 2 : 1), 0);
      const mx = Math.min(R.max ?? Infinity, R.per ? Math.max(4, Math.round(floorM2 / R.per)) : Infinity); // (per: one per that many m2)
      if (mx < Infinity && run / step > mx) { step = run / mx; if (mx === R.max) capped.add(`${R.max} ${R.piece} (spaced ${r2(m(step))} m)`); }
      for (const [li, ln] of lines.entries()) {
        if (!onLine(ln)) continue;
        const sides = R.side === 'both' || R.side === 'stagger' || ln.path ? [1, -1] : [1];
        for (const s of sides) for (const [k, p] of along(ln.pts, step).entries()) {
          if (R.side !== 'both' && sides.length === 2 && (k % 2 === (s > 0 ? 1 : 0))) continue; // staggered across a walk unless both (side:"stagger": a spine too)
          let nx = -p.dz * s, nz = p.dx * s;
          if (!ln.path && sides.length === 1 && nx * (focal[0] - p.x) + nz * (focal[1] - p.z) < 0) { nx = -nx; nz = -nz; } // a walk without a path: the inner side is toward the focal point
          const off = ln.ring ? 0 : ln.half + U(Math.max(R.offset ?? 0.8, pc.r + 0.35)); // clear of the path edge whatever its footprint
          const x = p.x + nx * off, z = p.z + nz * off;
          if (tryAt(R.piece, x, z, ln.ring ? focal : [p.x, p.z], [[0, 0], [p.dx * 0.8, p.dz * 0.8], [-p.dx * 0.8, -p.dz * 0.8]])) lampSpots.push({ x, z, dx: p.dx, dz: p.dz, nx, nz, line: li });
        }
      }
    } else if (R.rule === 'between') {
      // midway between consecutive lamps of a line, further out, facing the line (or the landmark when it is close)
      let k = 0;
      for (let i = 0; i + 1 < lampSpots.length; i++) {
        const a = lampSpots[i], b = lampSpots[i + 1];
        if (a.line !== b.line || Math.sign(a.nx * b.nx + a.nz * b.nz) < 0) continue;
        if ((k++ - (R.skip ?? 0)) % (R.every ?? 1) !== 0) continue;
        const off = U(R.offset ?? 1);
        const x = (a.x + b.x) / 2 + a.nx * off, z = (a.z + b.z) / 2 + a.nz * off;
        const face = lines[a.line]?.path ? [(a.x + b.x) / 2 - a.nx * U(3), (a.z + b.z) / 2 - a.nz * U(3)] : focal;
        if (!tryAt(R.piece, x, z, face, NUDGE) && !lines[a.line]?.path) tryAt(R.piece, (a.x + b.x) / 2 - a.nx * off, (a.z + b.z) / 2 - a.nz * off, focal, NUDGE); // (a walk without a path: the other side)
      }
    } else if (R.rule === 'beside') {
      const of = groups[R.of] || [];
      of.forEach((g, i) => {
        if (i % (R.every ?? 1)) return;
        const gx = U(g.at[0]), gz = U(g.at[1]), fx = U(g.facing[0]) - gx, fz = U(g.facing[1]) - gz, L = Math.hypot(fx, fz) || 1;
        const sx = -fz / L, sz = fx / L, d = U(PIECES[R.of].r + pc.r + 0.4);
        for (const s of [1, -1]) if (tryAt(R.piece, gx + sx * d * s, gz + sz * d * s, [U(g.facing[0]), U(g.facing[1])])) break;
      });
    } else if (R.rule === 'entrance' || R.rule === 'entrance_pair') {
      let c = 0;
      for (const e of ents) {
        if (c >= (R.max ?? 9)) break;
        const dir = e.dir || [cx - e.x, cz - e.z], L = Math.hypot(dir[0], dir[1]) || 1, dx = dir[0] / L, dz = dir[1] / L, sx = -dz, sz = dx;
        const w = U((R.aside ?? 2.6));
        const base = [e.x + dx * U(2.6), e.z + dz * U(2.6)];
        const ok = R.rule === 'entrance'
          ? tryAt(R.piece, base[0] + sx * w, base[1] + sz * w, [base[0] - dx * U(6), base[1] - dz * U(6)], NUDGE) || tryAt(R.piece, base[0] - sx * w, base[1] - sz * w, [base[0] - dx * U(6), base[1] - dz * U(6)], NUDGE)
          : [1, -1].map((s) => tryAt(R.piece, e.x + dx * U(1.2) + sx * U(1.8) * s, e.z + dz * U(1.2) + sz * U(1.8) * s, [e.x - dx * U(4), e.z - dz * U(4)], NUDGE)).some(Boolean);
        if (ok) c++;
      }
    } else if (R.rule === 'focal_ring') {
      // a ring round the focal point (a fountain, a sculpture): the smallest radius where most of the ring is free; facing it
      const cnt = R.count ?? 6;
      for (let rad = (R.from ?? 4); rad <= (R.to ?? 14); rad += 0.75) {
        const spots = Array.from({ length: cnt }, (_, i) => { const a = ((i + 0.5) / cnt) * Math.PI * 2 + (R.phase ?? 0); return [focal[0] + Math.cos(a) * U(rad), focal[1] + Math.sin(a) * U(rad)]; });
        const ok = spots.filter(([x, z]) => free(x, z, pc.r));
        if (ok.length < Math.ceil(0.6 * cnt)) continue;
        for (const [x, z] of ok) tryAt(R.piece, x, z, focal);
        break;
      }
    } else if (R.rule === 'seat_nodes') {
      // rooms of seating: a row of benches backed by a bed, a tree or the floor edge (or a deliberate ring round the
      // landmark), facing the landmark or the view, with a bin at one end, a light at the other and greenery behind
      const want = Math.max(R.min ?? 2, Math.min(R.max ?? 6, Math.round(floorM2 / (R.per ?? 220))));
      const fp = pc.fp || [2 * pc.r, 2 * pc.r], step = U(fp[0] + 0.45);
      const nodes = [];
      let made = 0;
      for (const A of seatAnchors(R, fp)) {
        if (made >= want || full(R.piece)) break;
        if (A.kind === 'open' && made >= Math.min(2, want)) break; // (open floor only when the anchored groups are too few)
        if (nodes.some((q) => Math.hypot(q.x - A.x, q.z - A.z) < U(R.gap ?? 7))) continue;
        if (A.kind === 'ring') {
          // (the ring: count benches round the landmark, a light between every other pair)
          let k = 0;
          for (let i = 0; i < A.count; i++) { const a = A.a0 + (i / A.count) * Math.PI * 2, x = A.x + Math.cos(a) * A.rad, z = A.z + Math.sin(a) * A.rad; if (tryAt(R.piece, x, z, [A.x, A.z], [[0, 0]])) k++; }
          if (R.light && avail(R.light)) for (let i = 0; i < A.count; i += 2) { const a = A.a0 + ((i + 0.5) / A.count) * Math.PI * 2; tryAt(R.light, A.x + Math.cos(a) * A.rad, A.z + Math.sin(a) * A.rad, [A.x, A.z], [[0, 0]]); }
          if (k) { made++; nodes.push(A); }
          continue;
        }
        const n = Math.max(1, Math.min(R.benches ?? 2, A.room ? Math.floor(A.room / step) : 2)), got = [];
        for (let i = 0; i < n; i++) {
          const o = (i - (n - 1) / 2) * step, x = A.x + A.ux * o, z = A.z + A.uz * o;
          if (tryAt(R.piece, x, z, [x + A.fx * U(3), z + A.fz * U(3)], [[0, 0], [A.fx * 0.25, A.fz * 0.25]])) got.push([x, z]);
        }
        if (!got.length) continue;
        made++; nodes.push(A);
        const half = ((n - 1) / 2) * step + U(fp[0] / 2 + 0.35), face = [A.x + A.fx * U(3), A.z + A.fz * U(3)];
        const end = (s, d) => [A.x + A.ux * (half + U(d)) * s, A.z + A.uz * (half + U(d)) * s];
        if (R.bin && avail(R.bin)) { const [x, z] = end(1, PIECES[R.bin].r); tryAt(R.bin, x, z, face, [[0, 0], [A.ux * 0.4, A.uz * 0.4]]); }
        if (R.light && avail(R.light)) { const [x, z] = end(-1, PIECES[R.light].r); tryAt(R.light, x, z, face, [[0, 0], [-A.ux * 0.4, -A.uz * 0.4], [-A.fx * 0.6, -A.fz * 0.6]]); }
        if (R.green && avail(R.green) && A.kind !== 'bed' && A.kind !== 'tree') {
          // (greenery behind the row: the benches have their backs to planting)
          const d = U(fp[1] / 2 + PIECES[R.green].r + 0.35);
          for (const s of got.length > 1 ? [-0.5, 0.5] : [0]) tryAt(R.green, A.x - A.fx * d + A.ux * step * s, A.z - A.fz * d + A.uz * step * s, face, [[0, 0], [-A.fx * 0.3, -A.fz * 0.3]]);
        }
      }
      if (made < want) notes.push(`${R.piece}: ${made} of ${want} seating groups fitted`);
    } else if (R.rule === 'tree_uplights') {
      // an uplight at the foot of every tree, on the side people look from
      // (a tree in a bed: the first free spot outward, at the bed's edge, aimed at the crown)
      for (const t of trees) {
        if (full(R.piece)) break;
        const dx = focal[0] - t.x, dz = focal[1] - t.z, L = Math.hypot(dx, dz) || 1;
        for (const d of [0.9, 1.4, 1.9, 2.4, 3]) if (tryAt(R.piece, t.x + (dx / L) * U(d), t.z + (dz / L) * U(d), [t.x, t.z], [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]])) break;
      }
    } else if (R.rule === 'feature_lights') {
      // low lights round the landmark (a fountain, a sculpture) at its four diagonals
      if (!lm) continue;
      const rad = Math.max(lm.w ?? 0, lm.d ?? 0, Math.sqrt(lm.footprint || 4)) / 2 + (R.out ?? 1.1);
      for (let i = 0; i < (R.count ?? 4); i++) {
        const a = Math.PI / 4 + (i / (R.count ?? 4)) * Math.PI * 2;
        for (let d = 0; d <= 3; d += 0.5) if (tryAt(R.piece, focal[0] + Math.cos(a) * U(rad + d), focal[1] + Math.sin(a) * U(rad + d), focal, [[0, 0]])) break;
      }
    } else if (R.rule === 'frontage') {
      // a frontage by the main entrance (or a building's door): the kiosk, a shelter beside it and a queue rail in front
      const e = ents[0];
      if (!e) continue;
      const dir = e.dir || [cx - e.x, cz - e.z], L = Math.hypot(dir[0], dir[1]) || 1, dx = dir[0] / L, dz = dir[1] / L, sx = -dz, sz = dx;
      let done = false;
      for (const aside of [R.aside ?? 5, 7, 3.6, 9]) for (const s of [1, -1]) for (const ahead of [4, 6, 8, 11]) {
        if (done) break;
        const kx = e.x + dx * U(ahead) + sx * U(aside) * s, kz = e.z + dz * U(ahead) + sz * U(aside) * s, face = [kx - sx * U(4) * s, kz - sz * U(4) * s];
        if (!tryAt(R.piece, kx, kz, face, [[0, 0]])) continue;
        done = true;
        const fx = -sx * s, fz = -sz * s;
        if (R.shelter && avail(R.shelter)) tryAt(R.shelter, kx + dx * U(3.2), kz + dz * U(3.2), face, [[0, 0], [dx * 0.6, dz * 0.6], [fx * 0.8, fz * 0.8]]);
        if (R.rail && avail(R.rail)) tryAt(R.rail, kx + fx * U(2.2) - dx * U(1.4), kz + fz * U(2.2) - dz * U(1.4), [kx + fx * U(2.2) - dx * U(1.4) + dx * U(3), kz + fz * U(2.2) - dz * U(1.4) + dz * U(3)], [[0, 0], [fx * 0.4, fz * 0.4]]);
      }
      if (!done) notes.push(`${R.piece}: no room for a frontage by the main entrance`);
    } else if (R.rule === 'focal') {
      // near the focal point, offset toward the main entrance (a secondary landmark people meet at)
      const e = ents[0], toward = e ? [e.x - focal[0], e.z - focal[1]] : [1, 0], L = Math.hypot(...toward) || 1;
      let c = 0;
      for (const d of [4, 6, 8, 11, 14]) for (const a of [0, 0.7, -0.7, 1.4, -1.4, 2.4]) {
        if (c >= (R.count ?? 1)) break;
        const ca = Math.cos(a), sa = Math.sin(a), vx = (toward[0] * ca - toward[1] * sa) / L, vz = (toward[0] * sa + toward[1] * ca) / L;
        if (tryAt(R.piece, focal[0] + vx * U(d), focal[1] + vz * U(d), [focal[0] + vx * U(d + 6), focal[1] + vz * U(d + 6)])) c++;
      }
    } else if (R.rule === 'edge') {
      if (!outer.length) continue;
      const step = U(R.spacing), inset = U(R.inset ?? 1.4);
      let c = 0, run = 0, next = step / 2;
      for (let i = 0; i < outer.length && c < (R.max ?? 99); i++) {
        const a = outer[i], b = outer[(i + 1) % outer.length], L = Math.hypot(b.x - a.x, b.z - a.z);
        while (next <= run + L && c < (R.max ?? 99)) {
          const t = (next - run) / (L || 1), x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, d = Math.hypot(x - cx, z - cz) || 1;
          const px = x - ((x - cx) / d) * (inset + U(pc.r)), pz = z - ((z - cz) / d) * (inset + U(pc.r));
          const face = R.face === 'out' ? [x + ((x - cx) / d) * U(10), z + ((z - cz) / d) * U(10)] : [cx, cz];
          if (tryAt(R.piece, px, pz, face, [[0, 0], [((cx - x) / d) * 0.6, ((cz - z) / d) * 0.6], [((cx - x) / d) * 1.2, ((cz - z) / d) * 1.2]])) c++;
          next += step;
        }
        run += L;
        if (run > perim) break;
      }
    } else if (R.rule === 'cluster') {
      // the most open spot: farthest from everything placed and standing (a coarse search), then a small group round it
      let best = null;
      for (let q = 0; q < F.nx * F.nz; q += 3) {
        if (Number.isNaN(F.floor[q])) continue;
        const x = F.x0 + ((q % F.nx) + 0.5) * F.c, z = F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c;
        if (!free(x, z, pc.r + 1.5)) continue;
        let d = Infinity;
        for (const p of placed) d = Math.min(d, Math.hypot(p.x - x, p.z - z));
        for (const b of blocks) d = Math.min(d, Math.hypot(Math.max(b.min[0] - x, 0, x - b.max[0]), Math.max(b.min[2] - z, 0, z - b.max[2])));
        for (const p of paths) d = Math.min(d, nearestOnPolyline(x, z, p.pts).d);
        d = Math.min(d, U(14)) - 0.15 * Math.hypot(x - cx, z - cz); // (near the middle beats a far corner)
        if (!best || d > best.d) best = { x, z, d };
      }
      if (!best) continue;
      const cnt = R.count ?? 3, rr = U(pc.r * 2.3);
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * Math.PI * 2 + 0.5;
        const x = cnt === 1 ? best.x : best.x + Math.cos(a) * rr, z = cnt === 1 ? best.z : best.z + Math.sin(a) * rr;
        tryAt(R.piece, x, z, [best.x + Math.cos(a) * rr * 3, best.z + Math.sin(a) * rr * 3], NUDGE);
      }
    }
  }
  if (opts.debug) opts.debug({ lines: lines.map((l) => ({ n: l.pts.length, a: l.pts[0].map(m), b: l.pts[l.pts.length - 1].map(m), spine: !!l.spine, ring: !!l.ring })), ents: ents.map((e) => [m(e.x), m(e.z), e.name]), lampSpots: lampSpots.length });
  return { groups, lines: lines.length, ring: outer.length, notes, capped: [...capped], floor_m2: Math.round(floorM2), focal: [r2(m(focal[0])), r2(m(focal[1]))] };
}
