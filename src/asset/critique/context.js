// The context every critique check receives: the definition, the built mesh as a welded triangle
// soup, per-part triangle sets (world space: the build already applied every transform), lazy
// per-part BVHs and topology, a box index over parts, and the thresholds.
// model3d.js first: it loads the part registry (and kitparts.js) in its usual order
import { partMatrix, mirrorMatrices, arrayMatrices } from '../../model3d.js';
import { expandDef, ASSEMBLIES } from '../../kitparts.js';
import { soupOf, TriBVH, ekey, INSIDE_DIRS } from '../../meshkit.js';
import { inv3 } from './geom.js';

/** Thrown by ctx.tick() past the deadline: the check stops (evaluate reports it unfinished: budget). */
export class BudgetStop extends Error {
  constructor() { super('time budget'); this.budget = true; }
}

/**
 * Part types that are not solid shells: lights, markers, cards, decals, neon, holograms. They may
 * float, are not tested for volume overlap and need not be closed.
 */
export const NON_SOLID = new Set(['light', 'marker', 'fog_card', 'god_ray', 'decal', 'neon', 'holo']);
/** Single-sided or open by design (need not be closed). */
export const OPEN_OK = new Set([...NON_SOLID, 'plane', 'greeble', 'catwalk']);

/**
 * Source part (index in the stored definition) of every expanded part. Assemblies and on_hull
 * placements expand in place and in order, so each source part maps to a contiguous run; its length
 * comes from expanding that part alone (hulls kept for on_hull lookups). null when the counts do not
 * add up (labels then fall back to the expanded part).
 */
export function sourceMap(def0, def) {
  if (def === def0) return def.parts.map((_, i) => i);
  const hulls = def0.parts.map((p) => (p && p.type === 'hull' && !p.on_hull ? p : null));
  const nh = hulls.filter(Boolean).length;
  const out = [];
  try {
    def0.parts.forEach((p, i) => {
      if (!p) return;
      let n = 1;
      if (ASSEMBLIES[p.type] || p.on_hull) {
        const parts = hulls.map((h, j) => (j === i ? p : h));
        const e = expandDef({ ...def0, parts });
        n = e.parts.length - (nh - (hulls[i] ? 1 : 0));
      }
      for (let k = 0; k < n; k++) out.push(i);
    });
  } catch { return null; }
  return out.length === def.parts.length ? out : null;
}

/** Uniform grid over part boxes: parts whose (padded) box holds a point / meets a box. */
class BoxIndex {
  constructor(boxes, lo, hi, n = 16) {
    this.lo = lo; this.n = n; this.boxes = boxes;
    this.cs = [0, 1, 2].map((k) => Math.max((hi[k] - lo[k]) / n, 1e-9));
    this.cells = new Map();
    boxes.forEach((b, i) => {
      if (!b) return;
      const [a0, a1] = [this.cell(b.min), this.cell(b.max)];
      for (let x = a0[0]; x <= a1[0]; x++) for (let y = a0[1]; y <= a1[1]; y++) for (let z = a0[2]; z <= a1[2]; z++) {
        const k = (x * n + y) * n + z;
        const l = this.cells.get(k);
        if (l) l.push(i); else this.cells.set(k, [i]);
      }
    });
  }
  cell(p) { return [0, 1, 2].map((k) => Math.min(this.n - 1, Math.max(0, Math.floor((p[k] - this.lo[k]) / this.cs[k])))); }
  /** Part indices whose box, padded by pad, holds p. */
  at(p, pad = 0) {
    const c = this.cell(p), l = this.cells.get((c[0] * this.n + c[1]) * this.n + c[2]) || [];
    return l.filter((i) => { const b = this.boxes[i]; return [0, 1, 2].every((k) => p[k] >= b.min[k] - pad && p[k] <= b.max[k] + pad); });
  }
}

/**
 * Build the check context. def0 = the stored definition, built = buildModel output (mesh in model
 * space, every transform applied), spec = critiqueSpec thresholds (diag filled in here).
 */
