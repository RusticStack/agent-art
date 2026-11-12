// Buildings from drawings (B1). blueprint.buildings = {"<id>": Building}: stacked tiers (a footprint per storey range:
// setbacks, cantilevers, terraces), facades drawn as elevations on footprint edges (window bays, mullions, spandrels,
// balconies, canopies, doors, signs, vents: ordinary blueprint paths with stamps and repeat, built as real bevelled
// geometry by src/arch/facade.js), roofs (flat with parapet and roof kit, gable, hip, curved shell, dome), columns and
// arcades, and a far version (same silhouette, the facades painted onto one decal per wall) for skylines.
import { expandPts, area2, selfCrossings, inside, strokeLine, materialFields, MATERIALS } from '../model/blueprint.js';
import { offsetOutline } from '../place/plan.js';
import { chainOf, chainPoint, elevationParts, placePart, clipU, edgeDist, r4 } from './facade.js';
import { kitParts } from './kit.js';
import { footprintRoof, isRect } from './roofs.js';
import { curveChain } from './curvechain.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const ID_RE = /^[a-z][a-z0-9_]*$/;
/** Default colours of the architecture roles (override any with blueprint.materials). */
export const ARCH_MATERIALS = {
  wall: '#d9dcdf', frame: '#3a4048', slab: '#b9bec4', roof: '#8d939a', trim: '#eceeef', interior: '#2a2e35',
  floor: '#6d737b', ceiling: '#cfd3d8', panel: '#aeb4bb', rib: '#8a9098', cushion: '#3b4048',
  screen: { color: '#58d8ff', emissive: 4 }, lamp: { color: '#fff4dc', emissive: 6 }, glow: { color: '#ff9a3c', emissive: 5 },
};
export const archMats = (bp) => ({ ...ARCH_MATERIALS, ...(bp?.materials ?? {}) });
export const ROOF_KINDS = ['flat', 'gable', 'hip', 'shell', 'dome', 'none'];
export const PARAPETS = ['solid', 'glass', 'rail', 'none'];
const posNum = (v, d, where) => { const x = v ?? d; if (!fin(x) || x <= 0) throw new Error(`${where} must be a number > 0 (metres)`); return x; };

