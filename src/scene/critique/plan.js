// Place critique (package E8), part 2: the checks that read the plan (the expanded scene alone), so a fix can be
// applied in memory and judged again: layout (empty, clutter, open areas, roof tops, stair landings, stranded use
// objects), repetition (grids, rows of trees, missing variants, mirror symmetry), scale against class norms, hierarchy
// and variety (sizes, landmarks, levels, plants, lights) and the palette budget.
// A finding: {check, kind, key, severity, message, at? (internal [x, z]), measure?, cands?: [{fix, note?}], suggest?}.
import { heightAt, pointInPoly, nearestOnPolyline, largestRect } from '../geom.js';
import { cellAt, onFloor, partAt, editTarget, groundForms, USE_CLASSES } from './context.js';
import { SOLID_CATS, isBodyPlant, sampleCells } from './parts.js';
import { placeColour, deltaE, lchOf } from '../../projectstyle.js';
import { roleCaps } from '../../asset/critique/checks/style.js';

const r2 = (v) => +(+v).toFixed(2);
const r3 = (v) => +(+v).toFixed(3);
const pc = (v) => `${Math.round(v * 100)}%`;
const names = (list, n = 4) => `${list.slice(0, n).join(', ')}${list.length > n ? ` and ${list.length - n} more` : ''}`;
/** The longest move a designer makes to fix a placement: 2 m, or twice the object's own size. Internal units. */
export const moveLimit = (upm, sizeInternal) => Math.max(2 * upm, 2 * sizeInternal);
const sizeOf = (b) => Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
const moveFix = (P, name, dx, dz) => ({ set: { [name]: { move: [r3(dx * P.k), 0, r3(dz * P.k)] } } });
const atM = (P, x, z) => [r2(P.m(x)), r2(P.m(z))];

// ---------- wording that fits the place (F2.B) ----------
// A place with scene paths is told to line them; a place without (a one-model place has none) is told what it can do:
// parts along the edge of the floor, named after the parts it already has. The landmark advice stops once it has one.
const hasPaths = (P) => P.paths > 0;
const lane = (P) => (hasPaths(P) ? 'the paths' : 'the edge of the floor');
const landClause = (P, lead = '; ') => (P.landmarks.length ? '' : `${lead}one landmark ${hasPaths(P) ? 'where the main path points' : 'at the focal point of the floor (a hero tree, a tower, a fountain of 12 m2 or more)'}`);
const ownPart = (P, test) => P.rp.list.find(test)?.name ?? null;
/** How to put a ring or a row of one part: its own name when the model has one. */
const ringHow = (P, what, test, dflt) => {
  const own = ownPart(P, test);
  return `${what} as parts: ${own ? `copy ${own} with a new at and seed` : dflt}, or one part with array:{count, rotate:[0,deg,0], about:[cx,0,cz]} for a ring, array:{count, step:[dx,0,dz]} for a row`;
};
const plantsHow = (P) => (hasPaths(P) ? 'trees in beds along the paths, flower beds at the edges, grass in the open corners (art_help {topic:"3d", section:"plants"})'
  : P.solo ? `${ringHow(P, 'a ring or row of trees and shrubs along the edge of the floor', (x) => x.plant === 'tree' || x.plant === 'shrub', '{type:"tree", kind:"blossom", h:3.6, at:[x,0,z]}')}; flower_bed parts at the edges (art_help {topic:"3d", section:"plants"})`
    : 'trees and flower beds along the edge of the floor, grass in the open corners (art_help {topic:"3d", section:"plants"})');
const lampsHow = (P) => (hasPaths(P) ? 'lamps along the paths (repeat:{along:{path, spacing:8}})'
  : P.solo ? `lamps 8-12 m apart along the edge of the floor: ${ringHow(P, 'a post (cylinder h 3.6) with a {type:"light", bulb:true} on top', (x) => x.cat === 'light' && x.type !== 'light', '{type:"cylinder", r:0.07, h:3.6, at:[x,0,z]}')}`
    : 'lamps 8-12 m apart along the edge of the floor (each model placed with at:[x,0,z])');

// ---------- layout ----------
/**
 * The half size of a scattered model's footprint at body height (its triangles 0.2-1.9 m over its base: a tree's
 * trunk under a high crown, a crate's whole box), internal units at scale 1, area-equivalent square. Cached per model.
 */
function bodyHalf(P, model) {
  const C = (P._body ||= new Map());
  if (C.has(model)) return C.get(model);
  const { tris: t, lb } = P.S.info(model), lo = lb.min[1] + 0.2 * P.upm, hi = lb.min[1] + 1.9 * P.upm;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let o = 0; o < t.length; o += 3) if (t[o + 1] >= lo && t[o + 1] <= hi) { x0 = Math.min(x0, t[o]); x1 = Math.max(x1, t[o]); z0 = Math.min(z0, t[o + 2]); z1 = Math.max(z1, t[o + 2]); }
  // (a model with no vertex inside the band but spanning it, like one tall box: its whole footprint)
  if (x0 > x1 && lb.min[1] < hi && lb.max[1] > lo) { x0 = lb.min[0]; x1 = lb.max[0]; z0 = lb.min[2]; z1 = lb.max[2]; }
  const h = x0 > x1 ? 0 : Math.sqrt((x1 - x0) * (z1 - z0)) / 2;
  C.set(model, h);
  return h;
}
/** Solid (body height footprints) and used (within 1.5 m of anything, paths, open areas) masks on the floor grid. */
function masks(P) {
  if (P._masks) return P._masks;
  const { S, upm, floor: F } = P, N = F.nx * F.nz;
  const solid = new Uint8Array(N), used = new Uint8Array(N), reach = 1.5 * upm;
  const mark = (arr, x0, z0, x1, z1) => {
    const i0 = Math.max(0, Math.floor((x0 - F.x0) / F.c)), i1 = Math.min(F.nx - 1, Math.floor((x1 - F.x0) / F.c));
    const j0 = Math.max(0, Math.floor((z0 - F.z0) / F.c)), j1 = Math.min(F.nz - 1, Math.floor((z1 - F.z0) / F.c));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) arr[j * F.nx + i] = 1;
  };
  // solid: points of the triangles between 0.2 and 1.9 m over the floor under them (a canopy's columns, not its roof;
  // a deck's railing, not its floor), sampled at half a cell
  const lo = 0.2 * upm, hi = 1.9 * upm, h0 = F.c / 2;
  const solidSet = (t, ids = null) => {
    for (let k = 0, n9 = ids ? ids.length : t.length / 9; k < n9; k++) {
      const o = (ids ? ids[k] : k) * 9;
      const ymin = Math.min(t[o + 1], t[o + 4], t[o + 7]), ymax = Math.max(t[o + 1], t[o + 4], t[o + 7]);
      const cq = cellAt(F, (t[o] + t[o + 3] + t[o + 6]) / 3, (t[o + 2] + t[o + 5] + t[o + 8]) / 3);
      const f = cq >= 0 && !Number.isNaN(F.floor[cq]) ? F.levels[cq].filter((y) => y <= ymax + 0.05 * upm).pop() ?? F.floor[cq] : F.base;
      if (ymax < f + lo || ymin > f + hi) continue;
      const L = Math.max(Math.hypot(t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]), Math.hypot(t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]), Math.hypot(t[o + 6] - t[o + 3], t[o + 7] - t[o + 4], t[o + 8] - t[o + 5]));
      const n = Math.max(1, Math.min(60, Math.ceil(L / h0)));
      for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
        const u = a / n, v = b / n, w = 1 - u - v, y = t[o + 1] * w + t[o + 4] * u + t[o + 7] * v;
        if (y < f + lo || y > f + hi) continue;
        const q = cellAt(F, t[o] * w + t[o + 3] * u + t[o + 6] * v, t[o + 2] * w + t[o + 5] * u + t[o + 8] * v);
        if (q >= 0) solid[q] = 1;
      }
    }
  };
  const big = [];
  for (const x of P.near) {
    if (x.o.walkable || x.kind === 'figure' || x.kind === 'backdrop') continue;
    solidSet(S.tsOf(x.o).t);
    if (x.kind === 'ground' || x.kind === 'deck') continue;
    // Z3 (P2): a big placed thing dresses the floor it stands on, not its whole box (an arc of planter bed, a ring
    // bench, an L of wall: the box of an arc is mostly empty paving), the same way the root parts of a one-model
    // place are read, so both forms of one place measure the same used share. Small things keep their box.
    if (Math.max(x.box.max[0] - x.box.min[0], x.box.max[2] - x.box.min[2]) > 4 * upm) big.push(x);
    else mark(used, x.box.min[0] - reach, x.box.min[2] - reach, x.box.max[0] + reach, x.box.max[2] + reach);
  }
  for (const sc of P.scat) {
    if (sc.s.walkable) continue;
    for (const q of sc.s.inst) {
      const lb = S.info(q.model).lb, tall = (lb.max[1] - lb.min[1]) * Math.hypot(q.M[0], q.M[4], q.M[8]) >= 0.5 * upm;
      const bh = bodyHalf(P, q.model) * Math.hypot(q.M[0], q.M[4], q.M[8]);
      if (tall && bh > 0) mark(solid, q.x - bh, q.z - bh, q.x + bh, q.z + bh);
      mark(used, q.x - q.r - reach * 0.5, q.z - q.r - reach * 0.5, q.x + q.r + reach * 0.5, q.z + q.r + reach * 0.5);
    }
  }
  // F2: the root parts of a one-model place: plants, seating, props and lights stand in the way (the solid mask), and
  // those plus pools, beds and fountains dress the floor around them (the used mask); paving and decks are a finished
  // floor, pools and beds are features, not clutter
  const feat = new Uint8Array(N);
  for (const x of big) for (const q of sampleCells(S.tsOf(x.o).t, null, F)) feat[q] = 1;
  for (const x of P.rp.feats) {
    if (SOLID_CATS.has(x.cat) || isBodyPlant(x)) solidSet(x.t9 || P.root.ts.t, x.tris);
    for (const q of P.rp.cellsOf(x)) feat[q] = 1;
  }
  // the ground model's own forms (walls, columns, stairs, a canopy over the floor) make the floor around them a place
  const R = Math.max(1, Math.round(reach / F.c)), base = solid.slice();
  for (let q = 0; q < N; q++) {
    if (!feat[q]) continue;
    const i = q % F.nx, j = (q - i) / F.nx;
    for (let b = Math.max(0, j - R); b <= Math.min(F.nz - 1, j + R); b++) for (let a = Math.max(0, i - R); a <= Math.min(F.nx - 1, i + R); a++) used[b * F.nx + a] = 1;
  }
  for (let q = 0; q < N; q++) {
    if (!base[q]) continue;
    const i = q % F.nx, j = (q - i) / F.nx;
    for (let b = Math.max(0, j - R); b <= Math.min(F.nz - 1, j + R); b++) for (let a = Math.max(0, i - R); a <= Math.min(F.nx - 1, i + R); a++) used[b * F.nx + a] = 1;
  }
  for (const c of groundForms(P, 2.2, 2)) { const h = Math.sqrt(c.footprint) * upm * 0.5; mark(used, c.x - h, c.z - h, c.x + h, c.z + h); }
  // (paths and declared open areas are not dressing: layout counts open areas apart, capped)
  return (P._masks = { solid, used });
}