export function critiqueContext(def0, built, spec, opts = {}) {
  const def = built.def ?? expandDef(def0);
  const mesh = built.mesh;
  // (inside the call's deadline: past it the weld stops, flagged budget, and no check starts)
  const S = soupOf(mesh, { deadline: Number.isFinite(opts.deadline) ? opts.deadline : Infinity });
  const nParts = def.parts.length;
  const lists = Array.from({ length: nParts }, () => []);
  const bparts = new Map((built.parts || []).map((r) => [r.i, r]));
  // a boolean cutter is consumed: the faces it leaves (hole walls, joined shells) belong to its target
  const owner = new Map();
  for (const r of built.parts || []) if (r.boolean) owner.set(r.i, r.boolean.target);
  const PI = new Int32Array(S.nt);
  let orphan = 0;
  for (let t = 0; t < S.nt; t++) {
    const raw = S.F[t].pi, pi = raw === undefined || raw === null ? -1 : owner.get(raw) ?? raw;
    PI[t] = lists[pi] ? pi : -1;
    if (PI[t] < 0) orphan++; else lists[pi].push(t);
  }
  const src = sourceMap(def0, def);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const parts = def.parts.map((p, i) => {
    const tris = Int32Array.from(lists[i]);
    let b = null;
    if (tris.length) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const t of tris) for (let c = 0; c < 3; c++) { const v = S.T[t * 3 + c] * 3; for (let k = 0; k < 3; k++) { const x = S.P[v + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; } }
      b = { min: mn, max: mx };
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], mn[k]); hi[k] = Math.max(hi[k], mx[k]); }
    }
    const rec = bparts.get(i) || {};
    const type = p?.type ?? '?';
    const s = src ? src[i] : null, sp = s !== null && s !== undefined ? def0.parts[s] : null;
    const fromAssembly = def !== def0 && sp && sp !== p && (ASSEMBLIES[sp.type] || sp.on_hull);
    const label = p?.name ?? (def === def0 ? i : sp && !fromAssembly ? (sp.name ?? s) : `${sp ? (sp.name ?? s) : '?'}/${type}#${i}`);
    return {
      i, p: p || {}, type, label, tris, bounds: b,
      // where a fix applies: the stored part (name or index), or its assembly
      target: fromAssembly ? null : (sp ? (sp.name ?? s) : (p?.name ?? i)),
      assembly: fromAssembly ? { part: sp.name ?? s, type: sp.type, ...(sp.on_hull ? { on_hull: true } : {}) } : null,
      // made by a kit assembly (landing_gear, turret, ...): its inside is the kit's business
      kit: fromAssembly && ASSEMBLIES[sp.type] ? { part: sp.name ?? s, type: sp.type } : null,
      src: s,
      consumed: !!rec.boolean, hidden: !!p?.hidden, merged: [],
      solid: !!tris.length && !rec.boolean && !NON_SOLID.has(type),
      seeThrough: !!(p && (p.glass || p.double_sided || (p.opacity !== undefined && Number(p.opacity) < 1) || (typeof p.material === 'string' && def?.materials?.[p.material]?.transmission))),
      _bvh: null, _matrix: undefined,
      get bvh() { if (!this._bvh) this._bvh = new TriBVH(S.P, S.T, this.tris); return this._bvh; },
      /** Placement matrix of the part (first copy; mirror / array copies are in the mesh). */
      get matrix() { if (this._matrix === undefined) { try { this._matrix = partMatrix(this.p, Number(def.grid ?? 32)); } catch { this._matrix = null; } } return this._matrix; },
    };
  });
  // cutters whose faces a part now holds (boolean target)
  for (const [c, t] of owner) if (parts[t]) parts[t].merged.push(c);
  const finite = lo.every(Number.isFinite);
  const diag = finite ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) : 0;
  // ---- pieces: one record per mirror / array copy of a part (a part without copies is one piece) ----
  const grid = Number(def.grid ?? 32), shift = built.shift || [0, 0, 0];
  const atKey = (p) => (p.transform && p.transform.translate !== undefined ? 'translate' : p.transform && p.transform.at !== undefined ? 'at' : null);
  const atOf = (p) => { const k = atKey(p), v = k ? p.transform[k] : p.at; return [0, 1, 2].map((j) => Number(v?.[j] ?? 0)); };
  const withAt = (p, at) => { const k = atKey(p); return k ? { ...p, transform: { ...p.transform, [k]: at } } : { ...p, at }; };
  /** Placement matrices of every copy of a part, as the build makes them (array, then mirror). */
  const copyMats = (p) => mirrorMatrices(p, arrayMatrices(p, partMatrix(p, grid), grid));
  const affInv = (M) => { const L = inv3([[M[0], M[1], M[2]], [M[4], M[5], M[6]], [M[8], M[9], M[10]]]); if (!L) return null; const t = [M[3], M[7], M[11]]; return [0, 1, 2].flatMap((r) => [...L[r], -(L[r][0] * t[0] + L[r][1] * t[1] + L[r][2] * t[2])]); };
  const affMul = (A, B) => [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + (c === 3 ? A[r * 4 + 3] : 0)));
  const affP = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
  const T = (v) => [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2]];
  /**
   * Split a part's triangles into its copies: the build adds copy after copy, so within each material
   * group a part's triangles are copies in order. Verified: copy k mapped back onto copy 0
   * (shift . M0 . Mk^-1 . shift^-1) must land on copy 0's triangles. null when it does not (booleans,
   * displacement, GPU instances...): the part is then one piece whose copies are not told apart.
   */
  const splitCopies = (q) => {
    const n = bparts.get(q.i)?.copies || 1;
    if (n < 2 || !q.tris.length) return null;
    let mats;
    try { mats = copyMats(q.p); } catch { return null; }
    if (mats.length !== n) return null;
    const byG = new Map();
    for (const t of q.tris) { const l = byG.get(S.G[t]); if (l) l.push(t); else byG.set(S.G[t], [t]); }
    const chunks = Array.from({ length: n }, () => []);
    for (const l of byG.values()) {
      if (l.length % n) return null;
      const m = l.length / n;
      for (let k = 0; k < n; k++) for (let x = k * m; x < (k + 1) * m; x++) chunks[k].push(l[x]);
    }
    const tol = 2e-3 + 1e-6 * diag;
    for (let k = 1; k < n; k++) {
      const ik = affInv(mats[k]);
      if (!ik) return null;
      const A = affMul(T(shift), affMul(mats[0], affMul(ik, T(shift.map((v) => -v)))));
      for (let r = 0; r < chunks[k].length; r++) {
        const t0 = chunks[0][r], tk = chunks[k][r];
        const V0 = [0, 1, 2].map((c) => ctx.point(S.T[t0 * 3 + c]));
        for (let c = 0; c < 3; c++) {
          const v = affP(A, ctx.point(S.T[tk * 3 + c]));
          if (!V0.some((w) => Math.abs(w[0] - v[0]) + Math.abs(w[1] - v[1]) + Math.abs(w[2] - v[2]) < tol)) return null;
        }
      }
    }
    return chunks.map((c) => Int32Array.from(c));
  };
  const boundsOf = (tris) => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const t of tris) for (let c = 0; c < 3; c++) { const v = S.T[t * 3 + c] * 3; for (let k = 0; k < 3; k++) { const x = S.P[v + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; } }
    return { min: mn, max: mx };
  };
  let pieceList = null, pieceIx = null;
  const buildPieces = () => {
    const list = [], ix = new Int32Array(S.nt).fill(-1), per = new Map();
    for (const q of parts) {
      ctx.tick();
      const mine = [];
      per.set(q, mine);
      if (!q.tris.length) continue;
      const split = splitCopies(q), n = bparts.get(q.i)?.copies || 1;
      (split || [q.tris]).forEach((tris, k) => {
        const pc = {
          id: list.length, q, k: split ? k : null, n, tris, bounds: split ? boundsOf(tris) : q.bounds, label: q.label,
          _bvh: null,
          get bvh() { if (!this._bvh) this._bvh = split ? new TriBVH(S.P, S.T, this.tris) : q.bvh; return this._bvh; },
        };
        for (const t of tris) ix[t] = pc.id;
        list.push(pc);
        mine.push(pc);
      });
    }
    // set only when complete (a budget stop leaves nothing half built)
    for (const [q, mine] of per) q.pieces = mine;
    pieceList = list; pieceIx = ix;
  };
  // ---- moves: how a stored parameter moves one copy of an expanded part ----
  /** World translation of copy k of expanded part i when the stored definition is d0 (null: not placeable). */
  const transOf = (d0, i, k) => {
    try {
      const dd = d0 === def0 ? def : expandDef(d0);
      if (!dd || dd.parts.length !== def.parts.length || !dd.parts[i]) return null;
      const M = copyMats(dd.parts[i])[k];
      return M ? [M[3], M[7], M[11]] : null;
    } catch { return null; }
  };
  /**
   * The stored edit that moves copy k of expanded part i by the world vector d: {target, patch, how}
   * | null. A plain part (or an assembly that made it) changes its at (transform.translate / at) by
   * J^-1 d, J measured by moving the stored at one unit along each axis and re-placing (mirror copies
   * move mirrored, radial copies rotated, assembly parts through the assembly frame); an on_hull part
   * changes its lift by the share of d along the hull normal. The patch is rounded to what the fix
   * text prints (0.001 px / 0.00001 m), so what is verified is what is emitted.
   */
  const moveSet = (i, k, d) => {
    const s = src ? src[i] : def === def0 ? i : null;
    const sp = s !== null && s !== undefined ? def0.parts[s] : null;
    if (!sp) return null;
    // a part without copies is copy 0; copies that were not told apart cannot be moved one by one
    if (k === null || k === undefined) { if ((bparts.get(i)?.copies || 1) > 1) return null; k = 0; }
    const r = (v) => Math.round(v * 1e3) / 1e3 || 0; // geometry units (px, or 1/32 m in smooth)
    const variant = (np) => ({ ...def0, parts: def0.parts.map((p, j) => (j === s ? np : p)) });
    const base = transOf(def0, i, k);
    if (!base) return null;
    const target = sp.name ?? s;
    if (sp.on_hull && typeof sp.on_hull === 'object') {
      const lift = Number(sp.on_hull.lift ?? 0), t1 = transOf(variant({ ...sp, on_hull: { ...sp.on_hull, lift: lift + 1 } }), i, k);
      if (!t1) return null;
      const g = [t1[0] - base[0], t1[1] - base[1], t1[2] - base[2]], gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      if (gg < 1e-12) return null;
      const dl = (d[0] * g[0] + d[1] * g[1] + d[2] * g[2]) / gg;
      return { target, patch: { on_hull: { ...sp.on_hull, lift: r(lift + dl) } }, how: 'lift' };
    }
    const at = atOf(sp), cols = [];
    for (let j = 0; j < 3; j++) {
      const a = [...at]; a[j] += 1;
      const t1 = transOf(variant(withAt(sp, a)), i, k);
      if (!t1) return null;
      cols.push([t1[0] - base[0], t1[1] - base[1], t1[2] - base[2]]);
    }
    const Ji = inv3([0, 1, 2].map((row) => [cols[0][row], cols[1][row], cols[2][row]]));
    if (!Ji) return null;
    const delta = [0, 1, 2].map((row) => Ji[row][0] * d[0] + Ji[row][1] * d[1] + Ji[row][2] * d[2]);
    const nv = at.map((v, j) => r(v + delta[j]));
    const key = atKey(sp);
    return { target, patch: key ? { transform: { ...sp.transform, [key]: nv } } : { at: nv }, how: 'at' };
  };
  // ---- shells: connected pieces of geometry (welded vertices), for the floating check ----
  let compList = null;
  const buildComponents = () => { compList = shellsOfPieces(); };
  const shellsOfPieces = () => {
    const compList = [];
    if (!pieceList) buildPieces();
    const par = new Int32Array(S.np).fill(-1);
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    for (const pc of pieceList) {
      ctx.tick();
      for (const t of pc.tris) for (let c = 0; c < 3; c++) { const v = S.T[t * 3 + c]; if (par[v] < 0) par[v] = v; }
      for (const t of pc.tris) { const a = find(S.T[t * 3]); for (let c = 1; c < 3; c++) { const b = find(S.T[t * 3 + c]); if (a !== b) par[b] = a; } }
      const by = new Map();
      for (const t of pc.tris) { const root = find(S.T[t * 3]); const l = by.get(root); if (l) l.push(t); else by.set(root, [t]); }
      const shells = [...by.values()];
      for (const l of shells) {
        const tris = Int32Array.from(l);
        const raws = new Set(l.map((t) => S.F[t].pi));
        const raw = raws.size === 1 ? [...raws][0] : null;
        compList.push({
          id: compList.length, pc, q: pc.q, k: pc.k, n: pc.n, tris, label: pc.label, shells: shells.length,
          raw: raw !== null && raw !== undefined && raw !== pc.q.i ? raw : null,
          bounds: shells.length === 1 ? pc.bounds : boundsOf(tris),
          _bvh: null,
          get bvh() { if (!this._bvh) this._bvh = shells.length === 1 ? pc.bvh : new TriBVH(S.P, S.T, this.tris); return this._bvh; },
        });
      }
      // reset the vertices of this piece (pieces of other parts may share welded vertices)
      for (const t of pc.tris) for (let c = 0; c < 3; c++) par[S.T[t * 3 + c]] = -1;
    }
    return compList;
  };
  let edges = null, boxIdx = null, allBvh = null, topo = null, ticks = 0;
  const ctx = {
    def0, def, built, mesh, soup: S, parts, spec, opts, diag, orphan, deadline: Infinity,
    bounds: finite ? { min: lo, max: hi } : null,
    /** Call in long loops: past the deadline it throws BudgetStop (the check is then unfinished). */
    tick() { if ((++ticks & 255) === 0 && performance.now() > ctx.deadline) throw new BudgetStop(); },
    /** The deadline now (for loops whose every step is costly: a fix search over many copies). */
    due() { if (performance.now() > ctx.deadline) throw new BudgetStop(); },
    /** Per-part edges welded by position: [{a, b, pi, ts:[tri ids of that part on the edge], all? (every triangle on it, when parts share it)}]. */
    edges() {
      if (edges) return edges;
      const E = new Map();
      for (let t = 0; t < S.nt; t++) {
        if ((t & 4095) === 0) ctx.due();
        for (let k = 0; k < 3; k++) {
          const a = S.T[t * 3 + k], b = S.T[t * 3 + ((k + 1) % 3)], key = ekey(a, b, S.np);
          const l = E.get(key);
          if (l) l.push(t); else E.set(key, [t]);
        }
      }
      const out = [];
      let n = 0;
      for (const [key, ts] of E) {
        if ((++n & 4095) === 0) ctx.due();
        const a = Math.floor(key / S.np), b = key % S.np;
        if (ts.length === 1 || ts.every((t) => PI[t] === PI[ts[0]])) { out.push({ a, b, pi: PI[ts[0]], ts }); continue; }
        const by = new Map();
        for (const t of ts) { const pi = PI[t]; const l = by.get(pi); if (l) l.push(t); else by.set(pi, [t]); }
        for (const [pi, l] of by) out.push({ a, b, pi, ts: l, all: ts });
      }
      edges = out;
      return edges;
    },
    /**
     * Per-part shell topology (same counts as meshkit manifoldReport, per part): open = boundary
     * edges (one triangle) that are not T-junctions (an edge whose midpoint lies on another boundary
     * edge of the part is a split edge of a watertight shell, not a hole); nonManifold = edges with
     * more than two triangles whose windings do not cancel; touching = such edges whose windings
     * cancel (copies sharing an edge: still watertight); flipped = two triangles, same direction.
     * merge:true models drop the faces where parts touch: a boundary edge on another part's surface
     * is joined (sealed by that part), not open. closed = watertight on its own (inside tests);
     * sealed = watertight counting the joined edges (open_mesh).
     * -> Map pi -> {open, open_len, joined, nonManifold, flipped, touching, closed, sealed, at}
     */
    topology() {
      if (topo) return topo;
      const T0 = new Map();
      const get = (pi) => { let r = T0.get(pi); if (!r) { r = { open: 0, open_len: 0, joined: 0, nonManifold: 0, flipped: 0, touching: 0, bnd: [] }; T0.set(pi, r); } return r; };
      const dir = (t, a, b) => { for (let k = 0; k < 3; k++) { const x = S.T[t * 3 + k], y = S.T[t * 3 + ((k + 1) % 3)]; if (x === a && y === b) return 1; if (x === b && y === a) return -1; } return 0; };
      let n = 0;
      for (const e of ctx.edges()) {
        if ((++n & 4095) === 0) ctx.due();
        if (e.pi < 0) continue;
        const r = get(e.pi);
        if (e.ts.length === 1) { r.bnd.push(e); continue; }
        let s = 0;
        for (const t of e.ts) s += dir(t, e.a, e.b);
        if (e.ts.length === 2) { if (s !== 0) r.flipped++; } else if (s === 0) r.touching++; else r.nonManifold++;
      }
      const merged = !!def0.merge;
      for (const [pi, r] of T0) {
        ctx.tick();
        if (merged && r.bnd.length) {
          // sealed by another part: the edge lies on its surface (the touching faces were dropped)
          r.bnd = r.bnd.filter((e) => {
            const P = ctx.point(e.a), Q = ctx.point(e.b), m = [0, 1, 2].map((k) => (P[k] + Q[k]) / 2), L = Math.hypot(Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]);
            const on = ctx.boxes().at(m, 1e-3).some((j) => j !== pi && parts[j].tris.length && parts[j].bvh.near(m, 1e-3 * Math.max(1, L)));
            if (on) r.joined++;
            return !on;
          });
        }
        const segs = r.bnd.map((e) => [ctx.point(e.a), ctx.point(e.b)]);
        const covered = (m, j) => segs.some(([P, Q], k) => {
          if (k === j) return false;
          const d = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]], L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
          if (L2 < 1e-12) return false;
          const u = ((m[0] - P[0]) * d[0] + (m[1] - P[1]) * d[1] + (m[2] - P[2]) * d[2]) / L2;
          if (u <= 1e-6 || u >= 1 - 1e-6) return false;
          return Math.hypot(P[0] + d[0] * u - m[0], P[1] + d[1] * u - m[1], P[2] + d[2] * u - m[2]) < 1e-3 * Math.max(1, Math.sqrt(L2));
        });
        // T-junction filter is quadratic: above 3000 boundary edges every one counts as open
        const filter = segs.length <= 3000;
        segs.forEach(([P, Q], j) => {
          // a point off the middle (a T-junction vertex often sits exactly at the middle)
          const m = [0, 1, 2].map((k) => P[k] + (Q[k] - P[k]) * 0.37);
          if (filter && covered(m, j)) return;
          r.open++; r.open_len += Math.hypot(Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]);
          if (!r.at) r.at = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2, (P[2] + Q[2]) / 2];
        });
        delete r.bnd;
        r.sealed = r.open === 0 && r.nonManifold === 0 && r.flipped === 0;
        r.closed = r.sealed && r.joined === 0;
      }
      topo = T0;
      return topo;
    },
    /** Box index over solid-or-not parts with geometry. */
    boxes() { if (!boxIdx) boxIdx = new BoxIndex(parts.map((q) => q.bounds), lo, hi); return boxIdx; },
    /** BVH over every triangle. */
    bvh() { if (!allBvh) allBvh = new TriBVH(S.P, S.T); return allBvh; },
    /** Point inside part q (one ray on closed shells, three-ray majority otherwise). */
    inside(q, pnt, closed = false) {
      const B = q.bounds;
      if (!B || [0, 1, 2].some((k) => pnt[k] < B.min[k] || pnt[k] > B.max[k])) return false;
      return closed ? q.bvh.windingRay(pnt, INSIDE_DIRS[0]) !== 0 : q.bvh.inside(pnt);
    },
    /** Part of triangle t (a consumed boolean cutter's faces count as its target's), -1 = none. */
    pi: (t) => PI[t],
    /** Every piece: [{id, q (part), k (copy index, null = the whole part), n (copies), tris, bounds, bvh, label}]. */
    pieces() { if (!pieceList) buildPieces(); return pieceList; },
    /** Piece of triangle t (null = none). */
    pieceOf(t) { if (!pieceList) buildPieces(); return pieceIx[t] < 0 ? null : pieceList[pieceIx[t]]; },
    /** Connected shells of every piece: [{id, pc, q, k, n, tris, bounds, bvh, raw (the boolean cutter whose faces they are, else null), shells}]. */
    components() { if (!compList) buildComponents(); return compList; },
    /** Stored edit moving copy k of expanded part i by d (see moveSet). */
    moveSet: (i, k, d) => moveSet(i, k, d),
    /**
     * Mean world shift of every copy of every part a stored part makes, when its stored fields take
     * patch: [dx, dy, dz] | null (not placeable). A radial array whose centre moves shifts as a whole.
     */
    placementShift(s, patch) {
      const sp = def0.parts[s];
      if (!sp || !src) return null;
      const np = { ...sp };
      for (const [f, v] of Object.entries(patch)) if (v === null) delete np[f]; else np[f] = v;
      const d1 = { ...def0, parts: def0.parts.map((p, j) => (j === s ? np : p)) };
      const sum = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < parts.length; i++) {
        if (src[i] !== s) continue;
        const copies = bparts.get(i)?.copies || 1;
        for (let k = 0; k < copies; k++) {
          if ((k & 63) === 0) ctx.due();
          const a = transOf(def0, i, k), b = transOf(d1, i, k);
          if (!a || !b) return null;
          for (let c = 0; c < 3; c++) sum[c] += b[c] - a[c];
          n++;
        }
      }
      return n ? sum.map((v) => v / n) : null;
    },
    label: (i) => parts[i]?.label ?? i,
    point: (i) => [S.P[i * 3], S.P[i * 3 + 1], S.P[i * 3 + 2]],
  };
  return ctx;
}