/** An inset outline turned inside out (an edge runs against its original): the inset was too big. */
function flipped(P0, Q) {
  const P = area2(P0) < 0 ? P0.slice().reverse() : P0;
  return P.some((a, i) => { const b = P[(i + 1) % P.length], c = Q[i], d = Q[(i + 1) % Q.length]; return (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]) <= 0; });
}
function footprint(v, where, at) {
  const P = expandPts(v, where).map(([x, z]) => [x + at[0], z + at[1]]);
  if (P.length < 3) throw new Error(`${where}: a footprint needs 3 or more [x, z] points`);
  if (selfCrossings(P, 1).length) throw new Error(`${where}: the outline crosses itself; reorder the points`);
  if (Math.abs(area2(P)) < 0.01) throw new Error(`${where}: the outline has no area`);
  return P;
}
function normRoof(r, where, top) {
  const R = r === undefined ? (top ? { kind: 'flat' } : { kind: 'flat', parapet: { style: 'glass', h: 1.0 } }) : typeof r === 'string' ? { kind: r } : r;
  if (!R || typeof R !== 'object' || !ROOF_KINDS.includes(R.kind ?? 'flat')) throw new Error(`${where}: roof must be {kind: ${ROOF_KINDS.join('|')}, ..} (flat: parapet?, kit?; gable / hip: pitch? deg, overhang?, ridge?:"long"|"short"; shell: rise?, segments?; dome: rise?, segments?)`);
  const kind = R.kind ?? 'flat';
  const pa = R.parapet === undefined ? { style: kind === 'flat' ? 'solid' : 'none' } : R.parapet === false ? { style: 'none' } : typeof R.parapet === 'string' ? { style: R.parapet } : R.parapet;
  if (!PARAPETS.includes(pa.style ?? 'solid')) throw new Error(`${where}: parapet style must be ${PARAPETS.join(', ')}`);
  const pitch = R.pitch ?? 30;
  if (!fin(pitch) || pitch <= 0 || pitch >= 75) throw new Error(`${where}: pitch must be 1..74 degrees`);
  return { kind, parapet: { style: pa.style ?? 'solid', h: pa.h ?? (pa.style === 'solid' || pa.style === undefined ? 0.6 : 1.05), material: pa.material }, pitch, overhang: R.overhang ?? 0.4, ridge: R.ridge ?? 'long', rise: R.rise, segments: R.segments, t: R.t ?? 0.18, material: R.material ?? 'roof', kit: R.kit ?? [], ...(R.gables !== undefined ? { gables: R.gables } : {}) };
}
/** Normalised building. Throws with the fix. */
export function normBuilding(id, b) {
  const where = `buildings.${id}`;
  if (!ID_RE.test(id)) throw new Error(`${where}: building ids are snake_case`);
  if (!b || typeof b !== 'object') throw new Error(`${where} must be {tiers:[{pts, storeys}], facades?, roof?} (art_help {topic:"3d", section:"building"})`);
  const at = b.at ?? [0, 0];
  if (!Array.isArray(at) || !fin(at[0]) || !fin(at[1])) throw new Error(`${where}.at must be [x, z] (metres)`);
  const storey = posNum(b.storey, 3.5, `${where}.storey`), wall_t = posNum(b.wall_t, 0.3, `${where}.wall_t`);
  const list = b.tiers ?? (b.pts ? [{ pts: b.pts, storeys: b.storeys, h: b.h }] : null);
  if (!Array.isArray(list) || !list.length) throw new Error(`${where}: give tiers:[{pts:[[x,z],..], storeys:n | h}] (bottom first; a tier with inset:d instead of pts is the one below pulled in by d)`);
  const base = fin(b.base) ? b.base : 0;
  let y = base, prev = null;
  const tiers = list.map((t, i) => {
    const w = `${where}.tiers[${i}]`;
    if (!t || typeof t !== 'object') throw new Error(`${w} must be {pts | inset, storeys | h}`);
    let pts;
    if (t.pts) pts = footprint(t.pts, `${w}.pts`, at);
    else if (fin(t.inset) && prev) { pts = offsetOutline(prev, -t.inset); if (Math.abs(area2(pts)) < 0.5 || flipped(prev, pts) || selfCrossings(pts, 1).length || !pts.every((p) => inside(p, prev))) throw new Error(`${w}: inset ${t.inset} m leaves no footprint; make it smaller`); }
    else throw new Error(`${w}: give pts:[[x,z],..] or inset:d (metres in from the tier below)`);
    if (Array.isArray(t.offset)) pts = pts.map(([x, z]) => [x + t.offset[0], z + t.offset[1]]);
    prev = pts;
    const storeys = t.storeys ?? (fin(t.h) ? Math.max(1, Math.round(t.h / storey)) : 1);
    if (!Number.isInteger(storeys) || storeys < 1 || storeys > 200) throw new Error(`${w}: storeys must be a whole number 1..200`);
    const h = fin(t.h) ? t.h : storeys * (t.storey ?? storey);
    if (!(h > 0)) throw new Error(`${w}: h must be > 0 metres`);
    const y0 = y; y += h;
    return { i, id: t.id ?? `t${i}`, pts, storeys, sh: h / storeys, h, y0, y1: y, material: t.material ?? b.material ?? 'wall', roof: normRoof(t.roof ?? (i === list.length - 1 ? b.roof : undefined), `${w}.roof`, i === list.length - 1), core: t.core ?? b.core ?? true, slabs: t.slabs ?? b.slabs ?? true };
  });
  const facades = (Array.isArray(b.facades) ? b.facades : Object.entries(b.facades ?? {}).map(([fid, f]) => ({ id: fid, ...f }))).map((f, k) => {
    const w = `${where}.facades[${k}]`;
    if (!f || typeof f !== 'object' || !Array.isArray(f.paths)) throw new Error(`${w} must be {tier?, edges?:[i0,i1], paths:[..elevation paths..], per_storey?}`);
    const ti = typeof f.tier === 'string' ? tiers.findIndex((t) => t.id === f.tier) : f.tier ?? 0;
    if (!tiers[ti]) throw new Error(`${w}: tier ${JSON.stringify(f.tier)} is not one of the ${tiers.length} tiers (index or id)`);
    const n = tiers[ti].pts.length;
    if (f.edges !== undefined && (!Array.isArray(f.edges) || f.edges.length !== 2 || !f.edges.every((e) => Number.isInteger(e) && e >= 0 && e < n))) throw new Error(`${w}: edges must be [i0, i1] (edge i runs from footprint point i to i+1; 0..${n - 1}; i1 may wrap past the end)`);
    const fid = f.id ?? `f${k}`;
    if (!ID_RE.test(fid)) throw new Error(`${w}: id must be snake_case`);
    return { id: fid, tier: ti, edges: f.edges ?? null, paths: f.paths, per_storey: !!f.per_storey, depth: f.depth, groups: f.groups, segments: f.segments, curve: f.curve };
  });
  const columns = (b.columns ?? []).map((c, k) => {
    const w = `${where}.columns[${k}]`;
    if (!c || typeof c !== 'object' || (!Array.isArray(c.at) && !c.along)) throw new Error(`${w} must be {at:[[x,z],..] | along:{tier?, edges?, every, offset?}, r?, h?, shape?:"round"|"square", beam?}`);
    return { ...c, r: c.r ?? 0.22, shape: c.shape ?? 'round' };
  });
  return { id, at, storey, wall_t, base, tiers, facades, columns, glass: b.glass ?? true, lod: b.lod, curve: b.curve, segments: b.segments };
}