export function layout(P) {
  const out = [], { S, upm, floor: F } = P, N = F.nx * F.nz, cm2 = (F.c * F.c) / (upm * upm);
  const { solid, used } = masks(P);
  let nf = 0, ns = 0, nu = 0, nfree = 0, nsNoPath = 0, nOpen = 0, nOpenFree = 0, nEdge = 0, nEdgeUsed = 0;
  for (let q = 0; q < N; q++) {
    if (Number.isNaN(F.floor[q])) continue;
    nf++; if (used[q]) nu++;
    if (F.open[q]) {
      nOpen++; if (!used[q]) nOpenFree++;
      // an edge cell of the open area: framed when things (seats, planting) stand within 1.5 m of it
      const i = q % F.nx, j = (q - i) / F.nx;
      if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => { const ii = i + a, jj = j + b; return ii < 0 || jj < 0 || ii >= F.nx || jj >= F.nz || !F.open[jj * F.nx + ii]; })) { nEdge++; if (used[q]) nEdgeUsed++; }
    }
    if (!F.path[q]) { nfree++; if (solid[q]) nsNoPath++; }
    if (solid[q]) ns++;
  }
  if (!nf) return out;
  // declared open floor counts as used up to 35% of the floor (50% for a framed plaza at a landmark): marking a bare
  // deck open does not make it a place
  const framed = nEdge > 0 && nEdgeUsed / nEdge >= 0.5 && P.landmarks.some((l) => { const q = cellAt(F, l.x, l.z); return q >= 0 && F.open[q]; });
  const openCap = framed ? 0.5 : 0.35, openShare = nOpen / nf;
  const usedShare = Math.min(1, (nu + Math.min(nOpenFree, Math.max(0, openCap * nf - (nOpen - nOpenFree)))) / nf), solidShare = nfree ? nsNoPath / nfree : 0;
  if (openShare > openCap) out.push({ check: 'layout', kind: 'open_large', key: 'layout|open_large', severity: 'warning', message: `${pc(openShare)} of the floor is declared open; ${pc(openCap)} at most counts (an open plaza is framed by seats or planting at its edge${framed ? '' : ', with a landmark in it'})`, suggest: `shrink scene.open to the plaza itself and dress the rest: planting along ${lane(P)}, seating groups, a kiosk` });
  P.measures.floor_m2 = Math.round(nf * cm2);
  P.measures.used = r2(usedShare);
  P.measures.solid = r2(solidShare);
  // clear: the share of the floor off the paths where a person has 2 m free around them (no body-height thing within
  // 1 m; separable square max filter)
  const R1 = Math.max(1, Math.round(upm / F.c)), rowMax = new Uint8Array(N), near1 = new Uint8Array(N);
  for (let j = 0; j < F.nz; j++) for (let i = 0; i < F.nx; i++) { let v = 0; for (let a = Math.max(0, i - R1); a <= Math.min(F.nx - 1, i + R1) && !v; a++) v = solid[j * F.nx + a]; rowMax[j * F.nx + i] = v; }
  for (let j = 0; j < F.nz; j++) for (let i = 0; i < F.nx; i++) { let v = 0; for (let b = Math.max(0, j - R1); b <= Math.min(F.nz - 1, j + R1) && !v; b++) v = rowMax[b * F.nx + i]; near1[j * F.nx + i] = v; }
  let nclear = 0;
  for (let q = 0; q < N; q++) if (!Number.isNaN(F.floor[q]) && !F.path[q] && !near1[q]) nclear++;
  const clearShare = nfree ? nclear / nfree : 1;
  P.measures.clear = r2(clearShare);
  // empty: the weight grows with the bare share (a bare test deck can never score like a dressed place)
  const emptyDeck = P.measures.floor_m2 >= 120 && usedShare < 0.6;
  if (emptyDeck) out.push({ check: 'layout', kind: 'empty', key: 'layout|empty', severity: usedShare < 0.3 ? 'error' : 'warning', weight: Math.round(70 * (0.6 - usedShare)), message: `${usedShare < 0.3 ? 'a bare test deck, not a place yet' : 'the floor is mostly empty'}: ${pc(1 - usedShare)} of ${P.measures.floor_m2} m2 is more than 1.5 m from anything (paths and open areas do not count as dressed)`, suggest: `dress it in layers: planting and railings along ${lane(P)} (foreground), seating groups under trees, kiosks and planters (midground)${landClause(P, ', ')}` });
  // the largest empty stretch (not used, not open) at human scale
  const free = new Uint8Array(N);
  for (let q = 0; q < N; q++) free[q] = !Number.isNaN(F.floor[q]) && !used[q] && !F.path[q] && !F.open[q] ? 1 : 0;
  const rect = largestRect(free, F.nx, F.nz);
  if (rect) {
    const w = (rect.w * F.c) / upm, d = (rect.h * F.c) / upm;
    // (the largest bare stretch in stored units: where dress.js puts a grove with benches)
    if (w >= 8 && d >= 8) P._bare = { cx: r2((F.x0 + (rect.i + rect.w / 2) * F.c) * P.k), cz: r2((F.z0 + (rect.j + rect.h / 2) * F.c) * P.k), w: r2(w * upm * P.k), d: r2(d * upm * P.k) };
    if (w >= 12 && d >= 12) {
      const cx = F.x0 + (rect.i + rect.w / 2) * F.c, cz = F.z0 + (rect.j + rect.h / 2) * F.c;
      const k = P.k, x0 = r2((F.x0 + rect.i * F.c) * k), z0 = r2((F.z0 + rect.j * F.c) * k), x1 = r2((F.x0 + (rect.i + rect.w) * F.c) * k), z1 = r2((F.z0 + (rect.j + rect.h) * F.c) * k);
      out.push({ check: 'layout', kind: 'empty_area', key: 'layout|empty_area', severity: emptyDeck ? 'info' : 'warning', at: [cx, cz], message: `an empty stretch of ${r2(w)} x ${r2(d)} m around [${atM(P, cx, cz).join(', ')}] (nothing within 1.5 m, not marked open)`, suggest: `place a group there (a tree in a bed with two benches facing it, a kiosk with a sign)${openShare + (w * d) / P.measures.floor_m2 <= 0.35 ? `; if it is a plaza framed by seats or planting, keep it open: scene:{...scene, open:[[[${x0},${z0}],[${x1},${z0}],[${x1},${z1}],[${x0},${z1}]]]}` : ''}` });
    }
  }
  // clutter: body-height footprints over the floor off the paths, overall and per 8 m block
  const B = Math.max(1, Math.round((8 * upm) / F.c)), blocks = [];
  for (let bj = 0; bj < F.nz; bj += B) for (let bi = 0; bi < F.nx; bi += B) {
    let f = 0, s = 0;
    for (let j = bj; j < Math.min(F.nz, bj + B); j++) for (let i = bi; i < Math.min(F.nx, bi + B); i++) { const q = j * F.nx + i; if (Number.isNaN(F.floor[q]) || F.path[q]) continue; f++; if (solid[q]) s++; }
    if (f >= B * B * 0.5) blocks.push({ s: s / f, i: bi + B / 2, j: bj + B / 2 });
  }
  const crowded = blocks.filter((b) => b.s > 0.5);
  const crowdShare = blocks.length ? crowded.length / blocks.length : 0;
  if (solidShare > 0.35 || (nfree * cm2 >= 60 && clearShare < 0.2) || (blocks.length >= 4 && crowdShare >= 0.3)) {
    const b = crowded.sort((p, q) => q.s - p.s)[0] || blocks[0];
    const at = b ? [F.x0 + b.i * F.c, F.z0 + b.j * F.c] : null;
    // thinning: the scatters that stand on the most floor at body height, at half their count (one at a time, then both)
    const by = P.scat.filter((sc) => !sc.s.walkable && sc.n >= 8).map((sc) => ({ sc, a: sc.s.inst.reduce((t, q) => t + (bodyHalf(P, q.model) * Math.hypot(q.M[0], q.M[4], q.M[8])) ** 2, 0) })).sort((p, q) => q.a - p.a).slice(0, 2);
    const cands = by.map(({ sc }) => ({ fix: { set: { [sc.name]: { count: Math.max(1, Math.round(sc.n * 0.5)) } } }, note: `${sc.name} thinned to half (${Math.round(sc.n * 0.5)})` }));
    if (by.length === 2) cands.push({ fix: { set: Object.fromEntries(by.map(({ sc }) => [sc.name, { count: Math.max(1, Math.round(sc.n * 0.5)) }])) }, note: `${by.map(({ sc }) => sc.name).join(' and ')} thinned to half` });
    if (by.length) cands.push(...by.map(({ sc }) => ({ fix: { set: { [sc.name]: { count: Math.max(1, Math.round(sc.n * 0.3)) } } }, note: `${sc.name} thinned to a third` })));
    if (by.length === 2) cands.push({ fix: { set: Object.fromEntries(by.map(({ sc }) => [sc.name, { count: Math.max(1, Math.round(sc.n * 0.3)) }])) }, note: `${by.map(({ sc }) => sc.name).join(' and ')} thinned to a third` });
    // every scatter on the floor at half, then at a third
    const every = P.scat.filter((sc) => !sc.s.walkable && sc.n >= 4);
    if (every.length > 2) for (const f of [0.5, 0.3]) cands.push({ fix: { set: Object.fromEntries(every.map((sc) => [sc.name, { count: Math.max(1, Math.round(sc.n * f)) }])) }, note: `every scatter thinned to ${f === 0.5 ? 'half' : 'a third'}` });
    const bad = solidShare > 0.4 || (nfree * cm2 >= 60 && clearShare < 0.1) || crowdShare >= 0.4;
    out.push({ check: 'layout', kind: 'clutter', key: 'layout|clutter', severity: bad ? 'error' : 'warning', weight: bad ? 15 + Math.round(40 * Math.max(0, solidShare - 0.35, 0.2 - clearShare)) : 5, ...(at ? { at } : {}), cands, message: `cluttered: things stand on ${pc(solidShare)} of the floor off the paths and ${pc(clearShare)} of it has 2 m free around${crowded.length ? ` (${crowded.length} of ${blocks.length} 8 m blocks over half full)` : ''}; people need clear runs of 2 m or more`, suggest: 'thin the scatters (a lower count or a larger min_distance), group props into a few clusters, and keep 2 m clear lanes between them' });
  }
  // intended open areas respected: placements and scatter instances inside them
  if (S.spec.open.length) {
    const inOpen = (x, z) => S.spec.open.find((op) => (op.poly ? pointInPoly(x, z, op.poly) : nearestOnPolyline(x, z, op.path.pts).d <= op.path.width / 2));
    for (const x of P.near) {
      if (['ground', 'deck', 'figure'].includes(x.kind) || x.o.walkable) continue;
      const f = S.footOf(x.o), cx = (f.min[0] + f.max[0]) / 2, cz = (f.min[2] + f.max[2]) / 2, op = inOpen(cx, cz);
      if (!op) continue;
      const cands = [];
      if (op.poly) {
        // the shortest way out of the polygon (its nearest edge) plus half the object and 0.3 m
        let best = null;
        for (let i = 0, j = op.poly.length - 1; i < op.poly.length; j = i++) { const nn = nearestOnPolyline(cx, cz, [op.poly[j], op.poly[i]]); if (!best || nn.d < best.d) best = nn; }
        const d = best.d || 1e-6, half = sizeOf(f) / 2 + 0.3 * upm, ux = (best.p[0] - cx) / d, uz = (best.p[1] - cz) / d;
        const L = d + half;
        if (L <= moveLimit(upm, sizeOf(x.box))) cands.push({ fix: moveFix(P, x.name, ux * L, uz * L), note: `out of ${op.name} by its nearest edge` });
      }
      if (x.copy) cands.push({ fix: { remove: [x.name] }, note: 'removes this one copy' });
      out.push({ check: 'layout', kind: 'in_open', key: `layout|in_open|${x.name}`, severity: 'warning', at: [cx, cz], message: `${x.name} stands in ${op.name}, an area marked open (meant to stay empty)`, cands, suggest: `move ${x.name} out of ${op.name}, or take ${op.name} out of scene.open` });
    }
    for (const sc of P.scat) {
      const hits = sc.s.inst.filter((q) => inOpen(q.x, q.z));
      if (!hits.length) continue;
      const ops = [...new Set(hits.map((q) => inOpen(q.x, q.z)))];
      const stored = partAt(P.def.parts, S.names.get(sc.name)?.src);
      const avoid = [].concat(stored?.avoid ?? []);
      const add = ops.map((op) => (op.poly ? { polygon: op.poly.map(([x, z]) => [r3(x * P.k), r3(z * P.k)]) } : op.path.name));
      out.push({ check: 'layout', kind: 'in_open', key: `layout|in_open|${sc.name}`, severity: 'warning', at: [hits[0].x, hits[0].z], message: `${hits.length} of ${sc.n} ${sc.name} instances lie in open areas (${ops.map((o) => o.name).join(', ')})`, cands: [{ fix: { set: { [sc.name]: { avoid: [...avoid, ...add] } } }, note: `${sc.name} told to avoid ${ops.map((o) => o.name).join(', ')}` }], suggest: `give ${sc.name} avoid:[..] with the open areas` });
    }
  }
  return out;
}

