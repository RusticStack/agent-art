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
  bench: { archetype: 'bench', choices: { type: 'straight', length: 1.9 }, r: 1.1 },
  bench_planter: { archetype: 'bench', choices: { type: 'planter_end' }, r: 1.6 },
  lounge: { archetype: 'bench', choices: { type: 'lounge' }, r: 1.1 },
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
const MODEL_NAME = { lamp: 'lamp', lamp_post: 'lamp_post', lamp_double: 'lamp_twin', bollard_light: 'bollard_light', path_light: 'path_glow', bench: 'bench', bench_planter: 'bench_planter', lounge: 'lounge_seat', bin: 'litter_bin', recycling: 'recycling', totem: 'totem', blade_sign: 'sign_blade', info_kiosk: 'info_kiosk', vending: 'vending_kiosk', shop_kiosk: 'shop_kiosk', terminal: 'terminal', holo_column: 'holo_column', holo_panel: 'holo_panel', sculpture: 'sculpture', banner: 'banner_mast', planter: 'planter', bollard: 'bollard', parasol: 'parasol', crate: 'cargo_crate', cart: 'service_cart', pad_light: 'pad_light', pad_barrier: 'pad_barrier' };

/**
 * The sets: what goes where, in order (earlier rules claim space first). rule: along (lamps or lights on the circulation,
 * spacing in x of the piece height or metres), between (between the lamps, on the outer side, facing), beside (next to
 * another rule's pieces), entrance (one per entrance, to its side), entrance_pair (both sides), focal (near the landmark /
 * centre), cluster (a group in the largest bare stretch), edge (along the floor edge, facing out to the view).
 */