/** Problems of a building (soft checks, each with the fix). */
export function checkBuilding(B) {
  const out = [];
  B.tiers.forEach((t, i) => {
    if (i > 0) {
      const below = B.tiers[i - 1].pts, outside = t.pts.filter((p) => !inside(p, below) && edgeDist(p, below) > 0.05).length;
      if (outside) out.push(`building "${B.id}" tier ${i}: ${outside} corner(s) stand past the tier below (a cantilever); fine if meant, else inset the tier`);
    }
  });
  return out;
}

const plateXZ = (pts, y, t, fields, extra = {}) => ({ type: 'plate', plane: 'xz', points: pts.map((p) => [r4(p[0]), r4(p[1])]), t: r4(t), grow: extra.down ? 'in' : 'out', at: [0, r4(y), 0], ...fields, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'down')) });
/** A plate from 3D points with its face toward `toward`. */
const plate3 = (pts, t, toward, fields, extra = {}) => ({ type: 'plate', points: pts.map((p) => p.map(r4)), t: r4(t), grow: 'out', toward, ...fields, ...extra });

/** Pitched / shell / dome roof parts over a tier (the footprint's box along its first edge). */
function roofParts(B, t, mats) {
  const R = t.roof, out = [], F = materialFields(R.material, mats);
  if (R.kind === 'flat' || R.kind === 'none') return out;
  if (R.kind !== 'dome' && (!isRect(t.pts) || R.gables !== undefined)) { const fr = footprintRoof(`${B.id}_${t.id}`, t, R, mats, B.wall_t); if (fr) return fr.parts; } // T3 (B4): any footprint
  const P = t.pts, e = [P[1][0] - P[0][0], P[1][1] - P[0][1]], el = Math.hypot(...e), ax = [e[0] / el, e[1] / el], cr = [-ax[1], ax[0]];
  const al = P.map((p) => p[0] * ax[0] + p[1] * ax[1]), ac = P.map((p) => p[0] * cr[0] + p[1] * cr[1]);
  let [a0, a1, c0, c1] = [Math.min(...al), Math.max(...al), Math.min(...ac), Math.max(...ac)];
  let A = ax, C = cr;
  if ((R.ridge === 'long') !== (a1 - a0 >= c1 - c0)) { [A, C] = [cr, ax]; [a0, a1, c0, c1] = [c0, c1, a0, a1]; }
  const W = (p, h) => [A[0] * p[0] + C[0] * p[1], h, A[1] * p[0] + C[1] * p[1]]; // (along, across) -> world
  const y = t.y1, o = R.overhang, cm = (c0 + c1) / 2, half = (c1 - c0) / 2;
  if (R.kind === 'gable' || R.kind === 'hip') {
    const rise = Math.tan((R.pitch * Math.PI) / 180) * half, drop = Math.tan((R.pitch * Math.PI) / 180) * o;
    const hipIn = R.kind === 'hip' ? Math.min(half, (a1 - a0) / 2) : 0;
    const r0 = [a0 + hipIn - (R.kind === 'gable' ? o : 0), cm], r1 = [a1 - hipIn + (R.kind === 'gable' ? o : 0), cm];
    const eA = R.kind === 'gable' ? [a0 - o, a1 + o] : [a0 - o, a1 + o];
    for (const s of [-1, 1]) {
      const ce = cm + s * (half + o);
      const quad = [W([eA[0], ce], y - drop), W([eA[1], ce], y - drop), W(r1, y + rise), W(r0, y + rise)];
      out.push(plate3(quad, R.t, [s * C[0], 1, s * C[1]], F, { id: `${B.id}_${t.id}_roof_${s < 0 ? 'a' : 'b'}`, hard: true }));
    }
    if (R.kind === 'hip') for (const s of [-1, 1]) {
      const ea = s < 0 ? eA[0] : eA[1], tri = [W([ea, cm - half - o], y - drop), W([ea, cm + half + o], y - drop), W(s < 0 ? r0 : r1, y + rise)];
      out.push(plate3(tri, R.t, [s * A[0], 1, s * A[1]], F, { id: `${B.id}_${t.id}_roof_${s < 0 ? 'c' : 'd'}`, hard: true }));
    } else for (const s of [-1, 1]) { // gable end walls
      const ea = s < 0 ? a0 : a1, tri = [W([ea, c0], y), W([ea, c1], y), W([ea, cm], y + rise)];
      out.push(plate3(tri, B.wall_t, [-s * A[0], 0, -s * A[1]], materialFields(t.material, mats), { id: `${B.id}_${t.id}_gable_${s < 0 ? 'a' : 'b'}` }));
    }
    return out;
  }
  if (R.kind === 'shell') { // a barrel vault: faceted plates over the box, ends closed
    const n = Math.max(3, Math.min(24, R.segments ?? 8)), rise = R.rise ?? half * 0.6;
    const arc = Array.from({ length: n + 1 }, (_, k) => { const s = k / n; return [c0 - o + (c1 - c0 + 2 * o) * s, y + rise * (1 - (2 * s - 1) ** 2)]; });
    for (let k = 0; k < n; k++) {
      const [ca, ya] = arc[k], [cb, yb] = arc[k + 1], q = [W([a0 - o, ca], ya), W([a1 + o, ca], ya), W([a1 + o, cb], yb), W([a0 - o, cb], yb)];
      const nx = -(yb - ya), ny = cb - ca;
      out.push(plate3(q, R.t, [nx * C[0], ny, nx * C[1]], F, { id: `${B.id}_${t.id}_shell${k}`, hard: true }));
    }
    for (const [s, ea] of [[-1, a0], [1, a1]]) {
      const top = Array.from({ length: n + 1 }, (_, k) => { const c = c0 + ((c1 - c0) * k) / n; return W([ea, c], y + rise * (1 - ((c - cm) / (half + o)) ** 2) - R.t); });
      out.push(plate3([W([ea, c0], y), ...top, W([ea, c1], y)].filter((p, i, L) => i === 0 || Math.hypot(p[0] - L[i - 1][0], p[1] - L[i - 1][1], p[2] - L[i - 1][2]) > 1e-6), B.wall_t, [-s * A[0], 0, -s * A[1]], materialFields(t.material, mats), { id: `${B.id}_${t.id}_shell_end${s < 0 ? 'a' : 'b'}` }));
    }
    return out;
  }
  // dome: a revolved quarter ellipse over the footprint's circle
  const cx = P.reduce((s, p) => s + p[0], 0) / P.length, cz = P.reduce((s, p) => s + p[1], 0) / P.length;
  const r = Math.max(...P.map((p) => Math.hypot(p[0] - cx, p[1] - cz))), rise = R.rise ?? r * 0.7, n = 8;
  const prof = [[0, rise + R.t], ...Array.from({ length: n + 1 }, (_, k) => { const a = (k / n) * Math.PI / 2; return [r * Math.sin(a), rise * Math.cos(a)]; }).slice(1).map(([rr, yy]) => [r4(rr), r4(yy)]), [r4(r + R.t * 0.5), 0], [0, 0]];
  out.push({ type: 'revolve', id: `${B.id}_${t.id}_dome`, profile: prof, segments: R.segments ?? 24, smooth: false, normals: 'flat', at: [r4(cx), r4(y), r4(cz)], ...F });
  return out;
}