/** Things standing on tops nobody walks on: scatter instances and placements on canopy, roof and crown tops. */
export function roofs(P) {
  const out = [], { S, upm, floor: F } = P;
  for (const sc of P.scat) {
    if (sc.s.walkable) continue;
    const hits = [];
    // (what the scatter was told to stand on, by name, is the author's choice: flowers on their planters)
    const named = new Set(sc.s.onNamed || []);
    for (const q of sc.s.inst) {
      if (q.of && named.has(q.of)) continue;
      const lb = S.info(q.model).lb, sc0 = Math.hypot(q.M[0], q.M[4], q.M[8]), y = q.M[7] + lb.min[1] * sc0;
      const cell = cellAt(F, q.x, q.z), f0 = cell >= 0 && !Number.isNaN(F.floor[cell]) ? F.floor[cell] : null;
      if (onFloor(F, q.x, q.z, y, 0.35 * upm)) continue;
      if (f0 !== null && y - f0 < 1.0 * upm) continue;
      if (f0 === null && !(y > F.base + 1.5 * upm)) continue;
      hits.push({ q, y, rise: f0 === null ? y - F.base : y - f0 });
    }
    if (!hits.length || hits.length < Math.max(1, 0.02 * sc.n)) continue;
    const of = [...new Set(hits.map((h) => h.q.of).filter(Boolean))];
    const stored = partAt(P.def.parts, S.names.get(sc.name)?.src);
    const avoid = [].concat(stored?.avoid ?? []);
    const cands = [];
    const tops = of.filter((n) => { const x = P.byName.get(n); return x && x.kind !== 'ground' && x.kind !== 'deck'; });
    if (tops.length) cands.push({ fix: { set: { [sc.name]: { avoid: [...new Set([...avoid, ...tops])] } } }, note: `${sc.name} told to avoid ${names(tops)}` });
    // tops of the ground model itself (a one-model place): avoid the cluster boxes of the instances that landed there
    const g = 10 * upm, cl = new Map();
    for (const h of hits) { const kk = `${Math.floor(h.q.x / g)},${Math.floor(h.q.z / g)}`; const b = cl.get(kk) || { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }; b.x0 = Math.min(b.x0, h.q.x - h.q.r); b.z0 = Math.min(b.z0, h.q.z - h.q.r); b.x1 = Math.max(b.x1, h.q.x + h.q.r); b.z1 = Math.max(b.z1, h.q.z + h.q.r); cl.set(kk, b); }
    const boxes = [...cl.values()];
    if (boxes.length <= 12) {
      const pad = 0.5 * upm, K = P.k;
      const polys = boxes.map((b) => ({ polygon: [[b.x0 - pad, b.z0 - pad], [b.x1 + pad, b.z0 - pad], [b.x1 + pad, b.z1 + pad], [b.x0 - pad, b.z1 + pad]].map(([x, z]) => [r3(x * K), r3(z * K)]) }));
      cands.push({ fix: { set: { [sc.name]: { avoid: [...avoid, ...polys] } } }, note: `${sc.name} told to avoid ${polys.length} roof patch${polys.length === 1 ? '' : 'es'}` });
    }
    const rise = Math.max(...hits.map((h) => h.rise));
    out.push({ check: 'layout', kind: 'on_roof', key: `layout|on_roof|${sc.name}`, severity: hits.length >= 0.1 * sc.n ? 'error' : 'warning', at: [hits[0].q.x, hits[0].q.z], measure: { instances: hits.length, rise_m: r2(rise / upm) }, message: `${hits.length} of ${sc.n} ${sc.name} instances sit on tops nobody walks on (${of.length ? names(of, 3) : 'a raised surface'}), up to ${r2(rise / upm)} m above the floor`, cands, suggest: `scatter on the deck placement itself (on:"<deck>"), or avoid the roofs (avoid:["<canopy>"])` });
  }
  for (const x of P.near) {
    if (!['vegetation', 'prop', 'light'].includes(x.kind) || x.o.float || x.o.walkable) continue;
    const sup = x.o.support.map((n) => P.byName.get(n)).filter(Boolean);
    if (!sup.length || sup.every((s) => s.kind === 'ground' || s.kind === 'deck' || s.o.walkable)) continue;
    const cx = (x.box.min[0] + x.box.max[0]) / 2, cz = (x.box.min[2] + x.box.max[2]) / 2, y = x.box.min[1];
    const cell = cellAt(F, cx, cz), f0 = cell >= 0 && !Number.isNaN(F.floor[cell]) ? F.floor[cell] : F.base;
    if (onFloor(F, cx, cz, y, 0.35 * upm) || y - f0 < 2.0 * upm) continue;
    const roof = sup.find((s) => s.kind !== 'ground' && s.kind !== 'deck');
    const cands = S.ground ? [{ fix: { set: { [x.name]: { on: 'ground' } } }, note: `${x.name} drops onto the ground under it` }] : [];
    out.push({ check: 'layout', kind: 'on_roof', key: `layout|on_roof|${x.name}`, severity: 'warning', at: [cx, cz], measure: { rise_m: r2((y - f0) / upm) }, message: `${x.name} stands on top of ${roof?.name ?? 'a roof'}, ${r2((y - f0) / upm)} m above the floor where nobody walks`, cands, suggest: `place ${x.name} on the floor next to ${roof?.name ?? 'it'}` });
  }
  return out;
}

