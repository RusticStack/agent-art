// The context every critique check receives: the definition, the built mesh as a welded triangle
// soup, per-part triangle sets (world space: the build already applied every transform), lazy
// per-part BVHs and topology, a box index over parts, and the thresholds.
// model3d.js first: it loads the part registry (and kitparts.js) in its usual order
import { partMatrix, mirrorMatrices, arrayMatrices } from '../../model3d.js';
import { expandDef, ASSEMBLIES } from '../../kitparts.js';
import { soupOf, TriBVH, ekey, INSIDE_DIRS } from '../../meshkit.js';
import { inv3 } from './geom.js';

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
  const S = soupOf(mesh);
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
      consumed: !!rec.boolean, hidden: !!p?.hidden, merged: [],
      solid: !!tris.length && !rec.boolean && !NON_SOLID.has(type),
      seeThrough: !!(p && (p.glass || p.double_sided || (p.opacity !== undefined && Number(p.opacity) < 1))),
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
  /** J (3x3): how the world translation of copy k follows the part's at (mirror: mirrored, radial array: rotated). */
  const jacobian = (p, k) => {
    try {
      const at = atOf(p), base = copyMats(p)[k];
      if (!base) return null;
      const cols = [0, 1, 2].map((j) => { const a = [...at]; a[j] += 1; const M = copyMats(withAt(p, a))[k]; return [M[3] - base[3], M[7] - base[7], M[11] - base[11]]; });
      return [0, 1, 2].map((r) => [cols[0][r], cols[1][r], cols[2][r]]);
    } catch { return null; }
  };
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
    pieceList = []; pieceIx = new Int32Array(S.nt).fill(-1);
    for (const q of parts) {
      q.pieces = [];
      if (!q.tris.length) continue;
      const split = splitCopies(q), n = bparts.get(q.i)?.copies || 1;
      (split || [q.tris]).forEach((tris, k) => {
        const pc = {
          id: pieceList.length, q, k: split ? k : null, n, tris, bounds: split ? boundsOf(tris) : q.bounds, label: q.label,
          _bvh: null, _J: undefined,
          get bvh() { if (!this._bvh) this._bvh = split ? new TriBVH(S.P, S.T, this.tris) : q.bvh; return this._bvh; },
          /** at -> world translation of this piece (null: copies not told apart). */
          get J() { if (this._J === undefined) this._J = this.k === null && this.n > 1 ? null : jacobian(q.p, this.k ?? 0); return this._J; },
        };
        for (const t of tris) pieceIx[t] = pc.id;
        pieceList.push(pc);
        q.pieces.push(pc);
      });
    }
  };
  let edges = null, boxIdx = null, allBvh = null, topo = null;
  const ctx = {
    def0, def, built, mesh, soup: S, parts, spec, opts, diag, orphan,
    bounds: finite ? { min: lo, max: hi } : null,
    /** Per-part edges welded by position: [{a, b, pi, ts:[tri ids of that part on the edge]}]. */
    edges() {
      if (edges) return edges;
      const E = new Map();
      for (let t = 0; t < S.nt; t++) for (let k = 0; k < 3; k++) {
        const a = S.T[t * 3 + k], b = S.T[t * 3 + ((k + 1) % 3)], key = ekey(a, b, S.np);
        const l = E.get(key);
        if (l) l.push(t); else E.set(key, [t]);
      }
      edges = [];
      for (const [key, ts] of E) {
        const a = Math.floor(key / S.np), b = key % S.np;
        if (ts.length === 1 || ts.every((t) => PI[t] === PI[ts[0]])) { edges.push({ a, b, pi: PI[ts[0]], ts }); continue; }
        const by = new Map();
        for (const t of ts) { const pi = PI[t]; const l = by.get(pi); if (l) l.push(t); else by.set(pi, [t]); }
        for (const [pi, l] of by) edges.push({ a, b, pi, ts: l });
      }
      return edges;
    },
    /**
     * Per-part shell topology (same counts as meshkit manifoldReport, per part): open = boundary
     * edges (one triangle) that are not T-junctions (an edge whose midpoint lies on another boundary
     * edge of the part is a split edge of a watertight shell, not a hole); nonManifold = edges with
     * more than two triangles whose windings do not cancel; touching = such edges whose windings
     * cancel (copies sharing an edge: still watertight); flipped = two triangles, same direction.
     * -> Map pi -> {open, open_len, nonManifold, flipped, touching, closed, at}
     */
    topology() {
      if (topo) return topo;
      topo = new Map();
      const get = (pi) => { let r = topo.get(pi); if (!r) { r = { open: 0, open_len: 0, nonManifold: 0, flipped: 0, touching: 0, bnd: [] }; topo.set(pi, r); } return r; };
      const dir = (t, a, b) => { for (let k = 0; k < 3; k++) { const x = S.T[t * 3 + k], y = S.T[t * 3 + ((k + 1) % 3)]; if (x === a && y === b) return 1; if (x === b && y === a) return -1; } return 0; };
      for (const e of ctx.edges()) {
        if (e.pi < 0) continue;
        const r = get(e.pi);
        if (e.ts.length === 1) { r.bnd.push(e); continue; }
        let s = 0;
        for (const t of e.ts) s += dir(t, e.a, e.b);
        if (e.ts.length === 2) { if (s !== 0) r.flipped++; } else if (s === 0) r.touching++; else r.nonManifold++;
      }
      for (const [, r] of topo) {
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
        r.closed = r.open === 0 && r.nonManifold === 0 && r.flipped === 0;
      }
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
    /** Every piece: [{id, q (part), k (copy index, null = the whole part), n (copies), tris, bounds, bvh, J, label}]. */
    pieces() { if (!pieceList) buildPieces(); return pieceList; },
    /** Piece of triangle t (null = none). */
    pieceOf(t) { if (!pieceList) buildPieces(); return pieceIx[t] < 0 ? null : pieceList[pieceIx[t]]; },
    label: (i) => parts[i]?.label ?? i,
    point: (i) => [S.P[i * 3], S.P[i * 3 + 1], S.P[i * 3 + 2]],
  };
  return ctx;
}