/** The chains of one tier: drawn facades first, then plain walls on the edges no facade covers. */
export function tierChains(B, t) {
  const n = t.pts.length, covered = new Set(), out = [];
  for (const f of B.facades.filter((q) => q.tier === t.i)) {
    if (!f.edges) { for (let i = 0; i < n; i++) covered.add(i); } else for (let i = f.edges[0]; ; i = (i + 1) % n) { covered.add(i); if (i === f.edges[1]) break; }
    out.push({ f, chain: chainOf(t.pts, { edges: f.edges ?? undefined }) });
  }
  if (!covered.size) { out.push({ f: null, chain: chainOf(t.pts) }); return out; }
  const s = [...covered][0];
  let run = null;
  for (let k = 1; k <= n; k++) { // runs of uncovered edges, walking once round from a covered one
    const j = (s + k) % n;
    if (!covered.has(j)) { run = run ? [run[0], j] : [j, j]; continue; }
    if (run) { out.push({ f: null, chain: chainOf(t.pts, { edges: run }) }); run = null; }
  }
  return out;
}

/** Every part of one building (metres). far:true = the skyline version. -> {parts, counts, notes} */
export function buildingParts(B, bp, { far = false, idPrefix = '' } = {}) {
  const mats = archMats(bp), parts = [], notes = [], counts = { tiers: B.tiers.length, facades: 0, holes: 0, booleans: 0, decals: 0, kit: 0, columns: 0 };
  const pid = `${idPrefix}${B.id}`, t = B.wall_t;
  for (const T of B.tiers) {
    const above = B.tiers[T.i + 1];
    const R = T.roof, flatTop = R.kind === 'flat' || R.kind === 'none', pa = flatTop ? R.parapet : { style: 'none', h: 0 };
    const covered = (g) => above && (() => { const m = [(g.A[0] + g.B[0]) / 2, (g.A[1] + g.B[1]) / 2]; return inside(m, above.pts) || edgeDist(m, above.pts) < t; })();
    if (far) {
      parts.push(plateXZ(T.pts, T.y0, T.h, materialFields(T.material, mats), { id: `${pid}_${T.id}_mass`, chamfer: 0 }));
      if (flatTop && pa.style === 'solid') parts.push(plateXZ(T.pts, T.y1, pa.h, materialFields(T.material, mats), { id: `${pid}_${T.id}_parapet`, holes: [offsetOutline(T.pts, -t).map((p) => p.map(r4))] }));
    } else {
      // floor slabs (the roof slab spans the whole footprint) and a dark core behind the glass
      if (T.slabs) for (let f = T.i === 0 ? 0 : 1; f <= T.storeys; f++) {
        const top = f === T.storeys, pts = top ? T.pts : offsetOutline(T.pts, -t * 0.98);
        parts.push(plateXZ(pts, T.y0 + f * T.sh, top ? 0.3 : 0.25, materialFields(top ? 'slab' : 'slab', mats), { id: `${pid}_${T.id}_slab${f}`, down: true }));
      }
      if (T.core) { const c = offsetOutline(T.pts, -Math.min(3, t + 2.4)); if (Math.abs(area2(c)) > 1 && !selfCrossings(c, 1).length && c.every((p) => inside(p, T.pts))) parts.push(plateXZ(c, T.y0 + 0.01, T.h - 0.32, materialFields('interior', mats), { id: `${pid}_${T.id}_core` })); }
    }
    for (const { f, chain: ch0 } of tierChains(B, T)) {
      const chain = far || B.curve === false || f?.curve === false ? ch0 : curveChain(ch0, { segments: f?.segments ?? B.segments }); // T3 (B5)
      const fid = f ? `${pid}_${f.id}` : `${pid}_${T.id}_w${parts.length}`;
      if (far) { parts.push(...farFacade(B, T, f, chain, fid, mats, bp)); counts.facades += f ? 1 : 0; continue; }
      const wallH = T.h + (pa.style === 'solid' ? pa.h : 0);
      const extra = (g, k) => {
        const e0 = g.ext0 ? t : 0, e1 = g.ext1 ? t : 0, out = [{ id: `wall${k}`, pts: [[g.s0 - e0, 0], [g.s1 + e1, 0], [g.s1 + e1, wallH], [g.s0 - e0, wallH]], depth: [-t, 0], material: T.material, layer: -5 }];
        if (!flatTop || covered(g) || pa.style === 'none') return out;
        if (pa.style === 'solid') out.push({ id: `coping${k}`, pts: [[g.s0 - e0, wallH], [g.s1 + e1, wallH], [g.s1 + e1, wallH + 0.06], [g.s0 - e0, wallH + 0.06]], depth: [-t - 0.03, 0.03], material: pa.material ?? 'trim', layer: -5, bevel: 0.01 });
        else {
          if (pa.style === 'glass') out.push({ id: `parapet${k}`, pts: [[g.s0, T.h], [g.s1, T.h], [g.s1, T.h + pa.h - 0.05], [g.s0, T.h + pa.h - 0.05]], depth: [-t / 2 - 0.01, -t / 2 + 0.01], material: 'glass', layer: -5 });
          else for (let u = g.s0 + 0.06, j = 0; u < g.s1 - 0.05; u += 1.2, j++) out.push({ id: `post${k}_${j}`, pts: [[u - 0.03, T.h], [u + 0.03, T.h], [u + 0.03, T.h + pa.h], [u - 0.03, T.h + pa.h]], depth: [-t / 2 - 0.03, -t / 2 + 0.03], material: pa.material ?? 'frame', layer: -5 });
          out.push({ id: `rail${k}`, pts: [[g.s0, T.h + pa.h - 0.05], [g.s1, T.h + pa.h - 0.05], [g.s1, T.h + pa.h], [g.s0, T.h + pa.h]], depth: [-t / 2 - 0.03, -t / 2 + 0.03], material: pa.material ?? 'frame', layer: -5, bevel: 0.01 });
        }
        return out;
      };
      const r = elevationParts({ id: fid, paths: f ? f.paths : [], stamps: bp.stamps, materials: mats, chain, base: T.y0, depth: f?.depth, extra, wall_t: t, groups: f?.groups, glass: B.glass ? { depth: [-t / 2 - 0.01, -t / 2 + 0.01] } : null, glass_on: (id) => /^wall\d+$/.test(id), per_storey: f?.per_storey ? { n: T.storeys, h: T.sh } : null });
      parts.push(...r.parts); notes.push(...r.notes);
      if (f) counts.facades++;
      counts.holes += r.counts.holes; counts.booleans += r.counts.booleans; counts.decals += r.counts.decals;
    }
    parts.push(...roofParts({ ...B, id: pid }, T, mats));
    if (!far && R.kit?.length) { const k = kitParts(R.kit, { y: T.y1, at: B.at, mats, prefix: `${pid}_${T.id}_kit`, where: `buildings.${B.id} roof kit` }); parts.push(...k.parts); counts.kit += k.count; }
  }
  if (!far) for (const [k, c] of B.columns.entries()) { const cp = columnParts(B, c, k, mats, pid); parts.push(...cp); counts.columns += cp.filter((p) => /_c\d+$/.test(p.id ?? '')).length; }
  return { parts, counts, notes };
}