/** Ends of stair and ramp runs (walk quads of rooms stairs / ramp of one object): [{x, y, z, out:[dx, dz], of}]. */
function runEnds(P) {
  const { upm } = P, ends = [];
  const byOf = new Map();
  for (const q of P.floor.quads) if (q.room === 'stairs' || q.room === 'ramp' || q.room === 'stair_landing') { let l = byOf.get(q.of); if (!l) byOf.set(q.of, (l = [])); l.push(q); }
  for (const [of, qs] of byOf) {
    const pts = [];
    for (const q of qs) for (const s of [-1, 1]) pts.push({ p: [q.pos[0] + q.dir[0] * s * q.d / 2, q.pos[1] + q.dir[1] * s * q.d / 2, q.pos[2] + q.dir[2] * s * q.d / 2], q, s });
    for (const e of pts) {
      if (pts.some((o) => o !== e && o.q !== e.q && Math.hypot(o.p[0] - e.p[0], o.p[1] - e.p[1], o.p[2] - e.p[2]) < 0.4 * upm)) continue;
      const L = Math.hypot(e.q.dir[0], e.q.dir[2]) || 1;
      ends.push({ x: e.p[0], y: e.p[1], z: e.p[2], out: [(e.q.dir[0] * e.s) / L, (e.q.dir[2] * e.s) / L], of, room: e.q.room });
    }
  }
  return ends;
}
/** Objects in front of a stair or ramp end (the 1.2 m landing people step onto). */
export function landings(P) {
  const out = [], { S, upm } = P;
  for (const e of runEnds(P)) {
    const cx = e.x + e.out[0] * 1.0 * upm, cz = e.z + e.out[1] * 1.0 * upm, r = 1.0 * upm;
    for (const x of P.near) {
      if (x.name === e.of || ['ground', 'deck', 'figure'].includes(x.kind) || x.o.walkable) continue;
      const f = S.footOf(x.o);
      if (f.max[0] < cx - r || f.min[0] > cx + r || f.max[2] < cz - r || f.min[2] > cz + r || Math.abs(f.min[1] - e.y) > 1.0 * upm) continue;
      // sideways (across the run) out of the landing, the shorter way
      const sx = -e.out[1], sz = e.out[0];
      const proj = (px, pz) => (px - cx) * sx + (pz - cz) * sz;
      const lo = Math.min(...[[f.min[0], f.min[2]], [f.max[0], f.min[2]], [f.min[0], f.max[2]], [f.max[0], f.max[2]]].map(([a, b]) => proj(a, b))), hi = Math.max(...[[f.min[0], f.min[2]], [f.max[0], f.min[2]], [f.min[0], f.max[2]], [f.max[0], f.max[2]]].map(([a, b]) => proj(a, b)));
      const pad = 0.3 * upm, right = r + pad - lo, left = hi + r + pad;
      const cands = [];
      for (const [d, sg] of (right <= left ? [[right, 1], [left, -1]] : [[left, -1], [right, 1]])) if (d <= moveLimit(upm, sizeOf(x.box))) cands.push({ fix: moveFix(P, x.name, sx * d * sg, sz * d * sg), note: `${x.name} steps ${r2(d / upm)} m aside` });
      const run = e.room === 'ramp' ? 'ramp' : 'stair';
      out.push({ check: 'layout', kind: 'blocks_landing', key: `layout|blocks_landing|${x.name}`, severity: 'warning', at: [cx, cz], message: `${x.name} blocks the landing at the ${run} end of ${e.of} (people step off into it)`, cands, suggest: `keep 1.2 m clear in front of every stair and ramp end: move ${x.name} aside` });
    }
  }
  return out;
}

/** Things people walk to (seating, signs, kiosks, lamps) far from every path. */
export function stranded(P) {
  const out = [], { S, upm } = P;
  const paths = S.spec.paths.filter((p) => p.width > 0);
  if (!paths.length) return out;
  const use = P.near.filter((x) => x.sc && USE_CLASSES.has(x.sc[0]) && !x.o.along);
  if (!use.length) return out;
  const far = [];
  for (const x of use) {
    const cx = (x.box.min[0] + x.box.max[0]) / 2, cz = (x.box.min[2] + x.box.max[2]) / 2;
    let best = null;
    for (const pth of paths) { const nn = nearestOnPolyline(cx, cz, pth.pts); const d = nn.d - pth.width / 2; if (!best || d < best.d) best = { d, nn, pth }; }
    if (best.d <= 6 * upm) continue;
    // a seating group around a landmark or another feature, or on a terrace of its own, is a place of its own
    if (P.landmarks.some((L) => Math.hypot(L.x - cx, L.z - cz) < 6 * upm)) continue;
    if (x.o.support.some((n) => P.byName.get(n)?.kind === 'deck')) continue;
    if (use.filter((y) => y !== x && Math.hypot((y.box.min[0] + y.box.max[0]) / 2 - cx, (y.box.min[2] + y.box.max[2]) / 2 - cz) < 4 * upm).length >= 2) continue;
    far.push({ x, ...best, cx, cz });
  }
  if (!far.length) return out;
  // one finding: the nudges that fit a designer's move go into one fix, the rest are named in the suggestion
  far.sort((a, b) => a.d - b.d || (a.x.name < b.x.name ? -1 : 1));
  const set = {}, moved = [], longer = [];
  for (const f of far) {
    const want = f.d - 1.5 * upm, L = f.nn.d || 1, ux = (f.nn.p[0] - f.cx) / L, uz = (f.nn.p[1] - f.cz) / L;
    if (want <= moveLimit(upm, sizeOf(f.x.box)) && moved.length < 8) { Object.assign(set, moveFix(P, f.x.name, ux * want, uz * want).set); moved.push(f.x.name); } else longer.push(`${f.x.name} ${r2(want / upm)} m toward ${f.pth.name}`);
  }
  const f0 = far[0];
  out.push({ check: 'layout', kind: 'stranded', key: 'layout|stranded', severity: far.length >= 2 || far.length / use.length >= 0.3 ? 'warning' : 'info', at: [f0.cx, f0.cz], measure: { objects: far.length },
    message: `${far.length} thing${far.length === 1 ? '' : 's'} people walk to stand over 6 m from every path: ${names(far.map((f) => `${f.x.name} (${f.x.sc[0]}, ${r2(f.d / upm)} m)`), 4)}`,
    cands: moved.length ? [{ fix: { set }, note: `${names(moved, 3)} to 1.5 m from the path` }] : [],
    suggest: longer.length ? `move ${names(longer, 3)} (to 1.5 m from the path edge), or run a path to them` : 'move them to 1.5 m from the nearest path, or run a path to them' });
  return out;
}