export const SETS = {
  plaza: { language: 'sleek', rules: [
    { piece: 'lamp', rule: 'along', spacing: 2.6, offset: 0.9 },
    { piece: 'totem', rule: 'entrance', max: 3 },
    { piece: 'bollard_light', rule: 'entrance_pair', max: 3 },
    { piece: 'bench', rule: 'focal_ring', count: 6, from: 4.5 },
    { piece: 'path_light', rule: 'focal_ring', count: 12, from: 3.5, phase: 0.26 },
    { piece: 'bench', rule: 'between', offset: 1.6, every: 1 },
    { piece: 'bin', rule: 'beside', of: 'bench', every: 2 },
    { piece: 'info_kiosk', rule: 'entrance', max: 1, aside: 4.5 },
    { piece: 'holo_column', rule: 'focal', count: 1 },
    { piece: 'planter', rule: 'edge', spacing: 9, max: 6 },
    { piece: 'parasol', rule: 'cluster', count: 3 },
  ] },
  street: { language: 'angular', rules: [
    { piece: 'lamp', rule: 'along', spacing: 2.8, offset: 0.7, side: 'both' },
    { piece: 'bench', rule: 'between', offset: 1.4, every: 2 },
    { piece: 'bin', rule: 'beside', of: 'bench', every: 1 },
    { piece: 'blade_sign', rule: 'entrance', max: 2 },
    { piece: 'bollard', rule: 'entrance_pair', max: 2 },
    { piece: 'vending', rule: 'between', offset: 1.6, every: 4, skip: 1 },
  ] },
  avenue: { language: 'sleek', rules: [
    { piece: 'lamp_double', rule: 'along', spacing: 2.6, offset: 0.9, side: 'both' },
    { piece: 'bench', rule: 'between', offset: 1.6, every: 1 },
    { piece: 'bin', rule: 'beside', of: 'bench', every: 2 },
    { piece: 'banner', rule: 'between', offset: 0.9, every: 3, skip: 1 },
    { piece: 'totem', rule: 'entrance', max: 2 },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  market: { language: 'industrial', rules: [
    { piece: 'lamp_post', rule: 'along', spacing: 3, offset: 0.8 },
    { piece: 'shop_kiosk', rule: 'between', offset: 2.8, every: 1 },
    { piece: 'parasol', rule: 'cluster', count: 4 },
    { piece: 'crate', rule: 'beside', of: 'shop_kiosk', every: 2 },
    { piece: 'bin', rule: 'beside', of: 'parasol', every: 3 },
    { piece: 'blade_sign', rule: 'entrance', max: 2 },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  terrace: { language: 'rounded', rules: [
    { piece: 'path_light', rule: 'edge', spacing: 5, max: 14, inset: 1 },
    { piece: 'lounge', rule: 'edge', spacing: 7, max: 6, inset: 2.6, face: 'out' },
    { piece: 'planter', rule: 'edge', spacing: 9, max: 5, inset: 1.2 },
    { piece: 'lamp_post', rule: 'along', spacing: 3, offset: 0.9 },
    { piece: 'parasol', rule: 'cluster', count: 3 },
    { piece: 'totem', rule: 'entrance', max: 1 },
  ] },
  landing: { language: 'industrial', rules: [
    { piece: 'pad_light', rule: 'edge', spacing: 3, max: 24, inset: 0.6 },
    { piece: 'lamp_double', rule: 'along', spacing: 2.6, offset: 1 },
    { piece: 'terminal', rule: 'entrance', max: 2 },
    { piece: 'pad_barrier', rule: 'entrance_pair', max: 2 },
    { piece: 'crate', rule: 'cluster', count: 5 },
    { piece: 'cart', rule: 'cluster', count: 1 },
    { piece: 'holo_panel', rule: 'focal', count: 1 },
  ] },
  garden: { language: 'rounded', rules: [
    { piece: 'path_light', rule: 'along', spacing: 5, offset: 0.6, metres: true, side: 'both' },
    { piece: 'lamp_post', rule: 'along', spacing: 3.2, offset: 1 },
    { piece: 'bench_planter', rule: 'between', offset: 1.8, every: 1 },
    { piece: 'bin', rule: 'beside', of: 'bench_planter', every: 3 },
    { piece: 'sculpture', rule: 'focal', count: 1 },
    { piece: 'totem', rule: 'entrance', max: 1 },
  ] },
};
export const SET_NAMES = Object.keys(SETS);
/** Intent -> set (orchard dresses like a garden). */
export const SET_OF_INTENT = { plaza: 'plaza', street: 'street', avenue: 'avenue', market: 'market', terrace: 'terrace', landing: 'landing', garden: 'garden', orchard: 'garden' };
/** The pieces a set uses (archetype ids). */
export const setArchetypes = (set) => [...new Set(SETS[set].rules.map((r) => PIECES[r.piece].archetype))];
export const pieceOf = (k) => PIECES[k];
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
  /** Can a piece of radius r (m) stand at (x, z)? Flat floor under all of it (no roof, no step), off paths and doorways, clear of what stands there. */
  const free = (x, z, rm, { pathOk = false } = {}) => {
    const r = U(rm);
    const pts = [[x, z], [x + r, z], [x - r, z], [x, z + r], [x, z - r], [x + 0.7 * r, z + 0.7 * r], [x - 0.7 * r, z - 0.7 * r], [x + 0.7 * r, z - 0.7 * r], [x - 0.7 * r, z + 0.7 * r]];
    let y0 = null;
    for (const [px, pz] of pts) {
      const q = cellOf(px, pz);
      if (q < 0 || Number.isNaN(F.floor[q])) return false;
      if (!pathOk && F.path[q]) return false;
      if (F.open[q]) return false;
      const h = topAt(px, pz);
      if (!h || h.up < 0.97) return false;
      if (!(F.levels[q] || []).some((l) => Math.abs(l - h.y) < 0.08 * upm)) return false; // under a roof or a canopy
      if (y0 === null) y0 = h.y; else if (Math.abs(h.y - y0) > 0.05 * upm) return false;
    }
    for (const p of paths) if (nearestOnPolyline(x, z, p.pts).d < p.width / 2 + r + U(0.25)) return false;
    for (const e of ents) if (Math.hypot(e.x - x, e.z - z) < U(2.2) + r) return false;
    for (const b of blocks) if (x + r > b.min[0] - U(0.3) && x - r < b.max[0] + U(0.3) && z + r > b.min[2] - U(0.3) && z - r < b.max[2] + U(0.3)) return false;
    for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < p.r + r + U(0.35)) return false;
    return true;
  };
  const take = (x, z, rm) => placed.push({ x, z, r: U(rm) });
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
    for (const e of ents) if (!e.zone) { const dx = focal[0] - e.x, dz = focal[1] - e.z, L = Math.hypot(dx, dz) || 1, end = Math.max(0, L - U(5)); lines.push({ pts: [[e.x, e.z], [e.x + (dx / L) * end, e.z + (dz / L) * end]], half: U(1.2), path: false }); }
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
  const put = (piece, x, z, face) => { (groups[piece] ||= []).push({ at: [r2(m(x)), r2(m(z))], facing: [r2(m(face[0])), r2(m(face[1]))] }); take(x, z, PIECES[piece].r); };
  /** Try a spot and small nudges along / across; -> placed or not. */
  const tryAt = (piece, x, z, face, nudge = [[0, 0]], o = {}) => {
    for (const [a, b] of nudge) { const px = x + U(a), pz = z + U(b); if (free(px, pz, PIECES[piece].r, o)) { put(piece, px, pz, typeof face === 'function' ? face(px, pz) : face); return true; } }
    return false;
  };
  const NUDGE = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]];
  const lampSpots = []; // {x, z, dx, dz, side, line}
  for (const R of S0.rules) {
    if (!avail(R.piece)) { notes.push(`${R.piece}: no model`); continue; }
    const pc = PIECES[R.piece], h = opts.heights?.[R.piece] ?? pc.h ?? 1;
    if (R.rule === 'along') {
      const step = U(R.metres ? R.spacing : Math.max(6, R.spacing * h));
      const L = lines;
      for (const [li, ln] of L.entries()) {
        const sides = R.side === 'both' || ln.path ? [1, -1] : [1];
        for (const s of sides) for (const [k, p] of along(ln.pts, step).entries()) {
          if ((R.side !== 'both' && ln.path && sides.length === 2 && (k % 2 === (s > 0 ? 1 : 0)))) continue; // staggered on a path unless both
          let nx = -p.dz * s, nz = p.dx * s;
          if (!ln.path && nx * (focal[0] - p.x) + nz * (focal[1] - p.z) < 0) { nx = -nx; nz = -nz; } // a walk without a path: the inner side is toward the focal point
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
  return { groups, lines: lines.length, ring: outer.length, notes, focal: [r2(m(focal[0])), r2(m(focal[1]))] };
}