/** Columns at points or along tier edges; beam:true (or {w, h}) ties their tops (an arcade). */
function columnParts(B, c, k, mats, pid) {
  const T0 = B.tiers[c.along?.tier ?? 0] ?? B.tiers[0], h = c.h ?? T0.h, base = fin(c.base) ? c.base : T0.y0, out = [];
  let spots;
  if (Array.isArray(c.at)) spots = c.at.map(([x, z]) => [x + B.at[0], z + B.at[1]]);
  else {
    const ch = chainOf(T0.pts, { edges: c.along.edges }), every = c.along.every ?? 3, off = c.along.offset ?? 0;
    const n = Math.max(2, Math.round(ch.length / every) + (ch.closed ? 0 : 1)), step = ch.length / (ch.closed ? n : n - 1);
    spots = Array.from({ length: n }, (_, i) => { const p = chainPoint(ch, i * step, 0, off); return [p[0], p[2]]; });
  }
  const F = materialFields(c.material ?? 'trim', mats);
  spots.forEach(([x, z], i) => {
    if (c.shape === 'square') out.push(plateXZ([[x - c.r, z - c.r], [x + c.r, z - c.r], [x + c.r, z + c.r], [x - c.r, z + c.r]], base, h, F, { id: `${pid}_col${k}_c${i}`, chamfer: c.r * 0.12 }));
    else out.push({ type: 'cylinder', id: `${pid}_col${k}_c${i}`, r: c.r, h: r4(h), segments: c.segments ?? 16, at: [r4(x), r4(base + h / 2), r4(z)], ...F });
    if (c.plinth !== false) out.push(plateXZ([[x - c.r * 1.4, z - c.r * 1.4], [x + c.r * 1.4, z - c.r * 1.4], [x + c.r * 1.4, z + c.r * 1.4], [x - c.r * 1.4, z + c.r * 1.4]], base, Math.min(0.3, h * 0.06), F, { id: `${pid}_col${k}_p${i}`, chamfer: 0.02 }));
  });
  if (c.beam) {
    const bw = c.beam.w ?? c.r * 2.2, bh = c.beam.h ?? 0.5, line = Array.isArray(c.at) ? spots : [...spots, ...(c.along && chainOf(T0.pts, { edges: c.along.edges }).closed ? [spots[0]] : [])];
    for (let i = 0; i + 1 < line.length; i++) out.push(plateXZ(strokeLine([line[i], line[i + 1]], bw), base + h, bh, F, { id: `${pid}_col${k}_b${i}`, chamfer: 0.02 }));
  }
  return out;
}