// ---------- repetition ----------
export function repetition(P, opts = {}) {
  const out = [], { S, upm, def } = P;
  // copies of one repeat
  const fam = new Map();
  for (const x of P.near) { if (!x.copy) continue; const rec = S.names.get(x.name); const key = JSON.stringify(rec.owner); let f = fam.get(key); if (!f) fam.set(key, (f = { owner: rec.owner, base: rec.base, list: [] })); f.list.push(x); }
  for (const f of fam.values()) {
    const part = partAt(def.parts, f.owner), rp = part?.repeat;
    if (!rp || f.list.length < 6) continue;
    const kind = ['row', 'grid', 'ring', 'along'].find((q) => rp[q] !== undefined);
    const veg = f.list.every((x) => x.kind === 'vegetation'), models = [...new Set(f.list.map((x) => x.model))];
    const jit = Number(rp.jitter || 0) > 0 || Number(rp.jitter_turn || 0) > 0;
    const xs = f.list.map((x) => (x.box.min[0] + x.box.max[0]) / 2), zs = f.list.map((x) => (x.box.min[2] + x.box.max[2]) / 2);
    const run = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / upm;
    const at = [xs[0], zs[0]];
    if (kind === 'grid' && !veg && models.length === 1 && f.list.length >= 9 && part.type === 'model') {
      // the same copies lining the longest path instead (both sides, the grid's step as the spacing)
      const pth = [...S.spec.paths].filter((p) => p.width > 0).sort((a, b) => b.pts.length - a.pts.length)[0];
      const st = Math.max(...[].concat(rp.grid.step).map((v) => Math.abs(Number(v)) || 0));
      const { grid: _g, ...rest } = rp; // eslint-disable-line no-unused-vars
      const cands = pth && st > 0 ? [{ fix: { set: { [f.base]: { repeat: { ...rest, along: { path: pth.name, spacing: r3(st), side: 'both' } }, at: null } } }, note: `${f.base} lines ${pth.name} on both sides every ${r2(st / P.k / upm)} m instead (its copies are numbered anew)`, mayLose: f.list.map((x) => x.name) }] : [];
      out.push({ check: 'repetition', kind: 'grid', key: `repetition|grid|${f.base}`, severity: 'warning', at, cands, message: `${f.base}: ${f.list.length} identical ${models[0]} on a grid over ${r2(run)} m: a lattice reads as a warehouse, not a place`, suggest: `line the paths with them instead (repeat:{along:{path:"<path>", spacing, side:"both"}}) or keep a few in groups near seating and remove the rest` });
      continue;
    }
    if (veg && !jit && (kind === 'row' || kind === 'along' || kind === 'grid')) {
      const st = kind === 'along' ? Number(rp.along.spacing) : kind === 'row' ? (Array.isArray(rp.row.step) ? Math.hypot(...rp.row.step.map(Number)) : Number(rp.row.step)) : Math.min(...[].concat(rp.grid.step).map((v) => Math.abs(Number(v))));
      const jitter = r3(Math.min(0.15 * Math.abs(st || 0), 0.6 * upm * P.k));
      const cands = jitter > 0 ? [{ fix: { set: { [f.base]: { repeat: { ...rp, jitter, jitter_turn: 20 } } } }, note: `each copy moves up to ${r2(jitter / P.k / upm)} m and turns up to 20 deg: the rhythm stays` }] : [];
      out.push({ check: 'repetition', kind: 'posts', key: `repetition|posts|${f.base}`, severity: 'warning', at, message: `${f.base}: ${f.list.length} ${names(models, 2)} in a perfectly even ${kind} (${r2(run)} m): planted like posts`, cands, suggest: 'give the repeat a small jitter and jitter_turn, and use plant variants (variants:3 on the plant, then <name>.v2, <name>.v3)' });
    } else if (!veg && !jit && (kind === 'row' || kind === 'along') && f.list.length >= 12 && run >= 40) {
      out.push({ check: 'repetition', kind: 'long_run', key: `repetition|long_run|${f.base}`, severity: 'info', at, message: `${f.base}: ${f.list.length} ${models[0]} evenly over ${r2(run)} m`, suggest: 'even spacing suits lamps along a path; break a long run with a bench or a planter every few copies' });
    }
  }
  // the same plant model repeated without variants
  const count = new Map(), where = new Map();
  const add = (model, n, src) => { count.set(model, (count.get(model) || 0) + n); if (!where.has(model)) where.set(model, []); where.get(model).push(src); };
  for (const x of P.near) if (x.kind === 'vegetation') add(x.model, 1, x.copy ? S.names.get(x.name).base : x.name);
  for (const sc of P.scat) for (const mm of sc.models) { if (S.info(mm) && P.S.subs.get(mm) && modelPlant(P, mm)) add(mm, sc.s.inst.filter((q) => q.model === mm).length, sc.name); }
  const baseOf = (n) => String(n).replace(/\.v\d+$/, '');
  const families = new Map();
  for (const [mm, n] of count) { const b = baseOf(mm); const f = families.get(b) || { n: 0, models: new Set() }; f.n += n; f.models.add(mm); families.set(b, f); }
  for (const [b, f] of families) {
    if (f.n < 10 || f.models.size > 1) continue;
    const mm = [...f.models][0], have = opts.variants ? opts.variants(b) : 1;
    const cands = [];
    if (have >= 2) {
      for (const src of [...new Set(where.get(mm))]) {
        const sc = P.scat.find((s) => s.name === src);
        if (!sc) continue;
        const stored = partAt(def.parts, S.names.get(sc.name)?.src);
        const models = { ...(stored.models || { [stored.model]: 1 }) }, w = Number(models[mm] ?? 1);
        for (let v = 2; v <= Math.min(3, have); v++) models[`${b}.v${v}`] = w;
        cands.push({ fix: { set: { [sc.name]: { models, model: null } } }, note: `${sc.name} mixes ${Math.min(3, have)} variants of ${b}` });
      }
    }
    out.push({ check: 'repetition', kind: 'no_variants', key: `repetition|no_variants|${b}`, severity: f.n >= 20 ? 'warning' : 'info', message: `${f.n} copies of the same ${b} (no variants): every one has the same crown`, cands: cands.slice(0, 1), suggest: have >= 2 ? `scatter models:{"${b}":1, "${b}.v2":1, "${b}.v3":1}` : `art_model update {name:"${b}", set:{0:{variants:3}}}, then scatter models:{"${b}":1, "${b}.v2":1, "${b}.v3":1}` });
  }
  // mirror-perfect symmetry in both axes
  const placed = P.near.filter((x) => !['ground', 'deck', 'backdrop', 'figure'].includes(x.kind));
  if (placed.length >= 8) {
    const F = P.floor, cx = F.x0 + (F.nx * F.c) / 2, cz = F.z0 + (F.nz * F.c) / 2, tol = 0.3 * upm;
    const ctr = (x) => [x.o.M[3], x.o.M[11]]; // (the placement origin: a mirrored lamp's arm points the other way)
    const share = (fx, fz) => placed.filter((x) => { const [a, b] = ctr(x); const ma = fx ? 2 * cx - a : a, mb = fz ? 2 * cz - b : b; return placed.some((y) => y.model === x.model && Math.hypot(ctr(y)[0] - ma, ctr(y)[1] - mb) < tol); }).length / placed.length;
    const sx = share(true, false), sz = share(false, true);
    P.measures.symmetry = [r2(sx), r2(sz)];
    if (sx >= 0.9 && sz >= 0.9) out.push({ check: 'repetition', kind: 'symmetry', key: 'repetition|symmetry', severity: 'warning', message: `mirror-perfect in both axes: ${pc(sx)} of the objects have a twin across x and ${pc(sz)} across z: the place has no front, no back, no reason to walk anywhere`, suggest: 'keep the symmetry in the main axis only and give one side something the other lacks (the landmark, a seating corner, a tree group)' });
  }
  return out;
}
const modelPlant = (P, mm) => { const x = P.S.subs.get(mm); return x && x.mesh && [...x.mesh.groups.values()].some((g) => g.tex?.plant && !['kerb', 'pot', 'soil'].includes(g.tex.plant)); };