/** The far facade: one decal quad per straight wall with the drawn elevation painted on it. */
function farFacade(B, T, f, chain, fid, mats, bp) {
  const out = [], wall = materialFields(T.material, mats).color;
  let paths = [];
  if (f) {
    const N = elevationPathsFlat(f, bp, mats, T);
    paths = N;
  }
  chain.segs.forEach((g, k) => {
    const len = g.s1 - g.s0, h = T.h, shapes = [{ pts: [[0, 0], [1, 0], [1, 1], [0, 1]], color: wall }];
    for (const p of paths) {
      const pts = clipU(p.pts, g.s0, g.s1);
      if (pts.length < 3 || Math.abs(area2(pts)) < 1e-6) continue;
      const col = p.op === 'cut' ? '#26313d' : p.color;
      shapes.push({ pts: pts.map(([u, v]) => [r4((u - g.s0) / len), r4(Math.max(0, Math.min(1, v / h)))]), color: col });
    }
    const W = Math.max(8, Math.min(1024, Math.round(len * 16))), H = Math.max(8, Math.min(1024, Math.round(h * 16)));
    out.push(placePart({ type: 'bp_decal', id: `${fid}_far${k}`, plane: 'xy', size: [r4(len), r4(h)], px: [W, H], shapes, text: [], at: [r4((g.s0 + g.s1) / 2), r4(h / 2), 0.02] }, g.yaw, [g.A[0] - g.d[0] * g.s0, T.y0, g.A[1] - g.d[1] * g.s0]));
  });
  return out;
}
import { normBlueprint } from '../model/blueprint.js';
function elevationPathsFlat(f, bp, mats, T) {
  const raw = f.paths.map((p) => (p && typeof p === 'object' && p.depth === undefined && !p.revolve ? { ...p, depth: [0, 0.06] } : p));
  let P = normBlueprint({ units: 'm', views: { front: { paths: raw } }, stamps: bp.stamps, materials: mats }).views.front.filter((p) => p.op === 'add' || p.op === 'cut');
  if (f.per_storey) P = Array.from({ length: T.storeys }, (_, s) => P.map((p) => ({ ...p, pts: p.pts.map(([u, v]) => [u, v + s * T.sh]) }))).flat();
  return P.map((p) => { let color = '#26313d'; try { const m = materialFields(p.material, mats); color = m.glass ? '#3d5566' : m.color; } catch { /* unknown role: dark */ } return { op: p.op, pts: p.pts, color }; });
}
export { MATERIALS };