// ---------- scale ----------
/** Seat / table top (highest up-facing surface under a height), canopy clear height (lowest underside), height. Metres. */
function measure(P, x, how) {
  const { S, upm } = P, b = x.box, base = b.min[1];
  if (how === 'height') return x.h;
  const ts = S.tsOf(x.o);
  if (how === 'seat' || how === 'top') {
    // (a seat is under the back rest: under 0.8 m, or under two thirds of a giant bench's height)
    const lim = base + Math.max(how === 'seat' ? 0.8 : 1.3, (how === 'seat' ? 0.65 : 0.9) * x.h) * upm;
    let best = null;
    for (let i = 1; i <= 5; i++) for (let j = 1; j <= 5; j++) {
      const px = b.min[0] + ((b.max[0] - b.min[0]) * i) / 6, pz = b.min[2] + ((b.max[2] - b.min[2]) * j) / 6;
      const h = heightAt(ts, px, pz, lim);
      if (h && h.up > 0.85 && h.y > base + 0.1 * upm && (best === null || h.y > best)) best = h.y;
    }
    return best === null ? null : (best - base) / upm;
  }
  // clear: area-weighted 20th percentile of the undersides above 1 m
  const t = ts.t, list = [];
  for (let o = 0; o < t.length; o += 9) {
    const ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2], vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
    if (!L || ny / L > -0.5) continue;
    const y = (t[o + 1] + t[o + 4] + t[o + 7]) / 3;
    if (y < base + 1.0 * upm) continue;
    list.push([y, L]);
  }
  if (!list.length) return null;
  list.sort((p, q) => p[0] - q[0]);
  const tot = list.reduce((s, e) => s + e[1], 0);
  let acc = 0;
  for (const [y, a] of list) { acc += a; if (acc >= 0.2 * tot) return (y - base) / upm; }
  return (list[list.length - 1][0] - base) / upm;
}
const SCALE_WORDS = { height: 'height', seat: 'seat height', top: 'top height', clear: 'clear height under it' };
export function scale(P) {
  const out = [], { S, upm } = P;
  // one finding per model and placement scale (copies are alike)
  const groups = new Map();
  for (const x of P.near) {
    if (!x.sc || ['ground', 'deck', 'backdrop'].includes(x.kind)) continue;
    const s = Math.cbrt(Math.abs(x.o.M[0] * (x.o.M[5] * x.o.M[10] - x.o.M[6] * x.o.M[9]) - x.o.M[1] * (x.o.M[4] * x.o.M[10] - x.o.M[6] * x.o.M[8]) + x.o.M[2] * (x.o.M[4] * x.o.M[9] - x.o.M[5] * x.o.M[8])));
    const key = `${x.model}|${s.toFixed(3)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { list: [], x, s }));
    g.list.push(x);
  }
  for (const g of groups.values()) {
    const x = g.x, [cls, , how, [lo, hi]] = x.sc;
    let v = measure(P, x, how);
    if (v === null && x.real === false) v = Math.max(0.005, x.h); // (E5: no seat or top to measure at that size: its whole height says it)
    if (v === null || (v >= lo && v <= hi)) continue;
    const off = v < lo ? lo / v : v / hi, target = v < lo ? lo * 1.08 : hi * 0.92, kk = target / v;
    // the scale edit: every placement of the group (copies through their repeat / typed name)
    const set = {};
    let ok = true;
    for (const y of g.list) {
      const t = editTarget(P, y);
      if (!t || !t.part) { ok = false; break; }
      if (set[t.target]) continue;
      const cur = t.part.scale ?? 1;
      set[t.target] = { scale: Array.isArray(cur) ? cur.map((c) => r3(Number(c) * kk)) : r3(Number(cur) * kk) };
    }
    const cands = ok && Object.keys(set).length && Object.keys(set).length <= 12 ? [{ fix: { set }, note: `scales ${names(Object.keys(set), 3)} by ${r2(kk)}` }] : [];
    out.push({ check: 'scale', kind: 'scale', key: `scale|${x.model}|${g.s.toFixed(3)}`, severity: off > 1.25 ? 'warning' : 'info', at: [(x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2], measure: { class: cls, [`${how}_m`]: r2(v), range_m: [lo, hi] },
      message: `${x.model} (${cls}${g.list.length > 1 ? `, ${g.list.length} placed` : ''}): ${SCALE_WORDS[how]} ${r2(v)} m, a ${cls} is ${lo}-${hi} m next to the 1.8 m figure`, cands, suggest: `scale the placements by ${r2(kk)}, or fix the ${x.model} model itself` });
  }
  // F2: root parts that claim to be something (a name, class or tag, a fountain, a pool, a plant part) at the wrong size do not
  // count as that thing (parts.js); they are reported here, once per name stem
  const seen = new Set();
  for (const x of (P.rp && P.rp.list) || []) {
    const q = x.issue;
    if (!q) continue;
    const stem = `${q.cls}|${String(x.name).replace(/[\s_.-]*\d+$/, '')}`;
    if (seen.has(stem)) continue;
    seen.add(stem);
    const unit = q.unit || 'm', off = q.hi && q.v > q.hi ? q.v / q.hi : q.v > 0 ? q.lo / q.v : 99;
    const fmt = (v) => (unit === 'm' && v < 1 ? `${Math.round(v * 100)} cm` : `${r2(v)} ${unit}`);
    out.push({ check: 'scale', kind: 'scale', key: `scale|part|${stem}`, severity: off > 1.25 ? 'warning' : 'info', at: [(x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2],
      measure: { class: q.cls, [`${q.what}_${unit}`]: q.v, range: q.hi ? [q.lo, q.hi] : [q.lo, null], part: x.name },
      message: `${x.name} (${x.type}): ${q.cls === x.type || q.cls === 'planter' || q.what === 'footprint' ? '' : `named ${q.cls} but `}${q.what} ${fmt(q.v)}; ${q.hi ? `a ${q.cls} is ${q.lo}-${q.hi} m` : `a ${q.cls} is at least ${fmt(q.lo)}`}. It does not count as a ${q.cls}`,
      cands: [], suggest: `resize ${x.name} to a real ${q.cls} (${q.what} ${q.hi ? `${q.lo}-${q.hi} m` : `${fmt(q.lo)} or more`}), or rename it` });
  }
  // scattered models (trees, shrubs) by their size and the scatter's scale range
  for (const sc of P.scat) {
    for (const mm of sc.models) {
      const rec = S.info(mm), types = new Set((S.subs.get(mm)?.parts || []).map((p) => p.type));
      const cl = types.has('tree') ? ['tree', 2.5, 25] : types.has('shrub') ? ['shrub', 0.3, 2.5] : null;
      if (!cl) continue;
      const stored = partAt(P.def.parts, S.names.get(sc.name)?.src), sr = stored?.scale_range ?? [1, 1];
      const h = ((rec.lb.max[1] - rec.lb.min[1]) * (Number(sr[0]) + Number(sr[1]))) / 2 / upm;
      if (h >= cl[1] && h <= cl[2]) continue;
      const kk = (h < cl[1] ? cl[1] * 1.1 : cl[2] * 0.9) / h;
      out.push({ check: 'scale', kind: 'scale', key: `scale|${sc.name}|${mm}`, severity: (h < cl[1] ? cl[1] / h : h / cl[2]) > 1.25 ? 'warning' : 'info', measure: { class: cl[0], height_m: r2(h), range_m: [cl[1], cl[2]] }, message: `${mm} in ${sc.name} (${cl[0]}): height ${r2(h)} m, a ${cl[0]} is ${cl[1]}-${cl[2]} m`, cands: [{ fix: { set: { [sc.name]: { scale_range: sr.map((v) => r3(Number(v) * kk)) } } } }], suggest: `scale_range x ${r2(kk)}` });
    }
  }
  return out;
}

// ---------- hierarchy and variety ----------
export function hierarchy(P) {
  const out = [], { S, upm, floor: F, def } = P;
  const items = [];
  for (const x of P.near) if (!['ground', 'deck', 'backdrop', 'figure'].includes(x.kind)) items.push({ size: Math.max(x.h, x.w, x.d), h: x.h, kind: x.kind });
  for (const sc of P.scat) for (const q of sc.s.inst) { const lb = S.info(q.model).lb, s0 = Math.hypot(q.M[0], q.M[4], q.M[8]); items.push({ size: (Math.max(lb.max[0] - lb.min[0], lb.max[1] - lb.min[1], lb.max[2] - lb.min[2]) * s0) / upm, h: ((lb.max[1] - lb.min[1]) * s0) / upm, kind: sc.kind }); }
  // the ground model's own forms (a canopy, a stair, a colonnade, a tower) count by their height and extent
  for (const c of groundForms(P, 1.2, 2)) items.push({ size: Math.max(c.h, Math.sqrt(c.footprint)), h: c.h, kind: 'structure' });
  items.push(...P.rp.items); // (F2: plants, fountains, seating and props among the root parts)
  const L = items.filter((i) => i.size >= 6).length, M = items.filter((i) => i.size >= 1.2 && i.size < 6).length, Sm = items.filter((i) => i.size < 1.2).length;
  P.measures.sizes = { large: L, medium: M, small: Sm };
  if (!L) out.push({ check: 'hierarchy', kind: 'no_large', key: 'hierarchy|no_large', severity: 'warning', message: 'no large forms (6 m or more): nothing frames the place', suggest: 'add one large element: a canopy over the main space, a tower, a big tree, a pavilion' });
  if (!M) out.push({ check: 'hierarchy', kind: 'no_medium', key: 'hierarchy|no_medium', severity: 'warning', message: 'no medium forms (1.2-6 m): no kiosks, shelters, trees or signs between the big and the small', suggest: 'add medium pieces at the edges of the open space: trees, kiosks, shelters, totems' });
  if (!Sm) out.push({ check: 'hierarchy', kind: 'no_small', key: 'hierarchy|no_small', severity: 'info', message: 'no small details (under 1.2 m): nothing at hand height', suggest: 'benches, bollards, planters, bins near the paths' });
  // landmarks: one or two, not none or ten
  P.measures.landmarks = P.landmarks.length;
  if (!P.landmarks.length) out.push({ check: 'hierarchy', kind: 'no_landmark', key: 'hierarchy|no_landmark', severity: 'warning', weight: 8, message: 'no landmark: nothing is clearly taller or bigger than the rest (5 m and twice the others)', suggest: `give the place one landmark ${hasPaths(P) ? 'where the main path points' : 'at the focal point of the floor'}: a tower, a sweeping canopy, a hero tree, a fountain with a tall sculpture` });
  else if (P.landmarks.length > 3) out.push({ check: 'hierarchy', kind: 'many_landmarks', key: 'hierarchy|many_landmarks', severity: 'warning', at: [P.landmarks[0].x, P.landmarks[0].z], message: `${P.landmarks.length} landmarks compete (${names(P.landmarks.map((l) => l.name), 4)}): the eye has nowhere to rest`, suggest: `keep one or two (${P.landmarks[0].name} leads), lower or remove the others` });
  // vertical variety: walk levels, overhead cover, tall plants, height bands
  const levels = [];
  for (let q = 0; q < F.nx * F.nz; q++) for (const y of F.levels[q] || []) if (!levels.some((v) => Math.abs(v - y) < 1.0 * upm)) levels.push(y);
  for (const y of P.rp.levels) if (!levels.some((v) => Math.abs(v - y) < 1.0 * upm)) levels.push(y); // (F2: tops of the floor parts, stair runs)
  const bands = new Set(items.map((i) => (i.h < 1.2 ? 0 : i.h < 3 ? 1 : i.h < 8 ? 2 : 3)));
  const overhead = P.near.some((x) => x.sc && x.sc[0] === 'canopy') || P.landmarks.some((l) => l.cluster);
  P.measures.levels = levels.length;
  if (bands.size <= 2 && levels.length <= 1 && !overhead) out.push({ check: 'hierarchy', kind: 'flat', key: 'hierarchy|flat', severity: 'warning', message: `flat: one level and every object in ${bands.size} height band${bands.size === 1 ? '' : 's'} (bands 0-1.2, 1.2-3, 3-8, 8+ m), no canopy`, suggest: 'raise something: a terrace a few steps up, a canopy over the seating, trees of 5 m or more' });
  // vegetation share of the floor
  let veg = 0;
  for (const x of P.near) if (x.kind === 'vegetation') veg += x.w * x.d;
  for (const sc of P.scat) if (sc.kind === 'vegetation') for (const q of sc.s.inst) veg += Math.PI * (q.r / upm) ** 2;
  veg += P.rp.vegM2;
  const vs = P.measures.floor_m2 ? veg / P.measures.floor_m2 : 0;
  P.measures.vegetation = r2(vs);
  if (!veg) out.push({ check: 'hierarchy', kind: 'no_plants', key: 'hierarchy|no_plants', severity: 'warning', weight: 10, message: 'no plants at all: a garden district needs green', suggest: plantsHow(P) });
  else if (vs < 0.03) out.push({ check: 'hierarchy', kind: 'few_plants', key: 'hierarchy|few_plants', severity: 'info', message: `plants cover ${pc(vs)} of the floor`, suggest: hasPaths(P) ? 'a few more trees or beds where people sit' : `${plantsHow(P)}, where people sit` });
  // light sources for the night presets: count and spread
  const env = def.scene?.environment, preset = typeof env === 'string' ? env : env?.preset ?? null, night = /night|dusk/.test(String(preset ?? ''));
  const lights = [];
  for (const x of P.near) if (x.kind === 'light' || x.md.lights || x.md.emissive > 0.002) lights.push([(x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2]);
  for (const sc of P.scat) for (const mm of sc.models) { const sb = S.subs.get(mm); if (sb && [...sb.mesh.groups.values()].some((g) => g.tex?.emissive)) for (const q of sc.s.inst) if (q.model === mm) lights.push([q.x, q.z]); }
  lights.push(...P.rp.lights);
  P.measures.lights = lights.length;
  if (!lights.length) out.push({ check: 'hierarchy', kind: 'no_lights', key: 'hierarchy|no_lights', severity: night ? 'warning' : 'info', message: `no light sources (emissive or light parts)${night ? ` for the ${preset} preset` : ': at night the place is dark'}`, suggest: `${lampsHow(P)}, glowing signs or screens at the kiosks` });
  else if (F.cells) {
    let dark = 0, n = 0;
    const step = Math.max(1, Math.round(F.cells / 3000));
    for (let q = 0, s = 0; q < F.nx * F.nz; q++) {
      if (Number.isNaN(F.floor[q]) || (s++ % step)) continue;
      const x = F.x0 + ((q % F.nx) + 0.5) * F.c, z = F.z0 + (Math.floor(q / F.nx) + 0.5) * F.c;
      n++; if (!lights.some(([a, b]) => Math.hypot(a - x, b - z) < 12 * upm)) dark++;
    }
    if (n && dark / n > 0.4) out.push({ check: 'hierarchy', kind: 'dark_corners', key: 'hierarchy|dark_corners', severity: night ? 'warning' : 'info', message: `${lights.length} light source${lights.length === 1 ? '' : 's'}, but ${pc(dark / n)} of the floor is more than 12 m from any`, suggest: `spread the lamps: one every 8-12 m along ${lane(P)} and one at each seating group` });
  }
  // dressing at human scale: seating, lights, props (plants count above); none of them = architecture or a test deck
  const SEAT = /bench|seat|sofa|couch/i, PROP = /kiosk|stall|booth|sign|info|planter|crate|bin|bollard|table|totem|fountain/i;
  // (E5: a placed thing counts at a human size only: what its name claims at the size of that thing, else 25 cm or more)
  const human = (x) => x.real !== false && Math.max(x.h, x.w, x.d) >= 0.25;
  const seats = P.rp.seats > 0 || P.near.some((x) => human(x) && (x.sc?.[0] === 'bench' || x.md.seat)) || P.scat.some((sc) => sc.models.some((m) => SEAT.test(m)));
  const props = P.rp.props || P.near.some((x) => human(x) && (x.kind === 'prop' || (x.sc && PROP.test(x.sc[0])) || PROP.test(x.model))) || P.scat.some((sc) => sc.kind !== 'vegetation' && sc.models.some((m) => PROP.test(m)));
  const missing = [!seats && 'seating', !lights.length && 'lights', !props && 'props (kiosks, signs, planters)'].filter(Boolean);
  P.measures.dressing = 3 - missing.length + (veg ? 1 : 0);
  if (!seats && !props && !lights.length && !veg) out.push({ check: 'hierarchy', kind: 'undressed', key: 'hierarchy|undressed', severity: 'error', weight: 30, message: 'nothing at human scale: no seating, plants, lights or props. This is architecture or a test deck, not a place yet', suggest: `dress it in layers: planting and railings along ${lane(P)}, benches facing a tree or a view, lamps every 8-12 m, a kiosk with a sign${landClause(P)}` });
  else if (missing.length) out.push({ check: 'hierarchy', kind: 'dressing', key: 'hierarchy|dressing', severity: 'warning', weight: 4 * missing.length, message: `no ${missing.join(', no ')}: people need somewhere to sit and light to see by`, suggest: `${!seats ? `benches in pairs facing a tree or a view${hasPaths(P) ? ', beside the main path' : P.solo ? ' (planter_bed parts with bench:true, or box parts named bench: 1.6 x 0.45 x 0.5 m)' : ''}` : ''}${!seats && missing.length > 1 ? '; ' : ''}${!lights.length ? lampsHow(P) : ''}${missing.includes('props (kiosks, signs, planters)') ? '; a kiosk with a sign near an entrance' : ''}` });
  // variety: how many kinds of things dress the place (a plant's variants are one kind); a rich place has six or more
  const kinds = [...new Set([...P.near.filter((x) => !['ground', 'deck', 'backdrop', 'figure'].includes(x.kind)).map((x) => x.model), ...P.scat.flatMap((sc) => sc.models)].filter(Boolean).map((m) => m.replace(/\.v\d+$/, '')).concat([...P.rp.kinds]))].sort();
  P.measures.kinds = kinds.length;
  if (kinds.length && kinds.length < 6) out.push({ check: 'hierarchy', kind: 'variety', key: 'hierarchy|variety', severity: 'warning', weight: 3 * (6 - kinds.length), message: `few kinds of things: ${kinds.length} (${names(kinds, 4)}); a dense, layered place mixes six or more`, suggest: 'add what is missing at hand and eye height: flowers and shrubs under the trees, planters, signs, lamps, a kiosk, railings along the edges' });
  return out;
}

// ---------- palette budget ----------
/** Colour areas (m2) across the place: [{hex, area, plant, glass, emissive, models:Map(model -> area)}], biggest first. */
export function colourAreas(P) {
  const { S, upm } = P, acc = new Map();
  const add = (md, s2, model, n = 1) => {
    for (const [hex, c] of md.colours) {
      const a = (c.area * s2 * n) / (upm * upm);
      const e = acc.get(hex) || { hex, area: 0, plant: false, glass: false, emissive: false, models: new Map() };
      e.area += a; e.plant ||= c.plant; e.glass ||= c.glass; e.emissive ||= c.emissive; e.models.set(model, (e.models.get(model) || 0) + a);
      acc.set(hex, e);
    }
  };
  const det = (M) => Math.abs(M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8]));
  for (const x of P.near) if (x.kind !== 'backdrop') add(x.md, det(x.o.M) ** (2 / 3), x.model);
  for (const sc of P.scat) for (const q of sc.s.inst) add(P.mdOf(q.model), det(q.M) ** (2 / 3), q.model);
  if (P.root && P.root.md) add(P.root.md, 1, 'root parts');
  return [...acc.values()].sort((a, b) => b.area - a.area || (a.hex < b.hex ? -1 : 1));
}
const topModels = (e, n = 2) => [...e.models].sort((a, b) => b[1] - a[1]).slice(0, n).map(([m0]) => m0);
export function palette(P, style = null) {
  const out = [];
  const cols = colourAreas(P);
  const paint = cols.filter((c) => !c.plant && !c.glass && !c.emissive);
  const total = paint.reduce((s, c) => s + c.area, 0);
  if (!total) return out;
  if (style) {
    // the project budget: role shares from G1's placeColour, accent within accent_share, detail roles under their caps
    const roles = {};
    let off = 0;
    const offs = [];
    for (const c of paint) { const pl = placeColour(style, c.hex, null, null, { plants: true }); if (pl.variant) roles[pl.role] = (roles[pl.role] || 0) + c.area; else if (pl.dE > 25) { off += c.area; offs.push({ c, pl }); } else roles[pl.role] = (roles[pl.role] || 0) + c.area; }
    const share = (r) => (roles[r] || 0) / total, [amin, amax] = style.accent_share || [0.01, 0.15];
    P.measures.palette = { base: r2(share('base')), secondary: r2(share('secondary')), accent: r2(share('accent')), off: r2(off / total) };
    if (off / total > 0.15) out.push({ check: 'palette', kind: 'off_palette', key: 'palette|off_palette', severity: 'warning', message: `${pc(off / total)} of the painted area is off the project palette: ${offs.slice(0, 3).map(({ c, pl }) => `${c.hex} ${pc(c.area / total)} on ${names(topModels(c), 2)} (nearest @${pl.role})`).join('; ')}`, suggest: `critique those models (art_asset {action:"critique", name:"${topModels(offs[0].c, 1)[0]}"}) for verified role colour fixes` });
    if (share('accent') < amin) out.push({ check: 'palette', kind: 'accent_missing', key: 'palette|accent_missing', severity: 'warning', message: `the accent ${style.roles.accent} covers ${pc(share('accent'))} of the place (project ${pc(amin)}-${pc(amax)})`, suggest: 'accent the small things people look at: kiosk trim, signs, a stripe on the canopy edge (color:"@accent" on those parts)' });
    else if (share('accent') > amax) out.push({ check: 'palette', kind: 'accent_overused', key: 'palette|accent_overused', severity: 'warning', message: `the accent covers ${pc(share('accent'))} (project at most ${pc(amax)}): it no longer marks anything`, suggest: 'repaint the largest accent surfaces @base or @secondary' });
    const caps = roleCaps('structure');
    for (const [r, cap] of Object.entries(caps)) if (share(r) > cap) out.push({ check: 'palette', kind: 'role_use', key: `palette|role_use|${r}`, severity: 'info', message: `@${r} covers ${pc(share(r))} of the place (a detail role: ${pc(cap)} at most)`, suggest: `large calm surfaces are @base and @secondary` });
    if (share('base') < 0.25) out.push({ check: 'palette', kind: 'no_dominant', key: 'palette|no_dominant', severity: 'info', message: `@base covers ${pc(share('base'))}: the main colour does not lead`, suggest: 'decks, walls and roofs in @base' });
    return out;
  }
  // neutral rule: one dominant, one secondary, a small accent (clusters of colours within dE 18)
  const clusters = [];
  for (const c of paint) {
    const k0 = clusters.find((k) => deltaE(k.hex, c.hex) <= 18);
    if (k0) { k0.area += c.area; k0.members.push(c); } else clusters.push({ hex: c.hex, area: c.area, members: [c] });
  }
  clusters.sort((a, b) => b.area - a.area);
  const sh = (k) => k.area / total;
  const accent = clusters.filter((k) => lchOf(k.hex)[1] >= 35 && sh(k) <= 0.15 && sh(k) >= 0.003);
  const big = clusters.filter((k) => sh(k) >= 0.04);
  P.measures.palette = { dominant: clusters[0].hex, dominant_share: r2(sh(clusters[0])), colours: big.length, accent: accent[0]?.hex ?? null };
  if (sh(clusters[0]) < 0.3) out.push({ check: 'palette', kind: 'no_dominant', key: 'palette|no_dominant', severity: 'warning', message: `no dominant colour: the largest (${clusters[0].hex}) covers ${pc(sh(clusters[0]))}; ${big.length} colours over 4% each`, suggest: 'pick one main colour for decks, walls and roofs (a warm white) and one secondary (a graphite or teal); keep the rest small' });
  if (big.length > 5) out.push({ check: 'palette', kind: 'busy', key: 'palette|busy', severity: 'warning', message: `${big.length} colours cover over 4% each (${big.slice(0, 6).map((k) => `${k.hex} ${pc(sh(k))}`).join(', ')}): a busy palette`, suggest: `repaint the smaller ones toward the main two (${clusters[0].hex}, ${clusters[1].hex}): ${names(big.slice(2).flatMap((k) => topModels(k.members[0], 1)), 3)}` });
  if (!accent.length) out.push({ check: 'palette', kind: 'no_accent', key: 'palette|no_accent', severity: 'info', message: 'no accent: no small saturated colour marks the places to look at', suggest: 'a small accent (orange or teal) on signs, kiosk trim, the canopy edge: 1-15% of the place' });
  // (a lawn or a hedge green is not loud paint: natural greens, hue 100-160, are left out)
  const loud = clusters.filter((k) => { const [, C, h] = lchOf(k.hex); return C >= 45 && sh(k) > 0.2 && !(h >= 100 && h <= 160); });
  if (loud.length) out.push({ check: 'palette', kind: 'accent_overused', key: 'palette|accent_overused', severity: 'warning', message: `a saturated colour covers ${pc(sh(loud[0]))} (${loud[0].hex} on ${names(topModels(loud[0].members[0]), 2)}): too loud for a main colour`, suggest: 'large surfaces in calm colours; saturated colour on small parts' });
  return out;
}
